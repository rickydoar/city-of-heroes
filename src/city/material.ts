import * as THREE from 'three';
import { getAtlas, getNoise } from './atlas';
import { texArrays, ensureTexArrays } from './assets';
import { U } from './util';

const VPARS = /* glsl */`
attribute vec4 aMat; attribute vec4 aAux; attribute float aTex;
attribute vec4 iTint; attribute vec4 iDent; attribute vec4 iDmg; attribute vec4 iMisc;
uniform float uTime; uniform vec2 uWind;
varying vec4 vMat; varying vec4 vDmg; varying vec4 vMisc; varying vec3 vLocal; varying float vDent; varying float vSeed;
varying vec3 vTint; varying float vLayer; varying vec2 vCUv; varying vec3 vWN;
float ch(vec3 p){ p = fract(p*0.3183099+.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float vn(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.-2.*f);
  return mix(mix(mix(ch(i),ch(i+vec3(1,0,0)),f.x),mix(ch(i+vec3(0,1,0)),ch(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(ch(i+vec3(0,0,1)),ch(i+vec3(1,0,1)),f.x),mix(ch(i+vec3(0,1,1)),ch(i+vec3(1,1,1)),f.x),f.y),f.z); }
vec3 deform(vec3 p, inout vec3 n){
  vDent = 0.0;
  if (aAux.z > 0.5 && aAux.z < 1.5) {
    float c = cos(iMisc.x), s = sin(iMisc.x);
    mat2 R = mat2(c, -s, s, c);
    p.yz = aAux.xy + R*(p.yz - aAux.xy); n.yz = R*n.yz;
    return p;
  }
  if (aAux.z > 1.5 && aAux.z < 2.5) {
    float c = cos(uTime*9.0), s = sin(uTime*9.0);
    mat2 R = mat2(c, -s, s, c);
    p.xz = aAux.xy + R*(p.xz - aAux.xy); n.xz = R*n.xz;
  }
  if (aAux.z > 2.5 && aAux.z < 3.5) {
    float k = abs(p.x);
    if (iMisc.x < -50.0) { p.z += k*0.75; p.x *= 0.16; p.y -= k*0.05; }
    else { float ph = sin(iMisc.x); p.y += ph * k * 0.8; p.x *= 1.0 - 0.2*abs(ph); }
  }
  if (aMat.w > 2.5 && aMat.w < 3.5) {
    vec3 o = instanceMatrix[3].xyz;
    float w = aAux.w * (sin(uTime*1.3 + o.x*0.3 + p.y*0.7) * 0.6 + sin(uTime*3.7 + p.x*3.0 + p.z*2.0) * 0.25);
    p.xz += uWind * w * 0.05; p.y += w*0.015;
  }
  if (iDent.w > 0.001) {
    vec3 d = p - iDent.xyz;
    float rad = 0.5 + iDent.w*1.7;
    float f = 1.0 - smoothstep(0.0, rad, length(d*vec3(1.0,1.25,0.85)));
    vec3 inward = normalize(vec3(-iDent.x*1.6, -max(iDent.y-0.6,0.0)*1.2 - 0.05, -iDent.z*0.55) + 1e-4);
    vec3 q = p*4.0 + iTint.a;
    vec3 w = vec3(vn(q), vn(q+7.1), vn(q+13.7)) - 0.5;
    float crease = abs(vn(p*vec3(3.,9.,3.)+iTint.a)-0.5);
    p += inward * f*f * iDent.w * 1.1 + w * 0.16 * f - n*crease*0.12*f;
    n = normalize(n + w * 1.6 * f + (d/rad)*0.8*f);
    vDent = f;
  }
  if (iDmg.y > 0.001) {
    float k = iDmg.y;
    vec3 q = p*1.8 + iTint.a*3.0;
    vec3 w = vec3(vn(q), vn(q+5.2), vn(q+9.4)) - 0.5;
    vec3 w2 = vec3(vn(q*3.1), vn(q*3.1+3.3), vn(q*3.1+8.8)) - 0.5;
    p += (w*0.22 + w2*0.06)*k;
    p.y -= max(p.y-0.9, 0.0) * 0.4 * k * (0.5+w.x);
    p.z *= 1.0 - 0.07*k*(0.5+abs(w.z));
    n = normalize(n + (w + w2)*1.4*k);
    vDent = max(vDent, k*clamp(0.4+w.x*1.5,0.0,1.0));
  }
  return p;
}
`;

const FPARS = /* glsl */`
uniform float uTime; uniform float uNight; uniform sampler2D uNoise; uniform sampler2D uAtlas;
uniform mediump sampler2DArray uAlb; uniform mediump sampler2DArray uDat;
uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uAmb;
varying vec4 vMat; varying vec4 vDmg; varying vec4 vMisc; varying vec3 vLocal; varying float vDent; varying float vSeed;
varying vec3 vTint; varying float vLayer; varying vec2 vCUv; varying vec3 vWN;
uniform sampler2D uRefl;
// Street-canyon structure multiplied into sky reflections, so paint and glass mirror buildings.
vec3 streetRefl(vec3 r, vec3 wp, float lod){
  float az = atan(r.z, r.x)*0.15915 + 0.5 + (wp.x+wp.z)*0.004;
  float el = asin(clamp(r.y,-1.,1.))*0.3183 + 0.5;
  // stretch the skyline upward to read as a denser downtown
  float v = el > 0.5 ? 0.5 + (el-0.5)*0.55 : el;
  vec3 c = textureLod(uRefl, vec2(az, v), lod).rgb*2.0;
  return mix(c, vec3(1.0), smoothstep(0.75, 1.0, el));
}
`;

const reflTex = { value: null as THREE.Texture | null };
export async function loadReflections() {
  try {
    const t = await new THREE.TextureLoader().loadAsync(import.meta.env.BASE_URL + 'city/refl.webp');
    t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; reflTex.value = t;
  } catch (e) { console.warn('[city] reflection map unavailable', e); }
}

function patchVertex(sh: THREE.WebGLProgramParametersWithUniforms) {
  Object.assign(sh.uniforms, { uTime: U.uTime, uWind: U.uWind, uNight: U.uNight, uSunDir: U.uSunDir, uSunCol: U.uSunCol, uAmb: U.uAmb,
    uNoise: { value: getNoise() }, uAtlas: { value: getAtlas() }, uAlb: texArrays.albedo, uDat: texArrays.data, uRefl: reflTex });
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\n' + VPARS)
    .replace('void main() {', `void main() {
 vec3 cN = normal; vec3 cP = deform(position, cN);
 vMat=aMat; vDmg=iDmg; vMisc=iMisc; vLocal=position; vSeed=iTint.a; vTint=iTint.rgb; vLayer=aTex; vCUv=uv;
 vWN = normalize(mat3(modelMatrix)*mat3(instanceMatrix)*cN);`)
    .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = cN;')
    .replace('#include <begin_vertex>', 'vec3 transformed = cP;');
}

const SAMPLE = /* glsl */`
  float kind = floor(vMat.w+0.5);
  bool layered = vLayer > -0.5;
  vec3 tuv = vec3(vCUv, max(vLayer,0.0));
  vec4 alb = layered ? texture(uAlb, tuv) : vLayer < -1.5 ? vec4(1.0) : texture2D(uAtlas, vCUv);
  if (kind == 5.0) { } else if (alb.a < 0.42) discard;
`;

const cache = new Map<string, { mat: THREE.MeshStandardMaterial; depth: THREE.MeshDepthMaterial }>();
export type MatKind = 'prop' | 'vehicle' | 'foliage';
let useCoat = true;
export function setMaterialQuality(high: boolean) { useCoat = high; }

export function cityMaterial(kind: MatKind = 'prop') {
  const hit = cache.get(kind);
  if (hit) return hit;
  ensureTexArrays();
  if (!reflTex.value) { const t = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1); t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; reflTex.value = t; }
  const veh = kind === 'vehicle', fol = kind === 'foliage';
  const params: THREE.MeshStandardMaterialParameters = { vertexColors: true, roughness: 1, metalness: 1, side: fol || veh ? THREE.DoubleSide : THREE.FrontSide };
  const mat: THREE.MeshStandardMaterial = veh && useCoat ? new THREE.MeshPhysicalMaterial({ ...params, clearcoat: 1, clearcoatRoughness: 0.06 }) : new THREE.MeshStandardMaterial(params);
  mat.defines = { ...(mat.defines ?? {}), ...(veh ? { CITY_VEH: '' } : {}), ...(fol ? { CITY_FOL: '' } : {}) };
  mat.onBeforeCompile = (sh) => {
    patchVertex(sh);
    let f = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FPARS)
      .replace('#include <map_fragment>', SAMPLE + `
      vec4 dat = layered ? texture(uDat, tuv) : vec4(0.5,0.5,1.0,1.0);
      vec3 dp1 = dFdx(-vViewPosition), dp2 = dFdy(-vViewPosition); vec2 du1 = dFdx(vCUv), du2 = dFdy(vCUv);
      float glow = floor(vMat.z+0.5);
      float cRough = vMat.x*dat.b, cMetal = vMat.y*dat.a;
      vec3 base = alb.rgb * vColor.rgb;
      float paintK = kind==1.0 ? 1.0 : kind==5.0 ? alb.a : 0.0;
      bool isGlass = kind==2.0, isLeaf = kind==3.0;
      base *= mix(vec3(1.0), vTint, isLeaf ? 1.0 : paintK);
      vec2 nuv = vLocal.zy*0.45 + vec2(vLocal.x*0.31, vLocal.x*0.17) + vSeed;
      vec4 nz = texture2D(uNoise, nuv);
      vec4 nf = texture2D(uNoise, nuv*4.3);
      float coat = paintK, occ = 1.0;
      #ifdef CITY_VEH
        // white and silver paints are less metallic than dark ones
        float tl = dot(vTint, vec3(0.33));
        cMetal = mix(cMetal, mix(0.65, 0.15, smoothstep(0.3,0.8,tl)), paintK);
        cRough = mix(cRough, 0.38, paintK);
        float road = (1.0 - smoothstep(0.1, 0.75, vLocal.y + (nz.r-0.5)*0.5)) * (0.25 + 0.5*fract(vSeed*7.13));
        base = mix(base, vec3(0.16,0.14,0.12), road*0.55*(1.0-float(isGlass)));
        cRough = mix(cRough, 0.8, road*0.7); coat *= 1.0-road;
        occ = mix(0.35, 1.0, smoothstep(0.05, 0.7, vLocal.y)) * mix(0.5, 1.0, smoothstep(-0.8, 0.1, vWN.y));
      #else
        occ = mix(0.55, 1.0, smoothstep(0.0, 0.5, vLocal.y));
        if (kind==4.0) { base *= 0.8+0.4*nz.r; }
        if (!layered && !isGlass && glow < 0.5) { base *= 0.86+0.28*nf.r; cRough = clamp(cRough+(nz.g-0.5)*0.25, 0.05, 1.0); }
      #endif
      if (isGlass) { base = vec3(0.012,0.014,0.016); cRough = 0.03; cMetal = 0.0; coat = 1.0; }
      if (vDent > 0.01 && !isGlass && !isLeaf) {
        float sc = smoothstep(0.62, 0.8, nf.a*0.55 + nz.g*0.3 + vDent*0.35);
        base = mix(base, vec3(0.23,0.22,0.21)*(0.7+0.6*nf.r), sc*0.75);
        base *= 1.0 - 0.25*vDent*nz.b;
        cRough = mix(cRough, 0.55, max(sc, vDent*0.5)); cMetal = mix(cMetal, 0.6, sc); coat *= 1.0 - vDent;
      }
      if (isGlass && (vDmg.z > 0.01 || vDent > 0.05)) {
        float cr = max(vDmg.z, vDent*1.5);
        float web = abs(fract(nz.g*7.0 + nf.r*0.6)-0.5);
        float crack = (1.0-smoothstep(0.0,0.05,web)) * smoothstep(0.05,0.4,cr + (nz.b-0.5));
        base = mix(base, vec3(0.42,0.45,0.46), crack*0.7 + 0.1*cr*nf.a);
        cRough = mix(cRough, 0.45, clamp(cr,0.,1.)); coat *= 1.0-clamp(cr,0.,1.);
        if (cr > 0.55 && nz.b + nf.r*0.15 < (cr-0.55)*2.0) { base = vec3(0.008); cRough = 1.0; occ = 0.1; }
      }
      float burnt = 0.0;
      if (vDmg.x > 0.001) {
        burnt = smoothstep(0.0, 0.35, vDmg.x*1.4 - nz.r*0.45);
        vec3 soot = mix(vec3(0.018,0.017,0.016), vec3(0.11,0.055,0.03), smoothstep(0.5,0.8,nz.g*0.7+nf.g*0.4));
        soot = mix(soot, vec3(0.16,0.15,0.14), smoothstep(0.7,0.9,nf.b)*0.5);
        base = mix(base, soot*(0.6+0.8*nf.a), burnt);
        cRough = mix(cRough, 0.9, burnt); cMetal = mix(cMetal, 0.2, burnt); coat *= 1.0-burnt;
        if (isLeaf && nf.a < vDmg.x*0.9) discard;
      }
      if (vMisc.z > 0.001) {
        float fr = smoothstep(0.25, 0.6, vMisc.z*0.9 + (nz.g-0.5)*0.7 + (nf.a-0.5)*0.3);
        base = mix(base, vec3(0.6,0.72,0.82), fr*0.75);
        cRough = mix(cRough, 0.25, fr); cMetal *= 1.0-fr;
      }
      diffuseColor.rgb = base;`)
      .replace('#include <color_fragment>', '')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = cRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = cMetal;')
      .replace('#include <normal_fragment_maps>', `
      #ifdef CITY_FOL
        if (isLeaf) normal = normalize(vNormal);
      #endif
      if (layered) {
        vec3 q1 = cross(dp2, normal), q0 = cross(normal, dp1);
        vec3 T = q1*du1.x + q0*du2.x, B = q1*du1.y + q0*du2.y;
        float det = max(dot(T,T), dot(B,B));
        if (det > 0.0) {
          float s = inversesqrt(det);
          vec2 mn = dat.rg*2.0-1.0;
          normal = normalize(mat3(T*s, -B*s, normal) * vec3(mn, sqrt(max(0.0,1.0-dot(mn,mn)))));
        }
      }`)
      .replace('#include <emissivemap_fragment>', `
      if (glow > 0.5 && burnt < 0.5) {
        float e = 0.0; float st = vMisc.y; vec3 ec = base;
        if (glow==1.0) { e = st > 0.5 ? 0.6 + uNight*6.0 : 0.0; ec = mix(base, vec3(1.0,0.95,0.88), 0.6); }
        else if (glow==2.0) { e = st > 1.5 ? 3.5 : st > 0.5 ? 0.25 + uNight*1.8 : 0.0; ec = vec3(1.0,0.04,0.02)*(0.4+dot(base,vec3(0.6))); }
        else if (glow==3.0) { e = st < -0.5 ? 0.0 : uNight*8.0; ec = vec3(1.0,0.78,0.52); }
        else if (glow==4.0) e = st < -0.5 ? 0.0 : 0.25 + uNight*1.4;
        else if (glow<7.5) { e = abs(st - (glow-4.0)) < 0.5 ? 6.0 : 0.0; if (e==0.0) diffuseColor.rgb *= 0.12; }
        else if (glow==8.0) { e = step(0.5, fract(uTime*2.2+vSeed)) * step(0.35, fract(uTime*9.0)) * 8.0 * step(0.5, st); ec = vec3(1.0,0.05,0.03); }
        else if (glow==9.0) { e = step(0.5, fract(uTime*2.2+vSeed+0.5)) * step(0.35, fract(uTime*9.0)) * 10.0 * step(0.5, st); ec = vec3(0.05,0.2,1.0); }
        else if (glow==10.0) e = smoothstep(0.85,1.0,fract(uTime*0.8+vSeed)) * 10.0;
        else e = st < -0.5 ? 0.0 : uNight*1.5;
        totalEmissiveRadiance += ec * e;
      }
      if (vDmg.w > 0.001) totalEmissiveRadiance += vec3(1.0,0.25,0.04) * vDmg.w * smoothstep(0.68,0.9,nf.b*0.6+nz.b*0.5+0.06*sin(uTime*3.0+nz.r*9.0)) * 2.5;
      if (vMisc.w > 0.001) totalEmissiveRadiance += vec3(0.45,0.65,1.0) * vMisc.w * (1.0-smoothstep(0.0,0.025,abs(texture2D(uNoise, nuv*0.8+floor(uTime*20.0)*0.13).r-0.5))) * 6.0;
      if (isLeaf) {
        vec3 vd = normalize(vViewPosition);
        float back = pow(max(dot(-vd, normalize((viewMatrix*vec4(uSunDir,0.0)).xyz)), 0.0), 3.0);
        totalEmissiveRadiance += base * (uSunCol*back*0.35 + uAmb*0.12);
      }`)
      .replace('#include <lights_physical_fragment>', THREE.ShaderChunk.lights_physical_fragment
        .replace('material.clearcoat = clearcoat;', 'material.clearcoat = clearcoat*coat;')
        .replace('material.specularColor = min(', 'if (isGlass) specularIntensityFactor = 1.6;\n material.specularColor = min('))
      .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\n' + (veh ? `
      #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
        vec3 wpW = cameraPosition + transpose(mat3(viewMatrix)) * (-vViewPosition);
        vec3 rW = inverseTransformDirection(reflect(-geometryViewDir, normal), viewMatrix);
        vec3 sr = mix(streetRefl(rW, wpW, material.roughness*8.0), vec3(0.75), smoothstep(0.3,0.8,material.roughness));
        radiance *= sr * (isGlass ? 1.8 : 1.0);
        #ifdef USE_CLEARCOAT
          clearcoatRadiance *= streetRefl(rW, wpW, 0.5);
        #endif
      #endif` : ''))
      .replace('#include <aomap_fragment>', `
      reflectedLight.indirectDiffuse *= occ; reflectedLight.indirectSpecular *= occ;
      #ifdef USE_CLEARCOAT
        clearcoatSpecularIndirect *= occ;
      #endif`);
    if (!(veh && useCoat)) f = f.replace('cMetal = 0.0; coat = 1.0; }', 'base = vec3(0.05,0.055,0.06); cMetal = 0.6; }');
    sh.fragmentShader = f;
  };
  mat.customProgramCacheKey = () => 'city-' + kind + (useCoat ? 'c' : '');
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (sh) => {
    patchVertex(sh);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uAtlas; uniform mediump sampler2DArray uAlb; varying vec4 vMat; varying float vLayer; varying vec2 vCUv;')
      .replace('#include <map_fragment>', SAMPLE);
  };
  depth.customProgramCacheKey = () => 'city-depth';
  const r = { mat, depth };
  cache.set(kind, r);
  return r;
}

/** Per-instance visual state shared by everything drawn with the city material. */
export class Look {
  m = new THREE.Matrix4();
  tint = new THREE.Color(1, 1, 1);
  seed = Math.random() * 10;
  dent = new THREE.Vector4(0, 0, 0, 0);
  char = 0; crush = 0; glass = 0; heat = 0;
  anim = 0; state = 0; frost = 0; shock = 0;
}

/** Growable instanced batch, refilled every frame. */
export class Batch {
  mesh!: THREE.InstancedMesh;
  private attrs: THREE.InstancedBufferAttribute[] = [];
  n = 0;
  constructor(private parent: THREE.Object3D, public geo: THREE.BufferGeometry, public cap = 16, public shadow = true, public kind: MatKind = 'prop') { this.make(); }
  private make() {
    const { mat, depth } = cityMaterial(this.kind);
    const old = this.mesh;
    const g = new THREE.BufferGeometry();
    for (const k in this.geo.attributes) g.setAttribute(k, this.geo.attributes[k]);
    g.setIndex(this.geo.index);
    const mesh = new THREE.InstancedMesh(g, mat, this.cap);
    mesh.customDepthMaterial = depth;
    mesh.frustumCulled = false; mesh.castShadow = this.shadow; mesh.receiveShadow = true;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const prev = this.attrs;
    this.attrs = ['iTint', 'iDent', 'iDmg', 'iMisc'].map((k, i) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
      if (prev[i]) (a.array as Float32Array).set(prev[i].array);
      g.setAttribute(k, a);
      return a;
    });
    if (old) { (mesh.instanceMatrix.array as Float32Array).set(old.instanceMatrix.array); this.parent.remove(old); old.dispose(); }
    mesh.count = 0;
    this.mesh = mesh; this.parent.add(mesh);
  }
  add(l: Look) {
    if (this.n >= this.cap) { this.cap *= 2; this.make(); }
    const i = this.n++, o = i * 4;
    l.m.toArray(this.mesh.instanceMatrix.array as Float32Array, i * 16);
    const A = this.attrs, t = A[0].array as Float32Array, d = A[1].array as Float32Array, g = A[2].array as Float32Array, m = A[3].array as Float32Array;
    t[o] = l.tint.r; t[o + 1] = l.tint.g; t[o + 2] = l.tint.b; t[o + 3] = l.seed;
    d[o] = l.dent.x; d[o + 1] = l.dent.y; d[o + 2] = l.dent.z; d[o + 3] = l.dent.w;
    g[o] = l.char; g[o + 1] = l.crush; g[o + 2] = l.glass; g[o + 3] = l.heat;
    m[o] = l.anim; m[o + 1] = l.state; m[o + 2] = l.frost; m[o + 3] = l.shock;
  }
  flush() {
    const mesh = this.mesh;
    mesh.count = this.n; mesh.visible = this.n > 0;
    if (this.n) {
      for (const a of [mesh.instanceMatrix, ...this.attrs]) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * a.itemSize); a.needsUpdate = true; }
    }
    this.n = 0;
  }
}
