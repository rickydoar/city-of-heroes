# Converts Microsoft Rocketbox FBX avatars + animations into compact GLBs.
# usage: blender -b --python convert_people.py -- <src dir> <out dir>
import bpy, sys, os, glob, math
from mathutils import Matrix, Vector
src, out = sys.argv[sys.argv.index('--')+1:]
KEEP = ['Pelvis','Spine','Spine1','Spine2','Neck','Head']
for s in 'LR':
    KEEP += [f'{s} {b}' for b in ['Clavicle','UpperArm','Forearm','Hand','Thigh','Calf','Foot','Toe0']]
    for f in range(5):
        KEEP += [f'{s} Finger{f}', f'{s} Finger{f}1', f'{s} Finger{f}2']
KEEP = ['Bip01 '+k for k in KEEP]
PEOPLE = {'Male_Adult_12':'civ1','Female_Adult_01':'civ2','Male_Adult_04':'civ3','Female_Adult_05':'civ4','Male_Adult_08':'civ5','Business_Male_02':'civ6',
 'Medical_Female_02':'scientist','Medical_Male_01':'hazmat','Construction_Male_02':'worker','Fire_Male_04':'firefighter'}
ANIMS = {'idle':'idle_neutral_01','look':'idle_look_around_01','nervous':'idle_nervous_01','talk':'gestic_talk_neutral_01','panic':'gestic_talk_excited_01',
 'crouch':'crouch_idle','wave':'wave_01','cheer':'cheer_01','work':'work_mid','phone':'cell_phone_talk_01','walk':'walk_neutral','run':'run_neutral','sprint':'run_fast_01','photo':'take_picture'}

def load(path):
    before=set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=path)
    return [o for o in bpy.data.objects if o not in before]

def tex(path, size, alpha=False, normal=False):
    img=bpy.data.images.load(path)
    if img.size[0]>size: img.scale(size,size)
    fn=f"/tmp/rbt_{os.path.basename(path)}.{'png' if alpha else 'jpg'}"
    img.filepath_raw=fn; img.file_format='PNG' if alpha else 'JPEG'
    bpy.context.scene.render.image_settings.quality=88
    img.save()
    img=bpy.data.images.load(fn)
    if normal: img.colorspace_settings.name='Non-Color'
    return img

def build(name, with_tex=True):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    objs=load(f'{src}/{name}/{name}.fbx')
    arm=[o for o in objs if o.type=='ARMATURE'][0]
    mesh=[o for o in objs if o.type=='MESH'][0]
    for o in objs:
        o.animation_data_clear()
        if o.type=='EMPTY': bpy.data.objects.remove(o)
    for a in list(bpy.data.actions): bpy.data.actions.remove(a)
    for pb in arm.pose.bones: pb.matrix_basis=Matrix()
    # merge non-kept vertex groups into nearest kept ancestor
    for vg in list(mesh.vertex_groups):
        if vg.name in KEEP: continue
        b=arm.data.bones.get(vg.name)
        while b and b.name not in KEEP: b=b.parent
        tgt=b.name if b else 'Bip01 Pelvis'
        t=mesh.vertex_groups.get(tgt) or mesh.vertex_groups.new(name=tgt)
        gi=vg.name; idx=mesh.vertex_groups[gi].index
        for v in mesh.data.vertices:
            for g in v.groups:
                if g.group==idx and g.weight>0: t.add([v.index],g.weight,'ADD')
        mesh.vertex_groups.remove(mesh.vertex_groups[gi])
    bpy.context.view_layer.objects.active=arm
    bpy.ops.object.mode_set(mode='EDIT')
    for eb in list(arm.data.edit_bones):
        if eb.name not in KEEP:
            for c in eb.children:
                p=eb.parent
                while p and p.name not in KEEP: p=p.parent
                c.parent=p
            arm.data.edit_bones.remove(eb)
    bpy.ops.object.mode_set(mode='OBJECT')
    if with_tex:
        for m in mesh.data.materials:
            part=m.name.split('_',1)[1].split('.')[0]
            col=glob.glob(f'{src}/{name}/*_{part}_color*.tga')
            nor=glob.glob(f'{src}/{name}/*_{part}_normal*.tga')
            m.use_nodes=True; nt=m.node_tree; nt.nodes.clear()
            o=nt.nodes.new('ShaderNodeOutputMaterial'); p=nt.nodes.new('ShaderNodeBsdfPrincipled')
            nt.links.new(p.outputs[0],o.inputs[0])
            p.inputs['Roughness'].default_value=0.55 if part=='head' else 0.78
            size=1024 if part in('body','head') else 512
            if col:
                t=nt.nodes.new('ShaderNodeTexImage'); alpha=part=='opacity'
                t.image=tex(col[0],size,alpha)
                nt.links.new(t.outputs[0],p.inputs['Base Color'])
                if alpha:
                    r=nt.nodes.new('ShaderNodeMath'); r.operation='ROUND'
                    nt.links.new(t.outputs[1],r.inputs[0]); nt.links.new(r.outputs[0],p.inputs['Alpha'])
            else: print('NO TEX',name,m.name)
            if nor and part in('body','head'):
                t=nt.nodes.new('ShaderNodeTexImage'); t.image=tex(nor[0],512,normal=True)
                n=nt.nodes.new('ShaderNodeNormalMap'); nt.links.new(t.outputs[0],n.inputs[1]); nt.links.new(n.outputs[0],p.inputs['Normal'])
    return arm,mesh

def export(fn, anim):
    bpy.ops.export_scene.gltf(filepath=fn, export_format='GLB', export_animations=anim, export_animation_mode='NLA_TRACKS',
        export_force_sampling=True, export_optimize_animation_size=True, export_def_bones=False, export_yup=True, export_image_format='AUTO')

for name,key in PEOPLE.items():
    arm,mesh=build(name)
    export(f'{out}/{key}.glb',False)

# animations baked on the first rig
arm,mesh=build('Male_Adult_12',False)
bpy.data.objects.remove(mesh)
rest=arm.matrix_world.copy()
arm.animation_data_create()
for pb in arm.pose.bones: pb.rotation_mode='QUATERNION'
sc=bpy.context.scene
order=[b.name for b in arm.data.bones]
for key,a in ANIMS.items():
    objs=load(f'{src}/anim/{a}.fbx')
    srcarm=[o for o in objs if o.type=='ARMATURE'][0]
    act=srcarm.animation_data.action
    f0,f1=int(act.frame_range[0]),int(act.frame_range[1])
    f1=min(f1,f0+240)
    sc.frame_set(f0); p0=srcarm.matrix_world.translation.copy()
    sc.frame_set(f1); p1=srcarm.matrix_world.translation.copy()
    print('ANIM',key,f1-f0,(p1-p0).length/((f1-f0)/sc.render.fps))
    frames=list(range(f0,f1+1,2))
    if frames[-1]!=f1: frames.append(f1)
    samples=[]
    for f in frames:
        sc.frame_set(f)
        t=(f-f0)/(f1-f0)
        off=p0.lerp(p1,t); off.z=0
        M=Matrix.Translation(-off)@srcarm.matrix_world
        samples.append((f-f0,M,{n:srcarm.pose.bones[n].matrix.copy() for n in order if n in srcarm.pose.bones}))
    for o in objs: bpy.data.objects.remove(o)
    for x in list(bpy.data.actions):
        if x.users==0 or '|' in x.name: bpy.data.actions.remove(x)
    new=bpy.data.actions.new(key); arm.animation_data.action=new
    arm.rotation_mode='QUATERNION'
    for f,M,mats in samples:
        arm.matrix_world=M
        arm.keyframe_insert('location',frame=f); arm.keyframe_insert('rotation_quaternion',frame=f)
        for n in order:
            if n not in mats: continue
            b=arm.data.bones[n]; pb=arm.pose.bones[n]
            if b.parent:
                local=(b.parent.matrix_local.inverted()@b.matrix_local)
                basis=local.inverted()@(mats[b.parent.name].inverted()@mats[n])
            else:
                basis=b.matrix_local.inverted()@mats[n]
            pb.rotation_quaternion=basis.to_quaternion(); pb.location=basis.to_translation()
            pb.keyframe_insert('rotation_quaternion',frame=f,group=n)
            if not b.parent: pb.keyframe_insert('location',frame=f,group=n)
    tr=arm.animation_data.nla_tracks.new(); tr.name=key
    st=tr.strips.new(key,0,new); tr.mute=True
    arm.animation_data.action=None
arm.matrix_world=rest
for tr in arm.animation_data.nla_tracks: tr.mute=False
export(f'{out}/anims.glb',True)
