// Cooperative MeshStandardMaterial patching: chains whatever onBeforeCompile and
// customProgramCacheKey a material already has, and backs out of anything it cannot patch safely.
import * as THREE from 'three';
import type { CityLightSettings } from './quality';
import { VOLUME_TOP, atlasGlsl, type CityLightUniforms } from './glsl';

const MARK = '// citylight-patched';
const BEGIN = '#include <lights_fragment_begin>';
const END = '#include <lights_fragment_end>';
const PROJECT = '#include <project_vertex>';

/** Lighting terms at a world point, usable from either shader stage. */
function evalGlsl(s: CityLightSettings) {
  return /* glsl */ `
${MARK}
${atlasGlsl(s)}
uniform vec4 clParams;
uniform vec4 clBounce;
uniform vec4 clTint;
float clSunAt(vec3 p, vec3 n, float cell, float w) {
  // Beside the wall that is lit, not in the middle of it.
  float soft = 1.5 * max(1.0, cell * 0.25);
  float h = clMapAt(p.xz + n.xz * cell * 1.25).g;
  float l = smoothstep(h - soft, h + soft, p.y + soft * 2.0);
  // Inside the shadow maps' reach only clearly shaded points are filled in.
  if (w < 1.0 && clParams.y > 0.0) l = mix(smoothstep(h - 6.0, h - 1.0, p.y + 3.0), l, w);
  return l;
}
// Returns (sky seen 0..1, bounce amount, height above terrain, openness at street level).
vec4 clAmbientAt(vec3 p, vec3 n) {
  vec3 at = p + n * ${(s.volCell * 0.6).toFixed(2)};
  vec4 m = clMapAt(at.xz);
  float rel = max(at.y - m.b, 0.0);
  // Beyond the volume: coarse openness from the height map, opening up with height.
  float farSeen = mix(m.a, 1.0, smoothstep(0.0, 70.0, rel));
  float seen = farSeen;
  float b = clBounce.a * (1.0 - farSeen * 0.6);
  vec2 away = abs(at.xz - clVol.xy) * clVol.z;
  float inside = (1.0 - smoothstep(0.38, 0.47, max(away.x, away.y))) * clVol.w;
  if (inside > 0.0) {
    vec2 uv = (at.xz - clVol.xy) * clVol.z + 0.5;
    float level = clamp(sqrt(clamp(rel / ${VOLUME_TOP}.0, 0.0, 1.0)) * ${s.volLevels}.0 - 0.5, 0.0, ${s.volLevels - 1}.0);
    vec4 nv = vec4(n, 1.0);
    float open = n.y * 0.5 + 0.5;
    float sky = max(dot(clVolumeAt(uv, level, 0.0), nv), 0.0);
    seen = mix(farSeen, clamp((sky + 0.06) / (open + 0.06), 0.0, 1.0), inside);
    b = mix(b, max(dot(clVolumeAt(uv, level, 1.0), nv), 0.0), inside);
  }
  // Openness of the street below says how enclosed this column is.
  return vec4(seen, b, rel, m.a);
}
`;
}

function buildSource(s: CityLightSettings, ssr: boolean, perVertex: boolean) {
  const shared = /* glsl */ `
uniform vec4 clParams;
uniform vec4 clBounce;
uniform vec4 clTint;
uniform vec4 clSun;
varying vec4 vClAmb;
varying vec4 vClSun;
`;
  const pars = (perVertex ? `${MARK}\n${shared}` : evalGlsl(s)) + /* glsl */ `
float clLit = 1.0;
float clWeight = 0.0;
float clCross = 0.0;
vec3 clFull = vec3(0.0);
vec3 clSunView = vec3(0.0, 1.0, 0.0);
IncidentLight clShade(IncidentLight l) {
  if (clWeight > 0.0 && dot(l.direction, clSunView) > 0.998) {
    // Inside a cascade's own fade band the shadow map is already fading to 1, so cross-fade exactly.
    if (clCross > 0.0) l.color = max(l.color + clFull * (clLit - 1.0) * clCross, vec3(0.0));
    else l.color *= mix(1.0, clLit, clWeight);
  }
  return l;
}
`;
  const begin = /* glsl */ `
vec3 clN = ${perVertex ? 'normalize(vClSun.xyz + 1e-5)' : 'transformNormalByInverseViewMatrix(nonPerturbedNormal, viewMatrix)'};
${perVertex ? '' : 'vec3 clPos = ((vec4(-vViewPosition, 1.0) - viewMatrix[3]) * viewMatrix).xyz;'}
if (clSun.w > 0.0 && clParams.w > 0.0) {
  clSunView = normalize((viewMatrix * vec4(clSun.xyz, 0.0)).xyz);
  float clW = 1.0;
  float clStrength = 1.0;
  bool clAnyOff = false;
  #if NUM_SUN_LIGHTS > 0
    clSunView = sunLights[0].direction;
  #elif NUM_DIR_LIGHTS > 0
    if (dot(directionalLights[0].direction, clSunView) > 0.95) clSunView = directionalLights[0].direction;
    else clAnyOff = true;
  #endif
  if (clParams.x >= 0.0) {
    clW = clParams.x <= 0.0 ? 1.0 : smoothstep(clParams.x * 0.85, clParams.x, vViewPosition.z);
  } else {
    #if defined(USE_SHADOWMAP) && NUM_SUN_LIGHT_SHADOWS > 0
      vec4 clCasc = sunShadowCascade[SUN_LIGHT_CASCADES - 1];
      clW = receiveShadow ? smoothstep(clCasc.z, clCasc.y, vViewPosition.z) : 1.0;
      clStrength = sunLightShadows[0].shadowIntensity;
      #if NUM_SUN_LIGHTS > 0
        if (clParams.y <= 0.0) { clCross = clW; clFull = sunLights[0].color; }
      #endif
    #elif defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      #if defined(USE_CSM) && defined(CSM_CASCADES)
        clW = receiveShadow ? smoothstep(shadowFar * 0.85, shadowFar, vViewPosition.z) : 1.0;
      #else
        vec3 clSc = vDirectionalShadowCoord[0].xyz / vDirectionalShadowCoord[0].w;
        vec2 clE = min(clSc.xy, 1.0 - clSc.xy);
        clW = receiveShadow ? 1.0 - smoothstep(0.0, 0.08, min(clE.x, clE.y)) : 1.0;
        if (clSc.z > 1.0 || clSc.z < 0.0) clW = 1.0;
      #endif
      clStrength = directionalLightShadows[0].shadowIntensity;
    #endif
  }
  float clAny = max(clW, clParams.y);
  if (clAny > 0.0 && !clAnyOff) {
    float clL = ${perVertex ? 'vClSun.w' : 'clSunAt(clPos, clN, clCellAt(clPos.xz), clW)'};
    clLit = mix(1.0, clL, clSun.w * clParams.w * clStrength);
    clWeight = clAny;
  }
}
`;
  const indirect = /* glsl */ `
if (clParams.w > 0.0) {
  vec4 clA = ${perVertex ? 'vClAmb' : 'clAmbientAt(clPos, clN)'};
  float clSeen = clA.x, clB = clA.y, clRel = clA.z;
  float clCanyon = smoothstep(0.95, 0.45, min(clA.w, clSeen));
  float clAmt = clParams.z * clParams.w;
  // Gentle occlusion keeps streets readable.
  float clVis = mix(1.0, 0.5 + 0.5 * clSeen, clAmt);
  float clHigh = smoothstep(4.0, 40.0, clRel);
  float clLow = 1.0 - smoothstep(2.0, 34.0, clRel);
  // Sky fill turns cooler with height and on upward faces.
  float clCool = clAmt * clamp(0.1 + 0.9 * clHigh, 0.0, 1.0) * clTint.a * clCanyon;
  vec3 clSkyTint = mix(vec3(1.0), clTint.rgb, clCool);
  // Warm bounce gathers low in the canyon and on faces turned toward the street.
  float clGather = mix(0.4, 2.4, clLow) * mix(1.4, 0.85, clN.y * 0.5 + 0.5);
  // Light that has bounced several times between facades pools near the street.
  float clPool = smoothstep(0.1, 0.7, 1.0 - clSeen) * clLow * mix(1.15, 0.8, clN.y * 0.5 + 0.5);
  vec3 clIrr = clBounce.rgb * (clB * clGather + 0.55 * clPool) * clParams.w;
  #if defined(RE_IndirectDiffuse)
    float clLum = dot(irradiance, vec3(0.2126, 0.7152, 0.0722));
    // Pull some of the engine's warm ground fill out of the sky term; the bounce supplies warmth.
    vec3 clAmb = mix(irradiance, vec3(clLum), 0.55 * clCool) * clSkyTint;
    irradiance = clAmb * computeMultiBounceOcclusion(clVis, material.diffuseContribution) + clIrr;
  #endif
  #if defined(RE_IndirectSpecular)
    float clNV = saturate(dot(geometryNormal, geometryViewDir));
    float clSpec = computeSpecularOcclusion(clNV, clVis, material.roughness);
    // What hides the sky is itself lit, so reflections keep some of the city's light.
    vec3 clFill = clIrr * RECIPROCAL_PI;
    float clKeep = ${ssr ? 'clamp(cohRefl.a * (1.0 - smoothstep(0.35, 0.6, material.roughness)), 0.0, 1.0)' : '0.0'};
    // Traced reflections already show what hides the sky, so only the rest is occluded.
    radiance = radiance * mix(clSpec, 1.0, clKeep) + clFill * mix(0.6, 1.0, material.roughness) * (1.0 - clKeep);
    #ifdef USE_CLEARCOAT
      clearcoatRadiance = clearcoatRadiance * computeSpecularOcclusion(clNV, clVis, material.clearcoatRoughness) + clFill * 0.5;
    #endif
  #endif
}
`;
  const vPars = perVertex ? `${evalGlsl(s)}\nvarying vec4 vClAmb;\nvarying vec4 vClSun;\n` : '';
  const vMain = perVertex ? /* glsl */ `
{
  vec3 clP = ((vec4(mvPosition.xyz, 1.0) - viewMatrix[3]) * viewMatrix).xyz;
  vec3 clWn = normalize((vec4(transformedNormal, 0.0) * viewMatrix).xyz);
  vClAmb = clAmbientAt(clP, clWn);
  vClSun = vec4(clWn, clSunAt(clP, clWn, clCellAt(clP.xz), 1.0));
}
` : '';
  return { pars, begin, indirect, vPars, vMain };
}

/**
 * The world module bakes its own static canyon occlusion and a stand-in bounce. Where those exact
 * terms are present they fade out as this module fades in, so canyons are not darkened twice.
 */
function takeOver(frag: string): string {
  // Newer worlds hand over through `uExt`, which they switch on as soon as the material is patched.
  // Follow this module's own fade so the world's terms return while it loads or is switched off.
  if (/\buExt\b/.test(frag)) return frag.replace(/\buExt\b/g, '(clParams.w * clParams.z)');
  const keep = '(1.0 - clParams.w * clParams.z)';
  const keepB = '(1.0 - clParams.w)';
  return frag
    .replace(/sAO\s*\*=\s*mix\(\s*\.6\s*,\s*1\.\s*,\s*cv\s*\)\s*;/, `sAO*=mix(1.,mix(.6,1.,cv),${keep});`)
    .replace(/sAO\s*=\s*mix\(\s*\.65\s*,\s*1\.\s*,\s*rv\s*\)/, `sAO=mix(1.,mix(.65,1.,rv),${keep})`)
    .replace(/sAO\s*=\s*mix\(\s*\.6\s*,\s*1\.\s*,\s*vis\.r\s*\)\s*;/, `sAO=mix(1.,mix(.6,1.,vis.r),${keep});`)
    .replace(/sEmis\s*\+=\s*(sAlb\*vec3\(\.4,\.34,\.28\)\*uSunCol[^;]*);/, `sEmis+=($1)*${keepB};`);
}

/** Counts samplers a custom hook declares and actually uses. */
function usedSamplers(frag: string) {
  const names: string[] = [];
  const body = frag.replace(/uniform\s+(?:highp\s+|mediump\s+|lowp\s+)?[iu]?sampler\w*\s+([^;]+);/g, (_, list: string) => {
    for (const n of list.split(',')) names.push(n.replace(/\[.*\]/, '').trim());
    return '';
  });
  return names.filter((n) => n && new RegExp(`\\b${n}\\b`).test(body)).length;
}

const SKIP_NAME = /(^|[^a-z])(v?fx|sfx|effects?|particles?|decals?|sky|skydome|clouds?|impostors?|billboards?|hologram|shield|aura|beam|trail|glow|marker|hud|gizmo|water|ocean|horizon)([^a-z]|$)/i;

type Compile = THREE.Material['onBeforeCompile'];
interface Patch { prev: Compile; prevKey: () => string; ownPrev: boolean; ownKey: boolean; mine: Compile; mineKey: () => string; rewraps: number }

export function optedOut(o: { userData?: any; name?: string }) {
  const d = o.userData;
  if (d && (d.noCityLight || d.cityLight === false || d.citylight === false || d.vfx || d.isVfx || d.isVFX)) return true;
  return !!o.name && SKIP_NAME.test(o.name);
}

export class MaterialPatcher {
  private patches = new Map<THREE.Material, Patch>();
  private rejected = new WeakSet<THREE.Material>();
  private src: ReturnType<typeof buildSource>;
  private vsrc: ReturnType<typeof buildSource>;
  private engineSamplers: number;
  perVertex = 0;
  forceVertex = false;
  /** Whether any large static mesh casts shadow-map shadows. */
  casters = 0;
  private key: string;
  private maxTextures: number;
  private stack: THREE.Object3D[] = [];
  private queue: THREE.Object3D[] = [];
  private checkedPrograms = 0;
  private scanCooldown = 0;
  failures = 0;
  disabled = false;
  onLight?: (l: THREE.Light) => void;
  skipRoots = new Set<THREE.Object3D>();

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private u: CityLightUniforms, private s: CityLightSettings) {
    const C = THREE.ShaderChunk as Record<string, string>;
    const ssr = /vec4 cohRefl/.test(C.lights_fragment_begin);
    this.src = buildSource(s, ssr, false);
    this.vsrc = buildSource(s, ssr, true);
    // dfg LUT, environment, sun shadow, plus whatever the engine injected.
    this.engineSamplers = 3 + (C.lights_pars_begin.match(/uniform\s+sampler2D/g) || []).length;
    this.key = `|citylight2:${s.volSize}:${s.volLevels}:${s.volCell}`;
    this.maxTextures = renderer.capabilities.maxTextures || 16;
    scene.addEventListener('childadded', this.onChild);
  }

  get count() { return this.patches.size; }
  isPatched(m: THREE.Material) { return this.patches.has(m); }

  private onChild = (e: any) => { if (e.child && this.queue.length < 2000) this.queue.push(e.child); };

  /** Rewrites a shader pair in place. Returns false when its structure is unfamiliar. */
  inject(sh: { vertexShader: string; fragmentShader: string }, extraSamplers = 0): boolean {
    const frag = sh.fragmentShader;
    if (frag.includes(MARK)) return true;
    if (!frag.includes(BEGIN) || !frag.includes(END) || !frag.includes('vViewPosition')) return false;
    if (!frag.includes('#include <normal_fragment_begin>') && !frag.includes('nonPerturbedNormal')) return false;
    if (!frag.includes('#include <lights_physical_pars_fragment>') && !frag.includes('computeSpecularOcclusion')) return false;
    const re = /void\s+main\s*\(\s*(void)?\s*\)/;
    const main = frag.search(re);
    if (main < 0) return false;
    const chunk = THREE.ShaderChunk.lights_fragment_begin as string;
    const call = /\bRE_Direct\s*\(\s*directLight\s*,/g;
    if (!call.test(chunk)) return false;
    const lit = chunk.replace(call, 'RE_Direct( clShade( directLight ),');
    // Out of fragment samplers: evaluate per vertex instead, which has its own sampler budget.
    const perVertex = this.forceVertex || extraSamplers + this.engineSamplers + 1 > this.maxTextures;
    let src = this.src;
    if (perVertex) {
      const v = sh.vertexShader, vm = v.search(re);
      if (vm < 0 || !v.includes(PROJECT) || !v.includes('#include <defaultnormal_vertex>') || !(this.renderer.capabilities.maxVertexTextures > 0)) return false;
      src = this.vsrc;
      sh.vertexShader = v.slice(0, vm) + src.vPars + v.slice(vm).replace(PROJECT, () => PROJECT + src.vMain);
      this.perVertex++;
    }
    sh.fragmentShader = frag.slice(0, main) + src.pars + (frag.includes('tVis') ? takeOver(frag.slice(main)) : frag.slice(main))
      .replace(BEGIN, () => src.begin + lit)
      .replace(END, () => src.indirect + END);
    return true;
  }

  private eligible(m: any): boolean {
    if (!m || !m.isMeshStandardMaterial || m.isNodeMaterial || m.isShaderMaterial) return false;
    if (m.userData?.cityLight === true) return true;
    if (optedOut(m)) return false;
    if (m.transparent || m.blending !== THREE.NormalBlending || m.depthWrite === false || m.colorWrite === false) return false;
    if (m.wireframe || m.visible === false || m.transmission > 0 || m.lightMap) return false;
    return true;
  }

  private countSamplers(m: any, frag: string) {
    let n = usedSamplers(frag);
    for (const k in m) if (k !== 'envMap' && m[k] && m[k].isTexture) n++;
    return n;
  }

  patch(m: THREE.Material) {
    if (this.disabled || this.rejected.has(m)) return;
    const existing = this.patches.get(m);
    if (existing) {
      if (m.onBeforeCompile === existing.mine) return;
      // Someone replaced the hook (three's CSM does). Chain onto theirs, a bounded number of times.
      if (existing.rewraps >= 3) return;
    } else if (!this.eligible(m)) {
      this.rejected.add(m);
      return;
    }
    const prev = m.onBeforeCompile;
    const prevKey = m.customProgramCacheKey;
    const ownPrev = Object.prototype.hasOwnProperty.call(m, 'onBeforeCompile');
    const ownKey = Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey');
    const defaultKey = prevKey === THREE.Material.prototype.customProgramCacheKey;
    const self = this;
    const mine: Compile = function (this: THREE.Material, shader, renderer) {
      prev.call(this, shader, renderer);
      try {
        if (self.disabled) return;
        const pair = { vertexShader: shader.vertexShader, fragmentShader: shader.fragmentShader };
        if (!self.inject(pair, self.countSamplers(this, shader.fragmentShader))) return;
        shader.vertexShader = pair.vertexShader;
        shader.fragmentShader = pair.fragmentShader;
        Object.assign(shader.uniforms, self.u);
      } catch (err) {
        console.warn('[citylight] skipped a material', err);
      }
    };
    const mineKey = function (this: THREE.Material) {
      return (defaultKey ? prev.toString() : prevKey.call(this)) + self.key + (self.forceVertex ? 'v' : '');
    };
    this.patches.set(m, { prev, prevKey, ownPrev, ownKey, mine, mineKey, rewraps: existing ? existing.rewraps + 1 : 0 });
    m.onBeforeCompile = mine;
    m.customProgramCacheKey = mineKey;
    m.needsUpdate = true;
    if (!existing) m.addEventListener('dispose', this.onDispose);
  }

  private onDispose = (e: any) => { this.unpatch(e.target); };

  unpatch(m: THREE.Material) {
    const p = this.patches.get(m);
    if (!p) return;
    this.patches.delete(m);
    m.removeEventListener('dispose', this.onDispose);
    if (m.onBeforeCompile === p.mine) {
      if (p.ownPrev) m.onBeforeCompile = p.prev; else delete (m as any).onBeforeCompile;
    }
    if (m.customProgramCacheKey === p.mineKey) {
      if (p.ownKey) m.customProgramCacheKey = p.prevKey; else delete (m as any).customProgramCacheKey;
    }
    m.needsUpdate = true;
  }

  private visit(o: any): boolean {
    if (o.isLight) { this.onLight?.(o); return true; }
    if (this.skipRoots.has(o)) return false;
    if (o.userData?.cityLight !== true && optedOut(o)) return false;
    if (o.isMesh && o.material) {
      const mats: THREE.Material[] = Array.isArray(o.material) ? o.material : [o.material];
      const risky = o.isSkinnedMesh || !!o.geometry?.morphAttributes?.position;
      for (const m of mats) {
        // A material shared with ordinary meshes (the world's city material) stays patched.
        if (risky) { if (!this.patches.has(m)) this.rejected.add(m); }
        else {
          this.patch(m);
          if (o.castShadow && this.casters < 1000 && this.patches.has(m) && !o.isInstancedMesh) {
            const g = o.geometry;
            if (g && !g.boundingSphere) g.computeBoundingSphere();
            if ((g?.boundingSphere?.radius ?? 0) > 15) this.casters++;
          }
        }
      }
    }
    return true;
  }

  scanAll(root: THREE.Object3D = this.scene) {
    const st = [root];
    while (st.length) {
      const o = st.pop()!;
      if (this.visit(o)) for (const c of o.children) st.push(c);
    }
  }

  /** Incremental rescan that catches meshes added deep in the graph and swapped materials. */
  update(dt: number) {
    if (this.disabled) return;
    let budget = this.s.scanPerFrame;
    while (this.queue.length && budget > -2000) {
      const st = [this.queue.pop()!];
      while (st.length) {
        const o = st.pop()!;
        budget--;
        if (this.visit(o)) for (const c of o.children) st.push(c);
      }
    }
    if (!this.stack.length) {
      this.scanCooldown -= dt;
      if (this.scanCooldown <= 0) { this.stack.push(this.scene); this.scanCooldown = 1.5; }
    }
    while (this.stack.length && budget-- > 0) {
      const o = this.stack.pop()!;
      if (this.visit(o)) for (const c of o.children) this.stack.push(c);
    }
    this.watchPrograms();
  }

  /** If a patched program fails to link, give that material its original shader back. */
  private watchPrograms() {
    const programs = this.renderer.info.programs as any[] | null;
    if (!programs || programs.length === this.checkedPrograms) return;
    this.checkedPrograms = programs.length;
    if (!programs.some((p) => p.diagnostics?.runnable === false && String(p.cacheKey).includes('citylight2'))) return;
    for (const m of [...this.patches.keys()]) {
      const props = this.renderer.properties.get(m) as any;
      const list: any[] = props?.programs ? [...props.programs.values()] : [];
      if (list.some((p) => p.diagnostics?.runnable === false)) {
        this.unpatch(m);
        this.rejected.add(m);
        this.failures++;
      }
    }
    if (this.failures > 8) throw new Error('too many patched materials failed to compile');
  }

  dispose() {
    this.disabled = true;
    this.scene.removeEventListener('childadded', this.onChild);
    for (const m of [...this.patches.keys()]) this.unpatch(m);
  }
}
