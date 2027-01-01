"""blender -b --python pack_model.py -- in.gltf out.glb max_tris tex_size"""
import bpy, sys
src, dst, max_tris, tex = sys.argv[sys.argv.index('--') + 1:]
max_tris, tex = int(max_tris), int(tex)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
tris = sum(len(o.data.polygons) for o in meshes)
print('TRIS', src, tris, [o.name for o in meshes][:12])
for o in meshes:
    if tris > max_tris:
        m = o.modifiers.new('d', 'DECIMATE'); m.ratio = max_tris / tris
for im in bpy.data.images:
    if im.size[0] > tex: im.scale(tex, tex)
bpy.ops.export_scene.gltf(filepath=dst, export_format='GLB', export_apply=True, export_image_format='JPEG', export_jpeg_quality=82, export_yup=True)
