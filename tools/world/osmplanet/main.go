// osmplanet extracts a bounding box from the OpenStreetMap planet PBF on AWS
// (s3://osm-pds) using parallel HTTP range reads. It is the fallback used when
// Overpass and Geofabrik are unreachable. Output: newline-delimited JSON.
//
//	go run . -out ../cache/osm.ndjson -bbox 37.68,-122.58,37.90,-122.30
package main

import (
	"bufio"
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// ---------- protobuf ----------
type pb struct {
	b []byte
	i int
}

func (p *pb) more() bool { return p.i < len(p.b) }
func (p *pb) varint() uint64 {
	v, n := binary.Uvarint(p.b[p.i:])
	p.i += n
	return v
}
func (p *pb) tag() (int, int) { v := p.varint(); return int(v >> 3), int(v & 7) }
func (p *pb) bytes() []byte {
	n := int(p.varint())
	r := p.b[p.i : p.i+n]
	p.i += n
	return r
}
func (p *pb) skip(w int) {
	switch w {
	case 0:
		p.varint()
	case 1:
		p.i += 8
	case 2:
		p.bytes()
	case 5:
		p.i += 4
	default:
		panic("bad wire type")
	}
}
func zz(v uint64) int64 { return int64(v>>1) ^ -int64(v&1) }
func packed(b []byte, out []uint64) []uint64 {
	out = out[:0]
	p := pb{b: b}
	for p.more() {
		out = append(out, p.varint())
	}
	return out
}

// ---------- http ----------
var url string
var size int64
var client = &http.Client{Transport: &http.Transport{MaxIdleConnsPerHost: 64, MaxConnsPerHost: 64}}
var fetched atomic.Int64

func get(a, b int64) []byte {
	if b > size {
		b = size
	}
	for try := 0; ; try++ {
		req, _ := http.NewRequest("GET", url, nil)
		req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", a, b-1))
		resp, err := client.Do(req)
		if err == nil {
			buf := make([]byte, b-a)
			_, err = io.ReadFull(resp.Body, buf)
			resp.Body.Close()
			if err == nil && resp.StatusCode == 206 {
				fetched.Add(b - a)
				return buf
			}
			if err == nil {
				err = fmt.Errorf("status %d", resp.StatusCode)
			}
		}
		if try > 8 {
			panic(err)
		}
		time.Sleep(time.Duration(try+1) * time.Second)
	}
}

var magic = []byte{0x0a, 0x07, 'O', 'S', 'M', 'D', 'a', 't', 'a', 0x18}

type blob struct {
	off  int64
	end  int64
	data []byte
}

func inflate(b []byte, zr *io.ReadCloser, out *bytes.Buffer) []byte {
	p := pb{b: b}
	for p.more() {
		f, w := p.tag()
		switch f {
		case 1:
			return p.bytes()
		case 3:
			r := bytes.NewReader(p.bytes())
			if *zr == nil {
				z, err := zlib.NewReader(r)
				if err != nil {
					panic(err)
				}
				*zr = z
			} else if err := (*zr).(zlib.Resetter).Reset(r, nil); err != nil {
				panic(err)
			}
			out.Reset()
			if _, err := out.ReadFrom(*zr); err != nil {
				panic(err)
			}
			return out.Bytes()
		}
		p.skip(w)
	}
	return nil
}

// walk blobs whose header starts in [a,b)
func walk(a, b int64, fn func(off, end int64, data []byte)) {
	const slack = 40 << 20
	buf := get(a, min(b+(8<<20), size))
	i := bytes.Index(buf, magic)
	if i < 4 {
		return
	}
	i -= 4
	var zr io.ReadCloser
	var out bytes.Buffer
	for a+int64(i) < b && a+int64(i) < size {
		need := func(n int) {
			if i+n > len(buf) {
				more := get(a+int64(len(buf)), a+int64(i+n)+slack/8)
				buf = append(buf, more...)
			}
		}
		need(64)
		hl := int(binary.BigEndian.Uint32(buf[i:]))
		h := pb{b: buf[i+4 : i+4+hl]}
		ds := 0
		for h.more() {
			f, w := h.tag()
			if f == 3 {
				ds = int(h.varint())
			} else {
				h.skip(w)
			}
		}
		s := i + 4 + hl
		need(s + ds - i)
		fn(a+int64(i), a+int64(s+ds), inflate(buf[s:s+ds], &zr, &out))
		i = s + ds
	}
}

type block struct {
	strs             [][]byte
	groups           [][]byte
	gran, latO, lonO int64
}

func parseBlock(b []byte, bl *block) {
	bl.strs, bl.groups = bl.strs[:0], bl.groups[:0]
	bl.gran, bl.latO, bl.lonO = 100, 0, 0
	p := pb{b: b}
	for p.more() {
		f, w := p.tag()
		switch f {
		case 1:
			s := pb{b: p.bytes()}
			for s.more() {
				s.tag()
				bl.strs = append(bl.strs, s.bytes())
			}
		case 2:
			bl.groups = append(bl.groups, p.bytes())
		case 17:
			bl.gran = int64(p.varint())
		case 19:
			bl.latO = int64(p.varint())
		case 20:
			bl.lonO = int64(p.varint())
		default:
			p.skip(w)
		}
	}
}

// ---------- parallel scan ----------
type span struct {
	a, b       int64
	kind       int
	minID, max int64
}

var workers int

func scan(spans []span, label string, fn func(sp *span, bl *block, kind int, g []byte)) {
	ch := make(chan int)
	var wg sync.WaitGroup
	var done atomic.Int64
	start := time.Now()
	for w := 0; w < workers; w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			bl := &block{}
			for idx := range ch {
				sp := &spans[idx]
				walk(sp.a, sp.b, func(off, end int64, d []byte) {
					parseBlock(d, bl)
					for _, g := range bl.groups {
						p := pb{b: g}
						for p.more() {
							f, w := p.tag()
							if f >= 2 && f <= 4 {
								sp.kind = f
								fn(sp, bl, f, p.bytes())
							} else {
								p.skip(w)
							}
						}
					}
				})
				n := done.Add(1)
				if n%200 == 0 {
					fmt.Fprintf(os.Stderr, "%s %d/%d %.1fGB %s\n", label, n, len(spans), float64(fetched.Load())/1e9, time.Since(start).Round(time.Second))
				}
			}
		}()
	}
	for i := range spans {
		ch <- i
	}
	close(ch)
	wg.Wait()
}

func kindAt(off int64) int {
	buf := get(off, off+24<<20)
	i := bytes.Index(buf, magic) - 4
	hl := int(binary.BigEndian.Uint32(buf[i:]))
	h := pb{b: buf[i+4 : i+4+hl]}
	ds := 0
	for h.more() {
		f, w := h.tag()
		if f == 3 {
			ds = int(h.varint())
		} else {
			h.skip(w)
		}
	}
	s := i + 4 + hl
	var zr io.ReadCloser
	var out bytes.Buffer
	bl := &block{}
	parseBlock(inflate(buf[s:s+ds], &zr, &out), bl)
	p := pb{b: bl.groups[0]}
	f, _ := p.tag()
	return f
}

func boundary(k int) int64 {
	lo, hi := int64(1<<20), size-(24<<20)
	for hi-lo > 32<<20 {
		m := (lo + hi) / 2
		if kindAt(m) >= k {
			hi = m
		} else {
			lo = m
		}
	}
	return lo
}

func split(a, b int64) []span {
	var s []span
	for o := a; o < b; o += 32 << 20 {
		s = append(s, span{a: o, b: min(o+32<<20, b), minID: math.MaxInt64})
	}
	return s
}

type obj struct {
	T    string            `json:"t"`
	ID   int64             `json:"id"`
	Lat  float64           `json:"lat,omitempty"`
	Lon  float64           `json:"lon,omitempty"`
	Tags map[string]string `json:"tags,omitempty"`
	Refs []int64           `json:"refs,omitempty"`
	Mem  [][3]any          `json:"mem,omitempty"`
}

func tags(bl *block, k, v []uint64) map[string]string {
	if len(k) == 0 {
		return nil
	}
	m := make(map[string]string, len(k))
	for i := range k {
		m[string(bl.strs[k[i]])] = string(bl.strs[v[i]])
	}
	return m
}

type idset struct {
	bits []uint64
}

func (s *idset) add(id int64) {
	atomic.OrUint64(&s.bits[id>>6], 1<<(id&63))
}
func (s *idset) has(id int64) bool {
	i := int(id >> 6)
	return i >= 0 && i < len(s.bits) && s.bits[i]&(1<<(id&63)) != 0
}
func newSet(n int64) *idset { return &idset{bits: make([]uint64, n/64+1)} }

func main() {
	out := flag.String("out", "osm.ndjson", "output")
	bbox := flag.String("bbox", "37.68,-122.58,37.90,-122.30", "s,w,n,e")
	flag.StringVar(&url, "url", "https://s3.amazonaws.com/osm-pds/planet-latest.osm.pbf", "url")
	flag.IntVar(&workers, "workers", 16, "workers")
	flag.Parse()
	var bb [4]float64
	for i, s := range strings.Split(*bbox, ",") {
		bb[i], _ = strconv.ParseFloat(s, 64)
	}
	resp, err := client.Head(url)
	if err != nil {
		panic(err)
	}
	size = resp.ContentLength
	wb, rb := boundary(3), boundary(4)
	fmt.Fprintln(os.Stderr, "size", size, "ways@", wb, "rels@", rb)

	f, _ := os.Create(*out)
	w := bufio.NewWriterSize(f, 1<<20)
	enc := json.NewEncoder(w)
	var mu sync.Mutex
	emit := func(o *obj) { mu.Lock(); enc.Encode(o); mu.Unlock() }

	nodes := newSet(20e9)
	nodeScan := func(want func(id int64, lat, lon float64) bool) func(*span, *block, int, []byte) {
		return func(sp *span, bl *block, kind int, g []byte) {
			if kind != 2 {
				return
			}
			var ids, lats, lons, kv []byte
			p := pb{b: g}
			for p.more() {
				f, w := p.tag()
				switch f {
				case 1:
					ids = p.bytes()
				case 8:
					lats = p.bytes()
				case 9:
					lons = p.bytes()
				case 10:
					kv = p.bytes()
				default:
					p.skip(w)
				}
			}
			pi, pa, po, pk := pb{b: ids}, pb{b: lats}, pb{b: lons}, pb{b: kv}
			var id, la, lo int64
			first := true
			for pi.more() {
				id += zz(pi.varint())
				la += zz(pa.varint())
				lo += zz(po.varint())
				if first {
					sp.minID = min(sp.minID, id)
					first = false
				}
				sp.max = max(sp.max, id)
				lat := float64(bl.latO+bl.gran*la) * 1e-9
				lon := float64(bl.lonO+bl.gran*lo) * 1e-9
				keep := want(id, lat, lon)
				var t map[string]string
				for pk.more() {
					k := pk.varint()
					if k == 0 {
						break
					}
					v := pk.varint()
					if keep {
						if t == nil {
							t = map[string]string{}
						}
						t[string(bl.strs[k])] = string(bl.strs[v])
					}
				}
				if keep {
					nodes.add(id)
					emit(&obj{T: "n", ID: id, Lat: math.Round(lat*1e7) / 1e7, Lon: math.Round(lon*1e7) / 1e7, Tags: t})
				}
			}
		}
	}
	nspans := split(0, wb+64<<20)
	scan(nspans, "nodes", nodeScan(func(id int64, lat, lon float64) bool {
		return lat >= bb[0] && lat <= bb[2] && lon >= bb[1] && lon <= bb[3]
	}))

	ways := newSet(4e9)
	missingN := map[int64]bool{}
	wayScan := func(extra *idset) func(*span, *block, int, []byte) {
		return func(sp *span, bl *block, kind int, g []byte) {
			if kind != 3 {
				return
			}
			var id int64
			var k, v, r []byte
			p := pb{b: g}
			for p.more() {
				f, w := p.tag()
				switch f {
				case 1:
					id = int64(p.varint())
				case 2:
					k = p.bytes()
				case 3:
					v = p.bytes()
				case 8:
					r = p.bytes()
				default:
					p.skip(w)
				}
			}
			sp.minID, sp.max = min(sp.minID, id), max(sp.max, id)
			keep := false
			var n int64
			pr := pb{b: r}
			if extra != nil {
				keep = extra.has(id)
			} else {
				for pr.more() {
					n += zz(pr.varint())
					if nodes.has(n) {
						keep = true
						break
					}
				}
			}
			if !keep {
				return
			}
			ways.add(id)
			pr = pb{b: r}
			n = 0
			var refs []int64
			for pr.more() {
				n += zz(pr.varint())
				refs = append(refs, n)
				if !nodes.has(n) {
					mu.Lock()
					missingN[n] = true
					mu.Unlock()
				}
			}
			emit(&obj{T: "w", ID: id, Refs: refs, Tags: tags(bl, packed(k, nil), packed(v, nil))})
		}
	}
	wspans := split(wb, rb+64<<20)
	scan(wspans, "ways", wayScan(nil))

	missingW := map[int64]bool{}
	scan(split(rb, size), "rels", func(sp *span, bl *block, kind int, g []byte) {
		if kind != 4 {
			return
		}
		var id int64
		var k, v, roles, mems, types []uint64
		p := pb{b: g}
		for p.more() {
			f, w := p.tag()
			switch f {
			case 1:
				id = int64(p.varint())
			case 2:
				k = packed(p.bytes(), nil)
			case 3:
				v = packed(p.bytes(), nil)
			case 8:
				roles = packed(p.bytes(), nil)
			case 9:
				mems = packed(p.bytes(), nil)
			case 10:
				types = packed(p.bytes(), nil)
			default:
				p.skip(w)
			}
		}
		ids := make([]int64, len(mems))
		var m int64
		hit := false
		for i := range mems {
			m += zz(mems[i])
			ids[i] = m
			if (types[i] == 1 && ways.has(m)) || (types[i] == 0 && nodes.has(m)) {
				hit = true
			}
		}
		if !hit {
			return
		}
		t := tags(bl, k, v)
		switch t["type"] {
		case "multipolygon", "boundary", "building", "site":
		case "route":
			if t["route"] != "tram" && t["route"] != "light_rail" && t["route"] != "funicular" {
				return
			}
		default:
			return
		}
		if t["type"] == "boundary" && t["boundary"] == "administrative" {
			return
		}
		o := &obj{T: "r", ID: id, Tags: t}
		for i := range ids {
			o.Mem = append(o.Mem, [3]any{string("nwr"[types[i]]), ids[i], string(bl.strs[roles[i]])})
			if types[i] == 1 && !ways.has(ids[i]) && len(ids) < 3000 && t["type"] != "route" {
				mu.Lock()
				missingW[ids[i]] = true
				mu.Unlock()
			}
		}
		emit(o)
	})

	pick := func(spans []span, want map[int64]bool) []span {
		ids := make([]int64, 0, len(want))
		for id := range want {
			ids = append(ids, id)
		}
		sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
		var r []span
		for _, s := range spans {
			i := sort.Search(len(ids), func(i int) bool { return ids[i] >= s.minID })
			if i < len(ids) && ids[i] <= s.max {
				r = append(r, s)
			}
		}
		return r
	}
	fmt.Fprintln(os.Stderr, "missing ways", len(missingW))
	if len(missingW) > 0 {
		ex := newSet(4e9)
		for id := range missingW {
			ex.add(id)
		}
		scan(pick(wspans, missingW), "ways2", wayScan(ex))
	}
	fmt.Fprintln(os.Stderr, "missing nodes", len(missingN))
	if len(missingN) > 0 {
		ex := newSet(20e9)
		for id := range missingN {
			ex.add(id)
		}
		scan(pick(nspans, missingN), "nodes2", nodeScan(func(id int64, _, _ float64) bool { return ex.has(id) }))
	}
	w.Flush()
	f.Close()
	fmt.Fprintf(os.Stderr, "done %.1fGB\n", float64(fetched.Load())/1e9)
}
