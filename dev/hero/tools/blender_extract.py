"""Run inside Blender: dump Rocketbox meshes and animations to npz in game space (+Y up, -Z forward).
blender -b --python blender_extract.py -- <out_dir> <files...>"""
import bpy, sys, os
import numpy as np
from mathutils import Matrix

args = sys.argv[sys.argv.index('--') + 1:]
out, files = args[0], args[1:]
os.makedirs(out, exist_ok=True)
# Blender (x left, -y fwd, z up) -> game (-x left, -z fwd, y up)
C = np.array([[-1, 0, 0, 0], [0, 0, 1, 0], [0, 1, 0, 0], [0, 0, 0, 1.0]])


def norm(m):
    m = C @ np.array(m)
    s = np.linalg.norm(m[:3, 0]); m[:3, :3] /= s
    return m


for f in files:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.fbx(filepath=f, ignore_leaf_bones=False, automatic_bone_orientation=False)
    arm = next(o for o in bpy.data.objects if o.type == 'ARMATURE')
    bones = [b for b in arm.data.bones]
    names = [b.name for b in bones]
    keep = [i for i, n in enumerate(names) if not any(k in n for k in ('Eye', 'Jaw', 'Lip', 'lip', 'Tongue', 'Mouth', 'Masseter', 'Caninus', 'Cheek', 'brow', 'Nose'))]
    name = os.path.basename(f).split('.')[0]
    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    rest = np.array([norm(arm.matrix_world @ bones[i].matrix_local) for i in keep])
    tails = np.array([(C @ np.array([*(arm.matrix_world @ bones[i].tail_local), 1]))[:3] for i in keep])
    kn = [names[i] for i in keep]
    if meshes:
        o = meshes[0]; me = o.data
        me.calc_loop_triangles()
        W = C @ np.array(o.matrix_world)
        v = np.array([vt.co[:] for vt in me.vertices]); v = v @ W[:3, :3].T + W[:3, 3]
        # map every group to a kept ancestor
        gmap = {}
        for g in o.vertex_groups:
            b = arm.data.bones.get(g.name)
            while b is not None and b.name not in kn: b = b.parent
            if b is not None: gmap[g.index] = kn.index(b.name)
        wt = np.zeros((len(v), len(kn)), np.float32)
        for vt in me.vertices:
            for g in vt.groups:
                if g.group in gmap: wt[vt.index, gmap[g.group]] += g.weight
        uv = me.uv_layers[0].data
        tv = np.array([t.vertices[:] for t in me.loop_triangles])
        tuv = np.array([[uv[l].uv[:] for l in t.loops] for t in me.loop_triangles])
        tn = np.array([[me.corner_normals[l].vector[:] for l in t.loops] for t in me.loop_triangles]) @ W[:3, :3].T
        tn /= np.linalg.norm(tn, axis=-1, keepdims=True)
        tm = np.array([t.material_index for t in me.loop_triangles])
        np.savez(f'{out}/{name}.npz', names=kn, rest=rest, tails=tails, v=v, w=wt, tv=tv, tuv=tuv, tn=tn, tm=tm, mats=[m.name for m in me.materials])
    else:
        act = arm.animation_data.action
        a, b = [int(x) for x in act.frame_range]
        sc = bpy.context.scene
        frames = []
        for fr in range(a, b + 1):
            sc.frame_set(fr)
            mw = arm.matrix_world
            frames.append([norm(mw @ arm.pose.bones[n].matrix) for n in kn])
        np.savez(f'{out}/{name}.npz', names=kn, rest=rest, tails=tails, frames=np.array(frames, np.float32), fps=sc.render.fps)
    print('EXTRACTED', name)
