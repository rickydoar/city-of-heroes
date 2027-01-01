// Cooperative MeshStandardMaterial patching: chains whatever onBeforeCompile and
// customProgramCacheKey a material already has, and backs out of anything it cannot patch safely.
import * as THREE from 'three';
import type { CityLightSettings } from './quality';
import { MAP_GLSL, VOLUME_TOP, volumeGlsl, type CityLightUniforms } from './glsl';

const MARK = '// citylight-patched';
const BEGIN = '#include <lights_fragment_begin>';
const END = '#include <lights_fragment_end>';

function buildSource(s: CityLightSettings, ssr: boolean) {
  const pars = /* glsl */ `
${MARK}
${MAP_GLSL}
${volumeGlsl(s)}
uniform vec4 clParams;
uniform vec4 clBounce;
uniform vec4 clTint;
float clLit = 1.0;
float clWeight = 0.0;
vec3 clSunView = vec3(0.0, 1.0, 0.0);
float clCross = 0.0;
vec3 clFull = vec3(0.0);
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
vec3 clPos = ((vec4(-vViewPosition, 1.0) - viewMatrix[3]) * viewMatrix).xyz;
vec3 clN = transformNormalByInverseViewMatrix(nonPerturbedNormal, viewMatrix);
float clCell = clCellAt(clPos.xz);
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
    // Beside the wall that is lit, not in the middle of it.
    vec2 clAt = clPos.xz + clN.xz * clCell * 1.25;
    float clSoft = 1.5 * max(1.0, clCell * 0.25);
    float clH = clMapAt(clAt).g;
    float clL = smoothstep(clH - clSoft, clH + clSoft, clPos.y + clSoft * 2.0);
    // Inside the shadow maps' reach only clearly shaded points are filled in.
    if (clW < 1.0) clL = mix(smoothstep(clH - 6.0, clH - 1.0, clPos.y + 3.0), clL, clW);
    clLit = mix(1.0, clL, clSun.w * clParams.w * clStrength);
    clWeight = clAny;
  }
}
`;
  const indirect = /* glsl */ `
if (clParams.w > 0.0) {
  vec3 clAt3 = clPos + clN * ${(s.volCell * 0.6).toFixed(2)};
  vec4 clM = clMapAt(clAt3.xz);
  float clRel = max(clAt3.y - clM.b, 0.0);
  // Beyond the volume: coarse openness from the height map, opening up with height.
  float clFarSeen = mix(clM.a, 1.0, smoothstep(0.0, 70.0, clRel));
  float clSeen = clFarSeen;
  float clB = clBounce.a * (1.0 - clFarSeen * 0.6);
  vec2 clAway = abs(clAt3.xz - clVol.xy) * clVol.z;
  float clIn = (1.0 - smoothstep(0.38, 0.47, max(clAway.x, clAway.y))) * clVol.w;
  if (clIn > 0.0) {
    vec2 clUv = (clAt3.xz - clVol.xy) * clVol.z + 0.5;
    float clLevel = clamp(sqrt(clamp(clRel / ${VOLUME_TOP}.0, 0.0, 1.0)) * ${s.volLevels}.0 - 0.5, 0.0, ${s.volLevels - 1}.0);
    vec4 clNv = vec4(clN, 1.0);
    float clOpen = clN.y * 0.5 + 0.5;
    float clSky = max(dot(clVolumeAt(clUv, clLevel, 0.0), clNv), 0.0);
    clSeen = mix(clFarSeen, clamp((clSky + 0.06) / (clOpen + 0.06), 0.0, 1.0), clIn);
    clB = mix(clB, max(dot(clVolumeAt(clUv, clLevel, 1.0), clNv), 0.0), clIn);
  }
  float clAmt = clParams.z * clParams.w;
  float clOcc = (1.0 - clSeen) * clAmt;
  // Gentle occlusion keeps streets readable.
  float clVis = mix(1.0, 0.42 + 0.58 * clSeen, clAmt);
  float clHigh = smoothstep(3.0, 35.0, clRel);
  float clLow = 1.0 - smoothstep(4.0, 45.0, clRel);
  // Sky fill turns cooler with height and on upward faces.
  float clCool = clAmt * clamp(0.15 + 0.85 * clHigh + 0.25 * clN.y, 0.0, 1.0) * clTint.a;
  vec3 clSkyTint = mix(vec3(1.0), clTint.rgb, clCool);
  // Warm bounce gathers low in the canyon and on faces turned toward the street.
  float clGather = mix(0.5, 2.6, clLow) * mix(1.4, 0.8, clN.y * 0.5 + 0.5);
  vec3 clIrr = clBounce.rgb * (clB * clGather + 0.45 * clOcc * clLow) * clParams.w;
  #if defined(RE_IndirectDiffuse)
    float clLum = dot(irradiance, vec3(0.2126, 0.7152, 0.0722));
    // Pull some of the engine's warm ground fill out of the sky term; the bounce supplies warmth.
    vec3 clAmb = mix(irradiance, vec3(clLum), 0.6 * clCool) * clSkyTint;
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
  return { pars, begin, indirect };
}

const SKIP_NAME = /(^|[^a-z])(v?fx|sfx|effects?|particles?|decals?|sky|skydome|clouds?|impostors?|billboards?|hologram|shield|aura|beam|trail|glow|marker|hud|gizmo|water|ocean)([^a-z]|$)/i;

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
    this.src = buildSource(s, /vec4 cohRefl/.test(C.lights_fragment_begin));
    this.key = `|citylight1:${s.volSize}:${s.volLevels}:${s.volCell}`;
    this.maxTextures = renderer.capabilities.maxTextures || 16;
    scene.addEventListener('childadded', this.onChild);
  }

  get count() { return this.patches.size; }
  isPatched(m: THREE.Material) { return this.patches.has(m); }

  private onChild = (e: any) => { if (e.child && this.queue.length < 2000) this.queue.push(e.child); };

  /** Rewrites a fragment shader, or returns null when its structure is unfamiliar. */
  inject(frag: string, extraSamplers = 0): string | null {
    if (frag.includes(MARK)) return frag;
    if (!frag.includes(BEGIN) || !frag.includes(END) || !frag.includes('vViewPosition')) return null;
    if (!frag.includes('#include <normal_fragment_begin>') && !frag.includes('nonPerturbedNormal')) return null;
    if (!frag.includes('#include <lights_physical_pars_fragment>') && !frag.includes('computeSpecularOcclusion')) return null;
    if (extraSamplers + 7 > this.maxTextures) return null;
    const main = frag.search(/void\s+main\s*\(\s*(void)?\s*\)/);
    if (main < 0) return null;
    const chunk = THREE.ShaderChunk.lights_fragment_begin as string;
    const re = /\bRE_Direct\s*\(\s*directLight\s*,/g;
    if (!re.test(chunk)) return null;
    const lit = chunk.replace(re, 'RE_Direct( clShade( directLight ),');
    return frag.slice(0, main) + this.src.pars + frag.slice(main)
      .replace(BEGIN, () => this.src.begin + lit)
      .replace(END, () => this.src.indirect + END);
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
    let n = (frag.match(/uniform\s+(?:highp\s+|mediump\s+|lowp\s+)?[iu]?sampler\w*/g) || []).length;
    for (const k in m) if (m[k] && m[k].isTexture) n++;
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
        const out = self.disabled ? null : self.inject(shader.fragmentShader, self.countSamplers(this, shader.fragmentShader));
        if (out === null) return;
        shader.fragmentShader = out;
        Object.assign(shader.uniforms, self.u);
      } catch (err) {
        console.warn('[citylight] skipped a material', err);
      }
    };
    const mineKey = function (this: THREE.Material) {
      return (defaultKey ? prev.toString() : prevKey.call(this)) + self.key;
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
        if (risky) { this.unpatch(m); this.rejected.add(m); } else this.patch(m);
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
    if (!programs.some((p) => p.diagnostics?.runnable === false && String(p.cacheKey).includes('citylight1'))) return;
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
