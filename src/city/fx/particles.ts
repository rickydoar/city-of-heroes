import * as THREE from 'three';
import { calmAlpha, calmKeep, calmLife, calmSize, type Calm } from '@/core/calm';
import { getNoise } from '../atlas';
import { U } from '../util';

/** Fire with negative heat is an upright flame; a floor >= 0 then names the anchor it rides on. Burst and Blast play one-shot simulations; a Burst with negative heat is dust. */
export const enum P { Smoke = 0, Fire = 1, Glow = 2, Spark = 3, Dust = 4, Water = 5, Flash = 6, Blast = 7, Mist = 8, Trail = 9, Burst = 10 }

export const ANCHORS = 64;

export interface Puff {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  life: number; s0: number; s1: number;
  r: number; g: number; b: number; a: number;
  drag: number; grav: number; type: P; delay: number; floor: number; heat: number;
}

const VERT = /* glsl */`
attribute vec4 a0; // pos, birth
attribute vec4 a1; // vel, life
attribute vec4 a2; // s0, s1, drag, grav
attribute vec4 a3; // rgba
attribute vec4 a4; // type, seed, floor, heat
uniform float uTime; uniform vec2 uWind; uniform vec4 uAnchor[${ANCHORS}]; uniform vec3 uSunDir;
varying vec2 vUv; varying vec4 vCol; varying vec4 vInfo; varying vec3 vSun; varying float vHeat; varying vec2 vH; varying vec2 vUp;
#include <fog_pars_vertex>
#include <common>
#include <logdepthbuf_pars_vertex>
void main(){
  float age = uTime - a0.w, t = age / a1.w;
  if (t < 0.0 || t >= 1.0) { gl_Position = vec4(2.,2.,2.,1.); return; }
  float type = floor(a4.x+0.5), seed = a4.y, k = max(a2.z, 0.001);
  float e = exp(-k*age);
  vec3 term = vec3(0.0, -a2.w/k, 0.0);
  vec3 p = a0.xyz + (a1.xyz - term) * (1.0-e)/k + term*age;
  vec3 vel = (a1.xyz - term)*e + term;
  bool smoky = type == 0.0 || type == 4.0 || type == 8.0 || type == 9.0;
  bool once = type == 7.0 || type == 10.0;
  bool flame = type == 1.0 && a4.w < 0.0;
  bool dusty = type == 4.0 || (type == 10.0 && a4.w < 0.0);
  if (smoky || type == 10.0) {
    p.xz += uWind * age * age / (age + 2.0) * 1.5;
    p += vec3(sin(age*0.9+seed*40.), cos(age*0.7+seed*17.)*0.5, cos(age*0.8+seed*29.)) * a2.y * 0.1 * t;
  }
  float grow = 1.0 - (1.0-t)*(1.0-t)*(1.0-t*0.5);
  float size = mix(a2.x, a2.y, type == 3.0 ? t : grow);
  float flr = a4.z, ride = 1.0;
  if (flame && flr >= 0.0) { vec4 an = uAnchor[int(flr+0.5)]; p += an.xyz; ride = an.w; flr = -1e5; }
  if (p.y < flr) { p.y = flr; vel.y = 0.0; }
  vec4 mvPosition = viewMatrix * vec4(p, 1.0);
  vec2 c = position.xy;
  vec3 sun = normalize(mat3(viewMatrix)*uSunDir);
  // simulations are lit from the upper left: mirror them toward the sun
  float flip = sun.x > 0.0 ? -1.0 : 1.0;
  float rot = (fract(seed*3.17)-0.5)*1.8 + age*(fract(seed*7.31)-0.5)*0.25;
  if (type == 1.0) rot = seed*6.283 + age*0.6;
  if (once) rot = type == 7.0 ? 0.0 : (fract(seed*3.17)-0.5)*0.8;
  if (dusty) { rot = (fract(seed*3.17)-0.5)*0.9 + age*(fract(seed*7.31)-0.5)*0.2; flip = fract(seed*13.1) > 0.5 ? -1.0 : 1.0; }
  vUv = c;
  float cs = cos(rot), sn = sin(rot);
  vec2 off;
  if (type == 3.0 || type == 5.0) {
    vec3 vv = mat3(viewMatrix)*vel;
    vec2 d = normalize(vv.xy + 1e-5);
    float len = size + length(vv)*0.03;
    off = d*c.y*len + vec2(-d.y,d.x)*c.x*size;
  } else if (flame) {
    cs = 1.0; sn = 0.0; flip = fract(seed*13.1) > 0.5 ? -1.0 : 1.0;
    off = vec2(c.x*size*0.8, (c.y+0.9)*size*1.5);
  } else {
    vec2 st = dusty ? vec2(1.15+0.5*fract(seed*5.3), 0.75+0.35*fract(seed*9.1)) : vec2(1.0);
    off = mat2(cs, sn, -sn, cs)*(c*st)*size;
    if (once) off.y += size*(type == 7.0 ? 0.62 : 0.35);
  }
  vUv.x *= flip;
  mvPosition.xy += off;
  // pull large sprites toward the camera so they don't slice through geometry
  if (smoky || once) { float pull = min(size*(type == 7.0 ? 0.35 : 0.5), max(0.0, -mvPosition.z-1.0)); mvPosition.xyz *= 1.0 - pull/max(-mvPosition.z, 0.01); }
  mat2 inv = mat2(cs, -sn, sn, cs);
  vSun = sun; vSun.xy = inv*sun.xy; vSun.x *= flip;
  vUp = inv*vec2(0.,1.); vUp.x *= flip;
  // height of this corner above the floor, for soft ground contact
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vH = vec2(p.y + camUp.y*off.y - flr, max(size*(type == 7.0 ? 0.08 : once ? 0.25 : 0.6), 0.3));
  float fadeIn = smoothstep(0.0, dusty ? 0.08 : smoky ? 0.12 : flame ? 0.2 : once ? 0.01 : 0.03, t);
  float fadeOut = dusty ? pow(1.0 - smoothstep(0.3, 1.0, t), 1.2) : 1.0 - smoothstep(smoky ? 0.5 : flame ? 0.5 : once ? 0.7 : 0.6, 1.0, t);
  float nearF = smoothstep(0.2, 0.5 + size*0.9 + 0.8, -mvPosition.z);
  vCol = vec4(a3.rgb, a3.a*fadeIn*fadeOut*nearF*ride);
  vInfo = vec4(type, seed, t, age);
  vHeat = a4.w;
  gl_Position = projectionMatrix * mvPosition;
  #include <logdepthbuf_vertex>
  #include <fog_vertex>
}`;

const FRAG = /* glsl */`
uniform sampler2D uNoise; uniform sampler2D uSmoke; uniform sampler2D uBurst; uniform sampler2D uBlast; uniform sampler2D uFire;
uniform vec3 uSunCol; uniform vec3 uAmb;
varying vec2 vUv; varying vec4 vCol; varying vec4 vInfo; varying vec3 vSun; varying float vHeat; varying vec2 vH; varying vec2 vUp;
#include <common>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
vec2 cellUv(float i, vec2 grid, vec2 uv){
  uv = clamp(uv, 0.015, 0.985);
  float x = mod(i, grid.x), y = floor(i/grid.x + 0.001);
  return vec2((x+uv.x)/grid.x, 1.0-(y+1.0-uv.y)/grid.y);
}
vec3 loopS(float base, float f, vec2 uv){
  float i = floor(f), w = f-i; vec2 g = vec2(16.,8.);
  return mix(texture2D(uSmoke, cellUv(base+mod(i,64.),g,uv)).rgb, texture2D(uSmoke, cellUv(base+mod(i+1.,64.),g,uv)).rgb, w);
}
vec3 onceS(float base, float f, vec2 uv){
  f = clamp(f,0.,22.999); float i = floor(f); vec2 g = vec2(8.,6.);
  float w = f-i; vec2 fl = (uv-vec2(0.5,0.2))*0.03;
  return mix(textureLod(uBurst, cellUv(base+i,g,uv-fl*w), 0.5).rgb, textureLod(uBurst, cellUv(base+i+1.,g,uv+fl*(1.0-w)), 0.5).rgb, w);
}
vec3 blackbody(float h){
  h = clamp(h,0.,1.5);
  return vec3(1.6*h, 1.1*h*h, 0.7*h*h*h*h);
}
void main(){
  #include <logdepthbuf_fragment>
  float type = floor(vInfo.x+0.5), seed = vInfo.y, t = vInfo.z, age = vInfo.w;
  float r = length(vUv);
  vec2 uv = vUv*0.5+0.5;
  float soft = clamp(vH.x / vH.y, 0.0, 1.0);
  vec3 col; float a;
  if (type == 4.0 || (type == 10.0 && vHeat < 0.0)) {
    // dust: thin, diffuse and irregular, thinning out from its edges as it ages
    vec2 drift = vec2(seed*7.3, seed*3.1 - age*0.04);
    vec4 nz = texture2D(uNoise, uv*0.8 + drift);
    vec2 wuv = uv + (nz.rg-0.5)*0.22;
    float f = seed*64.0 + age*7.0;
    vec3 s = type == 10.0 ? onceS(0.0, 4.0 + t*19.0, wuv) : loopS(64.0, f, wuv);
    float wisp = loopS(type == 10.0 ? 64.0 : 0.0, f*0.6 + 31.0, vec2(1.0-wuv.x, wuv.y)*0.9+0.05).g;
    float fine = texture2D(uNoise, uv*1.9 + drift*1.7 + vec2(age*0.03, 0.0)).b;
    float edge = 1.0 - smoothstep(0.35, 0.98, r + (nz.b-0.5)*0.5);
    float body = mix(s.g, wisp, 0.4)*0.95 + (nz.r-0.5)*0.6 + (fine-0.5)*0.35;
    float er = 0.05 + t*0.4;
    float d = smoothstep(er, er+0.7, body) * edge * smoothstep(0.0, 0.4, max(s.g, wisp));
    a = d * vCol.a * soft;
    if (a < 0.003) discard;
    vec2 q = vUv*0.8;
    vec3 n = normalize(vec3(q, 0.8));
    float diff = clamp(dot(n, vSun)*0.4+0.6, 0.0, 1.0);
    float up = dot(q, vUp)*0.5+0.5;
    float fwd = pow(clamp(-vSun.z, 0.0, 1.0), 3.0) * (1.0-d*0.7);
    float sh = mix(0.65, 1.35, clamp(s.r + (fine-0.5)*0.4, 0.0, 1.0));
    vec3 amb = uAmb * mix(vec3(0.85,0.8,0.74), vec3(1.0,1.04,1.1), up);
    col = vCol.rgb * (amb*mix(0.75,1.05,up) + uSunCol*(diff*0.6*sh + fwd*0.4));
    gl_FragColor = vec4(col*a, a);
  } else if (type == 0.0 || type >= 8.0) {
    bool mist = type == 8.0, once = type == 10.0;
    vec3 s;
    float d;
    if (once) {
      s = onceS(vHeat > 0.0 ? 24.0 : 0.0, (1.0-(1.0-t)*(1.0-t*0.6))*23.0, uv);
      d = s.g;
    } else {
      float f = seed*64.0 + age*(mist ? 14.0 : 9.0);
      s = loopS(mist ? 64.0 : 0.0, f, uv);
      float er = smoothstep(0.15, 1.0, t)*0.75 + 0.05;
      vec4 nz = texture2D(uNoise, uv*0.9 + seed*7.0 + vec2(0.0, -age*0.03));
      // break up the round silhouette of the looping puff
      float wisp = texture2D(uSmoke, cellUv(64.0+mod(floor(f*0.7),64.), vec2(16.,8.), uv*0.9+0.05)).g;
      float body = s.g*0.55 + wisp*0.45 + (nz.r-0.5)*0.7 + (nz.g-0.5)*0.3;
      d = s.g * smoothstep(er, er+0.45, body + 0.25 - (1.0-s.b)*0.35);
      if (mist) d = s.g;
    }
    a = d * vCol.a * soft;
    if (a < 0.003) discard;
    float shade = s.r*2.0;
    vec2 q = vUv*0.9;
    vec3 n = vec3(q, sqrt(max(0.1, 1.0-dot(q,q))));
    float diff = clamp(dot(n, vSun)*0.55+0.55, 0.0, 1.0);
    float up = dot(q, vUp)*0.5+0.5;
    float fwd = pow(clamp(-vSun.z, 0.0, 1.0), 3.0) * (1.0-s.b*0.75);
    vec3 amb = uAmb * mix(vec3(0.72,0.66,0.6), vec3(1.0,1.05,1.15), up);
    float sh = mix(1.0, shade, 1.0);
    col = vCol.rgb * (amb*mix(0.5,1.1,clamp(shade*0.5,0.,1.)) + uSunCol*(diff*(0.2+0.5*sh*sh) + fwd*0.35));
    if (vHeat > 0.0) {
      float h = vHeat * (1.0 - smoothstep(0.0, once ? 0.25 : 0.1, t)) * smoothstep(0.6, 1.2, s.b*0.4 + (1.1-shade)*0.8 + (1.0-up)*0.6);
      col += blackbody(h*0.8) * 0.8;
    }
    gl_FragColor = vec4(col*a, a);
  } else if (type == 7.0) {
    float f = clamp(pow(t, 0.8)*19.5 + 4.5, 0.0, 23.999), i = floor(f), w = f-i;
    vec2 g = vec2(5.);
    // motion-compensated cross-fade: the cloud expands outward and upward between frames
    vec2 flow = (uv-vec2(0.5,0.3))*0.035 + vec2(0.0,0.006);
    vec4 c0 = textureLod(uBlast, cellUv(i,g,uv-flow*w), 0.8), c1 = textureLod(uBlast, cellUv(i+1.,g,uv+flow*(1.0-w)), 0.8);
    c0.rgb *= c0.a; c1.rgb *= c1.a;
    vec4 c = mix(c0, c1, w);
    c.rgb /= max(c.a, 1e-3);
    a = c.a * vCol.a * soft;
    if (a < 0.003) discard;
    vec3 lin = c.rgb*c.rgb;
    float hot = clamp((c.r - c.b)*2.2 + smoothstep(0.75,1.0,c.g)*1.5, 0.0, 1.5) * (1.0-smoothstep(0.5,0.8,t));
    vec3 lit = lin * (uAmb*1.6 + uSunCol*0.9) * vCol.rgb;
    vec3 fire = vec3(lin.r, lin.g*lin.g*0.7+lin.g*0.15, lin.b*lin.b*0.25)*(1.5+1.1*hot);
    col = mix(lit, fire, clamp(hot,0.,1.));
    gl_FragColor = vec4(col*a, a);
  } else if (type == 1.0) {
    bool flame = vHeat < 0.0;
    float f = seed*64.0 + age*24.0, i = mod(floor(f),64.), j = mod(i+1.,64.), w = fract(f);
    vec3 c;
    if (flame) {
      vec2 g = vec2(16.,8.);
      c = mix(texture2D(uFire, cellUv(i,g,uv)).rgb, texture2D(uFire, cellUv(j,g,uv)).rgb, w);
    } else {
      vec2 g = vec2(16.);
      float o = fract(seed*9.7) > 0.85 ? 8.0 : 0.0;
      float ci = 128.0 + floor(i/8.)*16. + mod(i,8.) + o, cj = 128.0 + floor(j/8.)*16. + mod(j,8.) + o;
      c = mix(texture2D(uFire, cellUv(ci,g,uv)).rgb, texture2D(uFire, cellUv(cj,g,uv)).rgb, w);
    }
    c = c*c;
    float l = dot(c, vec3(0.5,0.4,0.1));
    float er = flame ? 0.0 : smoothstep(0.3,1.0,t)*0.6;
    float I = vCol.a * smoothstep(er, er+0.2, l*2.0+0.1*(1.0-er)) * (flame ? 1.0 : soft);
    col = c * vCol.rgb * vec3(1.0,0.7,0.45) * (flame ? 2.4 : 1.8) * (1.0 - t*0.4);
    if (!flame) col *= mix(vec3(1.0), vec3(1.0,0.55,0.3), t);
    a = clamp(l*3.0,0.,1.)*I;
    gl_FragColor = vec4(col*I, a*0.5);
  } else if (type == 2.0) {
    if (r > 1.0) discard;
    a = pow(1.0-r, 3.0) * vCol.a; gl_FragColor = vec4(vCol.rgb*a, 0.0);
  } else if (type == 3.0) {
    if (r > 1.0) discard;
    a = (1.0-r*r) * vCol.a * (0.4+0.6*(vUv.y*0.5+0.5));
    gl_FragColor = vec4(vCol.rgb*a*5.0*(1.0-t*0.6), 0.0);
  } else if (type == 5.0) {
    if (r > 1.0) discard;
    a = (1.0-r) * vCol.a;
    col = vCol.rgb*(uAmb*1.2 + uSunCol*0.7);
    gl_FragColor = vec4(col*a, a*0.8);
  } else {
    if (r > 1.0) discard;
    a = exp(-r*r*6.0) * (1.0-r) * vCol.a * (1.0-t)*(1.0-t);
    gl_FragColor = vec4(vCol.rgb*a*3.0, 0.0);
  }
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      float fogFactor = 1.0 - exp(-fogDensity*fogDensity*vFogDepth*vFogDepth);
    #else
      float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor*gl_FragColor.a, fogFactor);
  #endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const sheets: Record<string, { value: THREE.Texture | null }> = { uSmoke: { value: null }, uBurst: { value: null }, uBlast: { value: null }, uFire: { value: null } };
export async function loadFxAtlas() {
  if (sheets.uSmoke.value) return;
  await Promise.all(Object.keys(sheets).map(async (k) => {
    try {
      const t = await new THREE.TextureLoader().loadAsync(import.meta.env.BASE_URL + 'city/fx_' + k.slice(1).toLowerCase() + '.webp');
      t.colorSpace = THREE.NoColorSpace; t.premultiplyAlpha = false;
      sheets[k].value = t;
    } catch (e) { console.warn('[city] fx sheet unavailable', k, e); }
  }));
}

/** GPU-animated billboard ring buffer. One draw call. */
export class Particles {
  mesh: THREE.Mesh;
  private bufs: THREE.InstancedBufferAttribute[] = [];
  private head = 0; private lo = Infinity; private hi = -1; private wrapped = false;
  readonly o: Puff = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, s0: 1, s1: 1, r: 1, g: 1, b: 1, a: 1, drag: 1, grav: 0, type: P.Smoke, delay: 0, floor: -1e5, heat: 0 };
  emitted = 0;
  calm: Calm | null = null;
  readonly anchors = Array.from({ length: ANCHORS }, () => new THREE.Vector4());

  constructor(parent: THREE.Object3D, public cap: number, order: number) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    for (let i = 0; i < 5; i++) {
      const b = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
      if (i === 0) for (let k = 0; k < cap; k++) b.array[k * 4 + 3] = -1e6;
      if (i === 1) for (let k = 0; k < cap; k++) b.array[k * 4 + 3] = 1;
      g.setAttribute('a' + i, b); this.bufs.push(b);
    }
    g.instanceCount = cap;
    const m = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, fog: true, transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, side: THREE.DoubleSide, forceSinglePass: true,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uAnchor: { value: this.anchors }, uTime: U.uTime, uWind: U.uWind, uSunDir: U.uSunDir, uSunCol: U.uSunCol, uAmb: U.uAmb, uNoise: { value: getNoise() }, ...sheets },
    });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = order;
    parent.add(this.mesh);
  }
  /** Start describing a particle; fill fields on the result then call emit(). */
  at(type: P, x: number, y: number, z: number, life: number, s0: number, s1: number) {
    const o = this.o;
    o.type = type; o.x = x; o.y = y; o.z = z; o.life = life; o.s0 = s0; o.s1 = s1;
    o.vx = o.vy = o.vz = 0; o.r = o.g = o.b = o.a = 1; o.drag = 1; o.grav = 0; o.delay = 0; o.floor = -1e5; o.heat = 0;
    return o;
  }
  emit() {
    const o = this.o, i = this.head, k = i * 4;
    if (this.calm?.active) {
      const t = o.type, fire = t === P.Fire || t === P.Blast;
      if (fire || t === P.Smoke || t === P.Dust || t === P.Burst) {
        const thin = this.calm.at(fire ? 'fire' : 'dust', o.x, o.z);
        if (thin < 1) {
          if (thin <= 0.01 || (fire ? t !== P.Blast && !calmKeep(thin) : !this.calm.puff(thin))) return;
          o.a *= calmAlpha(thin); o.s0 *= calmSize(thin); o.s1 *= calmSize(thin);
          if (!fire) o.life *= calmLife(thin);
        }
      }
    }
    const B = this.bufs;
    let a = B[0].array as Float32Array; a[k] = o.x; a[k + 1] = o.y; a[k + 2] = o.z; a[k + 3] = U.uTime.value + o.delay;
    a = B[1].array as Float32Array; a[k] = o.vx; a[k + 1] = o.vy; a[k + 2] = o.vz; a[k + 3] = Math.max(0.01, o.life);
    a = B[2].array as Float32Array; a[k] = o.s0; a[k + 1] = o.s1; a[k + 2] = o.drag; a[k + 3] = o.grav;
    a = B[3].array as Float32Array; a[k] = o.r; a[k + 1] = o.g; a[k + 2] = o.b; a[k + 3] = o.a;
    a = B[4].array as Float32Array; a[k] = o.type; a[k + 1] = Math.random(); a[k + 2] = o.floor; a[k + 3] = o.heat;
    if (i < this.lo) this.lo = i; if (i > this.hi) this.hi = i;
    this.head = (i + 1) % this.cap; if (this.head === 0) this.wrapped = true;
    this.emitted++;
  }
  /** Thin smoke and dust that is already in the air. */
  thin(calm: Calm) {
    const A = this.bufs[0].array as Float32Array, C = this.bufs[3].array as Float32Array, T = this.bufs[4].array as Float32Array, L = this.bufs[1].array as Float32Array;
    let hit = false;
    for (let k = 0; k < this.cap * 4; k += 4) {
      if (U.uTime.value - A[k + 3] > L[k + 3] || (T[k] !== P.Smoke && T[k] !== P.Dust && T[k] !== P.Burst)) continue;
      const s = calm.at('dust', A[k], A[k + 2]);
      if (s < 1) { C[k + 3] = Math.min(C[k + 3], calmAlpha(s) * 0.6); hit = true; }
    }
    if (hit) { this.wrapped = true; this.lo = 0; this.hi = this.cap - 1; }
  }
  flush() {
    if (this.hi < 0) return;
    // Ranges not yet uploaded (several steps per frame) must survive.
    for (const b of this.bufs) {
      const pending = b.updateRanges[0];
      let lo = this.lo * 4, hi = (this.hi + 1) * 4;
      if (pending) { lo = Math.min(lo, pending.start); hi = Math.max(hi, pending.start + pending.count); }
      if (this.wrapped) { lo = 0; hi = this.cap * 4; }
      b.clearUpdateRanges(); b.addUpdateRange(lo, hi - lo);
      b.needsUpdate = true;
    }
    this.lo = Infinity; this.hi = -1; this.wrapped = false;
  }
}
