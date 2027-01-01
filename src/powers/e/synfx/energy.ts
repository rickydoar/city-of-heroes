import * as THREE from 'three';
import type { Entity } from '@/contracts';
import { BLACK, TAU, basis, dir3, flatDir, frag, out3, rgb, ring, rnd, sat, sstep, up, v3, type Def, type Kit, type V3 } from '../../d/synfx/kit';
import { DUSTC, FIRE, INK, SOOT, bed, bolt, ejecta, embers, explode, flash, gash, mark, quietImpact, seg, sparks, surge, volumeDef } from '../../d/synfx/fx';
import { Ghosts } from '../../d/fx/ghosts';
import { center, type K as Run } from '../kit';
import * as F from '../vfx/fx';
import { BLUE, CYAN, arr, scope } from './common';

const GOLD = rgb(0xffa040), BLAST = rgb(0x3a78ff);

/** Sheath of streaming light around the path, so the lance reads end-on as well. uP: x head, y tail, z charge, w length. */
const SHEATH: Def = {
  geo: () => new THREE.CylinderGeometry(1, 1, 1, 32, 1, true).rotateX(Math.PI / 2), side: THREE.DoubleSide,
  fs: frag(/* glsl */ `
  float z = vP.z + 0.5, m = z * uP.w;
  float span = smoothstep(uP.y, uP.y + 0.04, z) * (1. - smoothstep(uP.x - 0.03, uP.x, z)) * smoothstep(0., 3., m) * (1. - smoothstep(uP.w - 3., uP.w, m));
  if (span <= 0.) discard;
  float an = vUv.x;
  float f1 = flw(vec2(m * 0.03 - uTime * 2.5, an * 3. + m * 0.02)), f2 = nz(vec2(m * 0.05 - uTime * 4., an * 4. - m * 0.03)).g;
  float f3 = nz(vec2(m * 0.02 + uTime, an * 2.)).b;
  float facing = abs(dot(N, V));
  float body = smoothstep(0.45, 0.95, f1 * 0.6 + f2 * 0.6) * (0.35 + 0.65 * smoothstep(0., 0.5, facing));
  float pulse = exp(-sq((fract(m / 12. + uTime * 2.5) - 0.5) * 6.)) * uP.z;
  float near = smoothstep(2., 10., length(cameraPosition - vW));
  float h = (body * 0.9 + smoothstep(0.8, 1., f3) * 0.6 + pulse * 0.5 * (0.4 + f2)) * span * near * softZ(1.);
  o = vec4(tintRamp(h * (0.8 + uP.z * 0.5), uC1), sat(h) * 0.35);`),
};

// ---------- lightspeed lance ----------
const ghostsOf = new WeakMap<Kit, Ghosts>();
export function lance(k: Run, a: V3, b: V3, n: number) {
  const S = scope(k), K = S.K, L = a.distanceTo(b), d = b.clone().sub(a).normalize(), [x, y] = basis(d);
  const total = 0.6 + n * 0.05;
  const line = seg(a, b, 32), hel = arr(96), hoop = arr(40);
  // afterimages strung along the path
  let gfx = ghostsOf.get(K);
  if (!gfx) { const g = (gfx = new Ghosts(K.u.uTime as { value: number }, 8)); ghostsOf.set(K, g); K.root.add(g.group); }
  const G = gfx; K.run(1.2, (_u, dt) => { G.update(dt); });
  const ghosts = Math.min(7, Math.floor(L / 8));
  for (let i = 0; i < ghosts; i++) G.snap(k.pl.avatar.object, { at: a.clone().lerp(b, (i + 0.5) / ghosts).setY(a.y + (b.y - a.y) * ((i + 0.5) / ghosts) - 1.2), color: i % 2 ? 0x3d7dff : 0x8fd0ff, hdr: 3, life: 0.7 + i * 0.06, alpha: 1 });
  flash(K, a, BLUE, 8, 0.3, 2);
  mark(K, 'furrow', a, 2.2, { to: b, c: BLUE, dur: 7, grow: 0.12, cool: 4, heat: 1.1 });
  const hoops = Array.from({ length: Math.floor(L / 9) }, (_, i) => ({ p: a.clone().lerp(b, (i * 9 + 4) / L), t0: (i * 9) / L * 0.12 }));
  const streaks = Array.from({ length: 24 }, () => { const an = rnd(0, TAU), r = rnd(0.8, 3.5), f = rnd(0, 0.8); const o = a.clone().lerp(b, f).addScaledVector(x, Math.cos(an) * r).addScaledVector(y, Math.abs(Math.sin(an)) * r * 0.8 - 0.5); return seg(o, o.clone().addScaledVector(d, rnd(6, 16)), 4); });
  for (const [rad, col, al] of [[1.1, BLUE, 1], [2.6, CYAN, 0.5]] as const) {
    const sh = S.add(K.mesh(SHEATH, { p: a.clone().lerp(b, 0.5), s: v3(rad, rad, L), c: col, a: al, dur: total + 0.1, fin: 0.02, fout: 0.1, P: [0, -0.1, 0, L], tick: (m, _u, _dt, t) => {
      const ch = sstep(0.15, 0.6, t), rr = rad * (1.5 - 0.5 * out3(t / 0.3) - ch * 0.3);
      m.scale.set(rr, rr, L); m.u.uP.value.set(out3(t / 0.12) * 1.05, sat((t - 0.6) / (total - 0.6)) * 1.1 - 0.05, ch, L);
    } }));
    sh.m.lookAt(b);
  }
  S.add(K.run(total + 0.1, (_u, dt, t) => {
    const head = out3(t / 0.12), gone = sat((t - 0.6) / (total - 0.6));
    const i0 = Math.min(31, Math.floor(gone * 32)), i1 = Math.max(i0 + 2, Math.ceil(head * 32) + 1);
    const pts = line.slice(i0, i1);
    const charge = sstep(0.15, 0.6, t), burst = 1 - out3(t / 0.3);
    const w = 0.9 + burst * 1.6 + charge * 0.6 + Math.sin(t * 60) * 0.08 * charge;
    K.strip(pts, { k: 'fire', c: BLUE, w: w * 1.5, a: 0.8, scroll: 5, scale: 3 });
    K.strip(pts, { k: 'energy', c: BLUE, w: w * 1.8, a: 1.2, scroll: 5, scale: 3 });
    K.strip(pts, { k: 'bolt', c: BLUE, w: w * 2.2, a: 1.2 });
    K.strip(pts, { k: 'glow', c: BLUE, w: w * 4, a: 0.35 });
    for (let s = 0; s < 3; s++) {
      for (let i = 0; i < 96; i++) { const f = gone + (head - gone) * (i / 95), an = f * L * 0.35 - t * 10 + s * 2.09, r = (3.2 - charge * 1.0) * (0.8 + 0.3 * Math.sin(f * 20 + s)); hel[i].lerpVectors(a, b, f).addScaledVector(x, Math.cos(an) * r).addScaledVector(y, Math.sin(an) * r); }
      K.strip(hel, { k: 'fire', c: s === 0 ? GOLD : CYAN, w: 0.8, a: 0.9, seed: s / 3, scroll: 4, scale: 2 });
    }
    for (const h of hoops) { // mach rings left by the passage
      const u = (t - h.t0) / 0.7; if (u < 0 || u > 1) continue;
      const r = 1 + out3(u * 1.5) * 4.5 - sstep(0.5, 1, u) * 3.5;
      for (let i = 0; i < 40; i++) { const an = (i / 39) * TAU; hoop[i].copy(h.p).addScaledVector(x, Math.cos(an) * r).addScaledVector(y, Math.sin(an) * r); }
      K.strip(hoop, { k: 'fire', c: BLUE, w: 1.3 * (1 - u * 0.5), a: (f) => (1 - u * u) * (0.5 + 0.5 * Math.sin(f * 19 + h.t0 * 90)), scale: 2 });
    }
    if (t < 0.6) streaks.forEach((s, i) => K.strip(s, { k: 'bolt', c: i % 4 ? CYAN : GOLD, w: (f) => 0.25 * Math.sin(f * Math.PI), a: 1 - (t / 0.6) ** 2 }));
    for (let i = K.n(dt * 120); i > 0; i--) { // charge gathering into the wake
      const p = a.clone().lerp(b, rnd(gone, head)), o = dir3().multiplyScalar(3);
      K.emit({ k: 'spark', p: p.add(o), v: o.multiplyScalar(-4), s: 0.035, c: CYAN, life: 0.25, stretch: 0.04 });
    }
    if (Math.random() < dt * 40) { const f = rnd(gone, 0.85), p = a.clone().lerp(b, f); bolt(K, p, Math.random() < 0.5 ? a.clone().lerp(b, f + 0.15) : K.ground(p.clone().addScaledVector(x, rnd(-6, 6))), { c: BLUE, w: 0.45, life: 0.15, branches: 2 }); }
    for (let i = K.n(dt * 60); i > 0; i--) K.emit({ k: 'fire', p: a.clone().lerp(b, rnd(gone, head)), v: dir3().multiplyScalar(3), g: BLUE, heat: 1.1, s: 1.2 + charge, s1: 0.4, life: 0.3 });
  }));
  for (let i = K.n(L); i > 0; i--) { // dust blasted aside
    const p = K.ground(a.clone().lerp(b, Math.random()), 0.6), sg = i % 2 ? 1 : -1;
    K.emit({ k: 'dust', p, v: x.clone().multiplyScalar(sg * rnd(8, 18)).setY(1), drag: 3, s: 1, s1: 3, c: DUSTC, g: BLUE, heat: 0.4, a: 0.4, life: rnd(1.2, 2), f0: 0.1, f1: 0.85 });
  }
  for (let i = 0; i < 3; i++) K.light(a.clone().lerp(b, (i + 0.5) / 3), BLUE, 3, 25, total);
  return {
    cut(e: Entity) { const c = center(e); gash(K, c, 5, { c: BLUE, c2: CYAN, life: 0.6 }); sparks(K, c, CYAN, 30, 20, { dir: d }); },
    arrive(c: V3) {
      flash(K, c, BLUE, 7, 0.3, 2); sparks(K, c, CYAN, 50, 22, { dir: d, spread: 0.9 });
      mark(K, 'shock', c, 10, { c: BLUE, dur: 0.5 }); surge(K, K.ground(c), 7, 14, { a: 0.4 });
      F.distort(k.fx, c, 8, 0, 1, 0.4);
    },
    blast(p: V3, i: number) {
      const g = K.ground(p), big = i % 3 === 0 || i === n;
      bed(K, g, 9, 10, 0.4);
      explode(K, p, i === n ? 4 : big ? 4 : 3, { tint: BLAST, minor: !big || i === n, smoke: rgb(0x4a5060), life: 0.55 });
      // a blade of light thrown skyward
      const top = up(g, i === n ? 6 : rnd(10, 20)), pts = seg(g, top, 8);
      K.run(0.45, (u) => { K.strip(pts, { k: 'energy', c: BLUE, w: (f) => 2.4 * (1 - f * 0.8) * (1 - u), a: 1 - u * u, scroll: 5, seed: (i * 0.37) % 1, scale: 2 }); K.strip(pts, { k: 'bolt', c: CYAN, w: (f) => 0.8 * (1 - f) * (1 - u), a: 1 - u }); });
      for (const sg of [-1, 1]) for (let j = K.n(5); j > 0; j--) K.emit({ k: 'fire', p, v: x.clone().multiplyScalar(sg * rnd(10, 22)).setY(rnd(2, 10)), g: BLAST, heat: 1.2, s: 1.5, s1: 3, life: 0.5, drag: 3, stretch: 0.04 });
      sparks(K, p, i % 2 ? GOLD : CYAN, 25, 24, { up: 1, s: 0.04 });
      if (big && i !== n) { mark(K, 'scar', g, 5, { c: BLUE, dur: 6, cool: 2, heat: 0.8 }); ejecta(K, p, 4, 18, CYAN, 1, g.y); }
    },
  };
}

// ---------- cinder shroud ----------
const BLOOD = rgb(0xff3a20);
/** Wheeling wall of black smoke with fire in its folds. uP: x radius, y growth, z dissolve. uV.xz: direction to the camera. */
const SHROUD = volumeDef(/* glsl */ `
vec2 field(vec3 p){
  float R = uP.x, y = p.y + vExt.y;
  float r = length(p.xz);
  if (r < R * 0.3 || r > R * 1.35 || y > 8.) return vec2(0.);
  // billows carried around the hero, sheared with height
  vec2 q = rot(-uTime * 1.1 + y * 0.12) * p.xz;
  vec3 s = vec3(q.x, y - uTime * 2.2, q.y);
  float a = pn(s * 0.06 + uSeed), b = pn(s * 0.13 + 1.7), c = pn(s * 0.27 + 3.1);
  float an = atan(q.y, q.x);
  float arms = 0.5 + 0.5 * sin(an * 4. + y * 0.8 + a * 3.);
  float H = (1.6 + (a - 0.3) * 3. + arms * 2.2) * uP.y;
  float h = y / max(H, 0.1);
  float mid = R * (0.88 - h * 0.15);
  float wall = 1. - abs(r - mid) / (R * 0.2 * (1.2 - h * 0.6) + 0.4);
  float nn = a * 0.5 + b * 0.33 + c * 0.17;
  float body = wall * 1.3 - h * 0.6 + (nn - 0.5) * 2.2 + (arms - 0.5) * 0.9 - uP.z * 2.;
  // keep the half facing the camera low so the hero stays readable
  float lane = smoothstep(0.1, 0.8, dot(p.xz / r, uV.xz));
  body -= lane * (0.8 + y * 1.2);
  float d = smoothstep(0., 0.5, body) * smoothstep(-0.1, 0.4, y) * (1. - smoothstep(6., 8., y));
  float heat = smoothstep(0.55, 0.8, b * 0.7 + c * 0.3) * sat(1.2 - h * 1.5) * (1. - smoothstep(0.3, 1.2, body)) * d * 1.2;
  return vec2(d * 1.5, heat);
}`, 40, `c += vec3(1., 0.3, 0.05) * 0.02 * exp(-(p.y + vExt.y) / 1.2); em *= 0.7;`);
export function cinderShroud(k: Run, r: number, dur: number) {
  const S = scope(k), K = S.K;
  const glow = S.add(mark(K, 'glow', k.pos, r * 1.2, { c: FIRE, dur, heat: 0.25 }));
  const veil = S.add(mark(K, 'ink', k.pos, r * 1.1, { c: FIRE, dur, grow: 0.5, cool: dur * 3, spin: 0.6, heat: 0.6 }));
  const ext = v3(r * 1.4, 4.1, r * 1.4);
  S.add(K.volume(SHROUD, { p: up(k.pos, ext.y), s: ext, c: rgb(0x3a3436), dur: dur + 0.6, fin: 0.2, fout: 0.3, P: [r, 0, 0, 0], tick: (m, _u, _dt, t) => {
    m.position.set(k.pos.x, k.pos.y + ext.y, k.pos.z); const tc = flatDir(k.pos, K.cam);
    m.u.uP.value.set(r * (0.5 + 0.5 * out3(t / 0.5)), out3(t / 0.6), sat((t - dur + 0.3) / 0.9), 0); m.u.uV.value.set(tc.x, 0, tc.z);
  } }));
  const L = K.light(up(k.pos, 3), FIRE, 3, 22, Infinity); S.onEnd(() => L?.release());
  explode(K, up(k.pos, 1), 3, { minor: true, smoke: INK });
  surge(K, k.pos, r, 24, { c: INK, g: FIRE, heat: 0.3, a: 0.7, life: 1.5 });
  mark(K, 'shock', k.pos, r * 1.5, { c: FIRE, dur: 0.5, heat: 1.2 });
  const pts = arr(36), toCam = v3();
  let scorchT = 0;
  // keep the lane between camera and hero thinner so the hero stays readable
  const clear = (a: number) => { const ca = Math.atan2(toCam.z, toCam.x); return 0.1 + 0.9 * sstep(0.6, 1.4, Math.abs(Math.atan2(Math.sin(a - ca), Math.cos(a - ca)))); };
  S.add(K.run(dur + 0.6, (_u, dt, t) => {
    const c = k.pos, env = out3(t / 0.5) * (1 - sat((t - dur + 0.3) / 0.9)), R = r * (0.4 + 0.6 * out3(t / 0.5));
    toCam.copy(flatDir(c, K.cam));
    glow?.m.position.copy(c); veil?.m.position.copy(c);
    if (L) { L.position.set(c.x, c.y + 3, c.z); L.intensity = (0.8 + Math.sin(t * 17) * 0.2 + Math.sin(t * 7) * 0.2) * env; }
    // orbiting bands of burning smoke
    for (let s = 0; s < (K.engine ? 3 : 6); s++) {
      const a0 = t * (1.6 + (s % 3) * 0.3) + s * 0.9, rr = R * (0.55 + (s % 3) * 0.2), h0 = 0.4 + (s % 4) * 0.7;
      for (let i = 0; i < 36; i++) { const f = i / 35, a = a0 + f * 2.4, q = rr * (1 - f * 0.15); pts[i].set(c.x + Math.cos(a) * q, c.y + h0 + f * 1.8 + Math.sin(f * 7 + t * 4 + s) * 0.3, c.z + Math.sin(a) * q); }
      const vis = (f: number) => Math.sin(f * Math.PI) * env * clear(a0 + f * 2.4);
      if (s % 3 === 0) K.strip(pts, { k: 'fire', c: BLACK, w: (f) => 0.7 * Math.sin(f * Math.PI) + 0.05, a: (f) => vis(f) * 0.7, seed: s / 7, scroll: 2.5, scale: 1.5 });
      else K.strip(pts, { k: 'ink', c: INK, c2: rgb(0xff6a20, 0.5), w: (f) => 1.6 * Math.sin(f * Math.PI) + 0.05, a: vis, seed: s / 7, scroll: 2, scale: 1.5 });
    }
    // mantle clinging to the hero
    for (let s = 0; s < 3; s++) {
      for (let i = 0; i < 36; i++) { const f = i / 35, a = -t * 5 + s * 2.1 + f * 6, q = 0.9 - f * 0.4; pts[i].set(c.x + Math.cos(a) * q, c.y + f * 2.4, c.z + Math.sin(a) * q); }
      K.strip(pts, { k: s ? 'ink' : 'fire', c: s ? INK : BLACK, c2: FIRE, w: (f) => 0.25 * Math.sin(f * Math.PI), a: env * 0.6, seed: s / 3, scroll: 2 });
    }
    if (t > dur) return;
    const orb = (w: number, g = 0) => ({ x: c.x, z: c.z, w, grow: g });
    for (let i = K.n(dt * (K.engine ? 18 : 45)); i > 0; i--) {
      const a = rnd(0, TAU), v = clear(a);
      K.emit({ k: i % 2 ? 'dust' : 'wisp', p: ring(c, R * rnd(0.6, 1), a, rnd(0.5, 2)), v: v3(0, rnd(1.5, 3.5), 0), s: 1.4, s1: 3.2, c: i % 3 ? INK : SOOT, g: FIRE, heat: 0.15, a: 0.8 * v, life: rnd(1.2, 2), spin: 0.8, f0: 0.15, f1: 0.8, orbit: orb(1.6, 0.5) });
    }
    for (let i = K.n(dt * 22); i > 0; i--) {
      const a = rnd(0, TAU), v = clear(a); if (Math.random() > v) continue;
      K.emit({ k: 'flame', p: ring(c, R * rnd(0.6, 0.8), a, 1.3), v: v3(0, rnd(1, 3), 0), s: 1.8, s1: 2.8, heat: 1.2, life: rnd(0.5, 0.9), orbit: orb(1.5) });
    }
    for (let i = K.n(dt * 70); i > 0; i--) K.emit({ k: i % 2 ? 'spark' : 'ember', p: ring(c, R * rnd(0.2, 1.05), rnd(0, TAU), rnd(0.2, 3)), v: v3(0, rnd(2, 6), 0), s: i % 2 ? 0.03 : rnd(0.06, 0.12), c: FIRE, life: rnd(0.8, 1.8), stretch: i % 2 ? 0.03 : 0, turb: 0.8, orbit: orb(2.2, 1) });
    if ((scorchT -= dt) <= 0) { scorchT = 2; mark(K, 'scorch', c, r * 0.9, { dur: 7, grow: 0.6, cool: 4, heat: 0.4 }); }
  }, () => { L?.release(); }));
  S.add(K.after(dur, () => {
    const c = k.pos.clone();
    surge(K, c, r * 1.3, 24, { c: SOOT, g: FIRE, heat: 0.6, a: 0.7 });
    embers(K, up(c, 1.5), FIRE, 80, 12, 3, 2);
    mark(K, 'shock', c, r * 1.6, { c: FIRE, dur: 0.5 });
  }));
  let live = 0;
  return {
    /** The shroud draws its own smoke, so its scorching ticks skip the generic kind. */
    quiet(fn: () => void) { quietImpact(K, k.pos, fn); },
    drain(e: Entity) {
      const c = center(e);
      K.emit({ k: 'flame', p: c, v: v3(0, 3, 0), s: 1.4, s1: 2, heat: 1.1, life: 0.6 });
      if (live > 5) return; live++;
      const bow = v3(rnd(-2, 2), rnd(1.5, 3), rnd(-2, 2)), tp = arr(16);
      K.run(0.5, (u) => {
        const b = k.chest(), a = center(e);
        for (let i = 0; i < 16; i++) { const f = sat(u * 1.7 - 0.7 + (i / 15) * 0.7); tp[i].lerpVectors(a, b, f).addScaledVector(bow, Math.sin(f * Math.PI)); }
        K.strip(tp, { k: 'energy', c: BLOOD, w: (f) => 0.4 * f + 0.02, a: 1 - u * 0.4, scroll: 3 });
      }, () => { live--; });
    },
  };
}
