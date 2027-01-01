import * as THREE from 'three';
import type { GameContext, Vec3 } from '@/contracts';
import { tex, propMesh } from './assets';
import { V, rand, qualityScale, clamp } from './util';

export const GAMMA = new THREE.Color(0.28, 1.0, 0.42);

export const shared = {
  uTime: { value: 0 },
  uNoise: { value: null as THREE.Texture | null },
  uSmoke: { value: null as THREE.Texture | null },
  uSun: { value: V(0.5, 0.5, 0.3).normalize() },
  uSunCol: { value: new THREE.Color(1, 0.85, 0.7) },
  uAmb: { value: new THREE.Color(0.35, 0.4, 0.48) },
  uFog: { value: new THREE.Color(0.6, 0.6, 0.6) },
  uFogD: { value: 0 },
  uGlowPos: { value: V() },
  uGlowCol: { value: new THREE.Color(0, 0, 0) },
  uGlowR: { value: 30 },
  uFloor: { value: -1e4 },
};

export function initFx() {
  shared.uNoise.value = tex('fx/noise.webp');
  shared.uSmoke.value = tex('fx/smoke.webp', false, false);
}

// ------------------------------------------------------------------ particles
export interface PuffOpts {
  pos: Vec3; vel?: Vec3; size: number; grow?: number; life: number;
  color?: THREE.ColorRepresentation; alpha?: number; drag?: number; rise?: number;
  /** 0 = smoke, >0 = initial heat (fire that cools into smoke). */
  heat?: number; cool?: number; tint?: THREE.Color; spin?: number; erode?: number; floor?: number;
}

interface Puff { p: THREE.Vector3; v: THREE.Vector3; age: number; life: number; s0: number; s1: number; col: THREE.Color; a: number; drag: number; rise: number; heat: number; cool: number; rot: number; spin: number; tile: number; tint: THREE.Color; d: number; erode: number; floor: number }

const PUFF_VS = /* glsl */ `
attribute vec3 iPos; attribute vec4 iA; attribute vec4 iCol; attribute vec4 iB; attribute vec3 iTint;
varying vec2 vUv; varying vec2 vQ; varying vec4 vCol; varying vec4 vB; varying vec3 vTint; varying vec3 vL; varying vec3 vG; varying float vFog; varying float vNear; varying vec2 vH;
uniform vec3 uSun, uGlowPos; uniform float uGlowR, uFogD;
void main(){
  vQ=position.xy; float c=cos(iA.y), s=sin(iA.y);
  vec2 r=mat2(c,s,-s,c)*position.xy;
  vec4 mv=viewMatrix*vec4(iPos,1.0);
  float dist=-mv.z;
  mv.xy+=r*iA.x;
  vH=vec2((iPos.y-iA.w)/iA.x+r.y*viewMatrix[1][1], 0.0);
  vUv=(position.xy*0.5+0.5)*0.5+vec2(mod(iA.z,2.0),floor(iA.z/2.0))*0.5;
  vCol=iCol; vB=iB; vTint=iTint;
  mat2 inv=mat2(c,-s,s,c);
  vec3 L=(viewMatrix*vec4(uSun,0.0)).xyz; vL=vec3(inv*L.xy,L.z);
  vec3 gd=uGlowPos-iPos; float gl=length(gd);
  vec3 G=(viewMatrix*vec4(gd/max(gl,0.01),0.0)).xyz;
  vG=vec3(inv*G.xy,G.z)*clamp(1.0-gl/uGlowR,0.0,1.0);
  vFog=1.0-exp(-uFogD*uFogD*dist*dist);
  vNear=smoothstep(iA.x*0.3,iA.x*1.6+1.0,dist);
  gl_Position=projectionMatrix*mv;
}`;
const PUFF_FS = /* glsl */ `
uniform sampler2D uSmoke,uNoise; uniform vec3 uSunCol,uAmb,uFog,uGlowCol; uniform float uTime;
varying vec2 vUv; varying vec2 vQ; varying vec4 vCol; varying vec4 vB; varying vec3 vTint; varying vec3 vL; varying vec3 vG; varying float vFog; varying float vNear; varying vec2 vH;
float lit(vec4 t, vec3 L){
  // R:+x G:+y B:front. Opposite sides approximated from the complement.
  float x = L.x>0.0 ? t.r : clamp(1.15-t.r-t.b*0.4,0.0,1.0)*(0.4+0.6*t.b+0.3);
  float y = L.y>0.0 ? t.g : clamp(1.15-t.g-t.b*0.4,0.0,1.0)*(0.4+0.6*t.b+0.3);
  float z = L.z>0.0 ? t.b : (1.0-t.a)*0.9+0.08;
  vec3 w=L*L; return dot(w,vec3(x,y,z));
}
vec3 fire(float h){
  return mix(mix(vec3(0.35,0.04,0.005),vec3(1.0,0.32,0.05),smoothstep(0.15,0.6,h)),vec3(1.0,0.62,0.25),smoothstep(0.8,1.3,h));
}
void main(){
  vec4 t=texture2D(uSmoke,vUv);
  float age=vB.x, heat=vB.y, seed=vB.z, er=vB.w;
  vec2 q=vQ*0.35+seed*7.0;
  float n=texture2D(uNoise,q+vec2(0.0,-age*0.25)).r;
  float n2=texture2D(uNoise,q*1.7+vec2(age*0.15,0.0)).g;
  float e=age*er;
  float a=clamp((t.a*(0.75+0.5*n)-e*0.9*(1.2-n))/(1.0-e*0.5+0.001),0.0,1.0);
  a*=vCol.a*vNear*smoothstep(-0.1,0.7,vH.x);
  if(a<0.004) discard;
  float l=lit(t,normalize(vL));
  vec3 col=vCol.rgb*(uAmb*(0.55+0.6*t.g)+uSunCol*l*1.25);
  float gw=length(vG);
  if(gw>0.001) col+=uGlowCol*gw*gw*(0.1+lit(t,vG/gw))*(vCol.rgb+0.05)*1.2;
  vec3 em=vec3(0.0);
  if(heat>0.001){
    float core=clamp(1.0-length(vQ)*0.9,0.0,1.0);
    float n3=texture2D(uNoise,q*3.1+vec2(0.3,-age*0.6)).b;
    float h=clamp(heat*(0.25+core*0.75+(n-0.5)*1.4+(n2-0.5)*1.1+(n3-0.3)*0.6)*(1.2-t.b*0.75),0.0,1.2);
    em=fire(h)*vTint*smoothstep(0.12,0.7,h)*(0.7+h*h*2.2);
    col*=1.0-clamp(h,0.0,0.8);
  }
  col=mix(col,uFog,vFog)+em*(1.0-vFog*0.7);
  gl_FragColor=vec4(col*a,a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

class Puffs {
  mesh: THREE.Mesh;
  list: Puff[] = [];
  pool: Puff[] = [];
  geo = new THREE.InstancedBufferGeometry();
  attrs: Record<string, THREE.InstancedBufferAttribute> = {};
  constructor(public max: number) {
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    for (const [k, n] of [['iPos', 3], ['iA', 4], ['iCol', 4], ['iB', 4], ['iTint', 3]] as const) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(max * n), n).setUsage(THREE.DynamicDrawUsage);
      this.attrs[k] = a;
      this.geo.setAttribute(k, a);
    }
    const mat = new THREE.ShaderMaterial({
      vertexShader: PUFF_VS, fragmentShader: PUFF_FS, uniforms: shared,
      transparent: true, depthWrite: false, premultipliedAlpha: true,
    });
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
  }
  add(o: PuffOpts) {
    if (this.list.length >= this.max) return;
    const p = this.pool.pop() ?? ({ p: V(), v: V(), col: new THREE.Color(), tint: new THREE.Color() } as Puff);
    p.p.copy(o.pos); p.v.copy(o.vel ?? V());
    p.age = 0; p.life = o.life; p.s0 = o.size; p.s1 = o.size * (o.grow ?? 2);
    p.col.set(o.color ?? 0x777777); p.a = o.alpha ?? 0.7;
    p.drag = o.drag ?? 1; p.rise = o.rise ?? 0.5;
    p.heat = o.heat ?? 0; p.cool = o.cool ?? 1.5;
    p.rot = rand(0, 6.28); p.spin = o.spin ?? rand(-0.4, 0.4); p.tile = Math.floor(rand(0, 4));
    p.tint.copy(o.tint ?? WHITE); p.erode = o.erode ?? 0.8; p.floor = o.floor ?? shared.uFloor.value;
    this.list.push(p);
  }
  update(dt: number, cam: Vec3) {
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) {
      const p = L[i];
      p.age += dt;
      if (p.age >= p.life) { this.pool.push(p); L[i] = L[L.length - 1]; L.pop(); continue; }
      p.v.multiplyScalar(Math.exp(-p.drag * dt));
      p.v.y += p.rise * dt;
      p.p.addScaledVector(p.v, dt);
      p.rot += p.spin * dt;
      p.heat = Math.max(0, p.heat - p.cool * dt);
      p.d = p.p.distanceToSquared(cam);
    }
    L.sort((a, b) => b.d - a.d);
    const { iPos, iA, iCol, iB, iTint } = this.attrs;
    for (let i = 0; i < L.length; i++) {
      const p = L[i], t = p.age / p.life;
      const s = p.s0 + (p.s1 - p.s0) * (1 - (1 - t) * (1 - t));
      const fade = Math.min(1, t * (p.heat > 0 ? 20 : 8)) * (1 - t * t);
      iPos.setXYZ(i, p.p.x, p.p.y, p.p.z);
      iA.setXYZW(i, s, p.rot, p.tile, p.floor);
      iCol.setXYZW(i, p.col.r, p.col.g, p.col.b, p.a * fade);
      iB.setXYZW(i, t, p.heat, (p.s0 * 13.7) % 1, p.erode);
      iTint.setXYZ(i, p.tint.r, p.tint.g, p.tint.b);
    }
    for (const k in this.attrs) {
      const a = this.attrs[k];
      a.clearUpdateRanges(); a.addUpdateRange(0, L.length * a.itemSize); a.needsUpdate = true;
    }
    this.geo.instanceCount = L.length;
    this.mesh.visible = L.length > 0;
  }
  clear() { this.pool.push(...this.list); this.list.length = 0; }
}
const WHITE = new THREE.Color(1, 1, 1);

// ------------------------------------------------------------------ sparks (velocity stretched)
interface Spark { p: THREE.Vector3; v: THREE.Vector3; age: number; life: number; w: number; col: THREE.Color; g: number; drag: number; stretch: number; floor: number }
class Sparks {
  mesh: THREE.Mesh; list: Spark[] = []; pool: Spark[] = [];
  geo = new THREE.InstancedBufferGeometry();
  a: THREE.InstancedBufferAttribute; b: THREE.InstancedBufferAttribute; c: THREE.InstancedBufferAttribute;
  constructor(public max: number) {
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (k: string) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute(k, a); return a; };
    this.a = mk('iP'); this.b = mk('iV'); this.c = mk('iC');
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute vec4 iP,iV,iC; varying vec2 vQ; varying vec3 vC;
      void main(){ vQ=position.xy; vC=iC.rgb;
        vec4 h=viewMatrix*vec4(iP.xyz,1.0); vec4 t=viewMatrix*vec4(iP.xyz-iV.xyz*iV.w,1.0);
        vec2 d=h.xy-t.xy; float l=length(d); vec2 dir=l>1e-4?d/l:vec2(0,1); vec2 n=vec2(-dir.y,dir.x);
        float w=max(iP.w, -h.z*0.0012); vC*=min(1.0,iP.w/w*1.5);
        vec4 m=mix(t,h,position.y*0.5+0.5); m.xy+=n*position.x*w+dir*position.y*w;
        gl_Position=projectionMatrix*m; }`,
      fragmentShader: `varying vec2 vQ; varying vec3 vC;
      void main(){ float f=(1.0-abs(vQ.x))*(0.35+0.65*(vQ.y*0.5+0.5)); gl_FragColor=vec4(vC*f*f*1.5,1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 12;
  }
  add(p: Vec3, v: Vec3, col: THREE.Color, life: number, w: number, g = 9.8, drag = 0.5, stretch = 0.04, floor = -1e9) {
    if (this.list.length >= this.max) return;
    const s = this.pool.pop() ?? ({ p: V(), v: V(), col: new THREE.Color() } as Spark);
    s.p.copy(p); s.v.copy(v); s.col.copy(col); s.age = 0; s.life = life; s.w = w; s.g = g; s.drag = drag; s.stretch = stretch; s.floor = floor;
    this.list.push(s);
  }
  update(dt: number) {
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) {
      const s = L[i]; s.age += dt;
      if (s.age >= s.life) { this.pool.push(s); L[i] = L[L.length - 1]; L.pop(); continue; }
      s.v.multiplyScalar(Math.exp(-s.drag * dt)); s.v.y -= s.g * dt; s.p.addScaledVector(s.v, dt);
      if (s.p.y < s.floor) { s.p.y = s.floor; s.v.y *= -0.35; s.v.x *= 0.6; s.v.z *= 0.6; }
    }
    for (let i = 0; i < L.length; i++) {
      const s = L[i], k = 1 - s.age / s.life, f = k * k * (0.7 + Math.random() * 0.3);
      this.a.setXYZW(i, s.p.x, s.p.y, s.p.z, s.w);
      this.b.setXYZW(i, s.v.x, s.v.y, s.v.z, s.stretch);
      this.c.setXYZW(i, s.col.r * f, s.col.g * f * (0.6 + 0.4 * k), s.col.b * f * (0.5 + 0.5 * k), 1);
    }
    for (const a of [this.a, this.b, this.c]) { a.clearUpdateRanges(); a.addUpdateRange(0, L.length * 4); a.needsUpdate = true; }
    this.geo.instanceCount = L.length; this.mesh.visible = L.length > 0;
  }
  clear() { this.pool.push(...this.list); this.list.length = 0; }
}

// ------------------------------------------------------------------ debris
interface Chunk { p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; w: THREE.Vector3; s: number; age: number; life: number; floor: number; rest: boolean; trail: number }
class Debris {
  mesh: THREE.InstancedMesh; list: Chunk[] = []; m = new THREE.Matrix4(); dq = new THREE.Quaternion(); e = new THREE.Euler(); sc = V();
  constructor(name: string, public max: number, tint?: number) {
    const pm = propMesh(name);
    const mat = (pm?.material as THREE.MeshStandardMaterial | undefined)?.clone() ?? new THREE.MeshStandardMaterial({ color: 0x555555 });
    if (tint) mat.color.set(tint);
    this.mesh = new THREE.InstancedMesh(pm?.geometry ?? new THREE.IcosahedronGeometry(0.5, 1), mat, max);
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.castShadow = true; this.mesh.receiveShadow = true;
  }
  add(p: Vec3, v: Vec3, s: number, floor: number, life = 6, trail = 0) {
    if (this.list.length >= this.max) this.list.shift();
    this.list.push({ p: p.clone(), v: v.clone(), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(rand(0, 6), rand(0, 6), rand(0, 6))), w: V(rand(-8, 8), rand(-8, 8), rand(-8, 8)), s, age: 0, life, floor, rest: false, trail });
  }
  update(dt: number, fx: Fx) {
    const L = this.list;
    for (let i = L.length - 1; i >= 0; i--) {
      const c = L[i]; c.age += dt;
      if (c.age > c.life) { L.splice(i, 1); continue; }
      if (c.rest) continue;
      c.v.y -= 14 * dt; c.p.addScaledVector(c.v, dt);
      c.q.multiply(this.dq.setFromEuler(this.e.set(c.w.x * dt, c.w.y * dt, c.w.z * dt)));
      if (c.trail > 0 && c.age < c.trail && Math.random() < dt * 40) fx.puffs.add({ pos: c.p, size: c.s * 0.9, grow: 3, life: 1.6, color: 0x2a2826, alpha: 0.6, heat: 0.9 * (1 - c.age / c.trail), cool: 3, rise: 0.3 });
      if (c.p.y < c.floor + c.s * 0.2) {
        c.p.y = c.floor + c.s * 0.2; c.v.y *= -0.3; c.v.x *= 0.5; c.v.z *= 0.5; c.w.multiplyScalar(0.5);
        if (Math.abs(c.v.y) < 1.5) c.rest = true;
      }
    }
    for (let i = 0; i < L.length; i++) {
      const c = L[i]; const k = c.s * clamp((c.life - c.age) / 0.8);
      this.mesh.setMatrixAt(i, this.m.compose(c.p, c.q, this.sc.setScalar(k)));
    }
    this.mesh.count = L.length; this.mesh.instanceMatrix.needsUpdate = true; this.mesh.visible = L.length > 0;
  }
}

// ------------------------------------------------------------------ electric arcs
interface Arc { a: THREE.Vector3; b: THREE.Vector3; age: number; life: number; w: number; col: THREE.Color; jag: number; pts: THREE.Vector3[][]; seed: number }
class Arcs {
  mesh: THREE.Mesh; list: Arc[] = [];
  pos: Float32Array; col: Float32Array; uv: Float32Array; max = 6000; geo = new THREE.BufferGeometry();
  constructor() {
    this.pos = new Float32Array(this.max * 18); this.col = new Float32Array(this.max * 18); this.uv = new Float32Array(this.max * 12);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, vertexColors: true,
      vertexShader: `varying vec2 vUv; varying vec3 vC; void main(){vUv=uv;vC=color;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
      fragmentShader: `varying vec2 vUv; varying vec3 vC; void main(){ float d=abs(vUv.x); float core=exp(-d*d*160.0); float halo=exp(-d*6.0)*0.12*(1.0-d);
        gl_FragColor=vec4(mix(vC,vec3(max(vC.r,max(vC.g,vC.b))),0.35)*core*1.2+vC*halo,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 13;
  }
  static path(a: Vec3, b: Vec3, jag: number, depth: number): THREE.Vector3[] {
    let pts = [a.clone(), b.clone()];
    let amp = a.distanceTo(b) * jag;
    for (let d = 0; d < depth; d++) {
      const n: THREE.Vector3[] = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const m = pts[i].clone().lerp(pts[i + 1], rand(0.4, 0.6));
        m.x += rand(-amp, amp); m.y += rand(-amp, amp); m.z += rand(-amp, amp);
        n.push(m, pts[i + 1]);
      }
      pts = n; amp *= 0.55;
    }
    return pts;
  }
  add(a: Vec3, b: Vec3, col: THREE.Color, w = 0.3, life = 0.15, jag = 0.18, branches = 2) {
    const main = Arcs.path(a, b, jag, 6);
    const pts = [main];
    const len = a.distanceTo(b);
    for (let i = 0; i < branches; i++) {
      const s = main[Math.floor(rand(8, main.length - 16))];
      const e = s.clone().add(V().subVectors(b, a).multiplyScalar(rand(0.15, 0.35))).add(V(rand(-1, 1), rand(-1, 1), rand(-1, 1)).multiplyScalar(len * 0.2));
      pts.push(Arcs.path(s, e, jag * 1.3, 4));
    }
    this.list.push({ a: a.clone(), b: b.clone(), age: 0, life, w, col: col.clone(), jag, pts, seed: rand(0, 10) });
  }
  update(dt: number, cam: Vec3) {
    this.list = this.list.filter((a) => (a.age += dt) < a.life);
    let n = 0;
    const side = V(), dir = V(), toC = V();
    for (const arc of this.list) {
      const k = (1 - arc.age / arc.life) * (0.6 + 0.4 * Math.sin(arc.age * 90 + arc.seed));
      arc.pts.forEach((pts, bi) => {
        for (let i = 0; i < pts.length - 1 && n < this.max; i++) {
          const p = pts[i], q = pts[i + 1];
          dir.subVectors(q, p); toC.subVectors(cam, p);
          const taper = bi ? 0.5 * (1 - i / pts.length) : 1;
          const w = Math.max(arc.w * taper, toC.length() * 0.006 * taper + 0.01);
          side.crossVectors(dir, toC).normalize().multiplyScalar(w);
          const o = n * 18, u = n * 12;
          const quad = [[p, -1], [p, 1], [q, 1], [p, -1], [q, 1], [q, -1]] as const;
          for (let j = 0; j < 6; j++) {
            const [v, s] = quad[j];
            this.pos[o + j * 3] = v.x + side.x * s; this.pos[o + j * 3 + 1] = v.y + side.y * s; this.pos[o + j * 3 + 2] = v.z + side.z * s;
            const f = k * (bi ? 0.6 : 1);
            this.col[o + j * 3] = arc.col.r * f; this.col[o + j * 3 + 1] = arc.col.g * f; this.col[o + j * 3 + 2] = arc.col.b * f;
            this.uv[u + j * 2] = s; this.uv[u + j * 2 + 1] = 0;
          }
          n++;
        }
      });
    }
    for (const k of ['position', 'color', 'uv']) { const a = this.geo.getAttribute(k) as THREE.BufferAttribute; a.clearUpdateRanges(); a.addUpdateRange(0, n * 6 * a.itemSize); a.needsUpdate = true; }
    this.geo.setDrawRange(0, n * 6); this.mesh.visible = n > 0;
  }
}

// ------------------------------------------------------------------ volumetric raymarched plasma / column
/** Raymarched emissive volume inside a box. shape 0 = sphere (core / fireball), 1 = vertical column. */
export class Volume {
  mesh: THREE.Mesh;
  u: Record<string, THREE.IUniform>;
  constructor(shape: 0 | 1, color: THREE.Color, steps = 28) {
    this.u = {
      ...shared, uCol: { value: color.clone() }, uI: { value: 1 }, uFill: { value: 0.6 }, uInv: { value: new THREE.Matrix4() },
      uSpeed: { value: 1 }, uSmokeAmt: { value: 0 }, uSeed: { value: rand(0, 10) },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, side: THREE.BackSide, premultipliedAlpha: true,
      defines: { SHAPE: shape, STEPS: steps },
      vertexShader: `varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
      fragmentShader: /* glsl */ `
      uniform sampler2D uNoise; uniform float uTime,uI,uFill,uSpeed,uSmokeAmt,uSeed; uniform vec3 uCol; uniform mat4 uInv; varying vec3 vP;
      float N(vec3 p){ // 3D value-ish noise using offset slices
        float z=floor(p.z), f=fract(p.z); f=f*f*(3.0-2.0*f);
        vec2 o1=vec2(z*0.137,z*0.291), o2=vec2((z+1.0)*0.137,(z+1.0)*0.291);
        return mix(textureLod(uNoise,p.xy*0.11+o1,0.0).r, textureLod(uNoise,p.xy*0.11+o2,0.0).r, f);
      }
      float F(vec3 p){ return N(p)*0.55+N(p*2.1+3.1)*0.3+N(p*4.3+7.7)*0.15; }
      void main(){
        vec3 ro=(uInv*vec4(cameraPosition,1.0)).xyz; vec3 rd=normalize(vP-ro);
        vec3 inv=1.0/rd; vec3 t0=(-1.0-ro)*inv, t1=(1.0-ro)*inv; vec3 tn=min(t0,t1), tf=max(t0,t1);
        float a=max(max(max(tn.x,tn.y),tn.z),0.0), b=min(min(tf.x,tf.y),tf.z);
        if(b<=a) discard;
        float dt=(b-a)/float(STEPS); float t=a+dt*(0.5+(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))))-0.5)*0.6);
        vec3 acc=vec3(0.0); float T=1.0; float tm=uTime*uSpeed;
        for(int i=0;i<STEPS;i++){
          vec3 p=ro+rd*t; t+=dt;
          float d, heat;
          #if SHAPE==0
            float r=length(p);
            if(r>1.0) continue;
            vec3 q=p*2.2+uSeed; q.y-=tm*0.8;
            float ang=tm*0.6+r*2.0; q.xz=mat2(cos(ang),sin(ang),-sin(ang),cos(ang))*q.xz;
            float n=F(q);
            float fil=1.0-abs(N(q*1.6+tm*0.3)*2.0-1.0);
            d=clamp((uFill-r)*3.0+(n-0.5)*3.2,0.0,1.0)*smoothstep(1.0,0.75,r);
            heat=clamp((1.0-r/max(uFill,0.05))*0.9+pow(fil,8.0)*0.9+(n-0.5)*1.6,0.0,1.3);
          #else
            float y=p.y*0.5+0.5; float r=length(p.xz);
            if(r>1.0) continue;
            float sw=y*14.0-tm*1.5; vec2 cs=vec2(cos(sw),sin(sw));
            vec3 q=vec3(p.x*3.0,y*16.0-tm*4.0,p.z*3.0)+uSeed;
            float n=F(q);
            float fil=pow(1.0-abs(N(vec3(p.x*5.0+cs.x,y*6.0-tm*3.0,p.z*5.0+cs.y))*2.0-1.0),6.0);
            float w=uFill*(0.28+0.45*exp(-y*30.0)+0.25*y);
            d=clamp((w-r)*5.0+(n-0.5)*3.0,0.0,1.0)*smoothstep(1.0,0.5,y)*smoothstep(1.0,0.8,r);
            heat=clamp((1.0-r/max(w,0.02))*0.8+fil*0.9+(n-0.5)*1.5,0.0,1.3);
          #endif
          if(d<=0.0) continue;
          vec3 c=mix(uCol*0.5,mix(uCol,vec3(1.0),0.6),smoothstep(0.7,1.3,heat));
          float al=1.0-exp(-d*dt*4.0);
          acc+=T*c*heat*heat*al*uI*1.6;
          T*=1.0-al*mix(0.35,0.9,uSmokeAmt);
          if(T<0.03) break;
        }
        gl_FragColor=vec4(acc,(1.0-T)*uSmokeAmt);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    });
    this.mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 11;
    this.mesh.onBeforeRender = () => { this.u.uInv.value.copy(this.mesh.matrixWorld).invert(); };
  }
  set intensity(v: number) { this.u.uI.value = v; this.mesh.visible = v > 0.002; }
  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

/** Soft camera-facing glow with anamorphic streak; used sparingly for hot sources. */
export function glowSprite(color: THREE.Color, streak = 0.3): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { uCol: { value: color.clone() }, uI: { value: 1 }, uStreak: { value: streak }, uSize: { value: 1 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `uniform float uSize; varying vec2 vQ; void main(){ vQ=position.xy; vec4 mv=modelViewMatrix*vec4(0,0,0,1); mv.xy+=position.xy*uSize; mv.z+=uSize*0.3; gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `uniform vec3 uCol; uniform float uI,uStreak; varying vec2 vQ;
    void main(){ float r=length(vQ); float g=exp(-r*6.0)*0.5+exp(-r*22.0)*1.5; g*=smoothstep(1.0,0.6,r);
      float s=exp(-abs(vQ.y)*60.0)*exp(-abs(vQ.x)*3.5)*uStreak*smoothstep(1.0,0.7,abs(vQ.x));
      gl_FragColor=vec4((mix(uCol,vec3(1.0),exp(-r*14.0)*0.7)*g+uCol*s)*uI,1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  }));
  m.frustumCulled = false; m.renderOrder = 14;
  return m;
}

/** Ground scorch decal with optional residual embers. */
export function scorchDecal(radius: number, ember = new THREE.Color(1, 0.35, 0.08)): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const g = new THREE.PlaneGeometry(radius * 2, radius * 2, 8, 8).rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: { ...shared, uMap: { value: tex('tex/burnt_c.jpg', true) }, uA: { value: 1 }, uHeat: { value: 0 }, uEmber: { value: ember }, uSeed: { value: rand() }, uR: { value: radius } },
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    vertexShader: `varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader: `uniform sampler2D uNoise,uMap; uniform float uA,uHeat,uSeed,uR,uTime; uniform vec3 uEmber,uAmb,uSunCol; varying vec2 vUv;
    void main(){ vec2 q=vUv*2.0-1.0; float r=length(q); float ang=atan(q.y,q.x);
      float n=texture2D(uNoise,vUv*0.8+uSeed).r; float rays=texture2D(uNoise,vec2(ang*0.6+uSeed,r*0.15)).a;
      float a=smoothstep(1.0,0.35,r+(n-0.5)*0.7+(rays-0.5)*0.5)*uA;
      vec3 c=texture2D(uMap,vUv*uR*0.35).rgb*0.35*(uAmb+uSunCol*0.5);
      float cr=texture2D(uNoise,vUv*1.3+uSeed).b;
      float e=smoothstep(0.8,1.0,cr+texture2D(uNoise,vUv*5.0).g*0.25)*smoothstep(0.7,0.1,r)*uHeat*(0.7+0.3*sin(uTime*3.0+n*20.0));
      gl_FragColor=vec4(c+uEmber*e*2.0,a*0.92);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  }));
  m.renderOrder = 2;
  return m;
}

// ------------------------------------------------------------------ facade
export const randDir = (out = V()) => {
  const u = rand(-1, 1), a = rand(0, Math.PI * 2), s = Math.sqrt(1 - u * u);
  return out.set(s * Math.cos(a), u, s * Math.sin(a));
};
/** Converts a relative strength (1 = clearly lights surfaces at ~range/3) to candela for ctx.render.light. */
export const lightScale = (range: number) => Math.max(1, range * range * 0.04);
export const FIRE_SPARK = new THREE.Color(6, 2.6, 0.8);

export class Fx {
  root = new THREE.Group();
  q: number;
  puffs: Puffs; sparks: Sparks; arcs = new Arcs(); debris: Debris[] = [];
  tasks: ((dt: number) => boolean)[] = [];

  constructor(public ctx: GameContext) {
    initFx();
    this.q = qualityScale(ctx.quality);
    this.puffs = new Puffs(Math.round(1400 * this.q));
    this.sparks = new Sparks(Math.round(2500 * this.q));
    this.root.add(this.puffs.mesh, this.sparks.mesh, this.arcs.mesh);
    ctx.scene.add(this.root);
  }
  n(count: number) { return Math.max(1, Math.round(count * this.q)); }
  /** Emit `rate` per second, framerate independent. */
  emit(rate: number, dt: number, fn: () => void) {
    let k = rate * dt * this.q;
    while (k > 0) { if (k >= 1 || Math.random() < k) fn(); k -= 1; }
  }
  get steps() { return this.q < 0.5 ? 14 : this.q < 1 ? 20 : 28; }

  run(dur: number, fn: (t: number, dt: number) => void, done?: () => void) {
    let t = 0;
    this.tasks.push((dt) => { t += dt; fn(Math.min(1, t / dur), dt); if (t >= dur) { done?.(); return false; } return true; });
  }

  sparkBurst(p: Vec3, count: number, speed: number, col = FIRE_SPARK, o: { life?: number; w?: number; up?: number; floor?: number; g?: number; dir?: Vec3 } = {}) {
    const v = V();
    for (let i = 0, n = this.n(count); i < n; i++) {
      randDir(v).multiplyScalar(speed * rand(0.3, 1.2));
      v.y += (o.up ?? 0.3) * speed;
      if (o.dir) v.addScaledVector(o.dir, speed);
      this.sparks.add(p, v, col, (o.life ?? 1.2) * rand(0.4, 1.3), (o.w ?? 0.04) * rand(0.6, 1.4), o.g ?? 9.8, 0.8, 0.045, o.floor);
    }
  }

  chunk(p: Vec3, v: Vec3, s: number, floor: number, life = 6, trail = 0) {
    if (!this.debris.length) {
      for (const [nm, t] of [['rock1', 0x8a8580], ['rock3', 0x9a948c]] as const) {
        const d = new Debris(nm, this.n(160), t); this.debris.push(d); this.root.add(d.mesh);
      }
    }
    this.debris[Math.random() < 0.5 ? 0 : 1].add(p, v, s, floor, life, trail);
  }

  dust(p: Vec3, radius: number, count = 12, color = 0x8a8074, speed = 6) {
    for (let i = 0, n = this.n(count); i < n; i++) {
      const a = rand(0, 6.28), c = Math.cos(a), s = Math.sin(a), r = radius * rand(0.2, 0.8);
      this.puffs.add({ pos: V(p.x + c * r, p.y + radius * 0.15 + 0.3, p.z + s * r), vel: V(c * speed * rand(0.5, 1.3), rand(0.3, 1.5), s * speed * rand(0.5, 1.3)),
        size: radius * rand(0.25, 0.45) + 0.5, grow: 2.4, life: rand(2, 4), color, alpha: 0.45, drag: 1.6, rise: 0.3 });
    }
  }

  explosion(p: Vec3, size: number, o: { tint?: THREE.Color; floor?: number; debris?: number; light?: boolean; smoke?: number } = {}) {
    const floor = o.floor ?? p.y - 1;
    for (let i = 0, n = this.n(26); i < n; i++) {
      const d = randDir(); d.y = Math.abs(d.y) * 0.9 + 0.1;
      this.puffs.add({ pos: p.clone().addScaledVector(d, size * 0.25), vel: d.clone().multiplyScalar(size * rand(1.2, 3.2)), size: size * rand(0.35, 0.6), grow: 2.3,
        life: rand(2.5, 5), color: o.smoke ?? 0x24211f, alpha: 0.85, drag: 2.6, rise: size * 0.5, heat: rand(1.0, 1.5), cool: rand(0.7, 1.4), tint: o.tint });
    }
    for (let i = 0, n = this.n(10); i < n; i++) {
      const d = randDir(); d.y = Math.abs(d.y);
      this.puffs.add({ pos: p, vel: d.multiplyScalar(size * 5), size: size * 0.25, grow: 2, life: rand(0.5, 0.9), color: 0x201c1a, alpha: 0.7, drag: 4, heat: 1.6, cool: 2.2, tint: o.tint });
    }
    this.sparkBurst(p, 90, size * 5, FIRE_SPARK, { life: 2, w: 0.03 + size * 0.012, floor, up: 0.5 });
    for (let i = 0, n = this.n(o.debris ?? 14); i < n; i++) {
      const d = randDir(); d.y = Math.abs(d.y) + 0.5;
      this.chunk(p, d.multiplyScalar(Math.min(size, 6) * rand(1.5, 4)), Math.min(0.7, size * rand(0.04, 0.12)), floor, rand(3, 5), Math.random() < 0.4 ? 1.2 : 0);
    }
    if (o.light !== false) this.light(p.clone().setY(p.y + size * 0.5), o.tint ? o.tint : 0xff8a40, 1.5, size * 6, 1.0);
  }

  /** Rising, rolling fireball that cools to a smoke cap. */
  fireball(p: Vec3, size: number, tint?: THREE.Color) {
    for (let i = 0, n = this.n(60); i < n; i++) {
      const d = randDir(); d.y = d.y * 0.7 + 0.35;
      const r = rand(0.2, 1);
      this.puffs.add({ pos: p.clone().addScaledVector(d, size * 0.3 * r), vel: d.clone().multiplyScalar(size * 2.2 * r).add(V(0, size * 0.8, 0)),
        size: size * rand(0.35, 0.6), grow: 2.2, life: rand(4, 7), color: 0x2a2624, alpha: 0.9, drag: 1.8, rise: size * 0.35,
        heat: rand(1.0, 1.5) * (1.25 - r * 0.6), cool: rand(0.5, 0.9), tint: Math.random() < 0.15 ? tint : undefined, floor: -1e4 });
    }
  }

  /** Light wrapper. `strength` ~ 1 is a street lamp, 5 an explosion. */
  light(p: Vec3, color: THREE.ColorRepresentation, strength: number, range: number, dur: number) {
    try { return this.ctx.render.light(p, color, strength * lightScale(range), range, dur); } catch { return null; }
  }

  update(dt: number) {
    shared.uTime.value += dt;
    const r = this.ctx.render;
    if (r?.sunDirection) shared.uSun.value.copy(r.sunDirection).normalize();
    const night = r?.uniforms?.night?.value ?? 0;
    const sc = r?.uniforms?.sunColor?.value;
    if (sc) shared.uSunCol.value.copy(sc).multiplyScalar(1.5 * (1 - night * 0.85));
    shared.uAmb.value.setRGB(0.36, 0.4, 0.47).multiplyScalar(1 - night * 0.8);
    const fog = this.ctx.scene.fog as THREE.FogExp2 | null;
    if (fog) { shared.uFog.value.copy(fog.color); shared.uFogD.value = fog.isFogExp2 ? fog.density : 0.0004; }
    if (this.tasks.length) this.tasks = this.tasks.filter((t) => t(dt));
    const cam = this.ctx.camera.position;
    const w = this.ctx.world;
    shared.uFloor.value = w.isWater(cam.x, cam.z) ? w.seaLevel : w.groundHeight(cam.x, cam.z);
    this.puffs.update(dt, cam); this.sparks.update(dt); this.arcs.update(dt, cam);
    for (const d of this.debris) d.update(dt, this);
  }
  clear() { this.puffs.clear(); this.sparks.clear(); this.arcs.list = []; for (const d of this.debris) d.list = []; shared.uGlowCol.value.setRGB(0, 0, 0); }
  dispose() { this.clear(); this.root.removeFromParent(); }
}
/** Candela-ish scale for ctx.render.light. */
