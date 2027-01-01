"""Blender: decimate Poly Haven rock scans, remap UVs into a 4x2 atlas, export rocks.glb.
blender -b -P build_rocks.py -- <src_root> <out.glb>
"""
import bpy, bmesh, sys, glob, os, math
from mathutils import Vector, Matrix
src, out = sys.argv[sys.argv.index('--') + 1:]
# (name, scan, high tris, low tris)
SCANS = [('b0', 'namaqualand_boulder_03', 5000, 500), ('b1', 'namaqualand_boulder_04', 5000, 500),
         ('b2', 'boulder_01', 5000, 500), ('b3', 'namaqualand_boulder_06', 5000, 500),
         ('l0', 'namaqualand_boulder_02', 5000, 500), ('l1', 'namaqualand_boulder_05', 4000, 500),
         ('l2', 'rock_07', 4000, 500), ('c0', 'namaqualand_cliff_01', 12000, 1500)]
bpy.ops.wm.read_factory_settings(use_empty=True)
for i, (name, scan, hi, lo) in enumerate(SCANS):
    f = glob.glob(f'{src}/**/{scan}*.gltf', recursive=True)[0]
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=f)
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == 'MESH']
    bpy.ops.object.select_all(action='DESELECT')
    for o in meshes: o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    if len(meshes) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for x in new:
        try:
            if x != o: bpy.data.objects.remove(x)
        except ReferenceError: pass
    me = o.data
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    # keep only the largest connected island
    seen=set(); islands=[]
    for v in bm.verts:
        if v in seen: continue
        st=[v]; seen.add(v); isl=[]
        while st:
            x=st.pop(); isl.append(x)
            for e in x.link_edges:
                y=e.other_vert(x)
                if y not in seen: seen.add(y); st.append(y)
        islands.append(isl)
    islands.sort(key=len)
    for isl in islands[:-1]: bmesh.ops.delete(bm, geom=isl, context='VERTS')
    bm.to_mesh(me); bm.free()
    vs = [v.co for v in me.vertices]
    mn = Vector([min(v[k] for v in vs) for k in range(3)]); mx = Vector([max(v[k] for v in vs) for k in range(3)])
    c = (mn + mx) / 2; d = mx - mn
    M = Matrix.Translation(-c)
    # put the longest horizontal axis on Blender X
    if d.y > d.x: M = Matrix.Rotation(math.pi / 2, 4, 'Z') @ M
    s = 2.0 / max(d)
    me.transform(Matrix.Scale(s, 4) @ M)
    col, row = i % 4, i // 4
    pad = 0.004
    for l in me.uv_layers[0].data:
        u, v = l.uv
        u = min(max(u, 0), 1); v = min(max(v, 0), 1)
        # image row 0 is top; blender v is up
        l.uv = ((col + pad + u * (1 - 2 * pad)) / 4, (1 - row + pad + v * (1 - 2 * pad)) / 2)
    me.materials.clear()
    tris = sum(len(p.vertices) - 2 for p in me.polygons)
    for suffix, target in (('', hi), ('_lo', lo)):
        ob = o.copy(); ob.data = me.copy(); bpy.context.collection.objects.link(ob)
        ob.name = ob.data.name = name + suffix
        bpy.context.view_layer.objects.active = ob
        m = ob.modifiers.new('d', 'DECIMATE'); m.ratio = min(1, target / tris)
        bpy.ops.object.modifier_apply(modifier='d')
        for p in ob.data.polygons: p.use_smooth = True
        if ob.data.has_custom_normals:
            bpy.ops.mesh.customdata_custom_splitnormals_clear()
        print('ROCK', ob.name, len(ob.data.polygons), tuple(round(x, 2) for x in ob.dimensions))
    bpy.data.objects.remove(o)
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', export_materials='NONE', export_yup=True, export_texcoords=True, export_normals=True)
