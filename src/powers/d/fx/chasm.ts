import * as THREE from 'three';
import type { Shared } from './particles';
import { textures, col, clamp, easeOut, rnd, v3, type Col, type V3 } from './util';

/**
 * A trench torn into the ground. The opening is a ground-hugging strip whose fragment shader
 * ray-marches a V-shaped cavity below the surface, so the street reads as genuinely split open
 * on top of any world geometry. In the engine it is projected from scene depth before fog;
 * elsewhere it is a strip laid over the collision floor.
 */
const VERT = /* glsl */ `
attribute vec3 aSide; attribute vec4 aInfo; // x across (m), y along (m), z half width, w 0..1 along
varying vec3 vW; varying vec3 vSide; varying vec4 vInfo;
void main(){
  vW = (modelMatrix * vec4(position,1.0)).xyz; vSide = aSide; vInfo = aInfo;
  // Pull depth toward the camera so road meshes lying a little above the collision floor don't hide the strip.
  vec3 toC = cameraPosition - vW; float L = length(toC); vec3 n = toC / max(L, 1e-3);
  float pull = min(min(0.3 / max(n.y, 0.08), 3.0), L * 0.5);
  gl_Position = projectionMatrix * viewMatrix * vec4(vW + n * pull, 1.0);
}`;
const VERT_PROJ = /* glsl */ `void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const HEAD = /* glsl */ `
uniform sampler2D uNoise, tRock, tRockN, tDirt, tAsph, tLava; uniform vec3 uSun, uSunCol, uAmb, uGlow;
uniform float uOpen, uFront, uLen, uDepth, uSeed, uFade, uHeat, uTime;
#ifdef PROJECTED
uniform sampler2D tDepth, tHeights; uniform mat4 uInvVP; uniform vec2 uRes; uniform vec3 uA, uSide; uniform vec3 uBox; // x half width, y extent, z samples
vec3 vW; vec4 vInfo; vec3 vSide;
#else
varying vec3 vW; varying vec3 vSide; varying vec4 vInfo;
#endif
`;
const BODY = /* glsl */ `
float nz(vec2 p){ return textureLod(uNoise, p, 0.0).r; }
float halfW(float s){
  float f = s / uLen;
  float taper = smoothstep(0.0, min(0.12, 7.0 / uLen), f) * smoothstep(1.0, 1.0 - min(0.18, 12.0 / uLen), f);
  float front = smoothstep(uFront, uFront - 6.0, s);
  float w = vInfo.z * (0.55 + 0.9 * nz(vec2(s * 0.021 + uSeed, 0.3)));
  return w * taper * front * uOpen;
}
float centre(float s){ return (nz(vec2(s * 0.013 + uSeed, 0.7)) - 0.5) * vInfo.z * 1.6 + (nz(vec2(s * 0.09, uSeed)) - 0.5) * vInfo.z * 0.5; }
// signed: >0 inside the cavity. q = (across, depth, along)
float cav(vec3 q){
  float w = halfW(q.z); float D = uDepth * clamp(w / max(vInfo.z, 0.01), 0.0, 1.3);
  float x = q.x - centre(q.z);
  float t = clamp(q.y / max(D, 0.01), 0.0, 1.0);
  float rough = (nz(vec2(q.z * 0.045 + sign(x) * 0.37, q.y * 0.06)) - 0.5) * 1.1 + (nz(vec2(q.z * 0.16 + 0.5, q.y * 0.2 + sign(x))) - 0.5) * 0.4;
  float ww = w * (1.0 - t * 0.75) + rough * w * 0.45;
  return min(ww - abs(x), D - q.y);
}
#ifdef PROJECTED
float groundAt(float s){ float fi = clamp(s / uLen, 0.0, 1.0) * (uBox.z - 1.0); int i0 = int(floor(fi)); int i1 = min(i0 + 1, int(uBox.z) - 1); return mix(texelFetch(tHeights, ivec2(i0, 0), 0).r, texelFetch(tHeights, ivec2(i1, 0), 0).r, fract(fi)); }
#endif
void main(){
#ifdef PROJECTED
  vec2 suv = gl_FragCoord.xy / uRes; float dz = textureLod(tDepth, suv, 0.0).r;
  vec4 wp = uInvVP * vec4(suv * 2.0 - 1.0, min(dz, 0.99999) * 2.0 - 1.0, 1.0); vW = wp.xyz / wp.w; vSide = uSide;
  vec3 gn = normalize(cross(dFdx(vW), dFdy(vW)));
  vec3 fw = vec3(uSide.z, 0.0, -uSide.x);
  vec3 rel = vW - uA; float ps = dot(rel, fw); float pa = dot(rel, uSide);
  float dy = vW.y - groundAt(ps);
  if (dz >= 1.0 || dy < -0.6) {
    // The world cut a real hole here (or a crater): shade the opening where the view ray crosses the street plane.
    vec3 rd = normalize(vW - cameraPosition);
    if (rd.y > -0.01) discard;
    float h = uA.y; vec3 hit = cameraPosition;
    for (int i = 0; i < 3; i++) { hit = cameraPosition + rd * ((h - cameraPosition.y) / rd.y); h = groundAt(dot(hit - uA, fw)); }
    if (dot(hit - cameraPosition, rd) < 0.0) discard;
    vW = hit; rel = vW - uA; ps = dot(rel, fw); pa = dot(rel, uSide); dy = 0.0; gn = vec3(0.0, 1.0, 0.0);
    // Only fill the opening itself; leave the surroundings to whatever was drawn.
    vInfo = vec4(pa, ps, uBox.x, ps / uLen);
    if (ps < 0.0 || ps > uLen || abs(pa - centre(ps)) > halfW(ps) * 1.6 + 0.3) discard;
  }
  if (ps < 0.0 || ps > uLen || abs(pa) > uBox.y) discard;
  float tol = 0.45 + abs(pa) * 0.12;
  // Only ground receives the opening: curbs do, bodies and walls standing over it don't.
  if (dy > tol) discard;
  if (dy > 0.12 && abs(gn.y) < 0.6) discard;
  vInfo = vec4(pa, ps, uBox.x, ps / uLen);
#endif
  vec3 side = normalize(vSide); vec3 fwd = vec3(side.z, 0.0, -side.x);
  float across = vInfo.x; float s = vInfo.y;
  float w = halfW(s); float x = across - centre(s);
  vec3 V = normalize(vW - cameraPosition);
  vec3 d = vec3(dot(V, side), -V.y, dot(V, fwd));
  vec2 gp = vW.xz;
  // fractured margin around the opening
  float edgeN = nz(gp * 0.35) * 0.6 + texture2D(uNoise, gp * 0.08).g * 0.6;
  float outside = abs(x) - w;
  vec3 q = vec3(across, 0.0, s);
  vec2 gx = dFdx(gp) * 0.3, gy = dFdy(gp) * 0.3;
  float c0 = w > 0.02 ? cav(q) : -1.0;
  if (c0 <= 0.0) {
    float m = (1.0 - smoothstep(0.0, 1.0, outside / (0.6 + w * 1.3 + 0.4) + (edgeN - 0.5) * 0.9)) * step(0.02, w);
    // radiating hairline cracks
    float cr = texture2D(uNoise, vec2(s * 0.05, across * 0.02 + uSeed)).g;
    float crack = smoothstep(0.86, 0.93, cr) * (1.0 - smoothstep(0.0, w * 3.0 + 2.0, outside)) * step(0.02, w);
    vec3 dirt = texture2D(tDirt, gp * 0.45).rgb; dirt = mix(vec3(dot(dirt, vec3(0.33))), dirt, 0.35) * 0.4;
    float a = max(smoothstep(0.25, 0.6, m) * 0.92, crack);
    vec3 c = mix(dirt, vec3(0.01), crack) * (uAmb + uSunCol * max(uSun.y, 0.0) * 1.5);
    c *= mix(0.35, 1.0, smoothstep(0.0, 0.8, outside));
    if (a * uFade < 0.004) discard;
    gl_FragColor = vec4(c + uGlow * crack * uHeat, a * uFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }
  float t = 0.0; float stp = max(0.05, w * 0.07); vec3 p = q; float lo = 0.0;
  for (int i = 0; i < 64; i++) { lo = t; t += stp; p = q + d * t; float cc = cav(p); if (cc < 0.0) break; stp = clamp(cc * 0.5, 0.04, max(0.1, w * 0.5)); }
  float hi = t;
  for (int i = 0; i < 5; i++) { float mid = (lo + hi) * 0.5; if (cav(q + d * mid) < 0.0) hi = mid; else lo = mid; }
  p = q + d * hi;
  float e = 0.3;
  vec3 n = normalize(vec3(cav(p + vec3(e,0,0)) - cav(p - vec3(e,0,0)), cav(p + vec3(0,e,0)) - cav(p - vec3(0,e,0)), cav(p + vec3(0,0,e)) - cav(p - vec3(0,0,e))) + 1e-5);
  vec2 uv = vec2(p.z, p.y) * 0.3 + (p.x > centre(p.z) ? 0.5 : 0.0);
  vec3 alb = textureGrad(tRock, uv, gx, gy).rgb; alb = mix(vec3(dot(alb, vec3(0.33))), alb, 0.6);
  vec3 nm = textureGrad(tRockN, uv, gx, gy).xyz * 2.0 - 1.0;
  // road cross-section: asphalt crust, gravel bed, then earth and rock
  float crust = 1.0 - smoothstep(0.25, 0.4, p.y + nm.x * 0.1);
  float bed = 1.0 - smoothstep(0.8, 1.8, p.y + nm.y * 0.6);
  alb = mix(alb, textureGrad(tDirt, uv * 1.3, gx, gy).rgb * 0.6, bed);
  alb = mix(alb, textureGrad(tAsph, uv * 2.0, gx, gy).rgb * 0.6, crust);
  vec3 L = vec3(dot(uSun, side), -uSun.y, dot(uSun, fwd));
  n = normalize(n + vec3(0.0, nm.y, nm.x) * 0.6);
  float D = uDepth; float depthF = clamp(p.y / D, 0.0, 1.0);
  // sun reaches only the upper lip on the far wall
  float sh = 0.0; for (int i = 1; i <= 4; i++) { vec3 sp = p + n * 0.2 + L * (float(i) * w * 0.35); sh += (sp.y < 0.0 ? 1.0 : smoothstep(-0.3, 0.5, cav(sp))) * 0.25; }
  sh *= 1.0 - smoothstep(0.1, 0.6, depthF);
  float ao = pow(1.0 - depthF, 3.0) * 0.8;
  alb = mix(vec3(dot(alb, vec3(0.33))), alb, 0.55);
  vec3 c = alb * (uAmb * ao * 0.9 + uSunCol * max(dot(n, L), 0.0) * sh * 1.1 * smoothstep(0.1, 0.45, uSun.y));
  if (uHeat > 0.0) { vec3 lv = texture2D(tLava, uv * 0.7 + vec2(uTime * 0.02, 0.0)).rgb; c += uGlow * (lv.r * 2.0 + 0.15) * smoothstep(0.15, 0.9, depthF) * uHeat + uGlow * 0.12 * depthF * uHeat; }
  gl_FragColor = vec4(c, uFade);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export interface Chasm { open: number; front: number; len: number; width: number; pts: V3[]; close(sec?: number): void; at(s: number): V3; mesh: THREE.Mesh }
/** The engine's optional post hook (see engine notes). */
export interface PostCtx { renderer: THREE.WebGLRenderer; camera: THREE.Camera; target: THREE.WebGLRenderTarget; depth: THREE.Texture; width: number; height: number }
export type AddPostHook = (stage: 'afterOpaque' | 'afterFog', fn: (c: PostCtx) => void) => () => void;
export interface GroundCut { id: string; x: number; z: number; r: number; scorch?: number; duration: number }
let cutSeq = 0;
interface Rec { cuts: GroundCut[]; nextCut: number; c: Chasm; u: Record<string, THREE.IUniform>; t: number; life: number; closing: number; closeT: number; speed: number; heights?: THREE.Texture }

export class Chasms {
  group = new THREE.Group();
  private list: Rec[] = [];
  private proj = new THREE.Scene();
  private pu = { tDepth: { value: null as THREE.Texture | null }, uInvVP: { value: new THREE.Matrix4() }, uRes: { value: new THREE.Vector2() } };
  private unhook: (() => void) | null = null;
  constructor(private shared: Shared, private ground: (p: V3) => V3, addHook?: AddPostHook, private cut?: (c: GroundCut) => void) {
    // With scene depth available the opening is projected onto whatever ground was actually drawn.
    if (addHook) this.unhook = addHook('afterOpaque', (c) => {
      if (!this.list.length) return;
      this.pu.tDepth.value = c.depth; this.pu.uRes.value.set(c.width, c.height);
      this.pu.uInvVP.value.multiplyMatrices(c.camera.projectionMatrix, c.camera.matrixWorldInverse).invert();
      c.renderer.render(this.proj, c.camera);
    });
  }

  /** `front` (metres revealed) can be driven by the caller; otherwise it opens at `speed` m/s. */
  add(a: V3, b: V3, width: number, o: { depth?: number; life?: number; speed?: number; heat?: Col; manual?: boolean } = {}): Chasm {
    const T = textures();
    const dir = v3(b.x - a.x, 0, b.z - a.z); const len = Math.max(1, dir.length()); dir.normalize();
    const side = v3(-dir.z, 0, dir.x);
    const segs = clamp(Math.ceil(len / 1.5), 4, 120); const ext = width * 4.5 + 3;
    const pts: V3[] = []; let y = a.y;
    for (let i = 0; i <= segs; i++) { // follow the terrain from the start point so hills are climbed
      const s = (i / segs) * len; const c = this.ground(v3(a.x + dir.x * s, y, a.z + dir.z * s));
      if (i > 0 && Math.abs(c.y - y) > 4) c.y = y;
      y = c.y; pts.push(c);
    }
    const u = { uOpen: { value: 0 }, uFront: { value: 0 }, uLen: { value: len }, uDepth: { value: o.depth ?? width * 3.5 }, uSeed: { value: rnd(0, 10) }, uFade: { value: 1 }, uHeat: { value: o.heat !== undefined ? 1 : 0 }, uGlow: { value: col(o.heat ?? 0x000000).clone().multiplyScalar(3) } };
    const uniforms = { ...this.shared, ...u, uNoise: { value: T.noise }, tRock: { value: T.rock.map }, tRockN: { value: T.rock.normalMap }, tDirt: { value: T.dirt.map }, tAsph: { value: T.asphalt.map }, tLava: { value: T.lava } };
    let mesh: THREE.Mesh; let heights: THREE.Texture | undefined;
    if (this.unhook) {
      const hs = new Float32Array(pts.map((p) => p.y));
      heights = new THREE.DataTexture(hs, hs.length, 1, THREE.RedFormat, THREE.FloatType); heights.needsUpdate = true;
      const lo = Math.min(...hs) - 6.5, hi = Math.max(...hs) + 1 + ext * 0.12;
      const m = new THREE.ShaderMaterial({ vertexShader: VERT_PROJ, fragmentShader: HEAD + BODY, defines: { PROJECTED: 1 }, side: THREE.BackSide, depthTest: false, depthWrite: false, transparent: true,
        blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
        uniforms: { ...uniforms, ...this.pu, tHeights: { value: heights }, uA: { value: a.clone() }, uSide: { value: side }, uBox: { value: v3(width, ext, hs.length) } } });
      mesh = new THREE.Mesh(new THREE.BoxGeometry(ext * 2, hi - lo, len), m);
      mesh.position.set(a.x + dir.x * len / 2, (lo + hi) / 2, a.z + dir.z * len / 2); mesh.rotation.y = Math.atan2(dir.x, dir.z);
      mesh.frustumCulled = false; this.proj.add(mesh);
    } else {
      const pos: number[] = [], sd: number[] = [], info: number[] = [], idx: number[] = [];
      pts.forEach((c, i) => {
        const s = (i / segs) * len;
        for (const k of [-1, -0.5, 0, 0.5, 1]) {
          const g = this.ground(v3(c.x + side.x * k * ext, c.y, c.z + side.z * k * ext));
          pos.push(g.x, (Math.abs(g.y - c.y) < 3 ? g.y : c.y) + 0.06, g.z); sd.push(side.x, 0, side.z); info.push(k * ext, s, width, i / segs);
        }
        if (i < segs) for (let j = 0; j < 4; j++) { const q = i * 5 + j; idx.push(q, q + 5, q + 1, q + 1, q + 5, q + 6); }
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aSide', new THREE.Float32BufferAttribute(sd, 3)); g.setAttribute('aInfo', new THREE.Float32BufferAttribute(info, 4)); g.setIndex(idx);
      const m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: HEAD + BODY, side: THREE.DoubleSide, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, uniforms });
      mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 6; this.group.add(mesh);
    }
    const rec: Rec = { c: null as unknown as Chasm, u, t: 0, life: o.life ?? 14, closing: 0, closeT: 0, speed: o.manual ? 0 : o.speed ?? 40, heights, cuts: [], nextCut: width * 2 };
    const c: Chasm = { open: 1, front: 0, len, width, pts, mesh,
      close: (sec = 1.5) => { if (!rec.closing) { rec.closing = sec; rec.closeT = 0; } },
      at: (s) => { const f = clamp(s / len) * segs, i = Math.min(segs - 1, Math.floor(f)); return v3().lerpVectors(pts[i], pts[i + 1], f - i); } };
    rec.c = c; this.list.push(rec);
    if (this.list.length > 10) this.drop(0);
    return c;
  }
  private drop(i: number) { const r = this.list[i]; r.c.mesh.removeFromParent(); r.c.mesh.geometry.dispose(); (r.c.mesh.material as THREE.Material).dispose(); r.heights?.dispose(); this.uncut(r); this.list.splice(i, 1); }
  private uncut(r: Rec) { for (const c of r.cuts) this.cut?.({ ...c, r: 0, duration: 0 }); r.cuts = []; }
  update(dt: number) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const r = this.list[i]; r.t += dt;
      if (r.speed) r.c.front = Math.min(r.c.len + 6, r.c.front + r.speed * dt);
      // Ask the destruction module for real holes. The world has 24 slots in total, so use few.
      const w = r.c.width;
      if (this.cut && w >= 1.2 && !r.closing) while (r.nextCut <= Math.min(r.c.front, r.c.len - w * 2)) {
        if (this.list.reduce((n, o) => n + o.cuts.length, 0) >= 8) break;
        const p = r.c.at(r.nextCut); const c = { id: `powersD.${++cutSeq}`, x: p.x, z: p.z, r: w * 0.8, scorch: r.u.uHeat.value ? 1 : 0.3, duration: Math.max(1, r.life - r.t) };
        r.cuts.push(c); this.cut(c); r.nextCut += Math.max(w * 1.6, r.c.len / 5);
      }
      if (r.closing && r.cuts.length) this.uncut(r);
      if (r.t > r.life) r.c.close(2);
      let k = easeOut(r.t / 0.5);
      if (r.closing) { r.closeT += dt; k *= 1 - easeOut(r.closeT / r.closing); if (r.closeT >= r.closing) { this.drop(i); continue; } }
      r.u.uOpen.value = k * r.c.open; r.u.uFront.value = r.c.front; r.u.uFade.value = clamp(k * 3);
    }
  }
  clear() { while (this.list.length) this.drop(0); }
  dispose() { this.clear(); this.unhook?.(); this.group.removeFromParent(); }
}
