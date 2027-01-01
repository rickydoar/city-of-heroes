import * as THREE from 'three';
import type { Entity } from '@/contracts';
import { BLACK, TAU, basis, dir3, flatDir, frag, out3, rgb, ring, rnd, sat, sstep, up, v3, type Def, type Kit, type V3 } from '../../d/synfx/kit';
import { CLEAN, DUSTC, FIRE, INK, SOOT, bed, bolt, calm, chips, embers, gash, mark, nova, quietImpact, seg, sparks, surge } from '../../d/synfx/fx';
import { Ghosts } from '../../d/fx/ghosts';
import { center, type K as Run } from '../kit';
import * as F from '../vfx/fx';
import { BLUE, CYAN, arr, scope } from './common';

const DEEP = rgb(0x2a5cff), HOTW = rgb(0xc8e4ff);

/** Sheath of streaming light around the path, so the lance reads end-on as well. uP: x head, y tail, z charge, w length. */
const SHEATH: Def = {
  geo: () => new THREE.CylinderGeometry(1, 1, 1, 32, 1, true).rotateX(Math.PI / 2), side: THREE.DoubleSide,
  fs: frag(/* glsl */ `
  float z = vP.z + 0.5, m = z * uP.w;
  float span = smoothstep(uP.y, uP.y + 0.04, z) * (1. - smoothstep(uP.x - 0.03, uP.x, z)) * smoothstep(0., 3., m) * (1. - smoothstep(uP.w - 3., uP.w, m));
  if (span <= 0.) discard;
  float an = vUv.x;
  float f1 = flw(vec2(m * 0.02 - uTime * 3., an * 4. + m * 0.01)), f2 = nz(vec2(m * 0.03 - uTime * 5., an * 6.)).g;
  float f3 = nz(vec2(m * 0.015 - uTime * 2., an * 3.)).b;
  float facing = abs(dot(N, V));
  float body = smoothstep(0.5, 1., f1 * 0.7 + f2 * 0.5) * (0.3 + 0.7 * smoothstep(0., 0.6, facing));
  float pulse = exp(-sq((fract(m / 14. - uTime * 3.) - 0.5) * 7.)) * uP.z;
  float near = smoothstep(2., 10., length(cameraPosition - vW));
  float h = (body * 0.8 + smoothstep(0.8, 1., f3) * 0.7 + pulse * 0.6 * (0.4 + f2)) * span * near * softZ(1.);
  o = vec4(tintRamp(h * (0.9 + uP.z * 0.5), uC1), sat(h) * 0.4);`),
};

/** Pressure ring left along the path. Local xy plane, radius 1. */
const MACH: Def = {
  geo: () => new THREE.RingGeometry(0.45, 1, 64, 1), side: THREE.DoubleSide,
  fs: frag(/* glsl */ `
  float r = length(vP.xy), an = atan(vP.y, vP.x) / TAU;
  float f1 = flw(vec2(r * 2. - uT, an * 5. + uSeed)), f2 = nz(vec2(an * 3. + uSeed, 0.4)).r;
  float front = exp(-sq((r - 0.9) * 22.));
  float wake = smoothstep(0.5, 0.9, r) * step(r, 0.92) * smoothstep(0.4, 0.9, f1);
  float h = (front * 1.2 + wake * 1.1) * smoothstep(0.3, 0.7, f2 + 0.1) * (1. - uT) * smoothstep(2., 8., length(cameraPosition - vW)) * softZ(0.8);
  o = vec4(tintRamp(h * 1.3, uC1), sat(h) * 0.3);`),
};

/** Column of light thrown up by the detonating wake. Base at y=0, height 1. */
const PILLAR: Def = {
  geo: () => new THREE.CylinderGeometry(0.35, 1, 1, 24, 1, true).translate(0, 0.5, 0), side: THREE.DoubleSide,
  fs: frag(/* glsl */ `
  float y = vP.y, an = vUv.x;
  float f1 = flw(vec2(y * 1.2 - uT * 3. + uSeed, an * 3.)), f2 = nz(vec2(y * 2. - uT * 4., an * 5. + uSeed)).g;
  float facing = abs(dot(N, V));
  float top = 1. - pow(1. - sat(uT * 4.), 3.);
  float h = (0.35 + smoothstep(0.35, 0.9, f1 * 0.7 + f2 * 0.5)) * facing * facing * (1. - smoothstep(top * 0.4, top, y + (f2 - 0.5) * 0.3));
  h *= (1. - uT) * (1.3 - y * 0.6) * smoothstep(3., 10., length(cameraPosition - vW));
  o = vec4(tintRamp(h * 1.5, uC1), sat(h) * 0.35);`),
};

// ---------- lightspeed lance ----------
const ghostsOf = new WeakMap<Kit, Ghosts>();
export function lance(k: Run, a: V3, b: V3, n: number) {
  const S = scope(k), K = S.K, L = a.distanceTo(b), d = b.clone().sub(a).normalize(), [x, y] = basis(d);
  const total = 0.6 + n * 0.05, mid = a.clone().lerp(b, 0.5);
  calm(K, mid, L * 0.5 + 35, total + 6, CLEAN);
  K.dim(mid, L * 0.6, rgb(0x050a18), total + 0.8, 0.1, 0.7, 0.3);
  const line = seg(a, b, 32), hel = arr(96);
  // afterimages strung along the path
  let gfx = ghostsOf.get(K);
  if (!gfx) { const g = (gfx = new Ghosts(K.u.uTime as { value: number }, 8)); ghostsOf.set(K, g); K.root.add(g.group); }
  const G = gfx; K.run(1.2, (_u, dt) => { G.update(dt); });
  const ghosts = Math.min(7, Math.floor(L / 8));
  for (let i = 0; i < ghosts; i++) G.snap(k.pl.avatar.object, { at: a.clone().lerp(b, (i + 0.5) / ghosts).setY(a.y + (b.y - a.y) * ((i + 0.5) / ghosts) - 1.2), color: i % 2 ? 0x3d7dff : 0x8fd0ff, hdr: 3, life: 0.7 + i * 0.06, alpha: 1 });
  nova(K, a, DEEP, 9, 0.5);
  mark(K, 'furrow', a, 2.2, { to: b, c: DEEP, dur: 7, grow: 0.12, cool: 4, heat: 1.3 });
  for (let m = 3; m < L - 3; m += 10) {
    const p = a.clone().lerp(b, m / L), s = rnd(4.5, 6.5);
    const h = K.mesh(MACH, { p, s: 1, c: DEEP, dur: 0.5, a: 0.8, fin: 0.02, fout: 0.1, delay: (m / L) * 0.12, tick: (o, u) => { o.scale.setScalar(1 + out3(u) * s); } });
    h.m.lookAt(p.clone().add(d));
  }
  const streaks = Array.from({ length: 36 }, () => { const an = rnd(0, TAU), r = rnd(0.6, 4), f = rnd(0, 0.85); const o = a.clone().lerp(b, f).addScaledVector(x, Math.cos(an) * r).addScaledVector(y, Math.abs(Math.sin(an)) * r * 0.8 - 0.6); return seg(o, o.clone().addScaledVector(d, rnd(5, 14)), 4); });
  for (const [rad, col, al] of [[1.1, DEEP, 1], [2.6, DEEP, 0.8]] as const) {
    const sh = S.add(K.mesh(SHEATH, { p: mid, s: v3(rad, rad, L), c: col, a: al, dur: total + 0.1, fin: 0.02, fout: 0.1, P: [0, -0.1, 0, L], tick: (m, _u, _dt, t) => {
      const ch = sstep(0.15, 0.6, t), rr = rad * (1.5 - 0.5 * out3(t / 0.3) - ch * 0.35);
      m.scale.set(rr, rr, L); m.u.uP.value.set(out3(t / 0.12) * 1.05, sat((t - 0.6) / (total - 0.6)) * 1.1 - 0.05, ch, L);
    } }));
    sh.m.lookAt(b);
  }
  S.add(K.run(total + 0.1, (_u, dt, t) => {
    const head = out3(t / 0.12), gone = sat((t - 0.6) / (total - 0.6));
    const i0 = Math.min(31, Math.floor(gone * 32)), i1 = Math.max(i0 + 2, Math.ceil(head * 32) + 1);
    const pts = line.slice(i0, i1);
    const charge = sstep(0.15, 0.6, t), burst = 1 - out3(t / 0.3);
    const w = 0.8 + burst * 1.6 + charge * 0.5 + Math.sin(t * 60) * 0.08 * charge;
    K.strip(pts, { k: 'fire', c: DEEP, w: w * 1.6, a: 0.8, scroll: 5, scale: 3 });
    K.strip(pts, { k: 'energy', c: DEEP, w: w * 2.2, a: 1.3, scroll: 5, scale: 3 });
    K.strip(pts, { k: 'bolt', c: DEEP, w: w * 2.6, a: 1.3 });
    K.strip(pts, { k: 'glow', c: DEEP, w: w * 4, a: 0.3 });
    for (let s = 0; s < 3; s++) {
      for (let i = 0; i < 96; i++) { const f = gone + (head - gone) * (i / 95), an = f * L * 0.3 - t * 10 + s * 2.09, r = (2.8 - charge * 1.4) * (0.85 + 0.2 * Math.sin(f * 20 + s)); hel[i].lerpVectors(a, b, f).addScaledVector(x, Math.cos(an) * r).addScaledVector(y, Math.sin(an) * r); }
      K.strip(hel, { k: 'energy', c: DEEP, w: 0.8, a: 1.2, seed: s / 3, scroll: 4, scale: 2 });
      K.strip(hel, { k: 'bolt', c: DEEP, w: 0.35, a: 0.6 });
    }
    if (t < 0.6) streaks.forEach((s) => K.strip(s, { k: 'bolt', c: DEEP, w: (f) => 0.3 * Math.sin(f * Math.PI), a: 1 - (t / 0.6) ** 2 }));
    for (let i = K.n(dt * 140); i > 0; i--) { // charge gathering into the wake
      const p = a.clone().lerp(b, rnd(gone, head)), o = dir3().multiplyScalar(3.5);
      K.emit({ k: 'spark', p: p.add(o), v: o.multiplyScalar(-4), s: 0.04, c: CYAN, life: 0.25, stretch: 0.04 });
    }
    if (Math.random() < dt * 40) { const f = rnd(gone, 0.85), p = a.clone().lerp(b, f); bolt(K, p, Math.random() < 0.5 ? a.clone().lerp(b, f + 0.15) : K.ground(p.clone().addScaledVector(x, rnd(-6, 6))), { c: DEEP, w: 0.45, life: 0.15, branches: 2 }); }
  }));
  for (let i = K.n(L * 0.6); i > 0; i--) { // dust blasted aside
    const p = K.ground(a.clone().lerp(b, Math.random()), 0.6), sg = i % 2 ? 1 : -1;
    K.emit({ k: 'dust', p, v: x.clone().multiplyScalar(sg * rnd(10, 20)).setY(1), drag: 3, s: 1, s1: 2.6, c: DUSTC, g: DEEP, heat: 0.3, a: 0.3, life: rnd(1, 1.6), f0: 0.1, f1: 0.85 });
  }
  for (let i = 0; i < 3; i++) K.light(a.clone().lerp(b, (i + 0.5) / 3), BLUE, 3, 25, total);
  return {
    cut(e: Entity) { const c = center(e); gash(K, c, 6, { c: DEEP, c2: CYAN, life: 0.6 }); sparks(K, c, CYAN, 30, 20, { dir: d }); },
    arrive(c: V3) {
      nova(K, c, DEEP, 7, 0.45); sparks(K, c, CYAN, 50, 22, { dir: d, spread: 0.9 });
      mark(K, 'shock', c, 10, { c: DEEP, dur: 0.5, heat: 1.3 }); surge(K, K.ground(c), 7, 10, { a: 0.3, life: 1.4 });
      F.distort(k.fx, c, 8, 0, 1, 0.4);
    },
    blast(p: V3, i: number) {
      const g = K.ground(p), last = i === n, big = i % 2 === 0 && !last;
      bed(K, g, 9, 10, 0.4);
      // the last blast is at the hero's feet, so keep it low and wide
      nova(K, up(g, last ? 1 : 2), DEEP, last ? 6 : big ? 12 : 8, 0.7, last ? 0.7 : 1.1);
      if (!last) {
        const H = rnd(12, 22) * (big ? 1.3 : 1), W = big ? 3 : 2;
        K.mesh(PILLAR, { p: g, s: v3(W, H, W), c: DEEP, dur: 0.9, fin: 0.02, fout: 0.1, tick: (m, u) => { const w = W * (1.2 - u); m.scale.set(w, H, w); } });
        const pts = seg(g, up(g, H), 8);
        K.run(0.4, (u) => K.strip(pts, { k: 'bolt', c: DEEP, w: (f) => 1.6 * (1 - f * 0.9) * (1 - u), a: 1 - u }));
        K.emit({ k: 'blast', p: up(g, 2.5), v: v3(0, 3, 0), s: 3, s1: 5.5, c: rgb(0x3a3e48), g: DEEP, heat: 1.1, a: 0.6, life: 1.1, f0: 0.05 });
        for (let j = 0; j < 3; j++) K.after(0.3 + j * 0.25, () => bolt(K, up(g, 0.3), up(g, rnd(2, 5)).add(v3(rnd(-3, 3), 0, rnd(-3, 3))), { c: DEEP, w: 0.3, life: 0.2, branches: 2 }));
      }
      for (const sg of [-1, 1]) for (let j = K.n(8); j > 0; j--) K.emit({ k: 'spark', p, v: x.clone().multiplyScalar(sg * rnd(12, 34)).setY(rnd(0, 14)).addScaledVector(d, rnd(-6, 6)), c: j % 3 ? CYAN : HOTW, s: 0.05, life: rnd(0.4, 0.8), drag: 2, grav: 8, stretch: 0.04 });
      sparks(K, up(g, 0.5), CYAN, 20, 28, { up: 1, s: 0.05 });
      embers(K, up(g, 2), CYAN, 20, 8, 2.5, 2.2);
      if (big) {
        mark(K, 'scar', g, 6, { c: DEEP, dur: 6, cool: 2.5, heat: 1.2 });
        mark(K, 'shock', g, 9, { c: DEEP, dur: 0.45, heat: 0.9 });
        for (const sg of [-1, 1]) bolt(K, up(g, 1), K.ground(g.clone().addScaledVector(x, sg * rnd(6, 10)).addScaledVector(d, rnd(-3, 3))), { c: DEEP, w: 0.5, life: 0.35, branches: 3 });
        K.light(up(g, 3), BLUE, 4, 22, 0.5);
        chips(K, g, 12, 16, SOOT, CYAN);
      }
      if (last) { mark(K, 'shock', g, 14, { c: DEEP, dur: 0.5, heat: 0.9 }); }
    },
  };
}

// ---------- cinder shroud ----------
const BLOOD = rgb(0xff3a20);
const EMBER = rgb(0xff6a20, 0.5);
export function cinderShroud(k: Run, r: number, dur: number) {
  const S = scope(k), K = S.K, life = dur + 0.6;
  const zone = calm(K, k.pos, r * 3, 5, CLEAN);
  const veil = S.add(mark(K, 'cinder', k.pos, r * 1.12, { dur: life, grow: 0.5, cool: dur * 4, heat: 1 }));
  const glow = S.add(mark(K, 'glow', k.pos, r * 1.5, { c: FIRE, dur, heat: 0.25 }));
  S.add(K.dim(k.pos, r * 2, rgb(0x0c0604), life, 0.4, 0.8, 0.22));
  const L = K.light(up(k.pos, 3), FIRE, 3, 22, Infinity); S.onEnd(() => L?.release());
  surge(K, k.pos, r, 16, { k: 'wisp', c: INK, g: FIRE, heat: 0.2, a: 0.7, life: 1.2 });
  mark(K, 'shock', k.pos, r * 1.5, { c: FIRE, dur: 0.5, heat: 1.2 });
  sparks(K, up(k.pos, 1), FIRE, 60, 18, { up: 1, s: 0.035 });
  const pts = arr(36), toCam = v3();
  let zoneT = 0;
  // keep the lane between camera and hero thinner so the hero stays readable
  const clear = (a: number) => { const ca = Math.atan2(toCam.z, toCam.x); return 0.05 + 0.95 * sstep(0.5, 1.2, Math.abs(Math.atan2(Math.sin(a - ca), Math.cos(a - ca)))); };
  S.add(K.run(life, (_u, dt, t) => {
    const c = k.pos, env = out3(t / 0.5) * (1 - sat((t - dur + 0.3) / 0.9)), R = r * (0.4 + 0.6 * out3(t / 0.5));
    toCam.copy(flatDir(c, K.cam));
    glow?.m.position.copy(c); veil?.m.position.copy(c);
    if ((zoneT -= dt) <= 0) { zoneT = 0.5; calm(K, c, r * 3, 5, { ...CLEAN, id: zone }); }
    if (L) { L.position.set(c.x, c.y + 3, c.z); L.intensity = (1.6 + Math.sin(t * 17) * 0.3 + Math.sin(t * 7) * 0.3) * env; }
    // mantle clinging to the hero
    for (let s = 0; s < 3; s++) {
      for (let i = 0; i < 36; i++) { const f = i / 35, a = -t * 5 + s * 2.1 + f * 6, q = 1 - f * 0.45; pts[i].set(c.x + Math.cos(a) * q, c.y + f * 2.6, c.z + Math.sin(a) * q); }
      K.strip(pts, { k: s ? 'ink' : 'fire', c: s ? INK : BLACK, c2: EMBER, w: (f) => 0.22 * Math.sin(f * Math.PI), a: env * 0.7, seed: s / 3, scroll: 2 });
    }
    if (t > dur) return;
    const orb = (w: number, g = 0) => ({ x: c.x, z: c.z, w, grow: g });
    for (let i = K.n(dt * 30); i > 0; i--) { // smoke peeling off the tips
      const a = rnd(0, TAU), v = clear(a); if (v < 0.5) continue;
      K.emit({ k: i % 3 ? 'wisp' : 'dust', p: ring(c, R * rnd(0.8, 1.05), a, rnd(2, 6)), v: v3(0, rnd(2, 4), 0), s: 2, s1: 4.2, c: INK, g: FIRE, heat: 0.1, a: 0.75 * v, life: rnd(1.2, 1.8), spin: 0.6, f0: 0.2, f1: 0.8, orbit: orb(1.0, -1.5) });
    }
    for (let i = K.n(dt * 100); i > 0; i--) { // wall of black fire, rising in wheeling crests
      const a = rnd(0, TAU), v = clear(a); if (v < 0.4 && i % 4) continue;
      const crest = 0.7 + 0.7 * (0.5 + 0.5 * Math.sin(a * 5 - t * 4.5)), s = rnd(2.8, 4.8) * crest * (0.3 + 0.7 * v);
      K.emit({ k: 'cinder', p: ring(c, R * rnd(0.8, 1.0), a, s * 0.8), v: v3(0, rnd(1, 3), 0), s: s * 0.8, s1: s * 1.2, c: INK, heat: 1, life: rnd(0.8, 1.3), orbit: orb(0.9, -0.8) });
    }
    for (let i = K.n(dt * 8); i > 0; i--) {
      const a = rnd(0, TAU), v = clear(a), s = rnd(1.2, 2) * (0.4 + 0.6 * v);
      K.emit({ k: 'flame', p: ring(c, R * rnd(0.75, 0.85), a, s * 0.8), v: v3(0, rnd(1, 3), 0), s, s1: s * 1.3, heat: 1.1, life: rnd(0.5, 0.9), orbit: orb(1.0) });
    }
    for (let i = K.n(dt * 12); i > 0; i--) { // black fire licking up the hero
      K.emit({ k: 'cinder', p: ring(c, 0.8, rnd(0, TAU), 0.6), v: v3(0, 2.5, 0), s: 0.7, s1: 1, c: INK, heat: 0.9, a: 0.6, life: 0.6, orbit: orb(5) });
    }
    for (let i = K.n(dt * 90); i > 0; i--) K.emit({ k: i % 2 ? 'spark' : 'ember', p: ring(c, R * rnd(0.3, 1.05), rnd(0, TAU), rnd(0.2, 3)), v: v3(0, rnd(2, 6), 0), s: i % 2 ? 0.03 : rnd(0.06, 0.12), c: FIRE, life: rnd(0.8, 1.8), stretch: i % 2 ? 0.03 : 0, turb: 0.8, orbit: orb(2.2, 0.5) });
  }, () => { L?.release(); }));
  S.add(K.after(dur, () => {
    const c = k.pos.clone();
    surge(K, c, r * 1.3, 20, { c: SOOT, g: FIRE, heat: 0.5, a: 0.6 });
    embers(K, up(c, 1.5), FIRE, 100, 14, 4, 2);
    mark(K, 'shock', c, r * 1.6, { c: FIRE, dur: 0.5, heat: 1.2 });
    mark(K, 'scorch', c, r, { dur: 6, grow: 0.2, cool: 3, heat: 0.6 });
  }));
  let live = 0;
  return {
    /** The shroud draws its own smoke, so its scorching ticks skip the generic kind. */
    quiet(fn: () => void) { quietImpact(K, k.pos, fn); },
    drain(e: Entity) {
      const c = center(e);
      K.emit({ k: 'cinder', p: c, v: v3(0, 3, 0), s: 1.3, s1: 1.9, c: INK, heat: 1.2, life: 0.7 });
      if (live > 4) return; live++;
      const bow = v3(rnd(-2, 2), rnd(1.5, 3), rnd(-2, 2)), tp = arr(16);
      K.run(0.5, (u) => {
        const b = k.chest(), a = center(e);
        for (let i = 0; i < 16; i++) { const f = sat(u * 1.7 - 0.7 + (i / 15) * 0.7); tp[i].lerpVectors(a, b, f).addScaledVector(bow, Math.sin(f * Math.PI)); }
        K.strip(tp, { k: 'energy', c: BLOOD, w: (f) => 0.35 * f + 0.02, a: 1 - u * 0.4, scroll: 3 });
      }, () => { live--; });
    },
  };
}
