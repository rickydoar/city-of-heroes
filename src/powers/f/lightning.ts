import type { Entity, GameContext, PowerDef, Prop, Vec3 } from '@/contracts';
import { Kit, ability, buildTree, icon, type Tal } from './core';
import { V, col as toCol, rnd } from './vfx/fx';
import { openPreview } from './vfx/preview';
import { FIRE, VOLT, aura, beamFx, chargeUp, explosion, nova, orb, shockField, skyStrike, stormCloud, zapImpact, type Orb, type Palette } from './vfx/effects';

const I = {
  bolt: 'M13 2 4 14h7l-1 8 10-13h-7z',
  ball: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM12 1v3M12 20v3M1 12h3M20 12h3M4 4l2 2M18 18l2 2M20 4l-2 2M6 18l-2 2',
  coil: 'M12 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 9v12M7 21h10M9 12h6M8 16h8M5 4 3 6l2 1M19 4l2 2-2 1',
  lance: 'M3 21 21 3M21 3h-7M21 3v7M8 12l-3-1 4-4M12 16l1 3 4-4',
  storm: 'M7 15a5 5 0 1 1 1-10 6 6 0 0 1 11 3 4 4 0 0 1-1 7M12 11l-3 6h4l-2 6',
  fist: 'M7 11V7a2 2 0 0 1 4 0v3-4a2 2 0 0 1 4 0v4-2a2 2 0 0 1 4 0v6a7 7 0 0 1-7 7h-1a6 6 0 0 1-6-6v-3a2 2 0 0 1 2-1zM13 12l-2 3h3l-2 3',
  wave: 'M2 16c3-3 5 3 8 0s5 3 8 0 3 0 4 0M2 21c3-3 5 3 8 0s5 3 8 0M13 2l-4 6h5l-3 5',
};
const RED: Palette = { main: 0xa58cff, hot: 0xf0ecff, deep: 0x6c5cc8, smoke: 0x3b3a40 };
const pal = (k: Kit): Palette => (k.s.avatar ? RED : VOLT);
const isMetal = (p: Prop) => p.surface === 'metal';
const metalNear = (k: Kit, p: Vec3, r: number) => k.ctx.props.query(p, r).filter((q) => isMetal(q) && !q.held);
const inWater = (k: Kit, p: Vec3) => k.ctx.world.isWater(p.x, p.z) && p.y - k.ctx.world.seaLevel < 4;

// ---------- shared behaviors
function arc(k: Kit, a: Vec3, b: Vec3, w = 1) {
  const P = pal(k), s = w * k.L(0.8, 1.5);
  k.fx.bolt(a, b, { color: P.main, width: 0.3 * s, life: 0.2 + 0.1 * w, branches: Math.round(2 + 4 * k.m * w), jag: 0.1 });
  if (k.m > 0.4 && w >= 1) k.fx.bolt(a, b, { color: P.deep, width: 0.15 * s, life: 0.15, branches: 2, jag: 0.16 });
}
function zap(k: Kit, e: Entity, base: number, from?: Vec3, w = 0.6) {
  const c = k.chest(e);
  if (from) arc(k, from, c, w);
  zapImpact(k.fx, c, 0.5 * w + 0.3, pal(k));
  return k.hit(e, base, { status: ['shock', 0.4] });
}
function chain(k: Kit, first: Entity, jumps: number, base: number, range = 12, onEach?: (e: Entity, i: number) => void, falloff = 1) {
  const seen = new Set<Entity>([first]); let cur = first;
  const list: Entity[] = [];
  for (let i = 0; i < jumps; i++) {
    const n = k.nearest(cur.position, range, seen); if (!n) break;
    seen.add(n); list.push(n);
    const from = k.chest(cur);
    k.after(0.06 * (i + 1), () => { zap(k, n, base * falloff ** i, from, 0.8); onEach?.(n, i); });
    cur = n;
  }
  return list;
}
function field(k: Kit, g: Vec3, r: number, dur: number, dps = 6) {
  const fields: { stop(): void }[] = (k.s.fields ??= []);
  if (fields.length > 6) fields.shift()!.stop();
  const f = k.own(shockField(k.fx, g, r, dur, pal(k))); fields.push(f);
  const stop = k.every(0.5, dur, () => { k.dot(g, r, dps / 2, { status: ['slow', 0.7, 0.4] }); });
  k.after(dur, () => { const i = fields.indexOf(f); if (i >= 0) fields.splice(i, 1); });
  return () => { f.stop(); stop(); };
}
function strike(k: Kit, g: Vec3, s: number, base: number, o: { id?: string; destr?: number; height?: number } = {}) {
  skyStrike(k.fx, g, s, pal(k), o.height ?? 70);
  const r = 2.5 + s * 2;
  const hits = k.aoe(g, r, base, { id: o.id, kb: 6 + s * 2, up: 4 + s, destr: o.destr ?? 6 + s * 8, status: ['shock', 0.8], tags: o.id ? ['aoe'] : ['proc', 'aoe'] });
  conduct(k, g, s);
  k.fire('strike', g, s, hits);
  return hits;
}

/** Innate world interaction: current runs through water and jumps between metal. */
function conduct(k: Kit, p: Vec3, s = 1) {
  if (!k.cd('conduct', 0.25)) return;
  const P = pal(k);
  if (inWater(k, p)) {
    const g = V(p.x, k.ctx.world.seaLevel, p.z);
    const big = k.use('riptide');
    const r = (big ? 16 : 8) + s * 3;
    field(k, g, r, big ? 4 : 1.2, big ? 10 : 6);
    for (const e of k.foes(g, r)) { k.hit(e, 5 * s, { status: ['shock', big ? 1.5 : 0.6] }); arc(k, g, k.chest(e), 0.6); }
    k.fx.burst(g, { kind: 'spark', count: 30, color: 0xbfe8ff, speed: [6, 14], up: 1.5, gravity: 18, life: 1, size: 0.06, intensity: 1.5 });
    k.ctx.destruction.debris(g, 'water', 20, 10);
    if (big) for (let i = 0; i < 5; i++) k.after(i * 0.15, () => {
      const q = V(g.x + rnd(-r, r) * 0.7, g.y, g.z + rnd(-r, r) * 0.7);
      if (inWater(k, q)) k.fx.burst(q, { kind: 'smoke', count: 3, color: 0x8c9298, speed: 4, up: 1.5, life: 2.5, size: 1.5, size1: 3, intensity: 1, alpha: 0.2 });
      k.aoe(q, 4, 8, { up: 4, destr: 0, tags: ['proc'] });
    });
  }
  const relay = k.has('relay');
  const metal = metalNear(k, p, relay ? 16 : 6).slice(0, relay ? 6 : 2);
  if (metal.length && relay) k.log('relay');
  let from = p.clone();
  const struck = new Set<Entity>(); // each enemy takes one arc per discharge, however much metal is around
  metal.forEach((m, i) => {
    const a = from; from = m.position.clone();
    k.after(i * 0.07, () => {
      arc(k, a, m.position, 0.7);
      k.fx.crackle(m.position, m.radius * 1.2, 0.8, P.main, 18);
      k.fx.sparks(m.position, P.hot, 10, 8);
      let n = relay ? 3 : 1;
      for (const e of k.near(m.position, relay ? 10 : 5, 8)) { if (n <= 0) break; if (struck.has(e)) continue; struck.add(e); n--; zap(k, e, relay ? 8 : 4, m.position); }
      k.fire('metal', m);
    });
  });
  if (k.has('livewire')) {
    const road = k.ctx.world.roadsNear(p, 10).find((r) => r.kind === 'cablecar' || r.kind === 'rail');
    if (road && road.points.length > 1 && k.cd('livewire', 1.5)) {
      k.log('livewire');
      let bi = 0, bd = Infinity;
      for (let i = 0; i < road.points.length - 1; i++) { const d = road.points[i].distanceToSquared(p); if (d < bd) { bd = d; bi = i; } }
      const A = road.points[bi], B = road.points[bi + 1];
      const dir = V().subVectors(B, A).setY(0).normalize();
      const c = A.clone().addScaledVector(dir, V().subVectors(p, A).dot(dir));
      const railed = new Set<Entity>();
      for (const sgn of [1, -1]) for (let i = 0; i < 10; i++) k.after(i * 0.06, () => {
        const q0 = k.ground(c.clone().addScaledVector(dir, sgn * i * 5)), q1 = k.ground(c.clone().addScaledVector(dir, sgn * (i + 1) * 5));
        q0.y += 0.2; q1.y += 0.2;
        k.fx.bolt(q0, q1, { color: P.main, width: 0.5, life: 0.6, flat: true, jag: 0.08 });
        k.fx.sparks(q1, P.hot, 8, 10);
        for (const e of k.foes(q1, 5)) if (!railed.has(e)) { railed.add(e); zap(k, e, 16, q1); }
      });
    }
  }
}

// ---------- Charged Bolts
function fireBolt(k: Kit, from: Vec3, to: Vec3, target: Entity | null, base: number, main: boolean) {
  const P = pal(k);
  arc(k, from, to, main ? 1 : 0.6);
  k.fx.flash(from, P.main, 0.7, 0.12, 3);
  const g = k.floor(to.x, to.z, to.y + 1);
  zapImpact(k.fx, to, main ? k.L(0.7, 1.6) : 0.6, P, g);
  if (target) {
    k.hit(target, base, { id: 'lightning.bolt', tags: main ? ['projectile'] : ['proc'], kb: 2, status: ['shock', 0.25] });
    k.energy(main ? 3 : 0);
  }
  k.impact(to, k.L(1, 2.5), k.L(3, 10));
  if (main) { conduct(k, to, 1); k.fire('bolt', to, target, from); }
}
const bolt = ability('lightning', {
  id: 'bolt', name: 'Charged Bolts', desc: 'Hurl a bolt of lightning. Each hit restores energy. Current spreads through water and leaps to nearby metal.',
  icon: I.bolt, cd: 0.45, cost: 0, range: 70, slot: 'secondary',
  cast: (k) => {
    k.s.hand = !k.s.hand; k.anim(k.s.hand ? 'castOne' : 'castForward', 0.3);
    const a = k.aim(70); let t = a.entity ?? k.nearest(a.point, 3);
    if (!t) {
      // Current finds a nearby enemy the crosshair only just missed.
      const ray = k.p.aimRay(), o = k.chest();
      t = k.near(o, 14, 4).find((e) => k.chest(e).sub(o).normalize().dot(ray.dir) > 0.85) ?? null;
    }
    const from = k.sock(k.s.hand ? 'handR' : 'handL');
    k.s.shots = (k.s.shots ?? 0) + 1;
    fireBolt(k, from, t ? k.chest(t) : a.point, t, 11, true);
    k.fx.sound('electric.zap', from, 0.6, rnd(0.9, 1.2));
    k.fx.shake(k.L(0.05, 0.15), 0.1);
  },
});

// ---------- Ball Lightning
interface Ball { o: Orb; r: number; alive: boolean }
function spawnBall(k: Kit, from: Vec3, dir: Vec3, r: number, dur: number, main: boolean) {
  const P = pal(k);
  const o = k.own(orb(k.fx, from, r, P, 'plasma'));
  const b: Ball = { o, r, alive: true };
  const balls: Ball[] = (k.s.balls ??= []); balls.push(b);
  const reach = 5 + r * 4; let tick = 0; const vel = dir.clone().setY(dir.y * 0.3).normalize();
  const end = () => {
    if (!b.alive) return; b.alive = false; o.stop(); balls.splice(balls.indexOf(b), 1);
    const p = o.pos.clone(), g = k.floor(p.x, p.z, p.y);
    explosion(k.fx, p, 2.5 + r * 3, P, g);
    k.aoe(p, 4 + r * 3, main ? 18 : 10, { id: 'lightning.ball', kb: 10, up: 5, destr: 10 + r * 10, tags: ['aoe'], status: ['shock', 1] });
    k.fx.shake(0.3, 0.3); conduct(k, p, 1.5);
    k.fire('ballEnd', p, b, main);
  };
  k.run((dt, t) => {
    if (!b.alive) return false;
    const near = k.nearest(o.pos, reach);
    let sp = near ? 3 : 11;
    if (k.s.steer?.(b, vel, dt)) sp = 9;
    o.pos.addScaledVector(vel, sp * dt);
    const g = k.floor(o.pos.x, o.pos.z, o.pos.y + 1);
    o.pos.y += (g + 1.2 + r - o.pos.y) * Math.min(1, dt * 3) ;
    if (Math.random() < dt * 10) k.fx.bolt(o.pos, V(o.pos.x + rnd(-2, 2), g, o.pos.z + rnd(-2, 2)), { color: P.main, width: 0.1, life: 0.1 });
    k.fire('ballTick', b, dt, reach);
    if ((tick -= dt) <= 0) {
      tick = 0.35;
      for (const e of k.near(o.pos, reach, 3 + Math.round(k.m * 3))) { arc(k, o.pos, k.chest(e), 0.6); k.hit(e, main ? 4 : 2.5, { id: 'lightning.ball', tags: ['aoe'], status: ['shock', 0.3] }); }
    }
    if (t > dur || k.ctx.world.raycast(o.pos, vel, r + 0.3)) { end(); return false; }
  });
  return b;
}
const ball = ability('lightning', {
  id: 'ball', name: 'Ball Lightning', desc: 'Push out a slow ball of plasma that shocks everything it drifts past, then bursts.',
  icon: I.ball, cd: 8, cost: 20, range: 40, slot: 'slot1', anim: 'castTwo',
  cast: (k) => {
    const from = k.chest().addScaledVector(k.fwd(), 1.2);
    const dir = k.aimDir(from, 40);
    const b = spawnBall(k, from, dir, k.L(0.5, 1.3), 4, true);
    k.fx.sound('electric.charge', from);
    k.fire('ball', b, dir);
  },
});

// ---------- Tesla Coil
interface Coil { p: Vec3; top: Vec3; alive: boolean; stop(): void }
function spawnCoil(k: Kit, g: Vec3, dur: number) {
  const P = pal(k);
  const coils: Coil[] = (k.s.coils ??= []);
  const max = k.has('grid') ? 3 : 1;
  while (coils.length >= max) coils[0].stop();
  // Charge a real metal object if one is near; otherwise charge the ground itself.
  const cands = metalNear(k, g, 8);
  // Fixed street furniture makes the steadiest conductor.
  const host = cands.find((m) => m.anchored) ?? cands[0];
  if (host) g = k.ground(host.position);
  const h = host ? Math.max(1.5, host.position.y - g.y + Math.min(host.radius, 2.5)) : 1.2;
  const top = V(g.x, g.y + h, g.z);
  const parts: { stop(...a: any[]): void }[] = [];
  arc(k, k.sock('handR'), top, 1.6);
  parts.push(k.fx.decal('electric', g, k.L(4, 7), { color: P.main, life: dur, power: 1.4 }));
  parts.push(k.fx.decal('scorch', g, 3, { color: P.main, life: dur + 4 }));
  const l = k.fx.light(top, P.main, 1.5, 18, Infinity); if (l) parts.push({ stop: () => l.release() });
  const c: Coil = { p: g.clone(), top, alive: true, stop: () => { if (!c.alive) return; c.alive = false; parts.forEach((x) => x.stop(0.3)); coils.splice(coils.indexOf(c), 1); } };
  coils.push(c); k.own(c);
  zapImpact(k.fx, top, 1.5, P); k.fx.rubble(g, 8, 8); k.fx.dust(g, 3, 8);
  k.fx.crackle(() => (c.alive ? top : null), 1.3, dur, P.main, 30, 0.1);
  k.run((dt) => {
    if (!c.alive) return false;
    for (let i = k.fx.n(dt * 40); i > 0; i--) { const a = rnd(0, 6.28), d = rnd(1.5, 5); k.fx.bolt(top, V(g.x + Math.cos(a) * d, g.y, g.z + Math.sin(a) * d), { color: P.main, width: 0.2, life: 0.15, jag: 0.25 }); }
    k.fx.emit({ kind: 'glow', p: top, life: Math.max(0.034, dt * 1.01), size: rnd(1.5, 2.5), color: toCol(P.main), intensity: 1.5 });
    if (Math.random() < dt * 8) k.fx.sparks(top, 0xffc890, 5, 8);
    if (l) l.intensity = rnd(0.6, 2.2);
  });
  k.aoe(g, 4, 10, { id: 'lightning.coil', kb: 8, destr: 8 });
  const range = k.L(14, 24);
  k.every(0.6, dur, (i) => {
    if (!c.alive) return false;
    for (const e of k.near(top, range, 2 + Math.round(k.m * 2))) { arc(k, top, k.chest(e), 0.8); zapImpact(k.fx, k.chest(e), 0.6, P); k.hit(e, 5, { id: 'lightning.coil', tags: ['aoe'], status: ['shock', 0.3] }); }
    k.fx.sound('electric.zap', top, 0.4, 0.8);
    k.fire('coilTick', c, i, range);
  });
  k.after(dur, () => { if (c.alive) { k.fire('coilEnd', c); c.stop(); } });
  k.fire('coil', c);
  return c;
}
const coil = ability('lightning', {
  id: 'coil', name: 'Overcharge', desc: 'Pump current into a car, lamppost or patch of ground. For 10 seconds it keeps arcing into nearby enemies.',
  icon: I.coil, cd: 14, cost: 25, range: 35, slot: 'slot2', anim: 'castGround',
  cast: (k) => { spawnCoil(k, k.aimGround(35), 10); k.fx.sound('electric.charge', k.pos); },
});

// ---------- Voltaic Lance
const lance = ability('lightning', {
  id: 'lance', name: 'Voltaic Lance', desc: 'Hold to build up charge in your hands, then release one concentrated bolt that passes through enemies and blasts through walls.',
  icon: I.lance, cd: 10, cost: 25, range: 120, slot: 'slot3', anim: 'castForward', kind: 'charge', maxCharge: 1, maxDur: 4,
  cast: (k) => {
    const P = pal(k);
    k.s.lanceFx = k.own(chargeUp(k.fx, () => k.sock('handR'), 2.5, 1.5, P));
    k.s.lanceCrackle = k.fx.crackle(() => k.sock('handR'), 1.2, 3, P.main, 30);
    k.cleanup(k.s.lanceCrackle);
    k.fx.sound('charge', k.pos);
  },
  hold: (k, _dt, t) => { k.p.faceAim(); if (t > 1.2 && k.cd('lanceFull', 0.3)) k.fx.emit({ kind: 'ring', p: k.sock('handR'), life: 0.3, size: 0.5, size1: 2.5, color: toCol(pal(k).hot), intensity: 3 }); },
  end: (k, t) => {
    k.s.lanceFx?.stop(0.05); k.s.lanceCrackle?.();
    fireLance(k, Math.min(1, 0.35 + t / 1.5), 1);
  },
});
function fireLance(k: Kit, c: number, mult: number) {
  const P = pal(k);
  const from = k.sock('handR'); const dir = k.aimDir(from, 120);
  const len = 60 + 60 * c; const to = from.clone().addScaledVector(dir, len);
  const w = (0.25 + 0.5 * c) * k.L(0.8, 1.8) * mult;
  const b = k.own(beamFx(k.fx, from, to, w, P, true)); k.after(0.35 + 0.3 * c, () => b.stop());
  for (let i = 2; i < 6; i++) k.fx.distort(from.clone().addScaledVector(dir, i * i * 1.5), w * 4, 0.4, 0.5);
  k.fx.bolt(from, to, { color: P.hot, width: w * 0.8, life: 0.4, jag: 0.025, branches: 6, intensity: 3 });
  const hits = k.line(from, to, 1 + w * 2.5);
  for (const e of hits) { k.hit(e, 55 * c * mult, { id: 'lightning.lance', tags: ['projectile'], kb: 14, up: 3, status: ['stun', 1] }); zapImpact(k.fx, k.chest(e), 1, P); }
  // bore through the world along the path
  let o = from.clone(), rem = len;
  for (let i = 0; i < 4 && rem > 1; i++) {
    const h = k.ctx.world.raycast(o, dir, rem); if (!h) break;
    k.impact(h.point, 2 + w * 4, (15 + 30 * c) * mult, dir);
    explosion(k.fx, h.point, 2 + w * 2, FIRE, k.floor(h.point.x, h.point.z, h.point.y + 0.5));
    conduct(k, h.point, 2);
    if (h.normal.y > 0.7) break;
    o = h.point.clone().addScaledVector(dir, 4); rem -= h.dist + 4;
  }
  for (let i = 1; i <= 3; i++) { const q = from.clone().addScaledVector(dir, i * 10 * c); const g = k.ground(q); if (q.y - g.y < 6) { k.impact(g, 3, 12 * c * mult, dir); k.fx.dust(g, 4, 5); } }
  k.fx.shake(0.5 * c, 0.4); k.fx.sfx?.hitStop(0.06); k.fx.sfx?.chromatic(0.4 * c, 0.3); k.ctx.cam.fovKick(4 * c, 0.3);
  k.fx.sound('explosion.small', from, 1, 1.4); k.fx.sound('thunder', from, 0.8, 1.3);
  k.fire('lance', from, to, hits, c, mult);
}

// ---------- Thunderstorm
const storm = ability('lightning', {
  id: 'storm', name: 'Thunderstorm', desc: 'Pour charge into the sky until a thunderhead forms. For several seconds lightning strikes the enemies beneath it.',
  icon: I.storm, cd: 60, cost: 60, range: 80, slot: 'slot4', anim: 'castUp',
  cast: (k) => {
    const P = pal(k); const c = k.aimGround(80); const r = k.L(18, 40), dur = k.L(8, 12), H = k.L(35, 55);
    const cc = V(c.x, c.y + H, c.z);
    const cloud = k.own(stormCloud(k.fx, cc, r * 1.2, dur + 1, P, c));
    k.weather({ storm: 0.85, overcast: 0.8 }, dur);
    arc(k, k.sock('handR'), cc, 2);
    k.fx.sfx?.flash(P.hot, 0.4, 0.5); k.fx.shake(0.4, 1);
    k.s.storm = { c, r, cc, cloud };
    const rain = toCol(0x8fa8c8);
    k.run((dt, t) => {
      if (t > dur) { k.fire('stormEnd', c, r); k.s.storm = null; return false; }
      for (let i = k.fx.n(dt * 500); i > 0; i--) { const a = rnd(0, 6.28), d = Math.sqrt(Math.random()) * r; k.fx.emit({ kind: 'streak', p: V(c.x + Math.cos(a) * d, c.y + rnd(15, 30), c.z + Math.sin(a) * d), v: V(2, -45, 0), life: 0.45, size: 0.025, size1: 1, color: rain, intensity: 0.8 }); }
      k.fire('stormTick', c, r, dt);
    });
    k.after(0.8, () => k.every(k.L(0.55, 0.28), dur - 1, (i) => {
      const foes = k.foes(c, r);
      const e = foes.length && i % 3 !== 2 ? foes[Math.floor(k.ctx.rand() * foes.length)] : null;
      const a = rnd(0, 6.28), d = Math.sqrt(Math.random()) * r;
      const g = e ? k.ground(e.position) : k.ground(V(c.x + Math.cos(a) * d, c.y + 5, c.z + Math.sin(a) * d));
      cloud.flashAt(g);
      strike(k, g, k.L(1.2, 2.4), 24, { id: 'lightning.storm', height: H, destr: k.L(15, 35) });
      if (e && e.position.y - g.y > 4) k.hit(e, 24, { id: 'lightning.storm', tags: ['antiAir', 'ultimate'] });
      k.fx.shake(0.25, 0.25);
      if (i % 4 === 0) k.fx.sfx?.flash(P.main, 0.15, 0.2);
    }));
  },
});

// ---------- Talents
const ARC: Tal[] = [
  { id: 'chain', name: 'Chain Lightning', tier: 0, desc: 'Charged Bolts arc onward to three more enemies, weakening with each jump.',
    on: (k) => k.hook('bolt', (_p: Vec3, t: Entity | null) => { if (t && chain(k, t, 3 + (k.s.avatar ? 3 : 0), 6, 14, (e, i) => k.fire('chain', e, i, t), 0.8).length) k.log('chain'); }) },
  { id: 'fork', name: 'Forked Lightning', tier: 0, desc: 'Each bolt splits in flight, striking two additional enemies near your target.',
    on: (k) => k.hook('bolt', (p: Vec3, t: Entity | null, from: Vec3) => {
      const mid = from.clone().lerp(p, 0.4); const skip = new Set<Entity>(t ? [t] : []);
      for (const e of k.near(p, 14, 3)) { if (skip.has(e) || skip.size > (t ? 2 : 1)) continue; skip.add(e); k.log('fork'); fireBolt(k, mid, k.chest(e), e, 4, false); }
    }) },
  { id: 'static', name: 'Static Buildup', tier: 1, req: ['chain'], desc: 'Your hits stack static on enemies. At four stacks they discharge in a stunning blast.',
    on: (k) => { const st = new Map<Entity, number>(); k.onHit((e) => {
      const n = (st.get(e) ?? 0) + 1; st.set(e, n);
      if (n < 4) return; st.delete(e); k.log('static');
      const c = k.chest(e); k.fx.distort(c, 6, 0.8, 0.5); zapImpact(k.fx, c, 2, pal(k));
      k.aoe(c, 6, 14, { tags: ['proc'], status: ['stun', 1.2], kb: 6 });
    }); } },
  { id: 'skyhook', name: 'Grounding Arc', tier: 1, req: ['fork'], desc: 'Current through a flying enemy arcs to the ground, paralyzing it so it falls.',
    on: (k) => k.onHit((e) => {
      const g = k.ground(e.position); if (!(e.tags.has('flying') || e.position.y - g.y > 3) || !k.cd('hook' + e.id, 4)) return;
      k.log('skyhook'); k.own(k.fx.bolt(k.chest(e), g, { color: pal(k).main, width: 0.4, life: 1, follow: () => [k.chest(e), g] }));
      k.status(e, 'stun', 2); e.applyImpulse(V(0, -30, 0));
      k.run((dt, t) => { if (t > 0.6 || !e.alive) { zapImpact(k.fx, k.chest(e), 1.5, pal(k), g.y); k.hit(e, 12); return false; } if (!k.heavy(e)) e.position.y = Math.max(g.y, e.position.y - 25 * dt); });
    }) },
  { id: 'lance', name: 'Voltaic Lance', tier: 2, grants: 'lance', icon: I.lance, desc: 'Unlocks Voltaic Lance: build up charge and release a single piercing bolt.' },
  { id: 'feedback', name: 'Return Stroke', tier: 2, req: ['static'], desc: 'Chained current surges back into the first target, and each jump feeds energy back to you.',
    on: (k) => k.hook('chain', (e: Entity, i: number, first: Entity) => { k.energy(2); if (i >= 1 && k.cd('fb', 0.3)) { k.log('feedback'); k.after(0.15, () => zap(k, first, 8, k.chest(e), 1.2)); } }) },
  { id: 'ricochet', name: 'Rebound', tier: 3, req: ['fork'], desc: 'Bolts that strike the world ricochet off the surface into the nearest enemy.',
    on: (k) => k.hook('bolt', (p: Vec3, t: Entity | null) => { if (t) return; const e = k.nearest(p, 30); if (!e) return; k.log('ricochet'); k.after(0.08, () => fireBolt(k, p, k.chest(e), e, 12, false)); }) },
  { id: 'aftershock', name: 'Ionized Wake', tier: 3, req: ['lance'], desc: 'The air along a Voltaic Lance stays ionized for four seconds and shocks anything that crosses it.',
    on: (k) => k.hook('lance', (a: Vec3, b: Vec3) => {
      k.log('aftershock'); const end = a.clone().lerp(b, 0.5);
      k.own(k.fx.bolt(a, end, { color: pal(k).deep, width: 0.25, life: 4, jag: 0.02, restrike: 0.12, intensity: 1.5, branches: 1 }));
      k.every(0.5, 4, () => { for (const e of k.line(a, end, 3)) k.hit(e, 5, { tags: ['dot'], status: ['shock', 0.4] }); });
    }) },
  { id: 'overload', name: 'Overload Cascade', tier: 4, req: ['feedback'], desc: 'When you kill an enemy, the charge left in its body discharges into up to four others nearby.',
    on: (k) => k.onKill((e) => {
      if (!k.cd('cascade', 0.2)) return; k.log('overload'); const c = k.chest(e);
      explosion(k.fx, c, 2.5, pal(k), e.position.y);
      k.near(c, 20, 4).forEach((n, i) => k.after(0.05 + i * 0.06, () => zap(k, n, 12, c, 1)));
    }) },
  { id: 'judgement', name: 'Gigavolt', tier: 6, cap: true, req: ['overload', 'aftershock'], desc: 'Every fifth bolt draws a massive lightning strike onto the same spot. A fully charged Lance draws an even larger one that can blast a huge hole in a building.',
    on: (k) => {
      k.hook('bolt', (p: Vec3) => { if (k.s.shots % 5 === 0) { k.log('judgement'); strike(k, k.ground(p), 3.5, 45, { destr: 45 }); k.fx.shake(0.6, 0.5); k.fx.sfx?.flash(pal(k).hot, 0.3, 0.3); } });
      k.hook('lance', (_a: Vec3, _b: Vec3, hits: Entity[], c: number) => { if (c < 0.9) return; k.log('judgement'); const g = k.ground(hits[0]?.position ?? k.aimGround(80)); k.after(0.4, () => { strike(k, g, 5, 70, { destr: 70, height: 120 }); k.fx.shake(0.9, 0.8); }); });
    } },
];

const STORM: Tal[] = [
  { id: 'ball', name: 'Ball Lightning', tier: 0, grants: 'ball', icon: I.ball, desc: 'Unlocks Ball Lightning, a roaming plasma sphere.' },
  { id: 'staticCling', name: 'Discharge Finisher', tier: 0, desc: 'The last hit of your melee combo dumps a heavy discharge through the target into every enemy behind it.',
    on: (k) => k.move('staticCling', 'finisher', (e) => {
      k.log('staticCling'); const o = k.chest(); const d = e.dir.clone().setY(0).normalize(); const r = k.L(8, 16);
      for (let i = -2; i <= 2; i++) { const dd = d.clone().applyAxisAngle(V(0, 1, 0), i * 0.22); arc(k, o, o.clone().addScaledVector(dd, r * rnd(0.7, 1)), 0.7); }
      k.fx.distort(o.clone().addScaledVector(d, 2), 4, 0.6, 0.4);
      k.ctx.combat.cone(o, d, r, 0.6, { ...k.info(14), knockback: d.clone().multiplyScalar(8).setY(2) }).forEach((t) => { k.status(t, 'stun', 1); zapImpact(k.fx, k.chest(t), 0.8, pal(k)); });
      k.impact(o.clone().addScaledVector(d, r * 0.6), 4, 12, d); k.fx.sound('thunder', o, 0.7, 1.4); k.fx.shake(0.3);
    }) },
  { id: 'seeker', name: 'Steered Plasma', tier: 1, req: ['ball'], desc: 'You keep hold of the field around your Ball Lightning and steer it toward enemies or wherever you aim.',
    on: (k) => { k.s.steer = (b: Ball, vel: Vec3, dt: number) => { const e = k.nearest(b.o.pos, 30); const goal = e ? k.chest(e) : k.aim(60).point; const want = goal.sub(b.o.pos).setY(0); if (want.lengthSq() < 4) return false; vel.lerp(want.normalize(), Math.min(1, dt * 4)).normalize(); k.log('seeker'); return !e || e.position.distanceTo(b.o.pos) > 6; }; } },
  { id: 'magnet', name: 'Locking Current', tier: 2, req: ['ball'], desc: 'Ball Lightning holds a continuous arc on nearby enemies, locking their muscles so they cannot move.',
    on: (k) => {
      k.hook('ball', (b: Ball) => { for (let i = 0; i < 3; i++) { let tgt: Entity | undefined; k.own(k.fx.bolt(b.o.pos, b.o.pos, { color: pal(k).main, width: 0.18, life: 6, follow: () => { if (!b.alive) return null; if (!tgt?.alive || Math.random() < 0.02) tgt = k.near(b.o.pos, 10, 3)[i]; return tgt ? [b.o.pos, k.chest(tgt)] : [b.o.pos, b.o.pos]; } })); } });
      k.hook('ballTick', (b: Ball, _dt: number, reach: number) => { if (!k.cd('lock', 0.4)) return; for (const e of k.near(b.o.pos, reach, 3)) { k.log('magnet'); if (!k.heavy(e)) k.status(e, 'stun', 0.6); } });
    } },
  { id: 'squall', name: 'Stray Discharge', tier: 2, req: ['staticCling'], desc: 'Excess charge builds on your skin in a fight and jumps to a nearby enemy every few seconds.',
    on: (k) => k.every(2.5, Infinity, () => { const e = k.nearest(k.pos, 18); if (!e) return; k.log('squall'); zap(k, e, 12, k.chest(), 1.2); k.impact(e.position, 2, 6); }, false) },
  { id: 'storm', name: 'Thunderstorm', tier: 3, grants: 'storm', icon: I.storm, desc: 'Unlocks Thunderstorm: charge the sky so lightning strikes enemies across a wide area.' },
  { id: 'mitosis', name: 'Splitting Plasma', tier: 3, req: ['seeker'], desc: 'When your Ball Lightning bursts, it breaks into three smaller balls of plasma.',
    on: (k) => k.hook('ballEnd', (p: Vec3, b: Ball, main: boolean) => { if (!main) return; k.log('mitosis'); for (let i = 0; i < 3; i++) spawnBall(k, p, V(Math.cos(i * 2.1), 0, Math.sin(i * 2.1)), b.r * 0.5, 2.5, false); }) },
  { id: 'eye', name: 'Storm Fed', tier: 4, req: ['storm'], desc: 'While you stand under your own Thunderstorm, stray current flows back into you, restoring energy and health.',
    on: (k) => k.hook('stormTick', (c: Vec3, r: number) => {
      if (k.pos.distanceTo(c) > r || !k.cd('eye', 1)) return; k.log('eye');
      k.heal(0.04); k.energy(10); arc(k, k.chest().add(V(rnd(-3, 3), 25, rnd(-3, 3))), k.chest(), 0.8); k.fx.crackle(k.chest(), 1.2, 0.4, pal(k).main);
    }) },
  { id: 'supercell', name: 'Supercell', tier: 5, req: ['eye'], desc: 'As your Thunderstorm ends you release all its remaining charge in one enormous strike at the center.',
    on: (k) => k.hook('stormEnd', (c: Vec3, r: number) => {
      k.log('supercell'); k.fx.crackle(V(c.x, c.y + 30, c.z), 10, 0.8, pal(k).main, 40, 0.6);
      k.after(0.8, () => { strike(k, c, 6, 90, { destr: 85, id: 'lightning.storm' }); explosion(k.fx, c, r * 0.5, pal(k)); nova(k.fx, c, r, pal(k)); k.aoe(c, r, 40, { kb: 25, up: 12, destr: 50, id: 'lightning.storm', tags: ['ultimate', 'aoe'] }); k.fx.shake(1, 1.5); k.fx.sfx?.flash(0xffffff, 0.7, 0.8); k.fx.sfx?.hitStop(0.12); });
    }) },
  { id: 'tempest', name: 'Eye of the Hurricane', tier: 6, cap: true, req: ['supercell', 'mitosis'], desc: 'Your Thunderstorm follows you as you move, and lightning strikes twice as often around you.',
    on: (k) => {
      k.s.follow = true;
      k.hook('stormTick', (c: Vec3, r: number, dt: number) => {
        k.log('tempest'); const d = V().subVectors(k.pos, c).setY(0); const l = d.length(); if (l > 1) c.addScaledVector(d, Math.min(1, (14 * dt) / l) + 0.002);
        if (k.cd('tempestZap', 0.4)) { const e = k.near(k.pos, r, 6)[Math.floor(k.ctx.rand() * 6)] ?? k.nearest(k.pos, r); if (e) { k.s.storm?.cloud.flashAt(e.position); strike(k, k.ground(e.position), 1.8, 16, { height: k.s.storm ? k.s.storm.cc.y - c.y : 50 }); } }
      });
    } },
];

const GRID: Tal[] = [
  { id: 'relay', name: 'Urban Conductor', tier: 0, icon: I.wave, desc: 'Current leaps much farther through cars and lampposts, turning whole streets of metal into a relay.' },
  { id: 'charged', name: 'Charged Throw', tier: 0, desc: 'You push current into whatever you throw. It discharges into nearby enemies when it hits.',
    on: (k) => k.move('charged', 'throw', (e) => {
      const boom = (p: Vec3) => { explosion(k.fx, p, k.L(3, 6), pal(k), k.floor(p.x, p.z, p.y + 1)); k.aoe(p, k.L(5, 9), 20, { kb: 10, up: 5, status: ['shock', 1.2], tags: ['thrown'] }); conduct(k, p, 1.5); };
      if (e.prop) { k.log('charged'); let live = true; const pr = e.prop; k.fx.trail(() => (live ? pr.position : null), pal(k).main, 0.6); k.fx.crackle(() => (live ? pr.position : null), pr.radius + 0.5, 4, pal(k).main); k.trackProp(pr, (p) => { live = false; boom(p); }); }
      else if (e.targets[0]) { k.log('charged'); k.trackThrown(e.targets[0], boom); }
    }) },
  { id: 'coil', name: 'Overcharge', tier: 1, grants: 'coil', icon: I.coil, desc: 'Unlocks Overcharge: charge a metal object or the ground so it keeps shocking nearby enemies.' },
  { id: 'riptide', name: 'Galvanic Tide', tier: 1, req: ['relay'], icon: I.wave, desc: 'Current you put into water spreads twice as far, lingers for seconds and flashes the surface to steam.',
    on: (k) => k.every(1, Infinity, () => { if (inWater(k, k.pos) && k.foes(k.pos, 15).length && k.cd('tide', 5)) conduct(k, k.pos, 1); }) },
  { id: 'maglev', name: 'Taser Grip', tier: 2, req: ['charged'], desc: 'Your grab can seize an enemy. While you hold it, current runs through its body and arcs to others nearby.',
    on: (k) => {
      k.mod('maglev', { stats: (s) => { s.canGrabEnemies = true; s.maxGrabEnemyMass = Math.max(s.maxGrabEnemyMass, 400); } });
      k.move('maglev', 'grab', (e) => { const t = e.targets[0]; if (!t) return; k.log('maglev');
        k.every(0.4, 8, () => { if (k.ctx.kit.held() !== t || !t.alive) return false; k.hit(t, 5, { status: ['stun', 0.6] }); zapImpact(k.fx, k.chest(t), 0.7, pal(k)); chain(k, t, 2, 6, 10); }); });
    } },
  { id: 'grid', name: 'Series Circuit', tier: 2, req: ['coil'], desc: 'Keep three Overcharge points live at once. Current arcs between them and back to you, shocking anything in between.',
    on: (k) => k.hook('coil', (c: Coil) => {
      k.log('grid');
      const others = (k.s.coils as Coil[]).filter((o) => o !== c);
      const ends: (() => Vec3 | null)[] = [() => (k.pos.distanceTo(c.p) < 40 ? k.chest() : null), ...others.map((o) => () => (o.alive ? o.top : null))];
      for (const end of ends) {
        k.own(k.fx.bolt(c.top, c.top, { color: pal(k).main, width: 0.35, life: 10, jag: 0.05, follow: () => { const e = end(); return c.alive && e ? [c.top, e] : null; } }));
        k.every(0.4, 10, () => { if (!c.alive) return false; const e = end(); if (e) for (const f of k.line(k.ground(c.top).setY(c.p.y + 1), e, 2.5)) k.hit(f, 4, { status: ['stun', 0.5] }); });
      }
    }) },
  { id: 'livewire', name: 'Third Rail', tier: 3, req: ['riptide'], desc: 'Striking near cable car tracks or rails sends current racing 50 meters along the line.',
    on: (k) => k.every(1, Infinity, () => { if (k.foes(k.pos, 20).length && k.ctx.world.roadsNear(k.pos, 10).some((r) => r.kind === 'cablecar' || r.kind === 'rail')) { conduct(k, k.pos, 1); } }) },
  { id: 'cars', name: 'Battery Rupture', tier: 3, req: ['maglev'], desc: 'Current that reaches a car overloads its battery and fuel, and the car explodes.',
    on: (k) => k.hook('metal', (m: Prop) => {
      if (m.anchored || !/car|bus|truck|van|taxi|vehicle/.test(m.kind) || !k.cd('car' + m.id, 8)) return;
      k.log('cars'); k.fx.crackle(m.position, m.radius * 1.3, 0.6, pal(k).main, 40);
      k.after(0.6, () => { const p = m.position.clone(); explosion(k.fx, p, 5, FIRE, k.floor(p.x, p.z, p.y + 1)); k.aoe(p, 7, 25, { kb: 12, up: 6, destr: 20, tags: ['proc'], type: 'fire' }); m.damage(k.info(200)); });
    }) },
  { id: 'siphon', name: 'Blackout', tier: 4, req: ['grid'], desc: 'Overcharge draws on the city grid around it. Some of that power flows back to you, and the remainder blows out in a stunning surge.',
    on: (k) => {
      k.hook('coil', (c: Coil) => { k.ctx.events.emitAny('powers:blackout', { point: c.p.clone(), radius: 80, duration: 10 }); k.status(k.p, 'shield', 10, 25); });
      k.hook('coilTick', (c: Coil, i: number) => { k.log('siphon'); k.energy(3); if (i % 3 === 0) arc(k, c.top, k.chest(), 0.4); });
      k.hook('coilEnd', (c: Coil) => { nova(k.fx, c.p, 18, pal(k)); k.aoe(c.p, 18, 30, { status: ['stun', 2.5], kb: 10, destr: 20, tags: ['proc'] }); });
    } },
  { id: 'cityGrid', name: 'Block-Wide Short', tier: 6, cap: true, req: ['siphon', 'cars'], desc: 'Every few seconds in a fight you dump current into the whole block. It races through every car and pole nearby and out into your enemies.',
    on: (k) => k.every(6, Infinity, () => {
      const foes = k.foes(k.pos, 40); if (!foes.length) return; k.log('cityGrid');
      const nodes: Vec3[] = metalNear(k, k.pos, 45).slice(0, 10).map((m) => m.position.clone());
      while (nodes.length < 5) { const a = nodes.length * 1.3; nodes.push(k.ground(V(k.pos.x + Math.cos(a) * 12, k.pos.y, k.pos.z + Math.sin(a) * 12)).add(V(0, 0.3, 0))); }
      k.fx.decal('electric', k.ground(k.pos), 30, { color: pal(k).main, life: 2, power: 1.5 });
      nodes.forEach((n, i) => k.after(i * 0.1, () => { arc(k, i ? nodes[i - 1] : k.chest(), n, 1.5); zapImpact(k.fx, n, 1.5, pal(k)); for (const e of k.near(n, 25, 2)) zap(k, e, 10, n, 1); }));
      k.fx.sfx?.chromatic(0.4, 0.5);
    }, false) },
];

const BODY: Tal[] = [
  { id: 'fists', name: 'Voltaic Fists', tier: 0, icon: I.fist, desc: 'Your punches and kicks discharge electricity that shocks the target and jumps to one neighbor.',
    on: (k) => {
      k.mod('fistsT', { stats: (s) => { s.meleeType = 'electric'; s.meleeDestruction = Math.max(s.meleeDestruction, k.L(4, 15)); } });
      k.melee('fistsB', (e) => { e.damage.type = 'electric'; e.damage.powerId = 'lightning'; }, 'before');
      k.melee('fists', (e) => { for (const t of e.targets) { k.log('fists'); zapImpact(k.fx, k.chest(t), k.L(0.7, 1.5), pal(k)); k.status(t, 'shock', 0.5); chain(k, t, 1, 6, 10); } });
    } },
  { id: 'blink', name: 'Arc Dash', tier: 0, desc: 'A discharge at your feet throws you through a much longer, faster dodge, shocking enemies you pass.',
    on: (k) => k.move('blink', 'dodge', (e) => {
      if (!k.cd('blink', 0.6)) return; e.cancelled = true; k.log('blink');
      const d = e.dir.clone().setY(0); if (d.lengthSq() < 0.01) d.copy(k.fwd()); d.normalize();
      const a = k.chest(); let len = k.L(9, 16);
      const h = k.ctx.world.raycast(a, d, len); if (h) len = Math.max(0, h.dist - 1);
      const dest = k.pos.clone().addScaledVector(d, len); const b = a.clone().addScaledVector(d, len);
      arc(k, a, b, 1.6); zapImpact(k.fx, a, 1, pal(k)); zapImpact(k.fx, b, 1.2, pal(k), dest.y);
      for (const f of k.line(a, b, 2.5)) zap(k, f, 12);
      k.status(k.p, 'invulnerable', 0.3); k.anim('dash', 0.25); k.dash(dest, 0.12); k.ctx.cam.fovKick(8, 0.25); k.fx.sound('electric.zap', b, 0.8, 0.7);
      k.fire('blink', a, b);
    }, 'before') },
  { id: 'jolt', name: 'Capacitor Leap', tier: 1, req: ['blink'], desc: 'Discharge downward from your feet to jump higher and to boost yourself once more in midair. The blast shocks enemies below.',
    on: (k) => { k.p.locomotion.airJumps += 1; k.p.locomotion.jumpSpeed *= 1.35; k.p.locomotion.noFallDamage = true;
      k.move('jolt', 'jump', () => { k.log('jolt'); const g = k.ground(k.pos); arc(k, k.chest(), g.clone().setY(g.y + 0.05).add(V(0.1, 0, 0)), 1); k.fx.decal('ring', g, 6, { color: pal(k).main, color2: pal(k).hot }); k.fx.sparks(k.pos, pal(k).main, 20, 10, V(0, -1, 0)); k.aoe(g, 6, 8, { kb: 8, destr: 4, tags: ['proc'] }); }); } },
  { id: 'faraday', name: 'Live Skin', tier: 1, req: ['fists'], desc: 'Current runs over your skin. Enemies that hit you get shocked, and one blow in four is stopped by a reflexive discharge.',
    on: (k) => { let n = 0;
      k.guard((i) => { if (++n % 4 === 0) { k.log('faraday'); k.fx.crackle(k.chest(), 1.2, 0.3, pal(k).main, 50); k.fx.flash(k.chest(), pal(k).main, 2, 0.2); return null; } return i; });
      k.onHurt((src) => { if (src && src !== k.p && k.cd('fara', 0.8)) { k.log('faraday'); zap(k, src, 8, k.chest(), 0.8); } }); } },
  { id: 'sprint', name: 'Arc Runner', tier: 2, req: ['jolt'], desc: 'You sprint faster on stimulated muscles. The ground you cross stays charged for a moment and shocks pursuers.',
    on: (k) => { k.p.locomotion.sprintSpeed *= 1.6; let on = false;
      let tr: { stop(): void } | null = null; k.cleanup(() => tr?.stop());
      k.run(() => { on = k.sprinting && k.p.velocity.lengthSq() > 100; if (on && !tr) tr = k.fx.trail(() => k.chest(), pal(k).main, 0.5, 20, 2); if (!on && tr) { tr.stop(); tr = null; } if (!on || !k.cd('run', 0.3)) return; k.log('sprint');
        const g = k.ground(k.pos); k.fx.decal('electric', g, 3, { color: pal(k).main, life: 2 }); k.fx.crackle(k.chest(), 1, 0.2, pal(k).main);
        k.aoe(k.chest(), 3.5, 8, { kb: 3, destr: 0, tags: ['proc'], status: ['shock', 0.6] });
        for (let i = 1; i <= 3; i++) k.after(i * 0.6, () => k.dot(g, 3, 3)); }); } },
  { id: 'meteor', name: 'Ground Strike', tier: 2, req: ['jolt'], desc: 'Attacking in midair, you ride a bolt straight down and discharge it into the ground where you land.',
    on: (k) => k.move('meteor', 'airAttack', (e) => {
      if (!k.cd('meteor', 1.5)) return; k.log('meteor');
      const land = (from: Vec3) => { arc(k, from, k.chest(), 2); strike(k, k.ground(k.pos), k.L(1.5, 3), 28); k.fx.shake(0.5); k.fx.sfx?.hitStop(0.07); };
      // Step 1 is the engine's own ground slam, which resolves on touchdown.
      if (e.step === 1 || k.p.onGround) { land(k.chest().add(V(0, 14, 0))); return; }
      e.cancelled = true;
      const from = k.chest(); const g = k.ground(k.pos.clone().addScaledVector(e.dir.clone().setY(0).normalize(), 4));
      k.anim('slam', 0.5);
      k.dash(g, 0.18, () => land(from));
    }, 'before') },
  { id: 'lunge', name: 'Piercing Jab', tier: 3, req: ['faraday'], desc: 'Sprint attacks and every third melee hit send a bolt straight on through the enemies in front of you.',
    on: (k) => { let n = 0; k.melee('lunge', (e) => {
      if (e.move !== 'sprintAttack' && ++n % 3 !== 0) return; k.log('lunge');
      const a = k.chest(), d = e.dir.clone().setY(0).normalize(), b = a.clone().addScaledVector(d, k.L(12, 25));
      arc(k, a, b, 1.5); k.fx.burst(a, { kind: 'streak', count: 20, color: pal(k).hot, dir: d, cone: 0.08, speed: [30, 60], life: 0.4, size: 0.04 });
      for (const f of k.line(a, b, 1.8)) k.hit(f, 14, { kb: 8 }); k.impact(b, 3, 10, d);
    }); } },
  { id: 'defib', name: 'Defibrillate', tier: 4, req: ['faraday'], desc: 'Once every two minutes, a blow that would kill you instead triggers a jolt that restarts your heart and shocks everyone around you.',
    on: (k) => k.guard((i) => {
      if (i.amount < k.p.health || !k.cd('defib', 120)) return i; k.log('defib');
      k.after(0, () => { k.heal(0.5); k.status(k.p, 'invulnerable', 2); nova(k.fx, k.ground(k.pos), 20, pal(k)); strike(k, k.ground(k.pos), 4, 50); k.aoe(k.pos, 20, 30, { kb: 20, status: ['stun', 2], tags: ['proc'] }); k.fx.sfx?.slowMo(0.3, 1); k.ctx.events.emit('notify', { text: 'Defibrillated!', kind: 'info' }); });
      return null;
    }) },
  { id: 'ride', name: 'Earthing', tier: 4, req: ['sprint'], desc: 'Whenever you land from a jump or fall, or finish an Arc Dash, you earth your stored charge and the ground around you stays live for three seconds.',
    on: (k) => {
      const earth = (p: Vec3) => { if (!k.cd('earth', 1)) return; k.log('ride'); const g = k.ground(p); const r = k.L(6, 11); field(k, g, r, 3, 10); zapImpact(k.fx, g.clone().setY(g.y + 0.3), 2.2, pal(k), g.y); k.aoe(g, r, 12, { status: ['shock', 1], destr: 8, tags: ['proc'] }); };
      k.move('ride', 'land', (e) => { if ((e.speed ?? 12) > 8) earth(k.pos); });
      k.hook('blink', (_a: Vec3, b: Vec3) => earth(b));
    } },
  { id: 'avatar', name: 'Full Output', tier: 6, cap: true, req: ['defib', 'ride'], desc: 'When three or more enemies close in, you stop holding back for 15 seconds. Current pours off your body into everything nearby and your hits draw down lightning.',
    on: (k) => {
      const stop = () => { if (!k.s.avatar) return; k.s.avatar = false; k.p.avatar.setAura('lightning', VOLT.main, k.m); };
      k.cleanup(stop);
      k.every(1, Infinity, () => {
        if (k.s.avatar || k.foes(k.pos, 25).length < 3 || !k.cd('avatar', 45)) return;
        k.log('avatar'); k.s.avatar = true; const dur = 15;
        k.anim('powerUp', 1); k.p.avatar.setAura('lightning', RED.main, 1);
        k.status(k.p, 'empower', dur, 0.4); k.status(k.p, 'haste', dur, 0.3);
        nova(k.fx, k.ground(k.pos), 20, RED); strike(k, k.ground(k.pos), 4, 30); k.fx.sfx?.slowMo(0.4, 0.6);
        k.own(aura(k.fx, () => k.pos, 2.2, dur, RED, true, 2.5));
        const socks = ['handL', 'handR', 'chest'] as const;
        socks.forEach((so, i) => { let tgt: Entity | undefined; k.own(k.fx.bolt(k.pos, k.pos, { color: RED.main, width: 0.3, life: dur, follow: () => { if (!k.s.avatar) return null; if (!tgt?.alive || Math.random() < 0.04) tgt = k.near(k.pos, 22, 3)[i]; const a = k.sock(so); return [a, tgt ? k.chest(tgt) : a]; } })); });
        k.every(0.5, dur, () => { for (const e of k.near(k.pos, 22, 3)) k.hit(e, 5, { status: ['shock', 0.4] }); });
        k.after(dur, stop);
      });
      k.onHit((e) => { if (k.s.avatar && k.cd('avStrike', 0.7)) strike(k, k.ground(e.position), 1.8, 15); });
    } },
];

const tree = buildTree('lightning', [
  { id: 'arc', icon: I.bolt, talents: ARC }, { id: 'storm', icon: I.storm, talents: STORM },
  { id: 'grid', icon: I.coil, talents: GRID }, { id: 'body', icon: I.fist, talents: BODY },
]);

function preview(ctx: GameContext, at: Vec3) {
  const { fx, end, place } = openPreview(ctx);
  const P = place(at);
  const src = P(-3, 1.4, 0), tg = [P(2.5, 1, -1), P(3.5, 1, 1.5), P(1, 1, 2.5)];
  fx.crackle(src, 0.5, Infinity, VOLT.main, 15);
  fx.shell('orb', src, 0.15, { color: VOLT.main, color2: VOLT.hot, life: Infinity });
  const steps: [number, () => void][] = [];
  for (let i = 0; i < 3; i++) tg.forEach((t, j) => steps.push([0.2 + i * 0.5 + j * 0.07, () => {
    fx.bolt(j ? tg[j - 1] : src, t, { color: VOLT.main, width: 0.25, branches: 4, jag: 0.1 }); zapImpact(fx, t, 0.7, VOLT, at.y);
  }]));
  steps.push([1.9, () => {
    const b = orb(fx, src, 0.4, VOLT, 'plasma');
    fx.run((dt, t) => {
      b.pos.lerpVectors(src, P(1.5, 1.5, 0), Math.min(1, t / 1.6));
      if (Math.random() < dt * 8) fx.bolt(b.pos, tg[(Math.random() * 3) | 0], { color: VOLT.main, width: 0.15, life: 0.12 });
      if (t > 1.6) { b.stop(); explosion(fx, b.pos, 1.8, VOLT, at.y); return false; }
    });
  }]);
  let cl: ReturnType<typeof stormCloud> | null = null;
  steps.push([3.8, () => { cl = stormCloud(fx, P(1, 8, 0), 4, 4.5); shockField(fx, P(1, 0, 0), 3.5, 3.5); }]);
  for (let i = 0; i < 5; i++) steps.push([4.6 + i * 0.5, () => { const g = P(1 + rnd(-2.5, 2.5), 0, rnd(-2.5, 2.5)); cl?.flashAt(g); skyStrike(fx, g, i === 4 ? 1.2 : 0.6, VOLT, 8); }]);
  let i = 0, t0 = 0;
  fx.run((_, t) => { while (i < steps.length && t - t0 >= steps[i][0]) steps[i++][1](); if (t - t0 >= 8.5) { t0 += 8.5; i = 0; } });
  return end;
}

export const lightning: PowerDef = {
  id: 'lightning', name: 'Electrical Blast', tagline: 'Become the storm.',
  description: 'Hurl chaining lightning, ride bolts across the skyline and turn the city itself, its bay, cars and cable car rails, into a conductor. Masters call down thunderstorms that batter whole blocks.',
  color: '#3d8bff', color2: '#b48cff', damageType: 'electric', icon: icon(I.bolt),
  branches: [
    { id: 'arc', name: 'Arc', description: 'Chaining, forking and piercing bolts.' },
    { id: 'storm', name: 'Tempest', description: 'Ball lightning and city-shaking storms.' },
    { id: 'grid', name: 'Conduction', description: 'Weaponize water, metal and the power grid.' },
    { id: 'body', name: 'Dynamo', description: 'Electrified melee, movement and defense.' },
  ],
  baseAbility: 'lightning.bolt', abilities: [bolt, ball, coil, lance, storm], talents: tree.nodes,
  install: (rt) => {
    const k = new Kit(rt, 'lightning', 'electric', VOLT);
    k.s.strike = (g: Vec3, s: number, base: number) => strike(k, g, s, base);
    k.s.conduct = (p: Vec3, s: number) => conduct(k, p, s);
    if (k.m > 0.15) k.own(aura(k.fx, () => k.pos, 1.9, Infinity, VOLT, true, k.m * 0.6));
    tree.install(k);
  },
  preview, previewDistance: 18, previewHeight: 3.6,
};
