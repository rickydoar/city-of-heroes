"""Decimates a scanned rock for orbiting debris. Run: blender -b -P build_rock.py -- <in.glb> <out.json>"""
import json, sys
import bpy, bmesh
from mathutils import Vector

src, out = sys.argv[sys.argv.index('--') + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
ob = next(o for o in bpy.context.scene.objects if o.type == 'MESH')
bpy.context.view_layer.objects.active = ob
ob.select_set(True)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
bm = bmesh.new(); bm.from_mesh(ob.data)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
bm.to_mesh(ob.data); bm.free()
mod = ob.modifiers.new('d', 'DECIMATE'); mod.ratio = 500 / max(1, len(ob.data.polygons))
bpy.ops.object.modifier_apply(modifier='d')
me = ob.data; me.calc_loop_triangles()
vs = [Vector((v.co.x, v.co.z, -v.co.y)) for v in me.vertices]
lo = Vector([min(v[i] for v in vs) for i in range(3)]); hi = Vector([max(v[i] for v in vs) for i in range(3)])
c, r = (lo + hi) / 2, max(hi - lo) / 2
json.dump({'p': [round(x, 3) for v in vs for x in (v - c) / r], 'i': [i for t in me.loop_triangles for i in t.vertices]}, open(out, 'w'), separators=(',', ':'))
print('rock tris', len(me.loop_triangles))
