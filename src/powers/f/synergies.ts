import { MAX_LEVEL, TREE_COST, type DamageType, type Entity, type PowerId, type PowerRuntime, type Prop, type SynergyDef, type Vec3 } from '@/contracts';
import { ability, type Ab } from './core';
import { Cast, SynKit, TAU, around, clamp01, ease, up } from './synergy-fx';
import { V, rnd } from './vfx/fx';
import type { Palette } from './vfx/effects';
import { synFx } from './syn/kit';
import { ballWell as ballWellFx, fulgurite as fulguriteFx, ionStorm as ionStormFx, type Spire } from './syn/storm';
import { cascade as cascadeFx, fusion as fusionFx, meltdown as meltdownFx, shroud as shroudFx, swarm as swarmFx } from './syn/rad';

const pal = (main: number, hot: number, deep: number, smoke: number): Palette => ({ main, hot, deep, smoke });

interface Syn extends Omit<Ab, 'cast' | 'hold' | 'end' | 'ensure' | 'kind'> {
  powers: PowerId[]; pts?: number; pal: Palette;
  /** Total base damage per target at low and full mastery. */
  dmg: [number, number];
  /** Seconds until every effect of one cast is released. */
  life: number;
  cast: (k: SynKit, c: Cast) => void;
}

function syn(s: Syn): SynergyDef {
  const id = `syn.${s.id}`, pid = s.powers[0], pts = s.pts ?? 5;
  const type: DamageType = pid === 'lightning' ? 'electric' : 'radiation';
  const kit = (rt: PowerRuntime): SynKit => {
    const k: SynKit = (rt.state[id] ??= new SynKit(rt, pid, type, s.pal, id));
    // Remap mastery so it spans the investment actually reachable across these trees.
    const inv = s.powers.reduce((a, p) => a + (rt.ctx.powers.invested(p) || 0), 0) / s.powers.length / TREE_COST;
    const raw = rt.powerId === 'synergy' && rt.mastery > 0 ? rt.mastery : inv || rt.mastery || 0;
    const lo = pts / TREE_COST, hi = Math.min(TREE_COST, MAX_LEVEL / s.powers.length) / TREE_COST;
    k.m = clamp01((raw - lo) / (hi - lo));
    return k;
  };
  const ab = ability('synergy', { ...s, range: s.range ?? 70, cast: () => {} });
  return {
    id, name: s.name, description: s.desc, powers: s.powers, requiresPoints: s.pts, icon: ab.icon,
    ability: { ...ab, activate: (_, rt) => { const k = kit(rt); k.p.faceAim(); if (s.anim) k.anim(s.anim, 0.8); return s.cast(k, new Cast(k, k.L(...s.dmg), s.life)); } },
    install: (rt) => { kit(rt); const fx = synFx(rt.ctx); rt.run((dt) => fx.sync(dt)); },
  };
}

/** Ground under the i-th enemy near c, or a random spot. */
function spot(k: SynKit, c: Vec3, r: number, i: number) {
  const f = k.foes(c, r);
  return f.length && i % 3 !== 2 ? k.ground(f[i % f.length].position) : k.scatter(c, r * 0.8);
}
const pick = (k: SynKit, c: Vec3, r: number, i: number): Entity | null => { const f = k.foes(c, r); return f.length ? f[i % f.length] : null; };
const glide = (b: Entity | Prop, to: Vec3, dt: number, rate = 4) => { b.position.lerp(to, 1 - Math.exp(-rate * dt)); };
const out = (from: Vec3, p: Vec3, sp: number, lift: number) => V(p.x - from.x, 0, p.z - from.z).normalize().multiplyScalar(sp).setY(lift);
const ticks = (c: Cast, r: () => Vec3, R: number, total: number, n: number, iv: number, type?: DamageType, delay = 0) =>
  c.times(n, iv, (i) => { for (const e of c.k.foes(r(), R)) c.tick(e, total / n, i % 2 ? type : undefined); }, delay);

// ---------------------------------------------------------------- Ion Storm
function ionStorm(k: SynKit, c: Cast) {
  const { fx } = k, g = k.aimGround(70), R = k.L(14, 28), H = k.L(26, 40), dur = 5;
  k.weather({ storm: k.L(0.6, 1), overcast: 0.8 }, dur + 3);
  fx.sound('charge', g, 1, 0.7);
  const vis = c.own(ionStormFx(k.ctx, k.sock(), g, R, H, dur));

  const n = k.n(12, 26), per = 110 / (n / 3 + 2);
  c.times(n, dur / n, (i) => {
    const p = spot(k, g, R, i);
    if (i % 2) {
      vis.energy(p, k.L(0.45, 0.8), k.L(3, 5));
      fx.sound('explosion.small', p, 0.5, 1.3);
      c.blast(p, k.L(5, 7), per, { type: 'energy', destr: k.L(20, 40), up: 4 });
    } else {
      vis.bolt(p, k.L(0.8, 1.4));
      c.blast(p, k.L(5, 7), per, { destr: k.L(20, 40), status: ['shock', 0.6] });
    }
    fx.shake(0.2, 0.2);
  }, 0.6);

  // Discharge the whole ionized column at once.
  c.after(dur + 0.7, () => {
    const w = k.L(2.5, 6);
    vis.finish(w);
    k.punch(up(g, 3), k.L(0.7, 1));
    c.finish(g, R, 60, { type: 'energy', kb: 14, up: 8, status: ['stun', 2] });
    c.stop();
  });
}

// ---------------------------------------------------------------- Fulgurite Field
function fulgurite(k: SynKit, c: Cast) {
  const { fx } = k, g = k.aimGround(60), R = k.L(10, 20), hold = 4;
  const from = k.ground(k.pos);
  fx.sound('impact.heavy', from); fx.shake(0.4, 0.4);
  const vis = c.own(fulguriteFx(k.ctx, from, g, R, hold));
  c.blast(g, R, 35, { destr: k.L(35, 60), up: 6, status: ['root', hold] });

  const spires: Spire[] = [];
  const arms = k.n(5, 7), steps = k.n(3, 4);
  const grow = (p: Vec3, h: number) => spires.push(vis.grow(p, h, out(g, p, 1, 0)));
  grow(g, k.L(5, 13));
  for (let a = 0; a < arms; a++) {
    let prev = g.clone(); const base = (a / arms) * TAU + rnd(-0.2, 0.2);
    for (let s = 1; s <= steps; s++) c.after(s * 0.12, () => {
      const p = k.ring(g, base + rnd(-0.25, 0.25), (R * s) / steps);
      vis.arm(prev, p);
      grow(p, k.L(2.5, 5) * (1.3 - (s / steps) * 0.6));
      prev = p;
    });
  }
  // One impact per ring of spires, so debris doesn't bury them.
  for (let s = 1; s <= steps; s++) c.after(s * 0.12, () => k.impact(g, (R * s) / steps, k.L(12, 25)));
  for (const e of k.near(g, R, 8)) c.after(0.3, () => { if (e.alive) grow(k.ground(e.position), Math.max(2, e.height * 0.9)); });

  // Current keeps arcing between the glass spires.
  c.times(16, 0.2, (i) => {
    for (let j = 0; j < k.n(2, 5); j++) {
      const a = spires[(Math.random() * spires.length) | 0], b = spires[(Math.random() * spires.length) | 0];
      if (a !== b) vis.arc(a, b, j);
    }
    const e = pick(k, g, R, i);
    if (e) vis.hit(spires[0], k.chest(e));
    for (const f of k.foes(g, R)) { c.tick(f, 50 / 16); k.status(f, 'root', 0.5); }
    if (i % 4 === 0) fx.sound('electric.zap', g, 0.6);
  }, 0.7);

  // One last surge bursts the glass from the inside.
  c.after(hold, () => {
    vis.finish();
    spires.forEach((s, i) => k.after((s.g.distanceTo(g) / R) * 0.4, () => {
      s.stop();
      vis.shatter(s, i % 2 === 0 || spires.length < 20);
    }));
    fx.sound('ice.shatter', g, 1, 0.6); fx.sound('collapse', g, 0.8);
    k.punch(up(g, 2), k.L(0.6, 0.9));
    for (const e of k.foes(g, R)) e.removeStatus('root');
    c.finish(g, R * 1.1, 50, { type: 'physical', kb: 16, up: 9 });
  });
}

// ---------------------------------------------------------------- Meltdown
function meltdown(k: SynKit, c: Cast) {
  const { fx } = k, g = k.aimGround(70), R = k.L(14, 26), heat = 4;
  fx.sound('fire.cast', g, 1, 0.6); fx.sound('charge', g, 1, 0.5);
  let t = 0;
  c.run((_, x) => { t = x; });
  const heatK = () => clamp01(t / heat);
  const vis = c.own(meltdownFx(k.ctx, k.sock(), k.sock('handL'), g, R, k.L(1.5, 3), heat));
  ticks(c, () => g, R, 50, 16, 0.25, 'fire');
  const n = k.n(6, 14);
  c.times(n, (heat - 0.5) / n, (i) => {
    const p = spot(k, g, R, i);
    vis.geyser(p, k.L(8, 16) * (0.7 + heatK() * 0.6));
    c.blast(p, 5, 12, { type: 'fire', up: 10, destr: k.L(20, 40), status: ['burn', 2, 2] });
    fx.sound('explosion.small', p, 0.6, 0.8); fx.shake(0.15 + heatK() * 0.3, 0.3);
  }, 0.4);

  c.after(heat, () => {
    c.stop();
    vis.finish(k.L(8, 16));
    fx.sfx?.slowMo(0.5, 0.4);
    k.punch(up(g, 4), 1);
    c.finish(g, R * 1.15, 60, { kb: 20, up: 12, status: ['burn', 3, 3] });
    k.zone(g, R * 0.7, 6, undefined, vis.zone);
  });
}

// ---------------------------------------------------------------- Fallout Shroud
function shroud(k: SynKit, c: Cast) {
  const { fx } = k, R = k.L(10, 18), dur = 6;
  const at = k.ground(k.pos), mid = k.chest();
  const vis = c.own(shroudFx(k.ctx, at, R, dur));
  c.run(() => { at.copy(k.ground(k.pos)); mid.copy(k.chest()); });
  const off = k.ctx.combat.addModifier((t, i) => (t === k.p && c.alive ? { ...i, amount: i.amount * k.L(0.6, 0.4) } : i));
  c.defer(off);
  k.status(k.p, 'haste', dur, 0.3);
  fx.sound('whoosh', mid, 1, 0.5);
  c.blast(at, R, 20, { type: 'shadow', destr: k.L(20, 35), status: ['blind', 3] });
  ticks(c, () => at, R, 60, 24, 0.25, 'shadow');

  // Irradiated shadow reaches out from the cloud and drags enemies in.
  const n = k.n(10, 20);
  c.times(n, (dur - 0.5) / n, (i) => {
    const e = pick(k, at, R * 1.2, i);
    const p = e ? k.chest(e) : up(k.scatter(at, R), 0.5);
    const src = around(at, Math.atan2(p.z - at.z, p.x - at.x), R * 0.3, 0.5);
    vis.reach(src, p, e);
    if (e) {
      c.hit(e, 60 / Math.max(2, n / 4), { type: 'shadow', status: ['weaken', 3, 0.3] });
      if (!k.heavy(e)) e.applyImpulse(out(at, e.position, -8, 2));
    }
    if (i % 3 === 0) { k.impact(p, 4, k.L(15, 30)); fx.sound('whoosh', p, 0.5, 0.7); }
  }, 0.3);

  c.after(dur, () => {
    const g = at.clone();
    c.stop();
    vis.finish();
    fx.sound('explosion.large', g, 1, 0.7);
    k.punch(up(g, 1.5), k.L(0.6, 0.9));
    c.finish(g, R * 1.2, 50, { kb: 16, up: 8, status: ['blind', 3] });
    k.zone(g, R * 0.7, 5, undefined, (r, d) => vis.zone(g, r, d));
  });
}

// ---------------------------------------------------------------- Isotope Swarm
function swarm(k: SynKit, c: Cast) {
  const { fx } = k, g = k.aimGround(60), n = k.n(8, 18), R = k.L(10, 18), orbitT = 1.6;
  fx.sound('charge', k.pos, 1, 0.8); fx.sound('impact.heavy', k.pos, 0.7, 0.8);
  fx.shake(0.3, 0.5);
  const size = k.L(0.7, 1.2);
  const vis = c.own(swarmFx(k.ctx, k.pos, g, R, size));
  k.impact(k.ground(k.pos), 6, 8);
  const rocks = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * TAU, start = k.ring(k.pos, a, rnd(3, 6));
    const prop = c.hold(k.ctx.props.spawn('rubble', up(start, 0.5), size * rnd(0.8, 1.3)));
    prop.object.scale.setScalar(0.001); // the effect draws its own chunk
    return { prop, a, h: rnd(1, 3.5), r: rnd(2.5, 4.5), flying: false, done: false, v: vis.rock(prop.position, start, i) };
  });
  c.defer(() => { for (const r of rocks) if (!r.done) { r.done = true; c.drop(r.prop); k.ctx.props.remove(r.prop); } });
  c.run((dt, t) => {
    for (const r of rocks) {
      if (r.done) continue;
      if (!r.flying) glide(r.prop, around(k.pos, r.a + t * 2.4, r.r, r.h + Math.sin(t * 3 + r.a) * 0.4), dt, 5);
      r.prop.object.rotation.x += dt * 3; r.prop.object.rotation.z += dt * 2;
    }
  });

  // Pin enemies in the air while the barrage lands.
  const lifted = c.liftable(g, R, k.n(6, 14)).map((e) => ({ e, y: e.position.y + rnd(2, 4) }));
  vis.lift(lifted.map((o) => o.e));
  const end = orbitT + 2.6;
  c.run((dt, t) => {
    if (t > end) return false;
    for (const o of lifted) if (o.e.alive) o.e.position.y += (o.y + Math.sin(t * 4 + o.e.id) * 0.3 - o.e.position.y) * (1 - Math.exp(-3 * dt));
  });
  ticks(c, () => g, R, 30, 12, 0.3, 'force', 0.4);

  const per = 80 / Math.max(2, n / 4);
  rocks.forEach((r, i) => c.after(orbitT + (i / n) * 2.2, () => {
    const e = pick(k, g, R, i), fixed = up(k.scatter(g, R * 0.6), 0.5);
    r.flying = r.v.flying = true;
    const to = () => (e?.alive ? k.chest(e) : fixed);
    if (i % 3 === 0) fx.sound('whoosh', r.prop.position, 0.5, 1.2);
    c.fly({ pos: r.prop.position, stop: () => { r.done = r.v.done = true; c.drop(r.prop); k.ctx.props.remove(r.prop); } }, to, 0.4, V(rnd(-3, 3), rnd(2, 6), rnd(-3, 3)), (p) => {
      vis.hit(p, k.L(2.5, 4));
      fx.sound('explosion.small', p, 0.5, rnd(0.9, 1.2)); fx.shake(0.15, 0.15);
      c.blast(p, 5, per, { status: ['irradiated', 2, 3] });
      k.impact(k.ground(p), 5, k.L(18, 35));
    });
  }));

  c.after(end + 0.2, () => {
    k.anim('slam', 0.6);
    for (const o of lifted) if (o.e.alive) { o.e.position.y = k.floor(o.e.position.x, o.e.position.z); vis.slam(o.e); }
    c.stop();
    vis.finish();
    fx.sound('impact.heavy', g, 1, 0.6);
    k.punch(up(g, 1), k.L(0.6, 0.9));
    c.finish(g, R, 50, { type: 'force', kb: 6, up: 10, status: ['stun', 1.5] });
    k.zone(g, R * 0.7, 5, undefined, vis.zone);
  });
}

// ---------------------------------------------------------------- Ball Lightning Well
function ballWell(k: SynKit, c: Cast) {
  const { fx } = k, g = k.aimGround(70), R = k.L(14, 26), r = k.L(1.4, 3), core = up(g, r + 4), dur = 5;
  let t = 0;
  const size = () => (t < dur ? ease(t / 0.8) : Math.max(0.05, 1 - (t - dur) / 0.5));
  fx.sound('charge', core, 1, 0.5);
  const vis = c.own(ballWellFx(k.ctx, k.sock(), core, g, r, R, dur, size));
  fx.sfx?.chromatic(0.4, 1);

  const bodies: (Entity | Prop)[] = [...c.liftable(g, R, k.n(8, 16)), ...c.props(g, R, k.n(4, 10))];
  const slots = bodies.map((b) => ({ b, a: Math.atan2(b.position.z - g.z, b.position.x - g.x), d: r + rnd(2.5, 6), y: rnd(-2, 2.5) }));
  const balls = Array.from({ length: k.n(3, 8) }, (_, i) => ({ v: vis.ball(core, k.L(0.45, 0.8)), a: i * 2.4, d: r + rnd(3, 8), y: rnd(-2.5, 3) }));
  c.run((dt, x) => {
    t = x;
    const squeeze = t > dur ? 0.2 : 1;
    k.pull(core, R, 25, dt);
    for (const s of slots) {
      if ('alive' in s.b && !s.b.alive) continue;
      s.a += dt * (1.6 + (t / dur) * 2);
      glide(s.b, around(core, s.a, s.d * squeeze, s.y * squeeze), dt, 2.5);
      if ('launch' in s.b) { s.b.object.rotation.x += dt * 2; s.b.object.rotation.y += dt; }
    }
    for (const b of balls) {
      b.a -= dt * 2.2;
      b.v.pos.lerp(around(core, b.a, b.d * squeeze, b.y + Math.sin(t * 3 + b.a)), 1 - Math.exp(-6 * dt));
    }
  });
  ticks(c, () => core, R, 40, 20, 0.25, 'force');
  const n = k.n(15, 30);
  c.times(n, dur / n, (i) => {
    const b = balls[i % balls.length].v.pos, e = pick(k, core, R, i);
    const p = e ? k.chest(e) : k.scatter(g, R * 0.7);
    vis.zap(b, p, i % 2 === 1);
    if (e) c.hit(e, 60 / Math.max(3, n / 5), { status: ['shock', 0.4] });
    if (i % 3 === 0) { k.impact(k.ground(p), 5, k.L(15, 30)); fx.sound('electric.zap', p, 0.6); }
  }, 0.3);

  c.after(dur + 0.5, () => {
    for (const s of slots) if ('launch' in s.b) c.drop(s.b, out(core, s.b.position, 30, 10), 10);
    vis.finish(balls.map((b) => b.a));
    k.punch(core, k.L(0.7, 1));
    c.finish(g, R, 60, { type: 'force', kb: 24, up: 12, status: ['stun', 1.5] });
    c.stop();
  });
}

// ---------------------------------------------------------------- Cherenkov Cascade
function cascade(k: SynKit, c: Cast) {
  const { fx } = k, links = k.n(8, 16), seen = new Set<Entity>(), nodes: Vec3[] = [k.chest()];
  const dir = k.aimDir().setY(0); if (dir.lengthSq() < 0.01) dir.copy(k.fwd()); dir.normalize();
  fx.sound('electric.charge', k.pos, 1, 0.8);
  const vis = c.own(cascadeFx(k.ctx, k.sock(), k.L(8, 14)));
  const iv = 0.16;
  let first = k.target(60);
  c.times(links, iv, (i) => {
    const prev = nodes[nodes.length - 1];
    const e = (i === 0 && first?.alive ? first : null) ?? k.nearest(prev, k.L(16, 26), seen);
    first = null;
    let p: Vec3;
    if (e) { seen.add(e); p = k.chest(e); }
    else {
      // With nothing left to arc to, the discharge keeps running along the ground.
      const side = V(-dir.z, 0, dir.x).multiplyScalar(rnd(-5, 5));
      const ahead = i < links / 2 ? 6 : -4;
      p = up(k.ground(prev.clone().addScaledVector(dir, ahead).add(side)), 1.2);
    }
    const s = 1 + (i / links) * 1.5;
    vis.link(i ? prev : k.sock(), p, s, e, i);
    fx.sound('electric.zap', p, 0.7, 0.8 + i * 0.04);
    fx.shake(0.12 * s, 0.15);
    c.blast(p, k.L(5, 8), 45, { type: i % 2 ? 'radiation' : 'electric', destr: k.L(18, 35) * (0.8 + s * 0.3), status: ['shock', 1.2] });
    if (e) k.status(e, 'irradiated', 3, 4);
    nodes.push(p);
  });

  const tEnd = links * iv + 0.5;
  c.after(links * iv, () => {
    vis.prime(nodes);
    fx.sound('charge', nodes[nodes.length - 1], 1, 1.2);
  });
  // The accumulated charge releases back along the whole path.
  for (let i = 1; i <= links; i++) c.after(tEnd + (links - i) * 0.05, () => {
    const p = nodes[i], g = k.ground(p);
    vis.burst(i, p, g, k.L(3.5, 6), k.L(0.8, 1.6), k.L(10, 22));
    k.impact(g, k.L(6, 10), k.L(30, 55));
    if (i % 3 === 0) fx.sound('explosion.small', p, 0.7, 0.8);
  });
  c.after(tEnd + links * 0.05, () => {
    const g = k.ground(nodes[1]);
    vis.finish(g, k.L(6, 11));
    fx.sound('thunder', g, 1, 0.8);
    k.punch(up(g, 2), k.L(0.6, 0.9));
    c.finish(g, k.L(8, 14), 40, { type: 'radiation', kb: 10, up: 10, status: ['stun', 1.5] }, Infinity);
    k.zone(g, k.L(6, 12), 5, undefined, (r, d) => vis.zone(g, r, d));
  });
}

// ---------------------------------------------------------------- Fusion Ignition (triple)
function fusion(k: SynKit, c: Cast) {
  const { fx } = k, g = k.aimGround(80), R = k.L(22, 34), r = k.L(2.5, 4.5), core = up(g, 10), dur = 4.5;
  let t = 0;
  const grow = () => (t < dur ? 0.3 + 0.7 * ease(t / dur) : Math.max(0.1, 1 - (t - dur) / 0.4));
  k.weather({ overcast: 0.7, storm: 0.5 }, dur + 4);
  fx.sound('charge', core, 1, 0.5);

  // The hero feeds the plasma with energy while lightning confines it.
  const hand = k.sock();
  const vis = c.own(fusionFx(k.ctx, hand, core, g, r, R, dur, grow));
  c.run((dt, x) => { t = x; hand.copy(k.sock()); k.pull(g, R, 18, dt); });
  ticks(c, () => g, R, 60, 18, 0.25, 'radiation');
  const n = k.n(12, 22);
  c.times(n, dur / n, (i) => {
    const p = spot(k, g, R, i);
    if (i % 2) {
      vis.bolt(p);
      fx.sound('thunder', p, 0.5, 1.2);
      c.blast(p, 7, 15, { destr: 35, status: ['shock', 0.6] });
    } else {
      vis.lance(p);
      c.blast(p, 7, 15, { type: 'energy', destr: 35, up: 6 });
    }
    fx.shake(0.2 + (t / dur) * 0.3, 0.3);
  }, 0.2);

  c.after(dur, () => { vis.implode(); fx.sfx?.desaturate(0.7, 0.5); fx.sfx?.slowMo(0.4, 0.4); });
  c.after(dur + 0.4, () => {
    c.stop();
    vis.finish(k.L(13, 20));
    for (let i = 0; i < k.n(6, 12); i++) {
      const p = k.ring(g, i * 2.4, R * rnd(0.5, 1));
      vis.lash(p);
      k.after(0.15 + i * 0.06, () => { vis.after(p); k.impact(p, 8, 60); });
    }
    k.punch(core, 1.2);
    c.finish(g, R, 80, { type: 'radiation', kb: 28, up: 14, destr: 100, status: ['stun', 2.5] });
    k.zone(g, R * 0.6, 6, undefined, vis.zone);
  });
}

export const synergies: SynergyDef[] = [
  syn({ id: 'ionStorm', name: 'Ion Storm', powers: ['lightning', 'energy'], cd: 45, cost: 50, anim: 'castUp', dmg: [140, 180], life: 7, cast: ionStorm,
    pal: pal(0x7d9fe0, 0xe6ecf5, 0xb08ac8, 0x3a3c44), icon: 'M6 13a4 4 0 0 1 1-8 5 5 0 0 1 9 1 3.5 3.5 0 0 1 2 7M12 11l-3 5h4l-2 6M6 16l-1 3M18 16l1 3',
    desc: 'Charge the air above an area with energy to form a storm. Lightning and energy bolts strike for 5 seconds, then the whole charge comes down in one blast.' }),
  syn({ id: 'fulguriteField', name: 'Fulgurite Field', powers: ['lightning', 'earth'], cd: 40, cost: 45, anim: 'stomp', dmg: [130, 170], life: 6, cast: fulgurite,
    pal: pal(0x8aa8d8, 0xf0e6d0, 0xc89a5a, 0x5a5046), icon: 'M13 2l-3 6h4l-2 4M12 12l3 9H9zM6 15l2 6H4zM18 15l2 6h-4z',
    desc: 'Drive lightning into the ground and push up spikes of fused glass that trap enemies. Current arcs between the spikes, then a final surge shatters them.' }),
  syn({ id: 'meltdown', name: 'Meltdown', powers: ['radiation', 'fire'], cd: 50, cost: 55, anim: 'castTwo', dmg: [140, 180], life: 6, cast: meltdown,
    pal: pal(0xe08a48, 0xf5e2b8, 0xa8c070, 0x3e3832), icon: 'M12 3c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-4 2-7 2 1 3 3 3 5M12 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
    desc: 'Pour fire and radiation into one spot until the ground melts. Molten geysers erupt for 4 seconds before the spot detonates and leaves irradiated ground.' }),
  syn({ id: 'falloutShroud', name: 'Fallout Shroud', powers: ['radiation', 'shadow'], cd: 35, cost: 40, anim: 'roar', dmg: [125, 160], life: 8, cast: shroud, range: 18,
    pal: pal(0x8fb48a, 0xd8e4d0, 0x7a6c94, 0x34303c), icon: 'M12 3c4 0 6 4 6 8v10l-3-2-3 2-3-2-3 2V11c0-4 2-8 6-8zM10 10h.01M14 10h.01',
    desc: 'Surround yourself with a cloud of irradiated darkness for 6 seconds. It blinds and weakens enemies inside, pulls them closer, and reduces the damage you take before bursting outward.' }),
  syn({ id: 'isotopeSwarm', name: 'Isotope Swarm', powers: ['radiation', 'telekinesis'], cd: 35, cost: 45, anim: 'lift', dmg: [130, 170], life: 7, cast: swarm,
    pal: pal(0x9cc27c, 0xe4ecd4, 0xa898c0, 0x4a4a44), icon: 'M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4M5 6h.01M19 7h.01M18 18h.01M6 17h.01M8 4a9 9 0 0 1 9 1M20 11a9 9 0 0 1-1 5M14 21a9 9 0 0 1-6-2M3 13a9 9 0 0 1 1-4',
    desc: 'Tear chunks of rubble from the ground, irradiate them, and hold enemies in the air. Hurl the chunks at them, then slam them into the ground.' }),
  syn({ id: 'ballLightningWell', name: 'Ball Lightning Well', powers: ['lightning', 'gravity'], cd: 45, cost: 50, anim: 'castForward', dmg: [140, 180], life: 7, cast: ballWell,
    pal: pal(0x86a8dc, 0xe8eaf4, 0x8a78b0, 0x2c2a32), icon: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6M4 12a8 8 0 0 1 8-8M20 12a8 8 0 0 1-8 8M17 3l-1 3h3l-1 3M6 16l-1 3h3l-1 3',
    desc: 'Open a gravity well that pulls in enemies and loose objects. Ball lightning circles inside it and shocks them, then the well collapses and throws everything outward.' }),
  syn({ id: 'cherenkovCascade', name: 'Cherenkov Cascade', powers: ['lightning', 'radiation'], cd: 30, cost: 45, anim: 'castForward', dmg: [125, 165], life: 6, cast: cascade,
    pal: pal(0x5f9ad8, 0xd6ecf8, 0x7cc0b0, 0x46505a), icon: 'M3 18l5-6 4 3 4-8 5 3M14 4l2 3 3 1M7 9l1 3M3 21h18',
    desc: 'Fire a radioactive discharge that jumps from enemy to enemy and grows stronger with each jump. The charge then bursts back along the same path.' }),
  syn({ id: 'fusionIgnition', name: 'Fusion Ignition', powers: ['lightning', 'radiation', 'energy'], pts: 10, cd: 60, cost: 60, anim: 'powerUp', dmg: [180, 200], life: 7, cast: fusion, range: 80,
    pal: pal(0xd8c8a8, 0xf8f4ea, 0x8aa8d0, 0x4a4642), icon: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
    desc: 'Compress radioactive plasma with lightning and feed it energy until it ignites. The plasma lashes the area below, then explodes with the force of a small sun.' }),
];
