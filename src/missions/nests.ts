import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { GameContext, Vec3 } from '@/contracts';
import { tex, propMesh } from './assets';
import type { Family, FamilyId } from './families';
import { Fx, shared, randDir } from './fx';
import { V, rand, clamp, smooth, groundAt, safe } from './util';

// ------------------------------------------------------------------ noise + geometry helpers
let seed = 1;
const R = (a = 0, b = 1) => { seed = (seed * 16807) % 2147483647; return a + ((seed - 1) / 2147483646) * (b - a); };
const hash = (x: number, y: number, z: number) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
function vn(x: number, y: number, z: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let u = x - xi, v = y - yi, w = z - zi; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const h = (a: number, b: number, c: number) => hash(xi + a, yi + b, zi + c);
  return l(l(l(h(0, 0, 0), h(1, 0, 0), u), l(h(0, 1, 0), h(1, 1, 0), u), v), l(l(h(0, 0, 1), h(1, 0, 1), u), l(h(0, 1, 1), h(1, 1, 1), u), v), w) * 2 - 1;
}
const fbm = (x: number, y: number, z: number, o = 4) => { let s = 0, a = 0.5; for (let i = 0; i < o; i++) { s += a * vn(x, y, z); x = x * 2.03 + 5.1; y = y * 2.03 + 1.3; z = z * 2.03 + 7.7; a *= 0.5; } return s; };

type Parts = Map<string, THREE.BufferGeometry[]>;
class Kit {
  parts: Parts = new Map(); scans: { name: string; m: THREE.Matrix4 }[] = [];
  add(mat: string, g: THREE.BufferGeometry, m?: THREE.Matrix4) {
    if (m) g.applyMatrix4(m);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    if (!g.index) g = mergeVertices(g);
    if (!this.parts.has(mat)) this.parts.set(mat, []);
    this.parts.get(mat)!.push(g);
    return g;
  }
}
const M = (x: number, y: number, z: number, s: number | [number, number, number] = 1, rx = 0, ry = 0, rz = 0) =>
  new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), typeof s === 'number' ? V(s, s, s) : V(...s));

/** Displaced ellipsoid. `shape(p)` may reshape the unit sphere first. */
function blob(detail: number, amp: number, freq = 1.5, shape?: (p: THREE.Vector3) => void, o = R(0, 50)) {
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g);
  const a = g.attributes.position, p = V();
  for (let i = 0; i < a.count; i++) {
    p.fromBufferAttribute(a, i);
    const n = fbm(p.x * freq + o, p.y * freq, p.z * freq);
    const d = p.clone();
    shape?.(p);
    p.addScaledVector(d, n * amp);
    a.setXYZ(i, p.x, p.y, p.z);
  }
  g.computeVertexNormals();
  return g;
}
/** Lathe from a profile function r(t), displaced. */
function turned(prof: (t: number) => [number, number], rows = 24, seg = 32, amp = 0.1, freq = 2, extra?: (p: THREE.Vector3, t: number, a: number) => void) {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= rows; i++) { const [r, y] = prof(i / rows); pts.push(new THREE.Vector2(Math.max(0.001, r), y)); }
  let g: THREE.BufferGeometry = new THREE.LatheGeometry(pts, seg);
  g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g, 1e-3);
  const a = g.attributes.position, p = V(), o = R(0, 50);
  const y0 = pts[0].y, y1 = pts[rows].y;
  for (let i = 0; i < a.count; i++) {
    p.fromBufferAttribute(a, i);
    const r = Math.hypot(p.x, p.z), ang = Math.atan2(p.z, p.x);
    const n = fbm(p.x * freq + o, p.y * freq, p.z * freq) * amp;
    if (r > 0.01) { p.x *= (r + n) / r; p.z *= (r + n) / r; }
    p.y += n * 0.4;
    extra?.(p, (p.y - y0) / (y1 - y0 || 1), ang);
    a.setXYZ(i, p.x, p.y, p.z);
  }
  g.computeVertexNormals();
  return g;
}
/** Tapered organic tube. */
function tendril(pts: THREE.Vector3[], r0: number, r1: number, seg = 16, rad = 8, bump = 0.15) {
  const c = new THREE.CatmullRomCurve3(pts);
  const fr = c.computeFrenetFrames(seg, false);
  const pos: number[] = [], idx: number[] = [], o = R(0, 40);
  for (let i = 0; i <= seg; i++) {
    const t = i / seg, p = c.getPointAt(t), r = r0 + (r1 - r0) * Math.pow(t, 0.8);
    for (let j = 0; j < rad; j++) {
      const a = (j / rad) * Math.PI * 2, k = r * (1 + bump * vn(Math.cos(a) * 1.5 + o, Math.sin(a) * 1.5, t * 8));
      const n = fr.normals[i], b = fr.binormals[i];
      pos.push(p.x + (n.x * Math.cos(a) + b.x * Math.sin(a)) * k, p.y + (n.y * Math.cos(a) + b.y * Math.sin(a)) * k, p.z + (n.z * Math.cos(a) + b.z * Math.sin(a)) * k);
    }
  }
  for (let i = 0; i < seg; i++) for (let j = 0; j < rad; j++) {
    const a = i * rad + j, b = i * rad + ((j + 1) % rad), c2 = a + rad, d = b + rad;
    idx.push(a, b, c2, b, d, c2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  // ensure outward winding
  const n0 = V().fromBufferAttribute(g.attributes.normal, rad), p0 = V().fromBufferAttribute(g.attributes.position, rad).sub(c.getPointAt(1 / seg));
  if (n0.dot(p0) < 0) { for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]]; g.setIndex(idx); g.computeVertexNormals(); }
  return g;
}
function crystal(r: number, h: number) {
  const sides = 6, pos: number[] = [];
  const ring = (y: number, k: number) => Array.from({ length: sides }, (_, i) => { const a = (i / sides) * Math.PI * 2; const q = r * k * (0.85 + 0.3 * hash(i, r, h)); return [Math.cos(a) * q, y, Math.sin(a) * q]; });
  const A = ring(-0.3, 1.1), B = ring(h * 0.72, 1), tip = [r * R(-0.3, 0.3), h, r * R(-0.3, 0.3)];
  for (let i = 0; i < sides; i++) { const j = (i + 1) % sides; pos.push(...A[i], ...B[i], ...B[j], ...A[i], ...B[j], ...A[j], ...B[i], ...tip, ...B[j]); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  return g;
}
const egg = (d = 10, amp = 0.04) => blob(d, amp, 2.5, (p) => { const k = 1 - p.y * 0.18; p.x *= 0.75 * k; p.z *= 0.75 * k; });
const around = (n: number, fn: (a: number, i: number) => void) => { for (let i = 0; i < n; i++) fn((i / n) * Math.PI * 2 + R(-0.3, 0.3), i); };
function roots(k: Kit, mat: string, n: number, r0: number, len: number, th: number, y = 0.5) {
  around(n, (a) => {
    const pts: THREE.Vector3[] = []; let aa = a; const L = len * R(0.6, 1.2);
    for (let i = 0; i <= 5; i++) { const t = i / 5, r = r0 + L * t; aa += R(-0.18, 0.18); pts.push(V(Math.cos(aa) * r, y * (1 - t) ** 2 + Math.sin(t * 9 + a) * th * 0.5 - (i === 5 ? th : 0), Math.sin(aa) * r)); }
    k.add(mat, tendril(pts, th * R(0.7, 1.3), th * 0.1, 14, 7, 0.3));
  });
}
function mound(k: Kit, mat: string, r: number, h: number, amp = 0.35) {
  const o = R(0, 30);
  k.add(mat, turned((t) => [r * 1.15 * (1 - t) + 0.001, (h + 0.3) * Math.pow(Math.sin(t * Math.PI * 0.5), 1.6) - 0.3], 18, 56, amp, 0.9, (p, t, a) => {
    const q = 1 + 0.35 * fbm(Math.cos(a) * 1.3 + o, Math.sin(a) * 1.3, 0.5, 3);
    p.x *= q; p.z *= q; p.y += fbm(p.x * 1.7 + o, 3.3, p.z * 1.7, 3) * amp * 0.9 * (1 - t * 0.5);
  }));
}
function scan(k: Kit, name: string, m: THREE.Matrix4) { if (propMesh(name)) k.scans.push({ name, m }); }

// ------------------------------------------------------------------ materials
interface Surf { set: string; tint: number; scale?: number; rough?: number; wet?: number; bump?: number; pulse?: number; sss?: number; glow?: number; sat?: number; flat?: boolean; metal?: number; gain?: number }
const SURF: Record<string, Surf> = {
  mud: { set: 'earth', tint: 0x9a8a78, scale: 0.45, rough: 1, bump: 1.4, sat: 0.6 },
  clay: { set: 'cliff', tint: 0xa89a88, scale: 0.55, rough: 1, sat: 0.3, bump: 1.6 },
  resin: { set: 'veins', tint: 0x7a5424, scale: 0.9, rough: 0.45, wet: 0.5, pulse: 0.015, sss: 0.5 },
  chitin: { set: 'scales', tint: 0x3a2c22, scale: 1.4, rough: 0.45, wet: 0.5, bump: 1.5 },
  grubs: { set: 'flesh', tint: 0x9a8a70, scale: 1.5, rough: 0.45, wet: 0.7, pulse: 0.04, sss: 0.8 },
  soil: { set: 'soil', tint: 0xb0a898, scale: 0.4, rough: 1, bump: 1.4 },
  stem: { set: 'bark', tint: 0xd8ccb8, scale: 1.0, rough: 0.85, sat: 0.15, bump: 0.8, gain: 2.2 },
  cap: { set: 'veins', tint: 0x6e5a48, scale: 0.6, rough: 0.7, wet: 0.1, sss: 0.4, pulse: 0.01, bump: 1.3 },
  gills: { set: 'flesh', tint: 0x5a4a3c, scale: 2, rough: 0.9 },
  puff: { set: 'sponge', tint: 0x8e8270, scale: 1, rough: 0.9, pulse: 0.03, sss: 0.4 },
  root: { set: 'bark', tint: 0xb0a090, scale: 0.8, rough: 1, gain: 1.4 },
  reef: { set: 'seastone', tint: 0x8a9490, scale: 0.5, rough: 0.6, wet: 0.5, sat: 0.5 },
  roe: { set: 'veins', tint: 0x6a7468, scale: 1.3, rough: 0.3, wet: 0.8, pulse: 0.03, sss: 0.8, glow: 0x04161c },
  kelp: { set: 'veins', tint: 0x3e3a22, scale: 1, rough: 0.4, wet: 0.8 },
  barnacle: { set: 'coral', tint: 0xa8a498, scale: 1.4, rough: 0.9, sat: 0.25, bump: 1.5 },
  shellEgg: { set: 'scales', tint: 0x8e8270, scale: 2.2, rough: 0.6, wet: 0.15, sss: 0.4, bump: 0.6 },
  dirt: { set: 'earth', tint: 0xa89880, scale: 0.45, rough: 1, bump: 1.5, sat: 0.7 },
  bone: { set: 'pitted', tint: 0xb0a48e, scale: 2, rough: 0.75, sat: 0.1, bump: 0.5, gain: 1.15 },
  twig: { set: 'bark', tint: 0xc0a888, scale: 1.2, rough: 1, gain: 1.6 },
  birdEgg: { set: 'veins', tint: 0x8a9088, scale: 3, rough: 0.55, sss: 0.3 },
  rubble: { set: 'rubble', tint: 0xa8a49c, scale: 0.5, rough: 1, bump: 1.4 },
  asphalt: { set: 'rubble', tint: 0x77736e, scale: 0.9, rough: 1, sat: 0.1, flat: true, bump: 1.5 },
  hole: { set: 'mud', tint: 0x100e0c, scale: 1, rough: 1 },
  geode: { set: 'cliff', tint: 0x77747c, scale: 0.5, rough: 0.9, sat: 0.15, bump: 1.5 },
  quartz: { set: 'veins', tint: 0x3c3450, scale: 0.7, rough: 0.18, wet: 1, flat: true, metal: 0.25, glow: 0x140c2a, bump: 0.5, sss: 0.6 },
  meat: { set: 'veins', tint: 0x6e3a32, scale: 0.8, rough: 0.42, wet: 0.6, pulse: 0.045, sss: 0.8, bump: 1.5 },
  sinew: { set: 'flesh', tint: 0x4e2a28, scale: 1.2, rough: 0.42, wet: 0.6, pulse: 0.02, sss: 0.5, bump: 1.4 },
  creep: { set: 'veins', tint: 0x3e2c2a, scale: 0.6, rough: 0.55, wet: 0.35 },
};

export interface NestU { uHit: { value: number }; uDie: { value: number }; uSeed: { value: number } }

function surface(key: string, u: NestU): THREE.Material {
  const s = SURF[key];
  const m = new THREE.MeshPhysicalMaterial({ color: s.tint, roughness: s.rough ?? 0.8, metalness: s.metal ?? 0, clearcoat: s.wet ?? 0, clearcoatRoughness: 0.3, flatShading: !!s.flat, envMapIntensity: 0.8 });
  const f = (n: number) => n.toFixed(3);
  const maps = { tC: { value: tex(`tex/${s.set}_c.jpg`, true) }, tN: { value: tex(`tex/${s.set}_n.jpg`) }, tA: { value: tex(`tex/${s.set}_arm.jpg`) } };
  const glow = new THREE.Color(s.glow ?? 0);
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, maps, u, { uTime: shared.uTime, uNz: shared.uNoise, uGlow: { value: glow } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vOP; varying vec3 vON; uniform float uTime,uSeed,uHit;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vOP=position; vON=normal;
float pl=sin(uTime*2.6+uSeed*6.0+position.y*1.5+position.x)*0.5+0.5; pl=pl*pl;
transformed+=normal*(pl*${f(s.pulse ?? 0)}+uHit*0.04*sin(uTime*60.0+position.y*9.0));`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vOP; varying vec3 vON; uniform sampler2D tC,tN,tA,uNz; uniform float uHit,uDie,uSeed,uTime; uniform vec3 uGlow;`)
      .replace('#include <map_fragment>', `
vec3 bw=pow(abs(normalize(vON)),vec3(4.0)); bw/=dot(bw,vec3(1.0));
vec3 tp=vOP*${f(s.scale ?? 1)}+uSeed;
vec4 tc=texture2D(tC,tp.zy)*bw.x+texture2D(tC,tp.xz)*bw.y+texture2D(tC,tp.xy)*bw.z;
vec4 ta=texture2D(tA,tp.zy)*bw.x+texture2D(tA,tp.xz)*bw.y+texture2D(tA,tp.xy)*bw.z;
float nz=texture2D(uNz,vOP.xz*0.21+vOP.y*0.13+uSeed).r;
if(uDie>0.0 && nz*0.8+ta.r*0.2 < uDie*1.1) discard;
vec3 alb=mix(vec3(dot(tc.rgb,vec3(0.333))),tc.rgb,${f(s.sat ?? 1)});
float nz2=texture2D(uNz,vOP.xy*0.9+vOP.z*0.7+uSeed).g;
diffuseColor.rgb*=alb*${f(s.gain ?? 1)}*(0.65+0.6*nz)*(0.8+0.4*nz2)*mix(0.4,1.0,smoothstep(-0.1,1.2,vOP.y));
diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.09,0.075,0.06),(1.0-smoothstep(0.0,0.9,vOP.y+nz*0.6))*0.5);`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor=clamp(roughness*(0.7+0.5*ta.g)+(nz-0.5)*0.2,0.08,1.0);`)
      .replace('#include <normal_fragment_maps>', `
vec3 nx=texture2D(tN,tp.zy).xyz*2.0-1.0, ny=texture2D(tN,tp.xz).xyz*2.0-1.0, nzz=texture2D(tN,tp.xy).xyz*2.0-1.0;
vec3 pert=(vec3(0.0,nx.y,nx.x)*bw.x+vec3(ny.x,0.0,ny.y)*bw.y+vec3(nzz.x,nzz.y,0.0)*bw.z)*${f(s.bump ?? 1)};
normal=normalize(normal+mat3(viewMatrix)*pert);`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
reflectedLight.indirectDiffuse*=ta.r; reflectedLight.indirectSpecular*=ta.r;
float rim=pow(1.0-clamp(dot(normal,normalize(vViewPosition)),0.0,1.0),2.5);
totalEmissiveRadiance+=diffuseColor.rgb*rim*${f((s.sss ?? 0) * 0.35)};
totalEmissiveRadiance+=uGlow*(0.6+0.4*sin(uTime*2.0+uSeed*5.0))*(0.4+ta.r)*2.0;
totalEmissiveRadiance+=vec3(1.0,0.75,0.6)*uHit*(0.15+rim*0.8);`);
  };
  m.customProgramCacheKey = () => 'nest-' + key;
  return m;
}

// ------------------------------------------------------------------ builders (radius ~3 m, height ~3.5 m)
/** Broken paving heaved up around something that burst through the street. */
function heave(k: Kit, n: number, r: number) {
  around(n, (a) => {
    const sh = new THREE.Shape(), m = 6;
    for (let i = 0; i < m; i++) { const t = (i / m) * 6.283, q = R(0.6, 1.1); i ? sh.lineTo(Math.cos(t) * q, Math.sin(t) * q * 0.8) : sh.moveTo(q, 0); }
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.22, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.04, bevelSegments: 1 }).rotateX(-Math.PI / 2);
    const d = r * R(0.9, 1.15);
    const q = R(0.45, 0.85); k.add('asphalt', g, M(Math.cos(a) * d, 0.05, Math.sin(a) * d, [q, 1.3, q], R(0.3, 0.7), Math.atan2(Math.cos(a), Math.sin(a))));
  });
}
function scatter(k: Kit, names: string[], n: number, r0: number, r1: number, s0: number, s1: number, y = 0.1) {
  for (let i = 0; i < n; i++) { const a = R(0, 6.283), r = R(r0, r1), s = R(s0, s1); scan(k, names[i % names.length], M(Math.cos(a) * r, y + s * 0.12, Math.sin(a) * r, s, R(-0.3, 0.3), R(0, 6.28), R(-0.3, 0.3))); }
}

const BUILD: Record<FamilyId, (k: Kit) => void> = {
  insect(k) {
    mound(k, 'mud', 4, 0.8, 0.4); heave(k, 15, 3.9);
    const spire = (x: number, z: number, r: number, h: number) => {
      const lean = R(-0.5, 0.5), ph = R(0, 6);
      k.add('clay', turned((t) => [r * (1 - t * 0.8) ** 1.2 * (1 + 0.1 * Math.sin(t * 17 + ph)) * (t > 0.9 ? Math.sqrt((1 - t) / 0.1) : 1), h * t - 0.3], 36, 36, r * 0.5, 1.8,
        (p, t, a) => { const fl = 1 + 0.22 * Math.sin(a * 5 + ph + t * 2) * (1 - t * 0.5); p.x = p.x * fl + lean * t * t; p.z *= fl; }), M(x, 0, z));
    };
    spire(0, 0, 1.8, 4.3); spire(1.4, 0.6, 1.1, 2.7); spire(-1.2, 1.0, 1.0, 2.1); spire(-0.5, -1.5, 1.1, 3.0); spire(0.9, -1.3, 0.7, 1.6);
    // comb of brood cells clinging to the flanks
    for (let c = 0; c < 5; c++) {
      const a0 = c * 1.26 + R(0, 0.5), y0 = R(0.7, 1.8);
      for (let i = 0; i < 7; i++) { const a = a0 + R(-0.3, 0.3), y = y0 + R(-0.4, 0.4), r = 1.75 - y * 0.3; k.add(c % 2 ? 'grubs' : 'resin', egg(6, 0.1), M(Math.cos(a) * r, y, Math.sin(a) * r, R(0.2, 0.34), 1.2, Math.atan2(Math.cos(a), Math.sin(a)))); }
    }
    around(6, (a) => { const c = Math.cos(a), s = Math.sin(a), h = R(1.6, 2.8), w = R(-0.5, 0.5); k.add('chitin', tendril([V(c * 1.3, 0, s * 1.3), V(c * 2.4, h * 0.4, s * 2.4), V(c * 2.6 - s * w, h * 0.8, s * 2.6 + c * w), V(c * 2.1 - s * w, h, s * 2.1 + c * w)], 0.2, 0.01, 14, 8, 0.35)); });
    scatter(k, ['rock3', 'slab'], 7, 2.6, 3.8, 0.6, 1.3);
  },
  fungal(k) {
    mound(k, 'soil', 4, 0.7, 0.4);
    scan(k, 'stump', M(0, 0.9, 0, [4.2, 5.5, 4.2], 0, R(0, 6)));
    const shroom = (x: number, y: number, z: number, h: number, r: number, out = 0.3) => {
      const a = Math.atan2(z, x), lx = Math.cos(a) * h * out + R(-0.2, 0.2), lz = Math.sin(a) * h * out + R(-0.2, 0.2), top = V(x + lx, y + h, z + lz);
      k.add('stem', tendril([V(x, y - 0.3, z), V(x + lx * 0.5, y + h * 0.35, z + lz * 0.5), V(x + lx * 0.9, y + h * 0.75, z + lz * 0.9), top], r * 0.3, r * 0.17, 12, 10, 0.3));
      const tilt = M(top.x, top.y, top.z, 1, (lz / h) * 0.6, R(0, 6), (-lx / h) * 0.6), ph = R(0, 6), dome = R(0.35, 0.7);
      const wave = (p: THREE.Vector3, _t: number, an: number) => { const q = Math.hypot(p.x, p.z); p.y += (Math.sin(an * 4 + ph) * 0.08 + Math.sin(an * 9 + ph * 2) * 0.03) * q; const w = 1 + 0.08 * Math.sin(an * 3 + ph); p.x *= w; p.z *= w; };
      k.add('cap', turned((t) => [r * Math.cos(t * 1.5708), r * dome * Math.sin(t * 1.5708) ** 0.9 - r * 0.1 * (1 - t) ** 5], 12, 40, r * 0.1, 2.2 / r, wave), tilt);
      k.add('gills', turned((t) => [r * (0.1 + 0.9 * t), -r * 0.1 * t * t], 5, 72, 0.01, 3, (p, t, an) => { wave(p, t, an); p.y -= Math.abs(Math.sin(an * 18)) * r * 0.07; }), tilt);
    };
    shroom(0.1, 1.2, 0, 2.6, 1.6, 0.15); shroom(0.8, 0.8, 0.5, 1.7, 1.0, 0.5); shroom(-0.8, 0.7, 0.6, 1.3, 0.85, 0.5); shroom(-0.3, 0.9, -0.9, 2.0, 1.1, 0.45); shroom(0.7, 0.5, -0.8, 1.0, 0.6, 0.6);
    for (let i = 0; i < 16; i++) { const a = R(0, 6.28), r = R(1.8, 3.4); shroom(Math.cos(a) * r, 0.2, Math.sin(a) * r, R(0.25, 0.8), R(0.15, 0.4)); }
    for (let i = 0; i < 8; i++) { const a = R(0, 6.28), r = R(1.6, 2.8), s = R(0.25, 0.5); k.add('puff', blob(8, 0.18), M(Math.cos(a) * r, 0.35, Math.sin(a) * r, [s, s * 0.8, s])); }
    roots(k, 'root', 10, 1.2, 3.8, 0.22, 0.7);
    scatter(k, ['fern'], 7, 2.4, 4, 1.6, 2.6, 0.3);
  },
  marine(k) {
    mound(k, 'reef', 3.8, 0.7, 0.4);
    scan(k, 'coastrocks', M(0, 0.5, 0, [7, 9, 7], 0, R(0, 6)));
    scan(k, 'boulder2', M(-1.6, 0.8, -1.4, [3, 3.5, 3], 0, 0.8));
    for (let i = 0; i < 34; i++) {
      const y = R(0, 1) ** 1.3, a = R(0, 6.28), r = (1 - y * 0.75) * 1.6 * Math.sqrt(R(0.3, 1)), s = R(0.28, 0.6) * (1 - y * 0.25);
      k.add('roe', blob(8, 0.09, 2.2, (p) => { p.y *= 1.2; }), M(Math.cos(a) * r + 0.4, 1.3 + y * 2.0, Math.sin(a) * r + 0.3, s * 1.15, R(-0.5, 0.5), a));
    }
    for (let i = 0; i < 46; i++) { const a = R(0, 6.28), r = R(1.7, 3.5), h = R(0.2, 0.5), c = Math.cos(a), s = Math.sin(a);
      k.add('barnacle', turned((t) => (t < 0.7 ? [0.4 - t * 0.3, (h * t) / 0.7] : [0.19 - (t - 0.7) * 0.6, h - (t - 0.7) * h]), 6, 12, 0.04, 5, (p, _t, an) => { const q = 1 + 0.12 * Math.sin(an * 6); p.x *= q; p.z *= q; }), M(c * r, R(0.2, 1.0) * (1.4 - r / 3.5), s * r, R(0.6, 1.6), s * 0.6, 0, -c * 0.6)); }
    around(8, (a) => { const c = Math.cos(a), s = Math.sin(a); k.add('kelp', tendril([V(c * 4, 0, s * 4), V(c * 2.6 - s * 0.5, 0.7, s * 2.6), V(c * 1.7 - s, 1.6, s * 1.7 + c), V(c * 0.7 + 0.4, 2.6, s * 0.7)], 0.1, 0.04, 16, 6, 0.5)); });
    scatter(k, ['shell'], 6, 2.6, 3.8, 0.7, 1.3, 0.2);
  },
  reptile(k) {
    k.add('dirt', turned((t) => [4.4 * (1 - t) + 0.01, 0.9 * Math.exp(-(((t - 0.45) / 0.22) ** 2)) + 0.3 * t - 0.25], 20, 56, 0.4, 1.3, (p, _t, a) => { const q = 1 + 0.15 * Math.sin(a * 3 + 1); p.x *= q; p.z *= q; }));
    for (let i = 0; i < 11; i++) { const a = i * 2.4, r = i ? 0.55 + i * 0.11 : 0; k.add('shellEgg', egg(10, 0.05), M(Math.cos(a) * r, 0.75 + (i ? R(-0.1, 0.15) : 0.45), Math.sin(a) * r, i ? R(0.5, 0.75) : 0.95, Math.sin(a) * 0.5 * (r / 1.5) + R(-0.2, 0.2), 0, -Math.cos(a) * 0.5 * (r / 1.5))); }
    // half-buried ribcage arching over one side
    const spine = (t: number) => V(-3.2 + t * 6.4, 2.6 + Math.sin(t * Math.PI) * 1.0 - Math.max(0, t - 0.8) * 6 - Math.max(0, 0.15 - t) * 8, -0.6 + t * 0.6);
    k.add('bone', tendril([0, 0.2, 0.4, 0.6, 0.8, 1].map(spine), 0.16, 0.1, 20, 8, 0.6));
    for (let i = 0; i < 8; i++) for (const sd of [1, -1]) {
      if (R() < 0.2) continue;
      const b = spine(0.2 + i * 0.075), w = 1.6 + Math.sin((i / 7) * Math.PI) * 0.9, end = R(0.55, 1);
      const pts = [0, 0.25, 0.5, 0.75, 1].filter((t) => t <= end + 0.01).map((t) => b.clone().add(V(t * 0.4, -t * t * b.y * 0.95 + Math.sin(t * 3) * 0.3, sd * Math.sin(t * 2.4) * w)));
      k.add('bone', tendril(pts, 0.09, 0.04, 12, 6, 0.3));
    }
    scatter(k, ['boulder2', 'slab', 'rock3'], 8, 2.8, 4, 1.2, 2.4);
    scan(k, 'trunk', M(2.6, 0.5, 1.5, 4.5, 0, 0.9, 0.1));
    roots(k, 'root', 6, 2.6, 2.2, 0.15, 0.4);
  },
  avian(k) {
    mound(k, 'rubble', 3.6, 0.9, 0.5); heave(k, 13, 3.6);
    scan(k, 'stump', M(0, 0.9, 0, [3.6, 5, 3.6], 0, 1));
    const prof = (t: number): [number, number] => { const P = [[1.1, 1.0], [1.9, 1.5], [2.6, 2.1], [2.8, 2.7], [2.4, 2.95], [1.8, 2.5], [0.01, 2.3]]; const f = t * 6, i = Math.min(5, Math.floor(f)), u = f - i; return [P[i][0] + (P[i + 1][0] - P[i][0]) * u, P[i][1] + (P[i + 1][1] - P[i][1]) * u]; };
    k.add('twig', turned(prof, 24, 44, 0.4, 2.5));
    for (let i = 0; i < 320; i++) {
      const [r0, y] = prof(R(0.05, 0.72)), a = R(0, 6.28), r = r0 + R(0, 0.25), L = R(0.4, 1.0), tilt = R(-0.7, 0.7);
      const p = (d: number, o = 0) => V(Math.cos(a + d) * (r + o), y + d * tilt, Math.sin(a + d) * (r + o));
      k.add('twig', tendril([p(-L / 2, R(0.1, 0.6)), p(0, -0.05), p(L / 2, R(0.1, 0.8))], R(0.03, 0.08), 0.015, 4, 5));
    }
    for (let i = 0; i < 4; i++) { const a = i * 1.7; k.add('birdEgg', egg(10, 0.03), M(Math.cos(a) * 0.75, 2.85, Math.sin(a) * 0.75, R(0.6, 0.75), 0.6 * Math.sin(a), 0, 0.6 * Math.cos(a))); }
    for (let i = 0; i < 5; i++) { const a = i * 1.3 + R(0, 0.5); scan(k, 'trunk', M(Math.cos(a) * 2.3, 1.3, Math.sin(a) * 2.3, R(3.5, 4.5), 0, -a, 0.9 + R(-0.2, 0.2))); }
    scatter(k, ['slab', 'rock3'], 6, 2.6, 3.6, 0.8, 1.5);
  },
  beast(k) {
    mound(k, 'dirt', 4.4, 0.8, 0.5); heave(k, 12, 4.3);
    // a hollow under tumbled boulders
    scan(k, 'boulder', M(-1.7, 0.9, 0.2, [2.8, 3.2, 3.2], 0, 0.3, -0.2));
    scan(k, 'boulder', M(1.7, 0.8, 0.0, [2.8, 3.0, 3.2], 0, 2.6, 0.2));
    scan(k, 'rockface', M(0, 1.1, -1.6, [4, 3.4, 3], 0, 0));
    scan(k, 'boulder2', M(0, 2.3, 0.0, [4.6, 3.6, 4.4], 0.1, 0.2, 0.08));
    k.add('hole', blob(10, 0.1), M(0, 0.8, -0.4, [1.3, 1.2, 1.1]));
    for (let i = 0; i < 16; i++) { const x = R(-2.5, 2.5), z = R(2.2, 5), a = R(0, 6), L = R(0.4, 0.9), y = Math.max(0.08, 0.75 - (Math.hypot(x, z) - 1.5) * 0.25); k.add('bone', tendril([V(x, y, z), V(x + Math.cos(a) * L * 0.5, y + 0.08, z + Math.sin(a) * L * 0.5), V(x + Math.cos(a) * L, y, z + Math.sin(a) * L)], 0.05, 0.04, 4, 6, 0.6)); }
    scan(k, 'trunk', M(2.8, 0.6, 2.6, 4, 0, 0.6, 0.15));
    for (let i = 0; i < 8; i++) { const a = Math.PI * 0.5 + 1 + i * 0.6; scan(k, i % 2 ? 'rock3' : 'slab', M(Math.cos(a) * 3.8, 0.3, Math.sin(a) * 3.6, R(1, 1.8), 0, a)); }
  },
  crystal(k) {
    mound(k, 'geode', 3.8, 1.0, 0.6); heave(k, 16, 3.9);
    k.add('quartz', crystal(0.6, 4.8), M(0, 0.3, 0, 1, 0.12, 0, 0.1));
    k.add('quartz', crystal(0.45, 3.6), M(0.5, 0.3, 0.3, 1, 0.35, 1, 0));
    for (let i = 0; i < 40; i++) {
      const a = R(0, 6.28), r = R(0.4, 3.0), h = R(0.5, 3.0) * (1.3 - r / 3.4), lean = 0.2 + r * 0.28 + R(-0.15, 0.15);
      k.add('quartz', crystal(h * R(0.1, 0.17), h), M(Math.cos(a) * r, 0.6 - r * 0.2, Math.sin(a) * r, 1, lean, Math.atan2(Math.cos(a), Math.sin(a)) + R(-0.4, 0.4)));
    }
    scatter(k, ['boulder2', 'slab', 'rock3'], 10, 2.2, 3.6, 1.2, 2.4, 0.1);
  },
  parasite(k) {
    mound(k, 'creep', 4.2, 0.6, 0.4); heave(k, 14, 4.1);
    const lobes = (p: THREE.Vector3) => { const a = Math.atan2(p.z, p.x); const q = 1 + 0.12 * Math.cos(a * 5 + p.y * 2); p.x *= q * (1 - p.y * 0.15); p.z *= q; p.y *= 1.25; };
    k.add('meat', blob(32, 0.2, 2.2, lobes), M(0, 1.6, 0, 1.4, 0.15, 0, 0.1));
    for (let i = 0; i < 9; i++) { const a = R(0, 6.28), r = R(1.3, 2.6), s = R(0.3, 0.8); k.add('meat', blob(12, 0.18, 2.4, lobes), M(Math.cos(a) * r, s * 0.8, Math.sin(a) * r, s, R(-0.6, 0.6), a)); }
    around(11, (a) => { const tw = R(0.3, 1.2); const pts = [0, 1, 2, 3, 4, 5].map((i) => { const t = i / 5, el = -1.0 + t * 2.2, r = 1.42 * Math.cos(el) * (1 - Math.sin(el) * 0.1) + 0.06; return V(Math.cos(a + t * tw) * r, 1.6 + Math.sin(el) * 1.8, Math.sin(a + t * tw) * r); }); k.add('sinew', tendril(pts, R(0.1, 0.2), 0.03, 16, 7, 0.4)); });
    for (let i = 0; i < 7; i++) { const a = R(0, 6.28), h = R(3.3, 4.3), r = R(0.9, 1.6); k.add('bone', tendril([V(Math.cos(a) * 0.8, 2.5, Math.sin(a) * 0.8), V(Math.cos(a) * r, h - 0.5, Math.sin(a) * r), V(Math.cos(a + 0.2) * (r + 0.1), h, Math.sin(a + 0.2) * (r + 0.1))], 0.12, 0.01, 8, 6, 0.3)); }
    roots(k, 'sinew', 14, 1.2, 4.8, 0.22, 0.9);
  },
};

interface Built { geos: [string, THREE.BufferGeometry][]; scans: { name: string; m: THREE.Matrix4 }[] }
const built = new Map<string, Built>();
function build(id: FamilyId, variant: number): Built {
  const key = id + variant;
  let b = built.get(key);
  if (b) return b;
  seed = 1000 + variant * 77 + id.length * 131 + id.charCodeAt(0);
  const k = new Kit(); BUILD[id](k);
  b = { geos: [...k.parts].map(([m, gs]) => [m, mergeGeometries(gs)!]), scans: k.scans };
  built.set(key, b);
  return b;
}

const GROUND: Record<FamilyId, [string, number]> = { insect: ['earth', 0x8a7c6c], fungal: ['soil', 0xa09888], marine: ['seastone', 0x70787a], reptile: ['earth', 0x9a8a74], avian: ['rubble', 0x8a847c], beast: ['earth', 0x8a7a68], crystal: ['cracked', 0x6a686c], parasite: ['veins', 0x3a2a28] };

/** Irregular ground patch that conforms to terrain. */
export function groundPatch(ctx: GameContext, at: Vec3, radius: number, set: string, tint: number, wet = 0) {
  const g = new THREE.PlaneGeometry(radius * 2, radius * 2, 16, 16).rotateX(-Math.PI / 2);
  const a = g.attributes.position;
  for (let i = 0; i < a.count; i++) a.setY(i, clamp(groundAt(ctx, at.x + a.getX(i), at.z + a.getZ(i)) - at.y, -4, 4) + 0.05);
  g.computeVertexNormals();
  const arm = tex(`tex/${set}_arm.jpg`);
  const m = new THREE.MeshStandardMaterial({ map: tex(`tex/${set}_c.jpg`, true), normalMap: tex(`tex/${set}_n.jpg`), roughnessMap: arm, aoMap: arm, color: tint, roughness: 1 - wet * 0.4, envMapIntensity: 0.6, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const sd = { value: rand(0, 10) }, rep = (Math.round(radius) / 2).toFixed(2);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uNz = shared.uNoise; sh.uniforms.uSd = sd;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vP;').replace('#include <uv_vertex>', `#include <uv_vertex>\nvP=uv;`);
    sh.vertexShader = sh.vertexShader.replace('vP=uv;', `vP=uv;\n#ifdef USE_MAP\nvMapUv*=${rep};\n#endif\n#ifdef USE_NORMALMAP\nvNormalMapUv*=${rep};\n#endif\n#ifdef USE_ROUGHNESSMAP\nvRoughnessMapUv*=${rep};\n#endif\n#ifdef USE_AOMAP\nvAoMapUv*=${rep};\n#endif`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vP; uniform sampler2D uNz; uniform float uSd;')
      .replace('#include <alphamap_fragment>', `float pr=length(vP*2.0-1.0); float pn=texture2D(uNz,vP*0.9+uSd).r*0.7+texture2D(uNz,vP*3.0).a*0.3;
diffuseColor.a*=smoothstep(0.95,0.6,pr+(pn-0.5)*0.9)*smoothstep(1.0,0.9,pr);`);
  };
  m.customProgramCacheKey = () => 'patch' + rep;
  const mesh = new THREE.Mesh(g, m); mesh.position.copy(at); mesh.receiveShadow = true; mesh.renderOrder = 1; mesh.userData.fogged = true;
  return mesh;
}

const scanMats = new Map<string, THREE.Material>();
function scanMat(n: string, cold: boolean) {
  const key = n + cold; let m = scanMats.get(key) as THREE.MeshStandardMaterial | undefined;
  if (!m) { m = (propMesh(n)!.material as THREE.MeshStandardMaterial).clone(); m.color.setRGB(0.62, 0.66, 0.72); if (cold) m.color.setRGB(0.42, 0.46, 0.6); if (n === 'fern' || n === 'stump' || n === 'trunk') m.color.setScalar(0.8); scanMats.set(key, m); }
  return m;
}

export class NestView {
  root = new THREE.Group(); body = new THREE.Group();
  u: NestU = { uHit: { value: 0 }, uDie: { value: 0 }, uSeed: { value: rand(0, 10) } };
  patch: THREE.Mesh; dead = false; t = rand(0, 10); grow = 0;
  ichor: THREE.Color;

  constructor(ctx: GameContext, private fx: Fx, public family: Family, at: Vec3, public scale = 1) {
    this.root.position.copy(at);
    this.body.rotation.y = rand(0, 6.28);
    this.root.add(this.body);
    const b = build(family.id, Math.floor(rand(0, 2)));
    const surf = safe(() => ctx.world.surfaceAt(at.x, at.z), 'concrete');
    const paved = surf !== 'grass' && surf !== 'dirt' && surf !== 'foliage';
    for (const [m, g] of b.geos) { if (m === 'asphalt' && !paved) continue; const mesh = new THREE.Mesh(g, surface(m, this.u)); mesh.castShadow = mesh.receiveShadow = true; this.body.add(mesh); }
    const byName = new Map<string, THREE.Matrix4[]>();
    for (const s of b.scans) byName.set(s.name, [...(byName.get(s.name) ?? []), s.m]);
    for (const [n, ms] of byName) {
      const pm = propMesh(n)!, im = new THREE.InstancedMesh(pm.geometry, scanMat(n, family.id === 'crystal'), ms.length);
      ms.forEach((m, i) => im.setMatrixAt(i, m)); im.castShadow = im.receiveShadow = true; im.computeBoundingSphere(); this.body.add(im);
    }
    const [set, tint] = GROUND[family.id];
    this.patch = groundPatch(ctx, at, 8 * scale, set, tint, family.id === 'parasite' || family.id === 'marine' ? 0.8 : 0);
    this.ichor = new THREE.Color(family.ichor);
    this.body.scale.setScalar(0.01);
    ctx.scene.add(this.root, this.patch);
  }

  get center() { return this.root.position.clone().setY(this.root.position.y + 1.6 * this.scale); }

  hit(power = 1) {
    this.u.uHit.value = Math.min(1, 0.4 + power * 0.3);
    this.burst(Math.round(6 * power) + 3, 5);
  }
  private burst(n: number, sp: number) {
    const c = this.center, hard = this.family.id === 'crystal' || this.family.id === 'avian' || this.family.id === 'beast';
    const col = this.ichor.clone().multiplyScalar(this.family.id === 'crystal' ? 3 : 1.2);
    for (let i = 0; i < this.fx.n(n); i++) this.fx.sparks.add(c.clone().add(randDir().multiplyScalar(this.scale)), randDir().multiplyScalar(sp).add(V(0, sp * 0.6, 0)), col, rand(0.4, 0.9), 0.05, 12, 0.5, 0.03, this.root.position.y);
    if (hard || Math.random() < 0.3) this.fx.puffs.add({ pos: c, vel: randDir().multiplyScalar(2), size: 1.2 * this.scale, grow: 2.2, life: 1.6, color: this.family.haze, alpha: 0.35, floor: this.root.position.y });
  }

  destroy() {
    if (this.dead) return;
    this.dead = true;
    const p = this.root.position, c = this.center, s = this.scale;
    this.burst(80, 11);
    for (let i = 0; i < this.fx.n(14); i++) this.fx.puffs.add({ pos: c.clone().add(randDir().multiplyScalar(1.5 * s)), vel: randDir().multiplyScalar(5).add(V(0, 2, 0)), size: 1.6 * s, grow: 2.6, life: rand(2, 3.5), color: this.family.id === 'parasite' ? 0x4a2420 : this.family.haze, alpha: 0.5, drag: 2, floor: p.y });
    for (let i = 0; i < this.fx.n(22); i++) { const d = randDir(); d.y = Math.abs(d.y) + 0.6; this.fx.chunk(c, d.multiplyScalar(rand(5, 11)), rand(0.15, 0.5) * s, p.y, rand(2.5, 4)); }
    this.fx.dust(p, 5 * s, 12, this.family.haze);
    this.fx.run(1.4, (k) => { this.u.uDie.value = k; this.body.scale.set(s * (1 + k * 0.1), s * (1 - k * 0.6), s * (1 + k * 0.1)); }, () => this.root.removeFromParent());
    this.fx.run(8, (k) => { (this.patch.material as THREE.Material).opacity = 1 - smooth(0.6, 1, k); }, () => this.dispose());
  }

  update(dt: number, near: boolean) {
    if (this.dead) return;
    this.t += dt;
    if (this.grow < 1) { this.grow = Math.min(1, this.grow + dt * 1.5); this.body.scale.setScalar(this.scale * (1 - (1 - this.grow) ** 3) + 0.01); }
    this.u.uHit.value = Math.max(0, this.u.uHit.value - dt * 5);
    if (!near) return;
    const p = this.root.position, s = this.scale, id = this.family.id, fx = this.fx;
    const at = () => V(p.x + rand(-2.5, 2.5) * s, p.y + rand(0.5, 3) * s, p.z + rand(-2.5, 2.5) * s);
    if (id === 'fungal' || id === 'marine' || id === 'parasite')
      fx.emit(1.5, dt, () => fx.puffs.add({ pos: at(), vel: V(rand(-0.3, 0.6), rand(0.4, 1.2), rand(-0.3, 0.3)), size: 1.1 * s, grow: 2.6, life: 4, color: this.family.haze, alpha: 0.07, drag: 0.5, rise: 0.1, floor: p.y }));
    const mote = id === 'crystal' ? new THREE.Color(1.2, 0.9, 2.2) : id === 'fungal' ? new THREE.Color(1.1, 0.9, 0.55) : id === 'marine' ? new THREE.Color(0.3, 0.9, 1.2) : id === 'insect' ? new THREE.Color(0.5, 0.35, 0.12) : null;
    if (mote) fx.emit(id === 'insect' ? 14 : 8, dt, () => fx.sparks.add(at(), randDir().multiplyScalar(id === 'insect' ? 3 : 0.5).add(V(0, 0.5, 0)), mote, rand(1.5, 3.5), 0.025, -0.1, 0.2, 0.02));
  }

  dispose() {
    this.root.removeFromParent(); this.patch.removeFromParent();
    this.patch.geometry.dispose(); (this.patch.material as THREE.Material).dispose();
    for (const c of this.body.children) { const m = (c as THREE.Mesh).material as THREE.MeshPhysicalMaterial; if (m.customProgramCacheKey().startsWith('nest-')) m.dispose(); }
  }
}
