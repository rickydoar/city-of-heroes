"""Pack CC0 PBR sets into the texture-array layers used by src/landmarks3/materials.ts.
usage: python3 pack_textures.py <dir with <asset>/{diff,nor_gl,rough,ao}.jpg> <out dir>
Each layer: <name>_c.webp (albedo * AO, neutralised for tintable layers) and <name>_n.webp (normal x, normal y, roughness)."""
import sys, os, json
import numpy as np
from PIL import Image

# name, source, neutralise (0 keep colour .. 1 greyscale), contrast, tile metres
LAYERS = [
    ('plaster', 'white_stucco_02', 1.0, 1.6),
    ('ashlar', 'sandstone_blocks_08', 0.8, 1.8),
    ('concrete', 'concrete_wall_008', 1.0, 1.8),
    ('worn', 'dirty_concrete', 0.85, 0.8),
    ('brick', 'Bricks059', 0.15, 1.0),
    ('siding', 'WoodSiding009', 1.0, 1.5),
    ('paint', 'PaintedWood009C', 1.0, 0.7),
    ('shingle', 'grey_roof_01', 1.0, 1.0),
    ('slate', 'RoofingTiles013A', 1.0, 1.6),
    ('clay', 'clay_roof_tiles_02', 0.1, 0.9),
    ('metal', 'Metal032', 1.0, 1.5),
    ('rust', 'rusty_metal_02', 0.1, 0.9),
    ('grass', 'Grass004', 0.1, 1.0),
    ('paving', 'concrete_pavement', 0.8, 1.2),
    ('rubble', 'concrete_debris', 0.6, 1.2),
    ('rock', 'rock_face_03', 0.7, 1.0),
    ('wood', 'wood_planks_grey', 0.9, 1.0),
    ('tar', 'Concrete030', 1.0, 1.2),
    ('corrugated', 'corrugated_iron', 1.0, 1.5),
    ('rustic', 'Bricks066', 1.0, 1.0),
]

def load(d, k, size):
    p = os.path.join(d, k + '.jpg')
    if not os.path.exists(p): return None
    im = Image.open(p).convert('RGB')
    a = np.asarray(im, dtype=np.float32) / 255
    h, w = a.shape[:2]
    if w == 2 * h: a = np.concatenate([a, a], 0)
    elif h == 2 * w: a = np.concatenate([a, a], 1)
    im = Image.fromarray((a * 255).astype(np.uint8)).resize((size, size), Image.LANCZOS)
    return np.asarray(im, dtype=np.float32) / 255

def main(src, out):
    os.makedirs(out, exist_ok=True)
    meta = []
    for name, asset, neu, con in LAYERS:
        d = os.path.join(src, asset)
        c = load(d, 'diff', 1024)
        ao = load(d, 'ao', 1024)
        if ao is not None: c = c * (0.35 + 0.65 * ao)
        lum = (c * [0.299, 0.587, 0.114]).sum(2, keepdims=True)
        c = c * (1 - neu) + lum * neu
        m = c.reshape(-1, 3).mean(0)
        if neu >= 0.6:
            c = 0.78 + (c / m.mean() - 1) * con * 0.78
        else:
            mm = m.mean(); c = mm + (c - mm) * con
        c = np.clip(c, 0, 1)
        Image.fromarray((c * 255).astype(np.uint8)).save(f'{out}/{name}_c.webp', quality=82)
        n = load(d, 'nor_gl', 1024)
        r = load(d, 'rough', 1024)
        r = r[..., 0] if r is not None else np.full((1024, 1024), 0.8)
        packed = np.stack([n[..., 0], n[..., 1], r], 2)
        Image.fromarray((packed * 255).astype(np.uint8)).save(f'{out}/{name}_n.webp', quality=85)
        lin = (c ** 2.2).reshape(-1, 3).mean(0)
        meta.append(dict(name=name, asset=asset, tint=neu >= 0.6, mean=[round(float(v), 3) for v in lin], rough=round(float(r.mean()), 2)))
    print(json.dumps(meta))

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
