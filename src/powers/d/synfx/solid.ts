import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm3, noise3, seeded } from '../fx/util';
import { TAU, in3, out3, rnd, textures, v3, type C, type Kit, type V3 } from './kit';

export const RAMP = /* glsl */ `
vec3 sHeat(float h){ h = max(h, 0.);
  vec3 c = mix(vec3(0.6, 0.02, 0.0), vec3(1.0, 0.16, 0.008), smoothstep(0.0, 0.5, h));
  c = mix(c, vec3(1.0, 0.42, 0.05), smoothstep(0.5, 1.1, h));
  c = mix(c, vec3(1.0, 0.75, 0.4), smoothstep(1.1, 2.0, h));
  return c * h * (0.4 + h * 0.8) * 1.6; }
vec3 sTri(sampler2D t, vec3 p, vec3 w){ return texture2D(t, p.zy).rgb * w.x + texture2D(t, p.xz).rgb * w.y + texture2D(t, p.xy).rgb * w.z; }
`;

/**
 * Lit, shadow-casting material for large constructs. `body` runs with `vec3 P` (object space, metres),
 * `vec3 ON`, `vec3 bw`, `float aux` and writes `alb`, `rgh`, `emi`, `bump`.
 */
export function solid(K: Kit, key: string, body: string, o: { side?: THREE.Side } = {}) {
  const T = textures();
  const u = { tRock: { value: T.rock }, tRockN: { value: T.rockN }, tAsph: { value: T.asphalt }, tDirt: { value: T.dirt }, tLava: { value: T.lava }, tNz: { value: T.noise }, tIce: { value: T.ice }, sTime: K.u.uTime, sGain: K.u.uGain, sP: { value: new THREE.Vector4() }, sC: { value: new THREE.Color() } };
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, side: o.side ?? THREE.FrontSide });
  m.customProgramCacheKey = () => 'synfx-' + key;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aAux; varying vec3 sOP; varying vec3 sON; varying float sAux; varying vec3 sWP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nsOP = position; sON = normal; sAux = aAux;\n#ifdef USE_INSTANCING\nsWP = (modelMatrix * instanceMatrix * vec4(position, 1.)).xyz;\n#else\nsWP = (modelMatrix * vec4(position, 1.)).xyz;\n#endif');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
uniform sampler2D tRock, tRockN, tAsph, tDirt, tLava, tNz, tIce; uniform float sTime, sGain; uniform vec4 sP; uniform vec3 sC;
varying vec3 sOP; varying vec3 sON; varying float sAux; varying vec3 sWP;
${RAMP}`)
      .replace('#include <map_fragment>', `
vec3 P = sOP; vec3 ON = normalize(sON); float aux = sAux; vec3 sV = normalize(cameraPosition - sWP); vec3 WN = inverseTransformDirection(normalize(vNormal), viewMatrix);
vec3 bw = pow(abs(ON), vec3(4.)); bw /= bw.x + bw.y + bw.z;
vec3 alb = vec3(0.2); float rgh = 0.9; vec3 emi = vec3(0.); vec3 bump = vec3(0.);
${body}
diffuseColor.rgb = alb;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rgh;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + mat3(viewMatrix) * bump);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = emi * sGain;');
  };
  return { m, u };
}
export const BUMP = (s: string, k = '1.0') => `{ vec3 q = P * ${s}; vec3 nx = texture2D(tRockN, q.zy).xyz * 2. - 1., ny = texture2D(tRockN, q.xz).xyz * 2. - 1., nz_ = texture2D(tRockN, q.xy).xyz * 2. - 1.; bump = (vec3(0., nx.y, nx.x) * bw.x + vec3(ny.x, 0., ny.y) * bw.y + vec3(nz_.x, nz_.y, 0.) * bw.z) * ${k}; }`;

export function geometry(pos: number[], idx: number[], aux?: number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aAux', new THREE.Float32BufferAttribute(aux ?? new Array(pos.length / 3).fill(0), 1));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** Grid surface helper: fn(i, j) -> [x, y, z, aux]. */
export function grid(ni: number, nj: number, fn: (i: number, j: number) => number[], wrap = false, flip = false) {
  const pos: number[] = [], aux: number[] = [], idx: number[] = [];
  const cols = wrap ? ni : ni + 1;
  for (let j = 0; j <= nj; j++) for (let i = 0; i < cols; i++) { const p = fn(i, j); pos.push(p[0], p[1], p[2]); aux.push(p[3] ?? 0); }
  for (let j = 0; j < nj; j++) for (let i = 0; i < ni; i++) {
    const a = j * cols + i, b = j * cols + ((i + 1) % cols), c = a + cols, d = b + cols;
    if (flip) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
  }
  return geometry(pos, idx, aux);
}

/** Faceted shard: an irregular prism with a chisel tip, base at y=0, height 1. */
export function shard(seed: number, width = 0.22, sides = 6) {
  const R = seeded(seed);
  const rad = Array.from({ length: sides }, () => 0.7 + R() * 0.5), ph = R() * 6;
  const tip = v3((R() - 0.5) * width, 1, (R() - 0.5) * width), shoulder = 0.55 + R() * 0.25;
  const cut = v3(R() - 0.5, 0, R() - 0.5).normalize();
  const ringAt = (y: number, s: number) => rad.map((r, i) => { const a = ph + (i / sides) * 6.283; const x = Math.cos(a) * r * width * s, z = Math.sin(a) * r * width * s * 0.8; return v3(x + tip.x * y, y + (x * cut.x + z * cut.z) * 1.2 * y, z + tip.z * y); });
  const rings = [ringAt(-0.1, 1.05), ringAt(shoulder * 0.5, 1), ringAt(shoulder, 0.85)];
  const pos: number[] = [];
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  for (let i = 0; i < sides; i++) {
    const n = (i + 1) % sides;
    for (let j = 0; j < 2; j++) { tri(rings[j][i], rings[j + 1][i], rings[j][n]); tri(rings[j][n], rings[j + 1][i], rings[j + 1][n]); }
    tri(rings[2][i], tip, rings[2][n]);
    tri(rings[0][i], rings[0][n], v3(0, -0.1, 0));
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aAux', new THREE.Float32BufferAttribute(new Array(pos.length / 3).fill(R()), 1));
  g.computeVertexNormals();
  return g;
}

/** Lumpy fractured chunk of radius ~1. */
export function chunk(seed: number, detail = 2) {
  const R = seeded(seed);
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail); g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g);
  const planes = Array.from({ length: 9 }, () => ({ n: v3(R() - 0.5, R() - 0.5, R() - 0.5).normalize(), d: 0.5 + R() * 0.35 }));
  const p = g.attributes.position as THREE.BufferAttribute, v = v3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).multiplyScalar(1.3);
    for (const pl of planes) { const d = v.dot(pl.n) - pl.d; if (d > 0) v.addScaledVector(pl.n, -d); }
    v.multiplyScalar(1 + (fbm3(v.x * 3 + seed, v.y * 3, v.z * 3, 3) - 0.5) * 0.3);
    p.setXYZ(i, v.x, v.y * 0.8, v.z);
  }
  const o = g.toNonIndexed(); o.computeVertexNormals();
  o.setAttribute('aAux', new THREE.Float32BufferAttribute(new Float32Array(o.attributes.position.count), 1));
  return o;
}
/** Split shared vertices so each face shades flat, keeping `soft` of the smooth normal. */
export function facet(g: THREE.BufferGeometry, soft = 0.3) {
  const o = g.index ? g.toNonIndexed() : g, sm = o.attributes.normal.clone();
  o.computeVertexNormals();
  const n = o.attributes.normal as THREE.BufferAttribute, p = v3();
  for (let i = 0; i < n.count; i++) { p.set(n.getX(i) + sm.getX(i) * soft, n.getY(i) + sm.getY(i) * soft, n.getZ(i) + sm.getZ(i) * soft).normalize(); n.setXYZ(i, p.x, p.y, p.z); }
  return o;
}

/** Blade of bedrock: an irregular tapering prism broken by stepped strata, base at y=0, height 1. */
function spireGeometry(seed: number) {
  const R = seeded(seed), NI = 7, NJ = 14, ph = R() * 6, sx = 0.8 + R() * 0.5, bend = (R() - 0.5) * 0.2;
  const rad = Array.from({ length: NI }, () => 0.14 + R() * 0.09);
  const steps = Array.from({ length: NJ + 1 }, () => 0.88 + R() * 0.24);
  const cutA = R() * 6;
  const g = grid(NI, NJ, (i, j) => {
    const t = j / NJ, a = ph + (i / NI) * TAU, cx = Math.cos(a), cz = Math.sin(a);
    const taper = (1 - t ** 1.6) ** 0.8;
    const r = Math.max(0.002, rad[i] * taper * (j % 2 ? steps[j] : 1) * (0.9 + R() * 0.2) * (1 + 0.3 * (1 - t) ** 4));
    const y = -0.15 + t * 1.15 + (cx * Math.cos(cutA) + cz * Math.sin(cutA)) * r * 0.9 * t;
    return [cx * r * sx + bend * t * t, y, (cz * r) / sx, seed * 0.37];
  }, true);
  return facet(g, 0.25);
}
const SPIRE_BODY = /* glsl */ `
vec3 Q = P * vec3(1., 0.8, 1.) + aux;
vec3 rk = sTri(tRock, Q * 1.6, bw), rk2 = sTri(tRock, Q * 0.5, bw);
float l = dot(rk, vec3(0.33)) * 9., l2 = dot(rk2, vec3(0.33)) * 9.;
vec3 n = sTri(tNz, Q * 0.7, bw), n2 = sTri(tNz, Q * 2.3, bw);
float band = 0.8 + 0.4 * texture2D(tNz, vec2(P.y * 0.6 + n.r * 0.1, aux)).r;
alb = sC * clamp(l * l2, 0.35, 2.) * band * (0.7 + n.r * 0.6);
alb *= mix(0.45, 1., smoothstep(-0.05, 0.35, P.y)); // contact shadow
alb = mix(alb, vec3(0.2, 0.18, 0.16) * l, smoothstep(0.55, 0.9, WN.y) * 0.4);
${BUMP('1.6', '1.2')}
float seam = smoothstep(0.82, 1.0, n.b * 0.7 + n2.b * 0.42) * (1. - smoothstep(0.1, 0.9, P.y) * 0.8);
emi = sP.w > 0.5 ? sHeat(seam * 1.3 * sP.x) : sP.xyz * seam * 1.2;
`;

export interface Spire { p: V3; h: number; dir: V3; w?: number; delay?: number; hold?: number; rise?: number }
let spireGeos: THREE.BufferGeometry[] | null = null;
const _m = new THREE.Matrix4(), _p = v3(), _s = v3(), Y = v3(0, 1, 0);
/** Thrust a field of bedrock blades out of the ground. `glow` lights seams near their base. */
export function spires(K: Kit, all: Spire[], o: { c?: C; glow?: C; hot?: boolean; cool?: number } = {}) {
  // keep the camera and the hero clear
  const hero = K.ctx.player?.position;
  const list = all.filter((s) => { const gap = 2 + s.h * 0.35; return Math.hypot(s.p.x - K.cam.x, s.p.z - K.cam.z) > gap && (!hero || Math.hypot(s.p.x - hero.x, s.p.z - hero.z) > gap); });
  if (!list.length) return null;
  spireGeos ??= [spireGeometry(3), spireGeometry(11), spireGeometry(29)];
  const { m, u } = solid(K, 'spire', SPIRE_BODY);
  u.sC.value.copy(o.c ?? new THREE.Color(0.13, 0.115, 0.1));
  const glow = (k: number) => (o.hot ? u.sP.value.set(k, 0, 0, 1) : o.glow ? u.sP.value.set(o.glow.r * k * 1.5, o.glow.g * k * 1.5, o.glow.b * k * 1.5, 0) : u.sP.value.set(0, 0, 0, 0));
  glow(1);
  const root = new THREE.Group();
  let end = 0;
  const sets = spireGeos.map((g, gi) => {
    const items = list.filter((_, i) => i % 3 === gi).map((s) => {
      const d = s.dir.clone().normalize(), w = s.h * (s.w ?? 1) * rnd(0.85, 1.2), delay = s.delay ?? 0, hold = s.hold ?? 4, rise = s.rise ?? 0.22 + s.h * 0.01;
      end = Math.max(end, delay + rise + hold + 1);
      return { s, d, sc: v3(w, s.h, w), q: new THREE.Quaternion().setFromUnitVectors(Y, d).multiply(new THREE.Quaternion().setFromAxisAngle(Y, rnd(0, TAU))), delay, hold, rise };
    });
    const mesh = new THREE.InstancedMesh(g, m, Math.max(1, items.length));
    mesh.count = items.length; mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; root.add(mesh);
    return { mesh, items };
  });
  const put = (t: number) => {
    for (const { mesh, items } of sets) {
      items.forEach((it, i) => {
        const a = t - it.delay, k = a < 0 ? 0 : a < it.rise ? out3(a / it.rise) + Math.sin((a / it.rise) * Math.PI) * 0.05 : 1 - in3((a - it.rise - it.hold) / 1);
        _p.copy(it.s.p).addScaledVector(it.d, -it.s.h * 1.05 * (1 - k));
        mesh.setMatrixAt(i, _m.compose(_p, it.q, _s.copy(it.sc).multiplyScalar(a < 0 ? 1e-4 : 1)));
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  };
  put(0);
  return K.add(root, end, (_u, _dt, t) => { put(t); glow(o.hot ? 1 - in3(t / end) : 1 - out3(t / (o.cool ?? 3))); }, () => { sets.forEach((s) => s.mesh.dispose()); m.dispose(); });
}
/** A main blade with smaller ones crowding its foot. */
export function cluster(out: Spire[], p: V3, h: number, dir: V3, o: Partial<Spire> & { n?: number } = {}) {
  out.push({ ...o, p, h, dir });
  const n = o.n ?? 2;
  for (let i = 0; i < n; i++) {
    const a = rnd(0, TAU), r = h * rnd(0.12, 0.22);
    out.push({ ...o, p: v3(p.x + Math.cos(a) * r, p.y, p.z + Math.sin(a) * r), h: h * rnd(0.3, 0.6), dir: v3(dir.x + Math.cos(a) * 0.45, dir.y, dir.z + Math.sin(a) * 0.45), delay: (o.delay ?? 0) + rnd(0.03, 0.12) });
  }
}
export { fbm3, noise3, seeded };
