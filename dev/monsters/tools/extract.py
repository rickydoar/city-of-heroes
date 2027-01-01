# blender -b --python extract.py -- in.glb outdir target_tris [action frame]
# Imports a GLB, joins meshes, decimates, and dumps arrays (three.js axes) + textures.
# With an action name the mesh is frozen in that pose. Several materials are packed into one atlas.
import bpy, bmesh, sys, os, json, math
import numpy as np
args = sys.argv[sys.argv.index('--') + 1:]
src, out, target = args[:3]
action = args[3] if len(args) > 3 else None
target = int(target); os.makedirs(out, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.data.objects if o.type == 'MESH' and len(o.data.materials)]
arm = next((o for o in bpy.data.objects if o.type == 'ARMATURE'), None)
if arm:
    if action:
        act = bpy.data.actions[action]
        ad = arm.animation_data or arm.animation_data_create()
        for t in ad.nla_tracks: t.mute = True
        ad.action = act
        if hasattr(ad, 'action_slot') and act.slots: ad.action_slot = act.slots[0]
        bpy.context.scene.frame_set(int(args[4]))
        bones = {b.name: [list(arm.matrix_world @ b.head), b.parent.name if b.parent else None] for b in arm.pose.bones}
    else:
        arm.data.pose_position = 'REST'
        bones = {b.name: [list(arm.matrix_world @ b.head_local), b.parent.name if b.parent else None] for b in arm.data.bones}
    json.dump(bones, open(out + '/bones.json', 'w'))
bpy.context.view_layer.update()
for o in meshes:
    if action:
        bpy.context.view_layer.objects.active = o
        for m in list(o.modifiers): bpy.ops.object.modifier_apply(modifier=m.name)
    mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw
    for m in list(o.modifiers): o.modifiers.remove(m)
    if o.data.shape_keys:
        bpy.context.view_layer.objects.active = o; o.shape_key_clear()

def find_img(sock, depth=0):
    for l in sock.links:
        n = l.from_node
        if n.type == 'TEX_IMAGE': return n.image
        if depth < 4:
            for s in n.inputs:
                r = find_img(s, depth + 1)
                if r: return r
KEYS = [('Base Color', 'albedo', (0.5, 0.5, 0.5)), ('Normal', 'normal', (0.5, 0.5, 1.0)), ('Roughness', 'mr', (1, 0.5, 0))]
def imgs(mat):
    n = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    return {nm: find_img(n.inputs[k]) for k, nm, _ in KEYS}

mats = []
for o in meshes:
    for m in o.data.materials:
        if m not in mats: mats.append(m)
if len(mats) == 1:
    for nm, im in imgs(mats[0]).items():
        if im: im.filepath_raw = f'{out}/{nm}.png'; im.file_format = 'PNG'; im.save()
else:
    # atlas: largest materials get the big cells
    area = {m.name: sum(len(o.data.polygons) for o in meshes if o.data.materials[0] == m) for m in mats}
    mats.sort(key=lambda m: -area[m.name])
    cells = [(0, 0, .5), (.5, 0, .5), (0, .5, .5), (.5, .5, .25), (.75, .5, .25), (.5, .75, .25), (.75, .75, .25)]
    S = 2048
    for k, nm, dflt in KEYS:
        atlas = np.ones((S, S, 4), np.float32); atlas[..., :3] = dflt
        for m, (cx, cy, cs) in zip(mats, cells):
            im = imgs(m)[nm]; px = int(cs * S)
            if not im: continue
            im = im.copy(); im.scale(px, px); a = np.empty(px * px * 4, np.float32); im.pixels.foreach_get(a)
            atlas[int(cy * S):int(cy * S) + px, int(cx * S):int(cx * S) + px] = a.reshape(px, px, 4)
        atlas[..., 3] = 1
        o_im = bpy.data.images.new(nm, S, S); o_im.pixels.foreach_set(atlas.ravel())
        o_im.filepath_raw = f'{out}/{nm}.png'; o_im.file_format = 'PNG'; o_im.save()
    for o in meshes:
        cx, cy, cs = cells[mats.index(o.data.materials[0])]
        uv = o.data.uv_layers.active.data; a = np.empty(len(uv) * 2, np.float32); uv.foreach_get('uv', a)
        uv.foreach_set('uv', (np.clip(a.reshape(-1, 2), 0.002, 0.998) * cs + [cx, cy]).ravel().astype(np.float32))
        o.data.uv_layers.active.name = 'UV'

bpy.ops.object.select_all(action='DESELECT')
for o in meshes: o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1: bpy.ops.object.join()
o = bpy.context.view_layer.objects.active
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
me = o.data
bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5 * max(o.dimensions)); bm.to_mesh(me); bm.free()
ntri = sum(len(p.vertices) - 2 for p in me.polygons)
groups = [g.name for g in o.vertex_groups]
if groups: json.dump(groups, open(out + '/groups.json', 'w'))
def dump(name, tgt):
    ob = o.copy(); ob.data = o.data.copy(); bpy.context.scene.collection.objects.link(ob)
    if tgt < ntri:
        m = ob.modifiers.new('d', 'DECIMATE'); m.ratio = tgt / ntri; m.use_collapse_triangulate = True
    dg = bpy.context.evaluated_depsgraph_get(); ev = ob.evaluated_get(dg); d = ev.to_mesh()
    d.calc_loop_triangles()
    nv = len(d.vertices); co = np.empty(nv * 3, np.float32); d.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
    vn = np.empty(nv * 3, np.float32); d.vertices.foreach_get('normal', vn); vn = vn.reshape(-1, 3)
    nl = len(d.loops); uv = np.empty(nl * 2, np.float32); d.uv_layers.active.data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
    lv = np.empty(nl, np.int32); d.loops.foreach_get('vertex_index', lv)
    nt = len(d.loop_triangles); tl = np.empty(nt * 3, np.int32); d.loop_triangles.foreach_get('loops', tl)
    key = np.stack([lv, np.round(uv[:, 0] * 8192), np.round(uv[:, 1] * 8192)], 1).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    vi = lv[first]; P = co[vi]; N = vn[vi]; U = uv[first].copy(); U[:, 1] = 1 - U[:, 1]
    cv = lambda a: np.stack([a[:, 0], a[:, 2], -a[:, 1]], 1)
    extra = {}
    if groups:
        gi = np.zeros((nv, 4), np.int32); gw = np.zeros((nv, 4), np.float32)
        for v in d.vertices:
            for j, g in enumerate(sorted(v.groups, key=lambda g: -g.weight)[:4]): gi[v.index, j] = g.group; gw[v.index, j] = g.weight
        extra = dict(GI=gi[vi], GW=gw[vi])
    np.savez(f'{out}/{name}.npz', P=cv(P), N=cv(N), U=U, I=inv.reshape(-1)[tl].astype(np.int32), W=vi, **extra)
    print('DUMP', name, nt, len(vi))
dump('hi', target); dump('lo', target // 4)
