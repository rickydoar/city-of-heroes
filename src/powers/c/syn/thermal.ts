import * as THREE from 'three';
import type { Vec3 } from '@/contracts';
import type { K } from '../core/kit';
import { D, P, V, easeOut, randDir, rnd } from '../fx/fx';
import { haze, lens } from '../fx/recipes';
import { EMBER, S, Strips, TAU, Wake, lin, live, smooth, up } from './common';
import { Ice, type Blade } from './ice';
import { FROST, HOT, RIME, VAPOUR, comets, emberBurst, ground, polar, sparkBurst, surge, calm, wall } from './pieces';
import { SP, sprites } from './sprites';

const WHITE = lin(1, 1, 1), COLD = lin(0.5, 0.9, 1.8);

function glints(k: K, p: Vec3, n: number, speed: number, size = 1) {
  k.fx.burst(P.shard, p, n, speed, { s0: 0.05 * size, s1: 0.02, life: 1, col: COLD, a: 2.5, g: 12, drag: 0.8, up: 0.3 });
  k.fx.burst(P.ember, p, n * 0.6, speed * 0.6, { s0: 0.05 * size, s1: 0.02, life: 1.8, col: COLD, a: 3, drag: 2, g: 1, turb: 0.8 });
}

/** Jets of pressurised steam venting from the cracked ground. */
function vent(k: K, g: Vec3, s: number, delay = 0, heat = 0.5) {
  const sp = sprites(k.fx), lean = V(rnd(-0.25, 0.25), 1, rnd(-0.25, 0.25)).normalize();
  for (let i = 0; i < 4; i++) sp.add(SP.puff, { p: up(g, 0.3), v: lean.clone().multiplyScalar(rnd(9, 15) * s), drag: 2.2, g: -1.5, s0: 0.6 * s, s1: rnd(2.2, 3.2) * s, life: rnd(1.6, 2.4), col: VAPOUR, a: 0.55, delay: delay + i * 0.09, f0: 0.15, heat, spin: rnd(-0.6, 0.6) });
}

/** The shared detonation: fire punches through the ice and flashes it to steam. */
function detonate(k: K, g: Vec3, r: number, ice: Ice) {
  const fx = k.fx, sp = sprites(fx), c = up(g, 1.5), big = r > 6, q = big ? 1 : 0.5;
  calm(k, g, r * 2, big ? 10 : 4, { dust: 0.15, fire: 0.05, debris: 0.3 });
  ice.shatter(up(g, -1), 10 + r * 1.3, big ? 2.5 : 3, g.y, big ? 220 : 40);
  sp.add(SP.flare, { p: c, s0: r * 0.8, s1: r * 1.1, life: 0.25, col: lin(1.8, 1.1, 0.7), a: 1.2, rot: 0, fin: 0, fout: 1 });
  sp.add(SP.glow, { p: c, s0: r * 1.6, s1: r * 2, life: 0.6, col: FROST, a: 0.5, fin: 0, fout: 1, delay: 0.05 });
  // A short, hot core of fire that the steam quickly swallows.
  sp.add(SP.blast, { p: up(g, -r * 0.05), s0: r * 0.7, s1: r * 1.0, life: big ? 1.6 : 1, col: VAPOUR, a: 0.7, heat: 0.95, f0: 0.1, f1: 0.8 });
  for (let i = 0, n = big ? 7 : 3; i < n; i++) {
    const a = (i / n) * TAU + rnd(0.5), d = V(Math.cos(a), rnd(0.2, 0.7), Math.sin(a));
    sp.add(SP.air, { p: c.clone().addScaledVector(d, r * 0.15), v: d.multiplyScalar(r * 1.8), drag: 3.5, s0: r * 0.35, s1: r * 0.6, life: rnd(0.9, 1.3), col: VAPOUR, a: 0.6, heat: 0.9, f0: 0.12, f1: 0.7, delay: rnd(0.02, 0.12) });
  }
  // Column of flame driven up through the middle.
  sp.add(SP.plume, { p: g, s0: r * 0.4, s1: r * 0.5, stretch: 1.7, life: big ? 1.1 : 0.7, a: 1.0, cool: 0.4, fin: 0.08, fout: 0.6 });
  wall(fx, g, { r: r * 1.05, h: r * 0.35, life: 0.8, a: 0.95 });
  comets(fx, c, 10 * q, 14 + r * 1.6, 0.5 + r * 0.07, g.y, { lift: 0.8, drag: 2.2 });
  comets(fx, c, 8 * q, 14 + r * 1.5, 0.5 + r * 0.06, g.y, { mode: S.kinetic, col: FROST, grav: 14, drag: 1.6 });
  sparkBurst(fx, c, 70 * q, 12 + r * 2, undefined, big ? 1.6 : 1);
  emberBurst(fx, c, 60 * q, 6 + r, r * 0.4, big ? 1.5 : 1);
  glints(k, c, 120 * q, 12 + r * 1.6, big ? 1.8 : 1);

  // Steam: a geyser up the middle and a rolling skirt.
  for (let i = fx.n(big ? 16 : 5); i > 0; i--) {
    const a = rnd(0, TAU), d = rnd(0, r * 0.3);
    sp.add(SP.puff, { p: polar(g, a, d, 1), v: V(Math.cos(a) * r * 0.5, rnd(8, 20) * (0.5 + r * 0.06), Math.sin(a) * r * 0.5), drag: 1.8, g: -2, s0: r * 0.2, s1: r * rnd(0.4, 0.6), life: rnd(2.2, 3.2), col: VAPOUR, a: 0.75, delay: rnd(0.1, 0.7), f0: 0.1, heat: 0.6, spin: rnd(-0.5, 0.5) });
  }
  surge(fx, g, r * 1.1, big ? 22 : 7, VAPOUR, 0.6, big ? 2.2 : 1.4, 0.1, 0.5);
  if (big) for (let i = 0; i < 6; i++) vent(k, polar(g, rnd(0, TAU), rnd(0.3, 0.8) * r), 1.3, rnd(0.3, 1.5));

  fx.light(up(g, 4), 0xff8a40, 4, r * 3 + 8, 1);
  fx.light(up(g, 3), 0x70b0ff, 3, r * 3, 0.5);
  fx.decal(D.light, g, r * 1.8, 0.8, HOT, 0.8);
  lens(fx, c, r * 2, 0.6, 1.3);
  haze(fx, up(g, r * 0.5), r, 2);
}

/** Passive proc: a small crust of ice that bursts at once. */
export function thermalPop(k: K, g: Vec3, r: number) {
  const ice = new Ice(k.fx, 12, 50);
  for (let i = 0; i < 8; i++) { const a = rnd(0, TAU); const b = ice.blade(polar(g, a, rnd(0.3, 1.5)), V(Math.cos(a), 1.5, Math.sin(a)), rnd(1, 2.2), 0.4); b.t = 1; b.heat = 0.8; }
  detonate(k, g, r, ice);
  live(k.fx, ice.obj, (dt) => ice.update(dt) > 0, { done: () => ice.dispose() });
}

/** Visuals for one cast of Thermal Shock. */
export class Thermal {
  private ice: Ice; private gr: ReturnType<typeof ground>; private strips: Strips;
  private tFreeze = -1; private tBurst = -1; private t = 0;
  private dir: Vec3; private side: Vec3; private path: Vec3[] = [];
  private blades: { b: Blade; d: number }[] = [];
  private shot: { p: Vec3; v: Vec3; dead: boolean } | null = null;
  private wakes = [new Wake(0.35, 30), new Wake(0.3, 30), new Wake(0.3, 30)];
  private off: () => void; private charge = 0; private light: ReturnType<K['fx']['light']> = null;

  constructor(private k: K, src: Vec3, private g: Vec3, private r: number, private t0: number) {
    const fx = k.fx;
    this.ice = new Ice(fx, 200, 260); this.gr = ground(k, g, r * 1.35); this.strips = new Strips(fx, 1200);
    this.dir = g.clone().sub(src).setY(0); const dist = this.dir.length(); this.dir.normalize();
    this.side = V(-this.dir.z, 0, this.dir.x);
    for (let i = 0; i <= 30; i++) { const p = src.clone().addScaledVector(this.dir, (i / 30) * dist); p.y = k.hub.floor(p.x, p.z, src.y + 4) + 0.5; this.path.push(p); }
    const grp = new THREE.Group(); grp.add(this.ice.obj, this.gr.obj, this.strips.mesh);
    const hand = k.muzzle();
    sprites(fx).add(SP.flare, { p: hand, s0: 2, s1: 3, life: 0.35, col: COLD, a: 1.5, rot: 0, fin: 0, fout: 1 });
    glints(k, hand, 30, 6);
    this.off = sprites(fx).drawer((s) => this.draw(s));
    live(fx, grp, (dt, t) => this.tick(dt, t), { k, done: () => { this.off(); this.ice.dispose(); this.gr.dispose(); this.strips.dispose(); this.light?.release(); } });
  }

  /** One step of the frost racing to the target. */
  step(p: Vec3, i: number) {
    const fx = this.k.fx;
    if (i % 2 === 1 && i > 2) fx.decal(D.frost, p, 2.4, 3.5);
    for (const sd of i < 2 ? [] : [-1, 1]) {
      const q = p.clone().addScaledVector(this.side, sd * rnd(0.5, 1.3)), h = (rnd(0.6, 1.3) + i * 0.12) * (i < 2 ? 0.5 : 1);
      this.ice.blade(q, this.dir.clone().multiplyScalar(0.8).addScaledVector(this.side, sd * 0.6).setY(1), h, h * 0.25, { grow: 0.15, life: this.t0 + 1.1, glow: 0.8 });
    }
    if (i % 3 === 0) sprites(fx).add(SP.puff, { p: up(p, 0.5), v: V(rnd(-1, 1), 0.5, rnd(-1, 1)), s0: 1, s1: 2.4, life: 1.4, col: RIME, a: 0.35, f0: 0.2 });
    glints(this.k, up(p, 0.5), 6, 5);
  }

  freeze() {
    const k = this.k, fx = k.fx, g = this.g, r = this.r, sp = sprites(fx);
    this.tFreeze = this.t;
    const add = (bs: Blade[], d: number) => bs.forEach((b) => this.blades.push({ b, d }));
    const toCam = k.pos.clone().sub(g).setY(0).normalize();
    // Crown of tall blades behind and beside the target; the near side stays low so the core reads.
    const n = 11;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rnd(-0.15, 0.15), c = Math.cos(a), s = Math.sin(a), near = Math.max(0, c * toCam.x + s * toCam.z);
      const d = r * rnd(0.5, 0.72), h = rnd(7, 11) * (1 - near * 0.6), p = this.seat(polar(g, a, d));
      add(this.ice.cluster(p, V(c * 0.55, 1, s * 0.55), h, 4, { delay: (d / r) * 0.3, grow: 0.3, glow: 0.9, w: 0.24 }), d / r);
    }
    for (let i = 0; i < 16; i++) {
      const a = rnd(0, TAU), d = r * rnd(0.15, 0.95), c = Math.cos(a), s = Math.sin(a), h = rnd(1.2, 3);
      add(this.ice.cluster(this.seat(polar(g, a, d)), V(c * 0.9, 1, s * 0.9), h, 2, { delay: (d / r) * 0.35, grow: 0.2, glow: 0.7 }), d / r);
    }
    add(this.ice.cluster(up(g, -0.3), V(0.1, 1, 0), 4.5, 6, { grow: 0.25, glow: 1.2, w: 0.25 }), 0);
    sp.add(SP.flare, { p: up(g, 2), s0: r * 0.8, s1: r, life: 0.4, col: COLD, a: 1.4, rot: 0, fin: 0, fout: 1 });
      surge(fx, g, r, 18, RIME, 0.45, 1.8);
    glints(k, up(g, 1.5), 80, 16, 1.5);
    this.light = fx.light(up(g, 4), 0x60a8ff, 3, r * 2.5, 1.1);
    lens(fx, up(g, 2), r, 0.5, 0.8);
  }
  private seat(p: Vec3) { const y = this.k.hub.floor(p.x, p.z, this.g.y + 3); p.y = (Math.abs(y - this.g.y) > 2.5 ? this.g.y : y) - 0.3; return p; }

  launch(pr: { p: Vec3; v: Vec3; dead: boolean }) {
    this.shot = pr;
    const fx = this.k.fx;
    sprites(fx).add(SP.flare, { p: pr.p, s0: 2.5, s1: 3.5, life: 0.3, col: HOT, a: 1.5, rot: 0, fin: 0, fout: 1 });
    sparkBurst(fx, pr.p, 30, 10);
  }

  burst(r: number) {
    this.tBurst = this.t; this.shot = null;
    for (const { b } of this.blades) b.heat = Math.max(b.heat, 0.8);
    detonate(this.k, this.g, r, this.ice);
    this.blades = [];
  }

  private draw(s: ReturnType<typeof sprites>) {
    const now = this.k.fx.time;
    if (this.charge > 0) {
      const h = this.k.muzzle();
      s.draw(SP.ball, h, 0.2 + this.charge * 0.4, now * 30, WHITE, 1.2, { rot: now * 3 });
      s.draw(SP.glow, h, 1.5 + this.charge * 2, 0, HOT, 0.5 * this.charge);
    }
    if (this.shot && !this.shot.dead) {
      const p = this.shot.p;
      s.draw(SP.ball, p, 2.2, now * 40, WHITE, 1.5, { rot: now * 5 });
      s.draw(SP.ball, p, 1.3, now * 40 + 30, WHITE, 1.9, { rot: -now * 7, seed: 0.8 });
      s.draw(SP.glow, p, 7, 0, HOT, 0.6);
    }
  }

  private tick(dt: number, t: number) {
    const k = this.k, fx = k.fx, g = this.g, r = this.r, u = this.gr.u, s = this.strips;
    this.t = t;
    s.begin();
    // Frost current running ahead to the target.
    if (t < this.t0 + 0.4 && this.t0 > 0.05) {
      const head = Math.min(1, t / this.t0), fade = 1 - smooth(this.t0, this.t0 + 0.4, t);
      for (let j = 0; j < 3; j++) {
        const pts: Vec3[] = [];
        for (let i = 0; i <= 24; i++) {
          const q = Math.max(0, head - (i / 24) * 0.6), f = q * 30, i0 = Math.min(29, Math.floor(f));
          const p = this.path[i0].clone().lerp(this.path[i0 + 1], f - i0), ph = q * 14 + j * 2.1 - t * 10;
          p.addScaledVector(this.side, Math.cos(ph) * 0.9); p.y += 0.4 + Math.sin(ph) * 0.5; pts.push(p);
        }
        s.add(pts, (x) => 0.7 * (1 - x * 0.7), FROST, (x) => 1.6 * fade * (1 - x), S.kinetic, j * 1.7, -t * 20);
      }
    }
    if (this.tFreeze >= 0 && this.tBurst < 0) {
      const f = t - this.tFreeze;
      u.uIce.value = easeOut(f / 0.5) * 1.25; u.uGlow.value = 1.6 * (1 - smooth(0, 0.8, f)) + 0.35;
      this.charge = f > 0.2 && f < 0.62 && !this.shot ? smooth(0.2, 0.6, f) : 0;
      // Heat gathers in the hero's hands.
      if (this.charge > 0) { const h = k.muzzle(); for (let i = fx.n(80 * dt); i > 0; i--) { const d = randDir().multiplyScalar(2); fx.emit(P.spark, h.x + d.x, h.y + d.y, h.z + d.z, { vx: -d.x * 5, vy: -d.y * 5, vz: -d.z * 5, s0: 0.03, life: 0.2, col: EMBER, a: 10 }); } }
      // The ice starts to split with heat as the fire closes in.
      const pre = smooth(0.6, 1.0, f);
      for (const { b, d } of this.blades) { b.glow = 0.25 + 0.7 * (1 - smooth(0, 0.6, b.t)); b.heat = pre * (1.1 - d * 0.9) * 0.9; b.shake = pre * 0.05 * (1 - d); }
      if (pre > 0) { u.uBurn.value = pre * 0.3; u.uHeat.value = 1.2; }
      for (let i = fx.n(40 * dt); i > 0; i--) { const p = polar(g, rnd(0, TAU), rnd(0, r), rnd(0.2, 4)); fx.at(P.glint, p, { s0: 0.25, s1: 0.1, life: 0.4, col: COLD, a: 3 }); }
    } else this.charge = 0;

    if (this.shot && !this.shot.dead && dt > 0) {
      const p = this.shot.p, d = this.shot.v.clone().normalize(), a = V().crossVectors(d, V(0, 1, 0)).normalize(), b = V().crossVectors(a, d);
      this.wakes[0].push(p.clone().addScaledVector(d, 1.5), dt);
      for (let j = 1; j < 3; j++) { const ph = t * 28 + j * 3.14; this.wakes[j].push(p.clone().addScaledVector(a, Math.cos(ph) * 1.3).addScaledVector(b, Math.sin(ph) * 1.3), dt); }
      for (let i = fx.n(200 * dt); i > 0; i--) fx.emit(P.ember, p.x + rnd(-1, 1), p.y + rnd(-1, 1), p.z + rnd(-1, 1), { vx: rnd(-3, 3), vy: rnd(-2, 4), vz: rnd(-3, 3), s0: 0.08, s1: 0.02, life: 0.8, col: EMBER, a: 10, drag: 2 });
    } else if (!this.shot || this.shot.dead) for (const w of this.wakes) w.fade(dt);
    this.wakes[0].draw(s, 1.5, WHITE, this.shot ? 1.4 : 0.8, S.fire);
    for (let j = 1; j < 3; j++) this.wakes[j].draw(s, 0.6, WHITE, this.shot ? 1.1 : 0.6, S.fire);

    if (this.tBurst >= 0) {
      const b = t - this.tBurst;
      u.uBurn.value = 0.3 + easeOut(b / 0.5) * 1.1; u.uHeat.value = 1.25 * (1 - smooth(0.5, 5, b)) + 0.15 * (1 - smooth(5, 7, b));
      u.uIceA.value = 1 - smooth(0.3, 1, b);
      u.uWave.value = b < 0.6 ? easeOut(b / 0.6) : 0; u.uWaveC.value.setRGB(1.6, 1.0, 0.7).multiplyScalar(1 - b / 0.6);
      u.uFade.value = 1 - smooth(5, 7, b);
      if (b > 0.8 && b < 4.2) {
        // Lingering bank of steam, kept low and thin enough to see through.
        for (let i = fx.n(7 * dt); i > 0; i--) sprites(fx).add(SP.puff, { p: polar(g, rnd(0, TAU), Math.sqrt(Math.random()) * r * 0.8, 0.8), v: V(rnd(-0.8, 0.8), rnd(1.5, 3), rnd(-0.8, 0.8)), drag: 0.5, s0: 1.8, s1: rnd(3.5, 5), life: rnd(2.2, 3), col: VAPOUR, a: 0.4, f0: 0.2, fin: 0.25, heat: 0.4 * (1 - b / 4.2), spin: rnd(-0.3, 0.3) });
        if (Math.random() < dt * 1.5) vent(k, polar(g, rnd(0, TAU), rnd(0.2, 0.7) * r), 0.9, 0, 0.2);
        for (let i = fx.n(30 * dt); i > 0; i--) fx.at(P.ember, polar(g, rnd(0, TAU), rnd(0, r * 0.8), 0.2), { vy: rnd(1.5, 4), s0: 0.06, s1: 0.02, life: 2, col: EMBER, a: 10, turb: 1.2 });
      }
      if (b > 7) return false;
    }
    if (t > 12) return false;
    s.end(); this.ice.update(dt);
  }
}
