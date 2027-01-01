import type { GameContext, Vec3 } from '@/contracts';
import { stage } from './kit';
import { getVfx, v3, rnd, P, R, D, UP, easeOut, clamp01, env, type Vfx, type Fx, type RibbonStyle, type ShellHandle } from './vfx/core';
import { SHADOW, DRAIN, INKY, decal, smoke, wisps, tether, slash, tendril, cloud, impact, explosion, implode, distort, embers, floorAt, dust, grit, type Palette } from './vfx/fx';

const INK = INKY(SHADOW);
const HAZE = SHADOW.deep.clone().multiplyScalar(0.5);
const HAZE2 = SHADOW.deep.clone().multiplyScalar(0.1);
const _p = v3(), _v = v3();
const pts = (n: number) => Array.from({ length: n }, () => v3());
const yawTo = (d: Vec3) => Math.atan2(-d.x, -d.z);

export const ink = (f: Vfx, p: Vec3, r: number, dur = 3, pl: Palette = SHADOW) => decal(f, D.ink, p, r * 1.3, pl, dur);

/** A single drifting wisp, cheap enough for per-frame use. */
export function wisp(f: Vfx, x: number, y: number, z: number, s = 0.4, pl: Palette = SHADOW, up = 1.2) {
  _p.set(x, y, z); _v.set(rnd(-0.4, 0.4), up * rnd(0.6, 1.3), rnd(-0.4, 0.4));
  f.emit({ p: _p, v: _v, kind: P.wisp, c: INK, c2: pl === SHADOW ? HAZE : pl.deep, size: s, size1: s * 2, life: rnd(0.6, 1.1), drag: 1, a: 0.6, stretch: 0.5 });
}

/** Low rolling smoke pushed outward along the ground. */
export function roll(f: Vfx, p: Vec3, r: number, n = 10, pl: Palette = SHADOW) {
  _p.set(p.x, floorAt(f, p) + 0.3, p.z);
  f.burst({ p: _p, n, kind: P.smoke, c: INK, c2: pl === SHADOW ? HAZE : pl.deep, speed: [r * 1.2, r * 2.6], flat: true, up: 0.3, size: [0.4 + r * 0.12, 0.6 + r * 0.22], grow: 2.2, life: [0.9, 1.6], drag: 2.6, a: 0.7, spin: 0.3 });
}

/** Whipping strand of shadow that shoots from a to b, then recoils. */
export function lash(f: Vfx, a: Vec3, b: Vec3, w = 0.18, dur = 0.4, pl: Palette = SHADOW, m = 0) {
  const A = a.clone(), B = b.clone(), d = B.clone().sub(A), L = d.length();
  if (L < 0.05) return null;
  const side = v3().crossVectors(d, UP);
  if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
  side.normalize();
  const lift = v3().crossVectors(side, d).normalize();
  const amp = Math.min(1.6, L * 0.12), N = 20;
  const strands = 1 + Math.round(m * 2);
  const sets = Array.from({ length: strands }, (_, i) => ({
    p: pts(N + 1), ph: rnd(0, 6.28), k: i ? 1.5 : 1,
    st: { style: R.smoke, c: pl.ink, c2: pl.mid, w: (u: number) => w * 1.8 * (i ? 0.55 : 1) * (1.1 - 0.75 * u) + 0.03, seed: rnd(0, 9), scroll: 4, a: 1, scale: 0.4 + w * 2 } as RibbonStyle,
  }));
  return f.fx(dur, (t, _dt, age) => {
    const head = easeOut(t * 3.2), tail = clamp01((t - 0.45) / 0.55) * 0.9;
    for (const s of sets) {
      for (let i = 0; i <= N; i++) {
        const u = tail + (head - tail) * (i / N), e = Math.sin(u * Math.PI) * amp * s.k * (1 - t * 0.6);
        s.p[i].lerpVectors(A, B, u)
          .addScaledVector(side, Math.sin(u * 7 - age * 22 + s.ph) * e)
          .addScaledVector(lift, Math.cos(u * 5 - age * 16 + s.ph) * e * 0.6 + e * 0.4);
      }
      s.st.a = 1 - t * t;
      f.ribbon(s.p, s.st);
    }
  });
}

/** Stream of stolen life flowing from `from` back to `to`. */
export function drain(f: Vfx, to: () => Vec3, from: () => Vec3, dur = 0.55, w = 0.2, m = 0) {
  const src = from().clone();
  f.burst({ p: src, n: 3 + m * 6, kind: P.glow, c: DRAIN.mid, c2: DRAIN.deep, speed: [0.5, 2], size: [0.04, 0.09], grow: 0.3, life: [0.4, 0.8], drag: 2, radius: 0.3 });
  smoke(f, src, 3 + m * 3, 0.5 + m * 0.3, DRAIN, 1.5, 0.9);
  let acc = 0;
  f.fx(dur, (_t, dt) => {
    acc += dt * (14 + m * 20);
    while (acc >= 1) {
      acc--;
      const A = to(), B = from();
      _p.lerpVectors(B, A, Math.random() * 0.3);
      _v.subVectors(A, _p).multiplyScalar(2.6);
      f.emit({ p: _p, v: _v, kind: P.wisp, c: DRAIN.ink, c2: DRAIN.mid, size: w * 1.3, size1: w * 0.6, life: 0.38, a: 0.8, stretch: 1.2 });
    }
  });
  return tether(f, to, from, DRAIN, dur, w, 1 + Math.round(m * 2));
}

/** Coils of shadow spiralling around a body. */
export function coil(f: Vfx, at: () => Vec3, r: number, h: number, dur: number, pl: Palette = SHADOW, n = 2) {
  const N = 24;
  const sets = Array.from({ length: n }, (_, i) => ({
    p: pts(N + 1), ph: (i / n) * 6.28,
    st: { style: R.smoke, c: pl.ink, c2: pl.mid, w: (u: number) => (0.08 + r * 0.22) * Math.sin(Math.PI * (0.1 + u * 0.85)), seed: rnd(0, 9), scroll: 2, a: 1 } as RibbonStyle,
  }));
  return f.fx(dur, (t, _dt, age) => {
    const c = at(), grow = easeOut(age / 0.35), al = dur === Infinity ? 1 : env(t, 0.08, 0.25);
    for (const s of sets) {
      for (let i = 0; i <= N; i++) {
        const u = (i / N) * grow, an = s.ph + u * 9 + age * 3, rr = r * (1.25 - 0.4 * u) * (1 + 0.08 * Math.sin(age * 8 + u * 6));
        s.p[i].set(c.x + Math.cos(an) * rr, c.y + u * h, c.z + Math.sin(an) * rr);
      }
      s.st.a = al;
      f.ribbon(s.p, s.st);
    }
  });
}

/** Tendril rooted at `base` that keeps reaching for a live point. */
export function grip(f: Vfx, base: Vec3, to: () => Vec3, thick: number, dur: number, pl: Palette = SHADOW, delay = 0): ShellHandle {
  const b = base.clone();
  return f.shell('tendril', {
    p: b, c: pl.ink, c2: pl.mid.clone().multiplyScalar(1.5), dur, delay, params: [1, thick, 0, 0.35], fadeIn: 0.01, fadeOut: 0.2,
    update: (m, t, _dt, age) => {
      const q = to();
      m.u.uP.value.x = Math.max(0.4, q.y - b.y) * 1.05;
      m.u.uBend.value.set((q.x - b.x) * 1.05, 0, (q.z - b.z) * 1.05);
      m.u.uT.value = Math.max(0.02, easeOut(age / 0.3) * (1 - 0.7 * clamp01((t - 0.75) / 0.25)));
    },
  });
}

/** Several tendrils rising around a point and closing over it. */
export function snare(f: Vfx, feet: Vec3, r: number, h: number, dur: number, m: number, pl: Palette = SHADOW, to?: () => Vec3) {
  const gy = floorAt(f, feet), n = 2 + Math.round(m * 3), a0 = rnd(0, 6.28);
  const fixed = v3(feet.x, feet.y + h * 0.6, feet.z), get = to ?? (() => fixed);
  const out: Fx[] = [];
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * 6.28, d = r + 0.5 + h * 0.2;
    out.push(grip(f, v3(feet.x + Math.cos(a) * d, gy - 0.1, feet.z + Math.sin(a) * d), get, 0.1 + h * 0.06 + m * 0.05, dur, pl, i * 0.03));
  }
  wisps(f, v3(feet.x, gy + 0.3, feet.z), 4 + m * 6, 0.4 + r * 0.4, pl, r + 0.4, 2);
  return out;
}

/** Field of writhing tendrils over a pool of ink. */
export function thicket(f: Vfx, c: Vec3, r: number, len: number, dur: number, m: number, pl: Palette = SHADOW, n = 5) {
  const gy = floorAt(f, c), g = v3(c.x, gy, c.z);
  ink(f, g, r, dur + 1.5, pl);
  roll(f, g, r, 8 + m * 10, pl);
  const count = Math.round(n + m * n);
  for (let i = 0; i < count; i++) {
    const a = i * 2.4, d = r * Math.sqrt((i + 0.5) / count) * 0.9;
    tendril(f, v3(c.x + Math.cos(a) * d, gy - 0.1, c.z + Math.sin(a) * d), len * rnd(0.7, 1.25), 0.1 + len * 0.08, pl, dur * rnd(0.85, 1.1), { delay: (d / r) * 0.25 });
  }
  wisps(f, v3(c.x, gy + 0.5, c.z), 6 + m * 10, 0.6 + r * 0.08, pl, r * 0.8, 2.2);
}

/** Tendrils slamming down and tearing up the ground. */
export function crush(f: Vfx, c: Vec3, r: number, m: number, pl: Palette = SHADOW, quiet = false) {
  const gy = floorAt(f, c), g = v3(c.x, gy, c.z), top = v3(c.x, gy + r * 0.3, c.z), n = 3 + Math.round(m * 3), a0 = rnd(0, 6.28);
  for (let i = 0; i < n; i++) {
    const a = a0 + (i / n) * 6.28;
    tendril(f, v3(c.x + Math.cos(a) * r, gy - 0.1, c.z + Math.sin(a) * r), r, 0.12 + r * 0.09, pl, 0.9, { toward: top, delay: i * 0.02 });
  }
  explosion(f, g, r, pl, m, { ground: true, quiet });
}

/** Lingering bank of darkness. */
export function pall(f: Vfx, c: Vec3, r: number, dur: number, m: number, follow?: () => Vec3, pl: Palette = SHADOW): Fx[] {
  const at = follow ?? (() => c);
  const out: Fx[] = [];
  const d = ink(f, c, r, dur, pl);
  out.push(d);
  const vols: { h: ReturnType<typeof cloud>; o: Vec3 }[] = [];
  for (let i = 0; i < 2; i++) {
    const a = i * 3.1 + rnd(0, 1), o = v3(Math.cos(a) * r * 0.3, r * 0.2, Math.sin(a) * r * 0.3);
    const h = cloud(f, c.clone().add(o), v3(r * 0.8, r * rnd(0.35, 0.5), r * 0.8), pl, dur, { density: 0.35 + m * 0.15, swirl: 0.8, glow: 0.15 });
    vols.push({ h, o }); out.push(h);
  }
  smoke(f, v3(c.x, c.y + r * 0.2, c.z), 8 + m * 6, r * 0.35, pl, r * 1.2, 1.6, 0.3);
  let acc = 0;
  out.push(f.fx(dur, (_t, dt) => {
    const q = at();
    if (follow) { d.mesh.position.set(q.x, q.y + 0.05, q.z); for (const v of vols) v.h.mesh.position.addVectors(q, v.o); }
    acc += dt * ((vols.length ? 10 : 16) + m * 8);
    while (acc >= 1) {
      acc--;
      const a = rnd(0, 6.28), rr = r * Math.sqrt(Math.random()) * 0.9, s = 0.8 + r * 0.25;
      _p.set(q.x + Math.cos(a) * rr, q.y + rnd(0.4, r * 0.5), q.z + Math.sin(a) * rr);
      _v.set(-Math.sin(a) * 1.2, 0.3, Math.cos(a) * 1.2);
      f.emit({ p: _p, v: _v, kind: P.smoke, c: INK, c2: HAZE, size: s, size1: s * 1.8, life: rnd(1.2, 2), drag: 1, a: 0.6, spin: 0.2 });
      wisp(f, _p.x, q.y + 0.2, _p.z, 0.5 + m * 0.3, pl, 2);
    }
  }));
  return out;
}

/** Shadow clinging over a target's eyes. */
export function blindfold(f: Vfx, head: Vec3, s: number, m: number) {
  smoke(f, head, 3 + m * 3, 0.3 * s + 0.15, SHADOW, 0.6, 1.1, 0.2);
  wisps(f, head, 3 + m * 4, 0.25 * s + 0.1, SHADOW, 0.25 * s, 0.8);
}

/** A shape of the hero's own shadow, wrapped in smoke. */
export function shade(f: Vfx, p: Vec3, s: number, dur: number, face: Vec3, pl: Palette = SHADOW, follow?: () => Vec3) {
  const at = follow ?? (() => p), base = p.clone();
  let acc = 0;
  smoke(f, v3(p.x, p.y + s, p.z), 6, s * 0.7, pl, s * 1.5, 1.2);
  return f.shell('wraith', {
    p: base, c: pl.ink, c2: pl.mid, s, dur, rotY: yawTo(face), params: [0.6, 0, 0, 0], fadeIn: 0.12, fadeOut: 0.3, t: 0,
    update: (me, t, dt, age) => {
      const q = at();
      me.position.copy(q);
      me.position.y += s * 0.1 + Math.sin(age * 2) * s * 0.05;
      me.u.uT.value = 0.5 * (1 - easeOut(age / 0.5)) + 0.8 * clamp01((t - 0.65) / 0.35);
      acc += dt * 12;
      while (acc >= 1) {
        acc--;
        _p.set(q.x + rnd(-0.3, 0.3) * s, q.y + rnd(0, 0.7) * s, q.z + rnd(-0.3, 0.3) * s);
        _v.set(rnd(-0.3, 0.3) * s, rnd(0.3, 1) * s, rnd(-0.3, 0.3) * s);
        f.emit({ p: _p, v: _v, kind: Math.random() < 0.5 ? P.smoke : P.wisp, c: INK, c2: HAZE, size: s * 0.3, size1: s * 0.6, life: rnd(0.7, 1.3), drag: 1, a: 0.6 });
      }
    },
  });
}

/** Shadow flowing along the ground between two points. */
export function seep(f: Vfx, a: Vec3, b: Vec3, w: number, dur = 0.6, pl: Palette = SHADOW) {
  const A = v3(a.x, floorAt(f, a) + 0.15, a.z), B = v3(b.x, floorAt(f, b) + 0.15, b.z);
  const d = B.clone().sub(A), L = d.length();
  if (L < 0.3) return;
  const side = v3(-d.z, 0, d.x).normalize(), N = 16, p = pts(N + 1), sides = pts(N + 1).map((s) => s.copy(side)), ph = rnd(0, 6);
  const st: RibbonStyle = { style: R.smoke, c: pl.ink, c2: pl.mid, w: (u) => w * (0.3 + 0.7 * Math.sin(Math.PI * u)), sides, seed: ph, a: 1 };
  let acc = 0;
  f.fx(dur, (t, dt) => {
    const head = easeOut(t * 2.5);
    for (let i = 0; i <= N; i++) { const u = (i / N) * head; p[i].lerpVectors(A, B, u).addScaledVector(side, Math.sin(u * 6 + ph) * w * 0.6 * Math.sin(u * Math.PI)); }
    st.a = 1 - t * t;
    f.ribbon(p, st);
    acc += dt * 30;
    while (acc >= 1) { acc--; _p.lerpVectors(A, B, Math.random() * head); wisp(f, _p.x, _p.y, _p.z, w * 0.6, pl, 1.5); }
  });
}

/** Body dissolving into, or rising out of, a pool of shadow. */
export function sink(f: Vfx, p: Vec3, m: number, s = 1) {
  const g = v3(p.x, floorAt(f, p), p.z), c = v3(p.x, p.y + 1, p.z);
  ink(f, g, 1.4 * s * (1 + m * 0.6), 2.2);
  smoke(f, c, (6 + m * 6) * s, 0.7 * s, SHADOW, 1.8 * s, 1);
  wisps(f, c, (6 + m * 8) * s, 0.45 * s, SHADOW, 0.5 * s, 2.5);
  roll(f, g, 2.5 * s, 6 + m * 6);
}

/** Canopy of night: a dark mass overhead feeding on the ground below. */
export function nightfall(f: Vfx, c: Vec3, r: number, h: number, dur: number, m: number, pl: Palette = SHADOW): Fx[] {
  const gy = floorAt(f, c), g = v3(c.x, gy, c.z), top = v3(c.x, gy + h, c.z), out: Fx[] = [];
  out.push(ink(f, g, r, dur + 1.5, pl));
  const core = r * 0.2, glow = DRAIN.mid.clone().lerp(SHADOW.mid, 0.5).multiplyScalar(1.8);
  const grow = (k: number) => (me: { scale: Vec3 }, t: number, _dt: number, age: number) => { me.scale.setScalar(Math.max(0.01, k * easeOut(age / 1.2) * (1 - clamp01((t - 0.93) / 0.07)))); };
  out.push(f.shell('void', { p: top, c: pl.ink, c2: glow, s: core, dur, fadeIn: 0.05, fadeOut: 0.03, params: [0, 0, core * 1.5, 0], update: grow(core * 2.5) }));
  out.push(f.shell('disc', { p: top, c: glow, c2: pl.deep.clone().multiplyScalar(2), s: core, dur, params: [0, 0, 0, 0], fadeIn: 0.15, fadeOut: 0.06, a: 0.6,
    update: (me, t, dt, age) => { grow(core * 3.6)(me, t, dt, age); me.rotation.set(0.22, 0, 0.12); } }));
  const dz = distort(f, top, core * 4, 1, 1.2, dur); if (dz) out.push(dz);
  // canopy: a slow wheel of smoke around and above the core, leaving its face clear
  const canopy = (n: number, l: number) => {
    for (let i = 0; i < n; i++) {
      const a = rnd(0, 6.28), d = r * Math.sqrt(rnd(0.05, 1.1)), s = r * rnd(0.2, 0.3);
      _p.set(top.x + Math.cos(a) * d, top.y + r * rnd(0.3, 0.42) + (d / r - 0.5) * -r * 0.15, top.z + Math.sin(a) * d);
      _v.set(-Math.sin(a) * r * 0.18 - Math.cos(a) * r * 0.04, rnd(-0.3, 0.5), Math.cos(a) * r * 0.18 - Math.sin(a) * r * 0.04);
      f.emit({ p: _p, v: _v, kind: i % 3 ? P.smoke : P.wisp, c: INK, c2: d < r * 0.65 ? HAZE : HAZE2, size: s, size1: s * 1.5, life: l * rnd(0.8, 1.2), a: 0.9, spin: rnd(-0.2, 0.2) });
    }
  };
  canopy(f.n(44), Math.min(3, dur));
  const n = 5 + Math.round(m * 5);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.28 + rnd(-0.5, 0.5), d = r * rnd(0.45, 1.1), b = v3(c.x + Math.cos(a) * d, gy - 0.2, c.z + Math.sin(a) * d);
    const sw = a + rnd(0.3, 1.6), td = r * rnd(0.25, 0.6), tgt = v3(c.x + Math.cos(sw) * td, gy + h * rnd(0.4, 0.9), c.z + Math.sin(sw) * td);
    const th = (0.12 + r * 0.024) * rnd(0.55, 1.3);
    out.push(i % 2 === 1 ? tendril(f, b, h * rnd(0.45, 0.75), th, pl, dur, { delay: rnd(0, 0.6) }) : tendril(f, b, h, th, pl, dur, { toward: tgt, delay: rnd(0, 0.6) }));
  }
  // streams of stolen life spiralling up into the core
  const streams = Array.from({ length: 3 + Math.round(m * 2) }, (_, i) => ({ a: i * 2.4, d: r * rnd(0.4, 0.8), p: pts(25) }));
  let acc = 0, acc2 = 0;
  out.push(f.fx(dur, (t, dt, age) => {
    const al = env(t, 0.2, 0.1);
    streams.forEach((s, i) => {
      for (let j = 0; j <= 24; j++) {
        const u = j / 24, an = s.a + u * 2.2 + age * 0.6 + Math.sin(u * 5 + i) * 0.3, d = s.d * Math.pow(u, 1.3) + core * 0.8;
        s.p[j].set(top.x + Math.cos(an) * d, top.y + (gy - top.y) * Math.pow(u, 0.8), top.z + Math.sin(an) * d);
      }
      if (al > 0.3 && Math.random() < dt * 14 * f.q) {
        const j = 8 + Math.floor(Math.random() * 16);
        _v.subVectors(s.p[j - 6], s.p[j]).multiplyScalar(1.1);
        f.emit({ p: s.p[j], v: _v, kind: P.wisp, c: INK, c2: HAZE, size: r * 0.09, size1: r * 0.05, life: 0.9, a: 0.7, spin: 1 });
      }
    });
    if (t < 0.75) { acc2 += dt * 20 * f.q; while (acc2 >= 1) { acc2--; canopy(1, Math.min(3, dur)); } }
    acc += dt * (10 + m * 12);
    while (acc >= 1) {
      acc--;
      const a = rnd(0, 6.28), d = r * rnd(0.4, 1);
      _p.set(c.x + Math.cos(a) * d, gy + rnd(0.5, 2), c.z + Math.sin(a) * d);
      _v.set(-Math.sin(a) * 4 - Math.cos(a) * 2, rnd(3, 6), Math.cos(a) * 4 - Math.sin(a) * 2);
      const s = 0.6 + r * 0.07;
      f.emit({ p: _p, v: _v, kind: P.wisp, c: INK, c2: HAZE, size: s, size1: s * 1.6, life: rnd(1.2, 2), a: 0.6, spin: 0.4 });
    }
  }));
  roll(f, g, r, 14 + m * 14, pl);
  return out;
}

export function preview(ctx: GameContext, at: Vec3) {
  const f = getVfx(ctx);
  f.freeRun++;
  const gy = floorAt(f, at), m = 0.7;
  const o = stage(ctx, v3(at.x, gy, at.z));
  const A = o(-3.2, 0, 0.8), B = o(2.2, 0, -0.6), C = o(2.6, 0, 2.2);
  const hand = o(-2.7, 1.4, 0.6), chest = o(-3.2, 1.2, 0.8), tgt = o(2.2, 1.2, -0.6), tgt2 = o(2.6, 1.2, 2.2);
  const face = B.clone().sub(A).setY(0).normalize();

  const beats: [number, () => void][] = [
    [0, () => { sink(f, A, m); shade(f, A, 1.15, 3.9, face); }],
    [0.5, () => { lash(f, hand, tgt, 0.2, 0.45, SHADOW, m); impact(f, tgt, DRAIN, 0.9); drain(f, () => chest, () => tgt, 1.1, 0.35, m); }],
    [1.1, () => { lash(f, tgt, tgt2, 0.15, 0.4, SHADOW, m); impact(f, tgt2, DRAIN, 0.4); drain(f, () => chest, () => tgt2, 0.8, 0.2, m); }],
    [1.9, () => { seep(f, A, B, 0.7, 0.6); }],
    [2.1, () => { thicket(f, B, 2.6, 2.6, 1.8, m, SHADOW, 4); snare(f, B, 0.5, 2, 1.8, m); coil(f, () => B, 0.6, 2, 1.8); }],
    [3.0, () => { slash(f, chest, face, 2.2, SHADOW, { tilt: 0.3, dur: 0.4 }); slash(f, chest, face, 2.6, SHADOW, { tilt: -0.4, dur: 0.4, flip: true }); }],
    [3.8, () => { sink(f, A, m); seep(f, A, o(0, 0, 0), 0.9, 0.6); }],
    [4.1, () => { const c = o(0, 0, 0); sink(f, c, m); pall(f, c, 3.2, 1.6, m); blindfold(f, o(2.2, 1.8, -0.6), 1, m); }],
    [5.0, () => { nightfall(f, o(0, 0, 0), 4.2, 4.5, 2.2, m); }],
    [6.6, () => { implode(f, o(0, 1.2, 0), 4, DRAIN, 0.5); }],
    [7.1, () => {
      const c = o(0, 0, 0);
      crush(f, c, 3, 0.3, SHADOW, true);
      dust(f, c, 6, 3, INK); grit(f, c, 10, 7); embers(f, o(0, 1, 0), 12, 4, DRAIN, 1.5);
    }],
  ];
  let i = 0, t = 0;
  f.withTag('preview', () => f.fx(Infinity, (_u, dt) => {
    t += dt;
    while (i < beats.length && beats[i][0] <= t) beats[i++][1]();
    if (t >= 8) { t = 0; i = 0; }
  }));
  let done = false;
  return () => {
    if (done) return;
    done = true;
    f.freeRun--;
    f.clear('preview');
  };
}
