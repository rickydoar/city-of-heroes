import type * as THREE from 'three';
import type { Entity, Vec3 } from '@/contracts';
import { K, T, V, ability, above, around, clamp, definePower, flat, isProp, mid, rand, yawOf } from './core';
import { launchFoe, spikeDown, trackThrown } from './constructs';
import { PAL, P, type Trail } from './fx/fx';
import { VAPOR } from './fx/physical';

const pal = PAL.flight;

export interface FlightState { speed: number; boost: number; sonic: boolean; dir: THREE.Vector3; roll: number; airT: number; mult: number; takeoff(): void; land(): void; hooks: ((dt: number, f: FlightState) => void)[] }
export const flightOf = (k: K) => k.s.flight as FlightState;

function locomotion(k: K) {
  const L = k.p.locomotion, prevFall = L.noFallDamage; L.noFallDamage = true;
  let lastTap = -9, groundT = 0, trails: Trail[] = [], puffT = 0, rollV = V(), prevYaw = 0, bank = 0;
  const f: FlightState = {
    speed: 0, boost: 0, sonic: false, dir: V(0, 0, -1), roll: 0, airT: 0, mult: 1, hooks: [],
    takeoff() {
      if (k.p.flying) return;
      k.p.flying = true; k.p.onGround = false; f.airT = 0; f.boost = 0; f.sonic = false; groundT = 0;
      k.p.velocity.y = Math.max(k.p.velocity.y, 14); k.pos.y += 0.2;
      const g = k.ground(k.pos);
      if (k.alt() < 6) { k.ph.dustRing(g, 4 + k.m * 5, 14, { a: 0.4, life: 2 }); k.ph.airStreaks(above(g, 0.5), null, 16, 18); }
      k.fx.sfx('whoosh', k.pos, 1, 0.8); k.ctx.cam.fovKick(6, 0.4);
      k.ctx.events.emitAny('powersA:flight', { flying: true });
      k.s.onTakeoff?.(g);
    },
    land() {
      if (!k.p.flying) return;
      k.p.flying = false; stopFx(); k.lines(0);
      k.ctx.events.emitAny('powersA:flight', { flying: false });
    },
  };
  k.s.flight = f;
  // transonic condensation collar around the body
  k.keep(k.ph.vaporCone(k.pos, V(0, 0, -1), 1.6 + k.m * 0.6, { life: Infinity, a: 0.4, follow: (p, d) => { if (!k.p.flying || f.speed < 60) return 0; d.copy(f.dir); p.copy(k.chest()).addScaledVector(d, -1.2); return clamp((f.speed - 60) / 30, 0, 1) * (f.sonic ? 0.4 : 1); } }));
  const stopFx = () => { trails.forEach((t) => t.end()); trails = []; f.sonic = false; f.boost = 0; };
  // Learning a talent reinstalls the power; pick flight back up if that happened in mid-air.
  const resume = k.sh.flying; k.sh.flying = false;
  if (resume && !k.p.onGround) { k.p.flying = true; f.airT = 1; }
  k.cleanup(() => { k.sh.flying = k.p.flying && !k.p.onGround; stopFx(); k.p.flying = false; L.noFallDamage = prevFall; });

  // Toggle detection runs outside the override so it works while other overrides drive.
  let airJumpQueued = false;
  k.run(() => {
    const inp = k.ctx.input;
    if (!k.p.alive) { f.land(); return; }
    if (inp.enabled === false || k.p.controlEnabled === false) return;
    if (inp.pressed('jump')) {
      const dbl = k.t - lastTap < 0.32;
      lastTap = dbl ? -9 : k.t;
      if (k.p.flying) { if (dbl) f.land(); }
      else if (!k.sh.moveLock && (dbl || (!k.p.onGround && k.alt() > 1.2) || (k.p as { swimming?: boolean }).swimming)) airJumpQueued = true;
    }
    if (airJumpQueued) { airJumpQueued = false; f.takeoff(); }
  });
  // Claim the mid-air press so the base kit doesn't also spend an air jump on it.
  k.pre('jump', (e) => { if (e.step > 0 && !k.sh.moveLock) { e.cancelled = true; airJumpQueued = true; } }, false, true);

  k.override('flight.fly', 25, (dt) => {
    const p = k.p, inp = k.ctx.input;
    if (!p.flying) { if (trails.length || f.boost) { stopFx(); k.lines(0); } return false; }
    f.airT += dt;
    const ctl = p.controlEnabled !== false && inp.enabled !== false;
    const mx = ctl ? inp.move.x : 0, my = ctl ? inp.move.y : 0;
    const upIn = ctl ? (inp.down('jump') ? 1 : 0) - (inp.down('descend') ? 1 : 0) : 0;
    const aim = k.aimDir(), right = V().crossVectors(aim, V(0, 1, 0)).normalize();
    const boosting = ctl && inp.down('sprint') && my > 0.1;
    const cruise = k.lv(20, 34) * f.mult, top = (k.has('supersonic') ? k.lv(110, 190) : k.lv(48, 80)) * f.mult;
    f.boost = boosting ? Math.min(1, f.boost + dt * (k.has('burstStart') ? 1.6 : 0.7)) : Math.max(0, f.boost - dt * 1.5);
    

    const wish = V();
    // Level out gentle pitches so cruising over the city is effortless.
    const fd = aim.clone(); if (!boosting && Math.abs(fd.y) < 0.25 && my > 0) fd.y *= 0.3;
    wish.addScaledVector(fd.normalize(), my).addScaledVector(right, mx * (boosting ? 0.35 : 1)); wish.y += upIn * 0.8;
    if (wish.lengthSq() > 1) wish.normalize();
    let target = cruise + (top - cruise) * f.boost * f.boost * (3 - 2 * f.boost) ;
    if (boosting) target = Math.max(target, cruise * 1.5);
    // diving builds speed
    if (p.velocity.y < -5) target *= 1 + clamp(-f.dir.y, 0, 1) * 0.35;
    const want = wish.multiplyScalar(target);
    if (f.airT < 0.35) want.y = Math.max(want.y, 10);
    const resp = boosting ? 2.2 : wish.lengthSq() > 0.01 ? 3.5 : k.has('airBrake') ? 9 : 2.6;
    // preserve momentum through turns: steer direction faster than speed changes
    const cur = p.velocity.length();
    if (boosting && cur > 10) {
      const nd = p.velocity.clone().normalize().lerp(want.clone().normalize(), 1 - Math.exp(-dt * 5)).normalize();
      const ns = cur + (want.length() - cur) * (1 - Math.exp(-dt * resp));
      p.velocity.copy(nd).multiplyScalar(ns);
    } else p.velocity.lerp(want, 1 - Math.exp(-dt * resp));

    if (ctl && inp.pressed('dodge') && k.cd('roll', 0.6)) {
      const side = mx !== 0 ? Math.sign(mx) : 1;
      rollV = (mx === 0 && my !== 0 ? flat(aim).multiplyScalar(Math.sign(my)) : right.clone().multiplyScalar(side)).multiplyScalar(34);
      f.roll = 0.45; k.buff('invulnerable', 0.35);
      k.ph.airStreaks(k.chest(), rollV.clone().normalize().negate(), 14, 20); k.ph.wake(k.chest(), 1, { a: 0.2, life: 0.6 });
      k.fx.sfx('whoosh', k.pos, 0.8, 1.3); k.s.onRoll?.(rollV.clone().normalize());
    }
    if (f.roll > 0) { f.roll -= dt; p.velocity.addScaledVector(rollV, dt * 6); rollV.multiplyScalar(Math.exp(-dt * 5)); }

    const pre = p.velocity.clone();
    const ceil = 1500; if (k.pos.y > ceil && p.velocity.y > 0) p.velocity.y *= 0.9;
    // skim: hold a little clearance unless descending on purpose
    const alt = k.alt();
    if (upIn >= 0 && alt < 1.5 && f.airT > 0.5 && !(boosting && aim.y < -0.5)) p.velocity.y = Math.max(p.velocity.y, (1.5 - alt) * 4);
    const wall = k.s.drilling?.(pre, dt) ? null : k.step(dt, { water: true });
    if (wall) {
      k.s.onWall?.(wall, pre);
      const into = -pre.dot(wall);
      if (into > 30 && k.cd('wallHit', 0.5)) { k.fx.shake(0.3); k.ph.chunks(k.chest(), 12, 8, 0.2, { dir: wall, kind: 2 }); k.ph.cracks(k.chest().addScaledVector(wall, -0.45), 2, 6, wall); k.smash(k.chest(), 3, 10); }
      // Glancing off a facade keeps most of the speed; the hero skids along it.
      else if (pre.length() > 20 && !k.s.boring) { const sp = p.velocity.length(); if (sp > 1) p.velocity.multiplyScalar(Math.max(sp, pre.length() * (1 - 0.5 * (into / pre.length()))) / sp); }
    }
    if (p.onGround && f.airT > 0.4) {
      if (pre.y < -25 && k.s.onCrash) { k.s.onCrash(k.pos.clone(), pre.length()); }
      groundT += dt;
      if (upIn < 0 || groundT > 0.25) { f.land(); k.play('land', 0.4); k.fx.dust(k.pos, 3, 8); return true; }
    } else groundT = 0;

    f.speed = p.velocity.length();
    if (f.speed > 2) f.dir.copy(p.velocity).normalize();
    if (f.speed > 3 && Math.hypot(p.velocity.x, p.velocity.z) > 2) {
      const want = yawOf(p.velocity); const d = Math.atan2(Math.sin(want - p.yaw), Math.cos(want - p.yaw)); p.yaw += d * (1 - Math.exp(-dt * 10));
    }
    const turn = Math.atan2(Math.sin(p.yaw - prevYaw), Math.cos(p.yaw - prevYaw)) / Math.max(dt, 1e-3); prevYaw = p.yaw;
    bank += (clamp(turn * 0.25 - mx * 0.4, -1, 1) - bank) * (1 - Math.exp(-dt * 5));

    // sonic barrier
    const barrier = 85;
    if (!f.sonic && f.speed > barrier) { f.sonic = true; k.fx.sonicBoom(k.chest(), f.dir, 6 + k.m * 6, pal); k.s.onBoom?.(); }
    else if (f.sonic && f.speed < barrier * 0.75) f.sonic = false;

    // presentation
    const fast = f.speed > 14;
    p.avatar.setLocomotion(f.speed > 45 ? 'flyFast' : fast ? 'fly' : 'hover', f.speed);
    k.lines(clamp((f.speed - 30) / 110, 0, 1));
    const vapor = f.speed > 35;
    if (vapor && !trails.length) trails = [k.vapor(0.08, 0.5, 0.4), k.vapor(0.08, 0.5, 0.4)];
    if (!vapor && trails.length) { trails.forEach((t) => t.end()); trails = []; }
    if (trails.length) {
      const side = V().crossVectors(f.dir, V(0, 1, 0)).normalize(), c = k.chest(), w = 0.06 + f.boost * 0.08 + k.m * 0.06;
      const span = 0.45 + k.m * 0.3;
      trails[0].width = trails[1].width = w;
      trails[0].life = trails[1].life = 0.35 + f.boost * 0.5 + k.m * 0.4;
      const tw = f.roll > 0 ? f.roll * 14 : bank;
      const off = side.multiplyScalar(Math.cos(tw) * span).add(V(0, Math.sin(tw) * span, 0));
      trails[0].push(c.clone().add(off)); trails[1].push(c.clone().sub(off));
    }
    puffT += dt;
    if (puffT > 0.05 && fast) {
      puffT = 0;
      k.fx.burst(k.chest().addScaledVector(f.dir, 12 + f.speed * 0.2), { n: 1 + f.boost * 3, kind: P.WISP, col: 0xdde2e6, i: 0.8, a: 0.35, r: 7, dir: f.dir.clone().negate(), spread: 0.02, speed: 10, size: 0.025, stretch: 0.5, life: 0.5, drag: 0 });
      if (alt < 10 && f.speed > 25) {
        const g = k.ground(k.pos), wet = k.ctx.world.isWater(g.x, g.z);
        if (wet) g.y = Math.max(g.y, k.ctx.world.seaLevel);
        k.ph.dustBurst(g, 1.6, 2, { c: wet ? VAPOR : undefined, a: wet ? 0.5 : 0.25, up: wet ? 7 : 1.5, speed: 6, life: 1.6, floor: g.y });
      }
    } else if (!fast && alt < 6 && k.cd('hoverDust', 0.4)) k.ph.dustRing(k.ground(k.pos), 3, 4, { a: 0.18, life: 1.6 });
    for (const h of f.hooks) h(dt, f);
    return true;
  });
}
const onFly = (k: K, every: number, fn: (f: FlightState) => void) => { let a = 0; flightOf(k).hooks.push((dt, f) => { a += dt; if (a >= every) { a = 0; fn(f); } }); };

/** Fly the hero rapidly to a point, leaving a vapor wake. */
export function zip(k: K, to: Vec3, speed: number, end?: () => void, o: { tick?: (dt: number) => void; arc?: number; anim?: string } = {}) {
  const a = k.vapor(0.12, 0.5, 0.45), b = k.vapor(0.12, 0.5, 0.45);
  const d = to.clone().sub(k.pos).normalize(), side = V().crossVectors(d, Math.abs(d.y) > 0.95 ? V(1, 0, 0) : V(0, 1, 0)).normalize().multiplyScalar(0.4);
  let prev = k.chest();
  return k.dashTo(to, speed, { anim: o.anim ?? 'flyFast', arc: o.arc, tick: (dt) => {
    const c = k.chest(); a.push(c.clone().add(side)); b.push(c.clone().sub(side));
    k.ph.wakeLine(prev, c, 0.8, { a: 0.06, life: 0.5 }); prev = c; o.tick?.(dt);
  }, end: () => { a.end(); b.end(); end?.(); } });
}

function blow(k: K, e: Entity, d: Vec3, dmg: number, o: { kb?: number; up?: number; s?: number; main?: boolean; stun?: number } = {}) {
  k.hit(e, dmg, { kb: o.kb ?? 14, up: o.up ?? 5, dir: d, tags: o.main ? ['melee'] : ['proc'], st: o.stun ? ['stun', o.stun] : undefined });
  k.ph.strike(mid(e), d, o.s ?? 1.1, k.m);
}

/** Keep a held enemy in the hero's grip while `active` holds. */
function carry(k: K, e: Entity, max = 4) {
  const rel = k.hold(e); if (!rel) return null;
  const stop = k.during(max, () => { e.position.copy(k.pos).addScaledVector(k.facing(), 1 + e.radius * 0.5); }, () => rel());
  return (v?: Vec3) => { rel(v); stop(); };
}

/** The hero flies tight circles around a point, whipping the air into a whirlwind. */
function spiral(k: K, at: Vec3) {
  const wide = k.use('wideSpiral'), big = k.use('hurricane');
  const c = k.ground(at), r = k.lv(6, 9) * (big ? 1.6 : 1), h = k.lv(14, 24) * (big ? 1.5 : 1), dur = big ? 4 : 3;
  const f = flightOf(k); f.takeoff();
  const a0 = Math.atan2(k.pos.z - c.z, k.pos.x - c.x);
  zip(k, k.clearTo(around(c, r, a0, 2), above(c, 2)), 110, () => {
    k.keep(k.ph.whirl(c, r, h, dur + 1.5, { a: big ? 0.5 : 0.42 }));
    k.fx.sfx('whoosh', c, 1, 0.5); k.toughen('spiral', dur, 0.5);
    const lifted = new Map<Entity, (v?: Vec3) => void>();
    const reach = () => r * (wide ? 2.6 : 1.7) * (big ? 1.3 : 1);
    const props = k.props(c, reach(), big ? 20000 : 4000).sort((a, b) => b.mass - a.mass).slice(0, big ? 10 : 5);
    for (const pr of props) pr.setHeld(true, k.p);
    const tr = k.vapor(0.15, 0.6, 0.3);
    let acc = 0.3, ang = a0, prev = k.chest();
    const radius = (t: number) => r * (wide ? 0.8 + (t / dur) * 1.2 : 1);
    const spin = (dt: number, t: number) => {
      for (const [e] of lifted) { const y = Math.min(h * 0.6, 2 + t * 6 + (e.id % 4)); e.position.lerp(around(c, r * (0.35 + (y / h) * 0.5), t * 5 + e.id, y), Math.min(1, dt * 6)); }
      props.forEach((pr, i) => { if (pr.object.parent) { pr.position.lerp(around(c, r * 0.7, t * 4 + i * 1.7, 6 + (i % 5) * 1.5), Math.min(1, dt * 3)); pr.object.rotation.x += dt * 3; pr.object.rotation.z += dt * 2; } });
    };
    const finish = () => {
      for (const [e, rel] of lifted) { rel(flat(e.position.clone().sub(c)).multiplyScalar(big ? 5 : 22).setY(big ? -50 : 10)); k.hit(e, 15, { st: ['stun', 1.5] }); }
      for (const pr of props) { if (k.dead) pr.setHeld(false); else k.fling(pr, flat(pr.position.clone().sub(c)).multiplyScalar(18).setY(6), 20); }
      if (!k.dead) k.ph.dustRing(c, r * 2, 24, { a: 0.45 });
    };
    k.drive('flight.spiral', dur, (dt, t) => {
      ang += dt * (wide ? 7 : 9);
      const R = radius(t), hy = 2 + (t / dur) * h * 0.5, next = k.clearTo(around(c, R, ang, hy), above(c, hy), 1);
      k.p.velocity.subVectors(next, k.pos).divideScalar(Math.max(dt, 1e-3)).clampLength(0, 40); k.pos.copy(next); k.face(k.p.velocity);
      tr.push(k.chest()); k.ph.wakeLine(prev, k.chest(), 0.7, { a: 0.07, life: 0.5 }); prev = k.chest();
      spin(dt, t); acc += dt;
      if (acc > 0.3) {
        acc = 0;
        for (const e of k.foes(above(c, 3), Math.max(reach(), R + 3))) {
          k.hit(e, 7, { tags: ['aoe'] });
          if (!lifted.has(e) && lifted.size < (big ? 16 : 10)) { const rel = k.hold(e); if (rel) lifted.set(e, rel); }
        }
        k.pull(c, reach() * 1.6, 12); if (k.cd('cycSmash', 1)) k.smash(c, R, 10);
      }
    }, () => {
      tr.end();
      if (big) {
        zip(k, above(c, h + 15), 140, () => zip(k, c, 200, () => {
          finish(); k.play('landHard', 0.6);
          k.fx.quake(c, 30, pal, 1, { power: 1 }); k.ph.dustRing(c, 40, 40, { a: 0.5, life: 3.5 });
          k.blast(c, 32, 90, { kb: 30, up: 14, d: 80, st: ['stun', 2], tags: ['ultimate'] }); k.scatter(c, 35, 28, 10);
          k.p.velocity.set(0, 18, 0);
        }), { tick: (dt) => spin(dt, dur) });
      } else { k.during(1, (dt, t) => spin(dt, dur + t), finish); k.p.velocity.multiplyScalar(0.5); }
    }, 'flyFast');
    k.cleanup(() => { for (const pr of props) if (pr.held) pr.setHeld(false); });
  });
}

function diveImpact(k: K, at: Vec3, power: number, scale = 1) {
  const r = k.lv(9, 16) * (0.7 + power * 0.5) * scale;
  k.fx.quake(at, r, pal, Math.max(0.4, k.m));
  k.ph.dustRing(at, r * 1.4, 20, { a: 0.35, life: 2.5 });
  k.blast(at, r, (28 + power * 24) * scale, { kb: 18, up: 12, d: Math.min(100, (20 + power * 25 + k.m * 20) * scale), st: ['stun', 1.2] });
  k.scatter(at, r * 1.2, 18, 6);
  k.s.onDive?.(at, r);
}

// ---------- actives ----------
const skyfall = ability('flight.dive', 'Skyfall Strike', 'Fly straight up and dive onto your target. The higher you start, the harder you hit.', 'dive', 8, 20, (k) => {
  const tgt = k.aimGround(90), f = flightOf(k), huge = k.use('terminal');
  const power = huge ? 1.5 : clamp(k.alt() / 60, 0.4, 1), d = flat(tgt.clone().sub(k.pos));
  const settle = () => { if (k.has('rebound')) { f.takeoff(); k.p.velocity.set(0, 26, 0); } else { f.land(); k.p.onGround = true; k.p.velocity.set(0, 0, 0); } };
  const land = () => {
    k.play('landHard', 0.6);
    if (huge) { k.scr.slowMo(0.35, 0.5); k.fx.sonicBoom(above(tgt, 3), V(0, 1, 0), 16, pal); k.ph.tremor(tgt, 40, 1.5); }
    diveImpact(k, tgt, power, huge ? 1.9 : 1);
    if (k.use('skipDive')) {
      // skip off the first impact like a stone and hit twice more along the same line
      const hop = (i: number) => {
        if (i > 2) { settle(); return; }
        const g = k.ground(k.clearTo(tgt.clone().addScaledVector(d, i * 14), tgt));
        zip(k, g, 70, () => { k.play('landHard', 0.4); k.fx.quake(g, 9, pal, k.m); k.aoe(g, 10, 28, { kb: 14, up: 12, d: 25, st: ['stun', 1] }); hop(i + 1); }, { arc: 6 });
      };
      hop(1);
    } else settle();
  };
  const plunge = () => {
    k.fx.sonicBoom(k.chest(), tgt.clone().sub(k.pos).normalize(), huge ? 8 : 4, pal);
    if (k.use('skim')) {
      const entry = k.ground(k.clearTo(tgt.clone().addScaledVector(d, -24), tgt)); const seen = new Set<Entity>(); let acc = 0;
      zip(k, above(entry, 0.5), 140, () => zip(k, tgt, 90, land, { tick: (dt) => {
        acc += dt; const g = k.ground(k.pos);
        if (acc > 0.06) { acc = 0; k.ph.dustBurst(g, 1.6, 1, { up: 3, a: 0.4, life: 1.6 }); k.ph.chunks(g, 6, 10, 0.2); k.ph.cracks(g, 3, 6); k.smash(g, 4, 15, d); k.scatter(g, 4, 16, 2); }
        for (const e of k.foes(g, 4)) if (!seen.has(e)) { seen.add(e); blow(k, e, d, 22, { up: 14 }); }
      } }));
    } else zip(k, tgt, huge ? 220 : 130, land);
  };
  if (huge) { f.takeoff(); k.buff('invulnerable', 2); zip(k, above(tgt.clone().addScaledVector(d, -10), 110), 180, plunge); }
  else if (k.alt() < 20) { f.takeoff(); zip(k, above(k.pos.clone().lerp(tgt, 0.3), 26), 70, plunge); } else plunge();
}, { slot: 'slot1', range: 90 });

const flyby = ability('flight.flyby', 'Fly-By Strike', 'Rocket forward through every enemy in a line and pull up on the far side.', 'charge', 5, 14, (k) => {
  const f = flightOf(k), t = k.target(50, 0.8);
  const aimAt = t ? t.position.clone() : k.aim(40, false);
  const d = flat(aimAt.clone().sub(k.pos)), len = clamp(aimAt.distanceTo(k.pos) + 10, 25, 55);
  const start = k.pos.clone();
  let end = start.clone().addScaledVector(d, len); end.y = Math.max(k.ground(end).y + 0.5, t ? t.position.y : k.p.onGround ? k.ground(end).y + 0.5 : k.pos.y + k.aimDir().y * len * 0.5);
  end = k.clearTo(end, start);
  f.takeoff(); k.buff('invulnerable', 0.6); k.fx.sfx('whoosh', k.pos, 1, 0.9); k.ctx.cam.fovKick(10, 0.4);
  const wide = k.use('clothesline');
  let held: { e: Entity; rel: (v?: Vec3) => void } | null = null;
  const passes = k.use('multiPass') ? 3 : k.use('returnPass') ? 2 : 1;
  const pass = (i: number, from: Vec3, to: Vec3) => {
    const dir = to.clone().sub(from).normalize(), seen = new Set<Entity>();
    let prev = k.chest();
    zip(k, to, 120, () => {
      if (held) { const h = held; held = null; h.rel(dir.clone().multiplyScalar(50).setY(-10)); k.wait(0.3, () => { const g = k.ground(h.e.position); k.hit(h.e, 30, { st: ['stun', 2] }); k.aoe(g, 7, 20, { kb: 12, up: 8, d: 20 }); k.fx.quake(g, 7, pal, k.m); }); }
      if (i + 1 < passes) {
        const n = passes === 3 ? k.nearest(k.pos, 45) : null;
        const back = n ? k.clearTo(n.position.clone().addScaledVector(flat(n.position.clone().sub(k.pos)), 8), n.position) : above(from, 0.5);
        pass(i + 1, to, back);
      } else { k.p.velocity.copy(dir).multiplyScalar(15).setY(8); }
    }, { tick: () => {
      const c = k.chest();
      for (const e of k.foes(c, (wide ? 8 : 3.5) + c.distanceTo(prev) * 0.5)) {
        if (seen.has(e)) continue; seen.add(e);
        blow(k, e, dir, wide ? 30 : 26, { kb: 16, up: 10, main: true, s: 1.3 });
        if (!held && e.alive && k.use('dragAlong')) { const rel = carry(k, e, 2); if (rel) held = { e, rel }; }
      }
      if (k.alt() < 5 && k.cd('fbDust', 0.05)) k.ph.dustBurst(k.ground(k.pos), 1.4, 1, { a: 0.3, life: 1.4 });
      if (k.cd('fbSmash', 0.08)) k.smash(c, 4, 10 + k.m * 15, dir); prev = c;
    } });
  };
  pass(0, start, end);
}, { slot: 'secondary', range: 50 });

const twister = ability('flight.cyclone', 'Cyclone', 'Fly tight, fast circles around your target. The whirlwind you stir up lifts enemies and cars, then throws them outward.', 'tornado', 14, 25, (k) => {
  spiral(k, k.aimGround(60));
}, { slot: 'slot2', range: 60 });

const hyper = ability('flight.hypersonic', 'Hypersonic Barrage', 'Fly from enemy to enemy at many times the speed of sound, hitting up to twelve of them, then climb and dive into the middle of the fight.', 'boom', 60, 60, (k) => {
  const list = k.foes(k.pos, 90).sort((a, b) => a.position.distanceTo(k.pos) - b.position.distanceTo(k.pos)).slice(0, 12);
  const center = list.length ? list[0].position.clone() : k.aimGround(50);
  flightOf(k).takeoff(); k.buff('invulnerable', 4); k.scr.desaturate(0.3, 2.5);
  const n = Math.max(8, list.length); let i = 0;
  const next = () => {
    if (i >= n) {
      const g = k.ground(center);
      zip(k, above(g, 40), 160, () => zip(k, above(g, 1), 220, () => {
        k.fx.quake(g, 32, pal, 1, { power: 1 }); k.fx.sonicBoom(above(g, 3), V(0, 1, 0), 18, pal);
        k.blast(g, 32, 110, { kb: 30, up: 18, d: 80, tags: ['ultimate'] }); k.scatter(g, 35, 30, 12);
        k.p.velocity.set(0, 20, 0);
      }));
      return;
    }
    const e = list.length ? list[i % list.length] : null;
    const to = e && e.alive ? e.position.clone().add(V(rand(-1, 1), 0.3, rand(-1, 1))) : k.clearTo(around(center, 14, i * 2.4, 3 + (i % 3) * 4), above(center, 3));
    const from = k.chest(); i++;
    zip(k, to, 220, () => {
      const d = k.chest().sub(from).normalize();
      k.ph.wakeLine(from, k.chest(), 1.2, { a: 0.12, life: 1 });
      k.ph.strike(k.chest(), d, 2, 1); k.ph.vaporRing(k.chest(), d, 5, { n: 20, a: 0.35 });
      k.blast(k.chest(), 7, 30, { kb: 10, up: 8, d: 25, tags: ['ultimate'] }); k.fx.shake(0.3, 0.15);
      k.wait(0.07, next);
    });
  };
  next();
}, { slot: 'slot3', range: 90 });

export const flight = definePower({
  id: 'flight', name: 'Flight', tagline: 'Own the sky.', color: '#7fb4d8', color2: '#eaf2f8', damageType: 'kinetic', icon: 'wing', pal,
  description: 'Jump again in mid-air to take flight, and hold sprint to accelerate. Your attacks in the air carry you to the target. In time you break the sound barrier and turn your own speed into a weapon.',
  perk: { name: 'Take Flight', description: 'Jump again in mid-air to fly. Hold sprint to accelerate. Attacks in the air carry you to your target.', enhances: 'jump' },
  enh: {
    sprint: 'ram burstStart supersonic wake lowPass drill airBrake boomCarpet nearMiss', dodge: 'barrelRoll interceptor',
    jump: 'risingTackle crashLand', melee: 'chainStrike abduct nextTarget wingover spinKick skyMaster groundFliers',
    throw: 'airlift heavyHaul', defense: 'evasion hardTarget secondBreath', passive: 'tailwind',
    flyby: 'clothesline returnPass dragAlong multiPass', cyclone: 'wideSpiral hurricane', dive: 'skim rebound skipDive terminal',
  },
  baseAbility: '', abilities: [flyby, skyfall, twister, hyper],
  base(k) {
    locomotion(k);
    k.stats((s) => { s.meleeType = 'kinetic'; s.meleeKnockback *= 1.4; s.meleeDamage *= 1.15 + k.m * 0.4; });
    // Aerial melee closes the gap to the target.
    k.pre('melee', (e) => {
      if (!k.p.flying) return;
      e.damage.powerId ??= 'flight';
      if (e.targets.length || e.cancelled || k.sh.moveLock) return;
      const t = k.target(k.lv(18, 35) + (k.s.reachBonus?.() ?? 0), 0.6); if (!t) return;
      const to = mid(t).sub(k.chest()); const d = to.length();
      if (d < 2.5) { e.targets.push(t); return; }
      const dest = t.position.clone().addScaledVector(to.normalize(), -(t.radius + 1.2));
      e.cancelled = true; const dmg = { ...e.damage, knockback: to.clone().multiplyScalar(10) };
      zip(k, dest, 90, () => { k.play('punch', 0.3); k.ctx.combat.damage(t, dmg); k.ph.strike(mid(t), to, 1, k.m); k.s.onStrike?.(t, to); });
    });
    k.on('hit', (e) => { if (e.cancelled) return; if (k.p.flying) k.ph.strike(mid(e.targets[0]), e.dir, 0.7, k.m * 0.7); for (const t of e.targets) k.s.onStrike?.(t, e.dir); });
  },
  tree: [
    { id: 'ace', name: 'Ace', desc: 'Speed and the force that comes with it.', icon: 'wing', nodes: [
      T('ram', 'Battering Ram', 'Flying fast into enemies rams them aside.', (k) => { const tr = k.trig(); onFly(k, 0.05, (f) => { if (f.speed < 28) return; for (const e of k.foes(k.chest(), 3 + k.m * 1.5)) if (k.cd('ram' + e.id, 0.8) && tr()) { blow(k, e, f.dir, 15 + f.speed * 0.3, { kb: 25, up: 8, s: 1.3, stun: 1 }); k.fx.shake(0.25); } }); }),
      T('burstStart', 'Burst Start', 'You reach full speed almost at once. The rush of air as you launch knocks back anyone behind you.', (k) => { let was = false; const tr = k.trig(1.5); onFly(k, 0.05, (f) => { const on = f.boost > 0.05; if (on && !was && tr()) { const back = f.dir.clone().negate(); k.ph.gust(k.chest(), back, 10, 0.5, 0.6); k.cone(10, 0.8, 12, { kb: 18, up: 5 }, k.chest(), back); k.ctx.cam.fovKick(10, 0.4); } was = on; }); }),
      T('barrelRoll', 'Corkscrew Roll', 'Your mid-air dodge becomes a spinning roll that knocks aside every enemy you pass through.', (k) => k.hookOn('onRoll', (d: Vec3) => { const a = k.chest(); for (const e of k.line(a, a.clone().addScaledVector(d, 9), 3, 16, { kb: 14, up: 5 })) k.ph.strike(mid(e), d, 1, k.m); for (let i = 1; i < 4; i++) k.wait(i * 0.06, () => k.ph.vaporRing(k.chest(), d, 2, { n: 12, a: 0.25, life: 0.4 })); })),
      T('supersonic', 'Break the Sound Barrier', 'Holding boost carries you past the speed of sound. The sonic boom knocks down everything nearby.', (k) => k.hookOn('onBoom', () => { k.aoe(k.chest(), 22, 30, { kb: 22, up: 10, d: 25, st: ['stun', 1.5] }); k.scatter(k.chest(), 25, 20); })),
      T('wake', 'Turbulent Wake', 'Fast flight leaves rough air behind you that batters and slows enemies caught in it.', (k) => { const tr = k.trig(); onFly(k, 0.25, (f) => { if (f.speed < 25) return; const at = k.chest(); tr(); k.ph.wake(at, 1.5, { a: 0.2, life: 1.3 }); for (let i = 1; i <= 3; i++) k.wait(i * 0.4, () => k.aoe(at, 6, 5, { kb: 3, up: 3, d: 0, st: ['slow', 1.5, 0.4] })); }); }),
      T('lowPass', 'Low Pass', 'Flying fast just above the ground kicks up the street and flips cars and enemies.', (k) => { const tr = k.trig(); onFly(k, 0.2, (f) => { if (f.speed < 30 || k.alt() > 9) return; tr(); const g = k.ground(k.pos); k.aoe(g, 8, 12, { kb: 10, up: 14, d: 12 }); k.scatter(g, 8, 14, 2); k.ph.chunks(g, 8, 10, 0.18, { r: 3 }); k.ph.dustRing(g, 6, 6, { a: 0.35, life: 1.8 }); }); }),
      T('drill', 'Bunker Buster', 'At full speed you fly straight through buildings.', (k) => {
        const breach = (at: Vec3, d: Vec3) => { k.smash(at, 7, 60, d); k.ph.chunks(at, 30, 18, 0.6, { dir: d, kind: 2, r: 3 }); k.ph.dustBurst(at, 4, 8); k.aoe(at, 8, 25, { d: 40 }); k.fx.sfx('collapse', at, 0.7); };
        let boreT = 0;
        k.hookOn('onWall', (n: Vec3, v: Vec3) => {
          if (v.length() < 40 || k.s.boring) return;
          const d = v.clone().normalize();
          if (!k.inBuilding(k.pos.clone().addScaledVector(d, 3))) return;
          k.s.boring = true; boreT = 0; breach(k.chest().addScaledVector(n, -1), d.clone().negate());
          k.p.velocity.copy(v).multiplyScalar(0.95); k.pos.addScaledVector(d, 2);
        });
        // Pass through the building's volume and burst out the other side.
        k.s.drilling = (v: Vec3, dt: number) => {
          if (!k.s.boring) return false;
          boreT += dt; const d = v.clone().normalize();
          if (v.length() < 30) k.p.velocity.copy(d).multiplyScalar(30);
          k.step(dt, { noCollide: true });
          if (k.cd('drillFx', 0.2)) k.smash(k.chest(), 6, 40, d);
          if ((boreT > 0.05 && !k.inBuilding(k.pos.clone().addScaledVector(d, 1)) && !k.inBuilding(k.pos)) || boreT > 3) { k.s.boring = false; breach(k.chest(), d); }
          return true;
        };
      }),
      T('airBrake', 'Hard Stop', 'Letting go of boost stops you dead. The wall of air you were pushing rolls on and flattens whatever is ahead.', (k) => { let peak = 0; const tr = k.trig(2); onFly(k, 0.05, (f) => { peak = Math.max(f.speed, peak - 3); if (peak > 40 && !k.ctx.input.down('sprint') && tr()) { peak = 0; const d = f.dir.clone(); k.p.velocity.multiplyScalar(0.2); k.ph.gust(k.chest(), d, 32, 0.5, 1.3); k.cone(32, 0.6, 30, { kb: 28, up: 8, d: 25 }, k.chest(), d); k.fx.sfx('thunder', k.pos, 0.7, 1.4); } }); }),
      T('boomCarpet', 'Rolling Boom', 'For as long as you stay supersonic, your sonic boom keeps rolling over the ground beneath you, flattening enemies and breaking windows.', (k) => { const tr = k.trig(); onFly(k, 0.3, (f) => { if (!f.sonic || k.alt() > 80) return; tr(); const g = k.ground(k.pos); k.ph.vaporRing(k.chest(), f.dir, 6, { n: 16, a: 0.25 }); k.ph.tremor(g, 16); k.aoe(g, 18, 20, { kb: 16, up: 10, d: 30, st: ['stun', 0.8] }); k.scatter(g, 16, 16, 3); }); }, { req: ['supersonic', 'drill'] }),
      T('hypersonic', 'Hypersonic Barrage', 'Ultimate: fly through a dozen enemies faster than the eye can follow, then dive into the middle of them.', undefined, { grants: 'hypersonic', icon: 'boom' }),
    ] },
    { id: 'striker', name: 'Striker', desc: 'Hit on the move and keep going.', icon: 'charge', nodes: [
      T('flyby', 'Fly-By Strike', 'New ability: rocket forward through a line of enemies.', undefined, { grants: 'flyby', icon: 'charge' }),
      T('chainStrike', 'Follow Through', 'After an aerial hit you carry your speed on into the next nearby enemy.', (k) => { const tr = k.trig(1.5); k.hookOn('onStrike', (e: Entity) => { if (!k.p.flying || k.sh.moveLock) return; const n = k.nearest(e.position, 20, e); if (!n || !tr()) return; const d = mid(n).sub(k.chest()).normalize(); k.wait(0.1, () => zip(k, n.position.clone().addScaledVector(d, -1.2), 100, () => { k.play('punchAlt', 0.3); blow(k, n, d, 16); })); }, false); }),
      T('clothesline', 'Clothesline', 'You throw your arms out during Fly-By Strike, catching enemies well to either side of your path.'),
      T('risingTackle', 'Rising Tackle', 'Taking off beside an enemy tackles them and carries them up with you, then you let them drop.', (k) => { const tr = k.trig(3); k.hookOn('onTakeoff', (g: Vec3) => { const e = k.nearest(g, 6); if (!e || k.heavy(e) || k.sh.moveLock || !tr()) return; const rel = carry(k, e, 1); if (!rel) return; k.p.velocity.y = 30; k.wait(0.8, () => { rel(); blow(k, e, V(0, -1, 0), 20, { kb: 0.1, up: -30, stun: 1.5 }); }); }, false); }),
      T('cyclone', 'Cyclone', 'New ability: fly circles around your target fast enough to whip up a whirlwind.', undefined, { grants: 'cyclone', icon: 'tornado' }),
      T('returnPass', 'Return Pass', 'At the end of Fly-By Strike you turn around and fly back through the same line.'),
      T('wideSpiral', 'Widening Spiral', 'During Cyclone you spiral outward, sweeping in enemies from much farther away.'),
      T('dragAlong', 'Drag Along', 'Fly-By Strike grabs the first enemy you hit, drags them with you and flings them into the ground at the end.'),
      T('multiPass', 'Triple Pass', 'Fly-By Strike makes three passes, each one aimed through another enemy.', undefined, { req: ['returnPass', 'wideSpiral'] }),
      T('hurricane', 'Hurricane Run', 'Cyclone grows to cover the whole block and lifts trucks. To finish, you climb above it and dive through the middle, driving everything into the ground.'),
    ] },
    { id: 'bomber', name: 'Skyfall', desc: 'Dive, carry and drop.', icon: 'dive', nodes: [
      T('dive', 'Skyfall Strike', 'New ability: fly up and dive onto your target.', undefined, { grants: 'dive', icon: 'dive' }),
      T('airlift', 'Airlift', 'While flying, press grab to swoop down and pick up an enemy or a car below you. The higher you drop it from, the harder it hits.', (k) => {
        k.stats((s) => { s.canGrabEnemies = true; s.maxGrabEnemyMass = Math.max(s.maxGrabEnemyMass, 1500); s.maxLiftMass = Math.max(s.maxLiftMass, 3000); s.throwSpeed *= 1.5; });
        const tr = k.trig(0.5);
        k.pre('grab', (e) => {
          if (k.s.lifting) { const o = k.s.lifting; if (isProp(o)) { if (o.object.parent && !o.held) { e.prop = o; e.targets.length = 0; } } else if (o.alive) { e.prop = undefined; e.targets.splice(0, e.targets.length, o); } return; }
          if (!k.p.flying || k.sh.moveLock || e.cancelled || e.prop || e.targets.length) return;
          const st = k.ctx.kit.stats, g = k.aim(50);
          const o = k.foes(g, 10).find((x) => x.mass <= st.maxGrabEnemyMass && !x.tags.has('boss')) ?? k.props(g, 10, st.maxLiftMass).filter((x) => !x.anchored).sort((a, b) => b.mass - a.mass)[0];
          if (!o || o.position.distanceTo(k.pos) < 3 || !tr()) return;
          e.cancelled = true;
          zip(k, above(o.position, isProp(o) ? 1 : 0.5), 100, () => k.wait(0.05, () => {
            if (k.ctx.kit.held()) return;
            k.s.lifting = o; k.ctx.kit.perform('grabOrThrow'); k.s.lifting = null;
            k.p.velocity.set(0, 26, 0); flightOf(k).airT = 0;
          }));
        }, false, true);
        k.on('throw', (e) => { const o = e.prop ?? e.targets[0]; if (!o) return; const h = clamp(k.alt() / 30, 0.3, 1.5); trackThrown(k, o, (at) => { k.fx.quake(at, 5 + h * 6, pal, k.m); k.aoe(at, 6 + h * 6, 20 + h * 30, { kb: 14, up: 10, d: 15 + h * 25 }); }); });
      }),
      T('skim', 'Skimming Approach', 'Skyfall Strike comes in low and plows along the ground to the target, hitting everyone on the way.'),
      T('abduct', 'Pile Driver', 'Every few seconds an aerial hit grabs the enemy. You carry them up and drive them back into the ground.', (k) => { const tr = k.trig(6); k.hookOn('onStrike', (e: Entity) => { if (!k.p.flying || k.sh.moveLock || !e.alive || k.heavy(e) || !tr()) return; const rel = carry(k, e, 3); if (!rel) return; const g = k.ground(e.position); zip(k, above(g, 22), 60, () => zip(k, above(g, 0.5), 120, () => { rel(); k.hit(e, 35, { st: ['stun', 2] }); k.aoe(g, 7, 20, { kb: 12, up: 8, d: 20 }); k.fx.quake(g, 7, pal, k.m); k.p.velocity.set(0, 12, 0); }), { anim: 'carry' }); }, false); }),
      T('rebound', 'Rebound', 'You kick off the impact of Skyfall Strike and go straight back up. Enemies you hit are left open and take extra damage.', (k) => k.hookOn('onDive', (at: Vec3, r: number) => { for (const e of k.foes(at, r * 1.2)) k.st(e, 'vulnerable', 6, 0.3); })),
      T('heavyHaul', 'Heavy Haul', 'You can carry buses and giant monsters into the air. Dropping one crushes a much wider area.', (k) => { k.stats((s) => { s.maxLiftMass = Math.max(s.maxLiftMass, 30000); s.maxGrabEnemyMass = Math.max(s.maxGrabEnemyMass, 8000); }); k.on('throw', (e) => { const o = e.prop ?? e.targets[0]; if (o && o.mass > 1500) trackThrown(k, o, (at) => { k.fx.quake(at, 18, pal, 1); k.aoe(at, 18, 50, { kb: 20, up: 12, d: 50, st: ['stun', 2] }); }); }); }),
      T('skipDive', 'Skipping Stone', 'You skip off the impact of Skyfall Strike and slam into the ground twice more along the same line.'),
      T('crashLand', 'Crash Landing', 'Diving into the ground at full speed hits like a Skyfall Strike, with no cooldown to wait for.', (k) => k.hookOn('onCrash', (at: Vec3, sp: number) => { if (k.cd('crash', 3)) diveImpact(k, at, clamp(sp / 120, 0.3, 1)); })),
      T('nextTarget', 'Next Target', 'After a kill in the air, your next attack dives at an enemy from much farther away and drives them into the ground.', (k) => { let armed = false; k.onKill(() => { if (k.p.flying) armed = true; }); k.s.reachBonus = () => (armed ? 50 : 0); k.hookOn('onStrike', (e: Entity) => { if (!armed) return; armed = false; k.hit(e, 30); spikeDown(k, e, (g) => { k.fx.quake(g, 8, pal, k.m); k.aoe(g, 8, 25, { kb: 12, up: 10, d: 25 }); }); }, false); }),
      T('terminal', 'Terminal Velocity', 'Skyfall Strike takes you high above the city before you dive at full speed. The impact craters the street and batters the block.'),
    ] },
    { id: 'guardian', name: 'Air Superiority', desc: 'Outmaneuver anything that shares your sky.', icon: 'shield', nodes: [
      T('evasion', 'Evasive Maneuvers', 'While flying you jink out of the way of some attacks entirely.', (k) => { const tr = k.trig(5); k.guard((i) => { if (!k.p.flying || i.tags?.includes('dot') || !tr()) return; const d = V(rand(-1, 1), 0.5, rand(-1, 1)).normalize(); k.p.velocity.addScaledVector(d, 22); flightOf(k).roll = 0.3; k.ph.airStreaks(k.chest(), d.negate(), 14, 20); return null; }); }),
      T('interceptor', 'Interceptor', 'Dodging toward a distant enemy flies you straight into them with a stunning blow.', (k) => { const tr = k.trig(3); k.on('dodge', () => { const t = k.target(50, 0.8); if (!t || k.sh.moveLock || !tr()) return; const d = mid(t).sub(k.chest()).normalize(); zip(k, t.position.clone().addScaledVector(d, -1.5), 120, () => { k.play('punch', 0.3); blow(k, t, d, 22, { stun: 1.5, s: 1.5 }); }); }, false); }),
      T('tailwind', 'Keep Moving', 'Each kill keeps your momentum going: you fly faster for a few seconds and get some energy back.', (k) => { const f = flightOf(k); let until = 0; k.onKill(() => { k.energy(10); k.buff('haste', 4, 0.3); f.mult = 1.3; until = k.t + 4; }); k.every(0.5, () => { if (k.t > until) f.mult = 1; }); }),
      T('groundFliers', 'No-Fly Zone', 'Your hits knock flying enemies out of the air and do extra damage to anything off the ground.', (k) => { const tr = k.trig(); k.amp((t) => { if (k.airborne(t)) { if (tr() && k.cd('nfz' + t.id, 2)) k.wait(0, () => { k.push(t, V(0, -30, 0)); k.st(t, 'stun', 1.5); k.ph.strike(mid(t), V(0, -1, 0), 1.2, k.m); }); return 1.35; } }); }),
      T('hardTarget', 'Hard Target', 'The faster you fly, the harder you are to hit. At full speed most attacks miss or glance off.', (k) => { const tr = k.trig(); const f = flightOf(k); k.guard((i) => { if (!k.p.flying || f.speed < 15 || i.tags?.includes('dot')) return; tr(); const u = clamp(f.speed / 80, 0, 1); return Math.random() < u * 0.4 ? null : 0.8 - u * 0.4; }); }),
      T('wingover', 'Wingover', 'After an aerial hit you loop over the enemy and strike them again from behind, sending them flying.', (k) => { const tr = k.trig(4); k.hookOn('onStrike', (e: Entity, d0: Vec3) => { if (!k.p.flying || !e.alive || !tr()) return; k.wait(0.15, () => { if (k.sh.moveLock || !e.alive) return; const d = flat(d0); zip(k, e.position.clone().addScaledVector(d, 3), 60, () => { const back = d.clone().negate(); k.face(back); k.play('kick', 0.3); blow(k, e, back, 22, { s: 1.5 }); launchFoe(k, e, back, 35); }, { arc: 5 }); }); }, false); }),
      T('secondBreath', 'Emergency Climb', 'When you are badly hurt you shoot straight up out of reach, knock back anyone close, and catch your breath to recover health.', (k) => { const tr = k.trig(45); k.guard((i) => { if (k.p.health - i.amount > k.p.maxHealth * 0.3 || !tr()) return; k.wait(0, () => { k.heal(0.2); k.buff('invulnerable', 1.5); k.aoe(k.pos, 8, 12, { kb: 22, up: 8, d: 5 }); k.ph.dustRing(k.ground(k.pos), 8, 16, { a: 0.4 }); flightOf(k).takeoff(); zip(k, above(k.pos, 35), 80); }); return 0; }); }),
      T('nearMiss', 'Passing Blow', 'Flying past an enemy within a few meters lets you clip them with a blow without slowing down.', (k) => { const tr = k.trig(); onFly(k, 0.1, (f) => { if (f.speed < 18) return; for (const e of k.foes(k.chest(), 7).slice(0, 3)) if (k.cd('nm' + e.id, 1.5) && tr()) { k.play('punch', 0.25); blow(k, e, f.dir, 14, { kb: 12, s: 0.9 }); } }); }),
      T('spinKick', 'Whirling Kick', 'When enemies crowd you in the air, your melee attack becomes a spinning kick that knocks all of them away.', (k) => { const tr = k.trig(3); k.pre('melee', (e) => { if (!k.p.flying || e.cancelled || k.foes(k.chest(), 6).length < 2 || !tr()) return; e.cancelled = true; k.play('kickSpin', 0.5); for (const t of k.aoe(k.chest(), 7, 20, { kb: 22, up: 4, d: 0, st: ['stun', 1] })) k.ph.strike(mid(t), flat(t.position.clone().sub(k.pos)), 1, k.m); k.ph.vaporRing(k.chest(), V(0, 1, 0), 5, { a: 0.3 }); }, false, true); }),
      T('skyMaster', 'Master of the Sky', 'Staying in the air builds your momentum. Once it peaks, each aerial attack carries you through up to five enemies in one run, and the last hit lands like a sonic boom.', (k) => { const tr = k.trig(4); const f = flightOf(k); k.pre('melee', (e) => {
        if (!k.p.flying || f.airT < 3 || k.sh.moveLock || e.cancelled) return;
        const first = e.targets[0] ?? k.target(60, 0.6); if (!first || !tr()) return;
        e.cancelled = true; k.buff('invulnerable', 1.5); const seen = new Set<Entity>();
        const run = (t: Entity | null, i: number) => {
          if (!t || i >= 5) { const c = k.chest(); k.fx.sonicBoom(c, k.facing(), 10, pal); k.aoe(c, 18, 50, { kb: 25, up: 12, d: 45, st: ['stun', 1.5] }); if (k.alt() < 10) k.fx.quake(k.ground(c), 14, pal, 1); return; }
          seen.add(t); const d = mid(t).sub(k.chest()).normalize();
          zip(k, t.position.clone().addScaledVector(d, -1), 160, () => { k.play(i % 2 ? 'punchAlt' : 'punch', 0.2); blow(k, t, d, 35, { s: 1.8, kb: 18, up: 8 }); run(k.nearest(k.pos, 35, seen), i + 1); });
        };
        run(first, 0);
      }, false, true); }),
    ] },
  ],
});
