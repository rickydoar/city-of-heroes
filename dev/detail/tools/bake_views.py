# blender -b --python bake_views.py -- model.glb outdir object_prefix [views]
# Renders orthographic albedo, camera-space normal and AO/roughness/metal views of one object.
import bpy, sys, os, json, math
from mathutils import Vector, Matrix
args = sys.argv[sys.argv.index('--') + 1:]
src, out, prefix = args[:3]
views = (args[3] if len(args) > 3 else 'front,side,top').split(',')
os.makedirs(out, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
keep = []
for o in list(bpy.data.objects):
    if o.type == 'MESH':
        if o.name == prefix: keep.append(o)
        else: o.hide_render = True
bb = [o.matrix_world @ Vector(c) for o in keep for c in o.bound_box]
lo = Vector([min(v[i] for v in bb) for i in range(3)]); hi = Vector([max(v[i] for v in bb) for i in range(3)])
c = (lo + hi) / 2; s = hi - lo
sc = bpy.context.scene
sc.render.engine = 'CYCLES'; sc.cycles.samples = 16; sc.cycles.use_denoising = False
sc.render.film_transparent = True
sc.render.image_settings.color_mode = 'RGBA'
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
cam.data.type = 'ORTHO'
V = {  # right, up, back (toward camera)
 'front': ((1,0,0),(0,0,1),(0,-1,0)), 'back': ((-1,0,0),(0,0,1),(0,1,0)),
 'side': ((0,1,0),(0,0,1),(1,0,0)), 'left': ((0,-1,0),(0,0,1),(-1,0,0)), 'top': ((1,0,0),(0,1,0),(0,0,1))}
mats = {m for o in keep for m in o.data.materials}
def src_of(sock):
    return sock.links[0].from_socket if sock.links else None
info = {}
for v in views:
    R, U, B = [Vector(a) for a in V[v]]
    w = abs(s.dot(R)); h = abs(s.dot(U))
    M = Matrix((R, U, B)).transposed().to_4x4(); M.translation = c + B * 10
    cam.matrix_world = M; cam.data.ortho_scale = max(w, h)
    k = 768 / max(w, h)
    sc.render.resolution_x = round(w * k); sc.render.resolution_y = round(h * k)
    info[v] = [w, h]
    for mode in ('albedo', 'normal', 'arm'):
        for m in mats:
            nt = m.node_tree; N = nt.nodes; L = nt.links
            for n in [n for n in N if n.label == 'tmp']: N.remove(n)
            def new(t):
                n = N.new(t); n.label = 'tmp'; return n
            b = N['Principled BSDF']; em = new('ShaderNodeEmission')
            L.new(em.outputs[0], N['Material Output'].inputs[0])
            def feed(dst, sock):
                f = src_of(sock)
                if f: L.new(f, dst)
                else: dst.default_value = sock.default_value
            if mode == 'albedo':
                feed(em.inputs[0], b.inputs['Base Color'])
            elif mode == 'normal':
                nrm = src_of(b.inputs['Normal']) or new('ShaderNodeNewGeometry').outputs['Normal']
                cc = new('ShaderNodeCombineColor')
                for i, ax in enumerate((R, U, B)):
                    d = new('ShaderNodeVectorMath'); d.operation = 'DOT_PRODUCT'; d.inputs[1].default_value = ax
                    L.new(nrm, d.inputs[0])
                    mm = new('ShaderNodeMath'); mm.operation = 'MULTIPLY_ADD'; mm.inputs[1].default_value = .5; mm.inputs[2].default_value = .5
                    L.new(d.outputs['Value'], mm.inputs[0]); L.new(mm.outputs[0], cc.inputs[i])
                L.new(cc.outputs[0], em.inputs[0])
            else:
                cc = new('ShaderNodeCombineColor')
                ao = new('ShaderNodeAmbientOcclusion'); ao.inputs['Distance'].default_value = 0.25; ao.samples = 8
                L.new(ao.outputs['AO'], cc.inputs[0]); feed(cc.inputs[1], b.inputs['Roughness']); feed(cc.inputs[2], b.inputs['Metallic'])
                L.new(cc.outputs[0], em.inputs[0])
        sc.view_settings.view_transform = 'Standard' if mode == 'albedo' else 'Raw'
        sc.render.filepath = f'{out}/{prefix}_{v}_{mode}.png'
        bpy.ops.render.render(write_still=True)
json.dump(info, open(f'{out}/{prefix}.json', 'w'))
