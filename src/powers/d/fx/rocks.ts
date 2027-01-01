import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { textures, assetUrl, seeded, fbm3, noise3, v3, rnd, clamp, easeOut, easeIn, col, type Col, type V3, type Pbr } from './util';

/** Scan-derived: chunk, boulder, spike (standing monolith), slab, pillar, cliff. Fractured masonry: plate, block. */
export type RockShape = 'chunk' | 'boulder' | 'spike' | 'slab' | 'pillar' | 'cliff' | 'plate' | 'block' | 'crag' | 'roadslab';

// ---------- scanned geometry ----------
const scans = new Map<string, THREE.BufferGeometry>();
let loading: Promise<void> | null = null;
export function loadScans() {
  if (typeof document === 'undefined') return Promise.resolve();
  return (loading ??= new GLTFLoader().loadAsync(assetUrl('rocks.glb')).then((g) => {
    g.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.computeBoundingBox(); scans.set(m.name, m.geometry); } });
  }).catch((e) => { console.warn('[powers-d] rock scans failed to load', e); }));
}

const shaped = new Map<string, THREE.BufferGeometry>();
/** Re-pose a scan. Centered shapes fit radius ~1; standing shapes span y 0..1 with width ~0.5. */
function shapeScan(shape: RockShape, id: string): THREE.BufferGeometry {
  const key = shape + id; let g = shaped.get(key);
  if (g) return g;
  g = scans.get(id)!.clone();
  const fit = (sx: number, sy: number, sz: number, base: boolean) => {
    g!.computeBoundingBox(); const b = g!.boundingBox!, c = b.getCenter(v3()), s = b.getSize(v3());
    g!.translate(-c.x, base ? -b.min.y : -c.y, -c.z); g!.scale(sx / s.x, sy / s.y, sz / s.z);
  };
  const b = g.boundingBox!.getSize(v3());
  switch (shape) {
    case 'chunk': case 'boulder': { const k = 2 / Math.max(b.x, b.y, b.z); fit(b.x * k, Math.max(b.y * k, 1.1), b.z * k, false); break; }
    case 'slab': fit(2, 0.75, 1.5, false); break;
    case 'cliff': fit(2, 1.2, 1.0, false); break;
    case 'spike': case 'pillar': {
      g.rotateZ(Math.PI / 2); // long axis up
      fit(shape === 'spike' ? 0.46 : 0.6, 1, shape === 'spike' ? 0.36 : 0.5, true);
      if (shape === 'spike') { // taper toward a broken tip
        const p = g.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < p.count; i++) { const y = p.getY(i), k = 1.35 - 1.05 * Math.pow(clamp(y), 1.2);
          let x = p.getX(i) * k, z = p.getZ(i) * k, yy = y;
          // oblique fracture across the crown
          const cut = 0.8 + x * 2.2 - z * 0.6; if (yy > cut) yy = cut + (yy - cut) * 0.35;
          const j = (fbm3(x * 9 + 3, y * 7, z * 9, 3) - 0.5) * 0.09; x += x * j * 6; z += z * j * 6;
          p.setXYZ(i, x + y * y * 0.05, yy, z); }
        g.computeVertexNormals();
      }
      break;
    }
    default: break;
  }
  g.computeBoundingBox(); g.computeBoundingSphere();
  shaped.set(key, g); return g;
}

/** Broken paving: flat top, jagged fractured edges. */
function fracture(shape: 'plate' | 'block', seed: number, detail: number) {
  const R = seeded(seed);
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const th = shape === 'plate' ? 0.2 : 0.55;
  const planes = [{ n: v3(0, 1, 0), d: th }, { n: v3(0.25, -1, 0.15).normalize(), d: th * 1.1 }];
  const sides = 5 + ((R() * 2) | 0);
  for (let i = 0; i < sides; i++) { const a = (i / sides) * 6.283 + (R() - 0.5) * 0.9; planes.push({ n: v3(Math.cos(a), (R() - 0.5) * 0.7, Math.sin(a)).normalize(), d: 0.5 + R() * 0.5 }); }
  const p = v3(), o = seed * 3.1;
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).multiplyScalar(2.5);
    for (let it = 0; it < 2; it++) for (const pl of planes) { const d = p.dot(pl.n) - pl.d; if (d > 0) p.addScaledVector(pl.n, -d); }
    const top = p.y > th - 0.01;
    const n = (fbm3(p.x * 3 + o, p.y * 5, p.z * 3, 4) - 0.5) * 0.45 + (noise3(p.x * 9 + o, p.y * 14, p.z * 9) - 0.5) * 0.12;
    if (!top) { const inset = 1 - (th - p.y) * 0.5; p.x *= (1 + n) * inset; p.z *= (1 + n) * inset; p.y += n * (shape === 'plate' ? 0.3 : 0.4); } else { p.x *= 1 + n * 0.7; p.z *= 1 + n * 0.7; }
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  const out = g.toNonIndexed(); out.computeVertexNormals();
  return out;
}

/** Jagged crag: an irregular prism sheared by fracture planes, with stepped strata. Base at y=0, height 1. */
function crag(seed: number, detail: number) {
  const R = seeded(seed * 31 + 7);
  const g = new THREE.CylinderGeometry(1, 1, 1, detail * 4, detail * 6, false).translate(0, 0.5, 0);
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  const m = mergeVertices(g); const pos = m.attributes.position as THREE.BufferAttribute;
  const sides = 5 + ((R() * 3) | 0);
  const planes: { n: V3; d: number }[] = [];
  for (let i = 0; i < sides; i++) { const a = (i / sides) * 6.283 + R() * 0.7; planes.push({ n: v3(Math.cos(a), 0.12 + R() * 0.22, Math.sin(a)).normalize(), d: 0.15 + R() * 0.09 }); }
  const cuts: { n: V3; d: number }[] = [];
  for (let i = 0; i < 4; i++) { const a = R() * 6.283; cuts.push({ n: v3(Math.cos(a) * 0.9, 0.45 + R() * 0.4, Math.sin(a) * 0.9).normalize(), d: 0 }); }
  const apex = v3((R() - 0.5) * 0.15, 1.05, (R() - 0.5) * 0.15);
  cuts.forEach((c, i) => (c.d = c.n.dot(apex) - (i ? R() * 0.12 : 0)));
  const o = seed * 5.3, p = v3(), strata = 3 + R() * 3, sx = 0.8 + R() * 0.5;
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i); const y0 = p.y; const cap = Math.hypot(p.x, p.z) < 0.5;
    p.set(p.x * 0.6, y0 * 1.1, p.z * 0.6);
    if (cap) p.set(apex.x, y0 > 0.5 ? 1.1 : 0, apex.z);
    for (let it = 0; it < 3; it++) for (const pl of [...planes, ...cuts]) { const d = p.dot(pl.n) - pl.d; if (d > 0) p.addScaledVector(pl.n, -d); }
    const layer = p.y * strata + p.x * 1.5 + noise3(p.x * 3 + o, 0, p.z * 3) * 0.8;
    const li = Math.floor(layer), lf = layer - li;
    const step = (noise3(li * 1.7, o, 0.5) - 0.5) * 0.07 + (lf < 0.2 ? -0.015 : 0);
    const rid = 1 - Math.abs(fbm3(p.x * 7 + o, p.y * 4, p.z * 7, 4) * 2 - 1);
    const big = fbm3(p.x * 2.5 + o, p.y * 2.5, p.z * 2.5, 3) - 0.5;
    const k = 1 + step + (rid - 0.75) * 0.35 + big * 0.6;
    const cx = apex.x * p.y, cz = apex.z * p.y;
    pos.setXYZ(i, (cx + (p.x - cx) * k) * sx, Math.max(0, p.y + (rid - 0.7) * 0.04), cz + (p.z - cz) * k);
  }
  m.computeVertexNormals();
  const out = m.toNonIndexed(); const sm = out.attributes.normal.clone(); out.computeVertexNormals();
  const n = out.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) { p.set(n.getX(i) * 0.65 + sm.getX(i) * 0.35, n.getY(i) * 0.65 + sm.getY(i) * 0.35, n.getZ(i) * 0.65 + sm.getZ(i) * 0.35).normalize(); n.setXYZ(i, p.x, p.y, p.z); }
  return out;
}

/** Thick broken road slab: flat wearing course on top, chipped lip, crumbling aggregate edge, ragged underside. */
function roadSlab(seed: number, detail: number) {
  const R = seeded(seed * 17 + 3); const o = seed * 7.7;
  const nv = 5 + ((R() * 3) | 0); const ring: [number, number][] = [];
  const corners: [number, number][] = [];
  for (let i = 0; i < nv; i++) { const a = (i / nv) * 6.283 + (R() - 0.5) * 0.5, r = 0.82 + R() * 0.25; corners.push([Math.cos(a) * r * 1.15, Math.sin(a) * r * 0.95]); }
  for (let i = 0; i < nv; i++) {
    const [ax, az] = corners[i], [bx, bz] = corners[(i + 1) % nv];
    for (let j = 0; j < detail; j++) {
      const t = j / detail, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      const k = 1 + (fbm3(x * 2.2 + o, 0.5, z * 2.2, 3) - 0.5) * 0.35 + (j ? (R() - 0.5) * 0.07 : 0);
      ring.push([x * k, z * k]);
    }
  }
  const P: number[] = []; const th = 0.5, top = th / 2, N = ring.length;
  const rows = detail > 3 ? 7 : 3;
  // Each column has its own thickness so the underside is uneven.
  const thick = ring.map(([x, z]) => th * (0.8 + fbm3(x * 1.5 + o, 3, z * 1.5, 2) * 0.6));
  const V: number[][][] = [];
  for (let r = 0; r <= rows; r++) {
    const f = r / rows;
    V.push(ring.map(([x, z], i) => {
      const y = top - thick[i] * f;
      const lump = (fbm3(x * 3.5 + o, y * 5, z * 3.5, 3) - 0.5) * 0.5 + (R() - 0.5) * 0.08;
      // bevelled, chipped lip; the aggregate bed bulges and crumbles below it
      const prof = r === 0 ? 0.95 - (R() < 0.3 ? R() * 0.06 : 0) : 1.02 - f * f * 0.16 + lump * (0.5 + f * 0.6);
      return [x * prof, r === 0 ? top : y + (R() - 0.5) * 0.05, z * prof];
    }));
  }
  V.push(ring.map(([x, z], i) => [x * 0.55, top - thick[i] - 0.06 - R() * 0.1, z * 0.55]));
  const tri = (a: number[], b: number[], c: number[]) => P.push(...a, ...b, ...c);
  const last = V.length - 1;
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    tri([0, top, 0], V[0][j], V[0][i]);
    for (let r = 0; r < last; r++) { tri(V[r][i], V[r][j], V[r + 1][i]); tri(V[r][j], V[r + 1][j], V[r + 1][i]); }
    tri([0, -top - 0.18, 0], V[last][i], V[last][j]);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.computeVertexNormals();
  return g;
}

const VARIANTS: Record<RockShape, string[]> = {
  chunk: ['b0_lo', 'b2_lo', 'b3_lo', 'l2_lo'], boulder: ['b0', 'b1', 'b2', 'b3'], spike: ['l0', 'l1', 'l2', 'b3'],
  pillar: ['b3', 'l2', 'b2'], slab: ['l1', 'b0', 'l0'], cliff: ['c0'], plate: ['1', '2', '3'], block: ['4', '5', '6'], crag: ['1', '2', '3', '4'], roadslab: ['1', '2', '3', '4'],
};
const isMasonry = (s: RockShape) => s === 'plate' || s === 'block' || s === 'crag' || s === 'roadslab';
export function rockGeometry(shape: RockShape, variant = 0, low = false): THREE.BufferGeometry {
  const vs = VARIANTS[shape]; let id = vs[variant % vs.length];
  if (isMasonry(shape) || !scans.size) {
    const key = `m${shape}${id}${low}`; let g = shaped.get(key);
    if (!g && shape === 'crag') { g = crag(+id, low ? 3 : 7); shaped.set(key, g); }
    if (!g && shape === 'roadslab') { g = roadSlab(+id, low ? 2 : 7); shaped.set(key, g); }
    if (!g) { g = fracture(shape === 'plate' || shape === 'slab' ? 'plate' : 'block', +id || variant + 9, low ? 2 : 6); shaped.set(key, g); }
    return g;
  }
  if (low && !id.endsWith('_lo')) id += '_lo';
  return shapeScan(shape, id);
}

// ---------- materials ----------
export interface RockLook { tint?: Col; glow?: Col; glowAmt?: number; surface?: 'rock' | 'concrete' | 'asphalt' | 'dirt' | 'rubble'; scale?: number; char?: number }

/** Shared emissive/char extension: heat seeps from crevices using a lava emission scan. */
function extend(m: THREE.MeshStandardMaterial, look: RockLook, instanced: boolean, tri: Pbr | null) {
  const T = textures();
  const u = {
    uGlow: { value: col(look.glow ?? 0xff6a20).clone().multiplyScalar(look.glowAmt ?? 0) }, tLava: { value: T.lava },
    uChar: { value: look.char ?? 0 }, uScale: { value: look.scale ?? 0.5 },
    tAlb: { value: tri?.map ?? null }, tNrm: { value: tri?.normalMap ?? null }, tArm: { value: tri?.arm ?? null },
    tTop: { value: look.surface === 'concrete' ? T.asphalt.map : tri?.map ?? null }, tDet: { value: T.rock.map }, tDetN: { value: T.rock.normalMap },
  };
  m.userData.u = u;
  m.customProgramCacheKey = () => `drock${instanced ? 'i' : ''}${tri ? 't' : 's'}`;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vOP; varying vec3 vON; varying vec4 vGlow; varying mat3 vRot; uniform vec3 uGlow;
${instanced ? 'attribute vec4 aGlow;' : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
mat4 mm = modelMatrix * instanceMatrix;
#else
mat4 mm = modelMatrix;
#endif
vec3 sc = max(vec3(length(mm[0].xyz), length(mm[1].xyz), length(mm[2].xyz)), vec3(1e-4));
vRot = mat3(mm[0].xyz / sc.x, mm[1].xyz / sc.y, mm[2].xyz / sc.z);
vGlow = ${instanced ? 'aGlow' : 'vec4(uGlow, 0.37)'};
vOP = position * sc + vGlow.w * 17.0; vON = normal;`);
    let f = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vOP; varying vec3 vON; varying vec4 vGlow; varying mat3 vRot;
uniform sampler2D tAlb; uniform sampler2D tNrm; uniform sampler2D tArm; uniform sampler2D tTop; uniform sampler2D tLava; uniform sampler2D tDet; uniform sampler2D tDetN; uniform float uScale; uniform float uChar;`);
    if (tri) f = f
      .replace('#include <map_fragment>', `
vec3 on = normalize(vON); vec3 bw = pow(abs(on), vec3(6.0)); bw /= (bw.x + bw.y + bw.z);
vec3 tp = vOP * uScale;
vec3 topc = on.y > 0.0 ? texture2D(tTop, tp.xz * 0.7).rgb * 1.5 : texture2D(tAlb, tp.xz).rgb;
vec3 alb = texture2D(tAlb, tp.zy).rgb * bw.x + topc * bw.y + texture2D(tAlb, tp.xy).rgb * bw.z;
vec3 arm = texture2D(tArm, tp.zy).rgb * bw.x + texture2D(tArm, tp.xz).rgb * bw.y + texture2D(tArm, tp.xy).rgb * bw.z;
vec3 mac = texture2D(tAlb, tp.zy * 0.23 + tp.x * 0.11).rgb;
diffuseColor.rgb *= alb * mix(0.45, 1.0, arm.r) * clamp(0.55 + dot(mac, vec3(0.33)) * 4.5, 0.6, 1.35);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * arm.g;')
      .replace('#include <normal_fragment_maps>', `
vec3 nx = texture2D(tNrm, tp.zy).xyz * 2.0 - 1.0; vec3 ny = texture2D(tNrm, tp.xz).xyz * 2.0 - 1.0; vec3 nz = texture2D(tNrm, tp.xy).xyz * 2.0 - 1.0;
vec3 pert = vec3(0.0, nx.y, nx.x) * bw.x + vec3(ny.x, 0.0, ny.y) * bw.y + vec3(nz.x, nz.y, 0.0) * bw.z;
normal = normalize((viewMatrix * vec4(normalize(vRot * normalize(on + pert * 1.2)), 0.0)).xyz);`);
    else f = f.replace('#include <map_fragment>', `#include <map_fragment>
vec3 dn = abs(normalize(vON)); dn = pow(dn, vec3(4.0)); dn /= dn.x + dn.y + dn.z; vec3 dp = vOP * 0.28;
vec3 det = texture2D(tDet, dp.zy).rgb * dn.x + texture2D(tDet, dp.xz).rgb * dn.y + texture2D(tDet, dp.xy).rgb * dn.z;
diffuseColor.rgb *= clamp(det / 0.095, 0.45, 1.7) * 0.55 + 0.45;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
vec3 ex = texture2D(tDetN, dp.zy).xyz * 2.0 - 1.0; vec3 ey = texture2D(tDetN, dp.xz).xyz * 2.0 - 1.0; vec3 ez = texture2D(tDetN, dp.xy).xyz * 2.0 - 1.0;
vec3 dpert = vRot * (vec3(0.0, ex.y, ex.x) * dn.x + vec3(ey.x, 0.0, ey.y) * dn.y + vec3(ez.x, ez.y, 0.0) * dn.z);
normal = normalize(normal + mat3(viewMatrix) * dpert * 0.7);`);
    f = f.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= 1.0 - uChar * 0.8;');
    f = f.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
if (vGlow.r + vGlow.g + vGlow.b > 0.001) {
  vec3 gw = abs(normalize(vON)); gw /= gw.x + gw.y + gw.z; vec3 gp = vOP * 0.35;
  float lv = (texture2D(tLava, gp.zy).r * gw.x + texture2D(tLava, gp.xz).r * gw.y + texture2D(tLava, gp.xy).r * gw.z);
  totalEmissiveRadiance += vGlow.rgb * smoothstep(0.25, 1.0, lv) * 1.2;
}`);
    sh.fragmentShader = f;
  };
  return m;
}

/** Material for scanned rock (UVs of rockGeometry). */
export function rockMaterial(look: RockLook = {}, instanced = false) {
  const s = textures().scan;
  const m = new THREE.MeshStandardMaterial({ color: look.tint ?? 0xffffff, map: s.map, normalMap: s.normalMap, roughnessMap: s.arm, aoMap: s.arm, roughness: 1, metalness: 0 });
  return extend(m, look, instanced, null);
}
/** Triplanar material for fractured masonry or any custom mesh. */
export function stoneMaterial(look: RockLook = {}, instanced = false) {
  const m = new THREE.MeshStandardMaterial({ color: look.tint ?? 0xffffff, roughness: 1, metalness: 0 });
  return extend(m, look, instanced, textures()[look.surface ?? 'rock']);
}
const LOOKS: Record<string, RockLook> = { p: { surface: 'concrete', scale: 0.45, tint: 0xb4aea6 }, c: { surface: 'rock', scale: 0.18 }, m: { surface: 'rock', scale: 0.8 } };
const shared = new Map<string, THREE.MeshStandardMaterial>();
/** Standalone mesh for props and constructs. */
export function rockMesh(shape: RockShape, size: number | V3, variant = (Math.random() * 4) | 0) {
  const masonry = isMasonry(shape) || !scans.size;
  const key = !masonry ? 's' : shape === 'plate' || shape === 'roadslab' ? 'p' : shape === 'crag' ? 'c' : 'm';
  let mat = shared.get(key);
  if (!mat) { mat = key === 's' ? rockMaterial() : stoneMaterial(LOOKS[key]); shared.set(key, mat); }
  const mesh = new THREE.Mesh(rockGeometry(shape, variant), mat);
  if (typeof size === 'number') mesh.scale.setScalar(size); else mesh.scale.copy(size);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

// ---------- instancing ----------
export interface Rock {
  pos: V3; quat: THREE.Quaternion; scale: V3; vel: V3; spin: V3;
  glow: THREE.Color; glowAmt: number; tint: number;
  t: number; alive: boolean; seed: number;
  drive?: (r: Rock, dt: number) => boolean | void;
  kill(): void;
}
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), C = new THREE.Color(), Y = v3(0, 1, 0);

class RockPool {
  mesh: THREE.InstancedMesh; rocks: Rock[] = []; glow: THREE.InstancedBufferAttribute;
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, public cap: number, shadows: boolean) {
    const g = new THREE.BufferGeometry();
    g.index = geo.index; for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
    this.glow = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aGlow', this.glow);
    this.mesh = new THREE.InstancedMesh(g, mat, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, C.set(1, 1, 1));
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.visible = false;
    this.mesh.castShadow = shadows; this.mesh.receiveShadow = true;
  }
  add(): Rock {
    if (this.rocks.length >= this.cap) this.rocks.shift()!.alive = false;
    const r: Rock = { pos: v3(), quat: new THREE.Quaternion(), scale: v3(1, 1, 1), vel: v3(), spin: v3(), glow: new THREE.Color(1, 0.4, 0.1), glowAmt: 0, tint: rnd(0.8, 1.1), t: 0, alive: true, seed: Math.random(), kill() { r.alive = false; } };
    this.rocks.push(r); return r;
  }
  update(dt: number) {
    const rs = this.rocks; if (!rs.length && !this.mesh.count) return; let n = 0;
    for (let i = 0; i < rs.length; i++) {
      const r = rs[i];
      if (r.alive) { r.t += dt; if (r.drive && r.drive(r, dt) === false) r.alive = false; }
      if (!r.alive) continue;
      rs[n] = r;
      this.mesh.setMatrixAt(n, M.compose(r.pos, r.quat, r.scale));
      this.mesh.setColorAt(n, C.setRGB(r.tint, r.tint, r.tint));
      this.glow.setXYZW(n, r.glow.r * r.glowAmt, r.glow.g * r.glowAmt, r.glow.b * r.glowAmt, r.seed);
      n++;
    }
    rs.length = n; this.mesh.count = n; this.mesh.visible = n > 0;
    this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor!.needsUpdate = true; this.glow.needsUpdate = true;
  }
}

export interface EruptOpts { shape?: RockShape; height?: number; width?: number; dir?: V3; tilt?: number; hold?: number; rise?: number; sink?: number; glow?: Col; glowAmt?: number; yaw?: number; delay?: number; onEnd?: (p: V3) => void; tint?: number }
export interface DebrisOpts { dir?: V3; spread?: number; up?: number; life?: number; glow?: Col; glowAmt?: number; shape?: RockShape; radius?: number; trail?: number }

export class Rocks {
  group = new THREE.Group();
  private pools = new Map<string, RockPool[]>();
  private mats: THREE.Material[] = [];
  private byKey = new Map<string, THREE.Material>();
  /** Called along the path of trailing debris. */
  onTrail?: (r: Rock, s: number) => void;
  constructor(private q: number, private floorAt: (x: number, y: number, z: number) => number) { loadScans(); }
  private mat(shape: RockShape) {
    const key = shape === 'plate' || shape === 'roadslab' ? 'p' : shape === 'crag' ? 'c' : shape === 'block' || !scans.size ? 'm' : 's';
    let m = this.byKey.get(key);
    if (!m) { m = key === 's' ? rockMaterial({}, true) : stoneMaterial(LOOKS[key], true); this.byKey.set(key, m); this.mats.push(m); }
    return m;
  }
  private pool(shape: RockShape, low: boolean) {
    const key = `${shape}${low}${scans.size > 0}`;
    let ps = this.pools.get(key);
    if (!ps) {
      const nv = VARIANTS[shape].length;
      const total = (low || shape === 'chunk' ? 400 : shape === 'crag' || shape === 'roadslab' ? 320 : 90) * Math.max(0.5, this.q);
      const cap = Math.ceil(total / nv) + 4;
      ps = VARIANTS[shape].map((_, i) => { const p = new RockPool(rockGeometry(shape, i, low), this.mat(shape), cap, this.q >= 0.6 || !low && this.q > 0.4); this.group.add(p.mesh); return p; });
      this.pools.set(key, ps);
    }
    return ps[(Math.random() * ps.length) | 0];
  }
  /** Manually driven rock. */
  add(shape: RockShape, p: V3, size: number | V3, drive?: Rock['drive'], low = false): Rock {
    const s = typeof size === 'number' ? size : Math.max(size.x, size.y, size.z);
    const r = this.pool(shape, low || this.q < 0.5 || s < 0.45).add();
    r.pos.copy(p); if (typeof size === 'number') r.scale.setScalar(size); else r.scale.copy(size);
    r.quat.setFromEuler(E.set(rnd(0, 6.3), rnd(0, 6.3), rnd(0, 6.3)));
    r.drive = drive; return r;
  }
  debris(p: V3, count: number, speed: number, size = 0.25, o: DebrisOpts = {}) {
    const n = Math.max(1, Math.round(count * this.q));
    const floor = this.floorAt(p.x, p.y + 1, p.z);
    for (let i = 0; i < n; i++) {
      const s = size * (0.25 + Math.random() ** 2.5 * 1.5);
      const life = (o.life ?? 3) * rnd(0.7, 1.3);
      const r = this.add(o.shape ?? 'chunk', p, s, undefined, s < 0.6);
      const rad = o.radius ?? 0.5;
      r.pos.x += rnd(-rad, rad); r.pos.z += rnd(-rad, rad); r.pos.y = Math.max(r.pos.y, floor + s * 0.5);
      const a = rnd(0, 6.283), sp = speed * rnd(0.3, 1.1) * (1.2 - s / (size * 3)), spread = o.spread ?? 0.7;
      r.vel.set(Math.cos(a) * sp * spread, sp * (o.up ?? 1) * rnd(0.5, 1.2), Math.sin(a) * sp * spread);
      if (o.dir) r.vel.addScaledVector(o.dir, sp);
      const w = 8 / (0.5 + s * 3); r.spin.set(rnd(-w, w), rnd(-w, w), rnd(-w, w));
      if (o.glow !== undefined) { r.glow.copy(col(o.glow)); r.glowAmt = o.glowAmt ?? 2; }
      this.ballistic(r, floor, life, Math.random() < (o.trail ?? 0) ? s : 0);
    }
  }
  /** Hand an existing rock to simple ballistic physics. */
  ballistic(r: Rock, floor: number, life = 3, trail = 0) {
    let acc = 0;
    const s0 = r.scale.clone(), g0 = r.glowAmt, t0 = r.t, s = Math.max(s0.x, s0.y, s0.z) * 0.45;
    r.drive = (r, dt) => {
      const t = r.t - t0;
      r.vel.y -= 20 * dt; r.pos.addScaledVector(r.vel, dt);
      if (trail && t < 0.9 && r.vel.lengthSq() > 30) { acc += r.vel.length() * dt; const gap = 0.25 + trail * 1.5; if (acc > gap) { acc = 0; this.onTrail?.(r, trail); } }
      if (r.pos.y < floor + s) {
        r.pos.y = floor + s;
        if (r.vel.y < 0) { r.vel.y *= -0.28; r.vel.x *= 0.55; r.vel.z *= 0.55; r.spin.multiplyScalar(0.5); if (r.vel.y < 1.2) { r.vel.set(r.vel.x * 0.8, 0, r.vel.z * 0.8); r.spin.multiplyScalar(0.8); } }
      }
      r.quat.multiply(Q.setFromEuler(E.set(r.spin.x * dt, r.spin.y * dt, r.spin.z * dt)));
      r.glowAmt = g0 * clamp(1 - t / life);
      if (t > life - 0.6) r.scale.copy(s0).multiplyScalar(Math.max(0.001, (life - t) / 0.6));
      return t < life;
    };
  }
  /** Rock thrust out of the ground, holding, then sinking back (or ending via onEnd). */
  erupt(p: V3, o: EruptOpts = {}): Rock {
    const shape = o.shape ?? 'spike';
    const h = o.height ?? 3, w = o.width ?? h;
    const tall = shape === 'spike' || shape === 'pillar' || shape === 'crag';
    const sc = v3(w, h, w);
    const r = this.add(shape, p, sc);
    const tilt = o.tilt ?? 0.2;
    const up = o.dir ? o.dir.clone().normalize() : v3(rnd(-1, 1) * tilt, 1, rnd(-1, 1) * tilt).normalize();
    r.quat.setFromUnitVectors(Y, up).multiply(Q.setFromAxisAngle(Y, o.yaw ?? rnd(0, 6.283)));
    if (o.glow !== undefined) r.glow.copy(col(o.glow));
    if (o.tint) r.tint = o.tint;
    const g0 = o.glow !== undefined ? o.glowAmt ?? 1.5 : 0;
    const rise = o.rise ?? 0.22, hold = o.hold ?? 1.5, sink = o.sink ?? 0.7, delay = o.delay ?? 0;
    const base = p.clone();
    const half = shape === 'roadslab' ? 0.3 : shape === 'plate' ? 0.25 : shape === 'slab' ? 0.4 : 0.65;
    const ext = tall ? h : Math.max(h * half, w * (1 - up.y) + h * half);
    const depth = tall ? h * 1.05 : ext * 2.2, top = tall ? -h * 0.1 : ext * (shape === 'roadslab' ? 0.3 : 0.15);
    let ended = false;
    const place = (k: number) => r.pos.copy(base).addScaledVector(up, top - depth * (1 - k));
    r.scale.setScalar(0.0001);
    r.drive = (r) => {
      const t = r.t - delay;
      if (t < 0) return;
      r.scale.copy(sc);
      if (t < rise) { const k = t / rise; place(1 - (1 - k) ** 4 + Math.sin(k * Math.PI) * 0.03); }
      else if (t < rise + hold) place(1);
      else {
        if (!ended) { ended = true; if (o.onEnd) { o.onEnd(base.clone().addScaledVector(up, (tall ? h : ext) * 0.5)); return false; } }
        const k = (t - rise - hold) / sink; if (k >= 1) return false;
        place(1 - easeIn(k)); r.pos.x += Math.sin(t * 60) * 0.02 * w;
      }
      r.glowAmt = g0 * (1 - easeOut(t / (rise + Math.min(hold, 20) + 0.01)) * 0.7);
    };
    return r;
  }
  update(dt: number) { for (const ps of this.pools.values()) for (const p of ps) p.update(dt); }
  get count() { let n = 0; for (const ps of this.pools.values()) for (const p of ps) n += p.rocks.length; return n; }
  clear() { for (const ps of this.pools.values()) for (const p of ps) { p.rocks.forEach((r) => (r.alive = false)); p.update(0); } }
  dispose() { for (const ps of this.pools.values()) for (const p of ps) { p.mesh.geometry.dispose(); p.mesh.dispose(); } this.mats.forEach((m) => m.dispose()); this.group.removeFromParent(); }
}
