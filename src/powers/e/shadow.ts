import type { BaseMoveEvent, Entity, HeroSocket, PowerDef, Prop, Vec3 } from '@/contracts';
import { ability, branch, center, flat, isBig, isProp, makeK, svg, tree, type K } from './kit';
import { v3, rnd, clamp01, easeOut, R, type Fx } from './vfx/core';
import { SHADOW, DRAIN, smoke, wisps, tether, slash, tendril, impact, implode, distort, feel, sfx, light, floorAt, auraTick, embers, dust, grit } from './vfx/fx';
import * as S from './shadowFx';

interface Pall { c: Vec3; r: number; until: number }
interface State {
  veils: Map<object, number>;
  landSpeed: number;
  palls: Pall[];
  nightUntil: number;
  /** Healing allowance in level-1 health, refilled over time. */
  thirst: number; thirstT: number;
  dots: Map<Entity, number>;
  hooks: {
    siphon: ((e: Entity | null, p: Vec3) => void)[];
    grasp: ((c: Vec3, r: number, dur: number, foes: Entity[]) => void)[];
    pall: ((z: Pall, dur: number) => void)[];
    drain: ((amount: number) => void)[];
  };
}
const st = (k: K) => k.rt.state.sh as State;
const PROC = ['proc'];

// ---------- shared behaviour ----------
const chestOf = (e: Entity) => { const o = v3(); return () => center(e, o); };
const handOf = (k: K, s: HeroSocket = 'handR') => { const o = v3(); return () => (k.pl.avatar ? k.pl.avatar.socketWorld(s, o) : center(k.pl, o)); };
const head = (e: Entity) => v3(e.position.x, e.position.y + e.height * 0.88, e.position.z);
const up = (p: Vec3, y: number) => v3(p.x, p.y + y, p.z);
const dirOf = (k: K, e: BaseMoveEvent) => (e.dir && e.dir.lengthSq() > 1e-4 ? flat(e.dir) : k.fwd());
const free = (k: K, e: Entity) => k.canHold(e) && k.ctx.kit.held?.() !== e && !e.statuses.has('held');
const isNight = (k: K) => {
  const r = k.ctx.render, h = r?.timeOfDay ?? 12;
  return (r?.uniforms?.night?.value ?? 0) > 0.5 || h < 6 || h >= 19;
};
const target = (k: K, range: number) => {
  const a = k.aim(range);
  const reach = (x: Entity) => Math.hypot(x.position.x - k.pos.x, Math.max(0, x.position.y - k.pos.y, k.pos.y - x.position.y - x.height), x.position.z - k.pos.z) - x.radius;
  const e = a.e && reach(a.e) <= range ? a.e : k.nearest(a.p, 8) ?? k.nearest(k.pos, range * 0.6);
  return { e, p: e ? center(e) : a.p, dir: e ? center(e).sub(k.chest()).normalize() : a.dir };
};
const spot = (k: K, range: number) => { const t = target(k, range); return t.e ? k.ground(t.e.position) : k.aimGround(range); };
const moveTarget = (k: K, e: BaseMoveEvent, r = 12) => e.targets.find((x) => x.alive) ?? k.inCone(k.chest(), dirOf(k, e), r, 0.8)[0] ?? k.nearest(k.pos, r);
const front = (k: K, e: BaseMoveEvent, d = 2) => k.ground(k.pos.clone().addScaledVector(dirOf(k, e), d));

function feed(k: K, amount: number) {
  // Draining a crowd can't heal faster than about 3% of max health a second, with room for a burst.
  const s = st(k);
  s.thirst = Math.min(15, s.thirst + Math.max(0, k.now - s.thirstT) * 3); s.thirstT = k.now;
  amount = Math.min(amount, s.thirst);
  if (amount <= 0) return;
  s.thirst -= amount;
  k.heal(amount);
  for (const h of st(k).hooks.drain) h(amount);
}
/** Damage a foe and drink part of its life. */
function drink(k: K, e: Entity, dmg: number, heal: number, id: string, vis = true, proc = false) {
  const from = chestOf(e);
  const d = k.hit(e, dmg, { id, tags: proc ? PROC : ['drain'] });
  if (d > 0) feed(k, heal);
  if (vis) S.drain(k.fx, chestOf(k.pl), from, 0.5, 0.14 + k.m * 0.1, k.m * 0.6);
  return d;
}
function blind(k: K, e: Entity, dur: number, vis = true) {
  k.status(e, 'blind', dur);
  if (vis && e.alive) S.blindfold(k.fx, head(e), Math.min(3, e.height / 1.8), k.m);
}
function scare(k: K, e: Entity, dur: number) {
  if (!k.cd('fear' + e.id, dur + 3)) return;
  k.status(e, 'fear', dur);
  if (e.alive) wisps(k.fx, head(e), 4 + k.m * 4, 0.35, SHADOW, 0.4, 2.5);
}
function bind(k: K, e: Entity, dur: number, vis = true) {
  k.status(e, 'root', dur);
  if (vis && e.alive) {
    const h = Math.min(e.height, 8);
    S.snare(k.fx, e.position, Math.min(e.radius, 4), h, dur, k.m * 0.6, SHADOW, chestOf(e));
    S.coil(k.fx, () => e.position, Math.min(e.radius, 4) + 0.15, h * 0.8, dur, SHADOW, 1 + Math.round(k.m));
  }
}
/** Lingering drain, refreshed rather than stacked. */
function leech(k: K, e: Entity, dur: number, dps: number, id: string) {
  const s = st(k), live = (s.dots.get(e) ?? 0) > k.now;
  s.dots.set(e, k.now + dur);
  if (live) return;
  const c = S.coil(k.fx, () => e.position, Math.min(e.radius, 3) + 0.1, Math.min(e.height, 6), dur, DRAIN, 1);
  k.every(dur, 0.5, (i) => {
    if (!e.alive) { c.kill(); return; }
    drink(k, e, dps * 0.5, dps * 0.2, id, i % 2 === 0, true);
  }, () => { if ((s.dots.get(e) ?? 0) <= k.now + 0.1) s.dots.delete(e); });
}

/** Stacked avatar transparency; k.loop restores it on end and dispose. */
function veil(k: K, opacity: number, dur: number) {
  const s = st(k), key = {};
  const apply = () => k.pl.avatar?.setOpacity(Math.min(1, ...s.veils.values()));
  s.veils.set(key, opacity); apply();
  let acc = 0;
  k.loop(dur, (_t, dt) => { acc += dt * 20; while (acc >= 1) { acc--; auraTick(k.fx, k.pos, SHADOW, k.m + 0.4); } }, () => { s.veils.delete(key); apply(); });
}
function trail(k: K, dur: number, w = 0.5) {
  const tr = k.fx.trail({ style: R.smoke, c: SHADOW.ink, c2: SHADOW.mid, w: w * k.sc(0.6) }, 0.4 + k.m * 0.3), o = v3();
  k.loop(dur, () => { tr.push(center(k.pl, o), k.fx.time); }, () => { tr.alive = false; });
}
function glide(k: K, to: Vec3, dur = 0.25) {
  const from = k.pos.clone(), d = to.clone().sub(from);
  S.sink(k.fx, from, k.m, 0.8);
  S.seep(k.fx, from, to, 0.6 * k.sc(0.6), 0.7);
  veil(k, 0.15, dur + 0.1);
  trail(k, dur);
  k.dash(d.multiplyScalar(1 / dur), dur, undefined, () => { if (!k.disposed) S.sink(k.fx, k.pos, k.m, 0.8); });
}

/** Tendrils seize a prop, hoist it and hurl it at a point. */
function hoist(k: K, x: Prop, aim: () => Vec3, delay = 0) {
  k.after(delay, () => {
    if (x.held || x.health <= 0) return;
    const from = x.position.clone(), gy = floorAt(k.fx, from), lift = 2 + x.radius;
    k.hold(x);
    const fx = S.snare(k.fx, from, x.radius, lift + 1, 0.7, k.m * 0.5, SHADOW, () => x.position);
    S.ink(k.fx, from, x.radius + 1, 2);
    let v: Vec3 | undefined;
    k.loop(0.45, (t) => {
      const u = easeOut(t / 0.45);
      x.position.set(from.x, from.y + lift * u, from.z); k.place(x);
      if (t >= 0.45) {
        v = aim().sub(x.position);
        const L = Math.max(1, v.length()), T = Math.max(0.25, L / 30);
        v.multiplyScalar(1 / T); v.y += 0.5 * 20 * T;
        v.clampLength(0, 45);
      }
    }, (ab) => {
      fx.forEach((f) => f.kill());
      k.release(x, ab ? undefined : v ?? v3(0, 2, 0));
      if (!ab) { smoke(k.fx, v3(from.x, gy + 0.5, from.z), 4, 1, SHADOW, 2, 1); }
    });
  });
}
/** Tendrils lift a foe and slam it down. */
function slam(k: K, e: Entity, h: number, dmg: number, id: string, to?: Vec3, dest = 0) {
  const from = e.position.clone(), end = to ? k.ground(to) : k.ground(from), dur = 0.9;
  const land = (x: Entity) => {
    const g = k.ground(x.position);
    k.hit(x, dmg, { id, tags: PROC, status: ['stun', 1] });
    impact(k.fx, up(g, 0.5), SHADOW, 0.8); S.roll(k.fx, g, 3, 6);
    if (dest) { k.wreckSoft(g, 3, dest); dust(k.fx, g, 4, 2); }
  };
  if (!free(k, e)) { k.after(0.4, () => land(e)); return; }
  const fx = S.snare(k.fx, from, e.radius, h, dur, k.m * 0.5, SHADOW, chestOf(e));
  k.carry(e, dur, (t, out) => {
    out.lerpVectors(from, end, t);
    out.y += h * (t < 0.7 ? easeOut(t / 0.7) : 1 - Math.pow((t - 0.7) / 0.3, 2));
  }, (x) => { fx.forEach((f) => f.kill()); x.position.y = Math.max(x.position.y, end.y); land(x); });
}
function drag(k: K, e: Entity, to: Vec3, speed: number, from: Vec3 = k.sock('handL')) {
  S.lash(k.fx, from, center(e), 0.14 * k.sc(0.6), 0.45, SHADOW, k.m * 0.5);
  if (isBig(e)) k.status(e, 'slow', 1.5, 0.4); else k.pull(e, to, speed);
}
/** Track a thrown object or enemy to its landing point. */
function followThrown(k: K, e: BaseMoveEvent, fn: (p: Vec3) => void) {
  const x: Prop | Entity | undefined = e.prop ?? e.targets[0];
  if (!x) return;
  const o = v3(), get = () => (isProp(x) ? o.copy(x.position) : center(x, o));
  const tr = k.fx.trail({ style: R.smoke, c: SHADOW.ink, c2: SHADOW.mid, w: Math.min(1.5, x.radius + 0.3) }, 0.35);
  if (isProp(x)) { k.follow(x, (p) => { tr.alive = false; fn(k.ground(p)); }, (p) => tr.push(p, k.fx.time), 2.5); return; }
  const last = x.position.clone();
  k.loop(2, (t) => {
    last.copy(x.position); tr.push(get(), k.fx.time);
    if (!x.alive) return false;
    if (t > 0.25 && (!x.statuses.has('held') && x.velocity.length() < 4 || last.y - floorAt(k.fx, last) < 0.3)) return false;
  }, (ab) => { tr.alive = false; if (!ab) fn(k.ground(last)); });
}
function onLand(k: K, fn: (speed: number, p: Vec3) => void) {
  k.onMove(['land'], (e) => { const sp = (e as BaseMoveEvent & { speed?: number }).speed; if (sp !== undefined) fn(sp, k.ground(k.pos)); else k.after(0, () => fn(st(k).landSpeed, k.ground(k.pos))); });
}

// ---------- icons ----------
const I = {
  power: svg('<path d="M12 3c-4 0-7 3.5-7 8 0 4 2 6 2 10l2.5-2 2.5 2 2.5-2 2.5 2c0-4 2-6 2-10 0-4.5-3-8-7-8z"/><path d="M9 11l2 1M15 11l-2 1"/>'),
  siphon: svg('<path d="M3 19c4-1 4-8 9-8s5-5 9-6"/><path d="M5 22c4-2 5-7 9-7s4-3 7-4"/><circle cx="19" cy="5" r="2"/>'),
  grasp: svg('<path d="M3 21h18M7 21c-2-6 2-9 0-14M12 21c3-5-2-10 1-18M17 21c2-5-1-8 2-12"/>'),
  pall: svg('<path d="M6 17a4 4 0 010-8 6 6 0 0111-1 4.5 4.5 0 011 9z"/><path d="M8 21h8M10 13l4 0"/>'),
  night: svg('<path d="M2 21h20"/><path d="M4 21C4 10 8 4 12 4s8 6 8 17"/><path d="M8 21c0-6 2-9 4-11 2 2 4 5 4 11"/><path d="M10 8h.01M14 8h.01"/>'),
};

// ---------- actives ----------
const abilities = [
  ability({
    id: 'shadow.siphon', name: 'Siphon', powerId: 'shadow', icon: I.siphon, kind: 'instant', cooldown: 0.5, energy: 0, range: 40, preferredSlot: 'primary', anim: 'castOne',
    description: 'You lash out with a strand of shadow that drains life from the target and heals you.',
    cast(k) {
      const { e, p, dir } = target(k, 40), hand = k.muzzle(1);
      const end = e ? p : hand.clone().addScaledVector(dir, Math.min(40, hand.distanceTo(p)));
      S.lash(k.fx, hand, end, 0.16 * k.sc(0.8), 0.4, SHADOW, k.m);
      wisps(k.fx, hand, 3 + k.m * 4, 0.25, SHADOW, 0.2, 1);
      sfx(k.fx, 'shadow.drain', hand, 0.6, rnd(0.9, 1.1));
      if (e) {
        impact(k.fx, end, DRAIN, 0.3 + k.m * 0.4);
        drink(k, e, 14, 1.5, 'shadow.siphon');
      } else {
        impact(k.fx, end, SHADOW, 0.3);
        k.wreckSoft(end, 1.2, 3, dir);
      }
      for (const h of st(k).hooks.siphon) h(e, end);
    },
  }),
  ability({
    id: 'shadow.grasp', name: 'Grasping Shadows', powerId: 'shadow', icon: I.grasp, cooldown: 9, energy: 20, range: 40, preferredSlot: 'slot1', anim: 'castGround',
    description: 'You send your shadow across the ground, where tendrils erupt and hold enemies in place.',
    cast(k) {
      k.use('graspN');
      const c = spot(k, 40), r = 6 * k.sc(0.4), dur = 3.5;
      S.seep(k.fx, k.pos, c, 0.8 * k.sc(0.6), 0.7);
      S.thicket(k.fx, c, r, 2.6 * k.sc(0.6), dur, k.m);
      feel(k.fx, c, 0.3, SHADOW); sfx(k.fx, 'shadow.grasp', c, 0.9, 0.8);
      const foes = k.aoe(c, r, 26, { id: 'shadow.grasp', dest: 8 + k.m * 10 });
      foes.forEach((e, i) => bind(k, e, dur, i < 6));
      for (const h of st(k).hooks.grasp) h(c, r, dur, foes);
    },
  }),
  ability({
    id: 'shadow.pall', name: 'Blinding Pall', powerId: 'shadow', icon: I.pall, cooldown: 12, energy: 20, range: 35, preferredSlot: 'slot2', anim: 'castTwo',
    description: 'You pour out a bank of darkness that blinds and slows every enemy inside it.',
    cast(k) {
      k.use('pallN');
      const s = st(k), follow = k.has('creepingPall');
      const z: Pall = { c: follow ? k.ground(k.pos) : spot(k, 35), r: 7 * k.sc(0.4), until: k.now + 6 };
      const dur = 6;
      if (!follow) S.lash(k.fx, k.sock('handL'), up(z.c, 1.5), 0.3, 0.5, SHADOW, k.m);
      S.roll(k.fx, z.c, z.r, 12 + k.m * 10);
      sfx(k.fx, 'shadow.pall', z.c, 0.8, 0.7);
      const fx = S.pall(k.fx, z.c, z.r, dur, k.m, follow ? () => z.c : undefined);
      s.palls.push(z);
      if (follow) k.loop(dur, () => { z.c.copy(k.pos); z.c.y = floorAt(k.fx, z.c); });
      k.every(dur, 0.5, (i) => {
        k.foes(z.c, z.r).forEach((e, j) => { blind(k, e, 1.5, i % 3 === 0 && j < 4); k.status(e, 'slow', 1, 0.35); });
      }, (ab) => { s.palls = s.palls.filter((x) => x !== z); if (ab) fx.forEach((f) => f.kill()); });
      for (const h of s.hooks.pall) h(z, dur);
    },
  }),
  ability({
    id: 'shadow.devouringNight', name: 'Devouring Night', powerId: 'shadow', icon: I.night, cooldown: 60, energy: 70, range: 45, preferredSlot: 'slot3', anim: 'castUp',
    description: 'You release all of your shadow into a mass of night overhead. It drains and terrifies every enemy beneath it before its tendrils crush the area.',
    cast(k) {
      k.use('devouringNightN');
      const c = spot(k, 45), r = 12 * k.sc(0.4), h = 9 * k.sc(0.4), dur = 6, top = up(c, h), id = 'shadow.devouringNight';
      st(k).nightUntil = k.now + dur;
      S.sink(k.fx, k.pos, k.m, 1.5);
      S.lash(k.fx, k.chest(), top, 0.7, 0.9, SHADOW, 1);
      S.nightfall(k.fx, c, r, h, dur, k.m);
      k.ctx.render?.fx?.desaturate(0.25, dur); k.darken(dur);
      feel(k.fx, c, 0.8, SHADOW, true); sfx(k.fx, 'shadow.ultimate', c, 1, 0.6);
      veil(k, 0.5, dur);
      k.zone(c, r, dur, 0.5, (foes, i) => {
        foes.forEach((e, j) => {
          if (i === 0 || i === 6) scare(k, e, 2.5);
          k.status(e, 'slow', 1, 0.5);
          if (!isBig(e)) k.pull(e, c, 5);
          drink(k, e, 11, 0.5, id, false);
          if (j < 3 && i % 3 === 0) S.drain(k.fx, () => top, chestOf(e), 0.9, 0.4, k.m * 0.3);
          if (j < 3 && i % 3 === 1) S.snare(k.fx, e.position, Math.min(e.radius, 4), Math.min(e.height, 8) * 1.5, 1.2, 0.5, SHADOW, chestOf(e));
        });
        if (i % 4 === 1) S.drain(k.fx, chestOf(k.pl), () => top, 1.2, 0.5, k.m);
        if (i % 3 === 2) {
          const a = rnd(0, 6.28), q = v3(c.x + Math.cos(a) * r * 0.6, c.y, c.z + Math.sin(a) * r * 0.6);
          S.crush(k.fx, q, 4, k.m, SHADOW, true); k.wreckSoft(q, 6, 30);
        }
      }, () => {
        implode(k.fx, up(c, 2), r * 0.7, DRAIN, 0.5);
        k.after(0.5, () => {
          S.crush(k.fx, c, r * 0.8, k.m, SHADOW);
          feel(k.fx, c, 1, SHADOW, true);
          k.aoe(c, r, 110, { id, tags: ['aoe', 'ultimate'], dest: 70, up: 8, kb: 6 });
        });
      });
    },
  }),
];

// ---------- Hunger ----------
const hunger = branch('shadow', 'hunger', 0, [
  [
    ['forkedLash', 'Forked Lash', 'Your Siphon splits on impact and drains up to two more enemies nearby.', (k) => {
      st(k).hooks.siphon.push((e, p) => {
        k.proc('forkedLash');
        const more = k.sorted(p, 12).filter((x) => x !== e).slice(0, 2);
        for (const x of more) { S.lash(k.fx, p, center(x), 0.12 * k.sc(0.6), 0.4, SHADOW, k.m * 0.5); drink(k, x, 6, 0.8, 'shadow.forkedLash'); }
        if (!more.length) {
          S.lash(k.fx, k.sock('handL'), p, 0.12, 0.4, DRAIN, k.m * 0.5);
          if (e) drink(k, e, 5, 0.5, 'shadow.forkedLash', false);
        }
      });
    }],
    ['leechKick', 'Leeching Kick', 'Your kicks leave a coil of shadow on the target that keeps draining it for a few seconds.', (k) => {
      k.onMove(['kick'], (e) => {
        k.proc('leechKick');
        slash(k.fx, k.chest(), dirOf(k, e), 1.8 * k.sc(0.5), DRAIN, { tilt: 0.1 });
        const ts = e.targets.length ? e.targets : [moveTarget(k, e, 8)].filter((x): x is Entity => !!x);
        for (const x of ts) if (x.alive) leech(k, x, 3, 6, 'shadow.leechKick');
      });
    }],
  ],
  [
    ['sapping', 'Sapping Touch', 'Siphon saps the target\'s strength, so its attacks deal less damage for several seconds.', (k) => {
      st(k).hooks.siphon.push((e, p) => {
        k.proc('sapping');
        wisps(k.fx, p, 5 + k.m * 5, 0.4, DRAIN, 0.5, -1.5);
        if (e) k.status(e, 'weaken', 5, 0.2);
      });
    }],
    ['lastBreath', 'Last Breath', 'When you kill an enemy, your shadow drinks what life remains and restores health and energy.', (k) => {
      k.onKill((e) => {
        k.proc('lastBreath');
        const from = center(e);
        feed(k, 6); k.energy(10);
        if (k.cd('lastBreathFx', 0.15)) { S.drain(k.fx, chestOf(k.pl), () => from, 0.7, 0.3, k.m); S.ink(k.fx, e.position, 1.5, 3, DRAIN); }
      });
    }],
  ],
  [
    ['gorged', 'Gorged Shroud', 'Life you drain also thickens the shadow around your body into a shield that absorbs damage.', (k) => {
      let pool = 0;
      st(k).hooks.drain.push((n) => {
        k.proc('gorged');
        pool = Math.min(10, pool + n * 0.4);
        if (!k.cd('gorged', 1)) return;
        const room = 15 - (k.pl.statuses.get('shield')?.magnitude ?? 0) / k.rt.dmg(1);
        if (room > 0) k.buff('shield', 6, Math.min(pool, room));
        S.coil(k.fx, () => k.pos, 0.6, 1.8, 1.2, DRAIN, 1 + Math.round(k.m));
        pool = 0;
      });
    }],
    ['desperate', 'Desperate Thirst', 'When you fall below 30% health, strands of shadow burst from you and drain every enemy nearby.', (k) => {
      k.onHurt(() => {
        if (k.pl.health > k.pl.maxHealth * 0.3 || !k.cd('desperate', 20)) return;
        k.proc('desperate');
        const r = 14 * k.sc(0.4);
        implode(k.fx, k.chest(), 6, DRAIN, 0.6); S.ink(k.fx, k.pos, 5, 3, DRAIN);
        k.sorted(k.pos, r).slice(0, 8).forEach((e, i) => drink(k, e, 18, 6, 'shadow.desperate', i < 6, true));
        k.heal(10);
        k.ctx.render?.fx?.tint(0x300810, 0.3, 1);
      });
    }],
  ],
  [['sharedVein', 'Shared Vein', 'Each melee hit sends strands from your target into other nearby enemies and drains them too.', (k) => {
    k.onMove('melee', (e) => {
      if (!k.cd('sharedVein', 0.6)) return;
      k.proc('sharedVein');
      const src = e.targets[0], from = src ? center(src) : up(front(k, e), 1.2);
      const others = k.sorted(from, 10).filter((x) => !e.targets.includes(x)).slice(0, 3);
      for (const x of others) { S.lash(k.fx, from, center(x), 0.1, 0.35, DRAIN); drink(k, x, 6, 1.2, 'shadow.sharedVein', false, true); }
      if (!others.length) { embers(k.fx, from, 8, 3, DRAIN); if (src) drink(k, src, 4, 1, 'shadow.sharedVein', true, true); }
    });
  }]],
  [['thirstingPool', 'Thirsting Pool', 'Your finisher spills a pool of hungry shadow that drains every enemy standing in it.', (k) => {
    k.onMove(['finisher'], (e) => {
      k.proc('thirstingPool');
      const t = e.targets[0], c = t ? k.ground(t.position) : front(k, e, 2.5), r = 4.5 * k.sc(0.5);
      S.thicket(k.fx, c, r, 1.2, 4, k.m, DRAIN, 4);
      k.zone(c, r, 4, 0.5, (foes, i) => {
        foes.forEach((x, j) => { drink(k, x, 3.5, 1, 'shadow.thirstingPool', j < 2 && i % 2 === 0, true); k.status(x, 'slow', 0.8, 0.3); });
        wisps(k.fx, up(c, 0.3), 4, 0.5, DRAIN, r * 0.7, 1.5);
      });
    });
  }]],
  [['creepingHunger', 'Creeping Hunger', 'Strands of your shadow creep along the ground on their own and feed on the nearest enemies.', (k) => {
    k.every(Infinity, 2, () => {
      if (!k.pl.alive) return;
      const foes = k.sorted(k.pos, 16).slice(0, 2);
      if (!foes.length) return;
      k.proc('creepingHunger');
      for (const e of foes) { S.seep(k.fx, k.pos, e.position, 0.4, 0.8, DRAIN); drink(k, e, 12, 1.5, 'shadow.creepingHunger', true, true); }
    });
  }]],
  [['famine', 'Great Famine', 'Casting Siphon unleashes a vast hunger around you for eight seconds. Dozens of strands drain every enemy in reach and leave them exposed.', (k) => {
    st(k).hooks.siphon.push(() => {
      if (!k.cd('famine', 40)) return;
      k.proc('famine');
      const r = 18 * k.sc(0.4), dur = 8, c = k.ground(k.pos), me = chestOf(k.pl);
      S.thicket(k.fx, c, r * 0.7, 5, dur, k.m, DRAIN, 7);
      S.coil(k.fx, () => k.pos, 1.2, 3, dur, DRAIN, 3);
      distort(k.fx, me(), 10, 1, 1, 1.2); light(k.fx, me(), DRAIN, 3, 2);
      feel(k.fx, c, 0.7, DRAIN, true); sfx(k.fx, 'shadow.ultimate', c, 0.9, 0.8);
      k.ctx.render?.fx?.tint(0x2a0a10, 0.25, dur);
      k.every(dur, 0.75, (i) => {
        if (i % 3 === 0) { S.roll(k.fx, k.pos, r * 0.6, 14, DRAIN); S.ink(k.fx, k.pos, r * 0.6, 3, DRAIN); }
        k.sorted(k.pos, r).slice(0, 12).forEach((e, j) => {
          k.status(e, 'vulnerable', 2, 0.25);
          drink(k, e, 9, 0.5, 'shadow.famine', false, true);
          if (j < 6 && (i + j) % 2 === 0) S.drain(k.fx, me, chestOf(e), 1.4, 0.3, 0.5);
        });
      });
    });
  }, { capstone: true }]],
]);

// ---------- Grasp ----------
const grasp = branch('shadow', 'grasp', 2, [
  [
    ['graspN', 'Grasping Shadows', 'Unlocks Grasping Shadows. Tendrils erupt from the ground and hold enemies in an area.', (k) => k.proc('graspN'), { grants: 'shadow.grasp', icon: I.grasp }],
    ['longReach', 'Reaching Tendrils', 'Tendrils stretch from your arms when you grab, letting you seize enemies and heavy objects such as cars from a distance.', (k) => {
      let stop: (() => void) | null = null;
      k.kit({
        id: 'longReach',
        stats: (s) => { s.grabRange = Math.max(s.grabRange, 18); s.maxLiftMass = Math.max(s.maxLiftMass, 2500); s.canGrabEnemies = true; s.maxGrabEnemyMass = Math.max(s.maxGrabEnemyMass, 1500); },
        after: (e) => {
          if (e.move !== 'grab') return;
          const x = e.prop ?? e.targets[0] ?? k.ctx.kit.held?.();
          if (!x) return;
          k.proc('longReach');
          stop?.();
          const get = isProp(x) ? () => x.position : chestOf(x);
          S.lash(k.fx, k.sock('handR'), get(), 0.2, 0.5, SHADOW, k.m);
          const fx: Fx[] = k.own(() => [tether(k.fx, handOf(k, 'handR'), get, SHADOW, Infinity, 0.18, 2), tether(k.fx, handOf(k, 'back'), get, SHADOW, Infinity, 0.14, 1)]);
          stop = k.loop(30, (t) => { if (t > 0.1 && k.ctx.kit.held?.() !== x) return false; }, () => { fx.forEach((f) => f.kill()); stop = null; });
        },
      });
    }],
  ],
  [
    ['constrict', 'Constrict', 'The tendrils of Grasping Shadows keep squeezing held enemies, damaging them and leaving them vulnerable.', (k) => {
      st(k).hooks.grasp.push((c, r, dur) => {
        k.proc('constrict');
        k.zone(c, r, dur, 0.5, (foes, i) => foes.forEach((e, j) => {
          k.hit(e, 6, { id: 'shadow.constrict', tags: ['proc', 'dot'], status: ['vulnerable', 1.5, 0.2] });
          if (j < 4 && i % 2) impact(k.fx, center(e), SHADOW, 0.25);
        }));
      });
    }],
    ['whipThrow', 'Whipping Throw', 'Tendrils whip whatever you throw with extra force. Where it lands, they burst out and bind nearby enemies.', (k) => {
      k.kit({
        id: 'whipThrow',
        stats: (s) => { s.throwSpeed *= 1.3; s.throwDamage *= 1.3; },
        after: (e) => {
          if (e.move !== 'throw') return;
          k.proc('whipThrow');
          slash(k.fx, k.chest(), dirOf(k, e), 2.2 * k.sc(0.5), SHADOW, { tilt: 1.4 });
          followThrown(k, e, (p) => {
            const r = 5 * k.sc(0.5);
            S.thicket(k.fx, p, r, 2.2, 2.5, k.m, SHADOW, 4);
            k.aoe(p, r, 14, { id: 'shadow.whipThrow', dest: 12, tags: ['proc', 'aoe'] }).forEach((x, i) => bind(k, x, 2.5, i < 4));
          });
        },
      });
    }],
  ],
  [
    ['crushingGrip', 'Crushing Grip', 'Grasping Shadows also seizes nearby objects, drags them into the middle and smashes them down on your enemies.', (k) => {
      st(k).hooks.grasp.push((c, r) => {
        k.proc('crushingGrip');
        k.props(c, r + 12, 4000).slice(0, 4).forEach((x, i) => hoist(k, x, () => up(c, 0.5), i * 0.1));
        k.after(1, () => { S.crush(k.fx, c, r * 0.6, k.m); k.aoe(c, r, 24, { id: 'shadow.crushingGrip', dest: 25, tags: ['proc', 'aoe'] }); });
      });
    }],
    ['reel', 'Reeling Punch', 'Your punches throw out a tendril that snags an enemy out of reach and drags it to you.', (k) => {
      k.onMove(['punch'], (e) => {
        if (!k.cd('reel', 1.5)) return;
        k.proc('reel');
        const d = dirOf(k, e), hand = k.sock('handR');
        const t = k.inCone(k.chest(), d, 16, 0.6).find((x) => !e.targets.includes(x)) ?? k.sorted(k.pos, 16).find((x) => !e.targets.includes(x));
        if (t) { drag(k, t, k.pos.clone().addScaledVector(d, 1.5), 22, hand); k.hit(t, 6, { id: 'shadow.reel', tags: PROC }); }
        else S.lash(k.fx, hand, hand.clone().addScaledVector(d, 8), 0.14, 0.4, SHADOW, k.m);
      });
    }],
  ],
  [['hurl', 'Hurling Tendrils', 'Your finisher sends tendrils to grab nearby objects and hurl them at your enemies. The tendrils also slam the ground ahead of you.', (k) => {
    k.onMove(['finisher'], (e) => {
      if (!k.cd('hurl', 3)) return;
      k.proc('hurl');
      const t = moveTarget(k, e, 20), at = t ? center(t) : up(front(k, e, 8), 1);
      k.props(k.pos, 18, 3000).slice(0, 3).forEach((x, i) => hoist(k, x, () => (t?.alive ? center(t) : at.clone()), i * 0.12));
      const g = front(k, e, 3);
      S.crush(k.fx, g, 3 * k.sc(0.5), k.m);
      k.aoe(g, 3.5 * k.sc(0.4), 12, { id: 'shadow.hurl', dest: 15, tags: ['proc', 'aoe'] });
    });
  }]],
  [['skySnare', 'Sky Snare', 'Your air attack drives tendrils into the ground that hoist nearby enemies up and slam them back down.', (k) => {
    k.onMove(['airAttack'], () => {
      if (!k.cd('skySnare', 3)) return;
      k.proc('skySnare');
      const g = k.ground(k.pos);
      S.lash(k.fx, k.chest(), g, 0.3, 0.4, SHADOW, k.m);
      S.ink(k.fx, g, 6, 3); S.roll(k.fx, g, 6, 10);
      k.sorted(g, 10).slice(0, 5).forEach((x) => slam(k, x, 4, 18, 'shadow.skySnare', undefined, 12));
    });
  }]],
  [['rending', 'Rending Line', 'Grasping Shadows sends a line of huge tendrils tearing onward through the street, breaking through walls and throwing enemies into the air.', (k) => {
    st(k).hooks.grasp.push((c) => {
      k.proc('rending');
      const d = flat(c.clone().sub(k.pos));
      let next = 0;
      k.wave(c, d, 22, 30, 3.5, (e) => {
        k.hit(e, 34, { id: 'shadow.rending', tags: PROC, up: isBig(e) ? 0 : 12, kb: isBig(e) ? 0 : 4, status: ['stun', 1.2] });
      }, (p, dist) => {
        if (dist < next) return;
        next += 3;
        const side = v3(-d.z, 0, d.x).multiplyScalar(rnd(-2, 2)), q = p.clone().add(side);
        tendril(k.fx, up(q, -0.2), 5 * k.sc(0.6), 0.5 * k.sc(0.5), SHADOW, 1.3);
        S.ink(k.fx, p, 3, 3); smoke(k.fx, up(p, 1), 3, 1.5, SHADOW, 3, 1.2); grit(k.fx, p, 8, 10);
        k.fx.debris(p, 4, 8, 0.2);
        k.wreck(up(p, 1), 4, 35, d);
      }, { ground: true });
    });
  }]],
  [['colossus', 'Colossal Grasp', 'Grasping Shadows raises colossal tendrils that lift every enemy and object in a wide area, then crush them together hard enough to blast holes in nearby buildings.', (k) => {
    st(k).hooks.grasp.push((c) => {
      if (!k.cd('colossus', 15)) return;
      k.proc('colossus');
      const r = 11 * k.sc(0.4), core = up(c, 5);
      S.ink(k.fx, c, r, 6); S.roll(k.fx, c, r, 20);
      const n = 6 + Math.round(k.m * 4);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 6.28, b = v3(c.x + Math.cos(a) * r * 0.8, c.y - 0.3, c.z + Math.sin(a) * r * 0.8);
        const bb = b.clone().add(v3(rnd(-3, 3), 0, rnd(-3, 3)));
        tendril(k.fx, bb, 16, rnd(0.4, 0.7) * k.sc(0.3), SHADOW, rnd(1.8, 2.4), { toward: up(core, rnd(2, 9)).add(v3(rnd(-4, 4), 0, rnd(-4, 4))), delay: rnd(0, 0.4) });
        if (i % 2) tendril(k.fx, b.clone().lerp(c, rnd(0.3, 0.6)), rnd(7, 11) * k.sc(0.3), 0.5 * k.sc(0.3), SHADOW, 2, { delay: rnd(0.1, 0.5) });
      }
      feel(k.fx, c, 0.8, SHADOW, true); sfx(k.fx, 'shadow.ultimate', c, 1, 0.5);
      k.sorted(c, r).slice(0, 10).forEach((e) => slam(k, e, 8, 45, 'shadow.colossus', c.clone().add(v3(rnd(-2, 2), 0, rnd(-2, 2)))));
      k.props(c, r + 10, 15000, true).slice(0, 6).forEach((x, i) => hoist(k, x, () => up(c, 1), i * 0.05));
      k.after(1, () => {
        S.crush(k.fx, c, r * 0.8, k.m);
        feel(k.fx, c, 1, SHADOW, true);
        k.aoe(c, r, 60, { id: 'shadow.colossus', dest: 85, tags: ['proc', 'aoe'], kb: 10, up: 6 });
      });
    });
  }, { capstone: true }]],
]);

// ---------- Dread ----------
const dread = branch('shadow', 'dread', 4, [
  [
    ['pallN', 'Blinding Pall', 'Unlocks Blinding Pall. You pour out a bank of darkness that blinds and slows enemies inside it.', (k) => k.proc('pallN'), { grants: 'shadow.pall', icon: I.pall }],
    ['inkEyes', 'Ink in the Eyes', 'Your punches smear shadow across the target\'s eyes and blind it for a moment.', (k) => {
      k.onMove(['punch'], (e) => {
        k.proc('inkEyes');
        const p = k.chest().addScaledVector(dirOf(k, e), 1.3);
        smoke(k.fx, p, 2 + k.m * 3, 0.4, SHADOW, 1.5, 0.7);
        for (const x of e.targets) blind(k, x, 1.5);
      });
    }],
  ],
  [
    ['smother', 'Smother', 'The darkness of your Blinding Pall chokes enemies inside it, damaging and weakening them.', (k) => {
      st(k).hooks.pall.push((z, dur) => {
        k.proc('smother');
        k.every(dur, 0.5, (i) => k.foes(z.c, z.r).forEach((e, j) => {
          k.hit(e, 5, { id: 'shadow.smother', tags: ['proc', 'dot'], status: ['weaken', 1.5, 0.2] });
          if (j < 3 && i % 3 === 0) S.coil(k.fx, () => e.position, Math.min(e.radius, 3) + 0.2, Math.min(e.height, 6), 1.4, SHADOW, 1);
        }));
      });
    }],
    ['loom', 'Looming Blow', 'Your finisher throws up a towering shape of your own shadow that terrifies enemies in front of you.', (k) => {
      k.onMove(['finisher'], (e) => {
        if (!k.cd('loom', 4)) return;
        k.proc('loom');
        const d = dirOf(k, e);
        S.shade(k.fx, k.ground(k.pos.clone().addScaledVector(d, -1)), 2.2 * k.sc(0.6), 1.6, d);
        S.roll(k.fx, front(k, e, 3), 5, 10);
        sfx(k.fx, 'shadow.fear', k.pos, 0.7, 0.7);
        for (const x of k.inCone(k.chest(), d, 12, 1.1)) scare(k, x, 2.5);
      });
    }],
  ],
  [
    ['creepingPall', 'Walking Dark', 'Your Blinding Pall now forms around you and moves with you. Standing inside it, you are harder to hit.', (k) => {
      st(k).hooks.pall.push(() => { k.proc('creepingPall'); S.sink(k.fx, k.pos, k.m, 1.3); });
      k.guard((i) => (st(k).palls.some((z) => z.c.distanceTo(k.pos) < z.r) ? { ...i, amount: i.amount * 0.7 } : i));
    }],
    ['startle', 'Startling Burst', 'When you are hit, shadow bursts off your body and sends your attacker and nearby enemies fleeing.', (k) => {
      k.onHurt((src) => {
        if (!k.cd('startle', 10)) return;
        k.proc('startle');
        impact(k.fx, k.chest(), SHADOW, 1); S.roll(k.fx, k.pos, 6, 12);
        const set = new Set(k.foes(k.pos, 8));
        if (src && src !== k.pl && src.team === 'monster') { set.add(src); S.lash(k.fx, k.chest(), center(src), 0.2, 0.4); }
        for (const e of set) scare(k, e, 2);
      });
    }],
  ],
  [['dreadPresence', 'Dread Presence', 'Your shadow stretches toward nearby enemies every few seconds and frightens them. At night it reaches further and the fear lasts longer.', (k) => {
    k.every(Infinity, 5, () => {
      if (!k.pl.alive) return;
      const night = isNight(k) || st(k).nightUntil > k.now, foes = k.sorted(k.pos, night ? 20 : 14).slice(0, night ? 5 : 3);
      if (!foes.length) return;
      k.proc('dreadPresence');
      S.ink(k.fx, k.pos, night ? 5 : 3, 2.5);
      for (const e of foes) { S.seep(k.fx, k.pos, e.position, 0.5, 0.8); scare(k, e, night ? 2.5 : 1.5); }
    });
  }]],
  [['contagion', 'Spreading Panic', 'When you kill an enemy, its shadow spills over those around it, blinding and terrifying them.', (k) => {
    k.onKill((e) => {
      if (!k.cd('contagion', 1)) return;
      k.proc('contagion');
      const c = k.ground(e.position), r = 8 * k.sc(0.4);
      S.ink(k.fx, c, r * 0.7, 3); S.roll(k.fx, c, r, 12); smoke(k.fx, center(e), 6, 1.2, SHADOW, 4, 1.2);
      k.foes(c, r).forEach((x, i) => { blind(k, x, 3, i < 4); scare(k, x, 2); });
    });
  }]],
  [['paranoia', 'Paranoia', 'Shapes moving inside your Blinding Pall confuse enemies so they turn on each other.', (k) => {
    st(k).hooks.pall.push((z, dur) => {
      k.proc('paranoia');
      k.every(dur, 1.5, () => {
        const foes = k.foes(z.c, z.r);
        foes.forEach((e, i) => {
          k.status(e, 'confuse', 2.5);
          const o = foes[(i + 1) % foes.length];
          if (i < 4 && o !== e && !isBig(e)) {
            slash(k.fx, center(e), flat(o.position.clone().sub(e.position)), 1.5 + e.radius, SHADOW);
            k.hit(o, 6, { id: 'shadow.paranoia', tags: PROC });
          }
        });
      });
    });
  }]],
  [['dreadTitan', 'Dread Titan', 'Casting Blinding Pall raises your shadow into a colossal figure. It terrifies every enemy around it and lashes them with huge tendrils.', (k) => {
    st(k).hooks.pall.push((z) => {
      if (!k.cd('dreadTitan', 25)) return;
      k.proc('dreadTitan');
      const dur = 8, r = 22 * k.sc(0.4), s = 6 * k.sc(0.5), d = flat(z.c.clone().sub(k.pos)), base = k.ground(z.c.clone().addScaledVector(z.c.distanceTo(k.pos) < 2 ? k.fwd() : d, 10));
      S.shade(k.fx, base, s, dur, d.clone().negate());
      S.roll(k.fx, base, r * 0.5, 20); S.ink(k.fx, base, r * 0.5, dur);
      k.ctx.render?.fx?.desaturate(0.5, dur);
      feel(k.fx, base, 0.8, SHADOW, true); sfx(k.fx, 'monster.roar', base, 1, 0.5);
      const hand = up(base, s * 1.2);
      k.zone(base, r, dur, 1, (foes, i) => {
        foes.forEach((e, j) => {
          if (i % 3 === 0) scare(k, e, 3);
          k.status(e, 'vulnerable', 1.5, 0.25);
          if (j < 4) {
            S.lash(k.fx, hand, center(e), 0.6, 0.5, SHADOW, k.m);
            k.hit(e, 18, { id: 'shadow.dreadTitan', tags: PROC });
            if (j === 0) { const g = k.ground(e.position); S.crush(k.fx, g, 4, k.m, SHADOW, i % 2 === 1); k.wreckSoft(g, 6, 40); }
          }
        });
      });
    });
  }, { capstone: true }]],
]);

// ---------- Umbral ----------
const umbral = branch('shadow', 'umbral', 6, [
  [
    ['sinkDodge', 'Sink and Rise', 'When you dodge, you sink into your shadow and flow further along the ground before rising again.', (k) => {
      k.onMove(['dodge'], (e) => {
        k.proc('sinkDodge');
        glide(k, k.pos.clone().addScaledVector(dirOf(k, e), 9), 0.28);
        sfx(k.fx, 'shadow.teleport', k.pos, 0.6, 1);
      });
    }],
    ['spring', 'Shadow Spring', 'Tendrils push off the ground when you jump, launching you higher. You can push off your own shadow once more in midair.', (k) => {
      k.pl.locomotion.jumpSpeed *= 1.6; k.pl.locomotion.airJumps += 1;
      k.onMove(['jump'], (e) => {
        k.proc('spring');
        if (e.step > 0) { smoke(k.fx, k.pos, 6, 0.8, SHADOW, 3, 0.8, -1); wisps(k.fx, k.pos, 8, 0.5, SHADOW, 0.6, -3); }
        else { S.thicket(k.fx, k.pos, 1.3, 2.2, 0.7, k.m, SHADOW, 3); }
        trail(k, 0.6, 0.35);
      });
    }],
  ],
  [
    ['ambush', 'Ambush', 'Your sprint attack carries you through shadow to an enemy ahead, and you rise beside it with a cutting sweep.', (k) => {
      k.kit({
        id: 'ambush',
        before: (e) => {
          if (e.move !== 'sprintAttack' || !k.cd('ambush', 2)) return;
          k.proc('ambush');
          const t = moveTarget(k, e, 20), from = k.pos.clone();
          const to = t ? k.beside(t, true, 1) : k.ground(from.clone().addScaledVector(dirOf(k, e), 8));
          S.sink(k.fx, from, k.m); S.seep(k.fx, from, to, 0.7, 0.6);
          k.blink(to); S.sink(k.fx, k.pos, k.m);
          if (t) {
            const d = flat(t.position.clone().sub(k.pos));
            k.pl.yaw = Math.atan2(-d.x, -d.z); e.dir = d;
            if (!e.targets.includes(t)) e.targets.push(t);
            e.damage.amount *= 1.5;
          }
          slash(k.fx, k.chest(), dirOf(k, e), 2.5 * k.sc(0.6), SHADOW, { arc: 3.2 });
        },
      });
    }],
    ['flow', 'Flowing Shadow', 'While sprinting you half melt into shadow and move faster, leaving a trail of darkness that slows enemies.', (k) => {
      k.pl.locomotion.sprintSpeed *= 1.5;
      k.onMove(['sprint'], () => {
        k.proc('flow');
        if (!k.cd('flow', 0.45)) return;
        veil(k, 0.45, 0.55); trail(k, 0.5, 0.6);
        const c = k.ground(k.pos);
        S.ink(k.fx, c, 2, 3);
        k.zone(c, 3, 2.5, 0.5, (foes) => foes.forEach((x) => k.status(x, 'slow', 1, 0.4)));
      });
    }],
  ],
  [
    ['decoy', 'Cast-Off Shadow', 'Dodging leaves your shadow standing behind you. Enemies chase the decoy until it bursts and blinds them.', (k) => {
      k.onMove(['dodge'], (e) => {
        if (!k.cd('decoy', 5)) return;
        k.proc('decoy');
        const c = k.ground(e.origin ?? k.pos);
        S.shade(k.fx, c, 1.1, 2.5, dirOf(k, e).negate());
        k.zone(c, 14, 2.5, 0.5, (foes) => foes.forEach((x) => { k.status(x, 'slow', 1, 0.3); if (x.position.distanceTo(c) > 2.5) k.pull(x, c, 8); }), () => {
          smoke(k.fx, up(c, 1), 10, 1.4, SHADOW, 6, 1.2); S.roll(k.fx, c, 6, 10);
          k.aoe(c, 7, 10, { id: 'shadow.decoy', dest: 0, tags: ['proc', 'aoe'] }).forEach((x, i) => blind(k, x, 2.5, i < 4));
        });
      });
    }],
    ['softLanding', 'Swallowing Fall', 'Your shadow catches you when you land, so falls never hurt. It splashes outward and roots nearby enemies, reaching further after a hard fall.', (k) => {
      k.pl.locomotion.noFallDamage = true;
      onLand(k, (speed, g) => {
        if (speed < 8) return;
        k.proc('softLanding');
        const f = clamp01((speed - 8) / 30), r = (3 + f * 7) * k.sc(0.4);
        S.ink(k.fx, g, r, 3); S.roll(k.fx, g, r, 8 + f * 12);
        if (f > 0.3) { S.thicket(k.fx, g, r * 0.7, 2 + f * 2, 1.2, k.m, SHADOW, 4); feel(k.fx, g, 0.2 + f * 0.5, SHADOW); }
        k.aoe(g, r, 5 + f * 20, { id: 'shadow.softLanding', dest: f > 0.5 ? 10 + f * 20 : 0, tags: ['proc', 'aoe'] }).forEach((x, i) => bind(k, x, 1.5 + f * 1.5, i < 4));
      });
    }],
  ],
  [['slip', 'Slip Aside', 'Every few seconds, part of an incoming hit passes through you as you turn to shadow. The attacker is left blinded.', (k) => {
    k.guard((i) => {
      if (i.amount <= 0 || !k.cd('slip', 4)) return i;
      k.proc('slip');
      veil(k, 0.3, 0.6); smoke(k.fx, k.chest(), 6, 0.8, SHADOW, 2.5, 0.9);
      const src = i.source;
      if (src && src !== k.pl && src.team === 'monster') k.after(0, () => blind(k, src, 2));
      return { ...i, amount: i.amount * 0.6 };
    });
  }]],
  [['drift', 'Drifting Dark', 'After you jump, your shadow spreads beneath you and slows your fall, carrying you further through the air.', (k) => {
    k.pl.locomotion.maxFallSpeed = Math.min(k.pl.locomotion.maxFallSpeed, 14);
    k.pl.locomotion.airControl = Math.max(k.pl.locomotion.airControl, 1);
    let on = false;
    k.onMove(['jump'], () => {
      k.proc('drift');
      if (on) return;
      on = true;
      let acc = 0;
      const c = k.own(() => S.coil(k.fx, () => k.pos, 1.1, 0.5, Infinity, SHADOW, 2));
      k.loop(8, (t, dt) => {
        if (t > 0.3 && k.pl.onGround) return false;
        acc += dt * 16;
        while (acc >= 1) { acc--; S.wisp(k.fx, k.pos.x + rnd(-1, 1), k.pos.y, k.pos.z + rnd(-1, 1), 0.5, SHADOW, -0.5); }
      }, () => { c.kill(); on = false; });
    });
  }]],
  [['wake', 'Cutting Wake', 'Enemies you pass while dodging or sprinting are cut by the edge of your trailing shadow and left vulnerable.', (k) => {
    const cut = (r: number) => {
      slash(k.fx, k.chest(), k.fwd(), r * 0.7, SHADOW, { arc: 4.5, tilt: 0.15 });
      for (const x of k.foes(k.pos, r)) { k.hit(x, 10, { id: 'shadow.wake', tags: PROC, status: ['vulnerable', 4, 0.2] }); impact(k.fx, center(x), SHADOW, 0.3); }
    };
    k.onMove(['dodge'], () => { k.proc('wake'); cut(5 * k.sc(0.4)); k.after(0.25, () => cut(5 * k.sc(0.4))); });
    k.onMove(['sprint'], () => { if (k.nearest(k.pos, 5) && k.cd('wake', 0.8)) { k.proc('wake'); cut(5); } });
  }]],
  [['devouringNightN', 'Devouring Night', 'Unlocks Devouring Night. A mass of your shadow fills the sky, drains and terrifies everything beneath it, then crushes the area.', (k) => k.proc('devouringNightN'), { grants: 'shadow.devouringNight', icon: I.night, capstone: true }]],
]);

const T = tree([...hunger, ...grasp, ...dread, ...umbral], {
  'shadow.siphon': 'forkedLash sapping famine',
  'shadow.grasp': 'constrict crushingGrip rending colossus',
  'shadow.pall': 'smother creepingPall paranoia dreadTitan',
  melee: 'leechKick sharedVein thirstingPool reel hurl skySnare inkEyes loom ambush',
  throw: 'longReach whipThrow',
  jump: 'spring softLanding drift',
  dodge: 'sinkDodge decoy wake',
  sprint: 'flow',
  defense: 'gorged desperate startle slip',
  passive: 'lastBreath creepingHunger dreadPresence contagion',
});

export const shadow: PowerDef = {
  id: 'shadow', name: 'Dark Manipulation', tagline: 'Your shadow is alive, and it is hungry.',
  description: 'Command living shadow that flows from your body. Drain life, seize enemies with tendrils, blind and terrify them, and move through darkness. Your melee hits drain a little life.',
  color: '#6e5cb0', color2: '#0a090d', damageType: 'shadow', icon: I.power,
  branches: [
    { id: 'hunger', name: 'Hunger', description: 'Drain life from your enemies to sustain yourself.' },
    { id: 'grasp', name: 'Grasp', description: 'Seize, hurl and crush with shadow tendrils.' },
    { id: 'dread', name: 'Dread', description: 'Blind enemies with darkness and break them with fear.' },
    { id: 'umbral', name: 'Umbral', description: 'Sink into your shadow and move through it.' },
  ],
  baseAbility: 'shadow.siphon', abilities, talents: T.talents,
  install(rt) {
    const k = makeK(rt, SHADOW, 'shadow', 'shadow');
    const s: State = { veils: new Map(), landSpeed: 0, palls: [], nightUntil: 0, thirst: 15, thirstT: 0, dots: new Map(), hooks: { siphon: [], grasp: [], pall: [], drain: [] } };
    rt.state.sh = s;
    k.on(k.ctx.events.on('player:landed', (e) => { s.landSpeed = e.speed; }));
    k.on(() => { if (s.veils.size) { s.veils.clear(); k.pl.avatar?.setOpacity(1); } });
    k.onMove('melee', (e) => {
      const t = e.targets[0];
      if (!t) return;
      feed(k, 1 * Math.min(3, e.targets.length));
      const from = center(t);
      S.drain(k.fx, chestOf(k.pl), () => from, 0.35, 0.1, 0);
    });
    if (k.m > 0.1) {
      let acc = 0;
      rt.run((dt) => { acc += dt * k.m * 7; while (acc >= 1) { acc--; if (k.pl.alive) auraTick(k.fx, k.pos, SHADOW, k.m); } });
    }
    T.install(k);
  },

  preview: S.preview, previewDistance: 13, previewHeight: 2,
};
