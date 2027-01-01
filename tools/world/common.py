"""Shared projection, extents and paths for the San Francisco world pipeline."""
import os, math, json, gzip, struct
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.environ.get('WORLD_CACHE', os.path.join(HERE, 'cache'))
OUT = os.path.abspath(os.path.join(HERE, '..', '..', 'public', 'world'))
os.makedirs(CACHE, exist_ok=True)
os.makedirs(OUT, exist_ok=True)

LAT0, LON0 = 37.7880, -122.4075
# Shared project projection
M_LAT = 110574.0
M_LON = 111320.0 * math.cos(math.radians(37.788))

TILE = 512
GROUP = 2048
MIN_X, MAX_X = -12288, 6144
MIN_Z, MAX_Z = -8192, 10240
SIZE = MAX_X - MIN_X  # square world

# Distant horizon (East Bay, Mt Tamalpais, peninsula)
FAR_MIN_X, FAR_MAX_X = -32768, 49152
FAR_MIN_Z, FAR_MAX_Z = -40960, 40960


def to_world(lat, lon):
    return (np.asarray(lon) - LON0) * M_LON, -(np.asarray(lat) - LAT0) * M_LAT


def to_geo(x, z):
    return LAT0 - np.asarray(z) / M_LAT, LON0 + np.asarray(x) / M_LON


def bbox(margin=0.0):
    n, w = to_geo(MIN_X, MIN_Z)
    s, e = to_geo(MAX_X, MAX_Z)
    return float(s) - margin, float(w) - margin, float(n) + margin, float(e) + margin


def cache(*p):
    path = os.path.join(CACHE, *p)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    return path


def write_gz(name, data):
    path = os.path.join(OUT, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as f:
        f.write(gzip.compress(data, 9, mtime=0))
    print(f'  wrote {name}: {len(data)/1e6:.2f} MB -> {os.path.getsize(path)/1e6:.2f} MB')


def pack(sections, meta=None):
    """Container: 'SFW1' | u32 header length | JSON header | 4-aligned arrays."""
    header = {'meta': meta or {}, 'sections': {}}
    blobs, off = [], 0
    for k, a in sections.items():
        a = np.ascontiguousarray(a)
        b = a.astype(a.dtype.newbyteorder('<'), copy=False).tobytes()
        header['sections'][k] = [a.dtype.str.lstrip('<>|='), off, int(a.size)]
        pad = (-len(b)) % 4
        blobs.append(b + b'\0' * pad)
        off += len(b) + pad
    h = json.dumps(header, separators=(',', ':')).encode()
    h += b' ' * ((-len(h)) % 4)
    return b'SFW1' + struct.pack('<I', len(h)) + h + b''.join(blobs)


def log(*a):
    print('[world]', *a, flush=True)
