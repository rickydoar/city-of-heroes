import type { Entity, Prop, Vec3 } from '@/contracts';
import { K, T, V, ability, above, around, clamp, definePower, flat, isProp, mid, rand } from './core';
import { blockObj, chunkObj, fissure, launchFoe, shrapnel, slabObj, spikeDown, trackThrown } from './constructs';
import { PAL } from './fx/fx';
import { findBuilding, hasDestruction, tearSection } from './building';

const pal = PAL.strength;
const liftLimit = (k: K) => (k.has('busToss') ? 8000 : 3000);

function slam(k: K, at: Vec3, r: number, dmg: number, main = true, o: { d?: number; rim?: boolean } = {}) {
  k.fx.quake(at, r, pal, k.m, { rim: o.rim });
  const hit = (main ? k.blast.bind(k) : k.aoe.bind(k))(at, r, dmg, { kb: 9, up: 11, d: o.d ?? 12 + k.m * 30, st: ['stun', 0.8] });
  k.scatter(at, r, 12, 4);
  k.s.onSlam?.(at, r);
  return hit;
}

/** Spring across the ground to a target in one bound. */
function lunge(k: K, t: Entity, end: (dir: Vec3) => void, speed = 60) {
  const d = flat(t.position.clone().sub(k.pos));
  const to = t.position.clone().addScaledVector(d, -(t.radius + 1.1));
  k.ph.dustBurst(k.pos, 1, 4, { dir: d.clone().negate(), a: 0.4 });
  k.fx.sfx('whoosh', k.pos, 0.7, 1.1);
  k.dashTo(to, speed, { arc: Math.min(2.5, to.distanceTo(k.pos) * 0.12), anim: 'dash', end: () => { if (t.alive) { k.face(d); end(d); } } });
}

// ---------- Super leap ----------
function superLeap(k: K) {
  const L = k.p.locomotion, prevFall = L.noFallDamage; L.noFallDamage = true; k.cleanup(() => { L.noFallDamage = prevFall; });
  const G = 26;
  let state: 'idle' | 'air' = 'idle', charge = 0, airT = 0, apex = 0, charging = false, committed = false, kickT = 0, wallN: Vec3 | null = null, wallT = 0;
  const launch = (v: Vec3, c: number) => {
    k.p.velocity.copy(v); k.pos.y += 0.1; k.p.onGround = false; k.face(v);
    state = 'air'; airT = 0; apex = k.pos.y; wallN = null;
    k.play('jump', 0.5);
    k.fx.sfx('whoosh', k.pos, 1, 0.7); k.ctx.cam.fovKick(5 + c * 8, 0.5);
  };
  const leap = (c: number) => {
    k.use('leap');
    const w = k.p.wishDir(V()), g = k.ground(k.pos);
    committed = c > 0.5 && k.use('plunge');
    let v: Vec3;
    if (committed) {
      // A ballistic arc fixed at takeoff: the hero picks the landing spot before leaving the ground.
      const to = k.aimGround(k.lv(60, 110)).sub(k.pos), T2 = 1.1 + to.length() / 90;
      v = V(to.x / T2, to.y / T2 + 0.5 * G * T2, to.z / T2);
    } else {
      const power = 0.45 + c * 0.55, moving = w.lengthSq() > 0.01;
      v = (moving ? flat(w) : k.facing()).multiplyScalar(k.lv(16, 34) * power * (moving ? 1 : 0.15)).setY(k.lv(20, 34) * (0.75 + c * 0.5));
    }
    launch(v, c);
    k.ph.dustRing(g, 3 + c * 4 + k.m * 3, 14, { a: 0.5, life: 2 });
    k.ph.cracks(g, 2 + c * 3 + k.m * 2, 6); k.ph.chunks(g, 8 + c * 14, 8, 0.12); k.ph.grit(g, 20, 10);
    if (k.m > 0.4 || committed) k.ph.pressure(g, 6 + c * 6, { ground: true, k: 0.8 });
    k.s.onLeap?.(g, c);
  };
  k.pre('jump', (e) => { if (!k.p.flying && e.step === 0 && k.p.onGround) e.cancelled = true; }, false);
  const kick = (n: Vec3) => {
    k.use('wallKick'); kickT = k.t; wallN = null; committed = false;
    const w = k.p.wishDir(V()), out = flat(n);
    const d = w.lengthSq() > 0.01 ? flat(w).addScaledVector(out, 0.8).normalize() : out;
    const at = k.chest().addScaledVector(out, -0.5);
    k.ph.cracks(at, 2.2, 8, out); k.ph.chunks(at, 14, 9, 0.18, { dir: out, kind: 2 }); k.ph.dustBurst(at, 1.2, 5, { dir: out });
    k.smash(at, 2.5, 10); k.aoe(at, 5, 12, { kb: 12, d: 0 });
    launch(d.multiplyScalar(k.lv(20, 30)).setY(k.lv(20, 28)), 0.6);
  };
  k.override('strength.leap', 15, (dt) => {
    const inp = k.ctx.input, p = k.p;
    if (p.flying) { if (state !== 'idle') k.lines(0); state = 'idle'; charging = false; return false; }
    if (state === 'idle') {
      if (!charging && inp.pressed('jump') && p.onGround && p.controlEnabled !== false) { charging = true; charge = 0; }
      if (!charging) return false;
      charge = Math.min(1, charge + dt * 1.6);
      p.velocity.x *= 0.8; p.velocity.z *= 0.8; p.velocity.y = 0;
      // the pavement gives way under the crouch
      if (charge > 0.3 && k.cd('crouch', 0.12)) { k.ph.grit(k.pos, 5, 4); k.ph.dustBurst(k.pos, 0.6, 1, { a: 0.3, life: 1 }); }
      if (!inp.down('jump') || charge >= 1) { charging = false; leap(charge < 0.3 ? 0.2 : charge); }
      else p.avatar.setLocomotion('land', 0);
      return true;
    }
    airT += dt;
    if (wallN) {
      // clinging to the wall for a moment
      wallT += dt; p.velocity.set(0, -1, 0); k.step(dt);
      p.avatar.setLocomotion('jump', 0);
      if (inp.pressed('jump') || (inp.down('jump') && wallT > 0.12)) kick(wallN);
      else if (wallT > 0.8 || p.onGround) wallN = null;
      return true;
    }
    if (!committed) { const w = p.wishDir(V()); p.velocity.x += w.x * 8 * dt; p.velocity.z += w.z * 8 * dt; }
    p.velocity.y -= G * dt;
    apex = Math.max(apex, k.pos.y);
    const wall = k.step(dt, { water: true });
    k.lines(clamp((p.velocity.length() - 20) / 50, 0, 0.6));
    if (wall && !committed && k.has('wallKick') && k.t - kickT > 0.3 && airT > 0.15) { wallN = flat(wall); wallT = 0; k.face(wallN.clone().negate()); return true; }
    if (wall && k.cd('leapWall', 0.4)) k.smash(k.chest(), 2.5, committed ? 30 : 8);
    p.avatar.setLocomotion(p.velocity.y > 0 ? 'jump' : 'fall', p.velocity.length());
    if (p.onGround && k.ctx.world.isWater(p.position.x, p.position.z) && k.pos.y <= k.ctx.world.seaLevel + 0.1) { state = 'idle'; k.lines(0); k.ph.splash(above(k.pos, k.ctx.world.seaLevel - k.pos.y), 5); return true; }
    if ((p.onGround && airT > 0.1) || airT > 8) {
      state = 'idle'; k.lines(0); p.velocity.multiplyScalar(0.2);
      const f = clamp((apex - k.pos.y) / 25, 0.2, 1.5) + (committed ? 0.8 : 0);
      const g = k.pos.clone();
      k.play(f > 0.5 ? 'landHard' : 'land', 0.6);
      k.ph.dustRing(g, 3 + f * 4, 12, { a: 0.5 }); k.fx.shake(0.2 + f * 0.3);
      if (committed) { committed = false; slam(k, g, k.lv(10, 16), 40, false, { d: 35 }); k.scatter(g, 16, 18); }
      else if (f > 0.5 && !k.has('craterMaker')) { k.fx.quake(g, 3 + f * 4 + k.m * 3, pal, k.m * 0.7); k.aoe(g, 4 + f * 4, 8 + f * 14, { kb: 10, up: 7, d: 6 + f * 14 }); }
      k.s.onLand?.(g, f);
    }
    return true;
  });
}

// ---------- actives ----------
const groundSlam = ability('strength.slam', 'Ground Slam', 'Drive both fists into the street. The pavement bursts outward, throwing nearby enemies into the air.', 'quake', 7, 20, (k) => {
  const go = () => {
    const at = k.ground(k.pos), r = k.lv(8, 15);
    k.play('slam', 0.6);
    slam(k, at, r, 35);
    if (k.use('doubleHammer')) k.wait(0.55, () => { k.play('slam', 0.5); slam(k, k.ground(k.pos), r * 1.3, 22, false); });
    if (k.use('faultline')) fissure(k, at, k.aimFlat(), k.lv(30, 45), { dmg: 26, w: 2.8, h: 3, d: 25 });
    if (k.use('shrapnel')) shrapnel(k, at, 14, r * 2.2, 14, { size: 0.4 });
    if (k.use('blockBreaker')) {
      k.toughen('bb', 2.5, 0.3);
      for (let i = 1; i <= 3; i++) k.wait(0.6 + i * 0.5, () => {
        const g = k.ground(k.pos), last = i === 3, R = last ? 34 : 16 + i * 4;
        k.play(i % 2 ? 'stomp' : 'slam', 0.45);
        k.fx.quake(g, R, pal, 1, { rim: last, power: last ? 1 : 0.6 });
        k.blast(g, R, last ? 80 : 25, { kb: last ? 22 : 6, up: last ? 20 : 12, d: last ? 90 : 45, st: ['stun', last ? 2.5 : 1], tags: ['ultimate'] });
        k.scatter(g, R, 24, 10);
        if (last) { k.scr.slowMo(0.4, 0.5); for (let j = 0; j < 5; j++) fissure(k, g, around(V(), 1, j * 1.2566 + rand(0, 0.5)), 32, { dmg: 20, w: 3, h: 3.5, d: 40 }); }
      });
    }
  };
  if (k.alt() > 2) { k.p.flying = false; k.dashTo(k.ground(k.pos.clone().addScaledVector(k.aimFlat(), 3)), 60, { end: go, anim: 'fall' }); }
  else k.wait(0.15, go);
}, { slot: 'slot1', anim: 'stomp', range: 10 });

const thunderclap = ability('strength.clap', 'Thunderclap', 'Clap your hands hard enough to blast a cone of air forward, knocking back enemies and cars and breaking walls.', 'clap', 8, 20, (k) => {
  k.wait(0.15, () => {
    const o = k.chest().addScaledVector(k.aimFlat(), 1), d = k.aimDir(); if (k.p.onGround) d.y = clamp(d.y, -0.1, 0.25); d.normalize();
    const len = k.lv(20, 38);
    k.ph.gust(o, d, len, 0.55, 1 + k.m * 0.6);
    k.ph.vaporRing(o, d, 2 + k.m * 2, { n: 24, a: 0.25, life: 0.5, drift: 8 });
    const hit = k.cone(len, 0.6, 32, { kb: 26, up: 8, st: ['stun', 1.5], d: 15 + k.m * 25, tags: ['aoe'] }, o, d);
    for (const p of k.props(o.clone().addScaledVector(d, len / 2), len / 2).filter((p) => p.position.clone().sub(o).normalize().dot(d) > 0.6).sort((a, b) => b.mass - a.mass).slice(0, 8)) k.fling(p, d.clone().multiplyScalar(20).setY(7), 20);
    k.fx.wave(o, 0.45, 0.5, len); k.fx.shake(0.6, 0.5); k.fx.sfx('thunder', o, 1, 1.2);
    if (k.use('concussion')) for (const e of hit) { k.st(e, 'vulnerable', 6, 0.3); k.st(e, 'weaken', 6, 0.3); }
  });
}, { slot: 'slot2', anim: 'clap' });

const charge = ability('strength.charge', 'Juggernaut Charge', 'Lower your shoulder and run straight through enemies, traffic and walls.', 'charge', 10, 25, (k) => {
  const d = k.aimFlat(); k.face(d);
  const seen = new Set<Entity>(), carried: { e: Entity; rel: (v?: Vec3) => void }[] = [];
  const speed = k.lv(34, 50), limit = k.lv(0.9, 1.3), shoved = new Set<Prop>(); let acc = 0, n = 0;
  const path: Vec3[] = [];
  k.s.charging = true; k.buff('invulnerable', 0.3);
  // A charge that would end inside a building carries on out the far side.
  k.drive('strength.charge', limit + 1.6, (dt, t) => {
    const w = k.p.wishDir(V()); if (w.lengthSq() > 0.1) d.lerp(flat(w), dt * 1.5).normalize();
    k.face(d); k.p.velocity.copy(d).multiplyScalar(speed).setY(-10);
    const ahead = k.chest().addScaledVector(d, 2.5);
    acc += dt;
    if (acc > 0.07) {
      acc = 0; n++; if (k.ctx.world.raycast(k.chest(), d, 6)) k.smash(ahead, 4, 30 + k.m * 30, d);
      const g = k.ground(k.pos);
      k.ph.dustBurst(g, 1.2 + k.m * 0.6, 1, { a: 0.22, dir: d.clone().negate(), up: 1.5, life: 1.4 }); k.ph.chunks(g, 3, 7, 0.1);
      if (n % 2 === 0) k.ph.cracks(g, 2.5, 6);
      if (k.ctx.world.raycast(k.chest(), d, 4)) { k.ph.chunks(ahead, 24, 16, 0.45, { dir: d, kind: 2, r: 2 }); k.ph.dustBurst(ahead, 3.5, 6); k.fx.shake(0.4); k.fx.sfx('collapse', ahead, 0.6); }
      if (k.use('plow')) { k.ph.buckle(g, d, 1.8, 1.6, 6); if (n % 2 === 0) path.push(g); }
    }
    k.step(dt, { noCollide: true, snap: 1.5 });
    k.lines(0.5);
    for (const e of k.foes(ahead, 3.5)) if (!seen.has(e)) {
      seen.add(e); k.hit(e, 35, { kb: 25, up: 10, dir: d, tags: ['melee'], st: ['stun', 1.2] }); k.ph.strike(mid(e), d, 1.4, k.m); k.fx.shake(0.3);
      if (k.use('bulldozer')) { const rel = k.hold(e, liftLimit(k)); if (rel) carried.push({ e, rel }); }
    }
    carried.forEach((c, i) => c.e.position.copy(ahead).add(V(-d.z, 0, d.x).multiplyScalar((i - carried.length / 2) * 1.2)).setY(k.pos.y));
    for (const p of k.props(ahead, 3.5, 30000)) {
      if (shoved.has(p)) continue; shoved.add(p);
      // knock traffic aside so it doesn't pile up in front
      const side = V(-d.z, 0, d.x); if (side.dot(p.position.clone().sub(k.pos)) < 0) side.negate();
      k.fling(p, d.clone().multiplyScalar(12).addScaledVector(side, rand(8, 12)).setY(rand(5, 8)), 30); if (p.surface === 'metal') k.ph.sparks(p.position, 25, 16, d);
    }
    if (t > limit && !k.inBuilding(k.pos)) return false;
  }, () => {
    k.s.charging = false; k.lines(0); k.p.velocity.multiplyScalar(0.15);
    k.ctx.world.collide(k.pos, 0.5, k.p.height);
    for (const c of carried) c.rel(d.clone().multiplyScalar(40).setY(12));
    const at = k.ground(k.pos.clone().addScaledVector(d, 2));
    k.play('landHard', 0.5);
    slam(k, at, 7 + carried.length * 2, 20 + carried.length * 8, false);
    if (k.use('unstoppable')) k.toughen('unstoppable', 3 + Math.min(5, seen.size), 0.6);
    if (path.length) for (let i = 1; i <= 10; i++) k.wait(i * 0.5, () => { for (const p of path) k.aoe(p, 3, 4, { kb: 0.1, up: 0, d: 0, st: ['slow', 1, 0.5] }); });
  }, 'sprint');
  k.cleanup(() => { k.s.charging = false; });
}, { slot: 'slot3', anim: 'dash', range: 40 });

const rampage = ability('strength.rampage', 'All-Out Rampage', 'Stop holding back for 12 seconds. You take far less damage, every punch smashes through a crowd and the building behind it, and every footfall cracks the street.', 'rage', 75, 70, (k) => {
  k.s.rampage = true; k.buff('empower', 12, 0.4); k.buff('haste', 12, 0.4); k.toughen('rampage', 12, 0.4);
  const at = k.ground(k.pos);
  k.scr.slowMo(0.4, 0.5); k.fx.sfx('monster.roar', at, 1, 0.8);
  k.fx.quake(at, 24, pal, 1); k.blast(at, 24, 70, { kb: 25, up: 16, d: 70, tags: ['ultimate'] });
  k.scatter(at, 28, 25, 12);
  let stepT = 0;
  k.during(12, (dt) => {
    stepT += dt;
    if (stepT > 0.4 && k.p.onGround && k.p.velocity.length() > 3) {
      stepT = 0; const g = k.ground(k.pos);
      k.ph.cracks(g, 4, 6); k.ph.tremor(g, 6, 0.6); k.fx.shake(0.15, 0.15);
      k.aoe(g, 7, 12, { kb: 12, up: 8, d: 25 });
    }
  }, () => { k.s.rampage = false; });
}, { slot: 'slot4', anim: 'roar' });

// ---------- tree ----------
export const strength = definePower({
  id: 'strength', name: 'Super Strength', tagline: 'Hit harder than physics allows.', color: '#d9894a', color2: '#f0dcc0', damageType: 'physical', icon: 'fist', pal,
  description: 'Raw muscle. Your punches and kicks hit far harder from the start. In time you leap over rooftops, hurl buses and tear up whole sections of street.',
  perk: { name: 'Superhuman Blows', description: 'Your punches and kicks hit much harder, knock enemies farther and crack walls and cars.', enhances: 'melee' },
  enh: {
    melee: 'haymaker uppercut cleave airJuggle lunge comboQuake bodySlam onePunch punt pressOn',
    throw: 'carToss ripSlab fastball bowling busToss shatter clubSwing blockToss',
    jump: 'leap craterMaker wallKick plunge launchpad', dodge: 'shoulderCheck',
    defense: 'catch ironSkin lastStand grounder', clap: 'concussion',
    slam: 'doubleHammer faultline shrapnel blockBreaker', charge: 'bulldozer plow unstoppable',
  },
  baseAbility: '', abilities: [groundSlam, thunderclap, charge, rampage],
  base(k) {
    k.stats((s) => { s.meleeDamage *= 1.8 + k.m * 0.8; s.meleeKnockback *= 1.4 + k.m * 0.8; s.meleeRange += 0.6 + k.m; s.meleeDestruction = Math.max(s.meleeDestruction, 6 + k.m * 24); s.throwDamage *= 1.5; s.maxLiftMass = Math.max(s.maxLiftMass, 200); });
    k.pre('melee', (e) => { e.damage.powerId = 'strength'; if (k.s.rampage) e.damage.amount *= 1.5; });
    k.on('melee', (e) => {
      if (e.cancelled) return;
      const fin = e.move === 'finisher' || e.move === 'sprintAttack' || e.move === 'airAttack';
      const at = e.targets[0] ? mid(e.targets[0]) : k.chest().addScaledVector(e.dir, 1.4);
      if (e.targets.length) {
        k.ph.strike(at, e.dir, fin ? 1.4 : 0.8, k.m);
        k.fx.shake(fin ? 0.35 : 0.15, 0.15); if (fin) k.scr.hitStop(0.06);
        k.fx.sfx(fin ? 'impact.heavy' : 'impact.medium', at, 0.8);
      } else {
        const h = k.ctx.world.raycast(k.chest(), e.dir, 3.5);
        if (h) {
          k.ph.strike(h.point, h.normal, 0.8, k.m * 0.6); k.ph.chunks(h.point, 10, 8, 0.16, { dir: h.normal, kind: 2 });
          // The kit already struck this wall; finishers punch through it.
          if (hasDestruction(k.ctx)) { if (fin) k.smash(h.point, 2.5, 14 + k.m * 22, e.dir); }
          else { k.ph.cracks(h.point, 1.6, 8, h.normal); k.smash(h.point, 2, 6 + k.m * 20, e.dir); }
        }
      }
      if (k.s.rampage && k.cd('rampHit', 0.25)) {
        const d = flat(e.dir);
        k.ph.gust(at, d, 18, 0.4, 1.2);
        for (const t of k.cone(18, 0.5, 30, { kb: 28, up: 10, d: 60 }, k.chest(), d).slice(0, 3)) launchFoe(k, t, d, 45, 20);
        k.ph.tremor(k.ground(at), 8); k.fx.shake(0.5);
      }
    });
  },
  tree: [
    { id: 'brawler', name: 'Brawler', desc: 'Punches, kicks and grappling.', icon: 'fist', nodes: [
      T('haymaker', 'Haymaker', 'Combo finishers punch enemies so hard they fly back, bowling over anyone behind them and breaking the walls they hit.', (k) => k.on('finisher', (e) => { for (const t of e.targets) launchFoe(k, t, e.dir, 38); })),
      T('uppercut', 'Skyline Uppercut', 'Your kick becomes an uppercut that knocks enemies high into the air.', (k) => { k.animFor((m) => (m === 'kick' ? 'uppercut' : null)); k.on('kick', (e) => { for (const t of e.targets) { t.velocity.set(0, 0, 0); k.push(t, V(0, 20, 0)); k.st(t, 'stun', 1.5); k.ph.dustRing(k.ground(t.position), 3, 8, { a: 0.4, life: 1.5 }); k.ph.airStreaks(mid(t), V(0, 1, 0), 12, 25, { spread: 0.2 }); } }); }),
      T('cleave', 'Backhand Sweep', 'You swing in a wide arc, hitting every enemy within arm\'s reach in front of you.', (k) => { k.stats((s) => { s.meleeArc = Math.max(s.meleeArc, 1.5); }); k.on('melee', (e) => { for (const t of k.inCone(4.5, 1.6, k.chest(), flat(e.dir))) if (!e.targets.includes(t)) { k.hit(t, 12, { kb: 12 }); k.ph.strike(mid(t), e.dir, 0.7, k.m * 0.5); } }); }),
      T('airJuggle', 'Hammer Fist', 'Attacking in mid-air hammers the enemy straight down, cratering the ground where they land.', (k) => k.on('airAttack', (e) => { if (e.step === 1) { if (k.alt() < 1.5) slam(k, k.ground(k.pos), 7, 18, false); else if (!k.sh.moveLock) k.dashTo(k.ground(k.pos), 60, { anim: 'fall', end: () => slam(k, k.ground(k.pos), 7, 18, false) }); return; } for (const t of e.targets.slice(0, 2)) spikeDown(k, t, (g) => slam(k, g, 6, 18, false)); })),
      T('lunge', 'Closing Lunge', 'Attacking an enemy who is out of reach makes you spring across the gap and hit them.', (k) => { const tr = k.trig(1.5); k.pre('melee', (e) => { if (e.targets.length || e.cancelled || k.sh.moveLock || k.p.flying) return; const t = k.target(25, 0.8); if (!t || t.position.distanceTo(k.pos) < 3.5 || !tr()) return; e.cancelled = true; lunge(k, t, (d) => { k.play('punch', 0.3); k.hit(t, 18, { kb: 14, up: 5, dir: d, tags: ['melee'] }); k.ph.strike(mid(t), d, 1.3, k.m); k.fx.shake(0.3); }); }, false); }),
      T('comboQuake', 'Heel Drop', 'Your finisher becomes a stomp that splits the pavement in a line ahead of you, tripping up enemies along it.', (k) => { k.animFor((m) => (m === 'finisher' ? 'stomp' : null)); k.on('finisher', (e) => fissure(k, k.pos, e.dir, 18, { dmg: 16, w: 1.8, h: 1.8, up: 10 })); }),
      T('clap', 'Thunderclap', 'New ability: clap your hands to blast a cone of air that knocks enemies and cars away.', undefined, { grants: 'clap', icon: 'clap' }),
      T('concussion', 'Rattled', 'Enemies caught in your Thunderclap are left dazed: they deal less damage and take more for several seconds.'),
      T('bodySlam', 'Body Slam', 'After four landed hits, your next strike grabs the enemy and slams them into the ground, stunning them and shaking everyone nearby.', (k) => { let n = 0; const tr = k.trig(); k.on('hit', (e) => { if (++n < 5) return; n = 0; tr(); const t = e.targets[0], g = k.ground(t.position); k.play('slam', 0.5); k.hit(t, 40, { st: ['stun', 2] }); t.velocity.set(0, -40, 0); slam(k, g, 8, 25, false, { d: 30 }); k.scr.hitStop(0.1); }, false); }),
      T('onePunch', 'One Punch', 'Every few seconds your finisher is a single full-force punch. It drives the target through everyone behind them, and the blast of air flattens the street and the buildings in its path.', (k) => { const tr = k.trig(5); k.on(['finisher', 'sprintAttack'], (e) => {
        if (!tr()) return;
        const d = flat(e.dir), o = k.chest().addScaledVector(d, 1);
        k.play('punch', 0.6); k.scr.hitStop(0.12); k.scr.slowMo(0.5, 0.3); k.fx.shake(0.9, 0.7); k.fx.sfx('explosion.large', o);
        k.ph.strike(o, d, 3, 1); k.ph.gust(o, d, 60, 0.22, 1.8); k.ph.tremor(k.ground(k.pos), 10);
        for (const t of e.targets) { k.hit(t, 80, { tags: ['melee'] }); launchFoe(k, t, d, 80, 40); }
        k.line(o, o.clone().addScaledVector(d, 60), 4.5, 60, { kb: 40, up: 10, dir: d, d: 80, st: ['stun', 2] });
        for (let i = 1; i < 8; i++) { const g = k.ground(o.clone().addScaledVector(d, i * 7)); k.wait(i * 0.03, () => { k.ph.cracks(g, 5, 8); for (const p of k.props(g, 6, 40000)) k.fling(p, d.clone().multiplyScalar(50).setY(10), 30); }); }
      }, false); }),
    ] },
    { id: 'wrecker', name: 'Wrecker', desc: 'Lift and throw heavier and heavier things.', icon: 'throw', nodes: [
      T('carToss', 'Heavy Lifter', 'Your grab can lift and throw cars, trees and lampposts.', (k) => { k.stats((s) => { s.maxLiftMass = Math.max(s.maxLiftMass, 4000); s.throwSpeed *= 1.6; s.throwDamage *= 1.8; s.grabRange += 1; }); k.on('throw', (e) => { if (e.prop) watchThrow(k, e.prop, e.dir); }); }),
      T('ripSlab', 'Street Ripper', 'Grabbing with nothing in reach tears a slab of pavement out of the ground for you to throw.', (k) => {
        const tr = k.trig(1);
        k.pre('grab', (e) => {
          if (k.s.hauling) { e.cancelled = true; k.s.releaseBlock?.(); return; }
          if (e.cancelled || e.targets.length || !k.p.onGround) return;
          // Street clutter and small litter don't get in the way of tearing up the block.
          const clutter = !!e.prop && (e.prop.mass < 300 || !!e.prop.anchored);
          if ((!e.prop || clutter) && k.s.blockReady?.()) { e.cancelled = true; tr(); heaveBlock(k); return; }
          if (e.prop || !tr()) return;
          e.prop = spawnSlab(k);
        }, false);
        k.pre('melee', (e) => { if (k.s.hauling) { e.cancelled = true; k.s.releaseBlock?.(); } }, false, true);
      }),
      T('fastball', 'Human Projectile', 'Grab monsters with your bare hands and throw them at their friends.', (k) => { k.stats((s) => { s.canGrabEnemies = true; s.maxGrabEnemyMass = Math.max(s.maxGrabEnemyMass, 1500); s.throwSpeed *= 1.2; }); k.on('throw', (e) => { const t = e.targets[0] ?? k.s.heldFoe; if (!e.prop && t) watchThrow(k, t, e.dir); k.s.heldFoe = null; }); k.run(() => { const h = k.ctx.kit.held(); if (h && !isProp(h)) k.s.heldFoe = h; }); }),
      T('bowling', 'Bowling Ball', 'You throw so hard that the object plows on through the first enemy it hits, crushing everyone in a line behind them.'),
      T('catch', 'Return to Sender', 'You catch incoming projectiles out of the air and throw them straight back at whoever fired.', (k) => { const tr = k.trig(2.5); k.guard((i) => { if (!k.isRanged(i) || !tr()) return; const src = i.source!; k.play('throw', 0.4); k.ph.strike(k.sock('handR'), k.facing(), 0.6); k.shoot(k.sock('handR'), src, { obj: chunkObj(k, 0.3), speed: 60, home: false, onHit: (p, e) => { if (e) k.hit(e, 25, { kb: 12, st: ['stun', 1] }); k.ph.strike(p, V(0, 1, 0), 1.2, k.m); k.ph.chunks(p, 6, 6, 0.1); } }); return null; }); }),
      T('busToss', 'Titan\'s Grip', 'Lift buses, trucks and giant monsters. Anything that heavy crushes everything where it lands.', (k) => k.stats((s) => { s.maxLiftMass = Math.max(s.maxLiftMass, 40000); s.maxGrabEnemyMass = Math.max(s.maxGrabEnemyMass, 8000); s.canGrabEnemies = true; s.throwDamage *= 1.4; })),
      T('punt', 'Punt', 'Punching or kicking a car or other loose object sends it flying forward into your enemies.', (k) => k.on('melee', (e) => { for (const p of k.props(k.chest().addScaledVector(e.dir, 2.5), 2.5, 20000).sort((a, b) => b.mass - a.mass).slice(0, 2)) { const t = k.target(50, 0.7); const d = t ? mid(t).sub(p.position).normalize() : flat(e.dir); k.fling(p, d.clone().multiplyScalar(45).add(V(0, 4, 0)), 35); k.ph.strike(p.position, d, 1.3, k.m); watchThrow(k, p, d); } })),
      T('shatter', 'Shatter Throw', 'Objects you throw break apart on impact, spraying fragments forward into the enemies behind.'),
      T('clubSwing', 'Improvised Club', 'Letting go of something you hold while enemies are close makes you smash it down through all of them first, then throw it.', (k) => { const tr = k.trig(1); k.pre('throw', (e) => { const h = e.prop ?? e.targets[0]; if (!h) return; const d = k.aimFlat(), r = 5 + h.radius * 1.5; const near = k.inCone(r, 1.5, k.chest(), d).filter((t) => t !== h); if (!near.length || !tr()) return; k.ph.airStreaks(k.chest(), d, 20, 20, { spread: 1 }); for (const t of near) { k.hit(t, 30, { kb: 22, up: 8, st: ['stun', 1] }); k.ph.strike(mid(t), d, 1.2, k.m); } const g = k.ground(k.pos.clone().addScaledVector(d, 3)); k.ph.tremor(g, 5); k.smash(g, r * 0.6, 25, d); k.fx.shake(0.4); }, false); }),
      T('blockToss', 'Tear Up the Block', 'Grab while facing a nearby building to tear a whole section out of it. In the open, grab with nothing heavy in reach to rip out a huge mass of roadbed. Heave it overhead and throw it to flatten everything where it lands.', (k) => { k.s.blockReady = k.trig(8); }, { req: ['ripSlab', 'shatter'] }),
    ] },
    { id: 'breaker', name: 'Earthbreaker', desc: 'Leap across the skyline and break the ground.', icon: 'jump', nodes: [
      T('leap', 'Super Leap', 'Your jump becomes a huge leap. Hold jump to crouch and clear entire buildings.', superLeap, { icon: 'jump' }),
      T('slam', 'Ground Slam', 'New ability: punch the ground to burst the pavement and throw nearby enemies into the air.', undefined, { grants: 'slam', icon: 'quake' }),
      T('craterMaker', 'Crater Maker', 'You come down from every leap feet first, smashing a crater that stuns nearby enemies.', (k) => k.hookOn('onLand', (g: Vec3, f: number) => slam(k, g, 6 + f * 5, 15 + f * 10, false))),
      T('doubleHammer', 'Double Hammer', 'Ground Slam strikes twice: you follow the first blow with a second, harder one.'),
      T('wallKick', 'Wall Kick', 'Leaping into a wall lets you grip it for a moment. Press or hold jump to kick off it in a new direction.'),
      T('faultline', 'Split the Street', 'Ground Slam drives one long crack through the pavement toward your aim, buckling it under everyone in the way.'),
      T('plunge', 'Committed Leap', 'A fully charged leap carries you in one long arc to the spot you aim at. You land fists first and flatten the area.'),
      T('launchpad', 'Explosive Takeoff', 'You push off so hard when you leap that the ground bursts and throws back anyone standing near you.', (k) => k.hookOn('onLeap', (g: Vec3) => { k.aoe(g, 7, 14, { kb: 16, up: 8, d: 10 }); k.ph.tremor(g, 7); })),
      T('shrapnel', 'Flying Pavement', 'Ground Slam breaks the road into chunks that fly outward and hit enemies farther away.'),
      T('blockBreaker', 'Block Breaker', 'Ground Slam becomes a barrage of blows on the street. The last one caves in the whole block and brings down the buildings around you.'),
    ] },
    { id: 'juggernaut', name: 'Juggernaut', desc: 'Charge through anything and take the hits.', icon: 'shield', nodes: [
      T('ironSkin', 'Unflinching', 'You take less damage, are much harder to knock back, and enemies who hit you up close stagger from the impact.', (k) => { const tr = k.trig(1.5); k.brace(() => 0.3); k.guard((i) => { const s = i.source; if (s && s !== k.p && s.position.distanceTo(k.pos) < 5 + s.radius && tr()) k.wait(0, () => { k.hit(s, 10, { kb: 14, up: 4, st: ['stun', 1] }); k.ph.strike(mid(s), flat(s.position.clone().sub(k.pos)), 1, k.m); }); return 0.85; }); }),
      T('charge', 'Juggernaut Charge', 'New ability: run straight through enemies, traffic and buildings.', undefined, { grants: 'charge', icon: 'charge' }),
      T('lastStand', 'Last Stand', 'When you are badly hurt you plant your feet, shrug off most damage for a few seconds, recover some health and shove everyone off you.', (k) => { const tr = k.trig(40); k.guard((i) => { if (k.p.health - i.amount < k.p.maxHealth * 0.35 && tr()) { k.wait(0, () => { k.heal(0.2); k.toughen('last', 5, 0.5); k.play('roar', 0.8); k.aoe(k.pos, 6, 15, { kb: 20, up: 6, st: ['stun', 1.5], d: 5 }); k.ph.tremor(k.ground(k.pos), 6); }); return 0.3; } }); }),
      T('bulldozer', 'Bulldozer', 'Juggernaut Charge scoops up the enemies you hit and carries them into a crushing pileup at the end.'),
      T('pressOn', 'Press the Attack', 'After a kill, your next melee attack lunges to the nearest enemy and hits harder. Each kill also restores a little health.', (k) => { k.onKill(() => { k.heal(0.04); k.s.press = k.t + 4; }); k.pre('melee', (e) => { if (!(k.s.press > k.t)) return; k.s.press = 0; e.damage.amount *= 1.6; if (e.targets.length || e.cancelled || k.sh.moveLock || k.p.flying) return; const t = k.nearest(k.pos, 25); if (!t) return; e.cancelled = true; lunge(k, t, (d) => { k.play('punch', 0.3); k.hit(t, 26, { kb: 16, up: 6, dir: d, tags: ['melee'] }); k.ph.strike(mid(t), d, 1.5, k.m); }); }, false); }),
      T('plow', 'Plow Through', 'Juggernaut Charge tears up the road behind you. The broken ground slows and hurts enemies who cross it.'),
      T('shoulderCheck', 'Shoulder Check', 'Your dodge becomes a body check that knocks down enemies and breaks walls in your way.', (k) => k.on('dodge', (e) => { const d = flat(e.dir); const a = k.chest(), b = a.clone().addScaledVector(d, 6); for (const t of k.line(a, b, 1.8, 16, { kb: 18, up: 6, dir: d, d: 15, st: ['stun', 0.8] })) k.ph.strike(mid(t), d, 1.1, k.m); k.ph.dustBurst(k.pos, 1, 4, { a: 0.4 }); })),
      T('unstoppable', 'Unstoppable', 'You shrug off most damage while charging, and stay braced for a few seconds afterward, longer for each enemy you ran over.', (k) => { k.guard(() => (k.s.charging ? 0.2 : undefined)); k.brace(() => (k.s.charging ? 0 : 1)); }),
      T('grounder', 'Bring Them Down', 'When a flying enemy attacks you, you tear a chunk out of the ground and throw it hard enough to knock them out of the sky.', (k) => { const tr = k.trig(3); const toss = (s: Entity) => { k.play('throw', 0.4); k.ph.dustBurst(k.pos, 1, 3); k.shoot(above(k.pos, 2), s, { obj: chunkObj(k, 0.6), speed: 80, onHit: (p, e) => { if (e) { k.hit(e, 30, { tags: ['antiAir', 'proc'], st: ['stun', 2.5] }); k.push(e, V(0, -40, 0)); } k.ph.strike(p, V(0, 1, 0), 1.6, k.m); k.ph.chunks(p, 10, 8, 0.2); } }); }; k.guard((i) => { const s = i.source; if (s && s !== k.p && k.airborne(s) && tr()) k.wait(0, () => toss(s)); }); k.on('melee', (e) => { if (e.targets.length) return; const t = k.target(60, 0.85); if (t && k.airborne(t) && tr()) toss(t); }, false); }),
      T('rampage', 'All-Out Rampage', 'Ultimate: stop holding back for 12 seconds. Every punch smashes through crowds and buildings.', undefined, { grants: 'rampage', icon: 'rage' }),
    ] },
  ],
});

/** Rip out a huge mass, hold it overhead, and throw it on the next grab or attack. */
function heaveBlock(k: K) {
  const target = findBuilding(k.ctx, k.chest(), k.aimFlat()) ?? findBuilding(k.ctx, k.chest(), k.facing());
  const sec = target ? tearSection(k.ctx, k.fx, target, k.lv(10, 13)) : null;
  const w = sec ? null : k.ctx.world.raycast(k.chest(), k.facing(), 8);
  const src = sec ? sec.from.clone() : w ? w.point.clone() : k.ground(k.pos.clone().addScaledVector(k.facing(), 5));
  if (w) k.smash(w.point, 10, 90, k.facing());
  const R = 5, obj = sec ? k.own(sec.obj) : k.own(blockObj(k, R)), from = sec || w ? src.clone() : above(src, -R);
  const lift = sec ? 2.1 + sec.half.y : 2 + R * 0.7, dur = sec ? 0.9 : 0.6;
  const off = sec ? k.cleanup(sec.dispose) : () => {};
  obj.position.copy(from);
  k.play('carry', 0.6, true); k.s.hauling = true; k.s.section = sec?.id ?? null;
  if (sec && target) {
    const base = k.ground(target.at.clone().addScaledVector(target.n, 1.5));
    k.ph.dustBurst(above(base, 1), 3, 7, { life: 2.5, dir: target.n, a: 0.5 }); k.ph.dustRing(base, 8, 12, { a: 0.35, life: 2.5 });
    k.ph.chunks(above(base, 2), 40, 10, 0.4, { r: 5, kind: 2, dir: target.n.clone().setY(0.6).normalize() });
    k.fx.shake(0.7, 0.6); k.fx.sfx('collapse', base, 1);
    // With a destruction module present this impact is what opens the hole.
    if (hasDestruction(k.ctx)) k.ctx.destruction.impact({ point: target.at.clone().addScaledVector(target.n, -1).setY(src.y), radius: 8, power: sec.whole ? 90 : 60, type: 'physical', dir: target.n.clone().negate(), byPlayer: true });
    k.aoe(src, 12, 25, { kb: 14, up: 12, d: 0 });
  } else {
    k.fx.quake(k.ground(src), 10, pal, 0.4); k.ph.dustBurst(above(src, 1), 3.5, 8, { life: 2.5 });
    k.aoe(src, 12, 25, { kb: 14, up: 12, d: 50 });
  }
  let thrown = false;
  const release = () => {
    if (thrown) return; thrown = true; stop();
    k.p.faceAim(); k.play('throw', 0.6);
    const to = k.aimGround(110), start = obj.position.clone(); let prev = start.clone();
    k.drop(obj);
    const spin = sec ? 8.2 : 7;
    k.shoot(start, sec ? above(to, sec.half.y * 0.6) : to, { obj, speed: 45, arc: 5 + start.distanceTo(to) * 0.15, r: 3, tick: (p, dt) => {
      obj.rotation.x -= dt * spin; obj.rotation.z -= dt * (sec ? 4.7 : 4);
      k.ph.wakeLine(prev, p, 1.8, { c: k.ph.dust, a: 0.15, life: 1.2 }); prev = p.clone();
      if (Math.random() < 0.4) k.ph.chunks(p, 2, 3, 0.35, { r: 3 });
    }, onHit: (at) => {
      off(); sec?.dispose();
      const g = k.ground(at);
      k.fx.quake(g, 30, pal, 1, { power: 1 }); k.scr.slowMo(0.4, 0.4);
      k.ph.chunks(above(g, 3), 100, 22, 0.8, { r: 5, kind: 2, trails: 0.12, slabs: 0.2 }); k.ph.dustBurst(above(g, 3), 8, 24, { life: 4, up: 6 });
      if (sec) k.ctx.destruction.debris?.(above(g, 3), target!.b.surface, 150, 18);
      k.blast(g, 30, 130, { kb: 25, up: 16, d: 100, st: ['stun', 2.5], tags: ['thrown', 'ultimate'] });
      k.scatter(g, 32, 25, 10); shrapnel(k, g, 16, 40, 20, { size: 0.8 });
    } });
  };
  const stop = k.during(8, (_dt, t) => {
    const u = Math.min(1, t / dur), e = u * u * (3 - 2 * u);
    obj.position.lerpVectors(from, above(k.pos, lift), e);
    if (sec) obj.position.y += Math.sin(u * Math.PI) * 2;
    // A building section keeps its heading so its facade stays turned to the street.
    if (sec) obj.rotation.set(Math.sin(t * 2) * 0.03, 0, Math.sin(t * 1.7) * 0.03); else obj.rotation.y = k.p.yaw;
    if (u < 1 && Math.random() < 0.5) k.ph.chunks(above(obj.position, sec ? -sec.half.y : 0), 3, 5, 0.3, { r: 4 });
  }, () => { k.s.hauling = false; k.p.avatar.stop('carry'); if (!thrown && !k.dead) k.wait(0, release); else if (!thrown) k.drop(obj); });
  const t0 = k.t; k.s.releaseBlock = () => { if (!thrown && k.s.hauling && k.t - t0 > 0.4) release(); };
}

function spawnSlab(k: K): Prop {
  const at = k.ground(k.pos.clone().addScaledVector(k.facing(), 1.5));
  const p = k.ctx.props.spawn('slab', above(at, 1), 2.6, slabObj(k, 1.4, at));
  p.mass = Math.min(p.mass, 1500);
  k.ph.cracks(at, 3, 8); k.ph.chunks(at, 12, 7, 0.15); k.ph.dustBurst(at, 1.5, 5);
  return p;
}

function watchThrow(k: K, o: Prop | Entity, dir: Vec3) {
  const d = flat(dir);
  let prev = o.position.clone();
  trackThrown(k, o, (at) => {
    const big = clamp(o.mass / 1500, 0.4, 4);
    k.aoe(at, 3 + big * 2, 12 * Math.min(2.5, big + 0.5), { kb: 10, up: 6, d: 10 + big * 10 });
    k.fx.quake(at, 3 + big * 2, pal, k.m * 0.6, { rim: big > 1.5 });
    if (k.use('bowling')) {
      const a = above(k.ground(at), 1), b = a.clone().addScaledVector(d, 16);
      k.line(a, b, 2.5 + big * 0.5, 22, { kb: 18, up: 8, dir: d, d: 15, st: ['stun', 1] });
      if (isProp(o)) k.wait(0.05, () => o.object.parent && k.fling(o, d.clone().multiplyScalar(35).setY(5), 20));
      for (let i = 1; i <= 5; i++) k.wait(i * 0.07, () => { const g = k.ground(a.clone().lerp(b, i / 5)); k.ph.dustBurst(g, 1.2, 2, { dir: d, a: 0.4, life: 1.6 }); k.ph.cracks(g, 2.5, 5); });
    }
    if (k.use('shatter')) { shrapnel(k, at, 10, 22, 14, { dir: d, spread: 0.7, size: 0.35 }); k.ph.chunks(at, 20, 14, 0.25, { dir: d }); }
  }, (p) => { if (k.m > 0.3 && !isProp(o)) k.ph.wakeLine(prev, p, 0.3 + Math.min(0.8, o.radius * 0.3), { c: k.ph.dust, a: 0.15, life: 0.6 }); prev = p.clone(); });
}
