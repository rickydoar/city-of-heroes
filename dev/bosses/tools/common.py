import json, struct, io, os
import numpy as np
from PIL import Image, ImageDraw

def glb_textures(path, out):
    b = open(path, 'rb').read(); l = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + l]); blob = b[28 + l:]
    def img(t):
        tex = j['textures'][t['index']]
        src = tex.get('source', tex.get('extensions', {}).get('EXT_texture_webp', {}).get('source'))
        bv = j['bufferViews'][j['images'][src]['bufferView']]; o = bv.get('byteOffset', 0)
        return Image.open(io.BytesIO(blob[o:o + bv['byteLength']])).convert('RGB')
    m = j['materials'][0]; p = m.get('pbrMetallicRoughness', {})
    img(p['baseColorTexture']).save(f'{out}/albedo.png')
    if 'normalTexture' in m: img(m['normalTexture']).save(f'{out}/normal.png')
    else: Image.new('RGB', (64, 64), (128, 128, 255)).save(f'{out}/normal.png')
    if 'metallicRoughnessTexture' in p: img(p['metallicRoughnessTexture']).save(f'{out}/mr.png')
    else: Image.new('RGB', (64, 64), (255, 160, 0)).save(f'{out}/mr.png')

def sample(img, uv):
    a = np.asarray(img); h, w = a.shape[:2]
    x = np.clip((uv[:, 0] % 1) * w, 0, w - 1).astype(int); y = np.clip((uv[:, 1] % 1) * h, 0, h - 1).astype(int)
    return a[y, x]

def normalize(pos, nrm, yaw, height=None, length=None):
    """Rotate about Y by yaw degrees (source glTF faces +Z; yaw=180 makes it face -Z), ground it, scale."""
    t = np.radians(yaw); c, s = np.cos(t), np.sin(t)
    R = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]], np.float32)
    pos = pos @ R.T; nrm = nrm @ R.T
    lo, hi = pos.min(0), pos.max(0); ext = hi - lo
    k = height / ext[1] if height else length / ext[2]
    off = np.array([(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2], np.float32)
    return (pos - off) * k, nrm, (lambda p: ((np.asarray(p, np.float32) @ R.T) - off) * k)

def ortho(pos, nrm, col, path, bones=None, marks=None, S=900):
    """Side (looking from +X: -Z/front on the right), front (looking from -Z) and top views with a metric grid."""
    lo, hi = pos.min(0), pos.max(0); ext = (hi - lo).max() * 1.08; c = (lo + hi) / 2
    views = [('side  h=z(-front right) v=y', 2, 1, -1, 0, 1), ('front h=x(+X left) v=y', 0, 1, -1, 2, -1), ('top   h=x v=z(-front up)', 0, 2, 1, 1, 1)]
    sheet = Image.new('RGB', (S * 3, S), (30, 30, 34))
    step = [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25][np.searchsorted([0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25], ext / 14)]
    for vi, (name, a, b, sa, d, sd) in enumerate(views):
        sb = -1 if b == 1 else 1
        def P(p):
            p = np.atleast_2d(p)
            return np.stack([(sa * (p[:, a] - c[a]) / ext + 0.5) * S, (sb * (p[:, b] - c[b]) / ext + 0.5) * S], 1)
        q = P(pos).astype(int); order = np.argsort(pos[:, d] * sd)
        img = np.full((S, S, 3), 34, np.uint8)
        shade = 0.45 + 0.55 * np.clip(nrm[:, d] * sd * 0.7 + nrm[:, 1] * 0.4, 0, 1)
        cc = (col * shade[:, None]).astype(np.uint8)
        r = 2 if len(pos) > 20000 else 3
        for dx in range(-r, r + 1):
            for dy in range(-r, r + 1):
                img[np.clip(q[order, 1] + dy, 0, S - 1), np.clip(q[order, 0] + dx, 0, S - 1)] = cc[order]
        im = Image.fromarray(img); dr = ImageDraw.Draw(im)
        for v in np.arange(np.floor((c[a] - ext / 2) / step) * step, c[a] + ext / 2, step):
            x = (sa * (v - c[a]) / ext + 0.5) * S; dr.line([(x, 0), (x, S)], fill=(90, 90, 110) if abs(v) > 1e-6 else (200, 200, 80)); dr.text((x + 2, S - 14), f'{v:g}', fill='white')
        for v in np.arange(np.floor((c[b] - ext / 2) / step) * step, c[b] + ext / 2, step):
            y = (sb * (v - c[b]) / ext + 0.5) * S; dr.line([(0, y), (S, y)], fill=(90, 90, 110) if abs(v) > 1e-6 else (200, 200, 80)); dr.text((2, y + 1), f'{v:g}', fill='white')
        for bn in bones or []:
            h, t = P(np.array([bn['head'], bn['tail']]))
            dr.line([tuple(h), tuple(t)], fill=(0, 255, 255), width=2); dr.ellipse([h[0] - 4, h[1] - 4, h[0] + 4, h[1] + 4], fill=(255, 60, 60))
            if vi == 0 and not bn['name'].endswith('L') or vi != 0 and vi == 1: dr.text((h[0] + 5, h[1] - 10), bn['name'], fill=(255, 255, 0))
        for n, p in (marks or {}).items():
            h = P(np.array(p))[0]; dr.rectangle([h[0] - 5, h[1] - 5, h[0] + 5, h[1] + 5], outline=(80, 255, 80), width=2); dr.text((h[0] + 6, h[1]), n, fill=(80, 255, 80))
        dr.text((40, 5), name, fill='white')
        sheet.paste(im, (vi * S, 0))
    sheet.save(path)
