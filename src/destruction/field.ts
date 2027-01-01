import * as THREE from 'three';
import { LOOK_LIST } from './config';

/** Damage volumes of one building, evaluated identically on the CPU and in GLSL. Coordinates are in the building frame. */

export const MAX_WOUNDS = 16;

export interface Wound {
  x: number; y: number; z: number;
  /** Rounding radius; the whole radius for a sphere. */
  r: number;
  /** Half extents of the core box. */
  ex: number; ey: number; ez: number;
  /** Edge roughness in metres. */
  amp: number;
  type: number;
  born: number;
  /** Reach of surface damage beyond the edge, metres. */
  halo: number;
  /** false = surface mark only. */
  cut: boolean;
  /** Reach of shattered glass beyond the edge. */
  glass: number;
  /** A whole section that broke away. */
  section?: boolean;
}

// ---- noise mirrored in GLSL
function hash(x: number, y: number, z: number) {
  let h = (Math.imul(x, 0x8da6b343 | 0) ^ Math.imul(y, 0xd8163841 | 0) ^ Math.imul(z, 0xcb1ab31f | 0)) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12; h = Math.imul(h, 0x297a2d39) >>> 0;
  h ^= h >>> 15;
  return (h & 0xffff) / 65535;
}
function vnoise(x: number, y: number, z: number) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iy, iz), b = hash(ix + 1, iy, iz), c = hash(ix, iy + 1, iz), d = hash(ix + 1, iy + 1, iz);
  const e = hash(ix, iy, iz + 1), f = hash(ix + 1, iy, iz + 1), g = hash(ix, iy + 1, iz + 1), h = hash(ix + 1, iy + 1, iz + 1);
  const l0 = a + (b - a) * fx, l1 = c + (d - c) * fx, l2 = e + (f - e) * fx, l3 = g + (h - g) * fx;
  const m0 = l0 + (l1 - l0) * fy, m1 = l2 + (l3 - l2) * fy;
  return m0 + (m1 - m0) * fz;
}
/** Faceted chips: nearest-site value in a skewed lattice. */
function chips(x: number, y: number, z: number) {
  // Skew so cell borders never line up with walls.
  const u = x * 0.8 + y * 0.48 + z * 0.36, v = -x * 0.6 + y * 0.64 + z * 0.48, w = -y * 0.6 + z * 0.8;
  const iu = Math.floor(u), iv = Math.floor(v), iw = Math.floor(w);
  const fu = u - iu, fv = v - iv, fw = w - iw;
  const h = hash(iu + 101, iv + 57, iw + 13);
  // Split each cell along a diagonal for triangular facets.
  const s = h > 0.5 ? fu + fv + fw * 0.5 : fu - fv + 1 + fw * 0.5;
  return s > 1.25 ? hash(iu + 7, iv + 211, iw + 91) : h;
}
/** Stepped courses: blocks that break out whole, like masonry. */
function courses(x: number, y: number, z: number) {
  const row = Math.floor(y), off = hash(row, 7, 3) * 3;
  const u = (x + z * 0.7) * 0.6 + off;
  return hash(Math.floor(u), row, Math.floor((z - x * 0.7) * 0.25));
}
/** Displacement in roughly -1.3..1.3. */
export function jag(x: number, y: number, z: number, scale: number) {
  const s = 1 / scale;
  const a = Math.max(-0.5, Math.min(0.5, (vnoise(x * s * 0.7 + 50, y * s * 0.7 + 50, z * s * 0.7 + 50) - 0.5) * 1.8));
  const k = courses(x * s * 1.6 + 400, y * s * 1.6 + 400, z * s * 1.6 + 400) - 0.5;
  const b = chips(x * s * 1.7 + 300, y * s * 1.7 + 300, z * s * 1.7 + 300) - 0.5;
  const c = chips(x * s * 4.3 + 900, y * s * 4.3 + 900, z * s * 4.3 + 900) - 0.5;
  return a * 1.7 + k * 0.45 + b * 0.6 + c * 0.28;
}
export const jagScale = (amp: number) => Math.max(0.6, amp * 2.4);

export function baseSdf(w: Wound, x: number, y: number, z: number) {
  const qx = Math.abs(x - w.x) - w.ex, qy = Math.abs(y - w.y) - w.ey, qz = Math.abs(z - w.z) - w.ez;
  const ox = Math.max(qx, 0), oy = Math.max(qy, 0), oz = Math.max(qz, 0);
  return Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(qx, qy, qz), 0) - w.r;
}
export function woundSdf(w: Wound, x: number, y: number, z: number) {
  const d = baseSdf(w, x, y, z);
  if (d > w.amp * 1.6 || d < -w.amp * 1.6) return d;
  return d + jag(x, y, z, jagScale(w.amp)) * w.amp;
}
/** Overall half size of a wound. */
export const woundSize = (w: Wound) => w.r + (w.ex + w.ey + w.ez) / 3;
/** How far slabs and columns reach into a wound compared with the facade. */
export const coreInset = (w: Wound) => { const s = woundSize(w); return w.section ? Math.min(1 + s * 0.3, 4) : Math.min(s * 0.7, 4.5); };

export class Field {
  wounds: Wound[] = [];
  /** Everything above this local height is gone. */
  top = 1e5;
  topAmp = 1.5;

  /** Signed distance to removed space; negative inside a hole. */
  sdf(x: number, y: number, z: number, core = false, rough = true) {
    let d = this.top - y;
    if (rough && Math.abs(d) < this.topAmp * 1.6) d += jag(x, y, z, jagScale(this.topAmp)) * this.topAmp;
    if (core) d -= 0.4;
    for (let i = 0; i < this.wounds.length; i++) {
      const w = this.wounds[i];
      if (!w.cut) continue;
      let k = baseSdf(w, x, y, z);
      if (rough && Math.abs(k) < w.amp * 1.6) k += jag(x, y, z, jagScale(w.amp)) * w.amp * (core ? 0.5 : 1);
      if (core) k += coreInset(w);
      if (k < d) d = k;
    }
    return d;
  }
}

const glslLooks = () => {
  const v = (hex: number, k = 1) => { const c = new THREE.Color(hex).multiplyScalar(k); return `vec3(${c.r.toFixed(3)},${c.g.toFixed(3)},${c.b.toFixed(3)})`; };
  return `
const vec4 DX_STAIN[9] = vec4[9](${LOOK_LIST.map((l) => `vec4(${v(l.stain)},${l.stainAmt.toFixed(2)})`).join(',')});
const vec4 DX_GLOW[9] = vec4[9](${LOOK_LIST.map((l) => `vec4(${v(l.glow, l.glowAmt)},${l.cool.toFixed(2)})`).join(',')});
const vec4 DX_KIND[9] = vec4[9](${LOOK_LIST.map((l) => `vec4(${l.crack.toFixed(2)},${l.soot.toFixed(2)},0.,0.)`).join(',')});`;
};

export const FIELD_GLSL = /* glsl */ `
#define DX_MAX ${MAX_WOUNDS}
uniform vec4 dxA[DX_MAX];
uniform vec4 dxB[DX_MAX];
uniform vec4 dxC[DX_MAX];
uniform vec4 dxD[DX_MAX];
uniform int dxN;
uniform vec4 dxClip;   // x: keep above, y: keep below, z: amp, w: unused
uniform vec4 dxKeepA;  // keep-volume centre + r (pieces)
uniform vec4 dxKeepB;  // keep-volume extents + amp; w < 0 disables
uniform vec4 dxMisc;   // x: crush world y, y: time, z: core flag, w: global char
uniform vec4 dxBound;  // bounding sphere of all wounds

float dxHash(ivec3 p){
  uint h = (uint(p.x)*0x8da6b343u) ^ (uint(p.y)*0xd8163841u) ^ (uint(p.z)*0xcb1ab31fu);
  h ^= h>>15u; h *= 0x2c1b3c6du; h ^= h>>12u; h *= 0x297a2d39u; h ^= h>>15u;
  return float(h & 0xffffu)/65535.;
}
float dxNoise(vec3 p){
  vec3 fl=floor(p); ivec3 i=ivec3(fl); vec3 f=p-fl; f=f*f*(3.-2.*f);
  return mix(mix(mix(dxHash(i),dxHash(i+ivec3(1,0,0)),f.x),mix(dxHash(i+ivec3(0,1,0)),dxHash(i+ivec3(1,1,0)),f.x),f.y),
             mix(mix(dxHash(i+ivec3(0,0,1)),dxHash(i+ivec3(1,0,1)),f.x),mix(dxHash(i+ivec3(0,1,1)),dxHash(i+ivec3(1,1,1)),f.x),f.y),f.z);
}
float dxChips(vec3 p){
  vec3 q=vec3(p.x*.8+p.y*.48+p.z*.36, -p.x*.6+p.y*.64+p.z*.48, -p.y*.6+p.z*.8);
  vec3 fl=floor(q); ivec3 i=ivec3(fl); vec3 f=q-fl;
  float h=dxHash(i+ivec3(101,57,13));
  float s=h>.5?f.x+f.y+f.z*.5:f.x-f.y+1.+f.z*.5;
  return s>1.25?dxHash(i+ivec3(7,211,91)):h;
}
float dxCourses(vec3 p){
  float row=floor(p.y); float off=dxHash(ivec3(int(row),7,3))*3.;
  float u=(p.x+p.z*.7)*.6+off;
  return dxHash(ivec3(int(floor(u)),int(row),int(floor((p.z-p.x*.7)*.25))));
}
float dxJag(vec3 p, float amp){
  float s=1./max(.6,amp*2.4);
  return clamp((dxNoise(p*s*.7+50.)-.5)*1.8,-.5,.5)*1.7+(dxCourses(p*s*1.6+400.)-.5)*.45+(dxChips(p*s*1.7+300.)-.5)*.6+(dxChips(p*s*4.3+900.)-.5)*.28;
}
float dxBox(vec3 p, vec4 a, vec3 e){
  vec3 q=abs(p-a.xyz)-e;
  return length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.)-a.w;
}
float dxRough(float d, vec3 p, float amp){ return abs(d)<amp*1.6?d+dxJag(p,amp)*amp:d; }

// Results of the last evaluation.
float dxEdge;   // distance outside the nearest cut
float dxHalo;   // 0..1 surface damage
float dxGlassD; // 0..1 glass breakage
float dxAge;
int dxType;
vec3 dxRel;
float dxSootUp; float dxPri;
float dxSkin = 0.;

float dxField(vec3 p, bool full){
  float core=dxMisc.z;
  float d=dxRough(dxClip.y-p.y,p,dxClip.z)-core*.4;
  d=min(d,dxRough(p.y-dxClip.x,p,dxClip.z));
  if(dxKeepB.w>=0.) d=min(d,-dxRough(dxBox(p,dxKeepA,dxKeepB.xyz),p,dxKeepB.w));
  dxHalo=0.; dxGlassD=0.; dxAge=100.; dxType=0; dxRel=vec3(0.,1.,0.); dxSootUp=0.; dxPri=0.;
  if(length(p-dxBound.xyz)>dxBound.w){ dxEdge=d; return d; }
  for(int i=0;i<DX_MAX;i++){
    if(i>=dxN) break;
    vec4 A=dxA[i], B=dxB[i], C=dxC[i], D=dxD[i];
    float b=dxBox(p,A,B.xyz);
    float reach=max(C.z*1.3,D.y)+B.w*1.6+max(B.x,max(B.y,B.z))*.5;
    if(b>reach&&(!full||p.y<A.y||b>(max(B.x,B.z)+A.w)*3.5+C.z*1.5+6.)) continue;
    bool cut=C.w<.5;
    float k=b;
    if(cut){
      k=dxRough(b,p,B.w); if(core>.5&&dxSkin<.5) k=mix(b,k,.5)+D.x; else if(dxSkin>.5) k-=.12;
      d=min(d,k);
      if(k<0.&&!full) { dxEdge=d; return d; }
    }
    if(full){
      vec3 rel=p-A.xyz;
      float span=cut?C.z:C.z+A.w;
      // Surface damage spreads as a soft ellipsoid around the wound.
      vec3 ext=max(B.xyz+A.w,vec3(.3));
      float avg=(ext.x+ext.y+ext.z)/3.;
      float e=cut?mix(k,(length(rel/ext)-1.)*avg,.65):length(rel);
      float h=1.-clamp(e/span,0.,1.);
      // Soot plume: starts at the opening and rises in a widening, meandering column.
      float hw=max(max(ext.x,ext.z),.6);
      float rise=rel.y-ext.y*.2;
      float tall=min(hw*3.5+span*1.5+6.,60.);
      float tr=clamp(rise/tall,0.,1.);
      vec2 lat=rel.xz+vec2(sin(rise*.3+A.x)+.5*sin(rise*.8+A.z),cos(rise*.27+A.z)+.5*sin(rise*.7+A.x))*tr*hw*.7;
      float width=hw*(1.+tr*1.1)+1.;
      float across=length(lat)/width;
      float su=(1.-smoothstep(.4,1.35,across))*pow(1.-tr,.8)*smoothstep(-ext.y*.8,0.,rise);
      // a thin fringe around the rest of the opening, fading out below it
      float fringe=(1.-smoothstep(-.2,1.6,cut?k:b))*smoothstep(-ext.y*1.2,ext.y*.3,rel.y);
      su=max(su,fringe*.7);
      int ty=int(C.x+.5);
      // Staining damage outranks plain fractures where wounds overlap.
      float pri=max(h,su*.8)*(ty>2?1.6:1.)+(ty>2&&max(h,su)>0.?.25:0.);
      if(pri>dxPri){ dxPri=pri; dxType=ty; dxAge=dxMisc.y-C.y; dxRel=rel; dxHalo=h; dxSootUp=su; }
      else if(ty==dxType){ dxHalo=max(dxHalo,h); dxSootUp=max(dxSootUp,su); }
      if(D.y>0.) dxGlassD=max(dxGlassD,1.-clamp(max(b,0.)/D.y,0.,1.));
    }
  }
  dxEdge=d;
  return d;
}
`;

export const LOOK_GLSL = glslLooks();

/** Uniform block for one rendered copy of a field. */
export class FieldUniforms {
  u = {
    dxA: { value: Array.from({ length: MAX_WOUNDS }, () => new THREE.Vector4()) },
    dxB: { value: Array.from({ length: MAX_WOUNDS }, () => new THREE.Vector4()) },
    dxC: { value: Array.from({ length: MAX_WOUNDS }, () => new THREE.Vector4()) },
    dxD: { value: Array.from({ length: MAX_WOUNDS }, () => new THREE.Vector4()) },
    dxN: { value: 0 },
    dxClip: { value: new THREE.Vector4(-1e5, 1e5, 1.5, 0) },
    dxKeepA: { value: new THREE.Vector4() },
    dxKeepB: { value: new THREE.Vector4(0, 0, 0, -1) },
    dxMisc: { value: new THREE.Vector4(-1e5, 0, 0, 0) },
    dxBound: { value: new THREE.Vector4(0, 0, 0, -1) },
    /** x: grid start, y: floor height, z: bay width, w: glass mode (1 = discard broken panes) */
    dxGrid: { value: new THREE.Vector4(0, 3.5, 3, 0) },
    /** rgb: exposed core colour, a: interior y range is in dxInner */
    dxCore: { value: new THREE.Vector4(0.3, 0.28, 0.26, 1) },
    /** xy: y range in which real interior exists; zw: window size as a fraction of the bay */
    dxInner: { value: new THREE.Vector4(1e5, -1e5, 0.6, 0.6) },
    /** Per facing (+x, -x, +z, -z): u offset and bay width of the main wall. */
    dxFace: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, 3, 0, 0)) },
  };

  /** A sibling sharing wounds but with its own core flag. */
  derive(core: number) {
    const f = new FieldUniforms();
    const misc = { value: this.u.dxMisc.value.clone() };
    misc.value.z = core;
    f.u = { ...this.u, dxMisc: misc };
    return f;
  }

  set(field: Field, skip?: Wound) {
    const u = this.u;
    let n = 0;
    const box = new THREE.Box3();
    for (const w of field.wounds) {
      if (w === skip || n >= MAX_WOUNDS) continue;
      u.dxA.value[n].set(w.x, w.y, w.z, w.r);
      u.dxB.value[n].set(w.ex, w.ey, w.ez, w.amp);
      u.dxC.value[n].set(w.type, w.born, w.halo, w.cut ? 0 : 1);
      u.dxD.value[n].set(coreInset(w), w.glass, 0, 0);
      const m = w.r + Math.max(w.halo * 1.3, w.glass) + w.amp * 1.6 + (Math.max(w.ex, w.ez) + w.r) * 3.5 + w.halo * 1.5 + 6;
      box.expandByPoint(new THREE.Vector3(w.x - w.ex - m, w.y - w.ey - m, w.z - w.ez - m));
      box.expandByPoint(new THREE.Vector3(w.x + w.ex + m, w.y + w.ey + m, w.z + w.ez + m));
      n++;
    }
    u.dxN.value = n;
    if (n) {
      const s = box.getBoundingSphere(new THREE.Sphere());
      u.dxBound.value.set(s.center.x, s.center.y, s.center.z, s.radius);
    } else u.dxBound.value.set(0, 0, 0, -1);
    u.dxClip.value.y = field.top;
    u.dxClip.value.z = field.topAmp;
  }
}
