import * as THREE from 'three';
import type { Shared } from './particles';
import { col, textures, uEmit, v3, clamp, easeOut, type Col, type V3 } from './util';

export type ShellKind = 'dome' | 'ring' | 'disc' | 'beam' | 'vortex' | 'pillar' | 'cone' | 'slash' | 'orb' | 'shield';

const VERT = /* glsl */ `
uniform float uTime; uniform float uWobble; uniform float uSeed;
varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vL;
void main() {
  vUv = uv; vec3 p = position;
  #ifdef VORTEX
  float h = uv.y;
  p.xz *= 1.0 + 0.12 * sin(h * 9.0 - uTime * 5.0 + uv.x * 12.566 + uSeed);
  p.x += sin(h * 4.0 + uTime * 1.7 + uSeed) * uWobble * h;
  p.z += cos(h * 3.3 + uTime * 1.3 + uSeed * 2.0) * uWobble * h;
  #endif
  vL = p;
  vec4 w = modelMatrix * vec4(p, 1.0);
  vN = normalize(mat3(modelMatrix) * normal);
  vV = cameraPosition - w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const HEAD = /* glsl */ `
uniform sampler2D uNoise; uniform float uTime; uniform float uEmit; uniform vec3 uC1; uniform vec3 uC2; uniform float uA; uniform float uT; uniform float uSeed; uniform vec2 uScroll; uniform float uRep; uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uAmb;
varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vL;
vec4 nz(vec2 p) { return texture2D(uNoise, p); }
`;
const TAIL_ADD = `gl_FragColor = vec4(c * max(a, 0.0) * uA * uEmit, 1.0); }`;
const TAIL_MIX = `
#ifndef VORTEX
c *= uAmb + uSunCol * 0.6;
#endif
gl_FragColor = vec4(c, clamp(a * uA, 0.0, 1.0));
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`;

const BODY: Record<ShellKind, string> = {
  dome: `float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
    vec2 uv = vUv * vec2(3.0, 1.5) * uRep + uScroll * uTime + uSeed;
    float n = nz(uv).r; float r = nz(uv * 1.7 + n * 0.3).g;
    float rim = pow(f, 3.0);
    float er = smoothstep(0.35 + uT * 0.5, 0.75 + uT * 0.5, n * 0.7 + r * 0.5);
    a = (smoothstep(0.2, 0.6, f) * (1.0 - smoothstep(0.6, 0.9, f)) * 0.8 + 0.1) * er;
    c = mix(uC2, uC1, rim * r);`,
  shield: `float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
    vec2 uv = vUv * vec2(3.0, 1.5) * uRep + uScroll * uTime;
    float n = nz(uv * 0.6).r; float r = nz(uv + n * 0.4).g;
    float rim = pow(f, 2.5);
    a = rim * (0.3 + n) * 0.8 + r * r * smoothstep(0.45, 0.8, n) * 0.8;
    c = mix(uC2, uC1, clamp(rim + r * 0.5, 0.0, 1.0));`,
  orb: `float f = abs(dot(normalize(vN), normalize(vV)));
    vec2 uv = vUv * vec2(2.0, 1.0) * uRep + uScroll * uTime + uSeed;
    float n = nz(uv + nz(uv * 0.7 + uTime * 0.2).r * 0.5).g;
    a = pow(f, 2.0) * (0.25 + n * 1.4);
    c = mix(uC2, uC1, pow(f, 3.0));`,
  ring: `vec2 p = vUv * 2.0 - 1.0; float r = length(p); float an = atan(p.y, p.x) / 6.2831;
    float n = nz(vec2(an * 2.0 + uSeed, r * 0.5 - uT * 0.5)).r;
    float st = nz(vec2(an * 8.0 * uRep + uSeed, r * 0.25 - uT * 0.4)).g;
    float br = nz(vec2(an * 3.0 + uSeed * 1.7, 0.3)).b;
    float front = 0.8 + (n - 0.5) * 0.25;
    float x = (r - front) * 9.0; float edge = exp(-x * x);
    float wake = smoothstep(0.2, front, r) * (1.0 - smoothstep(front - 0.05, front + 0.1, r));
    a = (edge * 0.5 + wake * wake * st * 1.6) * smoothstep(0.25, 0.7, br + n * 0.3) * (1.0 - smoothstep(0.85, 1.0, r));
    c = mix(uC2, uC1, edge * st);`,
  disc: `vec2 p = vUv * 2.0 - 1.0; float r = length(p);
    float n = nz(p * 0.5 * uRep + uScroll * uTime + uSeed).r;
    a = pow(max(1.0 - r, 0.0), 2.5) * (0.6 + 0.8 * n);
    c = mix(uC2, uC1, max(1.0 - r * 1.5, 0.0));`,
  beam: `float f = abs(dot(normalize(vN), normalize(vV)));
    vec2 uv = vec2(vUv.x * 2.0, vUv.y * uRep) + uScroll * uTime + uSeed;
    float n = nz(uv).r; float s = nz(vec2(vUv.x * 3.0, vUv.y * uRep * 0.3) + uScroll * uTime * 1.7 + n * 0.2).g;
    float ends = smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.85, vUv.y);
    a = (pow(f, 3.0) * (0.3 + n) + pow(f, 10.0) * 0.8 + s * s * f) * ends;
    c = mix(uC2, uC1, pow(f, 5.0));`,
  pillar: `float f = abs(dot(normalize(vN), normalize(vV)));
    vec2 uv = vec2(vUv.x * 3.0 * uRep, vUv.y * 0.6) + uScroll * uTime + uSeed;
    float n = nz(uv).r; float s = nz(vec2(vUv.x * 4.0 * uRep + uSeed, vUv.y * 0.3 - uTime * 0.8) + n * 0.25).g;
    float h = pow(max(1.0 - vUv.y, 0.0), 1.8) * smoothstep(0.0, 0.08, vUv.y);
    a = h * smoothstep(0.0, 0.8, f) * smoothstep(0.3 + uT * 0.5, 0.9 + uT * 0.3, n * 0.6 + s * 0.8);
    c = mix(uC2, uC1, h * s);`,
  vortex: `float f = abs(dot(normalize(vN), normalize(vV)));
    float h = vUv.y;
    vec2 uv = vec2(vUv.x * 2.0 + h * 1.5, h * 1.2 * uRep) + uScroll * uTime + uSeed;
    float n = nz(uv).r;
    float s = nz(vec2(vUv.x + h * 2.0, h * 3.0) + uScroll * uTime * 1.6 + uSeed + n * 0.15).g;
    float n3 = nz(vec2(vUv.x * 3.0 - h, h * 2.5) + uScroll * uTime * 0.7).b;
    float ends = smoothstep(0.0, 0.1, h) * (1.0 - smoothstep(0.55, 1.0, h + (n - 0.5) * 0.4));
    float body = smoothstep(0.15, 0.75, n * 0.7 + n3 * 0.5);
    a = ends * smoothstep(0.0, 0.7, f + (n3 - 0.5) * 0.5) * (0.55 + body * 0.6 + s * s * 0.4);
    #ifdef SMOKE
    float lit = 0.5 + 0.5 * dot(normalize(vN), uSun);
    c = mix(uC2, uC1, clamp(n3 * 0.8 + s * 0.4, 0.0, 1.0)) * (uAmb * 0.8 + uSunCol * lit * lit * (0.3 + n * 1.4));
    #else
    a *= s * 1.3; c = mix(uC2, uC1, clamp(s * s * 1.5, 0.0, 1.0));
    #endif`,
  cone: `float f = abs(dot(normalize(vN), normalize(vV)));
    float h = vUv.y;
    float n = nz(vec2(vUv.x * 3.0 * uRep + uSeed, h * 0.6 - uTime * 2.5)).r;
    float s = nz(vec2(vUv.x * 5.0 + uSeed, h * 0.3 - uTime * 3.0) + n * 0.2).g;
    a = smoothstep(0.0, 0.2, h) * pow(max(1.0 - h, 0.0), 1.5) * smoothstep(0.0, 0.7, f) * smoothstep(0.35, 0.9, n * 0.6 + s * 0.7);
    c = mix(uC2, uC1, 1.0 - h);`,
  slash: `float x = vUv.x; float y = vUv.y;
    float head = uT * 1.6;
    float along = smoothstep(head - 0.8, head, x) * (1.0 - smoothstep(head - 0.05, head + 0.03, x));
    float n = nz(vec2(x * 0.6 - uTime + uSeed, y * 1.5)).g; float n2 = nz(vec2(x * 2.0 + uSeed, y * 0.5)).r;
    float prof = smoothstep(0.1, 0.8, y) * (1.0 - smoothstep(0.8, 1.0, y));
    float taper = sin(clamp(x, 0.0, 1.0) * 3.1416);
    a = along * prof * taper * smoothstep(0.2, 0.8, n * 0.8 + n2 * 0.5) * 1.4;
    c = mix(uC2, uC1, smoothstep(0.5, 0.9, y));`,
};

function lathe(fn: (t: number) => number, seg = 32, rows = 16) {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= rows; i++) pts.push(new THREE.Vector2(Math.max(0.001, fn(i / rows)), i / rows));
  return new THREE.LatheGeometry(pts, seg);
}
function arcGeo(arc = Math.PI * 1.1, seg = 40) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [], nor: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg, a = -arc / 2 + arc * t;
    const w = 0.15 + 0.45 * Math.sin(t * Math.PI);
    for (let j = 0; j < 2; j++) { const r = j ? 1 : 1 - w; pos.push(Math.sin(a) * r, 0, -Math.cos(a) * r); uv.push(t, j); nor.push(0, 1, 0); }
    if (i < seg) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
  return g;
}
const geos = new Map<ShellKind, THREE.BufferGeometry>();
function geo(k: ShellKind) {
  let g = geos.get(k);
  if (g) return g;
  switch (k) {
    case 'dome': case 'orb': case 'shield': g = new THREE.SphereGeometry(1, 40, 24); break;
    case 'ring': case 'disc': g = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2); break;
    case 'beam': g = new THREE.CylinderGeometry(1, 1, 1, 20, 1, true).translate(0, 0.5, 0); break;
    case 'pillar': g = new THREE.CylinderGeometry(1, 1, 1, 40, 1, true).translate(0, 0.5, 0); break;
    case 'vortex': g = lathe((t) => 0.28 + 0.72 * Math.pow(t, 1.5) + 0.15 * Math.exp(-t * 12), 48, 24); break;
    case 'cone': g = lathe((t) => 0.08 + 0.92 * Math.sqrt(t), 32, 10); break;
    case 'slash': g = arcGeo(); break;
    default: { const n: never = k; throw new Error(n); }
  }
  geos.set(k, g); return g;
}

export interface ShellOpts {
  color?: Col; color2?: Col; hdr?: number; alpha?: number; life?: number;
  /** radius or [r, h] or [x,y,z] */ size?: number | [number, number] | [number, number, number];
  size1?: number | [number, number] | [number, number, number];
  dir?: V3; // orients +Y of the mesh
  scroll?: [number, number]; rep?: number; wobble?: number;
  /** alpha-blended (dust/smoke) instead of additive */ smoke?: boolean;
  fadeIn?: number; fadeOut?: number; delay?: number; spin?: number;
  follow?: (out: V3) => void;
  erode?: boolean;
  tick?: (s: Shell, dt: number) => void;
}
const sv = (s: ShellOpts['size'], d: V3) => s === undefined ? d : typeof s === 'number' ? v3(s, s, s) : s.length === 2 ? v3(s[0], s[1], s[0]) : v3(s[0], s[1], s[2]);

export class Shell {
  mesh: THREE.Mesh; u: Record<string, THREE.IUniform>; t = 0; life: number; s0: V3; s1: V3; alpha: number; dead = false;
  constructor(public kind: ShellKind, public o: ShellOpts, mat: THREE.ShaderMaterial) {
    this.mesh = new THREE.Mesh(geo(kind), mat); this.u = mat.uniforms;
    this.mesh.frustumCulled = false; this.mesh.renderOrder = o.smoke ? 11 : 19;
    this.life = o.life ?? 0.6; this.alpha = o.alpha ?? 1;
    this.s0 = sv(o.size, v3(1, 1, 1)); this.s1 = sv(o.size1, this.s0);
    this.setColor(o.color ?? 0xffffff, o.color2 ?? o.color ?? 0xffffff, o.hdr ?? (o.smoke ? 1 : 3));
    const def: [number, number] = kind === 'vortex' ? [-0.9, -0.5] : kind === 'beam' ? [0.2, -3] : kind === 'pillar' ? [0.1, -0.8] : [0.1, 0.2];
    this.u.uScroll.value.set(...(o.scroll ?? def));
    this.u.uRep.value = o.rep ?? 1; this.u.uSeed.value = Math.random() * 10; this.u.uWobble.value = o.wobble ?? 0.12;
    if (o.dir) this.orient(o.dir);
    this.mesh.scale.copy(this.s0);
    this.t = -(o.delay ?? 0); this.mesh.visible = this.t >= 0;
  }
  setColor(a: Col, b: Col, hdr = 3) { this.u.uC1.value.copy(col(a)).multiplyScalar(hdr); this.u.uC2.value.copy(col(b)).multiplyScalar(hdr * (this.o.smoke ? 1 : 0.6)); return this; }
  orient(d: V3) { this.mesh.quaternion.setFromUnitVectors(Y, tmp.copy(d).normalize()); return this; }
  /** Stretch between two points (beams). */
  span(a: V3, b: V3, r = this.s0.x) { this.mesh.position.copy(a); tmp.subVectors(b, a); const l = tmp.length(); this.orient(tmp); this.s0.set(r, l, r); this.s1 = this.s0; this.mesh.scale.copy(this.s0); return this; }
  /** Begin fading out now. */
  end(fade = 0.3) { if (this.dead) return; const rem = this.life - this.t; if (rem > fade) { this.life = this.t + fade; this.o = { ...this.o, fadeOut: fade }; } }
  kill() { this.dead = true; }
  update(dt: number) {
    if (this.dead) return false;
    this.t += dt;
    if (this.t < 0) return true;
    if (this.t >= this.life) { this.dead = true; return false; }
    this.mesh.visible = true;
    const o = this.o, inf = !isFinite(this.life);
    const f = inf ? 0 : this.t / this.life;
    const fi = o.fadeIn ?? 0.04, fo = o.fadeOut ?? (inf ? 0.3 : this.life * 0.7);
    this.u.uA.value = this.alpha * clamp(this.t / Math.max(fi, 1e-3)) * (inf ? 1 : clamp((this.life - this.t) / Math.max(fo, 1e-3)));
    this.u.uT.value = this.kind === 'slash' || this.kind === 'ring' || o.erode ? f : 0;
    if (this.s1 !== this.s0) this.mesh.scale.lerpVectors(this.s0, this.s1, easeOut(f));
    else this.mesh.scale.copy(this.s0);
    if (o.spin) this.mesh.rotateY(o.spin * dt);
    o.follow?.(this.mesh.position);
    o.tick?.(this, dt);
    return true;
  }
}
const Y = v3(0, 1, 0), tmp = v3();

export class Shells {
  group = new THREE.Group(); list: Shell[] = [];
  private free = new Map<string, THREE.ShaderMaterial[]>();
  constructor(private shared: Shared) {}
  add(kind: ShellKind, p: V3, o: ShellOpts = {}) {
    const key = kind + (o.smoke ? 's' : '');
    let m = this.free.get(key)?.pop();
    if (!m) m = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: HEAD + 'void main(){ vec3 c; float a;\n' + BODY[kind] + '\n' + (o.smoke ? TAIL_MIX : TAIL_ADD),
      defines: { ...(kind === 'vortex' ? { VORTEX: 1 } : {}), ...(o.smoke ? { SMOKE: 1 } : {}) },
      uniforms: { ...this.shared, uEmit, uNoise: { value: textures().noise }, uC1: { value: new THREE.Color() }, uC2: { value: new THREE.Color() }, uA: { value: 0 }, uT: { value: 0 }, uSeed: { value: 0 }, uScroll: { value: new THREE.Vector2() }, uRep: { value: 1 }, uWobble: { value: 0 } },
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: o.smoke ? THREE.NormalBlending : THREE.AdditiveBlending,
    });
    m.userData.key = key;
    const s = new Shell(kind, o, m);
    s.mesh.position.copy(p);
    this.group.add(s.mesh); this.list.push(s);
    return s;
  }
  private release(s: Shell) {
    s.dead = true; s.mesh.removeFromParent();
    const m = s.mesh.material as THREE.ShaderMaterial; const k = m.userData.key;
    if (!this.free.has(k)) this.free.set(k, []); this.free.get(k)!.push(m);
  }
  update(dt: number) { if (!this.list.length) return; this.list = this.list.filter((s) => { if (s.update(dt)) return true; this.release(s); return false; }); }
  clear() { this.list.forEach((s) => this.release(s)); this.list = []; }
  dispose() { this.clear(); for (const l of this.free.values()) l.forEach((m) => m.dispose()); this.group.removeFromParent(); }
}

