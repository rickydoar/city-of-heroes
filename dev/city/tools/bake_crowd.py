"""Bake Microsoft Rocketbox (MIT) avatars + animations into a compact GPU-skinning crowd pack.
Usage: blender -b --python bake_crowd.py -- <rocketbox checkout> <out dir>
"""
import bpy, bmesh, sys, os, glob, json, struct, math
import numpy as np
from mathutils import Matrix, Vector, Quaternion

src, out = sys.argv[sys.argv.index('--') + 1:][:2]
os.makedirs(out, exist_ok=True)

AVATARS = ['Adults/Male_Adult_01', 'Adults/Male_Adult_04', 'Adults/Male_Adult_08', 'Adults/Male_Adult_12', 'Adults/Male_Adult_17',
           'Professions/Business_Male_02', 'Adults/Female_Adult_01', 'Adults/Female_Adult_04', 'Adults/Female_Adult_08',
           'Adults/Female_Adult_12', 'Adults/Female_Adult_14', 'Professions/Business_Female_01']
BONES = ['Pelvis', 'Spine', 'Spine1', 'Spine2', 'Neck', 'Head']
for s in 'LR':
    BONES += [f'{s} {b}' for b in ['Clavicle', 'UpperArm', 'Forearm', 'Hand', 'Thigh', 'Calf', 'Foot', 'Toe0']]
BONES = ['Bip01 ' + b for b in BONES]
BI = {b: i for i, b in enumerate(BONES)}
# name, file, fps, max seconds
CLIPS = [('walk', 'walk_neutral_01', 20, 9), ('walk2', 'walk_fast_01', 20, 9), ('run', 'run_fast_01', 24, 9), ('jog', 'run_neutral_01', 24, 9),
         ('idle', 'idle_neutral_01', 8, 8), ('look', 'idle_look_around_01', 8, 8), ('phone', 'cell_phone_textmessage', 8, 6),
         ('talk', 'gestic_talk_neutral_01', 10, 6), ('cheer', 'cheer_01', 15, 5), ('cheer2', 'cheer_03', 15, 5),
         ('clap', 'claphands_01', 15, 4), ('wave', 'wave_01', 15, 4), ('cower', 'crouch_idle', 10, 3), ('sit', 'sit_chair_idle_neutral_01', 6, 6)]

# Blender (faces -Y, Z up) -> three (faces -Z, Y up)
C = Matrix(((-1, 0, 0, 0), (0, 0, 1, 0), (0, 1, 0, 0), (0, 0, 0, 1)))


def load(f):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=f, use_image_search=False)
    return next(o for o in bpy.data.objects if o.type == 'ARMATURE')


def rigid(m):
    l, r, _ = m.decompose()
    return Matrix.Translation(l) @ r.to_matrix().to_4x4()


def bone_of(arm, name):
    b = arm.data.bones.get(name)
    while b and b.name not in BI:
        b = b.parent
    return BI[b.name] if b else 0


def load_img(path, size):
    im = bpy.data.images.load(path)
    im.scale(size, size)
    a = np.array(im.pixels[:], dtype=np.float32).reshape(size, size, 4)
    bpy.data.images.remove(im)
    return a


CELL = 768  # body 512 + head 256 + opacity 256
COLS, ROWS = 4, 6  # each cell 768x512
W, H = COLS * 768, 4 * 512
atlas = np.zeros((H, W, 4), dtype=np.float32)
atlas[..., 3] = 1


def extract(mesh_obj, arm, remap, cell, ratio):
    me = mesh_obj.data
    if ratio < 1:
        mod = mesh_obj.modifiers.new('d', 'DECIMATE')
        mod.ratio = ratio
        dg = bpy.context.evaluated_depsgraph_get()
        me = bpy.data.meshes.new_from_object(mesh_obj.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
        mesh_obj.modifiers.remove(mod)
    me.calc_loop_triangles()
    gmap = {g.index: bone_of(arm, g.name) for g in mesh_obj.vertex_groups}
    mw = mesh_obj.matrix_world
    vw = []
    for v in me.vertices:
        acc = {}
        for g in v.groups:
            if g.group in gmap and g.weight > 0:
                acc[gmap[g.group]] = acc.get(gmap[g.group], 0) + g.weight
        top = sorted(acc.items(), key=lambda t: -t[1])[:4] or [(0, 1.0)]
        tot = sum(w for _, w in top)
        top = [(b, w / tot) for b, w in top]
        p = mw @ v.co
        q = Vector()
        for b, w in top:
            q += (remap[b] @ p) * w
        vw.append((C @ q, top))
    uv = me.uv_layers.active.data
    cx, cy = (cell % COLS) * 768, (cell // COLS) * 512
    keys, pos, nrm, uvs, sk, idx = {}, [], [], [], [], []
    cn = me.corner_normals
    for t in me.loop_triangles:
        mname = me.materials[t.material_index].name
        if 'head' in mname: r = (cx + 512, cy, 256)
        elif 'opacity' in mname: r = (cx + 512, cy + 256, 256)
        else: r = (cx, cy, 512)
        for li in t.loops:
            vi = me.loops[li].vertex_index
            u, v = uv[li].uv
            u = min(max(u, 0.004), 0.996); v = min(max(v, 0.004), 0.996)
            n = cn[li].vector
            k = (vi, round(u * 2000), round(v * 2000), round(n.x * 8), round(n.y * 8), round(n.z * 8))
            if k not in keys:
                p, top = vw[vi]
                nn = (C.to_3x3() @ (remap[top[0][0]].to_3x3() @ n)).normalized()
                keys[k] = len(pos)
                pos.append(tuple(p)); nrm.append(tuple(nn))
                uvs.append(((r[0] + u * r[2]) / W, (r[1] + v * r[2]) / H))
                sk.append(top + [(0, 0.0)] * (4 - len(top)))
            idx.append(keys[k])
    return pos, nrm, uvs, sk, idx


blob = bytearray()
meta = {'bones': len(BONES), 'avatars': [], 'clips': {}}


def put(arr):
    while len(blob) % 4: blob.append(0)
    o = len(blob)
    b = arr.tobytes()
    blob.extend(b)
    return [o, len(arr.reshape(-1))]


ref = {}
for i, a in enumerate(AVATARS):
    name = a.split('/')[1]
    g = 'f' if 'Female' in name else 'm'
    d = f'{src}/Assets/Avatars/{a}'
    arm = load(f'{d}/Export/{name}.fbx')
    arm.data.pose_position = 'REST'
    bpy.context.view_layer.update()
    bind = [rigid(arm.matrix_world @ arm.data.bones[b].matrix_local) for b in BONES]
    ref.setdefault(g, bind)
    remap = [ref[g][k] @ bind[k].inverted() for k in range(len(BONES))]
    cx, cy = (i % COLS) * 768, (i // COLS) * 512
    for part, (ox, oy, s) in {'body': (0, 0, 512), 'head': (512, 0, 256), 'opacity': (512, 256, 256)}.items():
        fs = glob.glob(f'{d}/Textures/*{part}*color.tga')
        if fs:
            im = load_img(fs[0], s)
            if part != 'opacity': im[..., 3] = 1
            else:
                # bleed colour into transparent texels
                m = im[..., 3] > 0.5
                if m.any(): im[~m, :3] = im[m, :3].mean(0)
            atlas[cy + oy:cy + oy + s, cx + ox:cx + ox + s] = im
        else:
            print('MISSING', name, part, os.listdir(f'{d}/Textures'))
    mo = next(o for o in bpy.data.objects if o.type == 'MESH')
    for m in list(mo.modifiers): mo.modifiers.remove(m)
    entry = {'name': name, 'g': g, 'lods': []}
    for ratio in (0.55, 0.12):
        pos, nrm, uvs, sk, idx = extract(mo, arm, remap, i, ratio)
        entry['lods'].append({
            'pos': put(np.round(np.array(pos) * 8000).astype(np.int16)),
            'nrm': put(np.round(np.array(nrm) * 127).astype(np.int8)),
            'uv': put(np.round(np.array(uvs) * 65535).astype(np.uint16)),
            'bi': put(np.array([[b for b, _ in s] for s in sk], dtype=np.uint8)),
            'bw': put(np.array([[round(w * 255) for _, w in s] for s in sk], dtype=np.uint8)),
            'idx': put(np.array(idx, dtype=np.uint16)),
        })
        print(name, ratio, len(pos), len(idx) // 3)
    meta['avatars'].append(entry)


def rot_about(M, pivot, R):
    return Matrix.Translation(pivot) @ R.to_4x4() @ Matrix.Translation(-pivot) @ M


def aim(pose, bone, child, chain, target):
    b, c = BI['Bip01 ' + bone], BI['Bip01 ' + child]
    p = pose[b].translation.copy()
    cur = (pose[c].translation - p).normalized()
    R = cur.rotation_difference((target - p).normalized()).to_matrix()
    for n in chain:
        k = BI['Bip01 ' + n]
        pose[k] = rot_about(pose[k], p, R)


def cower(pose, t):
    # hunch forward and cover the head with both arms. Character faces -Y.
    sh = math.sin(t * math.tau * 3) * 0.02
    piv = pose[BI['Bip01 Spine1']].translation.copy()
    R = Matrix.Rotation(0.55 + sh, 3, 'X')
    for n in BONES:
        if not any(s in n for s in ('Pelvis', 'Thigh', 'Calf', 'Foot', 'Toe0')) and n != 'Bip01 Spine':
            pose[BI[n]] = rot_about(pose[BI[n]], piv, R)
    head = pose[BI['Bip01 Head']].translation.copy()
    for s, sx in (('L', 1), ('R', -1)):
        sh_p = pose[BI[f'Bip01 {s} UpperArm']].translation.copy()
        elbow = sh_p + Vector((sx * 0.06, -0.22, 0.08 + sh))
        aim(pose, f'{s} UpperArm', f'{s} Forearm', [f'{s} UpperArm', f'{s} Forearm', f'{s} Hand'], elbow)
        aim(pose, f'{s} Forearm', f'{s} Hand', [f'{s} Forearm', f'{s} Hand'], head + Vector((sx * 0.02, -0.08, 0.2)))


frames = []
for g in 'mf':
    inv = [m.inverted() for m in ref[g]]
    meta['clips'][g] = {}
    for cname, fname, fps, mx in CLIPS:
        f = glob.glob(f'{src}/Assets/Animations/*/{g}_{fname}.max.fbx')[0]
        arm = load(f)
        act = arm.animation_data.action
        f0, f1 = int(act.frame_range[0]), int(act.frame_range[1])
        sc = bpy.context.scene
        moving = cname in ('walk', 'walk2', 'run', 'jog')
        if not moving: f1 = min(f1, f0 + int(mx * 30))
        sc.frame_set(f0); p0 = (arm.matrix_world @ arm.pose.bones['Bip01 Pelvis'].head).copy()
        sc.frame_set(f1); p1 = (arm.matrix_world @ arm.pose.bones['Bip01 Pelvis'].head).copy()
        dur = (f1 - f0) / 30
        n = max(2, round(dur * fps))
        speed = (p1 - p0).xy.length / dur if moving else 0
        meta['clips'][g][cname] = {'start': len(frames), 'n': n, 'dur': dur, 'speed': speed}
        print(g, cname, dur, speed)
        for k in range(n):
            fr = f0 + (f1 - f0) * k / n
            sc.frame_set(int(fr), subframe=fr - int(fr))
            off = (p0.lerp(p1, k / n)) if moving else p0
            T = Matrix.Translation((-off.x, -off.y, 0))
            pose = [T @ rigid(arm.matrix_world @ arm.pose.bones[b].matrix) for b in BONES]
            if cname == 'cower': cower(pose, k / n)
            row = []
            for b in range(len(BONES)):
                M = C @ pose[b] @ inv[b] @ C.inverted()
                for r in range(3): row.extend(M[r])
            frames.append(row)

meta['frames'] = len(frames)
meta['anim'] = put(np.array(frames, dtype=np.float16))
js = json.dumps(meta).encode()
while len(js) % 4: js += b' '
with open(f'{out}/crowd.bin', 'wb') as fh:
    fh.write(struct.pack('<I', len(js))); fh.write(js); fh.write(blob)

im = bpy.data.images.new('atlas', W, H, alpha=True)
im.pixels.foreach_set(atlas.reshape(-1))
sc = bpy.context.scene
sc.render.image_settings.file_format = 'WEBP'
sc.render.image_settings.color_mode = 'RGBA'
sc.render.image_settings.quality = 82
sc.view_settings.view_transform = 'Standard'
im.save_render(f'{out}/crowd.webp', scene=sc)
