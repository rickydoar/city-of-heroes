// Instanced multi-view impostors, after slop-newyork js/tree-impostors.js (MIT). All models share one atlas and one draw.
import * as THREE from 'three';
import type { TreeModel } from './geometry';
import type { NatureTextures } from './textures';
import { AO_GLSL, CLAMP_GLSL, FOLIAGE_LIGHT, MAX_MODELS, NOISE_GLSL, WIND_GLSL, patchVertex, texUniforms, type SharedUniforms } from './materials';
import { IMPOSTOR_FADE, type QualityPreset } from './util';

const MAX_EL = 1.25;

const BAKE_VERT = /* glsl */`
attribute vec4 aTree; varying vec4 vTree; varying vec2 vUv; varying vec3 vN;
void main() { vTree = aTree; vUv = uv; vN = normalize(mat3(viewMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const BAKE_FRAG = /* glsl */`
layout(location = 0) out vec4 oA; layout(location = 1) out vec4 oB;
uniform sampler2D tLeaves; uniform sampler2D tLeafN; uniform highp sampler2DArray tBark;
varying vec4 vTree; varying vec2 vUv; varying vec3 vN;
void main() {
  float ao = clamp(vTree.y, 0.0, 1.0);
  vec3 n = normalize(vN); vec3 alb; float info;
  if (vTree.x > 9.5) {
    vec4 tx = texture(tLeaves, vUv, -0.5);
    if (tx.a < 0.45) discard;
    vec2 ln = texture(tLeafN, vUv).rg * 2.0 - 1.0;
    n = normalize(n + vec3(ln * 0.6, 0.0));
    float j = vTree.w;
    alb = tx.rgb * mix(vec3(0.92, 0.98, 1.06), vec3(1.08, 1.03, 0.92), j) * (0.88 + 0.24 * fract(j * 7.31));
    alb = mix(vec3(dot(alb, vec3(0.3, 0.6, 0.1))), alb, 0.85) * 1.25 * (ao * 0.3 + 0.7);
    info = 0.3 + 0.7 * ao;
  } else {
    if (!gl_FrontFacing) discard;
    alb = texture(tBark, vec3(vUv, floor(vTree.x + 0.5))).rgb * (ao * 0.45 + 0.55);
    info = 0.0;
  }
  n.z = max(n.z, 0.08); n = normalize(n);
  oA = vec4(sqrt(alb), 1.0);
  oB = vec4(n.xy * 0.5 + 0.5, info, 1.0);
}`;

export interface Impostors { mesh: THREE.Mesh; shadowMesh: THREE.Mesh; buffer: THREE.InstancedInterleavedBuffer; shadowBuffer: THREE.InstancedInterleavedBuffer; setCount(n: number, s: number): void; dispose(): void }
export const IMP_STRIDE = 12;

export function createImpostors(renderer: THREE.WebGLRenderer, models: TreeModel[], tex: NatureTextures, shared: SharedUniforms, q: QualityPreset): Impostors {
  const { az, el, tile } = q;
  const perRow = Math.max(1, Math.floor(4096 / (az * tile)));
  const cols = Math.min(perRow, models.length), rows = Math.ceil(models.length / cols);
  const W = cols * az * tile, H = rows * el * tile;
  const rt = new THREE.WebGLRenderTarget(W, H, { count: 2, depthBuffer: true, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });

  const info: THREE.Vector4[] = [], halves: THREE.Vector4[] = [], origin: THREE.Vector2[] = [];
  const bakeMat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: BAKE_VERT, fragmentShader: BAKE_FRAG, uniforms: texUniforms(tex), side: THREE.DoubleSide });
  const scene = new THREE.Scene();
  const mesh = new THREE.Mesh(models[0].lods[0], bakeMat);
  mesh.frustumCulled = false;
  scene.add(mesh);
  const cam = new THREE.OrthographicCamera();

  const prevRT = renderer.getRenderTarget(), prevClear = renderer.getClearColor(new THREE.Color()), prevA = renderer.getClearAlpha();
  const prevAuto = renderer.autoClear, prevShadow = renderer.shadowMap.enabled;
  renderer.shadowMap.enabled = false;
  renderer.setClearColor(0x000000, 0);
  renderer.autoClear = false;
  for (const t of rt.textures) t.mipmapsAutoUpdate = false;
  renderer.setRenderTarget(rt);
  renderer.clear();

  models.forEach((m, mi) => {
    const g = m.lods[0];
    const pos = g.attributes.position.array;
    let hw = 0;
    for (let i = 0; i < pos.length; i += 3) hw = Math.max(hw, Math.hypot(pos[i], pos[i + 2]));
    hw *= 1.03;
    const cy = m.height / 2;
    const hh: number[] = [];
    const ox = (mi % cols) * az, oy = Math.floor(mi / cols) * el;
    mesh.geometry = g;
    for (let e = 0; e < el; e++) {
      const elev = (e / (el - 1)) * MAX_EL, s = Math.sin(elev), c = Math.cos(elev);
      let h = 0;
      for (let i = 0; i < pos.length; i += 3) h = Math.max(h, Math.abs(pos[i + 1] - cy) * c + Math.hypot(pos[i], pos[i + 2]) * s);
      h *= 1.03; hh.push(h);
      cam.left = -hw; cam.right = hw; cam.top = h; cam.bottom = -h; cam.near = 0.1; cam.far = 400;
      cam.updateProjectionMatrix();
      for (let a = 0; a < az; a++) {
        const th = (a / az) * Math.PI * 2;
        cam.position.set(Math.sin(th) * c * 150, cy + s * 150, Math.cos(th) * c * 150);
        cam.lookAt(0, cy, 0);
        cam.updateMatrixWorld();
        rt.viewport.set((ox + a) * tile, (oy + e) * tile, tile, tile);
        rt.scissor.copy(rt.viewport); rt.scissorTest = true;
        renderer.setRenderTarget(rt);
        if (mi === models.length - 1 && e === el - 1 && a === az - 1) for (const t of rt.textures) t.mipmapsAutoUpdate = true;
        renderer.render(scene, cam);
      }
    }
    while (hh.length < 4) hh.push(hh[hh.length - 1]);
    info.push(new THREE.Vector4(cy, hw, 0, 0));
    halves.push(new THREE.Vector4(hh[0], hh[1], hh[2], hh[3]));
    origin.push(new THREE.Vector2(ox, oy));
  });
  rt.scissorTest = false; rt.viewport.set(0, 0, W, H);
  renderer.setRenderTarget(prevRT);
  renderer.setClearColor(prevClear, prevA);
  renderer.autoClear = prevAuto; renderer.shadowMap.enabled = prevShadow;
  bakeMat.dispose();
  while (info.length < MAX_MODELS) { info.push(new THREE.Vector4(1, 1, 0, 0)); halves.push(new THREE.Vector4(1, 1, 1, 1)); origin.push(new THREE.Vector2()); }

  const uniforms = {
    ...shared, tImpA: { value: rt.textures[0] }, tImpB: { value: rt.textures[1] },
    uImpInfo: { value: info }, uImpHalf: { value: halves }, uImpOrigin: { value: origin },
    uImpGrid: { value: new THREE.Vector4(cols * az, rows * el, tile, 0) },
  };
  const defs = `#define IAZ ${az}.0\n#define IEL ${el}.0\n#define IMAXEL ${MAX_EL.toFixed(3)}\n`;
  const varyings = `varying vec4 vImp; varying vec4 vImp2; varying vec3 vImpT; varying vec3 vR; varying vec3 vU; varying vec3 vF; varying vec4 vImpM;`;
  const vpars = /* glsl */`${defs}
  attribute vec4 iPlace; attribute vec4 iScale; attribute vec4 iTint;
  uniform vec4 uModel[${MAX_MODELS}]; uniform vec4 uImpInfo[${MAX_MODELS}]; uniform vec4 uImpHalf[${MAX_MODELS}]; uniform vec2 uImpOrigin[${MAX_MODELS}];
  uniform vec2 uCutoff;
  ${varyings}
  ${WIND_GLSL}
  vec3 nPos; vec3 nNrm;
  void nImpVertex() {
    int mi = int(iTint.w + 0.5);
    vec4 M = uModel[mi]; vec4 I = uImpInfo[mi]; vec4 Hh = uImpHalf[mi];
    vec3 sc = iScale.xyz; vec3 mid = vec3(0.0, I.x, 0.0);
    bool persp = isPerspectiveMatrix(projectionMatrix);
    vec3 back = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
    vec3 toCam = persp ? nTurn(cameraPosition - iPlace.xyz, -iPlace.w) / sc - mid : nTurn(back, -iPlace.w) / sc;
    vec3 F = normalize(toCam);
    float fl = max(length(toCam.xz), 1e-5);
    vec3 Rt = vec3(toCam.z, 0.0, -toCam.x) / fl;
    vec3 U = cross(F, Rt);
    float turn = atan(toCam.x, toCam.z) * (IAZ / 6.2831853) + IAZ;
    float row = clamp(atan(toCam.y, fl) * ((IEL - 1.0) / IMAXEL), 0.0, IEL - 1.0);
    float r0 = floor(row), r1 = min(r0 + 1.0, IEL - 1.0);
    float h0 = Hh[int(r0)], h1 = Hh[int(r1)];
    float f0 = I.x * cos(r0 / (IEL - 1.0) * IMAXEL), f1 = I.x * cos(r1 / (IEL - 1.0) * IMAXEL);
    float y = mix(min(f0 - h0, f1 - h1), max(f0 + h0, f1 + h1), position.y);
    vec3 p = mid + Rt * position.x * I.y + U * (y - length(F.xz) * I.x);
    if (!persp) p -= F * clamp((p.y - 1.0) / max(F.y, 0.05), -I.y, I.y + 0.5);
    float dist = length(iPlace.xyz + vec3(0.0, M.x * sc.y * 0.5, 0.0) - uView);
    float shown = clamp((dist / uLodScale - ${IMPOSTOR_FADE[0].toFixed(1)}) / ${(IMPOSTOR_FADE[1] - IMPOSTOR_FADE[0]).toFixed(1)}, 0.0, 1.0);
    float grown = smoothstep(uCutoff.x, uCutoff.x * 0.85, dist);
    float amp = M.y * clamp(M.x * sc.y / 11.0, 0.5, 2.2);
    vec3 sway = nSway(max(p.y, 0.0) / M.x, nGust(iPlace.xz), iScale.w * 6.2832) * amp;
    nPos = (nTurn(p * sc, iPlace.w) + sway) * grown + iPlace.xyz;
    nNrm = nTurn(F, iPlace.w);
    vImp = vec4(position.x * 0.5 + 0.5, y, turn, row);
    vImp2 = vec4(uImpOrigin[mi], shown, float(mi));
    vImpT = iTint.rgb; vImpM = vec4(M.z, M.w, I.y, fract(iScale.w * 13.7));
    vR = nTurn(Rt, iPlace.w); vU = nTurn(U, iPlace.w); vF = nNrm;
  }`;
  const fpars = /* glsl */`${defs}
  uniform sampler2D tImpA; uniform sampler2D tImpB; uniform vec4 uImpGrid;
  uniform vec4 uImpInfo[${MAX_MODELS}]; uniform vec4 uImpHalf[${MAX_MODELS}];
  ${varyings}
  ${NOISE_GLSL}
  vec4 impA; vec4 impB;
  void nImpSample() {
    int mi = int(vImp2.w + 0.5);
    vec4 Hh = uImpHalf[mi]; float cy = uImpInfo[mi].x;
    float a0 = mod(floor(vImp.z), IAZ), a1 = mod(a0 + 1.0, IAZ), fa = fract(vImp.z);
    float r0 = floor(vImp.w), fr = fract(vImp.w);
    float lodv = max(0.0, log2(max(length(vec2(dFdx(vImp.x), dFdy(vImp.x))) * uImpGrid.z, 1e-4)));
    lodv = min(lodv, 4.0);
    impA = vec4(0.0); impB = vec4(0.0); float solid = 0.0;
    for (int k = 0; k < 2; k++) {
      float w = k == 0 ? 1.0 - fr : fr;
      if (w < 0.02) continue;
      float r = min(r0 + float(k), IEL - 1.0);
      float hh = Hh[int(r)];
      float v = 0.5 + (vImp.y - cy * cos(r / (IEL - 1.0) * IMAXEL)) / (2.0 * hh);
      if (v < 0.0 || v > 1.0) continue;
      vec2 t = clamp(vec2(vImp.x, v), 0.5 / uImpGrid.z, 1.0 - 0.5 / uImpGrid.z);
      vec2 u0 = (vImp2.xy + vec2(a0, r) + t) / uImpGrid.xy, u1 = (vImp2.xy + vec2(a1, r) + t) / uImpGrid.xy;
      vec4 A0 = textureLod(tImpA, u0, lodv), A1 = textureLod(tImpA, u1, lodv);
      impA += (A0 * (1.0 - fa) + A1 * fa) * w;
      solid += max(A0.a, A1.a) * w;
      #ifndef N_DEPTH
      impB += (textureLod(tImpB, u0, lodv) * (1.0 - fa) + textureLod(tImpB, u1, lodv) * fa) * w;
      #endif
    }
    float cov = mix(impA.a, solid, 0.1) * (1.0 + lodv * 0.22);
    impA.rgb /= max(impA.a, 1e-3); impB.rgb /= max(impB.a, 1e-3);
    if (vImp2.z < 1.0) {
      float piece = smoothstep(0.1, 0.9, nNoise(vec2(vImp.x * vImpM.z * 2.0, vImp.y) * 3.0)) * 0.7;
      cov *= smoothstep(piece, piece + 0.3, vImp2.z);
    }
    impA.a = min(cov, 1.0);
  }`;

  const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, alphaTest: 0.5, roughness: 0.8 });
  mat.defines = { ...mat.defines, N_IMPOSTOR: '' };
  mat.customProgramCacheKey = () => 'nature-imp' + az + el;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = patchVertex(sh.vertexShader, vpars, 'nImpVertex();', 'nShadowPos.xyz += nNrm * vImpM.z;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${fpars}`)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${FOLIAGE_LIGHT}`)
      .replace('#include <map_fragment>', /* glsl */`
        nImpSample();
        float leaf = smoothstep(0.1, 0.3, impB.b);
        float ao = mix(0.6, clamp((impB.b - 0.3) / 0.7, 0.0, 1.0), leaf);
        vec3 alb = impA.rgb * impA.rgb * mix(vec3(1.0), vImpT, leaf);
        diffuseColor = vec4(alb, impA.a);
        nTrans = alb / (ao * 0.3 + 0.7) * vec3(1.05, 1.15, 0.6) * (ao * 0.6 + 0.4) * vImpM.x * 0.55 * leaf;
        nWrap = 0.7 * leaf; nLeafy = leaf; nSelf = mix(1.0, 0.6 + 0.35 * ao, leaf);
        float nAO = mix(0.78, ao * 0.4 + 0.6, leaf);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.9, max(vImpM.y, 0.6), leaf);')
      .replace('#include <normal_fragment_begin>', /* glsl */`
        float faceDirection = 1.0;
        vec2 nxy = impB.xy * 2.0 - 1.0;
        vec3 nv = vec3(nxy, sqrt(max(0.02, 1.0 - dot(nxy, nxy))));
        vec3 normal = normalize((viewMatrix * vec4(vR * nv.x + vU * nv.y + vF * nv.z, 0.0)).xyz);
        vec3 nonPerturbedNormal = normal;`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${AO_GLSL}`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>\n${CLAMP_GLSL}`);
  };
  const depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  depth.defines = { N_DEPTH: '' };
  depth.customProgramCacheKey = () => 'nature-impd' + az + el;
  depth.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${vpars}`).replace('#include <begin_vertex>', 'nImpVertex(); vec3 transformed = nPos;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\n${fpars}`).replace('#include <map_fragment>', 'nImpSample(); if (impA.a < 0.5) discard;');
  };

  const make = (cap: number) => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 0.5, 0, 1, 0.5, 0, -1, 1, 0, 1, 1, 0], 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(18).fill(0).map((_, i) => (i % 3 === 2 ? 1 : 0)), 3));
    g.setIndex([0, 1, 3, 0, 3, 2, 2, 3, 5, 2, 5, 4]);
    const buf = new THREE.InstancedInterleavedBuffer(new Float32Array(cap * IMP_STRIDE), IMP_STRIDE);
    ['iPlace', 'iScale', 'iTint'].forEach((n, k) => g.setAttribute(n, new THREE.InterleavedBufferAttribute(buf, 4, k * 4)));
    g.instanceCount = 0;
    return { g, buf };
  };
  const main = make(q.maxImpostors), sh = make(Math.min(q.maxImpostors, 6000));
  const m = new THREE.Mesh(main.g, mat);
  m.frustumCulled = false; m.receiveShadow = true; m.name = 'nature-impostors'; m.userData.cityLight = true;
  // Shadow-only subset: drawn in the shadow pass, invisible to the camera.
  const hidden = new THREE.ShaderMaterial({ colorWrite: false, depthWrite: false, vertexShader: 'void main(){ gl_Position = vec4(2.0, 2.0, 2.0, 1.0); }', fragmentShader: 'void main(){ discard; }' });
  const s = new THREE.Mesh(sh.g, hidden);
  s.frustumCulled = false; s.castShadow = true; s.customDepthMaterial = depth; s.name = 'nature-impostor-shadows';
  const set = (o: { g: THREE.InstancedBufferGeometry; buf: THREE.InstancedInterleavedBuffer }, mesh: THREE.Mesh, n: number) => {
    o.g.instanceCount = n; mesh.visible = n > 0;
    if (n) { o.buf.clearUpdateRanges(); o.buf.addUpdateRange(0, n * IMP_STRIDE); o.buf.needsUpdate = true; }
  };
  m.visible = s.visible = false;
  return {
    mesh: m, shadowMesh: s, buffer: main.buf, shadowBuffer: sh.buf,
    setCount(n, k) { set(main, m, n); set(sh, s, k); },
    dispose() { rt.dispose(); mat.dispose(); depth.dispose(); hidden.dispose(); main.g.dispose(); sh.g.dispose(); },
  };
}
