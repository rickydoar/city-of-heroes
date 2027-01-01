import * as THREE from 'three';

/** Surface modes understood by the city shader. */
export const MODE = { MAT: 0, FACADE: 1, GLASS: 3, RAW: 4, SHOP: 5, EMIT: 6, GARAGE: 8, TOWER: 9, SIGN: 10, FAR: 11 } as const;

/** Growable interleaved-free vertex builder for the city material. */
export class Geo {
  n = 0; ni = 0; cap: number;
  pos: Float32Array; nrm: Int8Array; a: Float32Array; b: Uint8Array; c: Uint8Array; d: Uint8Array; idx: Uint32Array;
  // current state
  mode = 0; layer = 0; seed = 0; aux = 0;
  cr = 255; cg = 255; cb = 255; ao = 255;
  d0 = 0; d1 = 0; d2 = 0; d3 = 0;
  w = 0; top = 0;
  nx = 0; ny = 1; nz = 0;

  constructor(cap = 4096) {
    this.cap = cap;
    this.pos = new Float32Array(cap * 3); this.nrm = new Int8Array(cap * 4); this.a = new Float32Array(cap * 4);
    this.b = new Uint8Array(cap * 4); this.c = new Uint8Array(cap * 4); this.d = new Uint8Array(cap * 4);
    this.idx = new Uint32Array(cap * 2);
  }
  private grow() {
    const cap = (this.cap *= 2);
    const g = <T extends Float32Array | Int8Array | Uint8Array>(o: T, k: number): T => { const x = new (o.constructor as any)(cap * k); x.set(o); return x; };
    this.pos = g(this.pos, 3); this.nrm = g(this.nrm, 4); this.a = g(this.a, 4); this.b = g(this.b, 4); this.c = g(this.c, 4); this.d = g(this.d, 4);
  }
  set(mode: number, layer: number, col: number, aux = 0) {
    this.mode = mode; this.layer = layer; this.aux = aux;
    this.cr = (col >> 16) & 255; this.cg = (col >> 8) & 255; this.cb = col & 255;
    return this;
  }
  grid(a: number, b: number, c: number, d: number) { this.d0 = a; this.d1 = b; this.d2 = c; this.d3 = d; return this; }
  N(x: number, y: number, z: number) { this.nx = x; this.ny = y; this.nz = z; return this; }
  v(x: number, y: number, z: number, u: number, v: number, ao = this.ao) {
    if (this.n >= this.cap) this.grow();
    const i = this.n++, i3 = i * 3, i4 = i * 4;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.nrm[i4] = this.nx * 127; this.nrm[i4 + 1] = this.ny * 127; this.nrm[i4 + 2] = this.nz * 127;
    const a = this.a; a[i4] = u; a[i4 + 1] = v; a[i4 + 2] = this.w; a[i4 + 3] = this.top;
    const b = this.b; b[i4] = this.mode; b[i4 + 1] = this.layer; b[i4 + 2] = this.seed; b[i4 + 3] = this.aux;
    const c = this.c; c[i4] = this.cr; c[i4 + 1] = this.cg; c[i4 + 2] = this.cb; c[i4 + 3] = ao;
    const d = this.d; d[i4] = this.d0; d[i4 + 1] = this.d1; d[i4 + 2] = this.d2; d[i4 + 3] = this.d3;
    return i;
  }
  tri(a: number, b: number, c: number) {
    if (this.ni + 3 > this.idx.length) { const x = new Uint32Array(this.idx.length * 2); x.set(this.idx); this.idx = x; }
    this.idx[this.ni++] = a; this.idx[this.ni++] = b; this.idx[this.ni++] = c;
  }
  /** Quad from four consecutive vertices in CCW order. */
  quad(i: number) { this.tri(i, i + 1, i + 2); this.tri(i, i + 2, i + 3); }

  /** Arbitrary planar quad (CCW seen from front); computes its normal and planar UVs. */
  face(p: number[], ao = this.ao) {
    const ux = p[3] - p[0], uy = p[4] - p[1], uz = p[5] - p[2], vx = p[9] - p[0], vy = p[10] - p[1], vz = p[11] - p[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    this.N(nx, ny, nz);
    const lu = Math.hypot(ux, uy, uz) || 1, lv = Math.hypot(vx, vy, vz) || 1;
    const o = (p[0] * 0.37 + p[2] * 0.71) % 7;
    const i = this.v(p[0], p[1], p[2], o, p[1], ao);
    this.v(p[3], p[4], p[5], o + lu, p[1], ao);
    this.v(p[6], p[7], p[8], o + lu, p[1] + lv, ao);
    this.v(p[9], p[10], p[11], o, p[1] + lv, ao);
    this.quad(i);
  }
  tri3(p: number[]) {
    const ux = p[3] - p[0], uy = p[4] - p[1], uz = p[5] - p[2], vx = p[6] - p[0], vy = p[7] - p[1], vz = p[8] - p[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    this.N(nx, ny, nz);
    const lu = Math.hypot(ux, uy, uz) || 1;
    const s = (vx * ux + vy * uy + vz * uz) / lu, t = l / lu;
    const i = this.v(p[0], p[1], p[2], 0, 0); this.v(p[3], p[4], p[5], lu, 0); this.v(p[6], p[7], p[8], s, t);
    this.tri(i, i + 1, i + 2);
  }
  /** Oriented box. (ax,az) unit x axis; centre cx,cz; half extents hx,hz; y0..y1. skip: bit mask 1 bottom, 2 top, 4 -z side. */
  box(cx: number, cz: number, ax: number, az: number, hx: number, hz: number, y0: number, y1: number, skip = 1) {
    const bx = -az, bz = ax; // local +z
    const X = (i: number, j: number) => cx + ax * hx * i + bx * hz * j, Z = (i: number, j: number) => cz + az * hx * i + bz * hz * j;
    const c = [[-1, 1], [1, 1], [1, -1], [-1, -1]];
    for (let k = 0; k < 4; k++) {
      if (k === 2 && skip & 4) continue;
      const [i0, j0] = c[k], [i1, j1] = c[(k + 1) & 3];
      const x0 = X(i0, j0), z0 = Z(i0, j0), x1 = X(i1, j1), z1 = Z(i1, j1);
      this.face([x0, y0, z0, x1, y0, z1, x1, y1, z1, x0, y1, z0]);
    }
    if (!(skip & 2)) this.face([X(-1, 1), y1, Z(-1, 1), X(1, 1), y1, Z(1, 1), X(1, -1), y1, Z(1, -1), X(-1, -1), y1, Z(-1, -1)]);
    if (!(skip & 1)) this.face([X(-1, -1), y0, Z(-1, -1), X(1, -1), y0, Z(1, -1), X(1, 1), y0, Z(1, 1), X(-1, 1), y0, Z(-1, 1)]);
  }
  cyl(cx: number, cz: number, r0: number, r1: number, y0: number, y1: number, seg = 8, cap = true) {
    const s = this.n;
    for (let k = 0; k <= seg; k++) {
      const t = (k / seg) * Math.PI * 2, c = Math.cos(t), sn = Math.sin(t);
      this.N(c, 0, sn);
      this.v(cx + c * r0, y0, cz + sn * r0, t * r0, y0); this.v(cx + c * r1, y1, cz + sn * r1, t * r0, y1);
      if (k < seg) { const i = s + k * 2; this.tri(i, i + 1, i + 3); this.tri(i, i + 3, i + 2); }
    }
    if (cap && r1 > 0) {
      this.N(0, 1, 0);
      const m = this.v(cx, y1, cz, 0, 0);
      for (let k = 0; k <= seg; k++) {
        const t = (k / seg) * Math.PI * 2, c = Math.cos(t) * r1, sn = Math.sin(t) * r1;
        this.v(cx + c, y1, cz + sn, c, sn);
        if (k < seg) this.tri(m, m + 2 + k, m + 1 + k);
      }
    }
  }
  /** With `release`, vertex arrays are dropped from CPU memory once uploaded. */
  build(release = false): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, this.n * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nrm.slice(0, this.n * 4), 4, true));
    g.setAttribute('aA', new THREE.BufferAttribute(this.a.slice(0, this.n * 4), 4));
    g.setAttribute('aB', new THREE.BufferAttribute(this.b.slice(0, this.n * 4), 4));
    g.setAttribute('aC', new THREE.BufferAttribute(this.c.slice(0, this.n * 4), 4, true));
    g.setAttribute('aD', new THREE.BufferAttribute(this.d.slice(0, this.n * 4), 4));
    g.setIndex(new THREE.BufferAttribute(this.n < 65536 ? Uint16Array.from(this.idx.subarray(0, this.ni)) : this.idx.slice(0, this.ni), 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    if (release) for (const k in g.attributes) (g.attributes[k] as THREE.BufferAttribute).onUpload(dropArray);
    return g;
  }
}

function dropArray(this: THREE.BufferAttribute) { (this as any).array = null; }

export function rng(seed: number) {
  let s = (seed * 2654435761) >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
