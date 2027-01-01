"""Blender: pack Poly Haven props for the harness into one GLB each. blender -b -P build_props.py -- <src> <out>"""
import bpy, sys, glob, os
src, out = sys.argv[sys.argv.index('--') + 1:]
for name, budget in [('concrete_road_barrier', 3000), ('Barrel_01', 1500), ('wooden_crate_01', 2500), ('covered_car', 8000), ('old_tyre', 1200), ('cement_bag', 800)]:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glob.glob(f'{src}/**/{name}_1k.gltf', recursive=True)[0])
    ms = [o for o in bpy.data.objects if o.type == 'MESH']
    bpy.ops.object.select_all(action='DESELECT')
    for o in ms: o.select_set(True)
    bpy.context.view_layer.objects.active = ms[0]
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if len(ms) > 1: bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    tris = sum(len(p.vertices) - 2 for p in o.data.polygons)
    if tris > budget:
        m = o.modifiers.new('d', 'DECIMATE'); m.ratio = budget / tris; bpy.ops.object.modifier_apply(modifier='d')
    for im in bpy.data.images:
        if im.size[0] > 512: im.scale(512, 512)
    bpy.ops.export_scene.gltf(filepath=os.path.join(out, name.lower() + '.glb'), export_format='GLB', export_image_format='JPEG', export_jpeg_quality=80)
