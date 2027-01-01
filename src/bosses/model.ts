import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { Quality } from '@/contracts';

export type V3 = [number, number, number];
/** A point given in model space as fractions of model height (x right, y up, z back), bound to a bone. */
/** `dir` projects the point outward onto the body surface. */
export interface SocketDef { bone: string; at?: V3; off?: V3; dir?: V3 }
export interface WeakDef extends SocketDef { r: number; label: string; mult?: number; hp?: number; phase?: number; /** Attack ids lost when broken. */ disables?: string[] }
export interface Look {
  tint?: V3; sat?: number; gain?: number; contrast?: number; rough?: number; sss?: V3;
  /** Color of the exposed tissue at weak points and its emission strength. */
  weakColor?: number; weakGlow?: number;
  /** Body-wide emissive fissures (0 = none). */
  fissure?: number; fissureMask?: 'all' | 'belly' | 'back';
  roughMin?: number;
  /** Patchy scarring and hair loss. */
  mange?: number;
  detail?: number; detailScale?: number; hue?: number; grime?: number; wet?: number; sssAmt?: number; metal?: number; normal?: number;
  /** Multiplier on upward-facing hide (countershading). */
  dorsal?: V3;
}
export interface ModelDef {
  file: string; height: number; yaw?: number; shift?: V3;
  /** Measure height from this clip's first frame. */
  bones: Record<string, string>;
  chains?: Record<string, string[]>;
  sockets: Record<string, SocketDef>;
  weak: WeakDef[];
  look: Look;
  /** Per-material tweaks by material name. */
  mats?: Record<string, { color?: number; emissive?: number; emissiveIntensity?: number; hide?: boolean; plain?: boolean; rough?: number }>;
  clipSpeed?: Record<string, number>;
  tentAngles?: number[];
  /** How much the body leans with the terrain, 0..1. */
  tilt?: number;
  /** Fraction of height the body sinks when wading. */
  wade?: number;
  /** Per-arm gain on procedural raises, for rigs whose rest pose already lifts an arm. */
  armGain?: [number, number];
}

const url = (f: string) => import.meta.env.BASE_URL + 'bosses/' + f;
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const cache = new Map<string, Promise<Prepared>>();
let detailTex: THREE.Texture | null = null;
let detailP: Promise<void> | null = null;

interface Prepared { contacts: { bone: string; p: THREE.Vector3; r: number }[]; lift: Record<string, number>; frames: Map<string, THREE.Matrix4>; cloud: Float32Array; gltf: GLTF; scale: number; offset: THREE.Vector3; yaw: number; box: THREE.Box3; def: ModelDef }

export function loadModel(def: ModelDef): Promise<Prepared> {
  let p = cache.get(def.file);
  if (!p) { p = prepare(def); cache.set(def.file, p); p.catch(() => cache.delete(def.file)); }
  return p;
}
export type ModelData = Prepared;

const san = (n: string) => THREE.PropertyBinding.sanitizeNodeName(n);

async function prepare(def: ModelDef): Promise<Prepared> {
  detailP ??= new THREE.TextureLoader().loadAsync(url('detail.webp')).then((t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; detailTex = t; });
  const [gltf] = await Promise.all([loader.loadAsync(url(def.file + '.glb')), detailP]);
  const scene = gltf.scene; const yaw = def.yaw ?? Math.PI;
  const holder = new THREE.Group(); holder.rotation.y = yaw; holder.add(scene);
  const mixer = new THREE.AnimationMixer(scene);
  const idle = gltf.animations.find((a) => a.name === 'idle');
  const saved: [THREE.Object3D, THREE.Vector3, THREE.Quaternion, THREE.Vector3][] = [];
  scene.traverse((o) => saved.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
  if (idle) { mixer.clipAction(idle).play(); mixer.update(0.01); }
  holder.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = []; scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
  const v = new THREE.Vector3(); const box = new THREE.Box3();
  const posed = meshes.map((m) => {
    const n = m.geometry.attributes.position.count; const arr = new Float32Array(n * 3);
    if ((m as THREE.SkinnedMesh).isSkinnedMesh) (m as THREE.SkinnedMesh).skeleton.update();
    for (let i = 0; i < n; i++) { m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld); v.toArray(arr, i * 3); box.expandByPoint(v); }
    return arr;
  });
  const scale = def.height / (box.max.y - box.min.y);
  const c = box.getCenter(new THREE.Vector3());
  const sh = def.shift ?? [0, 0, 0];
  const offset = new THREE.Vector3(-c.x * scale + sh[0] * def.height, -box.min.y * scale + (sh[1] - 0.008) * def.height, -c.z * scale + sh[2] * def.height);
  meshes.forEach((m, k) => {
    const a = posed[k]; for (let i = 0; i < a.length; i += 3) { a[i] = (a[i] * scale + offset.x) / def.height; a[i + 1] = (a[i + 1] * scale + offset.y) / def.height; a[i + 2] = (a[i + 2] * scale + offset.z) / def.height; }
    m.geometry.setAttribute('aRest', new THREE.BufferAttribute(a, 3));
  });
  bakeRest(meshes, posed);
  // remember posed bone frames for socket placement
  const frames = new Map<string, THREE.Matrix4>();
  const toModel = new THREE.Matrix4().makeScale(scale, scale, scale).setPosition(offset);
  scene.traverse((o) => { if (o.name) frames.set(o.name, o.matrixWorld.clone().premultiply(toModel)); });
  // ground contacts: cluster the lowest vertices and bind each cluster to its dominant bone
  const contacts: Prepared['contacts'] = []; const cl: { c: THREE.Vector3; n: number; bone: string; ext: number }[] = [];
  meshes.forEach((m, k) => {
    const sm = m as THREE.SkinnedMesh; if (!sm.isSkinnedMesh) return; const a = posed[k], si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
    for (let i = 0; i < a.length; i += 9) {
      if (a[i + 1] > 0.035) continue; let best = cl.find((q) => Math.hypot(q.c.x - a[i], q.c.z - a[i + 2]) < 0.12);
      if (!best) { if (cl.length > 9) continue; let bi = 0; for (let j = 1; j < 4; j++) if (sw.getComponent(i / 3, j) > sw.getComponent(i / 3, bi)) bi = j; best = { c: new THREE.Vector3(a[i], 0, a[i + 2]), n: 0, bone: sm.skeleton.bones[si.getComponent(i / 3, bi)].name, ext: 0.03 }; cl.push(best); }
      best.ext = Math.max(best.ext, Math.hypot(best.c.x - a[i], best.c.z - a[i + 2])); best.n++; best.c.x += (a[i] - best.c.x) / best.n; best.c.z += (a[i + 2] - best.c.z) / best.n;
    }
  });
  for (const q of cl) if (q.n > 3) contacts.push({ bone: q.bone, p: q.c.multiplyScalar(def.height), r: (q.ext * 1.6 + 0.03) * def.height });
  // per-clip grounding so locomotion clips authored at another height still touch the floor
  const lift: Record<string, number> = {};
  for (const clip of gltf.animations) {
    if (!['walk', 'run'].includes(clip.name)) continue;
    mixer.stopAllAction(); const act = mixer.clipAction(clip); act.reset().play(); let lo = 1e9;
    for (let f = 0; f < 6; f++) {
      act.time = (clip.duration * f) / 6; mixer.update(0); holder.updateMatrixWorld(true);
      for (const m of meshes) { const n = m.geometry.attributes.position.count, st = Math.max(1, Math.floor(n / 2500)); for (let i = 0; i < n; i += st) lo = Math.min(lo, m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).y); }
    }
    lift[clip.name] = -(lo - box.min.y) * scale;
  }
  mixer.stopAllAction(); mixer.uncacheRoot(scene);
  for (const [o, p, q, s] of saved) { o.position.copy(p); o.quaternion.copy(q); o.scale.copy(s); }
  holder.remove(scene);
  box.min.multiplyScalar(scale).add(offset); box.max.multiplyScalar(scale).add(offset);
  const total = posed.reduce((n, a) => n + a.length / 3, 0); const stride = Math.max(1, Math.floor(total / 12000));
  const cloud: number[] = []; for (const a of posed) for (let i = 0; i < a.length; i += 3 * stride) cloud.push(a[i], a[i + 1], a[i + 2]);
  return { contacts, lift, gltf, scale, offset, yaw, box, def, frames, cloud: new Float32Array(cloud) };
}

export interface SkinUniforms {
  uTime: { value: number }; uGlow: { value: THREE.Color }; uGlowAmt: { value: number }; uFlash: { value: THREE.Color };
  uDissolve: { value: number }; uOpacity: { value: number }; uRage: { value: number }; uWound: { value: number };
  uWeak: { value: THREE.Vector4[] }; uWeakAmt: { value: number[] };
  [k: string]: { value: any };
}

function skinMaterial(src: THREE.MeshStandardMaterial, u: SkinUniforms, look: Look, quality: Quality) {
  const lo = quality === 'low';
  let m: THREE.MeshStandardMaterial;
  if (!lo && (look.wet ?? 0) > 0) {
    const pm = new THREE.MeshPhysicalMaterial(); THREE.MeshStandardMaterial.prototype.copy.call(pm, src);
    (pm as any).defines = { STANDARD: '', PHYSICAL: '' }; pm.clearcoat = look.wet!; pm.clearcoatRoughness = 0.25; m = pm;
  } else m = src.clone();
  if (look.rough !== undefined) m.roughness = look.rough;
  m.metalness = Math.min(m.metalness, look.metal ?? 0.3);
  m.normalScale.multiplyScalar(look.normal ?? 1.15);
  m.customProgramCacheKey = () => 'bossSkin4' + (lo ? 'L' : 'H');
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aRest; attribute vec4 aRestN; varying vec3 vRest; varying vec4 vRestN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = aRest; vRestN = aRestN;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D uDetail; uniform float uTime, uGlowAmt, uDissolve, uOpacity, uRage, uWound, uSat, uGain, uContrast, uFissure, uWeakGlow, uDetailAmt, uMask, uBump, uHue, uGrime, uDScale, uSssAmt, uAura, uRoughMin, uMange;
uniform vec3 uFill, uGlow, uFlash, uSss, uTint, uStatus, uDorsal; uniform vec4 uWeak[4]; uniform float uWeakAmt[4]; varying vec3 vRest; varying vec4 vRestN;
vec4 tri(vec3 p, vec3 w){ return texture2D(uDetail, p.zy)*w.x + texture2D(uDetail, p.xz)*w.y + texture2D(uDetail, p.xy)*w.z; }
vec3 hueRot(vec3 c, float a){ const vec3 k = vec3(0.57735); float s = sin(a), co = cos(a); return c*co + cross(k, c)*s + k*dot(k, c)*(1.0-co); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
vec3 rn = normalize(vRestN.xyz); vec3 bw = pow(abs(rn) + 0.001, vec3(4.0)); bw /= bw.x + bw.y + bw.z;
float occ = mix(0.4, 1.0, vRestN.w);
vec4 dMac = tri(vRest*1.1, bw); vec4 dMid = tri(vRest*3.1, bw);
${lo ? 'vec4 dFine = dMid;' : 'vec4 dFine = tri(vRest*uDScale, bw);'}
float edgeGlow = 0.0;
if (uDissolve > 0.0) { float dn = dMac.b*0.65 + dMid.r*0.35; float th = uDissolve*1.1 - 0.05; if (dn < th) discard; edgeGlow = 1.0 - smoothstep(0.0, 0.05, dn - th); }
if (uOpacity < 0.999) { if (fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > uOpacity) discard; }
vec3 col = diffuseColor.rgb; if (uHue != 0.0) { col = max(hueRot(col, uHue), 0.0); col.b = min(col.b, col.g); }
float lum = dot(col, vec3(0.3, 0.59, 0.11));
col = max(mix(vec3(lum), col, uSat), 0.0) * uTint * uGain;
col = pow(col, vec3(uContrast));
col *= mix(vec3(0.93, 0.98, 1.05), vec3(1.07, 0.99, 0.91), dMac.b) * mix(1.0, 0.88 + 0.24*dFine.r, uDetailAmt);
col *= mix(vec3(1.0), uDorsal, smoothstep(0.1, 0.8, rn.y + (dMac.b-0.5)*0.5));
col = mix(col, col*vec3(0.8, 0.7, 0.66), (1.0-vRestN.w)*0.5);
float grime = (1.0 - smoothstep(0.0, 0.25, vRest.y + (dMid.b-0.5)*0.15)) * uGrime;
col = mix(col, vec3(0.09, 0.075, 0.06)*(0.6+dFine.r), grime*0.55);
float mange = uMange > 0.0 ? smoothstep(0.78 - uMange*0.15, 0.9 - uMange*0.15, dMid.b*0.55 + dMac.b*0.55 + (dFine.r-0.5)*0.25) : 0.0;
col = mix(col, mix(col, vec3(0.16, 0.10, 0.085), 0.7)*(0.6 + dFine.r*0.8), mange*0.7);
float wk = 0.0; float wring = 0.0;
for (int i = 0; i < 4; i++) { if (uWeakAmt[i] <= 0.0) continue; float d = length(vRest - uWeak[i].xyz) / uWeak[i].w + (dMid.b - 0.5)*0.8 + (dMid.r - 0.5)*0.3;
  wk = max(wk, (1.0 - smoothstep(0.1, 0.75, d)) * uWeakAmt[i]); wring = max(wring, (1.0 - smoothstep(0.7, 1.5, d)) * min(uWeakAmt[i], 1.0)); }
float tex = clamp(lum*4.0, 0.15, 1.2);
col = mix(col, col*vec3(0.7, 0.45, 0.42), wring*0.6);
col = mix(col, mix(vec3(0.16, 0.02, 0.015), uGlow*0.25, 0.35)*(0.5 + tex*0.6) * (0.6 + 0.8*dFine.r), clamp(wk, 0.0, 1.0)*0.7);
float wound = smoothstep(0.62, 0.8, dMid.b*0.7 + dMac.b*0.5 - 0.1) * uWound;
col = mix(col, vec3(0.09, 0.012, 0.01), wound*0.8);
vec3 sEmis = vec3(0.0); float rAdd = (dMid.b - 0.5)*0.15 + (0.5-dFine.r)*0.2*uDetailAmt + grime*0.2;
if (uStatus.x > 0.0) { vec4 fm = tri(vRest*2.5 - vec3(0.0, uTime*0.5, 0.0), bw); col = mix(col, vec3(0.02,0.017,0.015), smoothstep(0.5, 0.8, fm.b)*uStatus.x*0.5); sEmis += vec3(2.5, 0.7, 0.1)*smoothstep(0.7, 1.05, fm.g + fm.b*0.4)*uStatus.x; }
if (uStatus.y > 0.0) { float fz = smoothstep(0.7 - uStatus.y*0.5, 1.0 - uStatus.y*0.4, dMid.b*0.6 + dFine.r*0.2 + (rn.y*0.5+0.5)*0.4); col = mix(col, vec3(0.6, 0.72, 0.85)*(0.6+lum), fz*0.8); rAdd -= fz*0.3; }
if (uStatus.z > 0.0) { float tk = floor(uTime*18.0); float fl = step(0.4, fract(sin(tk*12.9898)*43758.5)); sEmis += vec3(0.5, 0.9, 2.0)*smoothstep(0.6, 1.0, tri(vRest*2.0 + tk*0.37, bw).g)*uStatus.z*fl; }
diffuseColor.rgb = col;`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = clamp(mix(uRoughMin, 1.0, roughnessFactor) + rAdd, 0.1, 1.0); roughnessFactor = mix(roughnessFactor, 0.25, clamp(wk + wound*0.6, 0.0, 1.0));`)
      .replace('#include <normal_fragment_maps>', lo ? '#include <normal_fragment_maps>' : `#include <normal_fragment_maps>
{ vec3 sp = -vViewPosition; vec3 sx = dFdx(sp), sy = dFdy(sp); vec3 r1 = cross(sy, normal), r2 = cross(normal, sx); float det = dot(sx, r1);
  float h = dFine.r; vec3 g = sign(det)*(dFdx(h)*r1 + dFdy(h)*r2); float fade = 1.0 - smoothstep(0.02, 0.08, length(dFdx(vRest))*uDScale);
  normal = normalize(abs(det)*normal - uBump*uDetailAmt*(1.0 + wk*2.0)*fade*g); }`)
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= smoothstep(0.3, 0.7, dMac.b + 0.1 + wk);\n#endif')
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
{ vec3 vd = normalize(vViewPosition); float fr = pow(1.0 - saturate(dot(normal, vd)), 3.0);
  reflectedLight.indirectDiffuse *= occ; reflectedLight.indirectSpecular *= occ*occ; reflectedLight.directDiffuse *= mix(0.7, 1.0, occ); reflectedLight.directSpecular *= occ;
  // soft fill so a boss stays readable in deep shade
  reflectedLight.indirectDiffuse += col*uFill*occ*(0.35 + 0.65*saturate(dot(normal, normalize(vec3(0.4, 0.6, 0.7)))) + fr*0.6);
  #ifdef USE_CLEARCOAT
  clearcoatSpecularIndirect *= occ; clearcoatSpecularDirect *= occ;
  #endif
  #if NUM_DIR_LIGHTS > 0
  { vec3 Ld = directionalLights[0].direction; float nl = dot(nonPerturbedNormal, Ld);
    float wrap = saturate((nl + 0.5)/1.5) - saturate(nl); float back = pow(saturate(dot(vd, -normalize(Ld + nonPerturbedNormal*0.5))), 4.0);
    reflectedLight.directDiffuse += directionalLights[0].color*uSss*(col + 0.02)*(wrap*0.5*occ + back*0.5*vRestN.w)*uSssAmt; }
  #endif
  float pulse = 0.7 + 0.3*sin(uTime*4.0); float veins = smoothstep(0.25, 0.9, dMid.g);
  totalEmissiveRadiance += uGlow * (wk*wk*(0.04 + 0.45*smoothstep(0.45, 0.9, dFine.r)*(0.5+tex*0.5)) + wring*veins*1.1) * uWeakGlow * uGlowAmt * pulse;
  float fm = uMask < 0.5 ? 1.0 : uMask < 1.5 ? (1.0 - smoothstep(-0.3, 0.4, rn.y)) : smoothstep(0.55, 0.8, dMac.b);
  float crev = 1.0 - smoothstep(0.01, 0.12, lum);
  totalEmissiveRadiance += uGlow * veins * fm * uFissure * (1.0 + uRage*1.5) * (0.4 + crev) * (0.75 + 0.25*sin(uTime*2.0 + dMac.b*8.0)) * uGlowAmt;
  totalEmissiveRadiance += sEmis + uGlow*uAura*(fr*0.7 + veins*0.25) + uFlash*(0.06 + fr*0.8) + uGlow*edgeGlow*4.0; }`);
  };
  return m;
}

/** Coarse ambient occlusion per vertex from a voxelized point cloud (units of model height). */
function bakeRest(meshes: THREE.Mesh[], posed: Float32Array[]) {
  const N = 48; const lo = new THREE.Vector3(1e9, 1e9, 1e9), hi = new THREE.Vector3(-1e9, -1e9, -1e9);
  for (const a of posed) for (let i = 0; i < a.length; i += 3) { lo.x = Math.min(lo.x, a[i]); lo.y = Math.min(lo.y, a[i + 1]); lo.z = Math.min(lo.z, a[i + 2]); hi.x = Math.max(hi.x, a[i]); hi.y = Math.max(hi.y, a[i + 1]); hi.z = Math.max(hi.z, a[i + 2]); }
  const ext = Math.max(hi.x - lo.x, hi.y - lo.y, hi.z - lo.z) * 1.3; const c = ext / N; lo.subScalar(ext * 0.11);
  let G = new Float32Array(N * N * N); const id = (x: number, y: number, z: number) => { const i = (x - lo.x) / c | 0, j = (y - lo.y) / c | 0, k = (z - lo.z) / c | 0; return i < 0 || j < 0 || k < 0 || i >= N || j >= N || k >= N ? -1 : i + N * (j + N * k); };
  for (const a of posed) for (let i = 0; i < a.length; i += 3) G[id(a[i], a[i + 1], a[i + 2])] = 1;
  for (let pass = 0; pass < 2; pass++) { const H = new Float32Array(G.length); for (let k = 1; k < N - 1; k++) for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) { const q = i + N * (j + N * k); H[q] = (G[q] * 2 + G[q - 1] + G[q + 1] + G[q - N] + G[q + N] + G[q - N * N] + G[q + N * N]) / 8; } G = H; }
  const at = (x: number, y: number, z: number) => { const q = id(x, y, z); return q < 0 ? 0 : G[q]; };
  meshes.forEach((m, mi) => {
    const a = posed[mi], n = a.length / 3, out = new Float32Array(n * 4), idx = m.geometry.index;
    const tri = idx ? idx.count : n;
    for (let t = 0; t < tri; t += 3) {
      const i0 = (idx ? idx.getX(t) : t) * 3, i1 = (idx ? idx.getX(t + 1) : t + 1) * 3, i2 = (idx ? idx.getX(t + 2) : t + 2) * 3;
      const ux = a[i1] - a[i0], uy = a[i1 + 1] - a[i0 + 1], uz = a[i1 + 2] - a[i0 + 2], vx = a[i2] - a[i0], vy = a[i2 + 1] - a[i0 + 1], vz = a[i2 + 2] - a[i0 + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const i of [i0, i1, i2]) { const o = (i / 3) * 4; out[o] += nx; out[o + 1] += ny; out[o + 2] += nz; }
    }
    for (let i = 0; i < n; i++) {
      const o = i * 4; const l = Math.hypot(out[o], out[o + 1], out[o + 2]) || 1; const nx = (out[o] /= l), ny = (out[o + 1] /= l), nz = (out[o + 2] /= l);
      const x = a[i * 3], y = a[i * 3 + 1], z = a[i * 3 + 2];
      const d = at(x + nx * c * 2, y + ny * c * 2, z + nz * c * 2) * 0.6 + at(x + nx * c * 5, y + ny * c * 5, z + nz * c * 5) * 0.6 + at(x, y + c * 6, z) * 0.3;
      out[o + 3] = THREE.MathUtils.clamp(1.1 - d * 1.3, 0, 1);
    }
    m.geometry.setAttribute('aRestN', new THREE.BufferAttribute(out, 4));
  });
}

/** Outermost surface point near the ray from p along d (units of height). */
export function surface(c: Float32Array, p: THREE.Vector3, d: THREE.Vector3, reach = 0.45) {
  for (const tol of [0.03, 0.06, 0.12]) {
    let best = -1, bi = -1;
    for (let i = 0; i < c.length; i += 3) {
      const x = c[i] - p.x, y = c[i + 1] - p.y, z = c[i + 2] - p.z; const t = x * d.x + y * d.y + z * d.z;
      if (t < -0.05 || t > reach || t < best) continue;
      if (x * x + y * y + z * z - t * t < tol * tol) { best = t; bi = i; }
    }
    if (bi >= 0) return new THREE.Vector3(c[bi], c[bi + 1], c[bi + 2]);
  }
  return p.clone();
}

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _m = new THREE.Matrix4();

interface Driven { bone: THREE.Object3D; pq: THREE.Quaternion; pqi: THREE.Quaternion; base: THREE.Quaternion; basePos: THREE.Vector3; acc: THREE.Quaternion; touched: boolean }

export class Rig {
  root = new THREE.Group();
  body = new THREE.Group();
  model: THREE.Object3D; holder: THREE.Group;
  mixer: THREE.AnimationMixer;
  actions = new Map<string, THREE.AnimationAction>();
  driven = new Map<string, Driven>();
  chains = new Map<string, string[]>();
  sockets = new Map<string, THREE.Object3D>();
  feet: { o: THREE.Object3D; r: number }[] = [];
  meshes: THREE.Mesh[] = [];
  u: SkinUniforms;
  current = '';
  def: ModelDef;
  private hipsInv = new THREE.Matrix3();

  constructor(public data: Prepared, glow: THREE.ColorRepresentation, quality: Quality) {
    const def = (this.def = data.def); const L = def.look; const frames = data.frames;
    this.model = cloneSkinned(data.gltf.scene);
    const holder = new THREE.Group(); holder.rotation.y = data.yaw; holder.scale.setScalar(data.scale); holder.position.copy(data.offset);
    holder.add(this.model); this.body.add(holder); this.holder = holder; this.root.add(this.body);
    this.u = {
      uTime: { value: 0 }, uGlow: { value: new THREE.Color(L.weakColor ?? glow) }, uGlowAmt: { value: 1 }, uFlash: { value: new THREE.Color(0, 0, 0) },
      uDissolve: { value: 0 }, uOpacity: { value: 1 }, uRage: { value: 0 }, uWound: { value: 0 },
      uWeak: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, -100, 0, 1)) }, uWeakAmt: { value: [1, 1, 1, 1] },
      uDetail: { value: detailTex }, uSss: { value: new THREE.Vector3(...(L.sss ?? [1, 0.35, 0.22])) }, uSssAmt: { value: L.sssAmt ?? 0.6 }, uHue: { value: L.hue ?? 0 }, uGrime: { value: L.grime ?? 0.5 }, uDScale: { value: L.detailScale ?? 12 }, uAura: { value: 0 }, uFill: { value: new THREE.Color(0, 0, 0) }, uRoughMin: { value: L.roughMin ?? 0.3 }, uMange: { value: L.mange ?? 0 }, uStatus: { value: new THREE.Vector3() }, uDorsal: { value: new THREE.Vector3(...(L.dorsal ?? [1, 1, 1])) }, uTint: { value: new THREE.Vector3(...(L.tint ?? [1, 1, 1])) },
      uSat: { value: L.sat ?? 1 }, uGain: { value: L.gain ?? 1 }, uContrast: { value: L.contrast ?? 1 }, uFissure: { value: L.fissure ?? 0 },
      uWeakGlow: { value: L.weakGlow ?? 1.5 }, uDetailAmt: { value: L.detail ?? 0.6 }, uBump: { value: (def.height * 0.02) / (L.detailScale ?? 12) },
      uMask: { value: L.fissureMask === 'belly' ? 1 : L.fissureMask === 'back' ? 2 : 0 },
    };
    const byName = new Map<string, THREE.Object3D>();
    this.model.traverse((o) => {
      byName.set(o.name, o);
      const mesh = o as THREE.Mesh; if (!mesh.isMesh) return;
      const src = mesh.material as THREE.MeshStandardMaterial; const tw = def.mats?.[src.name];
      if (tw?.hide) { mesh.visible = false; return; }
      const plain = tw?.plain || src.transparent || !src.map;
      const m = plain ? src.clone() : skinMaterial(src, this.u, L, quality);
      if (tw?.color !== undefined) m.color.set(tw.color);
      if (tw?.emissive !== undefined) { m.emissive.set(tw.emissive); m.emissiveIntensity = tw.emissiveIntensity ?? 1; }
      if (tw?.rough !== undefined) m.roughness = tw.rough;
      mesh.material = m; mesh.castShadow = !src.transparent; mesh.receiveShadow = quality !== 'low'; mesh.frustumCulled = false;
      this.meshes.push(mesh);
    });
    const find = (n: string) => { const o = byName.get(san(def.bones[n] ?? n)); if (!o) console.warn(`boss ${def.file}: missing bone ${n}`); return o; };
    const drive = (key: string, n: string) => {
      const b = find(n); if (!b) return;
      const pf = frames.get(b.parent!.name) ?? new THREE.Matrix4().makeRotationY(data.yaw);
      const pq = new THREE.Quaternion(); pf.decompose(new THREE.Vector3(), pq, new THREE.Vector3());
      this.driven.set(key, { bone: b, pq, pqi: pq.clone().invert(), base: b.quaternion.clone(), basePos: b.position.clone(), acc: new THREE.Quaternion(), touched: false });
      if (key === 'hips') this.hipsInv.setFromMatrix4(_m.copy(pf).invert());
    };
    for (const k of Object.keys(def.bones)) drive(k, k);
    for (const [k, list] of Object.entries(def.chains ?? {})) { const keys = list.map((n, i) => { drive(k + i, n); return k + i; }); this.chains.set(k, keys); }
    const H = def.height;
    const place = (name: string, s: SocketDef) => {
      const b = find(s.bone); if (!b) return new THREE.Vector3();
      const f = frames.get(b.name)!; const p = s.at ? new THREE.Vector3(...s.at).multiplyScalar(H) : new THREE.Vector3().setFromMatrixPosition(f);
      if (s.off) p.add(_v.set(...s.off).multiplyScalar(H));
      if (s.dir) p.copy(surface(data.cloud, p.divideScalar(H), new THREE.Vector3(...s.dir).normalize())).multiplyScalar(H);
      const o = new THREE.Object3D(); o.position.copy(p).applyMatrix4(_m.copy(f).invert()); b.add(o); this.sockets.set(name, o); return p;
    };
    for (const [k, s] of Object.entries(def.sockets)) place(k, s);
    def.weak.forEach((w, i) => { const p = place('weak' + i, w); this.u.uWeak.value[i].set(p.x / H, p.y / H, p.z / H, w.r); });

    for (const c of data.contacts) { const b = byName.get(c.bone), f = frames.get(c.bone); if (!b || !f) continue; const o = new THREE.Object3D(); o.position.copy(c.p).applyMatrix4(_m.copy(f).invert()); b.add(o); this.feet.push({ o, r: c.r }); }
    this.mixer = new THREE.AnimationMixer(this.model);
    for (const c of data.gltf.animations) this.actions.set(c.name, this.mixer.clipAction(c));
    this.play('idle', 0);
  }

  has(clip: string) { return this.actions.has(clip); }
  clipLength(clip: string) { return this.actions.get(clip)?.getClip().duration ?? 1; }
  /** Crossfade to a clip. `dur` stretches a one-shot to that many seconds. */
  play(clip: string, fade = 0.3, o: { once?: boolean; dur?: number; speed?: number; from?: number } = {}) {
    const a = this.actions.get(clip); if (!a) return false;
    const speed = o.dur ? (a.getClip().duration - (o.from ?? 0)) / o.dur : (o.speed ?? 1) * (this.def.clipSpeed?.[clip] ?? 1);
    if (this.current === clip && !o.once) { a.timeScale = speed; return true; }
    const prev = this.actions.get(this.current);
    a.reset(); a.setLoop(o.once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity); a.clampWhenFinished = !!o.once; a.timeScale = speed; a.time = o.from ?? 0;
    a.enabled = true; a.setEffectiveWeight(1); a.play();
    if (prev && prev !== a) { if (fade > 0) a.crossFadeFrom(prev, fade, false); else prev.stop(); }
    this.current = clip; return true;
  }
  /** Accumulate a model-space rotation (radians) for this frame. +x tips the top back (front end up), +y turns left, +z lifts the right side. */
  rot(key: string, x: number, y: number, z: number) {
    const d = this.driven.get(key); if (!d || (x === 0 && y === 0 && z === 0)) return;
    _q.setFromEuler(_e.set(x, y, z, 'YXZ')); d.acc.premultiply(_q); d.touched = true;
  }
  rotChain(chain: string, x: number, y: number, z: number) {
    const c = this.chains.get(chain); if (!c) return; const n = c.length; for (const k of c) this.rot(k, x / n, y / n, z / n);
  }
  /** Offset the hips in model-space meters for this frame. */
  move(x: number, y: number, z: number) { this.pending.set(x, y, z); }
  private pending = new THREE.Vector3();

  update(dt: number) {
    for (const d of this.driven.values()) { d.bone.quaternion.copy(d.base); d.bone.position.copy(d.basePos); }
    this.mixer.update(dt);
    for (const [k, d] of this.driven) {
      d.base.copy(d.bone.quaternion); d.basePos.copy(d.bone.position);
      if (d.touched) { _q2.copy(d.pqi).multiply(d.acc).multiply(d.pq); d.bone.quaternion.premultiply(_q2); d.acc.identity(); d.touched = false; }
      if (k === 'hips') d.bone.position.add(_v.copy(this.pending).applyMatrix3(this.hipsInv));
    }
    this.pending.set(0, 0, 0);
    const ly = this.data.offset.y + (this.data.lift[this.current] ?? 0); this.holder.position.y += (ly - this.holder.position.y) * Math.min(1, dt * 8);
    this.u.uTime.value += dt;
  }
  world(n: string, out = new THREE.Vector3()) {
    const o = this.sockets.get(n) ?? this.driven.get(n)?.bone ?? this.sockets.get('core') ?? this.root;
    o.updateWorldMatrix(true, false); return out.setFromMatrixPosition(o.matrixWorld);
  }
  /** Attach an object to a bone, given its transform in model space at the reference pose. */
  attach(key: string, obj: THREE.Object3D) {
    const b = this.driven.get(key)?.bone ?? this.model.getObjectByName(san(key)); if (!b) return;
    const f = this.data.frames.get(b.name)!;
    obj.updateMatrix(); _m.copy(f).invert().multiply(obj.matrix); _m.decompose(obj.position, obj.quaternion, obj.scale); b.add(obj);
  }
  dispose() {
    this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.model);
    for (const m of this.meshes) { (m.material as THREE.Material).dispose(); (m as THREE.SkinnedMesh).skeleton?.dispose(); }
    this.root.removeFromParent();
  }
}
