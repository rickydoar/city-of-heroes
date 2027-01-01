import * as THREE from 'three';
import type { WorldSystem } from '@/contracts';
import { AO_GLSL, CLAMP_GLSL, FOLIAGE_LIGHT, WIND_GLSL, patchVertex, type SharedUniforms } from './materials';
import { CELL, COVER, type Placement, type Roads } from './placement';
import type { NatureTextures } from './textures';
import { TILE } from './geometry';
import { mulberry32, noise2, type QualityPreset } from './util';

const green = (s: string) => s === 'grass' || s === 'foliage';
const RING = Array.from({ length: 16 }, (_, i) => (i % 2 ? Math.sin : Math.cos)((i >> 1) * 0.7854) * 2.2);
const N = 96; // mask texels per side

/** Near-field grass: a fixed set of tufts wrapped around the camera on the GPU, masked by a small height/cover texture. */
export class Grass {
  mesh: THREE.Mesh;
  private data = new Float32Array(N * N * 4);
  private tex: THREE.DataTexture;
  private span: number;
  private texel: number;
  private origin = new THREE.Vector2(1e9, 1e9);
  private cache = new Map<number, Float32Array>();
  private pending: { ox: number; oz: number; row: number; buf: Float32Array } | null = null;
  private scars: THREE.Vector4[] = Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, 0, 0));
  private scarI = 0;
  private u: Record<string, THREE.IUniform>;
  private mat: THREE.MeshStandardMaterial;
  private any = false;
  /** Finer land cover exposed by the San Francisco world, when present. */
  private fine: ((x: number, z: number) => number) | null = null;

  constructor(private world: WorldSystem, private place: Placement, tex: NatureTextures, shared: SharedUniforms, q: QualityPreset) {
    const R = q.grassRadius;
    const wd = (world as any).data;
    if (wd?.cover instanceof Uint8Array && wd.coverN > 0 && wd.coverStep > 0 && wd.m?.bounds) {
      const [bx, bz] = wd.m.bounds, n = wd.coverN, st = wd.coverStep, cv: Uint8Array = wd.cover;
      this.fine = (x, z) => { const i = Math.floor((x - bx) / st), j = Math.floor((z - bz) / st); return i < 0 || j < 0 || i >= n || j >= n ? 0 : cv[j * n + i]; };
    }
    this.span = R * 2 + 16; this.texel = this.span / N;
    this.tex = new THREE.DataTexture(this.data, N, N, THREE.RGBAFormat, THREE.FloatType);
    this.tex.magFilter = this.tex.minFilter = THREE.NearestFilter;
    this.tex.needsUpdate = true;

    // One tuft: real blades plus two crossed clumps for body.
    const rng = mulberry32(99);
    const pos: number[] = [], uv: number[] = [], at: number[] = [], idx: number[] = [];
    const t = tex.tiles[TILE.grass];
    const blades = 9;
    for (let i = 0; i < blades; i++) {
      const a = rng() * 6.283, r = Math.sqrt(rng()) * 0.4, x = Math.cos(a) * r, z = Math.sin(a) * r;
      const f = rng() * 6.283, h = 0.14 + rng() * 0.24, w = 0.007 + rng() * 0.006, lean = 0.04 + rng() * 0.14;
      const sx = Math.cos(f), sz = Math.sin(f), lx = -sz * lean, lz = sx * lean, b = pos.length / 3, c = rng();
      for (const k of [0, 0.55]) {
        const ww = w * (1 - k * 0.5);
        for (const sd of [-1, 1]) { pos.push(x + lx * k * k + sx * ww * sd, h * k, z + lz * k * k + sz * ww * sd); uv.push(0, 0); at.push(k, c, 0); }
      }
      pos.push(x + lx, h, z + lz); uv.push(0, 0); at.push(1, c, 0);
      idx.push(b, b + 1, b + 3, b, b + 3, b + 2, b + 2, b + 3, b + 4);
    }
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + rng(), w = 0.45, sx = Math.cos(a) * w, sz = Math.sin(a) * w, b = pos.length / 3, h = 0.3;
      const ox = -Math.sin(a) * 0.2, oz = Math.cos(a) * 0.2, flip = i % 2;
      for (const [s, k] of [[-1, 0], [1, 0], [-1, 1], [1, 1]]) {
        pos.push(ox * (1 + k * 1.3) + sx * s, h * k - 0.04, oz * (1 + k * 1.3) + sz * s);
        uv.push((s < 0) !== !!flip ? t.u0 : t.u1, k ? t.v1 + (t.v0 - t.v1) * 0.15 : t.v0 - (t.v0 - t.v1) * 0.03); at.push(k, 0.5, 1);
      }
      idx.push(b, b + 1, b + 3, b, b + 3, b + 2);
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('aG', new THREE.Float32BufferAttribute(at, 3));
    g.setIndex(idx);
    const count = Math.floor(Math.PI * R * R * 3.4 * q.grassDensity);
    const seeds = new Float32Array(count * 4);
    for (let i = 0; i < count * 4; i++) seeds[i] = rng();
    g.setAttribute('iSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    g.instanceCount = count;

    this.u = {
      ...shared, tMask: { value: this.tex }, tLeaves: { value: tex.leaves }, uMask: { value: new THREE.Vector4(0, 0, this.span, R) },
      uPush: { value: new THREE.Vector4(0, -1e4, 0, 1.1) }, uScars: { value: this.scars },
    };
    const pars = /* glsl */`
    attribute vec3 aG; attribute vec4 iSeed;
    uniform sampler2D tMask; uniform vec4 uMask; uniform vec4 uPush; uniform vec4 uScars[8];
    varying vec4 vG; varying vec2 vGUv; varying vec3 vGCol;
    ${WIND_GLSL}
    vec3 nPos; vec3 nNrm;
    vec4 mAt(ivec2 c) { return texelFetch(tMask, clamp(c, ivec2(0), ivec2(${N - 1})), 0); }
    void nGrass() {
      float S = uMask.w * 2.0;
      vec2 p = uView.xz + mod(iSeed.xy * S - uView.xz, S) - S * 0.5;
      vec2 m = (p - uMask.xy) / uMask.z * ${N}.0 - 0.5;
      ivec2 c = ivec2(floor(m)); vec2 f = fract(m);
      vec4 a = mAt(c), b = mAt(c + ivec2(1, 0)), d = mAt(c + ivec2(0, 1)), e = mAt(c + ivec2(1, 1));
      vec4 M = mix(mix(a, b, f.x), mix(d, e, f.x), f.y);
      float cover = min(min(a.y, b.y), min(d.y, e.y));
      float dist = length(p - uView.xz);
      float fade = 1.0 - smoothstep(uMask.w * 0.6, uMask.w, dist);
      float keep = step(iSeed.z, cover * 1.05) * step(abs(a.x - e.x) + abs(b.x - d.x), 2.5);
      float burn = 0.0;
      for (int i = 0; i < 8; i++) if (uScars[i].z > 0.0) burn = max(burn, (1.0 - smoothstep(uScars[i].z * 0.5, uScars[i].z, length(p - uScars[i].xy) + iSeed.w)) * uScars[i].w);
      float wild = M.z;
      float hs = (0.8 + iSeed.w * 0.4) * mix(0.42, 1.6, wild) * fade * keep * (1.0 - burn * 0.75);
      float ws = mix(1.1, 1.6, smoothstep(4.0, uMask.w, dist)) * keep * step(0.001, fade);
      float an = iSeed.w * 40.0 + iSeed.x * 100.0;
      vec3 l = nTurn(position, an);
      l.xz *= ws; l.y *= hs;
      if (aG.z < 0.5) l *= step(dist, 11.0);
      float k = aG.x * aG.x;
      vec3 base = vec3(p.x, M.x - 0.03, p.y);
      float g = nGust(p * 3.0);
      float wave = sin(uTime * 2.4 - dot(p, NWIND) * 0.6 + iSeed.w * 2.0) * 0.5 + 0.5;
      vec2 off = NWIND * (0.04 + 0.16 * g * wave + 0.05 * sin(uTime * 5.0 + iSeed.x * 90.0)) * hs;
      vec2 pd = p - uPush.xz; float pl = length(pd);
      float push = (1.0 - smoothstep(0.2, uPush.w, pl)) * step(abs(uPush.y - M.x), 1.5);
      off += pd / max(pl, 1e-3) * push * 0.35 * hs;
      off += nBlast(base).xz * 0.5 * hs;
      l.xz += off * k; l.y -= (push * 0.12 + length(off) * 0.3) * k * hs;
      nPos = base + l;
      nNrm = normalize(vec3(l.x * 0.8 + (iSeed.x - 0.5) * 0.4, 1.0, l.z * 0.8));
      vec3 green = mix(vec3(0.06, 0.095, 0.034), vec3(0.08, 0.115, 0.042), fract(aG.y + iSeed.z * 3.1));
      vec3 straw = mix(vec3(0.19, 0.155, 0.08), vec3(0.26, 0.21, 0.11), iSeed.w);
      vGCol = mix(green, straw, clamp(M.w * (0.6 + 0.8 * iSeed.z), 0.0, 1.0)) * (1.0 - burn * 0.85);
      vG = vec4(aG.x, aG.z, M.w, burn); vGUv = uv;
    }`;
    this.mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, alphaTest: 0.5, roughness: 0.9 });
    this.mat.customProgramCacheKey = () => 'nature-grass';
    this.mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.u);
      sh.vertexShader = patchVertex(sh.vertexShader, pars, 'nGrass();', 'nShadowPos.y += 0.15;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tLeaves; varying vec4 vG; varying vec2 vGUv; varying vec3 vGCol;')
        .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${FOLIAGE_LIGHT}`)
        .replace('#include <map_fragment>', /* glsl */`
          vec4 tx = texture2D(tLeaves, vGUv);
          vec4 gg = clamp(vG, 0.0, 1.0);
          vec3 alb = clamp(vGCol, 0.0, 1.0);
          if (gg.y > 0.5) { alb = alb * clamp(tx.g / 0.06, 0.6, 1.5); alb = mix(alb, tx.rgb * 1.3 * (1.0 - gg.w * 0.85), 0.25 * (1.0 - gg.z)); diffuseColor.a = tx.a; }
          diffuseColor.rgb = alb * mix(0.75, 1.2, gg.x);
          nTrans = alb * vec3(1.1, 1.3, 0.45) * gg.x * 0.12; nWrap = 0.6; nLeafy = 1.0;
          float nAO = mix(0.65, 1.0, gg.x);`)
        .replace('#include <dithering_fragment>', `#include <dithering_fragment>\n${CLAMP_GLSL}`)
        .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${AO_GLSL}`);
    };
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.mesh.visible = false; this.mesh.name = 'nature-grass';
  }

  scar(x: number, z: number, r: number, k = 1) { this.scars[this.scarI++ % 8].set(x, z, r, k); }
  clearScars() { for (const s of this.scars) s.set(0, 0, 0, 0); }

  private sample(i: number, j: number, out: Float32Array, o: number) {
    // cached in 16x16 blocks
    const bi = Math.floor(i / 16), bj = Math.floor(j / 16), key = (bi + 50000) * 100000 + bj + 50000;
    let blk = this.cache.get(key);
    if (!blk) {
      blk = new Float32Array(16 * 16 * 4);
      const w = this.world;
      let roads: Roads | null = null, rk = NaN;
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
        const px = (bi * 16 + x + 0.5) * this.texel, pz = (bj * 16 + y + 0.5) * this.texel, k = (y * 16 + x) * 4;
        const h = w.groundHeight(px, pz);
        blk[k] = h;
        const s = w.surfaceAt(px, pz);
        if ((s !== 'grass' && s !== 'foliage') || w.isWater(px, pz) || w.floorHeight(px, pz, h + 600) > h + 1.5) continue;
        const ci = Math.floor(px / CELL), cj = Math.floor(pz / CELL);
        if (ci * 65536 + cj !== rk) { rk = ci * 65536 + cj; const cell = this.place.get(ci, cj); roads = cell ? cell.roads : this.place.custom ? null : this.place.roadsFor(ci, cj); }
        if (roads?.paved(px, pz, this.place.coverAt(px, pz) === COVER.none ? 4 : 1.8)) continue;
        // Stay inside the soft, noisy edge the terrain draws.
        let clear = true;
        for (let e = 0; e < 8 && clear; e++) clear = green(w.surfaceAt(px + RING[e * 2], pz + RING[e * 2 + 1]));
        if (!clear) continue;
        if (this.place.footprint(px, pz)?.covered(px, h, pz)) continue;
        let c = this.place.coverAt(px, pz);
        if (c === COVER.paved || c === COVER.bare) continue;
        const nz = noise2(px / 9, pz / 9, 5), big = noise2(px / 60, pz / 60, 6);
        if (this.fine) {
          const f = this.fine(px, pz); // 2 grass, 3 forest, 4 dry, 10 pitch, 14 wet, 15 flowers
          if (f === 10 || f === 15) continue;
          if (f === 3) c = COVER.wood; else if (f === 4 && h < 12 && (c === COVER.none || c === COVER.path)) continue; else if (f === 4 && h < 12 && c !== COVER.open && c !== COVER.scrub) c = COVER.lawn; else if (f === 4 || f === 14) c = COVER.open; else if (f === 2 && (c === COVER.open || c === COVER.wood || c === COVER.scrub)) c = COVER.park;
        }
        const wild = c === COVER.open || c === COVER.scrub;
        blk[k + 1] = c === COVER.wood ? 0.2 + nz * 0.5 : c === COVER.scrub ? 0.6 : 0.9 + nz * 0.1;
        blk[k + 2] = wild ? 0.7 + nz * 0.3 : c === COVER.wood ? 0.6 : c === COVER.lawn ? nz * 0.2 : nz * nz * 0.6;
        blk[k + 3] = wild ? 0.6 + big * 0.5 : c === COVER.wood ? 0.3 * big : c === COVER.lawn ? 0 : Math.max(0, big - 0.55) * 0.8;
      }
      if (this.cache.size > 600) this.cache.clear();
      this.cache.set(key, blk);
    }
    const k = ((j - bj * 16) * 16 + (i - bi * 16)) * 4;
    out[o] = blk[k]; out[o + 1] = blk[k + 1]; out[o + 2] = blk[k + 2]; out[o + 3] = blk[k + 3];
  }

  update(cam: THREE.Vector3, ground: number, pusher: THREE.Vector3 | null, sync = false) {
    const high = cam.y - ground > this.u.uMask.value.w * 1.2;
    if (pusher) this.u.uPush.value.set(pusher.x, pusher.y, pusher.z, 1.2);
    if (high) { this.mesh.visible = false; return; }
    const ci = Math.floor(cam.x / this.texel) - N / 2, cj = Math.floor(cam.z / this.texel) - N / 2;
    const lim = Math.floor(6 / this.texel);
    if (!this.pending && (Math.abs(ci - this.origin.x) > lim || Math.abs(cj - this.origin.y) > lim)) this.pending = { ox: ci, oz: cj, row: 0, buf: new Float32Array(N * N * 4) };
    if (this.pending) {
      const P = this.pending, t0 = performance.now();
      const all = sync || Math.abs(ci - this.origin.x) > N / 2 || Math.abs(cj - this.origin.y) > N / 2;
      while (P.row < N && (all || performance.now() - t0 < 1.5)) {
        for (let i = 0; i < N; i++) this.sample(P.ox + i, P.oz + P.row, P.buf, (P.row * N + i) * 4);
        P.row++;
      }
      if (P.row >= N) {
        this.data.set(P.buf); this.tex.needsUpdate = true;
        this.origin.set(P.ox, P.oz);
        this.u.uMask.value.x = P.ox * this.texel; this.u.uMask.value.y = P.oz * this.texel;
        this.any = false;
        for (let i = 1; i < this.data.length; i += 4) if (this.data[i] > 0) { this.any = true; break; }
        this.pending = null;
      }
    }
    this.mesh.visible = this.any;
  }
  dispose() { this.mesh.geometry.dispose(); this.mat.dispose(); this.tex.dispose(); }
}
