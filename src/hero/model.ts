import * as THREE from 'three';
import type { Quality } from '@/contracts';
import { NOISE } from './glsl';

type Span = [number, number];
interface MeshDef {
  name: string; mat: string; form: 'civ' | 'hero'; count: number;
  pos: Span; nrm: Span; uv: Span; si: Span; sw: Span; idx: Span; i32: boolean;
}
export interface BoneDef { name: string; parent: number; head: number[]; tail: number[] }
interface Header { height: number; bones: BoneDef[]; meshes: MeshDef[]; canon: number[][] }

export interface HeroUniforms {
  uTime: { value: number };
  uGlow: { value: THREE.Color };
  uGlow2: { value: THREE.Color };
  uMastery: { value: number };
  uPulse: { value: number };
  uForm: { value: number }; // 0 civilian .. 1 hero
  uEdge: { value: THREE.Color };
  uCharge: { value: number };
  uFlash: { value: THREE.Color };
  uRim: { value: THREE.Color };
  uRimAmt: { value: number };
  uOpacity: { value: number };
  uTint: { value: THREE.Color };
  uTintAmt: { value: number };
  uStyle: { value: number };
}

export interface HeroModel {
  root: THREE.Group;
  bones: THREE.Bone[];
  bone: Record<string, THREE.Bone>;
  defs: BoneDef[];
  skeleton: THREE.Skeleton;
  meshes: THREE.SkinnedMesh[];
  civ: THREE.SkinnedMesh[];
  hero: THREE.SkinnedMesh[];
  materials: THREE.MeshStandardMaterial[];
  u: HeroUniforms;
  height: number;
  canon: THREE.Quaternion[];
  dispose(): void;
}

const BASE = import.meta.env.BASE_URL + 'hero/';

function loadTex(loader: THREE.TextureLoader, file: string, srgb: boolean, aniso: number) {
  return loader.loadAsync(BASE + file).then((t) => {
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = aniso;
    return t;
  });
}

interface PatchOpts { hero: boolean; suit?: boolean; skin?: boolean; glow?: THREE.Texture; mask?: THREE.Texture; detail?: THREE.Texture; detailScale?: number }

function patch(mat: THREE.MeshStandardMaterial, u: HeroUniforms, o: PatchOpts) {
  mat.customProgramCacheKey = () => `hero-${o.hero ? 1 : 0}${o.suit ? 1 : 0}${o.skin ? 1 : 0}`;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    if (o.suit) Object.assign(sh.uniforms, { uGlowMap: { value: o.glow }, uMask: { value: o.mask }, uDetail: { value: o.detail }, uDetailScale: { value: o.detailScale ?? 30 } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;');
    let f = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vRest;
uniform float uTime, uMastery, uPulse, uForm, uCharge, uRimAmt, uOpacity, uTintAmt, uStyle;
uniform vec3 uGlow, uGlow2, uEdge, uFlash, uRim, uTint;
${o.suit ? `uniform sampler2D uGlowMap, uMask, uDetail; uniform float uDetailScale;
vec4 hTile(vec2 uv, vec2 cell, vec2 dx, vec2 dy){ return textureGrad(uDetail, (fract(uv) * 0.98 + 0.01) * 0.5 + cell, dx * 0.5, dy * 0.5); }` : ''}
${NOISE}`);
    f = f.replace('#include <map_fragment>', `#include <map_fragment>
float hEdgeGlow = 0.0; float hBurn = 0.0;
if (uForm > 0.001 && uForm < 0.999) {
  // The suit grows outward from the chest core along branching, noise-eroded fronts.
  vec3 rp = vRest - vec3(0.0, 1.42, -0.12);
  float dist = length(rp * vec3(1.0, 0.75, 1.0)) / 1.25;
  float nz = hFbm(vRest * 11.0);
  float fine = hNoise(vRest * 70.0);
  float field = dist * 0.8 + nz * 0.3 + fine * 0.03;
  float e = (uForm * 1.25 - 0.08) - field;
  ${o.hero ? 'if (e < 0.0) discard;' : 'if (e > 0.0) discard;'}
  hEdgeGlow = exp(-abs(e) * ${o.hero ? '28.0' : '45.0'});
  hBurn = 1.0 - smoothstep(0.0, ${o.hero ? '0.22' : '0.12'}, abs(e));
  ${o.hero ? `float fil = smoothstep(0.03, 0.0, abs(hNoise(vRest * 26.0) - 0.5));
  hEdgeGlow += fil * hBurn * 0.8;` : 'diffuseColor.rgb *= 1.0 - 0.8 * hBurn;'}
}
if (uOpacity < 0.999) {
  float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  if (ign > uOpacity) discard;
}
${o.suit ? `vec3 gm = texture2D(uGlowMap, vMapUv).rgb;
vec3 mk = texture2D(uMask, vMapUv).rgb;
vec4 det;
{
  vec2 duv = vMapUv * uDetailScale; vec2 dx = dFdx(duv), dy = dFdy(duv);
  // atlas rows are flipped on load: weave (0,.5) knit (.5,.5) leather (0,0) hard (.5,0)
  if (mk.b > 0.5) det = hTile(duv * 0.35, vec2(0.5, 0.0), dx * 0.35, dy * 0.35);
  else if (mk.g > 0.5) det = hTile(duv * 0.8, vec2(0.0, 0.0), dx * 0.8, dy * 0.8);
  else if (mk.r > 0.5) det = hTile(duv * 1.5, vec2(0.5, 0.5), dx * 1.5, dy * 1.5);
  else det = hTile(duv, vec2(0.0, 0.5), dx, dy);
  det -= 0.5;
  diffuseColor.rgb *= 1.0 + det.z * mix(0.9, 0.25, mk.b);
  vec3 c = diffuseColor.rgb;
  float acc = smoothstep(1.8, 3.0, c.r / max(c.g, 0.002));
  float lum = dot(c, vec3(0.3, 0.5, 0.2));
  diffuseColor.rgb = mix(c, uTint * lum * 3.0, acc * uTintAmt);
}` : ''}`);
    if (o.suit) {
      f = f.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor + det.w * mix(0.25, 0.4, mk.b), 0.06, 1.0);`);
      f = f.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
#ifdef USE_NORMALMAP_TANGENTSPACE
normal = normalize(normal + tbn * vec3(det.xy * mix(1.6, 0.5, mk.b), 0.0));
#endif`);
      f = f.replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
#ifdef USE_SHEEN
material.sheenColor *= (1.0 - mk.b) * (1.0 - mk.g * 0.7);
#endif`);
    }
    f = f.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
${o.suit ? `{
  float m = uMastery;
  float t0 = gm.r * (0.9 + 1.1 * m);
  float t1 = gm.g * smoothstep(0.12, 0.4, m) * (0.8 + 1.4 * m);
  float t2 = gm.b * smoothstep(0.5, 0.8, m) * (0.8 + 1.6 * m);
  float wave = 0.5 + 0.5 * sin(length(vRest - vec3(0.0, 1.42, 0.0)) * 12.0 - uTime * (2.0 + 3.5 * m));
  float flick = 1.0;
  if (uStyle > 0.5 && uStyle < 1.5) flick = 0.6 + 0.8 * hNoise(vRest * 9.0 - vec3(0.0, uTime * 5.0, 0.0));
  else if (uStyle > 1.5 && uStyle < 2.5) flick = 0.7 + 0.9 * step(0.75, hNoise(vec3(vRest.xy * 6.0, uTime * 14.0)));
  else if (uStyle > 2.5) flick = 0.75 + 0.5 * sin(uTime * 3.0 + vRest.y * 8.0);
  float g = (t0 * (0.85 + 0.15 * flick) + (t1 + t2) * (0.65 + 0.5 * wave) * flick) * (1.0 + uPulse * 1.5);
  vec3 gc = mix(uGlow, uGlow2, clamp(gm.b + gm.g * 0.35, 0.0, 1.0));
  totalEmissiveRadiance += gc * g * 1.25 + vec3(1.0) * max(g - 2.2, 0.0) * 0.15;
}` : ''}
{
  float fr = pow(1.0 - saturate(dot(normalize(vViewPosition), normal)), 5.0);
  totalEmissiveRadiance += uRim * fr * uRimAmt;
  totalEmissiveRadiance += uFlash * (0.25 + fr * 1.5);
  totalEmissiveRadiance += uEdge * hEdgeGlow * 4.0 + vec3(1.0, 0.9, 0.8) * hEdgeGlow * hEdgeGlow * 0.8;
  if (uCharge > 0.001) {
    vec3 vp = vRest * 6.0 + vec3(0.0, -uTime * 0.8, 0.0);
    float v = hFbm(vp + hNoise(vp * 2.0) * 0.6);
    float gate = smoothstep(0.35, 0.65, hNoise(vRest * 3.0 + uTime * 0.7));
    float veins = (smoothstep(0.018, 0.0, abs(v - 0.5)) + 0.25 * smoothstep(0.08, 0.0, abs(v - 0.5))) * gate;
    totalEmissiveRadiance += uEdge * uCharge * (veins * 3.5 + fr * 1.2);
  }
}`);
    if (o.skin) {
      f = f.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
reflectedLight.directDiffuse *= vec3(1.04, 0.99, 0.97);
reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.04, 0.012, 0.006);`);
    }
    sh.fragmentShader = f;
  };
}

export async function loadHeroModel(quality: Quality, renderer?: THREE.WebGLRenderer): Promise<HeroModel> {
  const loader = new THREE.TextureLoader();
  const aniso = Math.min(quality === 'low' ? 2 : 8, renderer?.capabilities.getMaxAnisotropy() ?? 4);
  const T = (f: string, s = false) => loadTex(loader, f, s, aniso);
  const files: [string, boolean][] = [['detail.png', false]];
  for (const s of ['civ_body', 'civ_head']) files.push([`${s}.jpg`, true], [`${s}_n.jpg`, false], [`${s}_orm.jpg`, false]);
  for (const s of ['suit', 'mask', 'boot']) files.push([`${s}.jpg`, true], [`${s}_n.jpg`, false], [`${s}_orm.jpg`, false], [`${s}_glow.jpg`, false], [`${s}_mask.jpg`, false]);
  const [buf, ...texs] = await Promise.all([
    fetch(BASE + 'hero.bin').then((r) => { if (!r.ok) throw new Error('hero.bin ' + r.status); return r.arrayBuffer(); }),
    ...files.map(([f, s]) => T(f, s)),
  ]);
  const tex: Record<string, THREE.Texture> = {};
  files.forEach(([f], i) => (tex[f] = texs[i]));

  const hl = new DataView(buf).getUint32(0, true);
  const hdr: Header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
  const off = 4 + hl;

  const u: HeroUniforms = {
    uTime: { value: 0 }, uGlow: { value: new THREE.Color(0.3, 0.8, 1) }, uGlow2: { value: new THREE.Color(0.3, 0.8, 1) },
    uMastery: { value: 0 }, uPulse: { value: 0 }, uForm: { value: 0 }, uEdge: { value: new THREE.Color(0.4, 0.8, 1) },
    uCharge: { value: 0 }, uFlash: { value: new THREE.Color(0, 0, 0) }, uRim: { value: new THREE.Color(0, 0, 0) },
    uRimAmt: { value: 0 }, uOpacity: { value: 1 }, uTint: { value: new THREE.Color(1, 1, 1) }, uTintAmt: { value: 0 }, uStyle: { value: 0 },
  };
  const hi = quality !== 'low';
  const materials: THREE.MeshStandardMaterial[] = [];
  const cache = new Map<string, THREE.MeshStandardMaterial>();
  const make = (name: string, hero: boolean) => {
    let m = cache.get(name);
    if (m) return m;
    const orm = tex[`${name}_orm.jpg`];
    const p: THREE.MeshPhysicalMaterialParameters = { map: tex[`${name}.jpg`], normalMap: tex[`${name}_n.jpg`], roughnessMap: orm, roughness: 1 };
    let o: PatchOpts = { hero };
    if (name === 'civ_head') {
      m = new THREE.MeshPhysicalMaterial({ ...p, sheen: hi ? 0.2 : 0, sheenColor: new THREE.Color(1, 0.55, 0.45), sheenRoughness: 0.5, specularIntensity: 0.7 });
      o.skin = true;
    } else if (name === 'civ_body') {
      m = new THREE.MeshPhysicalMaterial({ ...p, normalScale: new THREE.Vector2(1.3, 1.3), sheen: hi ? 0.4 : 0, sheenRoughness: 0.7, sheenColor: new THREE.Color(0.35, 0.38, 0.45), specularIntensity: 0.6 });
    } else {
      Object.assign(p, { metalnessMap: orm, aoMap: orm, metalness: 1 });
      m = hi ? new THREE.MeshPhysicalMaterial({ ...p, sheen: 0.6, sheenRoughness: 0.45, sheenColor: new THREE.Color(0.32, 0.32, 0.35) }) : new THREE.MeshStandardMaterial(p);
      o = { hero, suit: true, glow: tex[`${name}_glow.jpg`], mask: tex[`${name}_mask.jpg`], detail: tex['detail.png'], detailScale: name === 'suit' ? 16 : name === 'mask' ? 7 : 4 };
    }
    m.name = 'hero_' + name;
    patch(m, u, o);
    cache.set(name, m); materials.push(m);
    return m;
  };

  const root = new THREE.Group(); root.name = 'heroModel';
  const bones = hdr.bones.map((b) => { const bn = new THREE.Bone(); bn.name = b.name; return bn; });
  const bone: Record<string, THREE.Bone> = {};
  hdr.bones.forEach((b, i) => {
    const p = b.parent >= 0 ? hdr.bones[b.parent].head : [0, 0, 0];
    bones[i].position.set(b.head[0] - p[0], b.head[1] - p[1], b.head[2] - p[2]);
    (b.parent >= 0 ? bones[b.parent] : root).add(bones[i]);
    bone[b.name] = bones[i];
  });
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);

  const f32 = (s: Span) => new Float32Array(buf, off + s[0], s[1]);
  const u8 = (s: Span) => new Uint8Array(buf, off + s[0], s[1]);
  const meshes: THREE.SkinnedMesh[] = [], civ: THREE.SkinnedMesh[] = [], heroM: THREE.SkinnedMesh[] = [];
  for (const d of hdr.meshes) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(f32(d.pos), 3));
    g.setAttribute('normal', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(new Int8Array(buf, off + d.nrm[0], d.nrm[1]), 4), 3, 0, true));
    g.setAttribute('uv', new THREE.BufferAttribute(f32(d.uv), 2));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(u8(d.si), 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(u8(d.sw), 4, true));
    g.setIndex(new THREE.BufferAttribute(d.i32 ? new Uint32Array(buf, off + d.idx[0], d.idx[1]) : new Uint16Array(buf, off + d.idx[0], d.idx[1]), 1));
    const isHero = d.form === 'hero';
    const mesh = new THREE.SkinnedMesh(g, make(d.mat, isHero));
    mesh.name = d.name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    if (d.name === 'armor' || d.name === 'maskplates') mesh.userData.noGhost = true; // afterimages only need the silhouette
    root.add(mesh);
    mesh.bind(skeleton, new THREE.Matrix4());
    meshes.push(mesh); (isHero ? heroM : civ).push(mesh);
  }

  return {
    root, bones, bone, defs: hdr.bones, skeleton, meshes, civ, hero: heroM, materials, u, height: hdr.height,
    canon: hdr.canon.map((q) => new THREE.Quaternion().fromArray(q)),
    dispose() {
      meshes.forEach((m) => m.geometry.dispose()); materials.forEach((m) => m.dispose());
      texs.forEach((t) => t.dispose()); skeleton.dispose();
    },
  };
}
