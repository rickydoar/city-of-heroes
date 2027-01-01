import * as THREE from 'three';
import { tex } from '../fx/assets';
import { shader, type Hue } from './glsl';

const VERT = /* glsl */`
varying vec2 vUv; varying vec3 vN; varying vec3 vL; varying vec3 vW; varying float vZ;
void main(){ vUv=uv; vL=position; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; vN=normalize(mat3(modelMatrix)*normal);
  vec4 mv=viewMatrix*w; vZ=-mv.z; gl_Position=projectionMatrix*mv; }`;
const BVERT = /* glsl */`
varying vec2 vUv; varying vec3 vN; varying vec3 vL; varying vec3 vW; varying float vZ;
void main(){ vUv=uv; vL=position; vN=vec3(0.,0.,1.); vW=modelMatrix[3].xyz; float s=length(modelMatrix[0].xyz);
  vec4 mv=viewMatrix*vec4(vW,1.); vZ=-mv.z; mv.xy+=position.xy*s; gl_Position=projectionMatrix*mv;
  float pull=min(s*.5,max(0.,-mv.z-1.)); vec4 q=projectionMatrix*vec4(mv.xyz*((-mv.z-pull)/max(-mv.z,.5)),1.); gl_Position.z=q.z/q.w*gl_Position.w; }`;
// Projected ground marks: a box whose fragments read the surface behind them from scene depth.
const PVERT = /* glsl */`
varying vec3 vRay; varying vec3 vO; varying vec3 vAX; varying vec3 vAZ; varying float vH;
void main(){ vec4 w=modelMatrix*vec4(position,1.); vO=modelMatrix[3].xyz; vAX=modelMatrix[0].xyz; vAZ=modelMatrix[2].xyz; vH=length(modelMatrix[1].xyz);
  vRay=w.xyz-cameraPosition; gl_Position=projectionMatrix*viewMatrix*w; }`;
const PHEAD = /* glsl */`
varying vec3 vRay; varying vec3 vO; varying vec3 vAX; varying vec3 vAZ; varying float vH;
uniform vec4 uBodies[8];
vec2 vUv; vec3 vN=vec3(0.,1.,0.); vec3 vL=vec3(0.); vec3 vW; float vZ;
float project(){
  float d=texture2D(tDepth,gl_FragCoord.xy*uDepthP.xy).r; vZ=linZ(d);
  vec3 fwd=-vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]);
  vW=cameraPosition+vRay*(vZ/dot(vRay,fwd));
  vec3 rel=vW-vO; vUv=vec2(dot(rel,vAX)/dot(vAX,vAX),-dot(rel,vAZ)/dot(vAZ,vAZ))*.5+.5;
  vec3 gn=normalize(cross(dFdx(vW),dFdy(vW)));
  float y=rel.y/vH;
  float graze=smoothstep(.25,.08,abs(normalize(vRay).y));
  float f=(d>=1.?0.:1.)*max(smoothstep(.45,.75,abs(gn.y)),graze*step(rel.y,.3))*smoothstep(.4,.2,y)*smoothstep(-1.6,-1.3,y);
  // keep marks off the bodies standing in them
  for(int i=0;i<8;i++){ vec4 b=uBodies[i]; if(b.w<=0.) break; vec3 o=vW-b.xyz; if(o.y>.12&&o.y<b.w*6.) f*=smoothstep(b.w*.8,b.w*1.15,length(o.xz)); }
  return f;
}
`;
const HEAD = /* glsl */`
varying vec2 vUv; varying vec3 vN; varying vec3 vL; varying vec3 vW; varying float vZ;
uniform vec3 uMid, uDeep, uAlb; uniform float uA, uT, uK, uSeed, uHeat, uOcc, uSoft; uniform vec4 uX;
float facing(){ return abs(dot(normalize(vN),normalize(cameraPosition-vW))); }
vec3 tri(sampler2D t, vec3 p, vec3 n){ vec3 w=pow(abs(normalize(n)),vec3(4.)); w/=w.x+w.y+w.z; return texture2D(t,p.zy).rgb*w.x+texture2D(t,p.xz).rgb*w.y+texture2D(t,p.xy).rgb*w.z; }
#define EDGE (softZ(vZ,uSoft)*smoothstep(1.,4.+uSoft*2.,vZ)*uA)
`;
const VARY = 'varying vec2 vUv; varying vec3 vN; varying vec3 vL; varying vec3 vW; varying float vZ;';
const projected = (f: string) => PHEAD + HEAD.replace(VARY, '') + f.replace('void main(){', 'float pF; void body(){').replace(/float e=uA/g, 'float e=uA*pF') + '\nvoid main(){ pF=project(); if(pF<=0.) discard; body(); }';
/** Bodies that projected marks skip: feet position and radius. */
export const bodies = { value: Array.from({ length: 8 }, () => new THREE.Vector4()) };
const BOX = new THREE.BoxGeometry(2, 2, 2).translate(0, -0.6, 0);

type Geo = 'sphere' | 'tube' | 'funnel' | 'flat' | 'bell' | 'wall' | 'disc' | 'card';
interface Def { geo: Geo; frag: string; order?: number; side?: THREE.Side; offset?: boolean }

const DEFS = {
  /** Expanding shell of filaments. uK 0..1 erodes it; uX.x = rim sharpness, uX.y = fill. */
  shell: { geo: 'sphere', side: THREE.FrontSide, frag: `void main(){
    float f=facing(); vec3 p=normalize(vL); p.xz=rot2(uT*.6+p.y*1.2)*p.xz;
    vec3 n=tri(tNoise,p*.45+uSeed,p), m=tri(tNoise,p*1.3+n.r*.5-uT*.25,p);
    float rim=pow(1.-f,uX.x);
    float patchy=smoothstep(.35+uK*.3,.75+uK*.2,n.r*.7+n.b*.4);
    float fil=smoothstep(.6,.98,m.g)*patchy;
    float body=sat((m.b*.6+n.b*.6)-.55-uK*.5)*patchy*(.3+uX.y*2.);
    float t=(fil*1.1+body*.7)*(.35+rim*1.3+uX.y)*(1.-uK*.6);
    vec3 em=ramp(t*uHeat,uMid,uDeep)*smoothstep(.02,.35,t);
    float a=sat(body+fil*.5)*uOcc; vec3 col=lit(uAlb,.5)*a;
    float e=EDGE*smoothstep(0.,.12,f); gl_FragColor=vec4(col*e+em*e*uGain,sat(a*e)); OUT; }` },
  /** Ground wave: a ragged front racing outward. uK = progress. */
  wave: { geo: 'flat', order: 6, offset: true, frag: `void main(){
    vec2 q=vUv*2.-1.; float r=length(q); if(r>1.) discard;
    vec2 dir=q/max(r,1e-3);
    vec3 n=nz(dir*.4+uSeed+r*.3), m=nz(q*1.6+uSeed);
    float R=mix(.05,.92,1.-pow(1.-uK,2.5)); float x=r+(n.r-.5)*.16-R;
    float front=exp(-sq(x/.03))*smoothstep(.25,.7,n.b+.15), tail=smoothstep(-.4,0.,x)*step(x,0.);
    float streak=nzl(vec2(atan(q.y,q.x)/6.2832*6.+uSeed,r*.5-uT)).g;
    float t=(front*(.5+m.g)+tail*tail*smoothstep(.4,.9,streak)*.8)*(1.-uK);
    vec3 em=ramp(t*uHeat,uMid,uDeep)*smoothstep(0.,.25,t)*step(.01,uHeat);
    float a=sat((front*.6+tail*.7)*smoothstep(.25,.8,m.b+n.r*.4))*uOcc*(1.-uK);
    vec3 col=lit(uAlb,.6)*a; float e=uA*smoothstep(1.,.93,r); gl_FragColor=vec4(col*e+em*e*uGain,sat(a*e)); OUT; }` },
  /** Ground mark. uX.x = 0 fracture, 1 burn; uX.y = reveal; uX.z = pulse. */
  mark: { geo: 'flat', order: 5, offset: true, frag: `uniform sampler2D tMarks; void main(){
    vec2 q=vUv*2.-1.; float r=length(q); if(r>1.) discard;
    vec3 mk=texture2D(tMarks,vec2(vUv.x*.5+uX.x*.5,vUv.y)).rgb;
    vec3 n=nz(q*1.3+uSeed);
    float rev=smoothstep(uX.y,uX.y-.15,r+(n.r-.5)*.15);
    float pulse=uX.z>0.? .65+.35*sin(r*14.-uT*uX.z) : 1.;
    vec3 f=nz(vW.xz*.4), f2=nz(vW.xz*1.7);
    // large marks keep hairline cracks and gain fine secondary fractures
    float big=uX.w;
    float core=mix(mk.r,smoothstep(.82,1.,mk.r+(f.b-.5)*.3+(f2.b-.5)*.15),big);
    float fine=texture2D(tCells,vW.xz*.2+f.r*.06).r*smoothstep(.25,.8,mk.g+mk.b*.2)*big;
    fine=smoothstep(.8,1.,fine);
    float far=smoothstep(12.,35.,length(vW-cameraPosition));
    float t=(mix(core,mk.r,far*.7)*mix(.85,.62+.25*far,big)+fine*.3+mk.g*mix(.22,.06+.3*far,big))*uHeat*pulse*(1.15-r*.8)*(.25+n.b*.9+f.g*.5);
    vec3 em=ramp(t,uMid,uDeep)*smoothstep(.08,.4,t);
    float a=sat(mk.b*.7*uOcc*(.4+f.b*.6+f2.b*.4)+core*.85+fine*.6+mk.g*mix(.35,.6,big)*uOcc);
    vec3 col=uAlb*(uSunC*.5+uSky)*a; float e=uA*rev; gl_FragColor=vec4(col*e+em*e*uGain,sat(a*e)); OUT; }` },
  /** Molten pool. */
  pool: { geo: 'flat', order: 5, offset: true, frag: `void main(){
    vec2 q=vUv*2.-1.; float r=length(q); if(r>1.) discard;
    vec3 n=nz(q*.7+uSeed); vec2 w=vW.xz*.35;
    vec3 lv=texture2D(tLava,w+n.rg*.08+vec2(uT*.01,0.)).rgb; vec3 ce=texture2D(tCells,w*.6).rgb;
    float m=smoothstep(.95,.55,r+(n.r-.5)*.7);
    float crust=smoothstep(.2,.8,ce.g*.5+n.b*.6+r*.6+(1.-uHeat));
    float t=(lv.r*.9+ce.r*.9)*(1.-crust*.8)*uHeat*(.85+.15*sin(uT*3.+n.r*20.));
    vec3 em=ramp(t*1.3,uMid,uDeep)*smoothstep(.1,.4,t);
    float a=m*uOcc; vec3 col=lit(uAlb*(.5+lv.b),.6)*a; float e=uA; gl_FragColor=vec4(col*e+em*e*uGain,sat(a*e)); OUT; }` },
  /** Column of rising energy or smoke. uX = (scroll, twist, taper, density). */
  column: { geo: 'tube', frag: `void main(){
    float f=facing(), y=vUv.y;
    vec2 uv=vec2(vUv.x*2.+y*uX.y+uSeed,y*1.2-uT*uX.x);
    vec3 n=nzl(uv), m=nzl(uv*vec2(2.,1.7)+n.r*.3-vec2(0.,uT*uX.x*.7));
    float env=smoothstep(0.,.06,y)*pow(1.-y,uX.z);
    float d=sat((n.r*.7+m.g*.6+m.b*.3)*env*uX.w*pow(f,2.)-.25-uK*.6);
    vec3 em=ramp(d*uHeat*1.05,uMid,uDeep)*smoothstep(0.,.3,d)*step(.01,uHeat);
    float a=d*uOcc; vec3 col=fogged(lit(uAlb,dot(normalize(vN),uSun)*.4+.5),vZ)*a;
    float e=EDGE; gl_FragColor=vec4(col*e+em*e*uGain,sat(a*e)); OUT; }` },
  /** Whirling funnel. uX = (spin, rise, twist, density). */
  funnel: { geo: 'funnel', frag: `void main(){
    float f=facing(), y=vUv.y;
    vec2 uv=vec2(vUv.x*2.+y*uX.z-uT*uX.x+uSeed,y*.8-uT*uX.y);
    vec3 n=nzl(uv), m=nzl(vec2(uv.x,uv.y*3.)+n.r*.2);
    float env=smoothstep(0.,.12,y)*smoothstep(1.,.6,y+(n.r-.5)*.3);
    float d=sat((n.r*.8+m.g*.5+m.b*.4)*uX.w-.5-uK*.6)*env*smoothstep(.0,.6,f);
    vec3 em=ramp((d*.8+smoothstep(.6,1.,m.g)*.5*env)*uHeat,uMid,uDeep)*smoothstep(.05,.4,d+m.g*.3*env)*step(.01,uHeat);
    float a=d*uOcc; float l=dot(normalize(vN),uSun)*.5+.5;
    vec3 col=fogged(lit(uAlb,l*(.4+m.b)),vZ)*a;
    float e=EDGE; gl_FragColor=vec4(col*e+em*e*uGain,sat(a*e)); OUT; }` },
  /** Bow shock / comet sheath. Geometry runs from the tail (y=0) to the nose (y=1). uX.x = flow speed. */
  sheath: { geo: 'bell', frag: `void main(){
    float f=facing(), y=vUv.y;
    vec2 uv=vec2(vUv.x*2.+uSeed,y*.6+uT*uX.x*.5);
    vec3 n=nzl(uv), m=nzl(vec2(vUv.x*4.+n.r*.25,y*.9+uT*uX.x*.8));
    float env=smoothstep(.05,.8,y+(n.r-.5)*.8)*smoothstep(1.,.75,y);
    float d=sat((n.r*.7+m.g*.7+m.b*.4)*env*1.4-.45)*smoothstep(0.,.75,f);
    vec3 em=ramp((d*.8+y*.35)*uHeat,uMid,uDeep)*smoothstep(0.,.3,d)*step(.01,uHeat);
    float a=d*uOcc; vec3 col=lit(uAlb,dot(normalize(vN),uSun)*.4+.6)*a;
    float e=EDGE; gl_FragColor=vec4(col*e+em*e*uGain,sat(a*e)); OUT; }` },
  /** Wall of the blast front. uK = progress. */
  wall: { geo: 'wall', frag: `void main(){
    float f=facing(), y=vUv.y;
    vec2 uv=vec2(vUv.x*8.+uSeed,y*.4-uT*.8);
    vec3 n=nzl(uv), m=nzl(vec2(vUv.x*20.,y*.7-uT*1.3)+n.r*.2);
    float d=sat((1.-y)*1.3-(1.-n.r)*1.3-(1.-m.b)*.6-uK*.7)*smoothstep(0.,.25,y+(m.b-.5)*.2);
    vec3 em=ramp(d*(1.-y)*uHeat*1.1,uMid,uDeep)*smoothstep(.1,.5,d)*step(.01,uHeat);
    float a=d*uOcc; vec3 col=fogged(lit(uAlb,(dot(normalize(vN),uSun)*.4+.5)*(.5+m.b)),vZ)*a;
    float e=EDGE*(.3+.7*smoothstep(0.,.4,f)); gl_FragColor=vec4(col*e+em*e*uGain,sat(a*e)); OUT; }` },
  /** Spiral disc flowing inward. uX = (speed, twist, arms, density). */
  disc: { geo: 'disc', frag: `void main(){
    vec2 q=vUv*2.-1.; float r=length(q); if(r>1.) discard;
    float an=atan(q.y,q.x)/6.2832, lr=log(max(r,.05));
    vec2 uv=vec2(an+lr*uX.y,lr*.6+uT*uX.x+uSeed);
    vec3 n=nzl(uv*vec2(2.,1.)), m=nzl(vec2(uv.x*4.+n.r*.15,uv.y*2.5));
    float arms=.5+.5*sin((uv.x*uX.z+n.r*.4)*6.2832);
    float env=smoothstep(1.,.45,r+(n.r-.5)*.3)*smoothstep(.1,.4,r);
    float d=sat((arms*.6+n.r*.6+m.g*.5)*uX.w-.55)*env;
    float t=d*(1.3-r)*uHeat+smoothstep(.7,1.,m.g)*env*uHeat*.5;
    vec3 em=ramp(t,uMid,uDeep)*smoothstep(.05,.35,t)*step(.01,uHeat);
    float a=d*uOcc; vec3 col=fogged(lit(uAlb,.3+m.b*.6),vZ)*a;
    float e=EDGE; gl_FragColor=vec4(col*e+em*e*uGain,sat(a*e)); OUT; }` },
  /** Jagged rift along local x. uX.x = reveal 0..1, uX.y = width. */
  rift: { geo: 'flat', order: 5, offset: true, frag: `void main(){
    vec2 q=vUv*2.-1.; float x=q.x*.5+.5;
    vec3 n=nz(vec2(x*.7+uSeed,uSeed*.7)), m=nz(vec2(x*2.5+uSeed,q.y*.4));
    float c=(n.r-.5)*.8+(nz(vec2(x*2.+uSeed,.3)).r-.5)*.3;
    float w=uX.y*(.25+.75*smoothstep(1.,.2,x))*(.6+n.b*.8);
    float d=abs(q.y-c*(1.-x*.3))/max(w,.01);
    float rev=smoothstep(uX.x,uX.x-.08,x)*smoothstep(0.,.06,x);
    float core=smoothstep(1.,.4,d+(m.b-.5)*.4), halo=exp(-d*.9);
    float br=smoothstep(.85,1.,texture2D(tCells,vW.xz*.22+n.r*.1).r)*exp(-d*.35);
    float t=(smoothstep(.8,.1,d)*.7+halo*.15+br*.3)*uHeat*(.55+m.g*.8);
    vec3 em=ramp(t,uMid,uDeep)*smoothstep(.08,.4,t)*step(.01,uHeat);
    float a=sat(core+br*.7+halo*.5*uOcc+exp(-d*.4)*.35*uOcc*m.b);
    vec3 col=uAlb*(uSunC*.5+uSky)*a; float e=uA*rev*smoothstep(1.,.8,abs(q.y)); gl_FragColor=vec4(col*e+em*e*uGain,sat(a*e)); OUT; }` },
  /** Shock front: a thin bright rim trailing radial streaks. uK = progress. */
  shock: { geo: 'disc', frag: `void main(){
    vec2 q=vUv*2.-1.; float r=length(q); if(r>1.||r<.3) discard;
    float an=atan(q.y,q.x)/6.2832;
    vec3 n=nzl(vec2(an*5.+uSeed,r*.4-uT*.6)), m=nzl(vec2(an*14.+uSeed,r*.25-uT));
    float x=r-.93+(n.r-.5)*.06;
    float rim=exp(-sq(x/.018))*smoothstep(.2,.6,n.b+.25-uK*.4);
    float tail=smoothstep(-.5,0.,x)*step(x,.0);
    float st=tail*tail*smoothstep(.35,.85,m.g*.6+m.b*.6);
    float t=(rim*1.1+st*.7)*(1.-uK*.7);
    vec3 em=ramp(t*uHeat,uMid,uDeep)*smoothstep(.03,.3,t)*step(.01,uHeat);
    float a=sat(rim*.7+st*.8)*uOcc; vec3 col=lit(uAlb,.8)*a;
    float e=EDGE; gl_FragColor=vec4(col*e+em*e*uGain,sat(a*e)); OUT; }` },
  /** A star: granulated disc inside a corona of streamers. uX.x = disc radius, uX.y = corona reach; uK erodes. */
  star: { geo: 'card', order: 16, frag: `void main(){
    vec2 q=vUv*2.-1.; float r=length(q); if(r>1.) discard;
    float R0=uX.x, h=max(r-R0,0.)/uX.y; vec2 dir=q/max(r,1e-3);
    vec2 s=q/R0; float z=sqrt(max(1.-dot(s,s),0.));
    vec2 su=s/(z+.5)*.35+vec2(uT*.04,uSeed);
    vec3 g1=nz(su), g2=nz(su*2.2+g1.r*.5-uT*.06);
    float cells=texture2D(tCells,su*1.3+g1.r*.25).r;
    float body=smoothstep(1.03,.9,r/R0+(g1.r-.5)*.12);
    float er=smoothstep(uK*1.3-.15,uK*1.3+.15,g1.r*.8+g2.b*.4+.1);
    // limb-darkened photosphere with bright active regions
    float tb=(.45+z*.6)*(.55+g1.r*.8)+smoothstep(.55,.95,g2.g)*.4+cells*.2;
    tb=tb*uHeat+pow(1.-z,4.)*.3+ (1.-smoothstep(0.,.2,abs(g1.r*.8+g2.b*.4+.1-uK*1.3)))*step(.01,uK)*.8;
    // corona streamers, sampled around the circle so there is no seam
    vec3 n=nz(dir*.35+uSeed+h*.15-uT*.03), m=nz(dir*1.1+uSeed*2.-h*.5+uT*.12+n.r*.2);
    float reach=exp(-h*(7.-5.5*smoothstep(.3,.75,n.r)));
    float cor=sat(reach*(.5+m.g*1.3+m.b*.5)-.08)*smoothstep(1.,.4,h);
    float limb=exp(-h*25.);
    vec3 em=ramp(tb,uMid,uDeep)*body*er+(ramp((.25+cor*.7)*uHeat,uMid,uDeep)*cor*1.2+ramp(1.,uMid,uDeep)*limb*.3)*(1.-body*er)*(1.-uK*.8);
    float a=sat(body*er*.97+cor*uOcc*(1.-uK));
    float e=uA*smoothstep(1.,.85,r); gl_FragColor=vec4(em*e*uGain,sat(a*e)); OUT; }` },
} satisfies Record<string, Def>;
export type ShapeId = keyof typeof DEFS;

const geos = new Map<Geo, THREE.BufferGeometry>();
const lathe = (f: (t: number) => number, n = 16) => new THREE.LatheGeometry(Array.from({ length: n + 1 }, (_, i) => new THREE.Vector2(Math.max(0.001, f(i / n)), i / n)), 48);
function geo(g: Geo) {
  let o = geos.get(g);
  if (o) return o;
  switch (g) {
    case 'sphere': o = new THREE.SphereGeometry(1, 40, 24); break;
    case 'tube': o = new THREE.CylinderGeometry(1, 1, 1, 40, 1, true).translate(0, 0.5, 0); break;
    case 'funnel': o = lathe((t) => 0.3 + 0.7 * t ** 1.6); break;
    case 'bell': o = lathe((t) => (t > 0.8 ? Math.sqrt(Math.max(0, 1 - ((t - 0.8) / 0.2) ** 2)) : 0.45 + 0.55 * Math.sin((t / 0.8) * 1.5708)), 20); break;
    case 'wall': o = lathe((t) => 1 + 0.12 * Math.sin(t * 2.4) - 0.05 * t, 8); break;
    case 'card': o = new THREE.PlaneGeometry(2, 2); break;
    case 'flat': case 'disc': o = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2); break;
  }
  geos.set(g, o); return o;
}

export interface ShapeOpts { h?: Hue; alb?: THREE.ColorRepresentation; heat?: number; occ?: number; x?: [number, number, number, number]; soft?: number; geo?: THREE.BufferGeometry; side?: THREE.Side; order?: number; at?: THREE.Vector3; s?: number | [number, number, number] }

export class Shape {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  u: Record<string, THREE.IUniform>;
  constructor(public id: ShapeId, public proj = false) {
    const d: Def = DEFS[id];
    const m = shader(proj ? PVERT : d.geo === 'card' ? BVERT : VERT, proj ? projected(d.frag) : HEAD + d.frag, {
      uMid: { value: new THREE.Color() }, uDeep: { value: new THREE.Color() }, uAlb: { value: new THREE.Color() },
      uA: { value: 1 }, uT: { value: 0 }, uK: { value: 0 }, uSeed: { value: 0 }, uHeat: { value: 1 }, uOcc: { value: 0 }, uSoft: { value: 1 }, uX: { value: new THREE.Vector4() }, uBodies: bodies,
      ...(id === 'mark' ? { tMarks: { value: tex('syn/marks.jpg', false, false) } } : {}),
    }, proj ? { depthTest: false } : d.offset ? { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 } : {});
    this.u = m.uniforms;
    this.mesh = new THREE.Mesh(geo(d.geo), m); this.mesh.frustumCulled = false;
  }
  reset(o: ShapeOpts) {
    const d: Def = DEFS[this.id], u = this.u, m = this.mesh;
    u.uMid.value.copy(o.h?.mid ?? WHITE); u.uDeep.value.copy(o.h?.deep ?? WHITE); u.uAlb.value.set(o.alb ?? 0x8a8078);
    u.uA.value = 1; u.uT.value = 0; u.uK.value = 0; u.uSeed.value = Math.random() * 7; u.uHeat.value = o.heat ?? (o.h ? 1 : 0); u.uOcc.value = o.occ ?? 0.3; u.uSoft.value = o.soft ?? 1;
    u.uX.value.set(...(o.x ?? [2, 0.3, 1, 1]));
    m.geometry = this.proj ? BOX : o.geo ?? geo(d.geo); m.material.side = this.proj ? THREE.BackSide : o.side ?? d.side ?? THREE.DoubleSide; m.renderOrder = o.order ?? d.order ?? 15;
    m.position.set(0, 0, 0); m.quaternion.identity(); m.scale.setScalar(1); m.visible = true;
    if (o.at) m.position.copy(o.at);
    if (typeof o.s === 'number') m.scale.setScalar(o.s); else if (o.s) m.scale.set(...o.s);
    return this;
  }
  get pos() { return this.mesh.position; }
  set a(v: number) { this.u.uA.value = v; this.mesh.visible = v > 0.003; }
  set k(v: number) { this.u.uK.value = v; }
  set heat(v: number) { this.u.uHeat.value = v; }
  get x() { return this.u.uX.value as THREE.Vector4; }
  s(x: number, y = x, z = x) { this.mesh.scale.set(Math.max(x, 1e-3), Math.max(y, 1e-3), Math.max(z, 1e-3)); return this; }
  face(n: THREE.Vector3) { this.mesh.quaternion.setFromUnitVectors(Y, _d.copy(n).normalize()); return this; }
}
const WHITE = new THREE.Color(1, 1, 1), Y = new THREE.Vector3(0, 1, 0), _d = new THREE.Vector3();
