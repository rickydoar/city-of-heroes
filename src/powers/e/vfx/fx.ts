import * as THREE from 'three';
import type { Vec3 } from '@/contracts';
import { Vfx, P, R, D, col, rnd, v3, UP, randDir, easeOut, clamp01, env, type Col, type Fx, type ShellHandle } from './core';

/** mid/deep/accent are emission colours; ink is the albedo of smoke and shadow matter. */
export interface Palette { core: Col; mid: Col; deep: Col; accent: Col; ink: Col; dark: boolean; hex: number }
const pal = (core: number, mid: number, deep: number, accent: number, dark = false, ink = 0x0b0a0e): Palette =>
  ({ core: col(core, 2.2), mid: col(mid, dark ? 0.9 : 1.5), deep: col(deep, dark ? 0.5 : 1.0), accent: col(accent, dark ? 1.0 : 1.6), ink: col(ink), dark, hex: mid });

export const ENERGY = pal(0xcfe4ff, 0x3a86ff, 0x2a2cc0, 0xffb070);
export const SOLAR = pal(0xfff0dc, 0xffa860, 0xd04818, 0xffe0b0);
export const SHADOW = pal(0xd8d0f0, 0x6e5cb0, 0x2a2448, 0xa8a0d8, true, 0x0a090d);
export const DRAIN = pal(0xf0d0d0, 0xb03a48, 0x401018, 0x7a62c8, true, 0x0d0809);
export const FROST = pal(0xe8f4ff, 0x90b8d8, 0x304860, 0xc0d8f0, true, 0x10141a);
export const DUST = col(0x55504b), SOOT = col(0x3a3838), NONE = col(0x000000);
const dim = (c: Col, k: number) => c.clone().multiplyScalar(k);
/** Smoke albedo dark enough to read as shadow but light enough to show form. */
const R1 = (r: number) => Math.min(r, 14);
export const INKY = (pl: Palette) => pl.ink.clone().multiplyScalar(4).add(new THREE.Color(0.012, 0.012, 0.016));

export function basis(dir: Vec3): [Vec3, Vec3] {
  const a = Math.abs(dir.y) > 0.95 ? v3(1, 0, 0) : UP.clone();
  const x = a.cross(dir).normalize();
  return [x, dir.clone().cross(x).normalize()];
}
export const line = (a: Vec3, b: Vec3, n = 12) => Array.from({ length: n + 1 }, (_, i) => a.clone().lerp(b, i / n));

// ---------- feel ----------
const inPreview = (f: Vfx) => f.tag === 'preview';
export function feel(f: Vfx, p: Vec3, k: number, pl: Palette, big = false) {
  const c = f.ctx, s = c.render?.fx;
  if (inPreview(f)) return;
  const d = c.player ? c.player.position.distanceTo(p) : 0;
  const att = clamp01(1.2 - d / 80) * k;
  if (att > 0.03) c.cam?.shake(Math.min(1, att), 0.2 + k * 0.6);
  if (!s) return;
  if (k > 0.4) s.shockwave(p, Math.min(0.7, k * 0.6), 0.4 + k * 0.3, 6 + k * 20);
  if (k > 0.5) { s.chromatic(k * 0.2, 0.25); s.hitStop(0.03 + k * 0.04); }
  if (big) {
    if (pl.dark) s.desaturate(0.5, 1.4); else s.flash(0xfff4e8, 0.18 * k, 0.3);
    c.cam?.fovKick(4 * k, 0.6);
  }
}
export function light(f: Vfx, p: Vec3, pl: Palette, k = 1, dur = 0.4) {
  const r = f.ctx.render as any;
  if (!r?.light) return undefined;
  // the engine takes artistic units (1-4); plain three.js scenes take candela
  const i = r.uniforms?.skyFill ? Math.min(6, (pl.dark ? 0.8 : 1.8) * Math.sqrt(k)) : (pl.dark ? 15 : 60) * k;
  return f.ctx.render.light(p, pl.hex, i, 10 + 12 * k, dur);
}
export function sfx(f: Vfx, name: string, at: Vec3, volume = 1, pitch = 1) {
  if (inPreview(f)) return null;
  return f.ctx.audio?.play(name, { at, volume, pitch }) ?? null;
}
export const floorAt = (f: Vfx, p: Vec3) => { const y = f.ctx.world?.floorHeight?.(p.x, p.z, p.y + 1) ?? 0; if (Number.isFinite(y)) f.floor = y; return Number.isFinite(y) ? y : p.y; };

// ---------- elements ----------
export function decal(f: Vfx, kind: number, p: Vec3, r: number, pl: Palette, dur = 4, extra = 0) {
  const g = v3(p.x, floorAt(f, p) + 0.04 + Math.random() * 0.03, p.z);
  const c = kind === D.ink ? pl.ink : kind === D.frost ? pl.deep : kind === D.glow ? dim(pl.mid, 0.18) : kind === D.scorch ? dim(pl.mid, 0.8).lerp(SOLAR.mid, 0.5) : pl.mid;
  const c2 = kind === D.ink || kind === D.frost ? pl.mid : kind === D.scorch ? SOLAR.deep : pl.deep;
  const grow = kind === D.ink || kind === D.frost;
  return f.shell('decal', {
    p: g, c, c2, s: r, dur, params: [kind, extra, 0, 0], rotY: rnd(0, 6.28),
    fadeIn: kind === D.ring || kind === D.glow ? 0.02 : 0.06, fadeOut: kind === D.ring ? 0.05 : kind === D.glow ? 0.9 : 0.35,
    update: grow ? (m, _t, _dt, age) => { m.scale.setScalar(r * (0.35 + 0.65 * easeOut(age / 0.6))); m.u.uT.value = 1; }
      : kind === D.charge ? (m, _t, _dt, age) => { m.u.uT.value = 1.3 * clamp01(age / 0.4); } : undefined,
  });
}
export function flare(f: Vfx, p: Vec3, s: number, pl: Palette, dur = 0.3, streak = 1) {
  s = Math.min(s, 14);
  return f.shell('flare', { p, c: pl.mid, c2: pl.deep, s: s * 0.8, s1: s, dur, fadeIn: 0.04, fadeOut: 0.85, params: [0, streak, Math.min(2, s * 0.3), 0] });
}
export function distort(f: Vfx, p: Vec3, s: number, kind = 0, strength = 1, dur = 0.5) {
  if (!f.canDistort) return null;
  return f.shell('distort', { p, c: NONE, s, dur, fadeIn: 0.02, fadeOut: kind ? 0.4 : 0.05, params: [kind, strength * 0.7, 0, 0] });
}
export function smoke(f: Vfx, p: Vec3, n: number, s: number, pl: Palette, speed = 2, life = 1.4, up = 0.8) {
  f.burst({ p, n, kind: P.smoke, c: INKY(pl), c2: dim(pl.deep, 0.5), speed, size: s * 0.9, grow: 2, life: life * 1.2, drag: 2.5, up, spin: 0.25, radius: s * 0.5, a: 0.8 });
}
export function wisps(f: Vfx, p: Vec3, n: number, s: number, pl: Palette, radius = 0.5, up = 2) {
  f.burst({ p, n, kind: P.wisp, c: INKY(pl), c2: dim(pl.deep, 0.6), speed: 0.5, up, size: s, grow: 1.8, life: [0.7, 1.3], radius, drag: 1, a: 0.85, spin: 0.5 });
}
export function sparks(f: Vfx, p: Vec3, n: number, speed: number, pl: Palette, dir?: Vec3, size = 0.025) {
  f.burst({ p, n, kind: P.spark, c: pl.core, c2: Math.random() < 0.5 ? pl.accent : pl.mid, speed: [speed * 0.25, speed], size: [size * 0.6, size * 1.3], grow: 0.5, life: [0.3, 1.1], drag: 1.6, grav: 12, stretch: 1.6, dir, spread: 0.8 });
}
export function embers(f: Vfx, p: Vec3, n: number, speed: number, pl: Palette, radius = 0.3) {
  f.burst({ p, n, kind: P.glow, c: pl.mid, c2: pl.deep, speed: [speed * 0.2, speed], size: [0.03, 0.08], grow: 0.4, life: [0.8, 2], drag: 2, grav: -0.8, radius });
}
export function dust(f: Vfx, p: Vec3, n: number, r: number, c: Col = DUST) {
  f.burst({ p: v3(p.x, p.y + 0.5, p.z), n, kind: P.smoke, c, c2: NONE, speed: [r * 0.8, r * 2.4], flat: true, up: 0.6, size: [r * 0.2 + 0.5, r * 0.35 + 0.8], grow: 2.4, life: [1.6, 3.2], drag: 2.4, a: 0.4, spin: 0.2, radius: r * 0.3 });
}
export function grit(f: Vfx, p: Vec3, n: number, speed: number) {
  f.burst({ p, n, kind: P.grit, c: col(0x3a3632), dir: UP, spread: 1.1, speed: [speed * 0.4, speed], size: [0.04, 0.12], grow: 1, life: [0.8, 1.5], grav: 16, drag: 0.5 });
}
export function soot(f: Vfx, p: Vec3, n: number, r: number, glow: Col = NONE) {
  f.burst({ p, n, kind: P.smoke, c: SOOT, c2: glow, speed: [r * 0.3, r], up: 1.5 + r * 0.2, size: [r * 0.3, r * 0.5], grow: 2.2, life: [2.5, 4.5], drag: 1.5, a: 0.6, spin: 0.15, radius: r * 0.5, delay: 0.5 });
}

export function arcPts(a: Vec3, b: Vec3, jag = 0.12, n = 14) {
  const L = a.distanceTo(b), off = v3();
  return line(a, b, n).map((p, i) => {
    if (!i || i === n) return p;
    off.add(randDir().multiplyScalar(L * jag * 0.35)).multiplyScalar(0.8);
    return p.addScaledVector(off, Math.sin((i / n) * Math.PI));
  });
}
/** Discharge filament (energy) or lashing smoke strand (shadow). */
export function arc(f: Vfx, a: Vec3, b: Vec3, pl: Palette, w = 0.1, dur = 0.25, jag = 0.12) {
  const A = a.clone(), B = b.clone(), seed = rnd(0, 9);
  if (pl.dark) return tether(f, () => A, () => B, pl, Math.max(dur, 0.4), w * 3, 1);
  let pts = arcPts(A, B, jag), k = 0;
  return f.fx(dur, (t, dt) => {
    if ((k -= dt) <= 0) { pts = arcPts(A, B, jag); k = 0.04; }
    f.ribbon(pts, { style: R.arc, c: pl.mid, w, a: (1 - t) * rnd(0.6, 1), seed });
  });
}

/** Looping plasma prominence between two points. */
export function filament(f: Vfx, a: Vec3, b: Vec3, pl: Palette, w: number, dur: number) {
  const A = a.clone(), B = b.clone(), L = A.distanceTo(B), bow = randDir().multiplyScalar(L * 0.25), ph = rnd(0, 6);
  bow.y = Math.abs(bow.y);
  const [x, y] = basis(B.clone().sub(A).normalize());
  return f.fx(dur, (t, _dt, age) => {
    const pts = line(A, B, 28).map((p, i) => { const u = i / 28, e = Math.sin(u * Math.PI); return p.addScaledVector(bow, e * (0.6 + t * 0.6)).addScaledVector(x, (Math.sin(u * 17 + ph + age * 30) + Math.sin(u * 31 + ph * 3)) * L * 0.018 * e).addScaledVector(y, (Math.cos(u * 11 + ph * 2 + age * 24) + Math.sin(u * 27 + ph)) * L * 0.018 * e); });
    const n = Math.max(2, Math.ceil(29 * easeOut(t * 4)));
    f.ribbon(pts.slice(0, n), { style: R.arc, c: pl.mid, w, a: (1 - t) * rnd(0.7, 1), alpha: (u) => 1 - u * 0.6 });
  });
}

/** Flowing stream between two live points (travels from b to a). */
export function tether(f: Vfx, a: () => Vec3, b: () => Vec3, pl: Palette, dur: number, w = 0.3, strands = 2) {
  const seed = rnd(0, 9);
  return f.fx(dur, (t, _dt, age) => {
    const A = a(), B = b(), d = B.clone().sub(A), L = d.length();
    if (L < 0.01) return;
    const [x, y] = basis(d.normalize());
    const al = dur === Infinity ? clamp01(age * 5) : env(t, 0.15, 0.35);
    for (let s = 0; s < strands; s++) {
      const pts = line(A, B, 24).map((p, i) => {
        const u = i / 24, e = Math.sin(u * Math.PI) * Math.min(1, L * 0.07), ph = u * 5 + age * 5 + s * 2.4 + seed;
        return p.addScaledVector(x, Math.sin(ph) * e + Math.sin(ph * 2.3) * e * 0.3).addScaledVector(y, Math.cos(ph * 0.8) * e + e * 0.5);
      });
      const wd = (u: number) => w * (0.4 + 0.8 * Math.sin(u * Math.PI));
      if (pl.dark) f.ribbon(pts, { style: R.smoke, c: pl.ink, c2: pl.mid, w: wd, a: al, seed: seed + s, scroll: -2 });
      else f.ribbon(pts, { style: R.glow, c: pl.mid, c2: pl.deep, w: (u) => wd(u) * 0.5, a: al * 0.8, seed: seed + s, scroll: -2 });
    }
  });
}

/** Immediate-mode beam. m = mastery adds turbulence, discharges and ground wash. */
export function drawBeam(f: Vfx, a: Vec3, b: Vec3, w: number, pl: Palette, m: number, alpha = 1) {
  const L = a.distanceTo(b); if (L < 0.05) return;
  const pts = line(a, b, Math.min(32, Math.ceil(L / 2) + 1));
  const taper = (u: number) => w * (0.5 + 0.5 * easeOut((u * L) / 4)) * (1 + 0.3 * u * m);
  if (pl.dark) {
    f.ribbon(pts, { style: R.smoke, c: pl.ink, c2: pl.mid, w: (u) => taper(u) * 1.8, a: alpha, scroll: 4, scale: 0.6 + w });
    f.ribbon(pts, { style: R.smoke, c: pl.ink, c2: pl.mid, w: (u) => taper(u) * 1.2, a: alpha, scroll: 6, seed: 3.7 });
  } else {
    f.ribbon(pts, { style: R.glow, c: pl.deep, c2: pl.deep, w: (u) => taper(u) * 2.6, a: alpha * 0.3, alpha: (u) => clamp01(u * L / 4), scroll: 3, scale: 1 + w * 2 });
    f.ribbon(pts, { style: R.beam, c: pl.mid, c2: pl.deep, w: (u) => taper(u) * 1.8, a: alpha, scroll: 1.5, scale: 0.6 + w * 1.5 });
  }
  const strands = pl.dark ? Math.round(m * 3) : Math.round(m * 2);
  if (strands) {
    const d = b.clone().sub(a).normalize(), [x, y] = basis(d);
    for (let i = 0; i < strands; i++) {
      const ph = f.time * (pl.dark ? 3 : 9) + i * 1.7;
      const sp = line(a, b, 40).map((p, j) => {
        const u = j / 40, an = u * L * 0.5 - ph + Math.sin(u * 7 + i), rr = w * (pl.dark ? 0.9 : 0.55) * (0.8 + 0.3 * Math.sin(u * 11 + i * 3 + f.time * 4)) * easeOut(u * 6);
        return p.addScaledVector(x, Math.cos(an) * rr).addScaledVector(y, Math.sin(an) * rr);
      });
      f.ribbon(sp, pl.dark ? { style: R.smoke, c: pl.ink, c2: pl.mid, w: w * 0.6, a: alpha * 0.8, seed: i * 2.1, scroll: 5 }
        : { style: R.arc, c: pl.mid, w: w * 0.12, a: alpha * (0.35 + 0.25 * Math.sin(f.time * 20 + i * 5)), alpha: (u) => env(u, 0.15, 0.3) });
    }
  }
}
export function beam(f: Vfx, a: Vec3, b: Vec3, w: number, pl: Palette, m = 0.3, dur = 0.45) {
  const A = a.clone(), B = b.clone();
  if (!pl.dark) { flare(f, A, Math.min(4, w * 3), pl, dur * 0.7, 0.5); flare(f, B, w * 5, pl, dur); light(f, A.clone().lerp(B, 0.5), pl, 1 + w, dur); }
  const n = Math.min(14, Math.ceil(A.distanceTo(B) / 3));
  for (let i = 0; i < n; i++) {
    const p = A.clone().lerp(B, Math.random());
    if (pl.dark) smoke(f, p, 1, w * 1.2, pl, 1, 1);
    else f.emit({ p, v: randDir().multiplyScalar(0.8), kind: P.smoke, c: DUST, c2: dim(pl.mid, 0.5), size: w, size1: w * 3, life: rnd(0.8, 1.5), a: 0.25, delay: dur * 0.4 });
  }
  return f.fx(dur, (t) => drawBeam(f, A, B, w * (t < 0.1 ? 0.6 + t * 6 : 1.2 * Math.pow(1 - (t - 0.1) / 0.9, 1.5) + 0.05), pl, m, 1 - t * t));
}

/** Swept crescent of force or shadow. */
export function slash(f: Vfx, c: Vec3, dir: Vec3, r: number, pl: Palette, o: { arc?: number; tilt?: number; w?: number; dur?: number; flip?: boolean } = {}) {
  const C = c.clone(), fw = dir.clone().normalize();
  const [x] = basis(fw);
  x.applyAxisAngle(fw, o.tilt ?? rnd(-0.5, 0.5));
  if (o.flip) x.negate();
  const span = o.arc ?? 2.4, w = o.w ?? r * 0.35, seed = rnd(0, 9);
  return f.fx(o.dur ?? 0.32, (t) => {
    const head = easeOut(t * 1.8), tail = clamp01(t * 1.4 - 0.4) * 0.98;
    const pts: Vec3[] = [], sides: Vec3[] = [];
    for (let i = 0; i <= 24; i++) {
      const an = (tail + (Math.max(head, tail + 0.02) - tail) * (i / 24) - 0.5) * span;
      const rd = fw.clone().multiplyScalar(Math.cos(an)).addScaledVector(x, Math.sin(an));
      sides.push(rd); pts.push(C.clone().addScaledVector(rd, r * (0.9 + t * 0.2)));
    }
    f.ribbon(pts, { style: pl.dark ? R.darkSlash : R.slash, c: pl.dark ? pl.ink : pl.mid, c2: pl.dark ? pl.mid : pl.deep, w: (u) => w * Math.pow(Math.sin(Math.PI * u), 0.7) + 0.01, a: 1 - t * t, sides, seed });
  });
}

export function tendril(f: Vfx, p: Vec3, len: number, thick: number, pl: Palette, dur = 1.4, o: { toward?: Vec3; delay?: number; curl?: number } = {}): ShellHandle {
  if (thick > 0.25) for (let i = 0; i < 3; i++) f.emit({ p: p.clone().setY(p.y + thick), v: v3(rnd(-1, 1), rnd(1, 2.5), rnd(-1, 1)), kind: P.wisp, c: INKY(pl), c2: pl.deep, size: thick * 2.5, size1: thick * 5, life: rnd(1, 1.8), a: 0.7, delay: (o.delay ?? 0) + i * 0.1 });
  const h = f.shell('tendril', {
    p, c: pl.ink, c2: dim(pl.mid, 1.5), dur, delay: o.delay, params: [len, thick, o.curl ?? rnd(0.4, 1), 1], rotY: rnd(0, 6.28), fadeIn: 0.01, fadeOut: 0.2,
    update: (m, t, _dt, age) => { m.u.uT.value = Math.max(0.02, easeOut(age / 0.4) * (1 - 0.6 * clamp01((t - 0.7) / 0.3))); },
  });
  if (o.toward) {
    const d = o.toward.clone().sub(p);
    h.mesh.rotation.set(0, 0, 0);
    h.mesh.u.uP.value.set(Math.max(0.3, d.y) * 1.05, thick, 0, 0.5);
    h.mesh.u.uBend.value.set(d.x * 1.05, 0, d.z * 1.05);
  }
  return h;
}
/** Ground heaved up into fractured slabs. */
export function spikes(f: Vfx, p: Vec3, s: number, pl: Palette, dur = 2.5, delay = 0) {
  return f.shell('spikes', {
    p, c: pl.dark ? pl.ink : pl.deep, c2: pl.mid, s, dur, delay, params: [pl.dark && pl !== FROST ? 1 : 0.2, 0, 0, 0], rotY: rnd(0, 6.28), fadeIn: 0.01, fadeOut: 0.1,
    update: (m, t, _dt, age) => { const k = easeOut(age / 0.18) * (1 - clamp01((t - 0.8) / 0.2)); m.scale.set(s, s * Math.max(0.01, k), s); },
  });
}
export function pillar(f: Vfx, p: Vec3, r: number, h: number, pl: Palette, dur = 0.9) {
  const mk = (k: number, sp: number) => f.shell('pillar', {
    p, c: pl.dark ? pl.ink : pl.mid, c2: pl.dark ? pl.mid : pl.deep, s: v3(r * k, h, r * k), dur, params: [sp, pl.dark ? 1 : 0, 0, 0], fadeIn: 0.05, fadeOut: 0.5, spin: sp,
    update: (m, t) => { const s = r * k * (0.5 + easeOut(t * 4) * 0.6 + t * 0.4); m.scale.set(s, h * (0.3 + 0.7 * easeOut(t * 5)), s); },
  });
  mk(1.6, 0.8); return mk(0.8, 1.8);
}
/** Lingering bank of smoke filling an ellipsoid. Move `.mesh.position` to drag it. */
export function cloud(f: Vfx, p: Vec3, s: Vec3 | number, pl: Palette, dur: number, o: { density?: number; swirl?: number; albedo?: Col; glow?: number } = {}) {
  const S = typeof s === 'number' ? v3(s, s, s) : s.clone();
  const mesh = { position: p.clone() };
  const c = o.albedo ?? INKY(pl), c2 = dim(pl.deep, (o.glow ?? 0.6) * 0.6), dens = o.density ?? 1;
  const size = Math.max(0.8, Math.min(S.x * 0.45, S.y * 0.9 + S.x * 0.1));
  const count = Math.min(26, 8 + (S.x * S.z) / (size * size) * 2.2) * Math.min(1.3, 0.5 + dens * 0.6);
  const life = Math.min(2.6, Math.max(1, dur));
  const puff = (l: number) => {
    const d = randDir().multiplyScalar(Math.cbrt(Math.random()) * 0.8), q = mesh.position.clone().add(v3(d.x * S.x, d.y * S.y * 0.7, d.z * S.z));
    const sw = (o.swirl ?? 0.3) * size * 0.5;
    f.emit({ p: q, v: v3(-d.z * sw, size * 0.08, d.x * sw), kind: Math.random() < 0.35 ? P.wisp : P.smoke, c, c2, size: size * rnd(0.7, 1.1), size1: size * rnd(1.2, 1.6), life: l, a: Math.min(0.85, 0.4 + dens * 0.35), spin: rnd(-0.15, 0.15) });
  };
  for (let i = f.n(count); i > 0; i--) puff(life * rnd(0.6, 1.1));
  let acc = 0;
  const h = f.fx(dur, (_t, dt, age) => {
    if (age > dur - life * 0.6) return;
    acc += (dt * count) / (life * 0.8) * f.q;
    while (acc >= 1) { acc--; puff(life * rnd(0.8, 1.2)); }
  }) as Fx & { mesh: { position: Vec3 } };
  h.mesh = mesh;
  return h;
}

// ---------- composites ----------
export function impact(f: Vfx, p: Vec3, pl: Palette, k = 0.5, dir?: Vec3) {
  if (pl.dark) {
    smoke(f, p, 3 + k * 6, 0.5 + k * 0.7, pl, 2 + k * 4, 1);
    f.burst({ p, n: 4 + k * 8, kind: P.wisp, c: INKY(pl), c2: pl.deep, speed: [5, 10 + k * 8], size: 0.4 + k * 0.5, grow: 1.8, life: [0.4, 0.8], drag: 5, stretch: 0.5, a: 0.9 });
    embers(f, p, 4 + k * 8, 4, pl);
  } else {
    sparks(f, p, 20 + k * 50, 10 + k * 16, pl, dir, 0.018);
    f.emit({ p, kind: P.star, c: pl.mid, size: 1.5 + k * 3, size1: 1 + k * 2, life: 0.18 });
    f.burst({ p, n: 2 + k * 3, kind: P.plasma, c: pl.mid, c2: pl.deep, speed: 1.5 + k * 4, size: 0.6 + k * 1.1, grow: 1.7, life: [0.3, 0.6], drag: 3 });
    f.emit({ p, v: v3(0, 0.8, 0), kind: P.smoke, c: DUST, c2: NONE, size: 0.5 + k, size1: 1.4 + k * 2, life: 1.2, a: 0.2, delay: 0.1 });
    if (k > 0.6) distort(f, p, 2 + k * 3, 0, 0.6, 0.35);
  }
  light(f, p, pl, 0.5 + k, 0.2);
}

/** Explosion of radius r; m (mastery) layers on secondary bursts, ejecta and lingering smoke. */
export function explosion(f: Vfx, p: Vec3, r: number, pl: Palette, m = 0.3, o: { ground?: boolean; quiet?: boolean; minor?: boolean } = {}) {
  const gy = floorAt(f, p), g = v3(p.x, gy, p.z);
  const grounded = o.ground ?? p.y - gy < Math.max(1.5, r * 0.7);
  const c = grounded ? v3(p.x, Math.max(p.y, gy + r * 0.25), p.z) : p.clone();
  const k = clamp01(r / 14);
  if (pl.dark) {
    f.emit({ p: c, kind: P.smoke, c: INKY(pl), c2: pl.mid, size: r * 0.5, size1: r * 1.2, life: 1.4 + k, a: 0.9 });
    smoke(f, c, 6 + Math.min(r, 14) * 1.5, r * 0.4, pl, r * 2.6, 1.6, 1.2);
    f.burst({ p: c, n: 10 + r * 3, kind: P.wisp, c: INKY(pl), c2: pl.mid, speed: [r * 3, r * 6], size: 0.4 + r * 0.12, grow: 1.8, life: [0.5, 1], drag: 4.5, stretch: 0.6, a: 0.9 });
    embers(f, c, 10 + r * 3, r * 1.5, pl, r * 0.4);
    distort(f, c, r * 1.8, 0, 0.8, 0.6);
    if (grounded) {
      decal(f, D.ink, g, r * 1.25, pl, 3.5 + m * 3);
      if (m > 0.3 || r > 5) for (let i = 0; i < 2 + m * 6; i++) { const a = rnd(0, 6.28), d = r * rnd(0.25, 0.75); tendril(f, v3(g.x + Math.cos(a) * d, gy - 0.1, g.z + Math.sin(a) * d), r * rnd(0.5, 1), r * 0.06 + 0.12, pl, rnd(1, 1.6), { delay: i * 0.04 }); }
    }
  } else {
    const R0 = Math.min(r, 16), big = r > 2.5 && !o.minor;
    // 1. blinding core, gone in a few frames
    if (!o.minor) f.shell('flare', { p: c, c: dim(pl.core, 0.7), c2: pl.mid, s: Math.min(10, r * 0.9), s1: Math.min(13, r * 1.3), dur: 0.14 + k * 0.15, fadeIn: 0.02, fadeOut: 0.9, params: [0, 1.2, Math.min(4, r * 0.5), 0] });
    f.emit({ p: c, kind: P.glow, c: dim(pl.core, 1.5), c2: pl.mid, size: r * 0.8, size1: r * 0.3, life: 0.2 + k * 0.25 });
    // 2. structured fireball: one hero body plus a few lobes, cooling to smoke
    const life = 1.8 + k * 2;
    f.emit({ p: c.clone().setY(c.y + (grounded ? r * 0.15 : 0)), v: v3(0, r * 0.25, 0), kind: P.blast, c: pl.mid, c2: pl.deep, size: r * 0.8, size1: r * 1.2, life, drag: 1 });
    const lobes = big ? Math.round(2 + Math.min(4, r * 0.3) + m * 2) : o.minor ? 0 : 1;
    for (let i = 0; i < lobes; i++) {
      const d = randDir(); if (grounded) d.y = Math.abs(d.y) * 0.8; d.normalize();
      const sz = r * rnd(0.4, 0.65);
      f.emit({ p: c.clone().addScaledVector(d, r * 0.3), v: d.multiplyScalar(r * rnd(0.8, 1.5)), kind: P.blast, c: pl.mid, c2: pl.deep, size: sz * 0.8, size1: sz * 1.4, life: life * rnd(0.7, 1.1), drag: 2.5, delay: rnd(0.02, 0.18), a: 0.95 });
    }
    // 3. fast shock front
    if (big) {
      distort(f, c, r * 2.8, 0, 1.3 + k, 0.4 + k * 0.3);
      if (grounded) for (let i = 0, n = f.n(22); i < n; i++) {
        const an = (i / n) * 6.283 + rnd(-0.1, 0.1), d = v3(Math.cos(an), 0, Math.sin(an));
        f.emit({ p: g.clone().addScaledVector(d, r * 0.4).setY(gy + R0 * 0.08 + 0.3), v: d.multiplyScalar(R0 * rnd(3, 4.2)).setY(0.5), kind: P.smoke, c: DUST, c2: dim(pl.mid, 0.12), size: R0 * 0.15 + 0.4, size1: R0 * 0.4 + 1, life: rnd(1.2, 2.2), drag: 3.2, a: 0.32 });
      }
    }
    // 4. streaking sparks and burning ejecta
    sparks(f, c, (o.minor ? 0.3 : 1) * (30 + R0 * 8), 12 + R0 * 1.8, pl, grounded ? UP : undefined, 0.02 + R0 * 0.003);
    f.burst({ p: c, n: 12 + R0 * 3, kind: P.spark, c: dim(pl.core, 1.5), c2: pl.mid, speed: [R0 * 5, R0 * 9], size: [0.02 + R0 * 0.003, 0.03 + R0 * 0.004], grow: 0.4, life: [0.15, 0.3], drag: 4, stretch: 1.5 });
    embers(f, c, 10 + R0 * 3, r * 1.6, pl, r * 0.3);
    const trails = o.minor ? 1 : Math.min(9, Math.floor(2 + r * 0.5 + m * 3));
    for (let i = 0; i < trails; i++) {
      const v = randDir(); v.y = Math.abs(v.y) * 0.9 + 0.25; v.normalize().multiplyScalar(rnd(7, 13) + R0 * 0.9);
      const q = c.clone(), tr = f.trail({ style: R.arc, c: i % 3 ? pl.accent : pl.mid, w: 0.04 + R0 * 0.008 }, rnd(0.2, 0.35));
      let acc = 0;
      f.fx(rnd(0.6, 1.2), (_t, dt) => {
        v.y -= 14 * dt; v.multiplyScalar(1 - dt * 0.8); q.addScaledVector(v, dt); tr.push(q, f.time);
        if (big && (acc += dt) > 0.05) { acc = 0; f.emit({ p: q, kind: P.smoke, c: SOOT, c2: NONE, size: 0.15 + R0 * 0.03, size1: 0.5 + R0 * 0.08, life: rnd(0.8, 1.4), a: 0.35 }); }
        if (q.y < gy) return false;
      }, () => { tr.alive = false; });
    }
    // 5. plasma filaments crawling out of the core
    if (big) for (let i = 0; i < 3 + Math.round(m * 4 + R0 * 0.2); i++) {
      const d = randDir(); if (grounded) d.y = Math.abs(d.y) * 0.9 + 0.05;
      const end = c.clone().addScaledVector(d.normalize(), r * rnd(0.8, 1.25)); if (grounded && i % 2) end.y = gy;
      f.after(rnd(0.03, 0.4), () => filament(f, c, end, pl, 0.04 + R0 * 0.008, rnd(0.2, 0.4)));
    }
    // 6. lingering smoke column
    if (r > 3 && !o.minor) {
      soot(f, c, 4 + R0 * 0.8, R0, dim(pl.deep, 0.25));
      if (r > 6) f.fx(2.5, (t) => { if (Math.random() < 0.25 * (1 - t)) f.emit({ p: c.clone().add(v3(rnd(-1, 1) * r * 0.3, 0, rnd(-1, 1) * r * 0.3)), v: v3(rnd(0.5, 1.5), rnd(2, 4), 0), kind: P.smoke, c: SOOT, c2: NONE, size: R0 * 0.25, size1: R0 * 0.7, life: rnd(3, 4.5), drag: 0.4, a: 0.5 }); });
    }
    if (grounded) {
      decal(f, D.scorch, g, r * 1.3, pl, 6 + m * 6);
      if (!o.minor) decal(f, D.glow, g, r * 2.5, pl, 0.6 + k * 0.5);
      if (big) decal(f, D.ring, g, r * 2.4, pl, 0.45 + k * 0.3);
    }
  }
  if (grounded && r > 2.2 && !o.minor) {
    if (pl.dark) dust(f, g, 6 + r, r, dim(pl.ink, 2)); else dust(f, g, 6 + r * 1.5, r);
    grit(f, g, 10 + r * 4, 8 + r);
    f.debris(g, 4 + Math.min(r, 12) * 2.5, 5 + Math.min(r, 12), 0.07 + Math.min(r, 12) * 0.015);
  }
  if (!o.minor) light(f, v3(c.x, c.y + 1.5, c.z), pl, 1 + R1(r) * 0.25, 0.5 + k * 0.8);
  if (!o.quiet) {
    feel(f, c, 0.15 + k * 0.85, pl, r > 9);
    sfx(f, pl.dark ? 'shadow.blast' : r > 8 ? 'explosion.large' : 'explosion.small', c, 0.6 + k * 0.4, 1.15 - k * 0.35);
  }
}

export function implode(f: Vfx, p: Vec3, r: number, pl: Palette, dur = 0.5) {
  const c = p.clone();
  distort(f, c, r * 1.5, 1, 1.2, dur);
  let acc = 0;
  return f.fx(dur, (_t, dt) => { acc += dt; while (acc > 0.03) { acc -= 0.03; chargeTick(f, c, pl, 1, r); } });
}
export function chargeTick(f: Vfx, p: Vec3, pl: Palette, k: number, r = 0.8 + k * 2.2) {
  if (pl.dark) f.burst({ p, n: 1 + k * 2, kind: P.wisp, c: INKY(pl), c2: pl.deep, inward: true, radius: r, speed: r / 0.4, life: [0.38, 0.4], size: 0.3 + r * 0.15, grow: 0.3, stretch: 0.8, a: 0.7 });
  else f.burst({ p, n: 2 + k * 5, kind: P.spark, c: pl.deep, c2: pl.core, inward: true, radius: r, speed: r / 0.3, life: [0.28, 0.3], size: 0.02 + k * 0.015, grow: 0.6, stretch: 1.5 });
}

export interface OrbHandle { pos: Vec3; kill(): void; setScale(s: number): void }
/** Persistent moving mass of plasma or shadow. Move `.pos` each frame. */
export function orb(f: Vfx, p: Vec3, s: number, pl: Palette, m = 0.3, o: { trail?: boolean; light?: boolean; disc?: boolean } = {}): OrbHandle {
  const pos = p.clone();
  let sc = s;
  const parts: (Fx | null)[] = [];
  const upd = (k: number) => (me: THREE.Mesh, _t: number, _d: number, age: number) => me.scale.setScalar(sc * k * (1 + 0.04 * Math.sin(age * 23)));
  const inf = { p: pos, dur: Infinity, follow: () => pos, fadeIn: 0.06 };
  const vol = s > 0.4;
  if (pl.dark) {
    if (vol) parts.push(f.shell('void', { ...inf, c: pl.ink, c2: dim(pl.mid, 1.6), update: upd(2.4) }));
    else parts.push(f.shell('flare', { ...inf, c: pl.ink, c2: pl.mid, params: [1, 0, 0, 0], update: upd(2.6) }));
    if (o.disc && f.canDistort) parts.push(f.shell('distort', { ...inf, c: NONE, params: [1, 1, 0, 0], update: upd(3.5) }));
  } else {
    if (vol) parts.push(f.shell('orb', { ...inf, c: pl.mid, c2: pl.deep, update: upd(2.2) }));
    parts.push(f.shell('flare', { ...inf, c: pl.mid, c2: pl.deep, params: [0, 0.7, 0.2, 0], a: vol ? 0.6 : 1, update: upd(vol ? 4 : 5) }));
  }
  if (o.disc) parts.push(f.shell('disc', { ...inf, c: pl.dark ? pl.ink : pl.mid, c2: pl.dark ? pl.mid : pl.deep, params: [pl.dark ? 1 : 0, 0, 0, 0], update: (me) => { me.scale.setScalar(sc * 3.2); me.rotation.set(0.25, 0, 0.15); } }));
  const trails = o.trail === false ? [] : [f.trail(pl.dark ? { style: R.smoke, c: pl.ink, c2: pl.mid, w: s * 1.5 } : { style: R.beam, c: pl.mid, c2: pl.deep, w: s * 2, scale: 0.5 + s }, 0.12 + m * 0.15)];
  const L = o.light ? light(f, pos, pl, 0.6 + s * 0.6, Infinity) : undefined;
  let acc = 0; const prev = pos.clone();
  parts.push(f.fx(Infinity, (_t, dt) => {
    for (const tr of trails) tr.push(pos, f.time);
    if (L) L.position.copy(pos);
    acc += dt * (30 + m * 30);
    while (acc >= 1) {
      acc--;
      const q = prev.clone().lerp(pos, Math.random());
      if (pl.dark) f.emit({ p: q, v: randDir().multiplyScalar(0.6), kind: P.smoke, c: INKY(pl), c2: dim(pl.deep, 0.5), size: sc * 1.1, size1: sc * 2.2, life: rnd(0.4, 0.8), a: 0.6 });
      else if (Math.random() < 0.5) f.emit({ p: q, v: randDir().multiplyScalar(sc), kind: P.plasma, c: pl.mid, c2: pl.deep, size: sc * 1.6, size1: sc * 0.8, life: rnd(0.15, 0.3), a: 0.8 });
      else f.emit({ p: q, v: randDir().multiplyScalar(4), kind: P.spark, c: pl.core, c2: pl.mid, size: 0.02, life: rnd(0.2, 0.5), grav: 6, stretch: 1.5 });
    }
    prev.copy(pos);
  }));
  let dead = false;
  return { pos, setScale: (x) => (sc = x), kill: () => { if (dead) return; dead = true; parts.forEach((x) => x?.kill()); trails.forEach((t) => (t.alive = false)); L?.release(); } };
}

export function auraTick(f: Vfx, feet: Vec3, pl: Palette, m: number, h = 1.8) {
  const p = v3(feet.x + rnd(-0.35, 0.35), feet.y + rnd(0.1, h), feet.z + rnd(-0.35, 0.35));
  if (pl.dark) f.emit({ p, v: v3(rnd(-0.2, 0.2), rnd(0.5, 1.2), rnd(-0.2, 0.2)), kind: P.wisp, c: INKY(pl), c2: dim(pl.deep, 0.4), size: 0.3 + m * 0.25, size1: 0.7 + m * 0.5, life: rnd(0.8, 1.4), a: 0.55 });
  else f.emit({ p, v: v3(rnd(-0.3, 0.3), rnd(0.8, 2), rnd(-0.3, 0.3)), kind: P.spark, c: pl.core, c2: pl.mid, size: 0.015 + m * 0.01, life: rnd(0.5, 1.1), stretch: 2 });
}
