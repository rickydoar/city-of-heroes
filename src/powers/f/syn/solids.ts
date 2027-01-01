import * as THREE from 'three';

type U = Record<string, THREE.IUniform>;
export type SolidKind = 'rock' | 'slab' | 'shard' | 'spire' | 'strata';

function rng(seed: number) { let s = seed * 7919 + 13; return (a = 0, b = 1) => a + ((s = (s * 16807) % 2147483647) / 2147483647) * (b - a); }
const n3 = (x: number, y: number, z: number) => Math.sin(x * 1.7 + Math.sin(y * 2.3 + z * 1.1)) * 0.5 + Math.sin(y * 3.7 + Math.sin(z * 2.9 + x * 2.3)) * 0.3 + Math.sin(z * 8.3 + x * 6.1 + y * 7.7) * 0.2;

type P = THREE.Vector3;
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Convex polytope clipped by planes. */
function polytope(ext: P, cuts: [P, number][]): P[][] {
  const c = (i: number, j: number, k: number) => v3(i * ext.x, j * ext.y, k * ext.z);
  let F: P[][] = [[c(1, -1, -1), c(1, 1, -1), c(1, 1, 1), c(1, -1, 1)], [c(-1, -1, -1), c(-1, -1, 1), c(-1, 1, 1), c(-1, 1, -1)],
    [c(-1, 1, -1), c(-1, 1, 1), c(1, 1, 1), c(1, 1, -1)], [c(-1, -1, -1), c(1, -1, -1), c(1, -1, 1), c(-1, -1, 1)],
    [c(-1, -1, 1), c(1, -1, 1), c(1, 1, 1), c(-1, 1, 1)], [c(-1, -1, -1), c(-1, 1, -1), c(1, 1, -1), c(1, -1, -1)]];
  for (const [n, d] of cuts) {
    const out: P[][] = [], cap: P[] = [];
    for (const f of F) {
      const r: P[] = [];
      for (let i = 0; i < f.length; i++) {
        const a = f[i], b = f[(i + 1) % f.length], da = n.dot(a) - d, db = n.dot(b) - d;
        if (da <= 0) r.push(a);
        if ((da < 0 && db > 0) || (da > 0 && db < 0)) { const p = a.clone().lerp(b, da / (da - db)); r.push(p); cap.push(p); }
      }
      if (r.length >= 3) out.push(r);
    }
    if (cap.length >= 3) {
      const m = cap.reduce((s, p) => s.add(p), v3(0, 0, 0)).divideScalar(cap.length);
      const u = cap[0].clone().sub(m).normalize(), w = n.clone().cross(u);
      const ang = (p: P) => { const q = p.clone().sub(m); return Math.atan2(q.dot(w), q.dot(u)); };
      const s = cap.sort((a, b) => ang(a) - ang(b)).filter((p, i, arr) => i === 0 || p.distanceTo(arr[i - 1]) > 1e-4);
      if (s.length > 2 && s[0].distanceTo(s[s.length - 1]) < 1e-4) s.pop();
      if (s.length >= 3) out.push(s);
    }
    F = out;
  }
  return F;
}

/** Tessellate faces and roughen them. aS = (edge, top-facing, height). */
function build(F: P[][], sub: number, rough: (p: P) => void, flatTop = false) {
  const pos: number[] = [], nor: number[] = [], at: number[] = [];
  for (const f of F) {
    const m = f.reduce((s, p) => s.add(p), v3(0, 0, 0)).divideScalar(f.length);
    const fn = v3(0, 0, 0);
    for (let i = 0; i < f.length; i++) { const a = f[i], b = f[(i + 1) % f.length]; fn.x += (a.y - b.y) * (a.z + b.z); fn.y += (a.z - b.z) * (a.x + b.x); fn.z += (a.x - b.x) * (a.y + b.y); }
    fn.normalize();
    const top = flatTop && fn.y > 0.8 ? 1 : 0;
    const pt = (a: P, b: P, i: number, j: number) => {
      const p = m.clone().multiplyScalar(1 - (i + j) / sub).addScaledVector(a, i / sub).addScaledVector(b, j / sub);
      const e = (i + j) / sub; rough(p); return { p, e };
    };
    for (let k = 0; k < f.length; k++) {
      const a = f[k], b = f[(k + 1) % f.length];
      const tri = (A: { p: P; e: number }, B: { p: P; e: number }, C: { p: P; e: number }) => {
        const n = B.p.clone().sub(A.p).cross(C.p.clone().sub(A.p)).normalize();
        if (n.dot(fn) < 0.3) n.copy(fn); else n.lerp(fn, 0.45).normalize();
        for (const q of [A, B, C]) { pos.push(q.p.x, q.p.y, q.p.z); nor.push(n.x, n.y, n.z); at.push(q.e * q.e, top, q.p.y); }
      };
      for (let i = 0; i < sub; i++) for (let j = 0; j < sub - i; j++) {
        tri(pt(a, b, i, j), pt(a, b, i + 1, j), pt(a, b, i, j + 1));
        if (i + j < sub - 1) tri(pt(a, b, i + 1, j), pt(a, b, i + 1, j + 1), pt(a, b, i, j + 1));
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('aS', new THREE.Float32BufferAttribute(at, 3));
  g.computeBoundingSphere();
  return g;
}

function geometry(kind: SolidKind, seed: number, lod: number) {
  const r = rng(seed), cuts: [P, number][] = [];
  const dir = () => { const z = r(-1, 1), a = r(0, 6.283), s = Math.sqrt(1 - z * z); return v3(s * Math.cos(a), z, s * Math.sin(a)); };
  const o = r(0, 50);
  const rough = (amt: number, f = 1.5) => (p: P) => { const x = p.x * f + o, y = p.y * f, z = p.z * f; p.x += n3(x, y, z) * amt; p.y += n3(y + 9, z, x) * amt; p.z += n3(z + 4, x, y) * amt; };
  switch (kind) {
    case 'rock':
      for (let i = 0; i < 16; i++) cuts.push([dir(), r(0.62, 0.9)]);
      return build(polytope(v3(1, 0.85, 0.9), cuts), lod ? 1 : 3, rough(0.16, 2));
    case 'slab': // broken plate of pavement, top face up
      for (let i = 0; i < 7; i++) { const a = (i / 7) * 6.283 + r(-0.3, 0.3); cuts.push([v3(Math.cos(a), r(-0.5, 0.1), Math.sin(a)).normalize(), r(0.65, 0.95)]); }
      return build(polytope(v3(1.1, 0.16, 1.1), cuts), lod ? 2 : 4, (p) => { if (p.y < 0.15) rough(0.07, 3)(p); }, true);
    case 'shard':
      for (let i = 0; i < 8; i++) cuts.push([dir(), r(0.3, 0.55)]);
      return build(polytope(v3(0.5, 1, 0.25), cuts), 1, () => {});
    case 'spire': { // gnarled, faceted spike of fused glass; base at y=0, tip at y=1
      const sides = 7, rows = lod ? 6 : 12, pos: number[] = [], nor: number[] = [], at: number[] = [];
      const rad = Array.from({ length: sides }, () => r(0.7, 1.25)), bx = r(-0.12, 0.12), bz = r(-0.12, 0.12), tw = r(-1.5, 1.5);
      const G: P[][] = [];
      for (let j = 0; j <= rows; j++) {
        const t = j / rows, R = 0.13 * Math.pow(1 - t, 0.85) * (1 + 0.6 * Math.exp(-t * 8)) * r(0.85, 1.15) + 0.002;
        const cx = bx * t * t + r(-0.012, 0.012), cz = bz * t * t + r(-0.012, 0.012);
        G.push(Array.from({ length: sides }, (_, i) => { const a = (i / sides) * 6.283 + tw * t, k = R * rad[i] * r(0.85, 1.15); return v3(cx + Math.cos(a) * k, t - 0.05, cz + Math.sin(a) * k); }));
      }
      const tri = (A: P, B: P, C: P) => {
        const n = B.clone().sub(A).cross(C.clone().sub(A)).normalize();
        for (const [q, e] of [[A, 1], [B, 0], [C, 0.6]] as [P, number][]) { pos.push(q.x, q.y, q.z); nor.push(n.x, n.y, n.z); at.push(e * 0.5, 0, q.y); }
      };
      for (let j = 0; j < rows; j++) for (let i = 0; i < sides; i++) {
        const a = G[j][i], b = G[j][(i + 1) % sides], c = G[j + 1][i], d = G[j + 1][(i + 1) % sides];
        tri(a, c, b); tri(b, c, d);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('aS', new THREE.Float32BufferAttribute(at, 3));
      g.computeBoundingSphere(); return g;
    }
    case 'strata': { // heaved block of layered earth, base at y=0
      for (let i = 0; i < 7; i++) { const a = (i / 7) * 6.283 + r(-0.3, 0.3); cuts.push([v3(Math.cos(a), r(0.05, 0.4), Math.sin(a)).normalize(), r(0.42, 0.6)]); }
      cuts.push([v3(r(-0.5, 0.5), 1, r(-0.5, 0.5)).normalize(), 0.45]);
      for (let i = 0; i < 6; i++) cuts.push([v3(r(-1, 1), r(0.2, 1), r(-1, 1)).normalize(), r(0.5, 0.62)]);
      const g = build(polytope(v3(0.75, 0.6, 0.5), cuts), lod ? 2 : 4, (p) => {
        const ledge = (Math.floor((p.y + 2) * 7) % 3) * 0.025; const l = Math.hypot(p.x, p.z) || 1;
        p.x += (p.x / l) * ledge; p.z += (p.z / l) * ledge; rough(0.07, 3.5)(p);
      }, true);
      g.translate(0, 0.5, 0);
      const at = g.attributes.aS, ps = g.attributes.position; for (let i = 0; i < at.count; i++) at.setZ(i, ps.getY(i));
      return g;
    }
    default: { const never: never = kind; throw new Error(never); }
  }
}

export type Look = 'stone' | 'glass' | 'magma' | 'frozen';

/** PBR surface with per-instance glowing veins (iS.rgb*iS.a), char/frost (iT.x), seed (iT.y), dissolve (iT.z). */
function material(u: U, look: Look, tex: { a: THREE.Texture | null; n: THREE.Texture | null }) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: look === 'glass' ? 0.25 : 0.9, metalness: look === 'glass' ? 0.2 : 0 });
  const own = { tA: { value: tex.a }, tN: { value: tex.n } };
  m.defines = { ['LOOK_' + look.toUpperCase()]: '' };
  m.customProgramCacheKey = () => 'syn-solid-' + look;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, own, { tNoise: u.tNoise, tLava: u.tLava, uTime: u.uTime, uGain: u.uGain });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
      attribute vec3 aS; attribute vec4 iS, iT; varying vec3 vS; varying vec4 vIS; varying vec4 vIT; varying vec3 vOP; varying vec3 vON; varying vec3 vWN;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      { mat3 sim = mat3(modelMatrix*instanceMatrix); float sc = length(sim[1]);
      vS = aS; vIS = iS; vIT = iT; vOP = position*sc*pow(max(sc,0.2),-0.45) + iT.y*13.0; vON = normal; vWN = normalize(sim*normal); }`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      uniform sampler2D tA, tN, tNoise, tLava; uniform float uTime, uGain;
      varying vec3 vS; varying vec4 vIS; varying vec4 vIT; varying vec3 vOP; varying vec3 vON; varying vec3 vWN;
      vec3 triS(sampler2D t, vec3 p, vec3 w){ return texture2D(t,p.zy).rgb*w.x + texture2D(t,p.xz+0.31).rgb*w.y + texture2D(t,p.xy+0.67).rgb*w.z; }`)
      .replace('#include <map_fragment>', `
      vec3 on = normalize(vON); vec3 tw = pow(abs(on), vec3(4.0)); tw /= tw.x+tw.y+tw.z;
      vec3 tp = vOP*0.55;
      vec3 nn = triS(tNoise, vOP*0.35, tw);
      if (vIT.z > 0.0 && nn.r*0.8+0.1 < vIT.z) discard;
      vec3 alb = triS(tA, tp, tw); alb *= alb;
      float lum = dot(alb, vec3(0.33));
      vec3 lv = triS(tLava, tp*0.8+nn.r*0.15, tw);
      float up = normalize(vWN).y;
      float frost = 0.0, glassK = 0.0;
      #if defined(LOOK_GLASS)
        glassK = smoothstep(0.35,0.6,nn.r+vS.z*0.45-0.2);
        vec3 crust = mix(vec3(lum), alb, 0.6)*1.3;
        diffuseColor.rgb = mix(crust, vec3(0.05,0.045,0.035)+alb*0.12, glassK);
      #elif defined(LOOK_FROZEN)
        float band = sin(vOP.y*9.0+nn.r*5.0)*0.5+0.5;
        vec3 earth = mix(vec3(lum), alb, 0.45)*(0.5+0.45*band);
        frost = smoothstep(0.45,0.7, vIT.x*0.8 + (nn.r-0.5)*0.9 + smoothstep(0.3,0.9,up)*0.45 + vS.x*0.15 + (lv.g-0.5)*0.3);
        diffuseColor.rgb = mix(earth, vec3(0.72,0.8,0.88)*(0.8+0.3*nn.g), frost);
      #else
        diffuseColor.rgb = mix(alb, vec3(lum), 0.3)*1.2;
        diffuseColor.rgb *= mix(1.0, 0.3, vIT.x);
        diffuseColor.rgb *= mix(1.25, 0.8, vS.y);
      #endif`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = 0.92;
      #if defined(LOOK_GLASS)
        roughnessFactor = mix(0.85, 0.15+lv.g*0.25, glassK);
      #elif defined(LOOK_FROZEN)
        roughnessFactor = mix(0.9, 0.45, frost);
      #endif`)
      .replace('#include <normal_fragment_maps>', `{
        vec2 a = texture2D(tN,tp.zy).xy*2.0-1.0, b = texture2D(tN,tp.xz).xy*2.0-1.0, c = texture2D(tN,tp.xy).xy*2.0-1.0;
        vec3 pert = vec3(0.0,a.y,a.x)*tw.x + vec3(b.x,0.0,b.y)*tw.y + vec3(c.x,c.y,0.0)*tw.z;
        normal = normalize(normal + pert*(1.3-glassK*1.0)); }`)
      .replace('#include <emissivemap_fragment>', `{
        float heat = vIS.a;
        #if defined(LOOK_FROZEN)
          float vein = smoothstep(0.55,0.85,lv.r)*smoothstep(0.35,0.6,nn.b+0.1)*(1.0-frost*0.7);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.25,0.5,0.7), vein*0.8);
          totalEmissiveRadiance += vIS.rgb*vein*heat*uGain;
        #elif defined(LOOK_MAGMA)
          float t = clamp(lv.r*heat*1.3 + (nn.r-0.5)*0.5, 0.0, 1.3);
          vec3 fc = mix(vec3(0.6,0.06,0.0), vec3(1.4,0.45,0.06), smoothstep(0.2,0.7,t)); fc = mix(fc, vec3(2.4,1.8,1.0), smoothstep(0.8,1.3,t));
          fc = mix(fc, vIS.rgb*(0.4+t*1.6), vIT.w);
          totalEmissiveRadiance += fc*smoothstep(0.15,0.6,t)*1.6*uGain;
        #else
          float vein = smoothstep(0.62,0.9,lv.r*0.8 + nn.b*0.35)*smoothstep(0.35,0.55,nn.r);
          float pulse = 0.75+0.25*sin(uTime*6.0+vOP.y*3.0+vIT.y*20.0);
          float t = vein*heat*pulse;
          totalEmissiveRadiance += mix(vIS.rgb, vec3(1.0), smoothstep(0.8,1.6,t)*0.6)*min(t,1.6)*1.8*uGain + vIS.rgb*min(heat,1.5)*0.03*uGain*glassK;
        #endif
      }`);
  };
  return m;
}

export class Solid {
  p = new THREE.Vector3(); v = new THREE.Vector3(); q = new THREE.Quaternion(); s = new THREE.Vector3(1, 1, 1); w = new THREE.Vector3();
  em = new THREE.Color(1, 0.5, 0.2); heat = 0; cool = 0; k = 0; seed = Math.random(); diss = 0; mixc = 0;
  t = 0; life = 3; delay = 0; floor = -1e5; phys = false; grav = 20; dead = false; grow = 0; size = 1; rest = false;
  /** Custom motion; return false to remove. */ drive?: (s: Solid, dt: number) => boolean | void;
  onLand?: (s: Solid) => void;
  kill() { this.dead = true; }
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();

class Pool {
  mesh: THREE.InstancedMesh; a: THREE.InstancedBufferAttribute; b: THREE.InstancedBufferAttribute; list: Solid[] = [];
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, public cap: number, shadow: boolean) {
    const g = geo.clone();
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.b = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iS', this.a); g.setAttribute('iT', this.b);
    this.mesh = new THREE.InstancedMesh(g, mat, cap); this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.castShadow = shadow; this.mesh.receiveShadow = true; this.mesh.visible = false;
  }
}

export class Solids {
  root = new THREE.Group();
  private pools = new Map<string, Pool[]>();
  private mats = new Map<Look, THREE.Material>();
  private geos = new Map<string, THREE.BufferGeometry>();
  constructor(private u: U, private load: (f: string) => THREE.Texture | null, private q: number) {}

  private mat(look: Look) {
    let m = this.mats.get(look);
    if (!m) { const t = look === 'stone' ? 'syn_asphalt' : 'syn_earth'; m = material(this.u, look, { a: this.load(t + '.jpg'), n: this.load(t + '_n.jpg') }); this.mats.set(look, m); }
    return m;
  }
  /** `small` picks cheaper geometry without shadows. */
  add(kind: SolidKind, look: Look, p: P, size: number, small = false): Solid {
    const key = kind + look + small;
    let ps = this.pools.get(key);
    if (!ps) {
      ps = [];
      const nv = kind === 'shard' ? 1 : small ? 2 : 3, cap = Math.ceil((small ? 220 : 90) * Math.max(0.6, this.q));
      for (let i = 0; i < nv; i++) {
        const gk = kind + i + small; let g = this.geos.get(gk);
        if (!g) { g = geometry(kind, i * 17 + kind.length, small || this.q < 0.5 ? 1 : 0); this.geos.set(gk, g); }
        const pool = new Pool(g, this.mat(look), cap, !small && this.q >= 0.6); ps.push(pool); this.root.add(pool.mesh);
      }
      this.pools.set(key, ps);
    }
    const pool = ps[(Math.random() * ps.length) | 0];
    if (pool.list.length >= pool.cap) pool.list.shift()!.dead = true;
    const s = new Solid(); s.p.copy(p); s.size = size; s.s.setScalar(size);
    pool.list.push(s);
    return s;
  }
  update(dt: number) {
    for (const ps of this.pools.values()) for (const pool of ps) {
      if (!pool.list.length && !pool.mesh.count) continue;
      let n = 0, d = 0;
      for (const s of pool.list) {
        if (s.dead) continue;
        if (s.delay > 0) { s.delay -= dt; pool.list[n++] = s; continue; }
        s.t += dt;
        if (s.drive && s.drive(s, dt) === false) s.dead = true;
        if (s.dead || s.t > s.life) { s.dead = true; continue; }
        if (s.phys && !s.rest) {
          s.v.y -= s.grav * dt; s.p.addScaledVector(s.v, dt);
          s.q.multiply(_q.setFromEuler(_e.set(s.w.x * dt, s.w.y * dt, s.w.z * dt)));
          const fl = s.floor + s.size * 0.25;
          if (s.p.y < fl && s.v.y < 0) {
            s.p.y = fl; s.onLand?.(s); s.onLand = undefined;
            if (s.v.y < -4) { s.v.y *= -0.3; s.v.x *= 0.55; s.v.z *= 0.55; s.w.multiplyScalar(0.5); } else s.rest = true;
          }
        }
        if (s.cool > 0) s.heat *= Math.exp(-dt / s.cool);
        pool.list[n++] = s;
        let k = 1; _p.copy(s.p);
        if (s.grow > 0 && s.t < s.grow) { const g = s.t / s.grow, e = 1 - Math.pow(1 - g, 3) + Math.sin(g * Math.PI) * 0.08; _p.y -= (1 - e) * s.s.y * 0.8; k = 0.6 + 0.4 * Math.min(1, e); }
        const left = s.life - s.t; if (left < 0.6) { k *= Math.max(0.01, left / 0.6); }
        pool.mesh.setMatrixAt(d, _m.compose(_p, s.q, _s.copy(s.s).multiplyScalar(k)));
        pool.a.setXYZW(d, s.em.r, s.em.g, s.em.b, s.heat); pool.b.setXYZW(d, s.k, s.seed, s.diss, s.mixc);
        d++;
      }
      pool.list.length = n; pool.mesh.count = d; pool.mesh.visible = d > 0;
      if (d) { pool.mesh.instanceMatrix.needsUpdate = true; pool.a.needsUpdate = pool.b.needsUpdate = true; }
    }
  }
  clear() { for (const ps of this.pools.values()) for (const p of ps) { p.list.forEach((s) => (s.dead = true)); p.list = []; p.mesh.count = 0; p.mesh.visible = false; } }
}
