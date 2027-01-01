import type { Entity, Vec3 } from '@/contracts';
import { makePower } from './core/build';
import { K, center, flat, type Proj, type Zone } from './core/kit';
import { arc, cheatDeath, crescent, dive, glide, healFx, imbueThrow, sheath, shield, sprintTrail, trample, whileHeld, handGlow } from './core/moves';
import { Hub } from './core/world';
import { D, P, R, V, WHITE, easeOut, rnd } from './fx/fx';
import { PAL, SMOKE, SOOT, curtain, embers, fireSparks, fireball, flames, flash, groundFx, haze, hitFx, lens, pillar, shockRing, smoke, steam, trailFx } from './fx/recipes';
import { emitAround } from './fx/models';
import { firePreview } from './preview';

const F = PAL.fire;
const burning = (e: Entity) => e.statuses.has('burn');
const above = (p: Vec3, y: number) => V(p.x, p.y + y, p.z);
const UPV = V(0, 1, 0);

/** A jet of flame from `from` along `dir`, for one frame: a tight, fast core that opens into rolling fire and soot. */
export function jet(k: K, from: Vec3, dir: Vec3, range: number, dt: number, width = 1, rate = 60) {
  const sp = range * 3.2, big = (0.4 + range * 0.075) * width, spread = range * 0.2 * width;
  for (let i = k.fx.n(rate * 0.75 * dt); i > 0; i--) {
    const j = -Math.random() * dt;
    const v = V(dir.x * sp + rnd(-1, 1) * spread, dir.y * sp + rnd(-0.6, 1) * spread, dir.z * sp + rnd(-1, 1) * spread);
    const x = from.x, y = from.y, z = from.z, r = Math.random();
    if (r < 0.4) k.fx.emit(P.puff, x, y, z, { v, drag: 2.8, g: -6, s0: 0.04, s1: big * rnd(0.8, 1.3), life: rnd(0.65, 0.95), turb: 0.6, spin: 3, heat: rnd(0.75, 0.95), a: 0.6, delay: j });
    else if (r < 0.88) k.fx.emit(P.streak, x, y, z, { v: v.multiplyScalar(1.15), drag: 2.6, g: -5, s0: 0.06, s1: big, life: rnd(0.4, 0.6), turb: 0.3, spin: 0.06, a: 0.6, delay: j });
    else k.fx.emit(P.spark, x, y, z, { v: v.multiplyScalar(0.7), drag: 1, g: 2, s0: 0.015, s1: 0.008, life: 0.7, col: F.b, a: 5, spin: 0.015 });
  }
  // Tight anchored core so the stream stays attached to the hand.
  const core = Math.min(range * 0.35, 8);
  for (let i = Math.max(2, k.fx.n(rate * 0.9 * dt)); i > 0; i--) {
    const u = Math.pow(Math.random(), 1.8), w = (0.16 + u * big * 0.45) * Math.min(1.2, width + 0.3), d = u * core + w * 1.5;
    k.fx.emit(P.streak, from.x + dir.x * d, from.y + dir.y * d, from.z + dir.z * d, { vx: dir.x * 12, vy: dir.y * 12, vz: dir.z * 12, s0: w, s1: w * 1.3, life: 0.16, spin: 0.12, heat: 1.2, a: 0.8 });
  }
  if (Math.random() < dt * 8) { const e = from.clone().addScaledVector(dir, range * rnd(0.55, 0.9)); k.fx.at(P.smoke, e, { vx: dir.x * 5, vy: 4, vz: dir.z * 5, drag: 1, s0: big, s1: big * 3, life: 2.5, col: SOOT, a: 0.5, heat: 1, delay: 0.2 }); }
  if (Math.random() < dt * 6) haze(k.fx, from.clone().addScaledVector(dir, range * 0.5), range * 0.3, 0.8);
}

function fireBolt(k: K, from: Vec3, to: Vec3, target: Entity | null, o: { big?: boolean; dmg?: number; size?: number; ab?: string; lob?: boolean } = {}): Proj {
  const big = !!o.big, size = (o.size ?? (big ? 1.6 : 0.5)) * (0.8 + k.m * 0.6), ab = o.ab ?? 'fire.bolt';
  const light = big || k.m > 0.4 ? k.fx.light(from, F.hex, big ? 4 : 1.5, 10 + size * 5, 2.5) : null;
  return k.proj({
    from, to, target, home: o.lob ? 0 : 1.2, speed: o.lob ? 32 : big ? 48 : 70, grav: o.lob ? 20 : 0, size, ab, pierce: !big && k.has('lance') ? 3 : 0,
    onTick: (pr) => { light?.position.copy(pr.p); },
    onHit: (p, e) => {
      light?.release();
      const dmg = o.dmg ?? (big ? 45 : 11);
      if (big) { for (const h of k.aoe(p, 7 + k.m * 5, dmg, { ab, kb: 14, up: 7, world: true, destr: 25 + k.m * 30, proc: false })) k.afflict(h, 1.5); k.fx.sfx?.hitStop(0.05); return; }
      if (e) { k.dmg(e, dmg, { ab, tags: ['projectile'], kb: 2, proc: false }); k.afflict(e); }
      if (k.m > 0.4 || o.lob) { hitFx(k.fx, p, 'fire', 0.8); k.aoe(p, 2 + k.m * 2.5, dmg * 0.4, { ab: 'fire.splash', destr: 4 + k.m * 8, proc: true }); }
      else { hitFx(k.fx, p, 'fire', 1 + k.m); k.impact(p, 1.5, 3 + k.m * 4); }
      if (!e || k.chance(0.3 + k.m * 0.5)) k.hub.ignite(k.ground(p), 1 + k.m * 2, 3);
    },
  });
}

/** Lingering patch of burning fuel. */
function patch(k: K, g: Vec3, r: number, life: number, dps = 8) {
  return k.zone(g, { r, life, dps, status: ['burn', 3, 3], ab: k.cur || 'fire.patch' });
}

/** Fire whirl: a spinning column of flame fed by its own updraft. */
export function whirl(k: K, p: Vec3, r: number, h: number, life: number, dps: number, drift?: Vec3, bare = false) {
  const z = k.zone(p, { r, life, dps, ab: 'fire.whirl', pull: 9, decal: false, fx: bare ? 0 : 0.5,
    tick: (z, ins) => { for (const e of ins) { k.afflict(e); k.push(e, V(rnd(-3, 3), 8, rnd(-3, 3))); } k.hub.ignite(z.p, r * 0.6, 3); k.impact(z.p, r, 10 + k.m * 15); },
    frame: (z, dt) => {
      const d = (z.data.dir ??= drift ? flat(drift.clone()) : V(rnd(-1, 1), 0, rnd(-1, 1)).normalize()) as Vec3;
      d.applyAxisAngle(UPV, Math.sin(z.t * 0.9) * dt * 0.8);
      z.p.addScaledVector(d, 4 * dt); z.p.y = k.hub.floor(z.p.x, z.p.z, z.p.y + 3);
      if (bare) return;
      const g = easeOut(z.t * 1.5) * Math.min(1, (z.life - z.t) * 1.5);
      z.shapes.forEach((s, i) => { s.mesh.position.copy(z.p); const w = r * (0.8 - i * 0.3) * g + 0.01; s.mesh.scale.set(w, h * g + 0.01, w); s.mesh.rotation.y += dt * (4 + i * 3); });
      for (let i = k.fx.n((110 + h * 4) * dt * g); i > 0; i--) {
        const u = Math.pow(Math.random(), 1.4), y = u * h * g, a = (i % 3) * 2.09 + u * 7 - z.t * 6 + rnd(-0.5, 0.5);
        const rr = r * (0.3 - 0.15 * Math.sin(u * 3) + 0.4 * u * u) * g, c = Math.cos(a), s = Math.sin(a), sp = 6 + r * 1.5;
        const sway = Math.sin(u * 4 + z.t * 1.5) * r * 0.3 * u, x = z.p.x + c * rr + sway, zz = z.p.z + s * rr, sz = r * (0.32 + u * 0.25);
        const q = Math.random();
        if (q < 0.7) k.fx.emit(P.streak, x, z.p.y + y, zz, { vx: -s * sp - c * 2, vy: h * 0.5, vz: c * sp - s * 2, drag: 1, s0: sz, s1: sz * 1.4, life: rnd(0.5, 0.8), spin: 0.06, a: 0.75, heat: 1.05 - u * 0.3 });
        else if (q < 0.8) k.fx.emit(P.puff, x, z.p.y + y, zz, { vx: -s * sp, vy: h * 0.4, vz: c * sp, drag: 1, s0: sz, s1: sz * 1.6, life: 0.9, spin: 3, a: 0.6 });
        else if (q < 0.93) k.fx.emit(P.spark, x, z.p.y + y, zz, { vx: -s * sp * 1.5, vy: 12, vz: c * sp * 1.5, s0: 0.04, life: 1, col: F.b, a: 7 });
        else k.fx.emit(P.smoke, x, z.p.y + h * g * rnd(0.75, 1), zz, { vx: -s * 6, vy: 8, vz: c * 6, drag: 0.8, s0: r * 0.6, s1: r * 1.6, life: 3.5, col: SOOT, a: 0.6, heat: 1 });
      }
    } });
  if (!bare) for (let i = 0; i < 2; i++) z.shapes.push(k.fx.shape('column', 'fire', p, { geo: 'funnel', life: Infinity, disp: 0.3, flow: [1.0 + i * 0.5, -0.9], i: 1.1 + i * 0.3 }));
  if (!bare) k.fx.light(above(p, h * 0.3), F.hex, 6, h * 2.5, life);
  k.sound('fire.loop', p, 1, 0.6);
  return z;
}

/** A front of flame racing along the ground. */
export function fireFront(k: K, from: Vec3, dir: Vec3, len: number, w: number, dmg: number, o: { speed?: number; destr?: number; world?: boolean; step?: (p: Vec3, j: number) => void } = {}) {
  k.wave(from, dir, len, w, dmg, { el: 'fire', speed: o.speed ?? 30, gap: 2.5, world: o.world ?? true, destr: o.destr ?? 8 + dmg * 0.4, up: 7, kb: 6, each: (e) => k.afflict(e, 1.5),
    step: o.step ?? ((p, j) => {
      flames(k.fx, above(p, w * 0.4), 4, w * 0.5, 3, 1.1, w * 0.6);
      if (j % 2 === 0) fireball(k.fx, above(p, 1), 2, w * 0.6, 4, 0.9);
      if (j % 2 === 0) { k.fx.decal(D.scorch, p, w * 1.3, 8, WHITE, 1.2); smoke(k.fx, above(p, w), 1, w, SOOT, 2, 3, 0.6, 1); }
      if (j % 4 === 0) fireSparks(k.fx, above(p, 1), 10, 12);
    }) });
}

export const fire = makePower({
  id: 'fire', name: 'Fire Control', tagline: 'Burn, blast and spread', color: '#ff7a2a', color2: '#ffc27a', type: 'fire', icon: 'fire',
  desc: 'Generate and direct fire with your own body. Throw bolts of flame, pour out jets, ride the thrust, and let real fires spread through grass, trees and fuel tanks.',
  base: 'bolt', preview: firePreview,
  enh: {
    spatter: 'bolt', flashover: 'bolt', volley: 'bolt', fan: 'jet', lance: 'bolt', charge: 'bolt', pressure: 'jet', cookoff: 'passive', blowtorch: 'jet',
    fists: 'melee', waveKick: 'melee', molotov: 'throw', rocket: 'jump', furnace: 'throw', meteorDive: 'melee', boost: 'dodge', uppercut: 'melee', hover: 'jump', overburn: 'melee',
    spotfire: 'passive', trailblaze: 'sprint', creep: 'ring', fuel: 'passive', firewall: 'melee', asphalt: 'passive', scald: 'passive', whirl: 'ring', conflagration: 'ring',
    stoke: 'passive', mantle: 'defense', hearth: 'defense', smokescreen: 'defense', napalm: 'storm', heatSink: 'defense', choke: 'passive', lastFlare: 'defense', groundZero: 'storm',
  },
  install(k) {
    handGlow(k, 'fire');
    k.onDispose(() => { Object.assign(k.hub.mods, { burnAny: false, carBombs: false }); });
  },
  abilities: [
    { id: 'bolt', name: 'Fire Bolt', desc: 'Throw a compressed ball of fire from your hand. It ignites what it hits, and bursts wider as your mastery grows.', icon: 'fire', cd: 0.45, cost: 0, range: 90, slot: 'secondary', anim: 'castOne',
      cast(k) {
        const { p, e } = k.aim(90); k.st.hand = !k.st.hand;
        const from = k.hand(k.st.hand);
        const charged = k.st.charge > 0; if (charged) { k.st.charge = 0; k.play('castTwo', 0.5); }
        flash(k.fx, from, F.a, 0.8 + k.m, 0.15); k.sound('fire.cast', from, 0.6, rnd(0.9, 1.15));
        fireBolt(k, charged ? k.muzzle() : from, p, e, { big: charged });
      } },
    { id: 'jet', name: 'Flame Jet', desc: 'Hold to pour a continuous jet of fire from both hands, setting alight everything in its path.', icon: 'breath', kind: 'hold', cd: 6, cost: 20, range: 18, max: 3, maxCap: 5, anim: 'castForward', slot: 'slot1',
      cast(k, s) { s.acc = 1; s.snd = k.ctx.audio?.play('fire.loop', { at: k.pos, loop: true, volume: 0.8 }); s.light = k.fx.light(k.chest, F.hex, 3, 25, Infinity); if (k.has('pressure')) s.max = 5;
        s.off = k.drawer((fx) => { if (s.from) fx.strip([s.from, s.from.clone().addScaledVector(s.dir, 3), s.from.clone().addScaledVector(s.dir, 7)], (u: number) => 0.15 + u * 0.9, WHITE, (u: number) => 1.1 - u * 0.6, R.fire); }); },
      hold(k, dt, t, s) {
        k.pl.faceAim(); k.st.jetHeld = t;
        const from = k.muzzle(), dir = k.aimDir(from, 40), range = 14 + k.m * 14, wide = k.has('fan');
        s.dir = dir; s.range = range;
        s.from = from;
        if (wide) for (const j of [-0.4, 0, 0.4]) jet(k, from, dir.clone().applyAxisAngle(UPV, j), range, dt, 1, 32);
        else jet(k, from, dir, range, dt, 1 + k.m * 0.4, 70);
        s.light?.position.copy(from).addScaledVector(dir, 5);
        if ((s.acc += dt) > 0.25) {
          s.acc = 0;
          for (const e of k.inCone(from, dir, range, wide ? 0.7 : 0.3)) { k.dmg(e, 6, { ab: 'fire.jet', tags: ['aoe', 'channel'], kb: k.has('pressure') ? 7 : 0.5, dir }); k.afflict(e); }
          const hit = k.ctx.world.raycast(from, dir, range);
          const end = hit ? hit.point.clone() : from.clone().addScaledVector(dir, range * rnd(0.5, 1));
          s.end = end;
          if (k.count('jetImp', 3)) k.impact(end, 3 + k.m * 3, 5 + k.m * 12, 'fire', dir);
          if (hit) { fireball(k.fx, end, 2, 1.5 + k.m, 5, 0.8); k.fire('impact', { ab: 'fire.jet', p: end, e: null }); }
          const g = k.ground(end); if (end.y - g.y < 6) k.hub.ignite(g, 2 + k.m * 3 + (wide ? 3 : 0), 4);
          for (const pr of k.hub.props(end, 5)) k.hub.igniteProp(pr);
        }
      },
      stop(k, t, s) { k.st.jetHeld = 0; s.off?.(); s.snd?.stop(0.3); s.light?.release(); if (s.end && t > 0.4 && !k.disposed) k.fire('end', { ab: 'fire.jet', p: s.end }); } },
    { id: 'ring', name: 'Ring of Fire', desc: 'Send fire racing along the ground to enclose your target in a wall of flame. Enemies that try to cross it are burned and driven back.', icon: 'ring', cd: 12, cost: 20, range: 45, anim: 'castGround', slot: 'slot2',
      cast(k) {
        const g = k.aimGround(45), r = 6 + k.m * 6, life = 7, h = 2.5 + k.m * 3.5;
        k.sound('fire.ignite', g, 1, 0.8);
        const src = k.ground(k.pos), dist = src.distanceTo(g);
        if (dist > 4) k.wave(src, g.clone().sub(src), dist, 1.2, 6, { speed: 70, gap: 2, destr: 0, step: (p) => flames(k.fx, above(p, 0.5), 2, 0.8, 2, 0.6) });
        const z = k.zone(g, { r, life, ab: 'fire.ring', dps: 5, fx: 0.12,
          tick: (z, ins) => { for (const e of ins) { k.afflict(e); if (e.position.distanceTo(z.p) > z.r * 0.72) { k.status(e, 'root', 1); k.pull(e, z.p, 6); k.dmg(e, 5, { ab: 'fire.ring', proc: true }); flames(k.fx, center(e), 5, 0.9); } } },
          frame: (z, dt) => curtain(k.fx, z.p, 'fire', z.r, h * easeOut(z.t * 2.5) * Math.min(1, (z.life - z.t) * 1.2), dt) });
        for (const e of k.foes(g, r)) { k.status(e, 'root', 1.5); k.dmg(e, 12, { ab: 'fire.ring' }); k.afflict(e); }
        k.impact(g, r, 8 + k.m * 10); shockRing(k.fx, g, 'fire', r); k.fx.light(above(g, 3), F.hex, 5, r * 4, life);
        k.st.ring = z;
      } },
    { id: 'storm', name: 'Firestorm', desc: 'Vent everything you have into the sky ahead. Dozens of fireballs arc out from your hands and rain down across the target area.', icon: 'rain', cd: 45, cost: 60, range: 80, anim: 'castUp', slot: 'slot3',
      cast(k) {
        const R0 = 12 + k.m * 14, g = k.aimFar(80, R0 + 8), n = 12 + Math.round(k.m * 16);
        k.fx.sfx?.tint(0xff7030, 0.15, 4); k.sound('fire.ultimate', k.pos, 1);
        pillar(k.fx, k.ground(k.pos), 'fire', 1, 10, 0.8);
        k.fx.light(above(g, 10), F.hex, 8, R0 * 4, 5);
        for (let i = 0; i < n; i++) k.after(0.2 + i * (3 / n), () => {
          const foes = k.foes(g, R0), a = rnd(0, 6.28), d = Math.sqrt(Math.random()) * R0;
          const p = foes.length && i % 2 ? k.ground(foes[(Math.random() * foes.length) | 0].position) : k.ground(V(g.x + Math.cos(a) * d, g.y + 5, g.z + Math.sin(a) * d));
          const from = above(k.pos, 2.5), T = 1.3 + rnd(0, 0.4), r = 4.5 + k.m * 3;
          k.proj({ from, to: p, speed: from.distanceTo(p) / T, grav: 60, noWorld: true, life: T, size: 1.1 + k.m * 0.8,
            onHit: () => { const hits = k.aoe(p, r, 30, { ab: 'fire.storm', kb: 10, up: 8, world: true, destr: 18 + k.m * 25, tags: ['ultimate'], proc: false }); hits.forEach((e) => k.afflict(e, 1.5)); k.fire('impact', { ab: 'fire.storm', p, e: hits[0] ?? null }); } });
        });
        k.st.stormAt = g;
        k.after(5, () => k.fire('end', { ab: 'fire.storm', p: g }));
      } },
  ],
  branches: [
    { id: 'pyro', name: 'Projection', desc: 'Throw and stream fire from your hands.', icon: 'fire', nodes: [
      ['spatter', 'Spatter', 'Fire Bolts splash on impact, flinging burning gobbets onto the ground nearby that keep burning.', (k) => k.onAb('impact', 'bolt', ({ p }) => { if (!k.cd('s', 0.8)) return; for (let i = 0; i < 3; i++) { const g = k.ground(V(p.x + rnd(-5, 5), p.y, p.z + rnd(-5, 5))); k.proj({ from: p, to: g, speed: 14, grav: 25, size: 0.25, noWorld: true, life: Math.max(0.2, p.distanceTo(g) / 14), onHit: () => { hitFx(k.fx, g, 'fire', 0.6); patch(k, g, 1.8, 3, 4); } }); } })],
      ['flashover', 'Flashover', 'The fourth bolt to hit the same enemy pushes it past ignition point and it bursts in a blast of flame.', (k) => k.onAb('hit', 'bolt', ({ e }) => { if (k.stack(e, 'fo', 4)) k.after(0.05, () => k.aoe(center(e), 5, 28, { kb: 8, up: 5, status: ['burn', 4, 4] })); }), 'burst'],
      ['jet', 'Flame Jet', 'New ability: hold to pour a continuous jet of fire from your hands.', { grant: 'jet' }],
      ['volley', 'Open Hand', 'Every third throw you spread your fingers and loose a fan of three extra bolts.', (k) => k.onAb('cast', 'bolt', ({ p }) => { if (!k.count('v', 3)) return; const from = k.hand(true); for (const a of [-0.14, 0.14, 0]) { const to = p.clone().sub(from).applyAxisAngle(UPV, a).add(from); if (!a) to.y += 1; fireBolt(k, from, to, null, { dmg: 7, size: 0.35, ab: 'fire.volley' }); } })],
      ['fan', 'Wide Spray', 'You sweep Flame Jet side to side, covering a front more than twice as wide.', (k) => k.onAb('cast', 'jet', () => k.proc())],
      ['lance', 'Cutting Torch', 'You narrow Fire Bolt into a white-hot lance that burns through up to three enemies and bores into walls.', (k) => k.onAb('impact', 'bolt', ({ p, e }) => { fireSparks(k.fx, p, 16, 14); if (!e) { k.impact(p, 3, 18); k.fx.debris('rubble', p, 6, 8, 0.15); } }), 'dash'],
      ['charge', 'Banked Heat', 'Each bolt leaves heat banked in your arms. After six, your next throw is a two-handed fireball that blows through walls.', (k) => { k.onAb('cast', 'bolt', () => { if (k.count('bk', 6)) k.after(0, () => { k.st.charge = 1; k.proc('fire.charge'); flash(k.fx, k.chest, F.a, 3, 0.4); }); }); k.on('frame', ({ dt }) => { if (k.st.charge) for (const l of [true, false]) if (Math.random() < dt * 30) k.fx.at(P.flame, k.hand(l), { vy: 1.5, s0: 0.5, s1: 0.4, life: 0.4 }); }); }, 'orb'],
      ['pressure', 'Backdraft', 'Flame Jet runs longer and its pressure shoves enemies back. When you cut it off, the unburnt gas at the far end detonates.', (k) => k.onAb('end', 'jet', ({ p }) => { k.aoe(p, 7 + k.m * 3, 32, { kb: 16, up: 8, world: true, destr: 28 }); })],
      ['cookoff', 'Chain Ignition', 'Enemies that die while burning burst apart and throw fire onto those around them.', (k) => k.on('kill', ({ e }) => { if (burning(e)) { const c = center(e); k.after(0.15, () => k.aoe(c, 6, 24, { kb: 8, up: 6, status: ['burn', 4, 4], world: true })); } }), 'burst'],
      ['blowtorch', 'Solar Lance', 'Capstone: after a second of Flame Jet you compress the stream into a blinding lance of plasma 80 m long that slices through enemies and buildings alike.', (k) => {
        let acc = 0; const a = V(), b = V();
        const live = () => k.st.jetHeld > 0.8;
        k.drawer((fx) => { if (live()) { fx.strip([a, b], 1.4, F.a, 1.2, R.beam); fx.strip([a, b], 3, WHITE, 1.2, R.fire); } });
        k.on('frame', ({ dt }) => {
          if (!live()) return;
          a.copy(k.muzzle()); const dir = k.aimDir(a, 80); b.copy(a).addScaledVector(dir, 80);
          const hit = k.ctx.world.raycast(a, dir, 80); const end = hit ? hit.point : b;
          if (Math.random() < dt * 20) { fireball(k.fx, end, 2, 3, 8); fireSparks(k.fx, end, 10, 20); }
          if ((acc += dt) > 0.25 && k.cd('l', 0.2)) { acc = 0; for (const e of k.inLine(a, b, 2.5)) { k.dmg(e, 14, { kb: 3, dir }); k.afflict(e, 2); } for (let i = 1; i <= 4; i++) k.impact(a.clone().lerp(end, i / 4 + 0.02), 5, 45, 'fire', dir); k.impact(end, 7, 60); k.hub.ignite(k.ground(end), 5, 5); k.fx.shake(0.25, 0.2); }
        });
      }, 'star'],
    ] },
    { id: 'brawl', name: 'Combustion', desc: 'Burn through your fists and ride your own thrust.', icon: 'fist', nodes: [
      ['fists', 'Burning Fists', 'Your punches and kicks land wreathed in flame and set enemies alight.', (k) => { k.pre('melee', (e) => { e.damage.type = 'fire'; }); k.on('melee', (e) => { arc(k, e); e.targets.forEach((t) => k.afflict(t)); }); }, 'fist'],
      ['waveKick', 'Flame Sweep', 'Kicks and combo finishers throw off an arc of fire that travels forward through enemies.', (k) => k.on(['kick', 'finisher'], (e) => crescent(k, flat(e.dir.clone()), { dmg: e.move === 'finisher' ? 16 : 10, r: 2 + k.m * 1.5, each: (t) => k.afflict(t), roll: e.move === 'finisher' ? 0.5 : 0 }))],
      ['molotov', 'Incendiary', 'You set held objects alight as you throw them. They burst into a pool of fire where they land.', (k) => imbueThrow(k, 'fire', (p, o) => { k.aoe(p, 5 + Math.min(5, o.radius * 1.5), 25, { kb: 10, up: 6, world: true, status: ['burn', 4, 4] }); patch(k, k.ground(p), 4, 5); }), 'throw'],
      ['rocket', 'Thrust Jump', 'Fire vented from your feet throws you higher and gives one extra mid-air jump. Each blast scorches enemies below.', (k) => { k.pl.locomotion.airJumps += 1; k.pl.locomotion.jumpSpeed *= 1.3; k.on('jump', () => { const g = k.pos.clone(); fireball(k.fx, g, 8, 1.2, 5, 0.7, V(0, -0.5, 0)); smoke(k.fx, g, 3, 1.5); if (k.air < 1.5) shockRing(k.fx, k.ground(g), 'fire', 4); k.aoe(g, 4.5, 10, { fx: false, kb: 6, destr: 2 }); }); }, 'up'],
      ['furnace', 'Furnace Grip', 'Objects you carry catch your heat and burn enemies near you. A jet of flame under them helps you heave heavier loads and drive throws harder.', (k) => { k.stats((s) => { s.maxLiftMass = Math.max(s.maxLiftMass, 400); s.throwSpeed *= 1.4; }); whileHeld(k, (o) => { flames(k.fx, o.position, 2, 0.8); for (const e of k.foes(o.position, 6)) k.afflict(e); }); }],
      ['meteorDive', 'Drop Strike', 'Attacking in mid-air fires thrust upward and drives you into the ground, where the impact blows out in a ring of fire. Falls no longer hurt.', (k) => { k.pl.locomotion.noFallDamage = true; dive(k, 'fire', (g, h) => { k.aoe(g, 6 + Math.min(8, h * 0.4), 25 + Math.min(30, h), { kb: 12, up: 9, world: true, destr: 20 + h }); k.fx.sfx?.hitStop(0.06); }); }, 'meteor'],
      ['boost', 'Afterburner', 'Dodging fires a jet behind you, carrying you much farther and leaving a burning wake.', (k) => k.on('dodge', (e) => { if (!k.cd('d', 0.8)) return; const from = k.ground(k.pos), d = flat(e.dir.clone()); fireFront(k, from, d, 9, 2, 14, { speed: 40, destr: 0 }); k.dash(d.multiplyScalar(42), 0.2, { frame: () => fireball(k.fx, k.chest, 2, 1, 2, 0.5) }); }), 'dash'],
      ['uppercut', 'Eruption', 'Sprint attacks and finishers drive fire into the ground under your target, where it erupts and throws them into the air.', (k) => k.on(['finisher', 'sprintAttack'], (e) => { const g = k.ground(e.targets[0]?.position ?? k.pos.clone().addScaledVector(e.dir, 3)); pillar(k.fx, g, 'fire', 1.4 + k.m, 9 + k.m * 8, 0.6); k.aoe(above(g, 1), 3.5, 22, { fx: false, up: 18, kb: 2, status: ['burn', 4, 4], destr: 12 }); })],
      ['hover', 'Jet Hover', 'Hold jump in the air to ride jets from your hands and feet for up to four seconds. The downwash burns enemies beneath you.', (k) => {
        let fuel = 4;
        k.on('land', () => { fuel = 4; });
        glide(k, 'fireHover', 3, 15, (dt) => {
          fuel -= dt;
          for (const s of ['footL', 'footR', 'handL', 'handR'] as const) jet(k, k.sock(s), V(k.pl.velocity.x * -0.03, -1, k.pl.velocity.z * -0.03).normalize(), 5, dt, 0.45, 30);
          if (k.cd('w', 0.5)) { const g = k.ground(k.pos); if (k.pos.y - g.y < 25) { k.aoe(g, 4, 8, { fx: false, status: ['burn', 3, 3], destr: 3 }); k.hub.ignite(g, 2, 2); } }
        }, () => (fuel > 0 ? 5 : 0));
      }, 'up'],
      ['overburn', 'Overburn', 'Capstone: ten landed strikes (or kills) push you into Overburn for 10 seconds. Your whole body burns, you hit harder and move faster, and every strike releases a ring of fire.', (k) => {
        const active = () => k.now < (k.st.ob ?? 0);
        const start = () => { k.st.ob = k.now + 10; k.proc('fire.overburn'); k.aoe(k.chest, 12, 40, { kb: 15, up: 8, proc: true }); k.buff('empower', 10, 0.4); k.buff('haste', 10, 0.3); pillar(k.fx, k.ground(k.pos), 'fire', 2.5, 22, 1); k.zone(k.pos, { r: 7, life: 10, follow: k.pl, dps: 10, status: ['burn', 3, 5], fx: 0.5 }); };
        k.on('melee', (e) => { if (active()) { if (k.cd('n', 0.4)) k.nova(k.ground(k.pos), 10, 16, { status: ['burn', 4, 5] }); } else if (e.targets.length && k.count('obn', 10)) start(); });
        k.on('kill', ({ mine }) => { if (mine && !active() && k.count('obn', 10)) start(); });
        k.on('frame', ({ dt }) => { if (active()) emitAround(k.fx, k.pos, 1.3, dt * 2.5); });
      }, 'star'],
    ] },
    { id: 'wild', name: 'Wildfire', desc: 'Feed fires that spread through the world on their own.', icon: 'tree', nodes: [
      ['spotfire', 'Spotting', 'Hot updrafts carry live embers off your fires. They drift to enemies up to 25 m away and start new fires under them.', (k) => {
        const loft = (from: Vec3, src?: Entity) => {
          const t = k.foes(from, 25).find((e) => e !== src && !burning(e) && e.position.distanceTo(from) > 3);
          if (!t || !k.cd('spot', 1.2)) return;
          const a = above(from, 1.5);
          k.proj({ from: a, target: t, dir: V(rnd(-0.4, 0.4), 1, rnd(-0.4, 0.4)), home: 3.5, speed: 18, size: 0.2, life: 3, noShape: true, quietTrail: true,
            onTick: (pr, dt) => { for (let i = k.fx.n(60 * dt); i > 0; i--) k.fx.at(P.ember, pr.p, { vx: rnd(-1.5, 1.5), vy: rnd(-1, 1.5), vz: rnd(-1.5, 1.5), s0: 0.06, s1: 0.02, life: 0.9, col: F.a, a: 8, turb: 1 }); },
            onHit: (q) => { const g = k.ground(t.alive ? t.position : q); k.afflict(t, 1.5); k.dmg(t, 6); flames(k.fx, above(g, 0.6), 6, 1, 3); k.hub.ignite(g, 2, 5); k.sound('fire.ignite', g, 0.5); } });
        };
        k.on('world', ({ kind, p }) => { if (kind === 'ignite' || kind === 'spread' || kind === 'propIgnite') loft(p); });
        k.on('hit', ({ e }) => loft(e.position, e));
      }, 'tree'],
      ['ring', 'Ring of Fire', 'New ability: encircle your target with a wall of flame.', { grant: 'ring' }],
      ['trailblaze', 'Scorched Path', 'Sprinting leaves burning ground behind you that catches anything giving chase.', (k) => { sprintTrail(k, (g) => { k.hub.ignite(g, 1.5, 4); flames(k.fx, above(g, 0.5), 4, 1, 2); }); trample(k, () => k.sprinting, 1.5, (e) => { k.afflict(e); k.dmg(e, 8, { kb: 8 }); }); }, 'dash'],
      ['creep', 'Creeping Burn', 'Ring of Fire burns inward over its life, herding enemies to the middle, where the converging fronts go up at once.', (k) => k.onAb('cast', 'ring', () => { const z: Zone = k.st.ring; const r0 = z.r, f0 = z.frame!; z.frame = (zz, dt) => { zz.r = r0 * (1 - 0.65 * (zz.t / zz.life)); for (const e of zz.inside) if (e.position.distanceTo(zz.p) > zz.r * 0.6) k.pull(e, zz.p, 0.8); f0(zz, dt); }; z.end = (zz) => { k.aoe(above(zz.p, 1), r0, 40, { up: 14, kb: 4, proc: true, destr: 25 }); pillar(k.fx, zz.p, 'fire', 3, 20, 0.8); }; })],
      ['fuel', 'Fuel Cook-off', 'Your fire is hot enough to ignite vehicle tanks and fuel drums. They burn briefly, then explode, and can set off the next one down the street.', (k) => { k.hub.mods.carBombs = true; k.on('world', ({ kind }) => { if (kind === 'propExplode' || kind === 'propIgnite') k.proc(); }); k.on('hit', ({ e }) => { if (k.cd('c', 1)) for (const p of k.hub.props(e.position, 8)) if (Hub.vehicle(p)) k.hub.igniteProp(p); }); }, 'burst'],
      ['firewall', 'Running Fire', 'Kicks send a line of fire running 25 m along the ground ahead of you.', (k) => k.on(['kick', 'sprintAttack'], (e) => { if (k.cd('r', 1.5)) fireFront(k, k.ground(k.pos), e.dir, 25, 2.5, 18); }), 'wave'],
      ['asphalt', 'Thermite', 'Your fire burns hot enough to spread over asphalt and concrete, and climbs any wall it hits.', (k) => { k.hub.mods.burnAny = true; k.on('world', ({ kind }) => { if (kind === 'spread') k.proc(); }); k.on('impact', ({ p, e }) => { if (e) return; const g = k.ground(p); if (p.y - g.y > 3 && k.cd('g', 1)) k.zone(p, { r: 3, life: 5, dps: 6, decal: false, fx: 0, frame: (z, dt) => { z.p.y += dt * 1.5; groundFx(k.fx, z.p, 'fire', 2.5, dt, 2); }, tick: (z) => k.impact(z.p, 3, 8) }); }); }],
      ['scald', 'Flash Steam', 'When your fire hits water, ice or a chilled enemy it flashes into scalding steam that burns and blinds.', (k) => { const burst = (p: Vec3) => { if (!k.cd('s', 1)) return; const g = k.ground(p); steam(k.fx, above(g, 1), 5, 14); k.zone(g, { r: 6, life: 4, dps: 8, status: ['blind', 2, 1], fx: 0, decal: false, tick: (z) => steam(k.fx, above(z.p, 1), 4, 4) }); }; k.on('world', ({ kind, p }) => { if (kind === 'steam') burst(p); }); k.on('hit', ({ e }) => { if (k.hub.isWater(e.position.x, e.position.z) || k.is(e, 'freeze') || k.is(e, 'chill')) burst(e.position); }); }, 'cloud'],
      ['whirl', 'Fire Whirl', 'Large fires twist into a roaming fire whirl. One forms when a Ring of Fire ends or when enough ground nearby is burning, dragging enemies in and up.', (k) => { k.onAb('end', 'ring', ({ p }) => { if (k.cd('t', 6)) whirl(k, p, 5, 20, 8, 14, p.clone().sub(k.pos)); }); k.on('world', ({ kind, p }) => { if (kind === 'spread' && k.hub.near(p, 10, (c) => c.fire > 0).length > 8 && k.cd('t', 12)) whirl(k, p, 5, 20, 8, 14); }); }, 'vortex'],
      ['conflagration', 'Conflagration', 'Capstone: casting Ring of Fire also drives six fronts of fire 60 m outward along the ground, burning out the whole block.', (k) => k.onAb('cast', 'ring', () => { const c = (k.st.ring as Zone).p; for (let i = 0; i < 6; i++) { const a = (i / 6) * 6.283 + rnd(0.3); fireFront(k, c, V(Math.cos(a), 0, Math.sin(a)), 60, 4, 35, { speed: 26, destr: 25, world: i % 2 === 0 }); } k.after(1, () => whirl(k, c, 8, 34, 9, 20)); }), 'star'],
    ] },
    { id: 'heart', name: 'Inner Furnace', desc: 'Endure heat, use smoke, and unleash everything at once.', icon: 'shield', nodes: [
      ['stoke', 'Stoke', 'Each burning enemy you kill feeds heat back to you, restoring energy and a little health and rekindling Flame Jet and Ring of Fire sooner.', (k) => k.on('kill', ({ e, mine }) => { if (!mine && !burning(e)) return; k.heal(0.04); k.drain(12); k.refund('jet', 1.5); k.refund('ring', 1.5); healFx(k); }), 'heart'],
      ['mantle', 'Searing Skin', 'Enemies that hit you up close are burned by the heat coming off your body.', (k) => { k.on('hurt', ({ src }) => { if (src?.alive && src.position.distanceTo(k.pos) < 8) { k.afflict(src, 1.5); k.dmg(src, 8); hitFx(k.fx, center(src), 'fire', 1); } }); k.on('frame', ({ dt }) => { if (k.inCombat && Math.random() < dt * 8) embers(k.fx, k.chest, 2, 1.5); }); }, 'shield'],
      ['hearth', 'Hearth', 'Standing in fire restores your health and speeds you up.', (k) => k.on('tick', ({ dt }) => { if ((k.hub.state(k.pos)?.fire ?? 0) > 0 || k.zones.some((z) => !z.follow && z.el === 'fire' && z.p.distanceTo(k.pos) < z.r)) { k.proc(); k.heal(0.03 * dt); k.buff('haste', 1, 0.25); if (Math.random() < 0.3) healFx(k); } })],
      ['storm', 'Firestorm', 'New ultimate: launch a barrage of fireballs that rain across a wide area.', { grant: 'storm' }],
      ['smokescreen', 'Smoke Screen', 'When you drop below 35% health you pour out thick smoke. Enemies inside lose sight of you.', (k) => k.on('low', () => { if (!k.cd('s', 20)) return; smoke(k.fx, k.chest, 24, 5, SMOKE, 7, 5, 0.9); k.buff('stealth', 4, 1); k.zone(k.ground(k.pos), { r: 8, life: 5, fx: 0, decal: false, status: ['blind', 2, 1], tick: (z) => smoke(k.fx, above(z.p, 1.5), 4, 5, SMOKE, 3, 3, 0.8) }); }), 'cloud'],
      ['napalm', 'Clinging Fire', 'Firestorm impacts leave pools of sticky fire that burn for several seconds.', (k) => k.onAb('impact', 'storm', ({ p }) => { if (k.zones.length < 14) patch(k, p, 4, 6, 10); })],
      ['heatSink', 'Heat Sink', 'Fire heals you. Every fifth hit you take is absorbed as heat and vented as a protective flare that blunts further damage.', (k) => { k.guardIn((i) => { if (i.type === 'fire') { k.pl.heal(i.amount); return null; } if (k.count('hs', 5)) { k.after(0, () => { shield(k, 0.12, 8); k.nova(k.ground(k.pos), 7, 12, { status: ['burn', 3, 3], proc: true }); }); return 0.2; } }); sheath(k, 'fire', () => k.is(k.pl, 'shield')); }, 'shield'],
      ['choke', 'Choke', 'Smoke from your larger fires hangs in the air, slowing and weakening enemies caught in it.', (k) => k.on('cast', ({ ab, p, target }) => { if (ab === 'fire.bolt') return; const g = k.ground(ab === 'fire.jet' ? (target?.position ?? k.pos.clone().addScaledVector(k.fwd(), 10)) : p); k.zone(g, { r: 9, life: 8, fx: 0, decal: false, status: ['slow', 1, 0.35], tick: (z, ins) => { ins.forEach((e) => k.status(e, 'weaken', 1.5, 0.25)); smoke(k.fx, above(z.p, 2), 2, 5, SMOKE, 3, 3, 0.5); } }); }), 'cloud'],
      ['lastFlare', 'Last Flare', 'Once every two minutes, a blow that would kill you instead sets off every reserve of heat you have. The blast clears the area and you recover half your health.', (k) => cheatDeath(k, 120, () => { k.heal(0.5); k.aoe(k.chest, 14, 60, { kb: 18, up: 10, world: true }); pillar(k.fx, k.ground(k.pos), 'fire', 3, 26, 1.2); }), 'burst'],
      ['groundZero', 'Ground Zero', 'Capstone: Firestorm ends with one enormous compressed fireball hurled from your hands. The detonation scorches the block and leaves the crater burning.', (k) => k.onAb('cast', 'storm', () => {
        const g: Vec3 = k.st.stormAt.clone(); const hold = above(k.pos, 8);
        k.run((dt, t) => { hold.copy(k.pos).y += 8; const cr = 0.8 + easeOut(t / 3) * 3.5; for (let i = k.fx.n(70 * dt); i > 0; i--) { const o = V(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize().multiplyScalar(cr * 1.6); const q = hold.clone().addScaledVector(o, 0.6); k.fx.at(P.streak, q, { v: V(-o.z, o.y * -0.5 + 2, o.x).addScaledVector(o, -1).multiplyScalar(1.5), s0: cr * 0.45, s1: cr * 0.6, life: 0.45, spin: 0.04, a: 0.7 }); } if (Math.random() < dt * 20) k.fx.at(P.puff, hold, { s0: cr, s1: cr * 1.2, life: 0.5, spin: 2 }); if (t < 3) return true;
          k.play('castTwo', 0.8); const T = 1.1;
          k.proj({ from: hold.clone(), to: g, speed: hold.distanceTo(g) / T, grav: 30, noWorld: true, life: T, size: 6, noShape: true, onTick: (pr, dt) => fireball(k.fx, pr.p, 60 * dt, 5, 4, 0.7),
            onHit: () => { k.sound('explosion.huge', g, 1); k.aoe(g, 32, 170, { big: true, kb: 25, up: 15, destr: 100, world: true, tags: ['ultimate'] }); lens(k.fx, above(g, 5), 60, 1.4, 2); patch(k, g, 18, 12, 14); } });
          return false; });
      }), 'burst'],
    ] },
  ],
});
