import type { Entity, GameContext, PowerDef, Prop, Vec3 } from '@/contracts';
import { ability, branch, center, flat, isBig, makeK, stage, svg, tree, type K } from './kit';
import { getVfx, P, R, D, v3, UP, rnd, clamp01, easeOut, randDir, type Vfx } from './vfx/core';
import * as F from './vfx/fx';
import { ENERGY as E, SOLAR } from './vfx/fx';

const S = (k: K) => k.rt.state as {
  hand?: boolean; shots?: number; charge?: number; over?: number;
  blast?: { o: F.OrbHandle; c: number }; torrent?: Torrent; diving?: boolean;
};
interface Torrent { end: Vec3; acc: number; t: number; stop: () => void; done: boolean; snd: { stop(f?: number): void } | null; L?: { position: Vec3; release(): void } }

const hands = (k: K) => k.muzzle();
const mult = (k: K) => ((S(k).over ?? 0) > k.now ? 1.4 : 1);
const pal = (k: K) => ((S(k).over ?? 0) > k.now ? SOLAR : E);

function boom(k: K, p: Vec3, r: number, dmg: number, o: { kb?: number; up?: number; dest?: number; id?: string; tags?: string[]; stun?: number; minor?: boolean } = {}) {
  F.explosion(k.fx, p, r, pal(k), k.m, { minor: o.minor, quiet: o.minor });
  const hit = k.aoe(p, r, dmg * mult(k), { kb: o.kb ?? 8, up: o.up ?? 4, dest: o.dest ?? Math.min(100, r * 3 * k.sc(1)), id: o.id, tags: o.tags ?? ['aoe'], status: o.stun ? ['stun', o.stun] : undefined });
  k.shove(p, r, 6 + r);
  return hit;
}

// ---------- Power Bolt ----------
function bolt(k: K, from: Vec3, target: Entity | null, at: Vec3, o: { dmg?: number; size?: number; spread?: Vec3; depth?: number; tags?: string[] } = {}) {
  const dir = at.clone().sub(from).normalize();
  if (o.spread) dir.add(o.spread).normalize();
  const dmg = (o.dmg ?? 11) * mult(k), size = (o.size ?? 0.22) * k.sc(0.8);
  k.shoot({
    from, dir, speed: 70, range: 80, size, target, homing: o.spread ? 7 : 10, delayHome: o.spread ? 0.12 : 0, pal: pal(k), expire: false,
    onHit: (p, e) => {
      F.impact(k.fx, p, pal(k), 0.35 + k.m * 0.5, dir.clone().negate());
      if (!e) {
        k.wreck(p, 1.5 * k.sc(1), 5 * k.sc(2), dir);
        if (k.use('ricochet') && !o.depth) {
          const n = k.nearest(p, 25);
          if (n) bolt(k, p.clone().addScaledVector(dir, -0.5), n, center(n), { dmg: 9, depth: 1 });
        }
        for (const pr of k.props(p, 2, 2500).slice(0, 1)) pr.launch(dir.clone().multiplyScalar(14).setY(5), k.pl, k.info(10, { tags: ['thrown'] }));
        return;
      }
      k.hit(e, dmg, { kb: 4 * k.sc(1.5), up: 1, tags: o.tags ?? ['projectile'], id: 'energy.bolt' });
      if (!o.depth && k.use('split')) {
        const seen = new Set([e]);
        for (let i = 0; i < 2; i++) {
          const n = k.nearest(p, 18, seen); if (!n) break; seen.add(n);
          bolt(k, p, n, center(n), { dmg: 5, size: 0.15, depth: 1, spread: v3(rnd(-0.5, 0.5), 0.8, rnd(-0.5, 0.5)), tags: ['projectile', 'proc'] });
        }
      }
      if (k.m > 0.5 && !o.depth) k.aoe(p, 2.5, 3, { kb: 4, dest: 6, tags: ['proc', 'aoe'] });
    },
  });
}

function addCharge(k: K, n: number) {
  if (!k.has('capacitor')) return;
  const s = S(k);
  if ((s.over ?? 0) > k.now) return;
  s.charge = (s.charge ?? 0) + n;
  if (s.charge >= 10) overcharge(k, 8);
}
function overcharge(k: K, dur: number) {
  const s = S(k); s.charge = 0; s.over = k.now + dur; k.proc('capacitor');
  k.buff('empower', dur, 0.2); k.buff('haste', dur, 0.25);
  F.explosion(k.fx, k.chest(), 3, SOLAR, k.m, { ground: false });
  F.sfx(k.fx, 'energy.shield', k.pos, 1, 0.8);
  k.pl.avatar.flash(SOLAR.hex, 1);
  k.every(dur, 0.08, () => { F.auraTick(k.fx, k.pos, SOLAR, 1); if (Math.random() < 0.3) F.arc(k.fx, k.chest(), k.chest().add(randDir().multiplyScalar(1.3)), SOLAR, 0.06, 0.12); });
}

const boltAb = ability({
  id: 'energy.bolt', name: 'Power Bolt', description: 'Fire a bolt of concussive energy from your hand that knocks the target back.',
  powerId: 'energy', icon: svg('<circle cx="16" cy="8" r="4"/><path d="M13 11 4 20M10 9l-5 5M15 14l-5 5"/>'),
  cooldown: 0.4, energy: 0, range: 80, preferredSlot: 'primary',
  cast: (k) => {
    const s = S(k); s.hand = !s.hand; s.shots = (s.shots ?? 0) + 1;
    k.pl.faceAim(); k.anim(s.hand ? 'castOne' : 'punchAlt', 0.3);
    const a = k.aim(80), from = k.muzzle(s.hand ? 1 : -1);
    F.flare(k.fx, from, 1.2 * k.sc(1), pal(k), 0.15); F.sfx(k.fx, 'energy.cast', from, 0.6, rnd(0.9, 1.15));
    if (s.shots % 5 === 0 && k.use('focused')) {
      const to = a.e ? a.p.clone().addScaledVector(a.dir, 10) : a.p;
      k.anim('castTwo', 0.4);
      F.beam(k.fx, hands(k), to, 0.45 * k.sc(1), pal(k), k.m, 0.4);
      for (const e of k.inLine(k.chest(), to, 1.2)) k.hit(e, 26 * mult(k), { kb: a.dir.clone().multiplyScalar(16), up: 4, tags: ['projectile'], id: 'energy.bolt' });
      F.impact(k.fx, to, pal(k), 1); k.wreck(to, 3, 15 * k.sc(1), a.dir); F.feel(k.fx, to, 0.3, E);
      return;
    }
    bolt(k, from, a.e, a.p);
    if (k.use('twin')) k.after(0.1, () => bolt(k, k.muzzle(s.hand ? -1 : 1), a.e, a.p, { dmg: 5 }));
    if (k.use('barrage')) {
      const list = k.sorted(a.p, 20).slice(0, 4);
      for (let i = 0; i < 4; i++) {
        const t = list[i % Math.max(1, list.length)] ?? a.e;
        const side = v3().crossVectors(a.dir, UP).normalize().multiplyScalar((i - 1.5) * 0.5).setY(0.5 + (i % 2) * 0.4);
        k.after(0.05 * i, () => bolt(k, k.chest().add(v3(0, 0.4, 0)), t, t ? center(t) : a.p, { dmg: 6, size: 0.16, spread: side, depth: i > 1 ? 1 : 0 }));
      }
    }
  },
});

// ---------- Power Blast ----------
const blastAb = ability({
  id: 'energy.blast', name: 'Power Blast', kind: 'charge', description: 'Hold to compress energy between your hands, then release a heavy blast that hurls enemies away. A full charge stuns.',
  powerId: 'energy', icon: svg('<circle cx="12" cy="12" r="5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>'),
  cooldown: 5, energy: 15, range: 90, preferredSlot: 'secondary', maxCharge: 1.4, maxDuration: 6,
  cast: (k) => {
    k.pl.faceAim(); k.anim('castForward', 2, true);
    const o = k.own(() => F.orb(k.fx, hands(k), 0.2, pal(k), k.m, { trail: false, light: true }));
    S(k).blast = { o, c: 0 };
    F.sfx(k.fx, 'charge', k.pos, 0.7);
  },
  hold: (k, _dt, t) => {
    const b = S(k).blast; if (!b) return;
    const full = k.has('compression') ? 0.7 : 1.4;
    b.c = clamp01(t / full);
    k.pl.faceAim();
    b.o.pos.copy(hands(k)); b.o.setScale((0.2 + b.c * 0.45) * k.sc(0.8));
    F.chargeTick(k.fx, b.o.pos, pal(k), b.c);
    if (b.c > 0.5 && k.m > 0.3 && Math.random() < 0.3) F.dust(k.fx, k.ground(k.pos), 1, 2);
  },
  end: (k) => {
    const b = S(k).blast; if (!b) return;
    S(k).blast = undefined; b.o.kill(); k.pl.avatar.stop('castForward');
    fireBlast(k, Math.max(0.25, b.c));
  },
});
function fireBlast(k: K, c: number) {
  k.pl.faceAim(); k.anim('castTwo', 0.5);
  const a = k.aim(90), from = hands(k), r = (3 + c * 3) * k.sc(0.8), dmg = 20 + c * 30;
  const full = c > 0.95;
  F.sfx(k.fx, 'energy.blast', from, 1, 1.1 - c * 0.3); k.ctx.cam.fovKick(3 + c * 4, 0.3);
  if (full && k.use('compression')) k.energy(8);
  if (!k.pl.onGround && k.use('recoilJump')) { k.pl.velocity.addScaledVector(a.dir, -18 * c - 6); k.pl.velocity.y = Math.max(k.pl.velocity.y, 8); }
  else if (c > 0.6) k.pl.velocity.addScaledVector(flat(a.dir), -6 * c);
  const det = (p: Vec3) => {
    const hit = boom(k, p, r, dmg, { kb: 14 + c * 14, up: 6, id: 'energy.blast', dest: (10 + c * 20) * k.sc(1.2) });
    if (full) for (const e of hit) k.status(e, 'stun', 1.2);
  };
  if (full && k.use('railgun')) {
    const far = from.clone().addScaledVector(a.dir, 120);
    const wh = k.ctx.world.raycast(from, a.dir, 120);
    // bores through the first surfaces it meets
    const to = wh && k.m < 0.5 ? wh.point.clone().addScaledVector(a.dir, 6) : far;
    F.beam(k.fx, from, to, 0.8 * k.sc(0.6), pal(k), 1, 0.8);
    for (const e of k.inLine(from, to, 2.5)) k.hit(e, dmg * 1.3 * mult(k), { kb: a.dir.clone().multiplyScalar(30), up: 8, id: 'energy.blast', tags: ['projectile'] });
    const L = from.distanceTo(to);
    for (let d = 8; d < L; d += 10) { const q = from.clone().addScaledVector(a.dir, d); k.wreck(q, 4, 45, a.dir); }
    F.feel(k.fx, from, 0.7, E, true);
    det(a.p);
    return;
  }
  const pierce = k.use('bunker');
  k.shoot({
    from, dir: a.p.clone().sub(from), speed: 55 + c * 30, range: Math.max(10, from.distanceTo(a.p) + (pierce ? 25 : 1)), size: (0.35 + c * 0.4) * k.sc(0.7), light: true, pal: pal(k), pierce, target: pierce ? null : a.e,
    onHit: (p, e) => {
      if (pierce && e) { k.hit(e, dmg * 0.7 * mult(k), { kb: a.dir.clone().multiplyScalar(20), up: 5, id: 'energy.blast', tags: ['projectile'] }); F.impact(k.fx, p, pal(k), 1); return; }
      det(p);
    },
  });
}

// ---------- Energy Torrent ----------
function stopTorrent(k: K) {
  const t = S(k).torrent; if (!t || t.done) return;
  t.done = true; S(k).torrent = undefined; t.stop(); t.snd?.stop(0.2); t.L?.release();
  k.pl.avatar.stop('beam');
  if (t.t > 1 && k.use('vent')) boom(k, t.end, 5 * k.sc(0.8), 25, { kb: 16, up: 8, id: 'energy.torrent' });
}
const torrentAb = ability({
  id: 'energy.torrent', name: 'Energy Torrent', kind: 'hold', description: 'Hold to pour a continuous beam of energy from both hands, pushing back everything in its path.',
  powerId: 'energy', icon: svg('<path d="M3 9h13M3 15h13M3 12h18M17 7l4 5-4 5"/>'),
  cooldown: 8, energy: 20, energyPerSecond: 5, maxDuration: 5, range: 70, preferredSlot: 'slot1',
  cast: (k) => {
    k.pl.faceAim(); k.anim('beam', 4, true);
    const t: Torrent = { end: k.aim(70).p, acc: 0.2, t: 0, stop: () => {}, done: false, snd: k.ctx.audio?.play('beam.loop', { at: k.pos, loop: true, volume: 0.8 }) ?? null };
    t.L = k.own(() => F.light(k.fx, t.end, E, 2, Infinity));
    k.on(() => { if (!t.done) { t.done = true; t.snd?.stop(0.1); t.L?.release(); k.pl.avatar.stop('beam'); } });
    const w = 0.35 * k.sc(1.1);
    const fx = k.own(() => k.fx.fx(Infinity, (_u, _dt, age) => {
      const from = hands(k), ww = w * easeOut(age * 5) * (k.has('ramp') ? 1 + t.t * 0.15 : 1);
      F.drawBeam(k.fx, from, t.end, ww, pal(k), k.m);
    }));
    const glow = (at: () => Vec3, s: number) => k.own(() => k.fx.shell('flare', { p: at(), c: pal(k).mid, c2: pal(k).deep, s, dur: Infinity, follow: at, params: [0, 0.6, 0.3, 0], a: 0.8 }));
    const g1 = glow(() => hands(k), w * 3), g2 = glow(() => t.end, w * 6);
    t.stop = () => { fx.kill(); g1.kill(); g2.kill(); };
    S(k).torrent = t;
  },
  hold: (k, dt, held) => {
    const t = S(k).torrent; if (!t) return;
    t.t = held;
    const max = k.has('ramp') ? 5 : 3.5;
    if (held > max) { stopTorrent(k); k.ctx.events.emitAny('ability:end', { abilityId: 'energy.torrent' }); return; }
    k.pl.faceAim();
    const a = k.aim(70), from = hands(k), dir = a.p.clone().sub(from).normalize();
    const cut = k.has('cutting');
    const wh = k.ctx.world.raycast(from, dir, 70);
    let len = wh ? wh.dist : 70;
    if (a.e) len = Math.min(len, from.distanceTo(a.p) + (cut ? 14 : 0));
    t.end.lerp(from.clone().addScaledVector(dir, len), Math.min(1, dt * 18));
    t.end.y = Math.max(t.end.y, F.floorAt(k.fx, t.end) + 0.3);
    t.L?.position.copy(t.end).addScaledVector(dir, -1);
    F.sparks(k.fx, t.end, 3, 14, pal(k), dir.clone().negate());
    if (Math.random() < 0.5) k.fx.emit({ p: t.end, v: randDir().multiplyScalar(3), kind: P.plasma, c: pal(k).mid, c2: pal(k).deep, size: 0.8 * k.sc(1), size1: 1.6 * k.sc(1), life: 0.45, drag: 2 });
    if (k.has('thrust') && !k.pl.onGround) { k.proc('thrust'); k.pl.velocity.lerp(dir.clone().multiplyScalar(-14), Math.min(1, dt * 4)); k.pl.velocity.y = Math.max(k.pl.velocity.y, -1); }
    t.acc += dt;
    if (t.acc < 0.2) return;
    t.acc = 0;
    const ramp = k.use('ramp') ? 1 + held * 0.4 : 1;
    const w = 1 * k.sc(1);
    let foes = k.inLine(from, t.end.clone().addScaledVector(dir, 1), w);
    if (cut) k.proc('cutting'); else foes = foes.sort((x, y) => x.position.distanceToSquared(from) - y.position.distanceToSquared(from)).slice(0, 1);
    for (const e of foes) {
      k.hit(e, 7 * ramp * mult(k), { kb: isBig(e) ? 0 : flat(dir).multiplyScalar(5), up: 0.5, id: 'energy.torrent', tags: ['beam'] });
      if (k.use('refract')) for (const n of k.sorted(e.position, 14).filter((x) => x !== e).slice(0, 3)) {
        F.beam(k.fx, center(e), center(n), 0.18 * k.sc(1), pal(k), 0, 0.22);
        k.hit(n, 4 * ramp * mult(k), { kb: 3, tags: ['beam', 'proc'] });
      }
    }
    for (const pr of k.props(t.end, 3, 5000).slice(0, 3)) pr.launch(dir.clone().multiplyScalar(16).setY(4), k.pl, k.info(12, { tags: ['thrown'] }));
    k.wreckSoft(t.end, 2.5 * k.sc(1), (cut ? 22 : 8) * ramp * k.sc(1), dir);
    k.ctx.cam.shake(0.08 + k.m * 0.12, 0.2);
    const g = k.ground(t.end);
    if (t.end.y - g.y < 3) {
      if (Math.random() < 0.5) F.decal(k.fx, D.scorch, g, 1.5 * k.sc(1), pal(k), 5);
      F.dust(k.fx, g, 1, 2.5);
      if (k.use('molten')) molten(k, g, 2.5 * k.sc(0.6), 4);
    }
  },
  end: (k) => stopTorrent(k),
});

const zones = new WeakMap<K, Vec3[]>();
function molten(k: K, g: Vec3, r: number, dur: number) {
  let z = zones.get(k); if (!z) zones.set(k, (z = []));
  if (z.length > 8 || z.some((p) => p.distanceTo(g) < r)) return;
  const at = g.clone(); z.push(at);
  F.decal(k.fx, D.charge, at, r * 1.2, pal(k), dur, 1);
  k.zone(at, r, dur, 0.5, (foes) => {
    F.embers(k.fx, at, 4, 2, E, r * 0.6);
    for (const e of foes) k.hit(e, 4, { tags: ['dot', 'proc'] });
  }, () => { z!.splice(z!.indexOf(at), 1); });
}

// ---------- Explosive Blast ----------
const burstAb = ability({
  id: 'energy.burst', name: 'Explosive Blast', description: 'Hurl an unstable sphere of energy that detonates on impact and throws enemies and debris outward.',
  powerId: 'energy', icon: svg('<circle cx="12" cy="13" r="3"/><path d="m12 3 1.5 5M12 22l-1-4M3 8l4 2.5M21 8l-4 2.5M4 19l3.5-3M20 19l-3.5-3"/>'),
  cooldown: 7, energy: 20, range: 60, preferredSlot: 'slot2',
  cast: (k) => {
    k.pl.faceAim(); k.anim('throw', 0.5);
    const target = k.aimGround(60), from = k.muzzle(1);
    lob(k, from, target, 1);
    if (k.use('cluster')) for (let i = 0; i < 4; i++) {
      const an = (i / 4) * 6.283 + 0.6;
      k.after(0.25 + 0.15 * i, () => lob(k, k.muzzle(-1), k.ground(target.clone().add(v3(Math.cos(an) * 10, 0, Math.sin(an) * 10))), 0.5));
    }
  },
});
function lob(k: K, from: Vec3, to: Vec3, s: number) {
  const r = 5 * k.sc(0.6) * s, A = from.clone(), T = 0.35 + A.distanceTo(to) / 60, h = 2 + A.distanceTo(to) * 0.12;
  const o = k.own(() => F.orb(k.fx, A, 0.5 * s * k.sc(0.6), pal(k), k.m, { light: s === 1 }));
  F.sfx(k.fx, 'energy.cast', A, 0.8, 0.7);
  k.loop(T, (t) => { const u = Math.min(1, t / T); o.pos.lerpVectors(A, to, u); o.pos.y += Math.sin(u * Math.PI) * h; }, (ab) => {
    o.kill(); if (ab) return;
    const hit = boom(k, to.clone().setY(to.y + 0.5), r, 34 * s, { kb: 14, up: 9, id: 'energy.burst', dest: 25 * s * k.sc(1.2), minor: s < 1 });
    if (k.use('flashbang')) { for (const e of hit) k.status(e, 'blind', 3); if (s === 1) F.flare(k.fx, to.clone().setY(to.y + 2), r, E, 0.25); }
    k.ctx.destruction.debris(to, 'concrete', 12 * s, 12);
    if (s === 1 && k.use('shrapnel')) for (let i = 0; i < 6; i++) {
      // chunks of street blown out of the crater
      const an = (i / 6) * 6.283, pr = k.ctx.props.spawn('rubble', to.clone().add(v3(Math.cos(an), 1.5, Math.sin(an))), rnd(0.5, 0.9));
      pr.launch(v3(Math.cos(an) * 18, 10, Math.sin(an) * 18), k.pl, k.info(12, { tags: ['thrown', 'proc'] }));
      k.after(6, () => k.ctx.props.remove(pr));
    }
  });
}

// ---------- Nova ----------
function novaFx(f: Vfx, c: Vec3, r: number, m: number, pl = E) {
  const g = v3(c.x, F.floorAt(f, c), c.z);
  F.explosion(f, g.clone().setY(g.y + r * 0.2), r * 0.6, pl, 1, { ground: true });
  F.light(f, g.clone().setY(g.y + 6), pl, 5, 2.5);
  F.flare(f, c, r, pl, 0.6, 1.2);
  F.decal(f, D.scorch, g, r * 0.8, pl, 14);
  // rolling secondary fireballs racing outward along the ground
  for (let i = 0; i < 6; i++) { const an = i * 2.4, d = r * (0.3 + 0.05 * i); f.after(0.08 + i * 0.05, () => { const q = g.clone().add(v3(Math.cos(an) * d, 1.5, Math.sin(an) * d)); f.emit({ p: q.setY(q.y + 2), v: v3(0, 3, 0), kind: P.blast, c: pl.mid, c2: pl.deep, size: 4, size1: 7, life: rnd(1.8, 2.6), drag: 1 }); }); }
  for (let i = 0; i < 3; i++) f.emit({ p: g.clone().add(v3(rnd(-3, 3), r * (0.35 + i * 0.2), rnd(-3, 3))), v: v3(0, 5, 0), kind: P.blast, c: pl.mid, c2: pl.deep, size: r * 0.35, size1: r * (0.55 + i * 0.08), life: 3.2 + i * 0.4, drag: 1, delay: 0.15 + i * 0.2 });
  const n = f.n(36);
  for (let i = 0; i < n; i++) {
    const an = (i / n) * 6.283, d = v3(Math.cos(an), 0, Math.sin(an));
    f.emit({ p: g.clone().addScaledVector(d, 2).setY(g.y + 1), v: d.clone().multiplyScalar(r * 1.8).setY(1.5), kind: P.smoke, c: F.DUST, c2: F.NONE, size: r * 0.08, size1: r * 0.22, life: rnd(2.5, 4), drag: 2.2, a: 0.4, delay: 0.2 });
    if (i % 2) f.emit({ p: g.clone().setY(g.y + 1.5), v: d.clone().multiplyScalar(r * 2.2).setY(rnd(0, 3)), kind: P.plasma, c: pl.mid, c2: pl.deep, size: r * 0.07, size1: r * 0.15, life: rnd(0.7, 1.2), drag: 2.5, a: 0.7 });
  }
  f.debris(g, 40 + m * 30, 20, 0.28);
  F.light(f, c, pl, 6, 2);
}
const novaAb = ability({
  id: 'energy.nova', name: 'Nova', description: 'Draw every reserve of energy into your body, then release it in one devastating outward blast.',
  powerId: 'energy', icon: svg('<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7" stroke-dasharray="3 3"/><path d="M12 1v2M12 21v2M1 12h2M21 12h2"/>'),
  cooldown: 60, energy: 60, range: 25, preferredSlot: 'slot4',
  cast: (k) => {
    const r = 16 * k.sc(0.7), sup = k.has('supernova'), wind = sup ? 1.6 : 1.1;
    k.anim('powerUp', wind + 0.5); k.buff('invulnerable', wind + 0.5);
    F.sfx(k.fx, 'charge', k.pos, 1, 0.6);
    const start = k.pos.clone(), lift = sup ? 8 : 1.5;
    k.dash((t) => v3(0, t < wind ? (start.y + lift * easeOut(t / wind) - k.pos.y) * 8 : 0), wind + 0.4);
    const o = k.own(() => F.orb(k.fx, k.chest(), 0.5, pal(k), 1, { trail: false, light: true }));
    const anchor = k.chest();
    k.fx.debris(k.ground(start), 30, 2, 0.3, F.floorAt(k.fx, start), anchor);
    k.on(() => k.fx.releaseDebris(anchor, 5));
    F.decal(k.fx, D.charge, start, r * 0.6, pal(k), wind + 0.3);
    k.loop(wind, (t) => {
      const u = t / wind; o.pos.copy(k.chest()); anchor.copy(o.pos); o.setScale(0.5 + u * (sup ? 2.5 : 1.3));
      F.chargeTick(k.fx, o.pos, pal(k), 1, 6 + u * 6);
      k.ctx.cam.shake(0.1 + u * 0.3, 0.1);
      if (Math.random() < 0.3) F.arc(k.fx, o.pos, k.ground(o.pos).add(v3(rnd(-6, 6), 0, rnd(-6, 6))), pal(k), 0.12, 0.15);
    }, (ab) => {
      o.kill(); k.fx.releaseDebris(anchor, 30);
      if (ab) return;
      const c = k.chest(), g = k.ground(c);
      k.anim('roar', 1);
      novaFx(k.fx, c, r, k.m, pal(k));
      F.feel(k.fx, c, 1, E, true); k.ctx.render.fx.slowMo(0.35, 0.5);
      F.sfx(k.fx, 'energy.ultimate', c, 1, 0.8); F.sfx(k.fx, 'explosion.huge', c, 1, 0.8);
      k.aoe(g, r, 150 * mult(k), { kb: 35, up: 16, dest: 70 + 30 * k.m, falloff: 0.4, id: 'energy.nova', tags: ['aoe', 'ultimate'], status: ['stun', 2.5] });
      k.shove(g, r * 1.3, 30, 16);
      k.ctx.city?.alarm(g, r * 4);
      if (k.use('supernova')) {
        for (let i = 1; i <= 3; i++) k.after(i * 0.45, () => {
          const rr = r * (1 + i * 0.35);
          F.distort(k.fx, c, rr * 0.7, 0, 1.2, 0.8); F.dust(k.fx, g, 20, rr * 0.7);
          for (let j = 0; j < 3; j++) { const an = j * 2.094 + i * 1.3; F.explosion(k.fx, g.clone().add(v3(Math.cos(an) * rr * 0.6, 1, Math.sin(an) * rr * 0.6)), 5, SOLAR, 0.3, { quiet: true, minor: true }); }
          F.feel(k.fx, g, 0.7, SOLAR); F.sfx(k.fx, 'explosion.large', g, 0.8, 0.8);
          k.aoe(g, rr, 50, { kb: 25, up: 12, dest: 90, id: 'energy.nova', tags: ['aoe', 'ultimate'] });
        });
        overcharge(k, 12);
      }
    });
  },
});

// ---------- talents ----------
const prop = (k: K, x: Prop, fn: (p: Vec3) => void) => {
  const tr = k.fx.trail({ style: R.glow, c: E.mid, c2: E.deep, w: Math.max(0.4, x.radius) }, 0.3);
  k.follow(x, (p) => { tr.alive = false; fn(p); }, (p) => tr.push(p, k.fx.time));
  k.after(3.2, () => (tr.alive = false));
};

const T = tree([
  ...branch('energy', 'bolts', 0, [
    [['twin', 'Two-Handed Fire', 'Each Power Bolt is followed by a second bolt from your other hand.'],
     ['repulse', 'Repulsor Palm', 'Your punches fire a short-range cone of force that hits enemies several metres beyond your fist.', (k) => k.onMove(['punch'], (e) => {
       k.proc('repulse'); const o = k.chest(), d = flat(e.dir), R2 = 7 * k.sc(0.6);
       k.fx.burst({ p: o.clone().addScaledVector(d, 0.8), n: 8, kind: P.plasma, c: E.mid, c2: E.deep, dir: d, spread: 0.35, speed: [14, 24], size: 0.5, grow: 3, life: 0.35, drag: 2 });
       F.distort(k.fx, o.clone().addScaledVector(d, 3), 3, 0, 0.7, 0.3);
       for (const f of k.inCone(o, d, R2, 0.45)) if (!e.targets.includes(f)) k.hit(f, 7, { kb: 8, tags: ['melee'] });
     })]],
    [['split', 'Splintering Bolt', 'When a Power Bolt hits, it splinters into two smaller bolts that strike nearby enemies.'],
     ['crescent', 'Crescent Kick', 'Your kicks throw a crescent wave of energy forward that cuts through every enemy in a line.', (k) => k.onMove(['kick'], (e) => {
       k.proc('crescent'); const d = flat(e.dir);
       k.wave(k.chest(), d, 35, 18 * k.sc(0.6), 1.8 * k.sc(0.5), (f) => { k.hit(f, 12, { kb: 8, up: 2 }); F.impact(k.fx, center(f), E, 0.5); },
         (p) => F.slash(k.fx, p.clone().addScaledVector(d, -1.5), d, 2 * k.sc(0.5), pal(k), { arc: 2, tilt: 0.2, dur: 0.08 }));
     })]],
    [['ricochet', 'Ricochet', 'Power Bolts that strike the ground or a wall bounce toward the nearest enemy.'],
     ['uppercut', 'Launching Uppercut', 'Your sprint attack fires a blast upward through the target, launching it high into the air.', (k) => k.onMove(['sprintAttack'], (e) => {
       k.proc('uppercut'); const p = k.ground(k.pos.clone().addScaledVector(flat(e.dir), 1.5));
       F.pillar(k.fx, p, 1.2 * k.sc(0.6), 9 * k.sc(0.6), pal(k), 0.6); F.impact(k.fx, p.clone().setY(p.y + 1), E, 1);
       k.aoe(p, 3.5, 16, { kb: 2, up: 22, dest: 10 });
     })]],
    [['focused', 'Focused Shot', 'Every fifth Power Bolt becomes an instant two-handed lance that pierces everything in a line.'],
     ['juggle', 'Juggle', 'Energy hits on airborne enemies pop them back up and keep them helpless in the air.', (k) => k.onDealt((e) => {
       if (isBig(e) || !e.alive || e.position.y - F.floorAt(k.fx, e.position) < 1.2 || !k.cd('juggle' + e.id, 0.4)) return;
       k.proc('juggle'); k.hit(e, 5, { kb: v3(0, 9, 0), tags: ['proc', 'antiAir'], status: ['stun', 1] }); F.impact(k.fx, e.position, E, 0.5, v3(0, 1, 0));
     })]],
    [['overload', 'Unstable Charge', 'Enemies you defeat with energy burst apart, damaging others around them.', (k) => k.onKill((e, i) => {
      if (i.tags?.includes('overload') || !k.cd('overload', 0.25)) return; k.proc('overload');
      const c = center(e); k.after(0.1, () => boom(k, c, 4.5 * k.sc(0.6), 18, { kb: 12, up: 6, tags: ['aoe', 'proc', 'overload'] }));
    })]],
    [['barrage', 'Full Barrage', 'Each Power Bolt looses four extra bolts that fan out and strike enemies around your target.', null, { capstone: true }]],
  ]),
  ...branch('energy', 'concussion', 2, [
    [['blastN', 'Power Blast', 'Unlocks Power Blast: hold to charge a heavy blast, release to hurl enemies away.', (k) => k.proc('blastN'), { grants: 'energy.blast' }],
     ['charged', 'Charged Throw', 'You pump energy into anything you throw. It explodes where it lands.', (k) => {
       k.kit({ stats: (s) => { s.throwSpeed *= 1.4; } });
       k.onMove(['throw'], (e) => {
         k.proc('charged');
         const go = (p: Vec3) => boom(k, p, 4.5 * k.sc(0.7), 22, { kb: 14, up: 7 });
         if (e.prop) prop(k, e.prop, go);
         else { const t = e.targets[0]; if (t) k.after(0.6, () => go(center(t))); else go(k.aim(25).p); }
       });
     }]],
    [['quake', 'Ground Discharge', 'Your combo finisher discharges into the ground, sending a rupturing wave along the street.', (k) => k.onMove(['finisher'], (e) => {
       k.proc('quake'); let last = -9;
       k.wave(k.ground(k.pos), flat(e.dir), 28, 16 * k.sc(0.8), 2.2, (f) => k.hit(f, 16, { kb: 4, up: 13 }), (p, d) => {
         if (d - last < 3) return; last = d;
         F.explosion(k.fx, p.clone().setY(p.y + 0.3), 1.8 * k.sc(0.6), pal(k), 0, { quiet: true, ground: true, minor: true });
         k.fx.debris(p, 4, 9, 0.2); k.wreck(p, 2.5, 12 * k.sc(1));
       }, { ground: true });
       F.sfx(k.fx, 'explosion.small', k.pos, 0.8, 0.8);
     })]],
    [['burstN', 'Explosive Blast', 'Unlocks Explosive Blast: hurl an unstable sphere that detonates over an area.', (k) => k.proc('burstN'), { grants: 'energy.burst' }],
     ['bunker', 'Bunker Buster', 'Power Blast punches through every enemy in its path before detonating.', null, { req: ['blastN'] }]],
    [['compression', 'Rapid Compression', 'Power Blast reaches full charge in half the time, and a full release refunds energy.'],
     ['heave', 'Blast Lift', 'A burst under heavy objects lets you grab and throw things as heavy as a car, and enemies too.', (k) => {
       k.kit({ stats: (s) => { s.maxLiftMass = Math.max(s.maxLiftMass, 3000); s.canGrabEnemies = true; s.maxGrabEnemyMass = Math.max(s.maxGrabEnemyMass, 1500); s.grabRange = Math.max(s.grabRange, 5); } });
       k.onMove(['grab'], (e) => { k.proc('heave'); const h = e.prop ?? e.targets[0] ?? k.ctx.kit.held(); const p = h ? h.position : k.pos; F.impact(k.fx, p, E, 0.8); F.dust(k.fx, k.ground(p), 6, 3); });
     }, { req: ['quake'] }]],
    [['cluster', 'Scatter Volley', 'Explosive Blast throws four additional spheres around the target.', null, { req: ['burstN'] }],
     ['shrapnel', 'Shrapnel', 'Explosive Blast tears chunks out of the street and flings them into surrounding enemies.', null, { req: ['heave', 'burstN'] }]],
    [['railgun', 'Siege Cannon', 'A fully charged Power Blast fires as a colossal instant beam that bores through enemies and buildings.', null, { capstone: true, req: ['compression'] }]],
  ]),
  ...branch('energy', 'torrent', 4, [
    [['recoil', 'Recoil Dodge', 'Dodging fires a blast opposite your movement, throwing you farther and knocking back nearby enemies.', (k) => k.onMove(['dodge'], (e) => {
      if (!k.cd('recoil', 0.8)) return; k.proc('recoil');
      const d = flat(e.dir.lengthSq() > 0.01 ? e.dir : k.fwd()), back = k.chest().addScaledVector(d, -1);
      F.impact(k.fx, back, E, 0.8, d.clone().negate()); F.distort(k.fx, back, 4, 0, 0.8, 0.4);
      k.aoe(back, 4.5, 10, { kb: 14, up: 4, dest: 5 });
      k.dash(d.multiplyScalar(30).setY(k.pl.onGround ? 0 : 2), 0.22, () => F.auraTick(k.fx, k.pos, E, 1));
    })],
     ['thrustJump', 'Thruster Jump', 'Fire energy downward to jump again in midair, blasting enemies beneath you.', (k) => {
       k.pl.locomotion.airJumps += 1 + (k.m > 0.5 ? 1 : 0); k.pl.locomotion.jumpSpeed *= 1.25;
       k.onMove(['jump'], () => {
         k.proc('thrustJump'); const g = k.ground(k.pos);
         k.fx.burst({ p: k.pos, n: 10, kind: P.plasma, c: E.mid, c2: E.deep, dir: v3(0, -1, 0), spread: 0.4, speed: [8, 16], size: 0.6, grow: 2.5, life: 0.4, drag: 3 });
         F.sparks(k.fx, k.pos, 20, 12, E, v3(0, -1, 0));
         if (k.pos.y - g.y < 8) { F.dust(k.fx, g, 6, 3); F.decal(k.fx, D.scorch, g, 2, E, 4); k.aoe(g, 4, 8, { kb: 10, up: 3, dest: 4 }); }
       });
     }]],
    [['torrentN', 'Energy Torrent', 'Unlocks Energy Torrent: hold to fire a continuous beam from both hands.', (k) => k.proc('torrentN'), { grants: 'energy.torrent' }],
     ['meteor', 'Comet Landing', 'Landing from a height releases a blast around you, and falls no longer hurt. Air attacks drive you down into a heavier blast.', (k) => {
       k.pl.locomotion.noFallDamage = true;
       k.on(k.ctx.events.on('player:landed', (ev) => {
         if (ev.speed < 14 && !S(k).diving) return;
         S(k).diving = false; k.proc('meteor');
         const p = clamp01(ev.speed / 40);
         boom(k, k.ground(ev.point).setY(ev.point.y + 0.3), (4 + p * 5) * k.sc(0.5), 12 + p * 25, { kb: 14, up: 8 });
       }));
       k.onMove(['airAttack'], () => {
         k.proc('meteor');
         if (k.pl.onGround || k.pos.y - F.floorAt(k.fx, k.pos) < 1) { boom(k, k.ground(k.pos).setY(k.pos.y + 0.3), 7 * k.sc(0.5), 28, { kb: 16, up: 9 }); return; }
         S(k).diving = true;
         const stop = k.dash(flat(k.fwd()).multiplyScalar(10).setY(-40), 1.2, () => {
           F.auraTick(k.fx, k.pos, E, 1);
           if (k.pos.y - F.floorAt(k.fx, k.pos) < 0.3) { stop(); k.ctx.events.emit('player:landed', { speed: 40, point: k.pos.clone() }); }
         }, () => { S(k).diving = false; });
       });
     }]],
    [['cutting', 'Cutting Beam', 'Energy Torrent passes through all enemies in its path and carves through walls.'],
     ['skate', 'Jet Sprint', 'While sprinting you ride jets of energy from your hands, moving much faster and ramming through enemies.', (k) => {
       k.pl.locomotion.sprintSpeed *= 1.6;
       k.onMove(['sprint'], () => {
         k.proc('skate');
         for (const h of ['handL', 'handR'] as const) k.fx.burst({ p: k.sock(h), n: 4, kind: P.plasma, c: E.mid, c2: E.deep, dir: k.fwd().negate(), spread: 0.2, speed: 10, size: 0.35, grow: 1.5, life: 0.3 });
         F.dust(k.fx, k.ground(k.pos), 1, 1.5);
         for (const f of k.foes(k.chest().addScaledVector(k.fwd(), 1.5), 2.5)) { k.hit(f, 10, { kb: 16, up: 6 }); F.impact(k.fx, center(f), E, 0.6); }
       });
     }]],
    [['refract', 'Refraction', 'Energy Torrent splits off its target into beams that strike up to three more enemies.'],
     ['thrust', 'Beam Thrust', 'Firing Energy Torrent in midair holds you aloft and pushes you backward.', null, { req: ['torrentN', 'meteor'] }]],
    [['molten', 'Superheated Ground', 'Where Energy Torrent touches the ground it leaves a glowing scar that burns enemies.']],
    [['ramp', 'Runaway Output', 'Energy Torrent lasts longer and grows wider and stronger the longer you hold it.', null, { capstone: true }]],
  ]),
  ...branch('energy', 'core', 6, [
    [['feedback', 'Reactive Discharge', 'When you are hit, your body discharges a pulse that throws back nearby attackers.', (k) => k.onHurt(() => {
      if (!k.cd('feedback', 4)) return; k.proc('feedback');
      boom(k, k.chest(), 5 * k.sc(0.5), 10, { kb: 16, up: 4, dest: 4, tags: ['aoe', 'proc'] });
    })],
     ['siphonKill', 'Reclaim', 'Defeating an enemy with energy returns a surge of energy to you.', (k) => k.onKill((e) => {
       k.proc('siphonKill'); k.energy(10); const c = center(e);
       F.tether(k.fx, () => k.chest(), () => c, E, 0.4, 0.3, 1);
     })]],
    [['aegis', 'Deflection Field', 'Projectiles that hit you are partly broken up by a skin of outward force.', (k) => k.guard((i) => {
      if (!i.tags?.includes('projectile') && !(i.source && i.source.position.distanceTo(k.pos) > 6)) return i;
      k.proc('aegis');
      if (k.cd('aegisFx', 0.3)) k.fx.shell('shield', { p: k.chest(), c: E.mid, c2: E.deep, s: 1.5, dur: 0.5, follow: () => k.chest(), update: (m, t) => (m.u.uT.value = 1 - t) });
      return { ...i, amount: i.amount * 0.5 };
    })],
     ['capacitor', 'Overcharge', 'Landing energy hits builds charge. At ten hits you overcharge for 8 seconds, hitting harder and moving faster.', (k) => k.onDealt(() => { if (k.cd('cap', 0.15)) addCharge(k, 1); })]],
    [['recoilJump', 'Recoil Launch', 'Firing Power Blast in midair launches you in the opposite direction.', null, { req: ['aegis', 'blastN'] }],
     ['flashbang', 'Blinding Flash', 'The flash of Explosive Blast blinds enemies caught in it.', null, { req: ['capacitor', 'burstN'] }]],
    [['vent', 'Pressure Vent', 'Ending Energy Torrent after a second detonates the point it was striking.', null, { req: ['recoilJump', 'torrentN'] }]],
    [['lastStand', 'Critical Mass', 'Dropping below 30% health vents a protective blast and wraps you in an absorbing field. Once every 45 seconds.', (k) => k.onHurt(() => {
      if (k.pl.health > k.pl.maxHealth * 0.3 || !k.pl.alive || !k.cd('lastStand', 45)) return;
      k.proc('lastStand'); k.buff('shield', 8, 40);
      boom(k, k.chest(), 9, 30, { kb: 25, up: 8, stun: 2, tags: ['aoe', 'proc'] });
      k.own(() => k.fx.shell('shield', { p: k.chest(), c: E.mid, c2: E.deep, s: 1.6, dur: 8, t: 0, follow: () => k.chest() }));
    })]],
    [['novaN', 'Nova', 'Unlocks Nova: gather all your energy and release it in a blast that devastates the block around you.', (k) => k.proc('novaN'), { grants: 'energy.nova' }]],
    [['supernova', 'Supernova', 'Nova lifts you into the air, sends out three widening shockwaves and leaves you overcharged.', null, { capstone: true }]],
  ]),
], {
  'energy.bolt': 'twin split ricochet focused barrage',
  'energy.blast': 'bunker compression railgun recoilJump',
  'energy.burst': 'cluster shrapnel flashbang',
  'energy.torrent': 'cutting refract thrust molten ramp vent',
  'energy.nova': 'supernova',
  melee: 'repulse crescent uppercut quake',
  throw: 'charged heave',
  jump: 'thrustJump meteor',
  dodge: 'recoil',
  sprint: 'skate',
  defense: 'feedback aegis lastStand',
  passive: 'juggle overload siphonKill capacitor',
});

function preview(ctx: GameContext, at: Vec3) {
  const f = getVfx(ctx), o = stage(ctx, at);
  const src = o(-4, 1.6, 0), dst = o(3, 0.6, -0.5);
  f.freeRun++;
  let shots: F.OrbHandle[] = [];
  const cycle = () => {
    for (let i = 0; i < 4; i++) f.after(i * 0.3, () => {
      const a = o(-4, 1.6, i % 2 ? 0.3 : -0.3), b = dst.clone().add(v3(0, 0.8, rnd(-0.5, 0.5)));
      const s = F.orb(f, a, 0.25, E, 0.6); shots.push(s); F.flare(f, a, 1.5, E, 0.15);
      f.fx(0.25, (t) => s.pos.lerpVectors(a, b, t), () => { s.kill(); F.impact(f, b, E, 0.7); });
    });
    f.after(1.6, () => {
      const b = dst.clone().setY(dst.y + 0.8);
      f.fx(1.8, (t) => { F.drawBeam(f, src, b, 0.6 * easeOut(t * 6) * (1 - clamp01((t - 0.85) / 0.15)), E, 0.8); F.sparks(f, b, 2, 10, E, v3(-1, 0.3, 0)); });
      F.light(f, b, E, 2, 1.8);
    });
    f.after(3.8, () => {
      const s = F.orb(f, src, 0.2, E, 1, { light: true }); shots.push(s);
      f.fx(1.2, (t) => { s.setScale(0.2 + t * 0.6); F.chargeTick(f, src, E, t); }, () => {
        f.withTag('preview', () => f.fx(0.3, (t) => s.pos.lerpVectors(src, dst, t), () => { s.kill(); f.withTag('preview', () => F.explosion(f, dst, 4, E, 0.8)); }));
      });
    });
  };
  let dead = false;
  f.withTag('preview', () => { cycle(); let n = 7; f.fx(Infinity, (_t, _dt, age) => { if (age > n && !dead) { n += 7; shots = []; cycle(); } }); });
  return () => { dead = true; f.clear('preview'); shots.forEach((s) => s.kill()); f.clear('preview'); f.freeRun--; };
}

export const energy: PowerDef = {
  id: 'energy', name: 'Energy Blast', tagline: 'Concussive force, fired from your own hands.',
  description: 'Your body generates raw concussive energy. Fire it as bolts, beams and blasts that hurl enemies across the street, and ride the recoil through the air. Your melee strikes discharge energy on contact.',
  color: '#3d8cff', color2: '#ffb070', damageType: 'energy',
  icon: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l2.5 2.5M16.5 16.5 19 19M19 5l-2.5 2.5M7.5 16.5 5 19"/>'),
  branches: [
    { id: 'bolts', name: 'Barrage', description: 'Rapid bolts and strikes that project force.' },
    { id: 'concussion', name: 'Demolition', description: 'Charged blasts and explosions that wreck the street.' },
    { id: 'torrent', name: 'Propulsion', description: 'Sustained beams and recoil-driven movement.' },
    { id: 'core', name: 'Reactor', description: 'Stored energy, defensive discharge and Nova.' },
  ],
  baseAbility: 'energy.bolt',
  abilities: [boltAb, blastAb, burstAb, torrentAb, novaAb],
  talents: T.talents,
  install(rt) {
    const k = makeK(rt, E, 'energy', 'energy');
    k.kit({
      id: 'core',
      stats: (s) => { s.meleeType = 'energy'; s.meleeKnockback *= 1.5 + k.m; s.meleeDamage *= 1.2; s.meleeDestruction = Math.max(s.meleeDestruction, 4 + k.m * 16); },
      before: (e) => { if (e.damage && ['punch', 'kick', 'finisher', 'airAttack', 'sprintAttack'].includes(e.move)) { e.damage.type = 'energy'; e.damage.powerId = 'energy'; } },
    });
    k.onMove('melee', (e) => {
      const big = e.move === 'finisher';
      for (const t of e.targets) { F.impact(k.fx, center(t), pal(k), (big ? 0.9 : 0.4) + k.m * 0.4, e.dir); if (!isBig(t)) t.applyImpulse(flat(e.dir).multiplyScalar(big ? 10 : 3)); }
      if (!e.targets.length) F.sparks(k.fx, k.sock('handR'), 5, 6, E, e.dir);
      if (big && e.targets.length) k.aoe(center(e.targets[0]), 3 * k.sc(0.8), 6, { kb: 10, up: 3, tags: ['aoe', 'proc'] });
    });
    if (k.m > 0.15) k.every(Infinity, 0.25 - k.m * 0.17, () => F.auraTick(k.fx, k.pos, pal(k), k.m));
    T.install(k);
  },

  preview, previewDistance: 15, previewHeight: 2.2,
};
