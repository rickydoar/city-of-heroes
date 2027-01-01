import * as THREE from 'three';
import type { GameContext, Quality } from '@/contracts';
import { assetUrl } from './data';

export interface QualityCfg { near: number; mid: number; far: number; tex: number; shadows: boolean; budget: number; aniso: number; trace: number }
export const QUALITY: Record<Quality, QualityCfg> = {
  low: { near: 110, mid: 700, far: 2600, tex: 512, shadows: false, budget: 4, aniso: 2, trace: 0 },
  medium: { near: 170, mid: 1100, far: 4000, tex: 512, shadows: true, budget: 5, aniso: 4, trace: 10 },
  high: { near: 240, mid: 1600, far: 6000, tex: 1024, shadows: true, budget: 6, aniso: 8, trace: 16 },
  ultra: { near: 320, mid: 2200, far: 9000, tex: 1024, shadows: true, budget: 8, aniso: 16, trace: 24 },
};

async function bitmap(p: string): Promise<ImageBitmap> {
  const r = await fetch(assetUrl(p));
  if (!r.ok) throw new Error('world: missing ' + p);
  return createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}

/** Load one or more grids of square layers into a texture array. */
export async function loadArray(files: string[], count: number, cols: number, size: number, srgb: boolean, aniso: number, repeat = true): Promise<THREE.DataArrayTexture> {
  const bms = await Promise.all(files.map(bitmap));
  const cv = new OffscreenCanvas(size, size);
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  const data = new Uint8Array(size * size * 4 * count);
  let k = 0;
  for (const bm of bms) {
    const s = bm.width / cols, rows = Math.round(bm.height / s);
    for (let i = 0; i < rows * cols && k < count; i++, k++) {
      g.clearRect(0, 0, size, size);
      g.drawImage(bm, (i % cols) * s, Math.floor(i / cols) * s, s, s, 0, 0, size, size);
      data.set(g.getImageData(0, 0, size, size).data, k * size * size * 4);
    }
    bm.close();
  }
  const t = new THREE.DataArrayTexture(data, size, size, count);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = aniso; t.needsUpdate = true;
  t.onUpdate = () => { (t.image as any).data = null; };
  return t;
}

export async function loadTex(p: string, srgb = true, repeat = false, aniso = 4): Promise<THREE.Texture> {
  const t = new THREE.Texture(await bitmap(p));
  t.flipY = false;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

export interface TexMeta {
  materials: { key: string; scale: number; mean: number[] }[];
  facades: { scale: number; emissive: boolean }[];
  rooms: number;
}

export type U<T = any> = { value: T };

export class Gfx {
  u: Record<string, U>;
  meta!: TexMeta;
  constructor(public ctx: GameContext, public q: QualityCfg, bounds: number[]) {
    const ru = ctx.render?.uniforms;
    this.u = {
      uTime: ru?.time ?? { value: 0 },
      uNight: ru?.night ?? { value: 0 },
      uSunDir: ru?.sunDir ?? { value: new THREE.Vector3(0.5, 0.5, 0.5).normalize() },
      uSunCol: { value: new THREE.Color(1, 0.8, 0.6) }, // normalised sun tint
      uFogCol: ru?.fogColor ?? { value: new THREE.Color(0.6, 0.65, 0.7) },
      uBounds: { value: new THREE.Vector4(bounds[0], bounds[1], 1 / (bounds[2] - bounds[0]), 1 / (bounds[3] - bounds[1])) },
      uAmb: { value: new THREE.Color(1, 1, 1) },
      uTrace: { value: q.trace }, // approximate ambient radiance for fake interiors/reflections
    };
  }

  async load() {
    const meta: TexMeta = (this.meta = await (await fetch(assetUrl('tex/materials.json'))).json());
    const S = this.q.tex, A = this.q.aniso, nm = meta.materials.length, nf = meta.facades.length;
    const jobs: Record<string, Promise<THREE.Texture>> = {
      tAlb: loadArray(['tex/mat_a0.webp', 'tex/mat_a1.webp'], nm, 4, S, true, A),
      tNrm: loadArray(['tex/mat_n0.webp', 'tex/mat_n1.webp'], nm, 4, 512, false, A),
      tFac: loadArray(['tex/fac_a.webp'], nf, 4, S, true, A),
      tFacN: loadArray(['tex/fac_n.webp'], nf, 4, 512, false, A),
      tFacM: loadArray(['tex/fac_m.webp'], nf, 4, 512, false, A),
      tRoom: loadArray(['tex/rooms.webp'], meta.rooms, 4, S / 2, true, 2, false),
      tEnv: loadTex('tex/cityenv.webp', true, true),
      tNoise: loadTex('tex/noise.png', false, true),
      tGrime: loadTex('tex/grime.webp', false, true),
      tDecal: loadTex('tex/decals.webp', true, false, A),
      tGround: loadTex('ground.webp', true, false, A),
      tVis: loadTex('skyvis.png', false),
      tSign: loadTex('tex/signs.webp', true, false, A),
      tSignM: loadTex('tex/signmask.webp', false),
      tHeight: loadTex('height.png', false).then((t) => { t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.NearestFilter; return t; }),
    };
    await Promise.all(Object.entries(jobs).map(async ([k, p]) => { this.u[k] = { value: await p }; }));
    this.u.uMat = { value: meta.materials.map((m) => new THREE.Vector4(m.mean[0], m.mean[1], m.mean[2], 1 / m.scale)) };
    this.u.uFac = { value: meta.facades.map((f) => new THREE.Vector2(1 / f.scale, f.emissive ? 1 : 0)) };
  }
}

export const COMMON = /* glsl */ `
precision highp sampler2DArray;
uniform float uTime, uNight;
uniform vec3 uAmb;
uniform vec3 uSunDir, uSunCol, uFogCol;
uniform vec4 uBounds;
uniform sampler2D tNoise, tGrime, tVis, tEnv;
varying vec3 vW; varying vec3 vN;
float h11(float p){ p=fract(p*.1031); p*=p+33.33; p*=p+p; return fract(p); }
float h21(vec2 p){ vec3 p3=fract(vec3(p.xyx)*.1031); p3+=dot(p3,p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
vec2 h22(vec2 p){ vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); p3+=dot(p3,p3.yzx+33.33); return fract((p3.xx+p3.yz)*p3.zy); }
float lum(vec3 c){ return dot(c,vec3(.2126,.7152,.0722)); }
vec2 wuv(vec2 xz){ return (xz-uBounds.xy)*uBounds.zw; }
vec3 unpackN(vec4 t, float s){ vec2 n=(t.xy*2.-1.)*s; return vec3(n, sqrt(max(1.-dot(n,n),.05))); }
vec3 envCity(vec3 r, float lod){
  vec2 uv=vec2(atan(r.x,-r.z)/6.2831853+.5, acos(clamp(r.y,-1.,1.))/3.14159265);
  return textureLod(tEnv, uv, lod).rgb;
}
`;

export interface Patch {
  key: string;
  vHead?: string; vMain?: string; vBegin?: string;
  fHead?: string;
  /** GLSL that fills: sAlb (vec3), sRough, sMetal, sN (world normal), sEmis, sAO, sAlpha */
  surf: string;
  fEnd?: string;
  uniforms?: Record<string, U>;
  params?: THREE.MeshStandardMaterialParameters;
}

/** MeshStandardMaterial whose surface comes from custom GLSL, keeping the engine's lights, shadows, env and fog. */
export function patch(g: Gfx, p: Patch): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0, ...p.params });
  m.customProgramCacheKey = () => 'sfw-' + p.key;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, g.u, p.uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vW; varying vec3 vN;\nuniform float uTime;\n${p.vHead ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${p.vBegin ?? ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>
      { vec4 wp=vec4(transformed,1.); vec3 wn=objectNormal;
        #ifdef USE_INSTANCING
        wp=instanceMatrix*wp; wn=mat3(instanceMatrix)*wn;
        #endif
        vW=(modelMatrix*wp).xyz; vN=normalize(mat3(modelMatrix)*wn); }
      ${p.vMain ?? ''}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON}\n${p.fHead ?? ''}`)
      .replace('#include <map_fragment>', `
      vec3 gN=normalize(vN); if(!gl_FrontFacing) gN=-gN;
      vec3 sAlb=vec3(.5), sN=gN, sEmis=vec3(0.); float sRough=.8, sMetal=0., sAO=1., sAlpha=1., sSpec=1.;
      vec3 V=normalize(cameraPosition-vW); float camD=length(cameraPosition-vW);
      ${p.surf}
      diffuseColor=vec4(sAlb,sAlpha);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=sRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=sMetal;')
      .replace('#include <normal_fragment_maps>', 'normal=normalize((viewMatrix*vec4(sN,0.)).xyz);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance=sEmis;')
      .replace('#include <aomap_fragment>', `reflectedLight.indirectDiffuse*=sAO; reflectedLight.indirectSpecular*=sAO*sSpec; reflectedLight.directSpecular*=sSpec;
      reflectedLight.directDiffuse*=mix(1.,sAO,.35);
#include <aomap_fragment>`)
      .replace('#include <opaque_fragment>', `${p.fEnd ?? ''}\n#include <opaque_fragment>`);
  };
  return m;
}
