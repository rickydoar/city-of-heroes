import * as THREE from 'three';
import { textures } from './textures';
import { env, keepAlpha } from './env';

export const P = { GLOW: 0, STREAK: 1, FLARE: 2, SMOKE: 3, FLAME: 4, WISP: 5, SHARD: 6, EMBER: 7 } as const;

export interface Emit {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  life: number; s0: number; s1: number; r: number; g: number; b: number; a: number;
  drag: number; grav: number; kind: number; stretch: number; delay: number;
}

const vert = /* glsl */`
attribute vec3 aPos; attribute vec3 aVel; attribute vec4 aT; attribute vec4 aCol; attribute vec4 aM; attribute vec2 aX;
uniform float uTime;
varying vec2 vUv; varying vec4 vCol; varying float vAge; varying float vKind; varying float vSeed; varying float vShade;
void main(){
  float t = uTime - aT.x; float age = t / aT.y;
  if (t < 0.0 || age > 1.0) { gl_Position = vec4(2.,2.,2.,1.); return; }
  float drag = max(aM.x, 0.001);
  float k = (1.0 - exp(-drag*t)) / drag;
  vec3 p = aPos + aVel * k;
  p.y -= 0.5 * aM.y * t * t;
  float seed = aX.y;
  float kind = aM.z;
  if (kind == 7.0 || kind == 4.0 || kind == 3.0) {
    float amp = kind == 7.0 ? 0.6 : 0.25;
    p += vec3(sin(t*3.1+seed*40.), cos(t*2.3+seed*17.), sin(t*2.7+seed*71.)) * amp * age * (aT.w*0.5+0.5);
  }
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float e = 1.0 - (1.0-age)*(1.0-age);
  float size = mix(aT.z, aT.w, e);
  vec2 c = position.xy;
  if (kind == 1.0 || kind == 5.0) {
    vec3 vel = aVel * exp(-drag*t) - vec3(0., aM.y*t, 0.);
    vec3 vv = (viewMatrix * vec4(vel,0.)).xyz;
    float sp = length(vv.xy);
    vec2 d = sp > 1e-3 ? vv.xy/sp : vec2(0.,1.);
    vec2 n = vec2(-d.y, d.x);
    float len = size + sp * aM.w;
    mv.xy += n*c.x*size + d*c.y*len;
    vShade = 1.0;
  } else {
    float rot = seed*6.283 + t*(seed-0.5)*(kind==6.0?14.0:1.6);
    if (kind == 2.0) rot = seed*0.6;
    float cs = cos(rot), sn = sin(rot);
    vec2 o = vec2(c.x*cs - c.y*sn, c.x*sn + c.y*cs);
    vShade = 0.72 + 0.4*o.y;
    mv.xy += o*size;
  }
  vUv = c; vAge = age; vKind = kind; vSeed = seed; vCol = aCol;
  float near = smoothstep(0.3, 1.5 + size*0.8, -mv.z);
  vCol.a *= near;
  gl_Position = projectionMatrix * mv;
}`;

const frag = /* glsl */`
uniform sampler2D uNoise; uniform float uTime; uniform vec3 uLight; uniform float uAdd; uniform float uGain;
varying vec2 vUv; varying vec4 vCol; varying float vAge; varying float vKind; varying float vSeed; varying float vShade;
void main(){
  float r = length(vUv); int kind = int(floor(vKind + 0.5));
  if (r > 1.0 && kind != 1 && kind != 5) discard;
  vec3 col = vCol.rgb; float a = 0.0;
  vec2 nuv = vUv*0.28 + vSeed*7.31;
  if (kind == 0) {
    float f = max(0., 1.-r); a = f*f*(0.6+0.4*f) + 0.6*exp(-r*r*18.);
    a *= smoothstep(0.,0.08,vAge)*(1.-vAge)*(1.-vAge);
  } else if (kind == 1) {
    float x = max(0., 1.-abs(vUv.x)); float y = smoothstep(-1.,0.6,vUv.y)*smoothstep(1.,0.7,vUv.y);
    a = x*x*y*(1.-vAge*vAge); col = mix(col, vec3(max(col.r,max(col.g,col.b))), x*x*x*0.5);
  } else if (kind == 2) {
    vec2 q = abs(vUv);
    float star = exp(-q.y*28.)*(1.-q.x) + exp(-q.x*34.)*(1.-q.y)*0.6;
    vec2 d = abs(vec2(vUv.x+vUv.y, vUv.x-vUv.y)*0.707);
    star += (exp(-d.y*40.)*(1.-d.x) + exp(-d.x*40.)*(1.-d.y))*0.35;
    a = (max(star,0.) + exp(-r*r*10.)*1.2 + exp(-r*4.)*0.35) * (1.-vAge)*(1.-vAge);
  } else if (kind == 3) {
    vec4 n = texture2D(uNoise, nuv + vec2(0., uTime*0.02));
    float n2 = texture2D(uNoise, nuv*2.1+0.3).g;
    float body = (1.-r) * 1.5 - (n.r*0.75 + n2*0.35) * 0.9 - vAge*0.45;
    a = smoothstep(0.0, 0.45, body) * smoothstep(0.,0.12,vAge) * (1.-smoothstep(0.45,1.,vAge));
    col *= uLight * vShade * (0.65+0.5*n.b+0.3*(n.g-0.5));
  } else if (kind == 4) {
    vec4 n = texture2D(uNoise, nuv*1.3 - vec2(0., vAge*0.35));
    float body = (1.-r)*1.4 - n.r*0.9 - n.g*0.3 - vAge*0.6;
    a = smoothstep(0.,0.5,body) * smoothstep(0.,0.1,vAge) * (1.-vAge);
    float hot = smoothstep(0.25,0.9,body)*(1.-vAge);
    col = mix(col*vec3(1.,0.55,0.4)*(1.-vAge*0.5), col*1.3 + vec3(1.2,1.0,0.7)*length(col)*0.25, hot);
  } else if (kind == 5) {
    float n = texture2D(uNoise, vec2(vUv.x*0.3+vSeed, vUv.y*0.25+vSeed*3.)).r;
    float x = max(0.,1.-abs(vUv.x)); float y = max(0.,1.-abs(vUv.y));
    a = x*x*y*y*(0.4+n) * sin(vAge*3.14159);
  } else if (kind == 6) {
    float d = length(vUv*vec2(1.5,1.)) + (texture2D(uNoise, nuv).r-0.5)*0.7;
    a = smoothstep(0.85,0.55,d) * (1.-smoothstep(0.7,1.,vAge));
    col *= (0.8+0.4*vUv.y) * (uAdd > 0.5 ? vec3(1.) : uLight);
  } else {
    float fl = 0.65+0.35*sin(uTime*25.+vSeed*90.);
    a = exp(-r*r*6.)*fl*(1.-vAge);
  }
  a *= vCol.a;
  if (a < 0.003) discard;
  if (uAdd > 0.5) gl_FragColor = vec4(col*a*uGain, 1.);
  else gl_FragColor = vec4(col, min(a,1.));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const STRIDES: [string, number][] = [['aPos', 3], ['aVel', 3], ['aT', 4], ['aCol', 4], ['aM', 4], ['aX', 2]];

export class Particles {
  mesh: THREE.Mesh;
  private attrs: THREE.InstancedBufferAttribute[];
  private head = 0;
  private dirty = 0;
  private start = 0;
  uniforms: Record<string, THREE.IUniform>;
  constructor(public cap: number, additive: boolean) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.attrs = STRIDES.map(([n, s]) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * s), s);
      a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, a); return a;
    });
    const t = this.attrs[2].array as Float32Array;
    for (let i = 0; i < cap; i++) { t[i * 4] = -100; t[i * 4 + 1] = 1; }
    g.instanceCount = cap;
    this.uniforms = { uTime: { value: 0 }, uNoise: { value: textures().noise }, uLight: { value: new THREE.Color(1, 1, 1) }, uAdd: { value: additive ? 1 : 0 }, uGain: env.uGain };
    const m = keepAlpha(new THREE.ShaderMaterial({
      vertexShader: vert, fragmentShader: frag, uniforms: this.uniforms, transparent: true, depthWrite: false,
      side: THREE.DoubleSide, forceSinglePass: true,
    }), additive);
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 20 : 10;
    this.mesh.name = 'powersA.particles';
  }
  emit(e: Emit) {
    const i = this.head;
    if (this.dirty === 0) this.start = i;
    this.head = (i + 1) % this.cap; this.dirty++;
    const [p, v, t, c, m, x] = this.attrs.map((a) => a.array as Float32Array);
    p[i * 3] = e.x; p[i * 3 + 1] = e.y; p[i * 3 + 2] = e.z;
    v[i * 3] = e.vx; v[i * 3 + 1] = e.vy; v[i * 3 + 2] = e.vz;
    t[i * 4] = this.uniforms.uTime.value + e.delay; t[i * 4 + 1] = Math.max(0.01, e.life); t[i * 4 + 2] = e.s0; t[i * 4 + 3] = e.s1;
    c[i * 4] = e.r; c[i * 4 + 1] = e.g; c[i * 4 + 2] = e.b; c[i * 4 + 3] = e.a;
    m[i * 4] = e.drag; m[i * 4 + 1] = e.grav; m[i * 4 + 2] = e.kind; m[i * 4 + 3] = e.stretch;
    x[i * 2] = 0; x[i * 2 + 1] = Math.random();
  }
  flush(time: number) {
    this.uniforms.uTime.value = time;
    if (!this.dirty) return;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      const s = a.itemSize;
      if (this.dirty >= this.cap) a.addUpdateRange(0, this.cap * s);
      else if (this.start + this.dirty <= this.cap) a.addUpdateRange(this.start * s, this.dirty * s);
      else { a.addUpdateRange(this.start * s, (this.cap - this.start) * s); a.addUpdateRange(0, this.head * s); }
      a.needsUpdate = true;
    }
    this.dirty = 0;
  }
  clear() {
    const t = this.attrs[2]; const arr = t.array as Float32Array;
    for (let i = 0; i < this.cap; i++) arr[i * 4] = -100;
    t.clearUpdateRanges(); t.needsUpdate = true; this.dirty = 0;
  }
}
