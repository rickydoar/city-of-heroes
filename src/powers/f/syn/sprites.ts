import * as THREE from 'three';
import { COMMON, blend } from './glsl';

export const SPR = {
  puff: 0, plume: 1, skirt: 2, column: 3, blast: 4, gblast: 5, boom: 6, burst: 7,
  blaze: 8, fireball: 9, core: 10, flame: 11, sparks: 12, wisp: 13,
  glow: 14, streak: 15, mote: 16, flare: 17, flake: 18,
} as const;
export type SprKind = keyof typeof SPR;
// How far above the anchor the sprite centre sits, in half-heights.
const PIVOT = [0, 0.66, 0.7, 0.9, 0, 0.74, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0];
const ASPECT = [1, 1, 1, 1, 1, 1, 1, 1, 0.85, 1, 1, 0.5, 1, 1, 1, 1, 1, 1, 1];
const LOOP = new Set([3, 8, 9, 10, 11, 13]);
const UPRIGHT = new Set([1, 2, 3, 5, 8, 11, 12, 17]);

export interface SprOpts {
  v?: THREE.Vector3; life?: number; s0?: number; s1?: number; a?: number; drag?: number; grav?: number;
  /** albedo of smoke */ col?: THREE.ColorRepresentation;
  /** emission hue */ em?: THREE.ColorRepresentation;
  /** emission strength */ heat?: number;
  /** seconds for heat to decay (0 = steady) */ cool?: number;
  /** 1 keeps natural fire colours */ nat?: number;
  delay?: number; rot?: number; spin?: number; aspect?: number;
  /** flipbook range 0..1 */ f0?: number; f1?: number;
  fadeIn?: number; fadeOut?: number; fps?: number;
  /** darkness behind emissive sprites, for contrast in daylight */ occ?: number;
  /** driven by hand; ignores physics */ hold?: boolean;
  floor?: number; turb?: number; soft?: number;
}

export class Spr {
  p = new THREE.Vector3(); v = new THREE.Vector3();
  col = new THREE.Color(); em = new THREE.Color();
  k = 0; t = 0; life = 1; s0 = 1; s1 = 1; size = 1; a = 1; alpha = 0; drag = 0; grav = 0; heat = 0; heat0 = 0; cool = 0; nat = 0;
  rot = 0; spin = 0; aspect = 1; f0 = 0; f1 = 1; frame = 0; fadeIn = 0.1; fadeOut = 0.4; fps = 0; occ = 0; hold = false; dead = false;
  floor = -1e5; turb = 0; seed = 0; soft = 1; d = 0;
  kill() { this.dead = true; }
}

const vert = /* glsl */`
attribute vec4 iP, iC, iE, iM, iX, iV;
uniform vec3 uSunDir;
varying vec2 vUv; varying vec4 vC; varying vec4 vE; varying vec4 vM; varying vec4 vX; varying vec3 vL; varying float vZ; varying float vR; varying float vUp;
void main(){
  float k = iM.x; float size = iP.w;
  vec4 mv = viewMatrix*vec4(iP.xyz,1.0);
  vec2 c = position.xy; vUv = c; vC = iC; vE = iE; vM = iM; vX = iX;
  vec3 L = mat3(viewMatrix)*uSunDir;
  vR = clamp(size*0.45, 0.25, 5.0)*iV.w;
  if (k > 14.5 && k < 15.5) {
    vec3 vv = mat3(viewMatrix)*iV.xyz; float sp = length(vv.xy);
    vec2 d = sp > 1e-3 ? vv.xy/sp : vec2(0.0,1.0);
    float minS = -mv.z*0.0014; if (size < minS) { vC.a *= max(0.35, size/minS); size = minS; }
    float len = size + min(sp*iX.z, 30.0);
    mv.xy += d*(c.y-0.7)*len + vec2(-d.y,d.x)*c.x*size;
    vL = L; vUp = 0.0;
  } else {
    if (k > 15.5 && k < 16.5 || k > 17.5) { float minS = -mv.z*0.0016; if (size < minS) { vC.a *= max(0.3,(size*size)/(minS*minS)); size = minS; } }
    float ca = cos(iM.w), sa = sin(iM.w);
    vec2 o = vec2(c.x*iX.y*iX.w, c.y + iX.z);
    o = mat2(ca,sa,-sa,ca)*o;
    mv.xy += o*size;
    vL = vec3(mat2(ca,-sa,sa,ca)*L.xy, L.z); vL.x *= iX.w;
    vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vUp = dot(up.xy, o);
    // pull upright sprites toward the camera so the ground doesn't slice them
    if (iX.z > 0.1) mv.xyz += normalize(-mv.xyz)*min(size*0.5, max(0.0,-mv.z-1.0)*0.5);
  }
  vZ = -mv.z;
  float near = (k > 14.5 && k < 16.5) || k > 17.5 ? smoothstep(0.6, 2.5, vZ) : k > 7.5 ? smoothstep(size*0.8+1.5, size*2.5+5.0, vZ) : smoothstep(size*0.4+0.8, size*1.4+3.0, vZ);
  vC.a *= near;
  gl_Position = projectionMatrix*mv;
}`;

const frag = /* glsl */`${COMMON}
uniform sampler2D tVolA, tVolB, tFire;
varying vec2 vUv; varying vec4 vC; varying vec4 vE; varying vec4 vM; varying vec4 vX; varying vec3 vL; varying float vZ; varying float vR; varying float vUp;
vec2 cellV(float s, float f, vec2 uv){
  vec2 o = vec2(mod(s,2.0)*8.0 + mod(f,8.0), floor(s/2.0)*4.0 + floor(f/8.0));
  vec2 q = (o + vec2(uv.x, 1.0-uv.y))/16.0; return vec2(q.x, 1.0-q.y);
}
vec3 volB(vec2 uv){ return texture2D(tVolB, vec2(uv.x, uv.y*2.0-1.0)).rgb; }
float six(vec3 A, vec3 B, vec3 L){
  vec3 w = L*L;
  return (L.x>0.0?A.r:B.r)*w.x + (L.y>0.0?A.g:B.g)*w.y + (L.z>0.0?B.b:(1.0-A.b)*0.9+0.08)*w.z;
}
vec3 fireAt(float ch, float f, vec2 uv){
  vec2 o = vec2(mod(f,8.0) + (ch>2.5?8.0:0.0), floor(f/8.0));
  return texture2D(tFire, vec2((o.x+uv.x)/16.0, 1.0-(o.y+1.0-uv.y)/8.0)).rgb;
}
float pickc(vec3 c, float ch){ ch = mod(ch,3.0); return ch<0.5?c.r:ch<1.5?c.g:c.b; }
vec3 emit(float t){ return mix(ramp(vE.rgb,t), fireRamp(t), vX.x); }

void main(){
  float k = vM.x; vec2 uv = clamp(vUv*0.5+0.5, 0.012, 0.988);
  if (k < 7.5) {
    float f0 = floor(vM.y), f1 = k>2.5&&k<3.5 ? mod(f0+1.0,32.0) : min(f0+1.0,31.0), fr = vM.y-f0;
    vec2 c0 = cellV(k,f0,uv), c1 = cellV(k,f1,uv);
    vec3 A = mix(texture2D(tVolA,c0).rgb, texture2D(tVolA,c1).rgb, fr);
    float env = vC.a;
    float ero = (1.0-clamp(env,0.0,1.0))*0.3;
    float a = clamp((A.b-ero)/(1.0-ero),0.0,1.0)*env;
    float sz = softZ(vZ, vR);
    a *= sz;
    if (a < 0.004) discard;
    vec3 L = normalize(vL); vec3 col; vec3 em = vec3(0.0);
    if (k < 3.5) {
      vec3 B = mix(volB(c0), volB(c1), fr);
      float lo = k > 2.5 ? 0.15 : k > 1.5 ? 0.5 : 0.35;
      float sun = clamp((six(A,B,L)-lo)*2.4, 0.0, 1.2);
      float top = clamp((A.g-lo)*2.2, 0.0, 1.2);
      float macro = clamp(0.75 + dot(vUv, L.xy)*0.4, 0.35, 1.2);
      col = vC.rgb*(uAmb*(0.45+0.6*top)*(0.8+0.3*vUp) + uSunCol*sun*macro*0.75);
      if (vE.a > 0.001) {
        // light from inside and below, caught in the folds
        float leak = clamp((B.g-lo)*2.5,0.0,1.0)*0.8 + (1.0-A.b)*0.4;
        float t = min(vE.a,1.5)*leak*clamp(0.8-vUp*0.8,0.0,1.4);
        em = emit(t*0.6)*t*0.7;
      }
    } else {
      float side = clamp(0.75 + dot(vUv, L.xy)*0.45, 0.3, 1.3);
      float sh = A.r;
      col = vC.rgb*(uAmb*(0.4+sh*0.9) + uSunCol*sh*side*0.9);
      float t = A.g*min(vE.a,1.6)*0.85;
      em = emit(t)*smoothstep(0.03,0.4,t)*mix(0.8,1.3,vX.x);
      col *= 1.0-clamp(t*1.5,0.0,1.0);
    }
    gl_FragColor = outc((col + em*uGain)*a, a);
    return;
  }
  if (k < 13.5) {
    float ch = k-8.0; float f0 = floor(vM.y), f1 = ch==4.0 ? min(f0+1.0,63.0) : mod(f0+1.0,64.0);
    float h = mix(pickc(fireAt(ch,f0,uv),ch), pickc(fireAt(ch,f1,uv),ch), vM.y-f0);
    float env = vC.a*softZ(vZ, vR);
    if (ch > 4.5) { // wisp: lit vapour or glowing haze
      float a = smoothstep((1.0-env)*0.6, 1.0, h)*min(1.0,env*1.3);
      vec3 col = vC.rgb*(uAmb*1.1 + uSunCol*0.5);
      gl_FragColor = outc(col*a*vM.z + emit(h*0.6)*vE.a*h*env*0.6*uGain, a*vM.z);
      return;
    }
    float e = clamp((h-(1.0-min(env,1.0))*0.5)/max(0.3,0.5+0.5*env),0.0,1.0)*min(1.0,env*2.0);
    if (e < 0.004) discard;
    float t = e*e*(0.7+0.3*min(vE.a,2.0))*1.15;
    vec3 c = emit(t)*e*min(vE.a,2.5)*0.9;
    float occ = clamp(e*1.2,0.0,1.0)*vM.z*0.6;
    gl_FragColor = outc(c*uGain, occ);
    return;
  }
  float r2 = dot(vUv,vUv); if (r2 > 1.0) discard;
  float edge = 1.0-r2;
  if (k < 14.5) {
    float g = (0.01/(r2+0.01)-0.0099)*edge*0.5 + exp(-r2*8.0)*0.05*edge;
    gl_FragColor = outc(vE.rgb*g*vE.a*vC.a*uGain, 0.0);
  } else if (k < 15.5) {
    float head = smoothstep(-1.0,0.8,vUv.y);
    float g = exp(-r2*4.0)*edge*(0.2+head)*vC.a;
    vec3 c = emit(0.4+0.6*head*vC.a)*g*vE.a*1.4;
    gl_FragColor = outc(c*uGain + vC.rgb*(uAmb+uSunCol*0.4)*g*vM.z, g*vM.z);
  } else if (k < 16.5) {
    float g = exp(-r2*5.0)*edge*vC.a*(0.7+0.3*sin(uTime*19.0+vM.y*90.0));
    gl_FragColor = outc(emit(0.55+0.4*g)*g*vE.a*1.4*uGain, g*vM.z);
  } else if (k < 17.5) {
    vec2 q = abs(vUv);
    float g = exp(-r2*40.0)*1.5 + exp(-q.y*60.0)*pow(1.0-q.x,2.5)*0.5 + exp(-r2*6.0)*0.1;
    gl_FragColor = outc(mix(vE.rgb,vec3(1.0),exp(-r2*60.0))*g*edge*vE.a*vC.a*uGain, 0.0);
  } else {
    float g = edge*edge*vC.a;
    float tw = pow(0.5+0.5*sin(uTime*13.0+vM.y*200.0), 6.0);
    gl_FragColor = outc((vC.rgb*(uAmb*1.2+uSunCol*0.6) + uSunCol*tw*vE.a)*g, g*0.8);
  }
}`;

export class Sprites {
  mesh: THREE.Mesh;
  list: Spr[] = [];
  private free: Spr[] = [];
  private geo = new THREE.InstancedBufferGeometry();
  private bufs: THREE.InstancedBufferAttribute[];
  /** Per-frame forces on simulated sprites. */
  fields: ((s: Spr, dt: number) => void)[] = [];

  constructor(u: Record<string, THREE.IUniform>, public cap: number) {
    const g = this.geo;
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]); g.instanceCount = 0;
    this.bufs = ['iP', 'iC', 'iE', 'iM', 'iX', 'iV'].map((n) => { const b = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, b); return b; });
    this.mesh = new THREE.Mesh(g, blend(new THREE.ShaderMaterial({ uniforms: u, vertexShader: vert, fragmentShader: frag })));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 12; this.mesh.visible = false;
  }

  add(kind: SprKind, p: THREE.Vector3, o: SprOpts = {}): Spr {
    const s = this.free.pop() ?? new Spr();
    const k = (s.k = SPR[kind]);
    s.p.copy(p); if (o.v) s.v.copy(o.v); else s.v.set(0, 0, 0);
    s.col.set(o.col ?? (k < 8 || k === 18 ? 0x808080 : 0x000000)); s.em.set(o.em ?? 0xff8030);
    s.t = -(o.delay ?? 0); s.hold = !!o.hold; s.life = o.life ?? (s.hold ? Infinity : 1.5);
    s.s0 = o.s0 ?? 1; s.s1 = o.s1 ?? s.s0; s.size = s.s0; s.a = o.a ?? 1; s.alpha = s.hold ? s.a : 0;
    s.drag = o.drag ?? 0; s.grav = o.grav ?? 0;
    s.heat = s.heat0 = o.heat ?? (k >= 4 && k !== 7 && k !== 13 && k !== 18 ? 1 : 0); s.cool = o.cool ?? 0; s.nat = o.nat ?? 0;
    s.seed = Math.random();
    const up = UPRIGHT.has(k);
    s.rot = o.rot ?? (up ? 0 : s.seed * 6.283); s.spin = o.spin ?? (up || k > 13 ? 0 : (Math.random() - 0.5) * 0.6);
    s.aspect = (o.aspect ?? 1) * ASPECT[k] * (up && k !== 12 && k !== 17 && Math.random() < 0.5 ? -1 : 1);
    s.f0 = o.f0 ?? 0; s.f1 = o.f1 ?? 1; s.fps = o.fps ?? (LOOP.has(k) ? 22 : 0); s.frame = LOOP.has(k) ? s.seed * 60 : 0;
    s.fadeIn = o.fadeIn ?? (k === 0 || k === 3 || k === 13 ? 0.15 : k === 14 || k === 15 || k === 17 || k === 12 || (k >= 4 && k <= 7) || k === 1 || k === 2 ? 0.02 : 0.12);
    s.fadeOut = o.fadeOut ?? (k === 14 || k === 15 || k === 17 ? 0.95 : 0.4);
    s.occ = o.occ ?? (k === 13 ? 0.6 : k >= 8 && k <= 11 ? 0.35 : k === 18 ? 0.8 : 0);
    s.floor = o.floor ?? -1e5; s.turb = o.turb ?? 0; s.soft = o.soft ?? (k === 1 || k === 2 || k === 5 ? 0.5 : 1); s.dead = false;
    if (this.list.length >= this.cap) { const i = this.list.findIndex((q) => !q.hold); if (i >= 0) this.free.push(this.list.splice(i, 1)[0]); else { s.dead = true; return s; } }
    this.list.push(s);
    return s;
  }

  update(dt: number, cam: THREE.Camera, time: number) {
    const L = this.list, cp = cam.position; let n = 0;
    for (let i = 0; i < L.length; i++) {
      const s = L[i];
      if (!s.dead) s.t += dt;
      if (s.dead || s.t >= s.life) { s.dead = true; if (!s.hold) this.free.push(s); continue; }
      L[n++] = s;
      if (s.t < 0) continue;
      const u = s.life === Infinity ? 0 : s.t / s.life;
      if (!s.hold) {
        if (s.drag) s.v.multiplyScalar(Math.exp(-s.drag * dt));
        s.v.y -= s.grav * dt;
        if (s.turb) { const q = s.seed * 50 + time * 1.5; s.v.x += Math.sin(q * 1.7 + s.p.y) * s.turb * dt; s.v.z += Math.cos(q * 1.3 + s.p.x) * s.turb * dt; s.v.y += Math.sin(q * 2.1 + s.p.z) * s.turb * 0.5 * dt; }
        for (const f of this.fields) f(s, dt);
        s.p.addScaledVector(s.v, dt);
        if (s.p.y < s.floor) { s.p.y = s.floor; if (s.k === 15) { s.v.y *= -0.3; s.v.x *= 0.6; s.v.z *= 0.6; } else if (s.v.y < 0) s.v.y = 0; }
        s.size = s.s0 + (s.s1 - s.s0) * (1 - (1 - u) * (1 - u));
        s.alpha = s.a * Math.min(1, u / Math.max(1e-3, s.fadeIn), (1 - u) / Math.max(1e-3, s.fadeOut));
        if (s.cool > 0) s.heat = s.heat0 * Math.exp(-s.t / s.cool);
        s.rot += s.spin * dt;
      }
      const N = s.k < 8 ? 32 : 64;
      if (s.fps > 0) s.frame = (s.frame + dt * s.fps * (s.k < 8 ? 0.5 : 1)) % N;
      else if (!s.hold || s.life !== Infinity) s.frame = s.k < 14 ? (s.f0 + (s.f1 - s.f0) * u) * (N - 1.01) : s.seed;
      s.d = s.p.distanceToSquared(cp) - (s.k >= 14 && s.k <= 17 ? 1e7 : 0);
    }
    L.length = n;
    if (n > 1) L.sort((a, b) => b.d - a.d);
    const [P, C, E, M, X, Vv] = this.bufs.map((b) => b.array as Float32Array);
    let m = 0;
    for (let i = 0; i < n; i++) {
      const s = L[i]; if (s.t < 0 || s.alpha <= 0.002) continue;
      const o = m++ * 4;
      P[o] = s.p.x; P[o + 1] = s.p.y; P[o + 2] = s.p.z; P[o + 3] = s.size;
      C[o] = s.col.r; C[o + 1] = s.col.g; C[o + 2] = s.col.b; C[o + 3] = s.alpha;
      E[o] = s.em.r; E[o + 1] = s.em.g; E[o + 2] = s.em.b; E[o + 3] = s.heat;
      M[o] = s.k; M[o + 1] = s.frame; M[o + 2] = s.occ; M[o + 3] = s.rot;
      X[o] = s.nat; X[o + 1] = Math.abs(s.aspect); X[o + 2] = s.k === 15 ? s.f1 * 0.035 : PIVOT[s.k]; X[o + 3] = s.aspect < 0 ? -1 : 1;
      Vv[o] = s.v.x; Vv[o + 1] = s.v.y; Vv[o + 2] = s.v.z; Vv[o + 3] = s.soft;
    }
    this.geo.instanceCount = m; this.mesh.visible = m > 0;
    if (m) for (const b of this.bufs) { b.clearUpdateRanges(); b.addUpdateRange(0, m * 4); b.needsUpdate = true; }
  }
  clear() { for (const s of this.list) { s.dead = true; if (!s.hold) this.free.push(s); } this.list = []; this.fields = []; this.geo.instanceCount = 0; this.mesh.visible = false; }
}
