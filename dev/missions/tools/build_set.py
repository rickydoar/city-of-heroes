# Builds the origin set piece (research vessel + gamma containment rig) and mission props.
# usage: blender -b --python build_set.py -- <out dir>
# Materials are named after runtime PBR sets; UVs are in meters-ish world scale.
import bpy, bmesh, math, sys, random
from mathutils import Vector, Matrix, Euler
out = sys.argv[sys.argv.index('--')+1]
random.seed(7)

# Author in three.js space (x, y up, z) and convert on write.
def B(v): return Vector((v[0], -v[2], v[1]))

groups = {}   # (obj, mat) -> bmesh
cur = 'main'
SCALE = {'hull':6,'white':4,'steel':3,'panels':4,'rivets':3,'scorched':4,'yellow':2.5,'hazard':1.5,'tread':2,'corrugated':5,'container':5,'deck':4,'concrete':3,'wall':4,'weathered':4,'dark':3,'orange':3,'red':4,'rubber':2,'glass':4,'copper':2,'glow':1,'lamp':1,'lampR':1}

def bm_for(mat):
    k=(cur,mat)
    if k not in groups:
        bm=bmesh.new(); bm.loops.layers.uv.new('UVMap'); groups[k]=bm
    return groups[k]

def emit(tmp, mat, M=Matrix(), uv=None, smooth=False):
    """Copy tmp bmesh (three space) into group with box-projected UVs."""
    s=SCALE.get(mat,3)
    bmesh.ops.recalc_face_normals(tmp, faces=tmp.faces)
    tmp.transform(M); tmp.normal_update()
    dst=bm_for(mat); lay=dst.loops.layers.uv.active
    src=tmp.loops.layers.uv.active
    vm={v:dst.verts.new(B(v.co)) for v in tmp.verts}
    ox,oy=random.random(),random.random()
    for f in tmp.faces:
        try: nf=dst.faces.new([vm[v] for v in f.verts])
        except ValueError: continue
        nf.smooth=smooth
        n=f.normal; ax=max(range(3),key=lambda i:abs(n[i]))
        for l,sl in zip(nf.loops,f.loops):
            if src is not None and uv=='keep':
                l[lay].uv=(sl[src].uv[0]/s+ox, sl[src].uv[1]/s+oy)
            else:
                c=sl.vert.co
                a,b=((c.z,c.y),(c.x,c.z),(c.x,c.y))[ax]
                l[lay].uv=(a/s+ox,b/s+oy)
    tmp.free()

def T(p=(0,0,0), r=(0,0,0), s=(1,1,1)):
    return Matrix.Translation(p)@Euler(r,'YXZ').to_matrix().to_4x4()@Matrix.Diagonal((*s,1))

def box(mat,p,size,r=(0,0,0),bev=0.03,M=None):
    bm=bmesh.new(); bmesh.ops.create_cube(bm,size=1)
    bmesh.ops.scale(bm,vec=size,verts=bm.verts)
    b=min(bev,min(size)*0.3)
    if b>0.004: bmesh.ops.bevel(bm,geom=bm.edges[:],offset=b,segments=1,affect='EDGES')
    m=T(p,r)
    emit(bm,mat,(M@m) if M else m)

def lathe(mat,prof,p=(0,0,0),r=(0,0,0),seg=32,a0=0,a1=2*math.pi,M=None,smooth=True,cap=True):
    """prof: list of (radius,y). Hard edges split where angle is sharp."""
    bm=bmesh.new(); lay=bm.loops.layers.uv.new('UVMap')
    full=abs(a1-a0-2*math.pi)<1e-4
    rmax=max(q[0] for q in prof)
    vacc=0
    def ring(q):
        return [bm.verts.new((q[0]*math.cos(a0+(a1-a0)*i/seg),q[1],q[0]*math.sin(a0+(a1-a0)*i/seg))) for i in range(seg+1)]
    prev=None
    for j in range(len(prof)-1):
        q0,q1=prof[j],prof[j+1]
        L=math.hypot(q1[0]-q0[0],q1[1]-q0[1])
        if L<1e-6: continue
        sharp=True
        if prev is not None and j>0:
            d0=Vector((q0[0]-prof[j-1][0],q0[1]-prof[j-1][1])); d1=Vector((q1[0]-q0[0],q1[1]-q0[1]))
            if d0.length>1e-6 and d0.angle(d1,0)<0.6: sharp=False
        r0=ring(q0) if sharp else prev
        r1=ring(q1)
        for i in range(seg):
            f=bm.faces.new((r0[i],r1[i],r1[i+1],r0[i+1]))
            u0=(a1-a0)*rmax*i/seg; u1=(a1-a0)*rmax*(i+1)/seg
            for l,uvv in zip(f.loops,((u0,vacc),(u0,vacc+L),(u1,vacc+L),(u1,vacc))): l[lay].uv=uvv
        vacc+=L; prev=r1
    if full and cap:
        for q,flip in ((prof[0],True),(prof[-1],False)):
            if q[0]>1e-4:
                rr=ring(q)[:-1]
                f=bm.faces.new(rr if not flip else rr[::-1])
                for l in f.loops: l[lay].uv=(l.vert.co.x,l.vert.co.z)
    m=T(p,r)
    emit(bm,mat,(M@m) if M else m,uv='keep',smooth=smooth)

def cyl(mat,a,b,rad,seg=12,rad2=None,M=None):
    a,b=Vector(a),Vector(b); d=b-a; L=d.length
    if L<1e-5: return
    q=Vector((0,1,0)).rotation_difference(d.normalized())
    m=Matrix.Translation(a)@q.to_matrix().to_4x4()
    lathe(mat,[(rad,0),(rad if rad2 is None else rad2,L)],seg=seg,M=(M@m) if M else m)

def beam(mat,a,b,w,h=None,M=None):
    a,b=Vector(a),Vector(b); d=b-a; L=d.length
    q=Vector((0,1,0)).rotation_difference(d.normalized())
    m=Matrix.Translation((a+b)/2)@q.to_matrix().to_4x4()
    box(mat,(0,0,0),(w,L,h or w),M=(M@m) if M else m,bev=min(w,h or w)*0.12)

def tube(mat,pts,rad,seg=10,M=None):
    """Swept tube through a smoothed polyline."""
    P=[Vector(p) for p in pts]
    # round corners
    S=[P[0]]
    for i in range(1,len(P)-1):
        d0=(P[i]-P[i-1]); d1=(P[i+1]-P[i]); k=min(rad*2.5,d0.length*0.45,d1.length*0.45)
        a=P[i]-d0.normalized()*k; c=P[i]+d1.normalized()*k
        for t in range(6):
            t/=5; S.append(a*(1-t)**2+P[i]*2*t*(1-t)+c*t*t)
    S.append(P[-1])
    bm=bmesh.new(); lay=bm.loops.layers.uv.new('UVMap')
    d=(S[1]-S[0]).normalized()
    n=d.orthogonal().normalized()
    rings=[]; acc=[0]
    for i,p in enumerate(S):
        if i: acc.append(acc[-1]+(p-S[i-1]).length)
        d=(S[min(i+1,len(S)-1)]-S[max(i-1,0)]).normalized()
        n=(n-d*n.dot(d)).normalized(); bn=d.cross(n)
        rings.append([bm.verts.new(p+(n*math.cos(2*math.pi*k/seg)+bn*math.sin(2*math.pi*k/seg))*rad) for k in range(seg+1)])
    for i in range(len(S)-1):
        for k in range(seg):
            f=bm.faces.new((rings[i][k],rings[i+1][k],rings[i+1][k+1],rings[i][k+1]))
            u0=2*math.pi*rad*k/seg; u1=2*math.pi*rad*(k+1)/seg
            for l,uvv in zip(f.loops,((u0,acc[i]),(u0,acc[i+1]),(u1,acc[i+1]),(u1,acc[i]))): l[lay].uv=uvv
    emit(bm,mat,M or Matrix(),uv='keep',smooth=True)

def torus(mat,p,R,r,rot=(0,0,0),seg=40,M=None,a0=0,a1=2*math.pi):
    prof=[(R+r*math.cos(2*math.pi*i/10),r*math.sin(2*math.pi*i/10)) for i in range(11)]
    lathe(mat,prof,p,rot,seg,a0,a1,M,cap=False)

def prism(mat,poly,y0,y1,M=None,top=None,bev=0.04):
    """Extrude xz polygon; top optionally another polygon."""
    bm=bmesh.new(); top=top or poly
    a=[bm.verts.new((x,y0,z)) for x,z in poly]; b=[bm.verts.new((x,y1,z)) for x,z in top]
    n=len(poly)
    bm.faces.new(a); bm.faces.new(b[::-1])
    for i in range(n): bm.faces.new((a[i],a[(i+1)%n],b[(i+1)%n],b[i]))
    bmesh.ops.recalc_face_normals(bm,faces=bm.faces)
    if bev>0: bmesh.ops.bevel(bm,geom=bm.edges[:],offset=bev,segments=1,affect='EDGES')
    emit(bm,mat,M or Matrix())

def slab(mat,poly,th,M,bev=0.02):
    """Extrude xy polygon along z, centered."""
    bm=bmesh.new()
    a=[bm.verts.new((x,y,-th/2)) for x,y in poly]; b=[bm.verts.new((x,y,th/2)) for x,y in poly]
    n=len(poly); bm.faces.new(a); bm.faces.new(b[::-1])
    for i in range(n): bm.faces.new((a[i],a[(i+1)%n],b[(i+1)%n],b[i]))
    bmesh.ops.recalc_face_normals(bm,faces=bm.faces)
    if bev>0: bmesh.ops.bevel(bm,geom=bm.edges[:],offset=bev,segments=1,affect='EDGES')
    emit(bm,mat,M)

def rail(pts,h=1.05,mat='white',step=1.6,M=None):
    P=[Vector(p) for p in pts]
    for i in range(len(P)-1):
        a,b=P[i],P[i+1]; n=max(1,round((b-a).length/step))
        for k in range(n+(1 if i==len(P)-2 else 0)):
            q=a.lerp(b,k/n); cyl(mat,q,q+Vector((0,h,0)),0.025,6,M=M)
        for hh in (h,h*0.55):
            cyl(mat,a+Vector((0,hh,0)),b+Vector((0,hh,0)),0.022,6,M=M)

def ladder(a,b,w=0.5,side=(1,0,0),mat='steel',M=None):
    a,b,s=Vector(a),Vector(b),Vector(side)*(w/2)
    cyl(mat,a-s,b-s,0.025,6,M=M); cyl(mat,a+s,b+s,0.025,6,M=M)
    n=int((b-a).length/0.3)
    for i in range(1,n): q=a.lerp(b,i/n); cyl(mat,q-s,q+s,0.016,5,M=M)

def finish(name):
    global groups,cur
    bpy.ops.wm.read_factory_settings(use_empty=True)
    objs={}
    for (o,mat),bm in groups.items():
        objs.setdefault(o,[]).append((mat,bm))
    for o,lst in objs.items():
        me=bpy.data.meshes.new(o); big=bmesh.new(); lay=big.loops.layers.uv.new('UVMap')
        for i,(mat,bm) in enumerate(lst):
            m=bpy.data.materials.get(mat) or bpy.data.materials.new(mat); me.materials.append(m)
            sl=bm.loops.layers.uv.active; vm={v:big.verts.new(v.co) for v in bm.verts}
            for f in bm.faces:
                nf=big.faces.new([vm[v] for v in f.verts]); nf.material_index=i; nf.smooth=f.smooth
                for l,s in zip(nf.loops,f.loops): l[lay].uv=s[lay and sl].uv
        big.to_mesh(me); big.free()
        ob=bpy.data.objects.new(o,me); bpy.context.scene.collection.objects.link(ob)
        print('OBJ',name,o,len(me.polygons))
    bpy.ops.export_scene.gltf(filepath=f'{out}/{name}.glb',export_format='GLB',export_yup=True,export_materials='EXPORT')
    groups={}; cur='main'

# ------------------------------------------------------------------ SHIP
L=68; HB=6.8; DECK=3.0
def half(x):  # half beam at x
    t=(x+L/2)/L
    if t<0.62: return HB*(0.86+0.14*min(1,t/0.12))
    u=(t-0.62)/0.38
    return max(0.05,HB*(1-u**2.1)**0.85)
def sheer(x):
    t=(x+L/2)/L
    return DECK+ (max(0,(t-0.55)/0.45)**2)*2.6

def hull_pt(x,v,side):
    """v 0 keel .. 1 deck edge"""
    t=(x+L/2)/L; top=sheer(x); bot=-3.2
    y=bot+(top-bot)*v
    w=half(x)
    # section: rounded bilge
    k=min(1,v/0.45); sec=math.sqrt(max(0,1-(1-k)**2.2))
    bow=max(0,(t-0.6)/0.4)
    sec=sec*(1-bow)+ (v**0.8)*bow
    rake=bow**2*(v-1)*7
    stern=max(0,1-t/0.1)
    y2=y+stern*(1-v)*2.2
    return (x+rake,y2,side*w*sec)

def hull_band(mat,v0,v1,nv=6):
    for side in (1,-1):
        bm=bmesh.new(); lay=bm.loops.layers.uv.new('UVMap'); N=60
        G=[[bm.verts.new(hull_pt(-L/2+L*i/N,v0+(v1-v0)*j/nv,side)) for j in range(nv+1)] for i in range(N+1)]
        for i in range(N):
            for j in range(nv):
                q=(G[i][j],G[i+1][j],G[i+1][j+1],G[i][j+1])
                f=bm.faces.new(q if side>0 else q[::-1])
                for l in f.loops: l[lay].uv=(l.vert.co.x,l.vert.co.y)
        # emit without recalc flipping: handle manually
        dst=bm_for(mat); dl=dst.loops.layers.uv.active; s=SCALE[mat]
        vm={v:dst.verts.new(B(v.co)) for v in bm.verts}
        for f in bm.faces:
            nf=dst.faces.new([vm[v] for v in f.verts]); nf.smooth=True
            for l,sl in zip(nf.loops,f.loops): l[dl].uv=(sl[lay].uv[0]/s,sl[lay].uv[1]/s)
        bm.free()

def vof(y): return (y+3.2)/(DECK+3.2)
hull_band('red',0,vof(0.5),8)
hull_band('dark',vof(0.5),vof(0.8),1)
hull_band('hull',vof(0.8),0.93,6)
hull_band('white',0.93,1.0,1)
# transom
bm=bmesh.new()
pts=[hull_pt(-L/2,j/10,1) for j in range(11)]+[hull_pt(-L/2,j/10,-1) for j in range(10,0,-1)]
bm.faces.new([bm.verts.new(p) for p in pts]); emit(bm,'hull')
# deck
bm=bmesh.new(); N=60
rows=[[bm.verts.new((-L/2+L*i/N,sheer(-L/2+L*i/N)-0.02,s*half(-L/2+L*i/N))) for s in (-1,1)] for i in range(N+1)]
for i in range(N): bm.faces.new((rows[i][0],rows[i][1],rows[i+1][1],rows[i+1][0]))
emit(bm,'deck')
# rub rail and bulwark
for side in (1,-1):
    xs=[-L/2+L*i/40 for i in range(40)]
    tube('rubber',[(x,sheer(x)-0.9 if x<8 else sheer(x)-0.9,side*(half(x)+0.05)) for x in xs[:34]],0.14,8)
    # bulwark forward and aft
    for (xa,xb,h) in ((-L/2,-26,1.0),(14,33.2,1.2)):
        bm=bmesh.new(); n=16; prev=None
        for i in range(n+1):
            x=xa+(xb-xa)*i/n; w=half(x); y=sheer(x)
            ring=[bm.verts.new(q) for q in ((x,y-0.05,side*w),(x,y+h,side*(w+0.08)),(x,y+h,side*(w-0.06)),(x,y-0.05,side*(w-0.12)))]
            if prev:
                for k in range(4): bm.faces.new((prev[k],prev[(k+1)%4],ring[(k+1)%4],ring[k]))
            else: bm.faces.new(ring)
            prev=ring
        bm.faces.new(prev); emit(bm,'hull')
        tube('white',[(xa+(xb-xa)*i/n,sheer(xa+(xb-xa)*i/n)+h,side*half(xa+(xb-xa)*i/n)) for i in range(n+1)],0.09,6)
        for i in range(0,n,2):
            x=xa+(xb-xa)*i/n; w=half(x); y=sheer(x)
            box('hull',(x,y+h/2,side*(w-0.2)),(0.08,h,0.3),bev=0)
    rail([(-26,DECK,side*(half(-26)-0.15)),(-10,DECK,side*(HB-0.15)),(14,sheer(14),side*(half(14)-0.15))])
    # freeing ports / scuppers
    for i in range(14):
        x=-30+i*3.6
        box('dark',(x,sheer(x)-0.45,side*(half(x)+0.0)),(0.7,0.22,0.06),bev=0)
    # portholes
    for i in range(10):
        x=0+i*2.0; y=sheer(x)-1.6; z=side*half(x)
        cyl('dark',(x,y,z-side*0.1),(x,y,z+side*0.06),0.26,14); cyl('glass',(x,y,z),(x,y,z+side*0.08),0.2,14)
    # anchor pocket
    x=27; z=side*half(x)*0.93; y=sheer(x)-2.0
    ang=side*0.55
    box('dark',(x,y,z),(1.6,1.4,0.5),r=(0,ang,0))
    box('steel',(x,y-0.2,z+side*0.25),(0.25,1.3,0.25),r=(0,ang,0)); box('steel',(x,y-0.8,z+side*0.25),(1.2,0.25,0.3),r=(0,ang,0.1))
    # fenders
    for x in (-22,-8,6):
        torus('rubber',(x,1.6,side*(HB+0.25)),0.55,0.22,(math.pi/2,0,0),20)
        cyl('dark',(x,2.2,side*(HB+0.25)),(x,DECK,side*HB),0.03,5)
    # bollards
    for x in (-31,-14,10,24):
        z=side*(half(x)-0.8); y=sheer(x)
        box('dark',(x,y+0.05,z),(1.2,0.1,0.5))
        for dx in (-0.3,0.3):
            lathe('dark',[(0.16,0),(0.14,0.45),(0.2,0.48),(0.2,0.55),(0,0.56)],(x+dx,y+0.1,z),seg=12)
box('hull',(-L/2+0.06,DECK+0.5,0),(0.12,1.0,half(-L/2)*2))

def house(x0,x1,hw,y0,y1,cham=1.2,mat='white',lean=0.0):
    def poly(dx):
        return [(x0,hw),(x1-cham+dx,hw),(x1+dx,hw-cham),(x1+dx,-hw+cham),(x1-cham+dx,-hw),(x0,-hw)]
    prism(mat,poly(0),y0,y1,top=poly(lean))
    # roof overhang
    o=0.25; xt=x1+lean+o
    prism('white',[(x0-o,hw+o),(xt-cham,hw+o),(xt,hw-cham),(xt,-hw+cham),(xt-cham,-hw-o),(x0-o,-hw-o)],y1,y1+0.18)
    prism('deck',[(x0,hw-0.1),(x1+lean-cham,hw-0.1),(x1+lean-0.1,hw-cham),(x1+lean-0.1,-hw+cham),(x1+lean-cham,-hw+0.1),(x0,-hw+0.1)],y1+0.18,y1+0.22,bev=0)
    return poly(0),poly(lean)

def window(p,w,h,ry,tilt=0):
    M=T(p,(tilt,ry,0))
    box('glass',(0,0,0.0),(w,h,0.06),M=M,bev=0)
    f=0.08
    for s in (1,-1):
        box('dark',(0,s*(h/2+f/2),0.04),(w+2*f,f,0.14),M=M,bev=0.01)
        box('dark',(s*(w/2+f/2),0,0.04),(f,h,0.14),M=M,bev=0.01)
    box('white',(0,h/2+0.16,0.1),(w+0.3,0.05,0.25),M=M,bev=0)

def door(p,ry):
    M=T(p,(0,ry,0))
    box('dark',(0,1.05,0.02),(1.05,2.1,0.08),M=M)
    box('weathered',(0,1.05,0.06),(0.9,1.95,0.08),M=M)
    box('glass',(0,1.55,0.1),(0.4,0.4,0.04),M=M,bev=0)
    box('steel',(0.3,1.0,0.14),(0.05,0.25,0.06),M=M,bev=0)
    box('lamp',(0,2.35,0.12),(0.3,0.12,0.15),M=M,bev=0)

# deckhouse level 1
house(2,20,5.2,DECK-0.1,DECK+3.0)
house(5,19,4.6,DECK+3.2,DECK+6.0)
house(11,19.2,5.0,DECK+6.2,DECK+8.9,cham=1.6,lean=0.7)
for s in (1,-1):
    ry=0 if s>0 else math.pi
    for i in range(6): window((5.5+i*2.3,DECK+1.8,s*5.2),1.0,0.8,ry)
    door((3.3,DECK,s*5.2),ry)
    for i in range(5): window((7+i*2.3,DECK+4.8,s*4.6),1.1,0.9,ry)
    for i in range(4): window((12+i*1.55,DECK+7.9,s*5.0),1.3,1.15,ry)
    rail([(2,DECK+3.2,s*5.3),(5,DECK+3.2,s*5.3)])
    rail([(5,DECK+6.2,s*4.7),(11,DECK+6.2,s*4.7)])
    rail([(11,DECK+9.1,s*5.0),(17.8,DECK+9.1,s*5.0),(19.9,DECK+9.1,s*3.4),(19.9,DECK+9.1,0)])
    # bridge wings
    box('white',(16.5,DECK+6.25,s*5.9),(2.4,0.2,1.9))
    box('white',(17.65,DECK+6.9,s*5.9),(0.1,1.1,1.9)); box('white',(16.5,DECK+6.9,s*6.8),(2.4,1.1,0.1))
    beam('white',(16.5,DECK+4.8,s*4.6),(16.5,DECK+6.2,s*6.6),0.2)
    box('lampR' if s<0 else 'lamp',(17.0,DECK+7.6,s*6.8),(0.3,0.25,0.25))
    # lifeboat
    M=T((8,DECK+7.6,s*3.2))
    lathe('orange',[(0,-2.6),(0.5,-2.3),(0.95,-1.4),(1.05,0),(0.95,1.4),(0.5,2.3),(0,2.6)],(0,0,0),(0,0,math.pi/2),16,M=M@T(s=(1,0.85,1)))
    box('white',(0,0.75,0),(2.4,0.5,1.1),M=M,bev=0.12); box('glass',(0,0.8,0),(2.0,0.2,1.14),M=M,bev=0)
    for dx in (-1.8,1.8):
        tube('white',[(8+dx,DECK+6.2,s*2.0),(8+dx,DECK+9.2,s*2.0),(8+dx,DECK+9.4,s*3.3)],0.12,8)
        cyl('dark',(8+dx,DECK+9.3,s*3.2),(8+dx,DECK+8.3,s*3.2),0.02,4)
    # life raft canisters
    for i in range(3):
        lathe('white',[(0,-0.6),(0.3,-0.55),(0.36,-0.4),(0.36,0.4),(0.3,0.55),(0,0.6)],(12+i*1.6,DECK+3.75,s*4.95),(0,0,math.pi/2),12)
rail([(1.9,DECK+3.2,-5.3),(1.9,DECK+3.2,5.3)]); rail([(4.9,DECK+6.2,-4.7),(4.9,DECK+6.2,4.7)])
# front bridge windows
tilt=math.atan2(0.7,2.7)
for i in range(5): window((19.2+0.7*(1.7/2.7)+0.02,DECK+7.9,-2.7+i*1.35),1.15,1.15,math.pi/2,tilt)
for s in (1,-1): window((18.4+0.46,DECK+7.9,s*4.22),1.6,1.15,math.pi/2-s*math.pi/4,tilt*0.7)
for i in range(4): window((20.0,DECK+1.8,-2.7+i*1.8),1.0,0.8,math.pi/2); window((19.0,DECK+4.8,-2.4+i*1.6),1.0,0.9,math.pi/2)
door((2,DECK,-2.5),-math.pi/2); door((2,DECK,2.5),-math.pi/2)
window((2,DECK+1.8,0),1.6,0.9,-math.pi/2)
for i in range(3): window((5,DECK+4.8,-2.5+i*2.5),1.2,0.9,-math.pi/2)
# superstructure greebles
for s in (1,-1):
    for (x0,x1,hw,y) in ((2,18.8,5.2,DECK+0.25),(5,17.8,4.6,DECK+3.45)):
        box('hull',((x0+x1)/2,y,s*hw),(x1-x0,0.5,0.04),bev=0)
    tube('steel',[(6,DECK+3.2,s*4.68),(6,DECK+5.6,s*4.68),(16,DECK+5.6,s*4.68)],0.05,6)
    tube('steel',[(4.6,DECK,s*5.28),(4.6,DECK+2.6,s*5.28),(18,DECK+2.6,s*5.28)],0.05,6)
    for x in (8.95,13.55):
        box('dark',(x,DECK+0.9,s*5.22),(0.9,0.6,0.06),bev=0)
        for k in range(5): box('white',(x,DECK+0.66+k*0.12,s*5.26),(0.9,0.04,0.08),r=(0.5*s,0,0),bev=0)
    for x in (12.5,15.5):
        lathe('white',[(0.25,0),(0.25,0.6),(0.4,0.65),(0.4,0.8),(0,0.95)],(x,DECK+9.1,s*1.2+ (0 if x<13 else 2.6)),seg=12)
    box('white',(15.5,DECK+9.0,0),(0.1,0.1,0.1),bev=0)
box('white',(20.2,DECK+8.95,0),(0.8,0.08,7.4),r=(0,0,-0.15),bev=0)
for i in range(3): box('lamp',(20.0,DECK+9.3,-1+i),(0.2,0.25,0.35),bev=0)
# stairs
for s in (1,-1):
    ladder((1.85,DECK,s*4.3),(1.85,DECK+4.2,s*4.3),side=(0,0,1))
    ladder((4.85,DECK+3.2,s*3.9),(4.85,DECK+7.2,s*3.9),side=(0,0,1))
# funnel
prism('hull',[(6.5,1.3),(10,1.3),(10.6,0.7),(10.6,-0.7),(10,-1.3),(6.5,-1.3)],DECK+6.2,DECK+11.5,top=[(6.0,1.0),(8.8,1.0),(9.3,0.5),(9.3,-0.5),(8.8,-1.0),(6.0,-1.0)])
prism('dark',[(6.0,1.0),(8.8,1.0),(9.3,0.5),(9.3,-0.5),(8.8,-1.0),(6.0,-1.0)],DECK+11.5,DECK+12.3,top=[(5.9,0.95),(8.6,0.95),(9.05,0.5),(9.05,-0.5),(8.6,-0.95),(5.9,-0.95)])
prism('hazard',[(6.12,1.09),(9.1,1.09),(9.62,0.56),(9.62,-0.56),(9.1,-1.09),(6.12,-1.09)],DECK+10.2,DECK+10.8,top=[(6.06,1.06),(8.96,1.06),(9.47,0.54),(9.47,-0.54),(8.96,-1.06),(6.06,-1.06)],bev=0)
for dz in (-0.4,0.4): cyl('steel',(7.3,DECK+12,dz),(7.3,DECK+13.2,dz),0.25,12)
# mast
my=DECK+9.1
for s in (1,-1): beam('white',(14,my,s*1.8),(14.5,my+6,s*0.3),0.25)
beam('white',(16.5,my,0),(14.5,my+6,0),0.25)
for k in range(1,5):
    t=k/5; beam('white',(14+0.5*t,my+6*t,-1.8+1.5*t),(14+0.5*t,my+6*t,1.8-1.5*t),0.12)
    beam('white',(14+0.5*t,my+6*t,1.8-1.5*t),(16.5-2*t,my+6*t,0),0.1); beam('white',(14+0.5*t,my+6*t,-1.8+1.5*t),(16.5-2*t,my+6*t,0),0.1)
cyl('white',(14.5,my+5.5,0),(14.5,my+11,0),0.16,10,0.07)
box('white',(14.5,my+6,0),(0.2,0.2,6)); box('white',(14.5,my+8.5,0),(0.15,0.15,3.2))
box('white',(15.4,my+4,0),(1.4,0.12,1.4)); box('dark',(15.6,my+4.3,0),(0.5,0.5,0.5)); box('white',(15.6,my+4.7,0),(0.3,0.25,4.2),r=(0,0.5,0))
box('lamp',(14.5,my+11.1,0),(0.2,0.25,0.2),bev=0)
for s in (1,-1):
    cyl('white',(14.5,my+6,s*2.9),(14.5,my+9,s*2.9),0.025,5); cyl('white',(12,my,s*4),(12,my+6,s*4),0.03,5,0.01)
    cyl('white',(17.5,my,s*2.6),(17.5,my+1.2,s*2.6),0.2,10)
    lathe('white',[(0.6*math.sin(math.pi*i/10)+0.001,-0.6*math.cos(math.pi*i/10)) for i in range(11)],(17.5,my+1.7,s*2.6),seg=20)
    cyl('dark',(14.5,my+10.5,0),(31,sheer(31)+1,0),0.015,4)
    cyl('dark',(14.5,my+6,s*2.9),(11.2,my,s*4.6),0.015,4)
# foredeck winch & foremast
fy=sheer(26)
box('dark',(26,fy+0.2,0),(2,0.6,3.4))
for s in (1,-1):
    lathe('steel',[(0.6,-0.5),(0.6,-0.42),(0.38,-0.4),(0.38,0.4),(0.6,0.42),(0.6,0.5)],(26,fy+1.0,s*1.0),(math.pi/2,0,0),16)
    box('dark',(26,fy+0.8,s*1.6),(1.0,1.0,0.15))
box('white',(23,sheer(23)+0.4,0),(3,1.0,4),bev=0.08)
cyl('white',(31,sheer(31),0),(31,sheer(31)+5,0),0.1,8,0.06); box('lamp',(31,sheer(31)+5.1,0),(0.18,0.2,0.18),bev=0)
# stern A-frame
for s in (1,-1):
    box('dark',(-30,DECK+0.5,s*5.4),(2.2,1.0,1.0),bev=0.06)
    beam('orange',(-30,DECK+0.8,s*5.4),(-36.5,DECK+10,s*4.4),0.6,0.8)
    beam('orange',(-30.8,DECK+0.8,s*5.4),(-35.6,DECK+8.6,s*4.55),0.3,0.4)
    for k in range(1,9):
        t=k/9; box('dark',(-30-6.5*t,DECK+0.8+9.2*t,s*(5.4-1.0*t)),(0.7,0.08,0.9),r=(0,0,0.61),bev=0)
    cyl('dark',(-27,DECK+0.3,s*5.3),(-30,DECK+3.6,s*5.15),0.2,12); cyl('steel',(-30,DECK+3.6,s*5.15),(-32,DECK+5.6,s*5.0),0.12,10)
    cyl('steel',(-30,DECK+1.0,s*4.8),(-30,DECK+1.0,s*6.0),0.35,14)
beam('orange',(-36.5,DECK+10,-5),(-36.5,DECK+10,5),0.8,0.8)
for s in (1,-1):
    beam('orange',(-35.4,DECK+8.4,s*4.55),(-36.5,DECK+9.8,s*2.6),0.3)
    lathe('steel',[(0.4,-0.1),(0.4,0.1)],(-36.5,DECK+9.4,s*2.5),(math.pi/2,0,0),16)
    box('lamp',(-36.5,DECK+10.5,s*4),(0.3,0.2,0.3),bev=0)
box('hazard',(-36.5,DECK+9.2,0),(0.8,0.8,1.0)); cyl('dark',(-36.5,DECK+9,0),(-36.5,DECK+4,0),0.03,5); box('dark',(-36.5,DECK+3.8,0),(0.4,0.6,0.5))
# knuckle crane
lathe('orange',[(0.9,0),(0.9,0.3),(0.6,0.4),(0.55,3.5),(0.75,3.6),(0.75,4.2)],(-1.5,DECK,-4.6),seg=20)
beam('orange',(-1.5,DECK+4.2,-4.6),(-6,DECK+9,-4.6),0.7,0.9); beam('orange',(-6,DECK+9,-4.6),(-12,DECK+7.5,-3.0),0.5,0.6)
cyl('steel',(-2.2,DECK+3.6,-4.6),(-4.5,DECK+7.2,-4.6),0.14,10)
cyl('dark',(-12,DECK+7.3,-3.0),(-12,DECK+5.5,-3.0),0.03,5); box('hazard',(-12,DECK+5.3,-3.0),(0.4,0.5,0.4))
# deck winch
box('dark',(-27,DECK+0.2,0),(2.4,0.4,4))
lathe('steel',[(1.1,-1.5),(1.1,-1.4),(0.7,-1.38),(0.7,1.38),(1.1,1.4),(1.1,1.5)],(-27,DECK+1.5,0),(math.pi/2,0,0),24)
lathe('dark',[(0.85,-1.35),(0.85,1.35)],(-27,DECK+1.5,0),(math.pi/2,0,0),24)
for s in (1,-1): box('orange',(-27,DECK+1.1,s*1.7),(1.8,1.6,0.2))
# hazard markings on deck
for s in (1,-1): box('hazard',(-15,DECK+0.0,s*5.6),(16,0.03,0.3),bev=0)
finish('ship')

# ------------------------------------------------------------------ REACTOR
cur='base'
oct8=lambda R,o=math.pi/8:[(R*math.cos(o+i*math.pi/4),R*math.sin(o+i*math.pi/4)) for i in range(8)]
prism('concrete',oct8(5.6),0,0.5,bev=0.06)
prism('hazard',oct8(5.62),0.12,0.38,bev=0)
prism('tread',oct8(5.3),0.5,0.56,bev=0)
prism('steel',oct8(3.6),0.5,1.3,top=oct8(3.1),bev=0.05)
lathe('dark',[(2.6,1.3),(2.6,1.6),(2.3,1.7),(2.2,2.4)],seg=40)
# lower vessel
lathe('white',[(2.2,2.4),(2.35,2.5),(2.35,3.3),(2.2,3.5),(1.7,3.9)],seg=48)
for y in (2.55,3.25): torus('steel',(0,y,0),2.38,0.09,seg=48)
for i in range(32):
    a=i/32*2*math.pi; c,s=math.cos(a),math.sin(a)
    cyl('steel',(2.42*c,2.45,2.42*s),(2.42*c,2.7,2.42*s),0.04,6)
    if i%2==0: box('steel',(2.25*c,2.05,2.25*s),(0.5,0.7,0.08),r=(0,-a,0),bev=0.01)
# core cage
lathe('dark',[(1.7,3.9),(1.5,4.1),(1.2,4.15)],seg=40)
lathe('copper',[(1.25,4.15),(1.25,4.3)],seg=40)
for i in range(8):
    a=i/8*2*math.pi; c,s=math.cos(a),math.sin(a)
    tube('steel',[(1.6*c,3.9,1.6*s),(1.95*c,5.3,1.95*s),(1.6*c,6.7,1.6*s)],0.09,8)
for y in (4.5,6.1): torus('copper',(0,y,0),1.85,0.07,seg=48); torus('copper',(0,y+0.16,0),1.9,0.05,seg=48)
# upper vessel
lathe('copper',[(1.25,6.3),(1.25,6.45)],seg=40)
lathe('dark',[(1.2,6.45),(1.5,6.5),(1.7,6.7)],seg=40)
lathe('white',[(1.7,6.7),(2.2,7.1),(2.35,7.3),(2.35,8.3)]+[(2.35*math.cos(t),8.3+1.3*math.sin(t)) for t in [i*math.pi/2/8 for i in range(1,8)]]+[(0.5,9.6)],seg=48)
for y in (7.35,8.25): torus('steel',(0,y,0),2.38,0.09,seg=48)
lathe('hazard',[(2.37,7.6),(2.37,8.0)],seg=48,cap=False)
lathe('steel',[(0.6,9.5),(0.6,10.2),(0.8,10.25),(0.8,10.45),(0.4,10.5),(0.35,11.5),(0.5,11.55),(0.5,11.7),(0.15,11.8),(0.05,13.5)],seg=20)
for k in range(5): torus('white',(0,10.65+k*0.18,0),0.48,0.06,seg=20)
box('lampR',(0,13.55,0),(0.18,0.22,0.18),bev=0)
# pylons
for i in range(4):
    a=i*math.pi/2+math.pi/4; M=T(r=(0,a,0))
    slab('panels',[(3.0,0.5),(5.0,0.5),(5.0,1.6),(4.3,3.0),(4.1,8.6),(3.4,10.2),(2.2,10.6),(2.2,10.0),(3.0,9.6),(3.4,8.4),(3.4,3.2),(3.0,2.2)],0.7,M,0.05)
    slab('yellow',[(4.25,3.2),(4.42,3.2),(4.25,8.4),(4.1,8.4)],0.8,M,0.01)
    for y in (3.0,7.8):
        box('steel',(2.9,y,0),(1.3,0.45,0.5),M=M); box('dark',(2.4,y,0),(0.25,0.8,0.8),M=M)
        for s in (1,-1): cyl('steel',(3.3,y-0.9,s*0.2),(2.5,y-0.2,s*0.2),0.07,8,M=M)
    for s in (1,-1):
        tube('copper',[(4.6,0.6,s*0.45),(4.6,1.8,s*0.45),(3.75,3.2,s*0.45),(3.75,8.2,s*0.45),(2.3,7.9,s*0.45)],0.08,8,M=M)
        for y in (4,5.5,7): box('dark',(3.75,y,s*0.42),(0.3,0.1,0.2),M=M,bev=0)
    box('lamp',(3.35,5.3,0),(0.1,1.6,0.3),M=M,bev=0)
    for k in range(4): cyl('steel',(4.7,0.5,-0.5+k*0.33),(4.7,0.65,-0.5+k*0.33),0.06,6,M=M)
torus('panels',(0,10.3,0),2.3,0.22,seg=48)
# catwalk
lathe('tread',[(2.9,6.9),(4.9,6.9),(4.9,7.0),(2.9,7.0),(2.9,6.9)],seg=48,cap=False,smooth=False)
lathe('yellow',[(4.92,6.85),(4.92,7.12)],seg=48,cap=False)
for h in (7.55,8.05): torus('yellow',(0,h,0),4.85,0.03,seg=64)
for i in range(24):
    a=i/24*2*math.pi; c,s=math.cos(a),math.sin(a)
    cyl('yellow',(4.85*c,7,4.85*s),(4.85*c,8.05,4.85*s),0.03,6)
    if i%3==0: beam('steel',(3.6*c,6.0,3.6*s) if False else (3.0*c,6.85,3.0*s),(4.8*c,6.85,4.8*s),0.12)
ladder((5.05,0.5,0),(5.05,8.1,0),side=(0,0,1),mat='yellow')
for k in range(6): torus('yellow',(5.35,3+k*0.9,0),0.38,0.02,seg=16,a0=-2.2,a1=2.2)
# coolant loops & machinery on the four flats
for i in range(4):
    a=i*math.pi/2; M=T(r=(0,a,0))
    if i==0:
        tube('steel',[(2.2,2.9,1.0),(3.8,2.9,1.0),(3.8,0.5,1.0)],0.22,14,M=M)
        tube('steel',[(2.2,2.9,-1.0),(3.8,2.9,-1.0),(3.8,0.5,-1.0)],0.22,14,M=M)
        continue
    tube('weathered',[(2.2,2.9,0.9),(3.9,2.9,0.9),(3.9,1.8,0.9)],0.2,14,M=M)
    tube('weathered',[(2.2,7.6,-0.9),(3.0,7.6,-0.9),(3.0,2.0,-0.9),(3.9,2.0,-0.9),(3.9,1.8,-0.9)],0.16,12,M=M)
    for y in (3.5,5,6.5): lathe('steel',[(0.24,0),(0.24,0.1)],(3.0,y,-0.9),seg=14,M=M)
    lathe('steel',[(0.3,0),(0.3,0.12)],(3.2,2.9,0.9),(0,0,math.pi/2),14,M=M)
    torus('red',(3.9,2.4,1.25),0.22,0.03,(math.pi/2,0,0),16,M=M); cyl('steel',(3.9,2.4,0.9),(3.9,2.4,1.25),0.04,6,M=M)
    box('panels',(4.1,1.2,0),(1.1,1.3,2.8),M=M,bev=0.05)
    for k in range(7): box('dark',(4.66,0.8+k*0.13,0.6),(0.04,0.06,1.1),M=M,bev=0)
    box('glow',(4.66,1.5,-0.8),(0.04,0.3,0.5),M=M,bev=0)
    box('hazard',(4.66,0.75,-0.8),(0.04,0.25,0.9),M=M,bev=0)
    for k in range(3): tube('rubber',[(4.6,0.7,-0.3+k*0.2),(5.2,0.62,-0.2+k*0.25),(5.7,0.08,0.2+k*0.3),(7.5,0.08,0.8+k*0.3)],0.07,8,M=M)
# blow-off armor petals around the core
for i in range(8):
    cur=f'petal{i}'
    a0=i/8*2*math.pi+0.12; a1=a0+2*math.pi/8-0.24
    prof=[(1.85,4.0),(2.2,4.6),(2.3,5.3),(2.2,6.0),(1.85,6.6)]
    inner=[(r-0.12,y) for r,y in prof[::-1]]
    lathe('panels',prof+inner+[prof[0]],seg=8,a0=a0,a1=a1,cap=False)
    for aa in (a0,a1):
        bm=bmesh.new(); bm.faces.new([bm.verts.new((r*math.cos(aa),y,r*math.sin(aa))) for r,y in prof+inner]); emit(bm,'steel')
    am=(a0+a1)/2
    for y in (4.8,5.8): lathe('steel',[(2.27 if y<5 else 2.3,y-0.06),(2.33,y),(2.27,y+0.06)],seg=8,a0=a0,a1=a1,cap=False)
    box('dark',(2.31*math.cos(am),5.3,2.31*math.sin(am)),(0.08,0.5,0.5),r=(0,-am,0))
    box('glow',(2.36*math.cos(am),5.3,2.36*math.sin(am)),(0.03,0.36,0.08),r=(0,-am,0),bev=0)
finish('reactor')

# ------------------------------------------------------------------ CONTAINER (lab module)
cur='main'
def container(mat,L=6.06,W=2.44,H=2.59):
    # corrugated sides as real geometry
    for s in (1,-1):
        bm=bmesh.new(); n=int(L/0.28); prev=None
        for i in range(n*4+1):
            x=-L/2+0.1+(L-0.2)*i/(n*4); d=0.04 if i%4 in(1,2) else 0
            col=[bm.verts.new((x,y,s*(W/2-0.06+d))) for y in (0.15,H-0.12)]
            if prev: bm.faces.new((prev[0],col[0],col[1],prev[1]))
            prev=col
        emit(bm,mat)
        box(mat,(0,H-0.06,s*(W/2-0.06)),(L,0.12,0.12),bev=0.01); box(mat,(0,0.08,s*(W/2-0.06)),(L,0.16,0.12),bev=0.01)
        box(mat,(s*(L/2-0.06),H-0.08,0),(0.12,0.16,W),bev=0.01); box(mat,(s*(L/2-0.06),0.08,0),(0.12,0.16,W),bev=0.01)
        for t in (1,-1):
            box(mat,(s*(L/2-0.08),H/2,t*(W/2-0.08)),(0.16,H,0.16),bev=0.01)
            for y in (0.07,H-0.07): box('dark',(s*(L/2-0.09),y,t*(W/2-0.09)),(0.19,0.15,0.19),bev=0.01)
        box(mat,(s*(L/2-0.08),H/2,0),(0.06,H-0.3,W-0.3),bev=0)
    box(mat,(0,H-0.08,0),(L-0.2,0.06,W-0.2),bev=0); box('dark',(0,0.1,0),(L-0.2,0.1,W-0.2),bev=0)
    for z in (-0.8,-0.3,0.3,0.8):
        cyl('steel',(L/2-0.02,0.15,z),(L/2-0.02,H-0.15,z),0.02,6); box('steel',(L/2,1.1,z+0.1),(0.04,0.04,0.25),bev=0)
    box('dark',(L/2-0.04,H/2,0),(0.03,H-0.3,0.03),bev=0)
container('container')
finish('container')
container('white')
door((1.5,0.15,1.22),0)
for x in (-1.8,-0.3): window((x,1.6,1.22),1.0,0.7,0); window((x,1.6,-1.22),1.0,0.7,math.pi)
box('hull',(0,0.6,0),(5.8,0.3,2.43),bev=0)
box('panels',(-1.5,2.85,0),(1.6,0.6,1.2),bev=0.04)
for k in range(2): cyl('dark',(-1.9+k*0.8,3.14,0),(-1.9+k*0.8,3.18,0),0.3,16)
tube('steel',[(2.2,2.5,-0.6),(2.2,3.4,-0.6),(1.6,3.4,-0.6)],0.12,10)
cyl('steel',(0.5,2.5,-0.8),(0.5,5.0,-0.8),0.03,6)
finish('lab')

# ------------------------------------------------------------------ small mission props
# containment pylon / stabilizer used for rifts and holdouts
cur='main'
for i in range(3):
    a=i*2*math.pi/3; M=T(r=(0,a,0))
    beam('dark',(0.3,0.9,0),(1.2,0.05,0),0.12,0.16,M=M); box('rubber',(1.2,0.04,0),(0.4,0.08,0.3),M=M)
    cyl('steel',(0.35,0.4,0),(0.9,0.3,0),0.04,8,M=M)
    tube('copper',[(0.3,1.0,0.1),(0.5,1.4,0.1),(0.5,2.4,0.1),(0.25,2.8,0.1)],0.04,8,M=M)
lathe('panels',[(0.45,0.3),(0.5,0.4),(0.5,1.3),(0.35,1.5)],seg=24)
lathe('hazard',[(0.51,0.5),(0.51,0.7)],seg=24,cap=False)
lathe('steel',[(0.3,1.5),(0.25,3.2)],seg=20)
for k in range(7): torus('copper',(0,1.7+k*0.2,0),0.33-k*0.008,0.06,seg=24)
lathe('white',[(0.25,3.1),(0.55,3.25),(0.55,3.4),(0.3,3.5)],seg=24)
for i in range(4):
    a=i*math.pi/2; c,s=math.cos(a),math.sin(a)
    tube('steel',[(0.5*c,3.4,0.5*s),(0.65*c,3.9,0.65*s),(0.35*c,4.4,0.35*s)],0.035,6)
box('dark',(0.5,1.0,0),(0.1,0.4,0.4)); box('glow',(0.56,1.0,0),(0.02,0.28,0.3),bev=0)
finish('pylon')

# sample canister
lathe('steel',[(0.28,0),(0.32,0.05),(0.32,0.2),(0.24,0.25)],seg=20)
lathe('glow',[(0.18,0.25),(0.18,0.75)],seg=16)
for i in range(6):
    a=i*math.pi/3; cyl('steel',(0.26*math.cos(a),0.2,0.26*math.sin(a)),(0.26*math.cos(a),0.8,0.26*math.sin(a)),0.025,6)
lathe('yellow',[(0.24,0.75),(0.32,0.8),(0.32,0.95),(0.2,1.02),(0,1.03)],seg=20)
torus('dark',(0,1.05,0),0.14,0.025,(math.pi/2,0,0),16,a0=math.pi,a1=2*math.pi)
finish('canister')

# race gate: survey drone
lathe('white',[(0,0),(0.35,0.03),(0.5,0.15),(0.45,0.3),(0.25,0.4),(0,0.42)],seg=24)
lathe('dark',[(0.5,0.14),(0.51,0.2)],seg=24,cap=False)
lathe('orange',[(0.47,0.27),(0.4,0.33)],seg=24,cap=False)
for i in range(4):
    M=T(r=(0,i*math.pi/2+math.pi/4,0))
    beam('dark',(0.4,0.2,0),(1.1,0.25,0),0.08,0.06,M=M)
    lathe('dark',[(0.42,0.15),(0.46,0.15),(0.46,0.35),(0.42,0.35),(0.42,0.15)],(1.5,0,0),seg=24,M=M,cap=False)
    cyl('steel',(1.5,0.15,0),(1.5,0.32,0),0.08,10,M=M)
    box('dark',(1.5,0.28,0),(0.8,0.01,0.08),r=(0,i,0),M=M,bev=0)
lathe('glow',[(0,-0.18),(0.12,-0.14),(0.18,-0.02),(0.18,0.02)],seg=16)
finish('drone')

# bollard for the quay
lathe('dark',[(0.4,0),(0.4,0.08),(0.26,0.12),(0.22,0.5),(0.32,0.62),(0.32,0.72),(0.2,0.8),(0,0.82)],seg=20)
finish('bollard')
