# blender -b -P extract.py -- in.glb outdir target_tris
# Dumps a decimated mesh in glTF space (+Y up) to outdir/mesh.npz, plus source skin data if present.
import bpy, bmesh, sys, os, json
import numpy as np

src, out, target = sys.argv[sys.argv.index('--') + 1:]
target = int(target)
os.makedirs(out, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src, merge_vertices=True)

arm = next((o for o in bpy.data.objects if o.type == 'ARMATURE'), None)
meshes = [o for o in bpy.data.objects if o.type == 'MESH' and o.data.materials]
if arm:
    arm.data.pose_position = 'REST'
    if arm.animation_data: arm.animation_data.action = None
bpy.context.view_layer.update()

def g(v):  # blender -> gltf
    return np.stack([v[:, 0], v[:, 2], -v[:, 1]], 1)

if arm:
    bones = {b.name: {'head': g(np.array([arm.matrix_world @ b.head_local]))[0].tolist(),
                      'tail': g(np.array([arm.matrix_world @ b.tail_local]))[0].tolist(),
                      'parent': b.parent.name if b.parent else None} for b in arm.data.bones}
    json.dump(bones, open(os.path.join(out, 'srcbones.json'), 'w'), indent=1)

for o in bpy.data.objects: o.select_set(False)
for o in meshes:
    for m in list(o.modifiers): o.modifiers.remove(m)
    mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw
    o.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1: bpy.ops.object.join()
o = bpy.context.view_layer.objects.active
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
me = o.data
bm = bmesh.new(); bm.from_mesh(me)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=max(o.dimensions) * 1e-5)
bmesh.ops.triangulate(bm, faces=bm.faces)
bm.to_mesh(me); bm.free()
n = len(me.polygons)
if n > target:
    d = o.modifiers.new('d', 'DECIMATE'); d.ratio = target / n; d.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier='d')
me = o.data
for p in me.polygons: p.use_smooth = True
if me.has_custom_normals: bpy.ops.mesh.customdata_custom_splitnormals_clear()
me.calc_loop_triangles()

nv = len(me.vertices); nl = len(me.loops); nt = len(me.loop_triangles)
co = np.empty(nv * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)
no = np.empty(nv * 3, np.float32); me.vertices.foreach_get('normal', no); no = no.reshape(-1, 3)
lv = np.empty(nl, np.int32); me.loops.foreach_get('vertex_index', lv)
uv = np.empty(nl * 2, np.float32); me.uv_layers.active.data.foreach_get('uv', uv); uv = uv.reshape(-1, 2); uv[:, 1] = 1 - uv[:, 1]
tl = np.empty(nt * 3, np.int32); me.loop_triangles.foreach_get('loops', tl)
# split vertices on uv seams
key = np.concatenate([lv[:, None], np.round(uv * 65535).astype(np.int32)], 1)
_, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
inv = inv.reshape(-1)
vid = lv[first]
extra = {}
if arm and o.vertex_groups:
    names = [vg.name for vg in o.vertex_groups]
    W = np.zeros((nv, len(names)), np.float32)
    for v in me.vertices:
        for ge in v.groups: W[v.index, ge.group] = ge.weight
    extra = {'srcW': W[vid], 'srcNames': np.array(names)}
np.savez(os.path.join(out, 'mesh.npz'), pos=g(co[vid]), nrm=g(no[vid]), uv=uv[first], idx=inv[tl].astype(np.uint32), weld=vid, **extra)
print('EXTRACTED', nv, 'verts', nt, 'tris')
