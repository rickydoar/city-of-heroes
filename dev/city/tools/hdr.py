# Downsample a Radiance HDR and report the sun direction.
import sys, numpy as np, re
def read(f):
    b = open(f,'rb').read()
    m = re.search(rb'-Y (\d+) \+X (\d+)\n', b); H, W = int(m[1]), int(m[2]); p = m.end()
    img = np.zeros((H, W, 4), np.uint8)
    for y in range(H):
        p += 4
        for c in range(4):
            x = 0; row = bytearray()
            while x < W:
                n = b[p]; p += 1
                if n > 128: n -= 128; row += bytes([b[p]])*n; p += 1
                else: row += b[p:p+n]; p += n
                x += n
            img[y,:,c] = np.frombuffer(row, np.uint8)
    e = img[...,3].astype(np.float32)
    return img[...,:3] * np.where(e>0, np.ldexp(1.0, (e-136).astype(int)), 0)[...,None]
def write(f, a):
    H, W, _ = a.shape
    mx = a.max(2); m, e = np.frexp(mx); s = np.where(mx>1e-32, m*256/np.maximum(mx,1e-32), 0)
    o = np.zeros((H,W,4),np.uint8); o[...,:3] = (a*s[...,None]).astype(np.uint8); o[...,3] = np.where(mx>1e-32, e+128, 0)
    out = bytearray(b'#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y %d +X %d\n'%(H,W))
    for y in range(H):
        out += bytes([2,2,W>>8,W&255])
        for c in range(4):
            r = o[y,:,c].tobytes()
            for i in range(0,W,128): ch=r[i:i+128]; out += bytes([len(ch)])+ch
    open(f,'wb').write(out)
if len(sys.argv) > 3 and sys.argv[3] == 'refl':
    # normalised street panorama used to break up reflections on vehicles
    from PIL import Image
    a = read(sys.argv[1]); a = a / np.percentile(a.mean(2), 80)
    Image.fromarray((np.clip(a * 0.5, 0, 1) ** (1/2.2) * 255).astype(np.uint8)).save(sys.argv[2], quality=85); sys.exit()
a = read(sys.argv[1]); H,W,_=a.shape
k = W//1024
a = a.reshape(H//k,k,W//k,k,3).mean((1,3))
l = a.sum(2); y,x = np.unravel_index(l.argmax(), l.shape)
print('sun u,v', x/a.shape[1], y/a.shape[0], 'peak', a[y,x], 'mean sky', a[:a.shape[0]//2].mean((0,1)), 'horizon', a[a.shape[0]//2-10].mean(0))
write(sys.argv[2], np.minimum(a, float(sys.argv[3]) if len(sys.argv)>3 else 1e9))
