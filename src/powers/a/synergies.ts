import * as THREE from 'three';
import type { DamageType, Entity, HeroAnim, PowerId, SynergyDef, Vec3 } from '@/contracts';
import { K, V, ability, above, around, flat, kitOf, mid, rand } from './core';
import { fissure } from './constructs';
import { zip, type FlightState } from './flight';
import { PAL, P, type Pal } from './fx/fx';
import { icon } from './icons';

const other = (k: K, id: PowerId): K | undefined => { const rt = k.ctx.powers?.runtime?.(id); return rt ? kitOf(rt) : undefined; };
const flyer = (k: K) => other(k, 'flight')?.s.flight as FlightState | undefined;
/** Attach to another power's hook for as long as this synergy lives. */
function tap(k: K, id: PowerId, key: string, fn: (...a: any[]) => void) {
  const o = other(k, id); if (!o) return;
  o.hookOn(key, (...a: any[]) => { if (!k.dead) fn(...a); }, false);
}
function onFly(k: K, every: number, fn: (f: FlightState) => void) {
  const f = flyer(k); if (!f) return; let a = 0;
  const h = (dt: number) => { a += dt; if (a >= every) { a = 0; fn(f); } };
  f.hooks.push(h); k.cleanup(() => { const i = f.hooks.indexOf(h); if (i >= 0) f.hooks.splice(i, 1); });
}

function syn(id: string, name: string, powers: PowerId[], ic: string, type: DamageType, pal: Pal, desc: string,
  act: { cd: number; en: number; anim?: HeroAnim; range?: number; fn: (k: K) => boolean | void }, passive?: (k: K) => void): SynergyDef {
  const full = `syn.${id}`;
  return {
    id: full, name, description: desc, powers, icon: icon(ic), requiresPoints: powers.length > 2 ? 10 : 5,
    ability: ability(full, name, desc, ic, act.cd, act.en, act.fn, { power: 'synergy', anim: act.anim, range: act.range ?? 60 }),
    // Hooks attach a tick later so the base powers' runtimes exist whatever the install order.
    install(rt) { const k = new K(rt, full, type, pal); if (type === 'fire') k.ph.flip.warm('boom', 'boom2', 'flame', 'fireball'); if (passive) k.wait(0, () => { passive(k); k.commit(); }); },
  };
}

/** Climb above a point and come down on it. */
function dive(k: K, to: Vec3, h: number, land: () => void, tick?: (a: Vec3, b: Vec3) => void) {
  const f = flyer(k); f?.takeoff(); k.buff('invulnerable', 2.5);
  let prev = k.chest();
  const t = () => { const c = k.chest(); tick?.(prev, c); prev = c; };
  zip(k, above(k.pos.clone().lerp(to, 0.6), h), 120, () => zip(k, to, 200, () => { k.play('landHard', 0.7); k.p.velocity.set(0, 0, 0); land(); }, { tick: t }), { tick: t });
}

function burnZone(k: K, at: Vec3, r: number, dur: number, dmg = 6) {
  let a = 0, b = 0;
  k.during(dur, (dt) => {
    a += dt; b += dt;
    if (a > 0.15) { a = 0; for (let i = 0; i < 1 + r / 8; i++) k.ph.flames(k.ground(around(at, r * Math.sqrt(Math.random()), rand(0, 6.28))), 1 + r * 0.08, 2, 1.8); }
    if (b > 0.5) { b = 0; k.aoe(at, r, dmg, { kb: 0.1, up: 0, d: 0, type: 'fire', st: ['burn', 2, 4] }); }
  });
}

const FROST = new THREE.Color(0.75, 0.82, 0.9), STORM = new THREE.Color(0.1, 0.105, 0.12), GAMMA = new THREE.Color(0.25, 0.4, 0.2);
const iceMat = (k: K) => k.fx.crystalMat(0xbcd8e8);

function iceSpikes(k: K, at: Vec3, n: number, r: number, h: number) {
  for (let i = 0; i < n; i++) { const a = rand(0, 6.28), p = k.ground(around(at, r * rand(0.3, 1), a)); k.fx.erupt(p, h * 0.8, h * rand(0.7, 1.3), { kind: 'crystal', mat: iceMat(k), tilt: V(Math.cos(a) * 0.4, 0, Math.sin(a) * 0.4), life: 3, delay: i * 0.03 }); }
}
function skyBolt(k: K, at: Vec3, dmg: number, r = 5) {
  const g = k.ground(at);
  k.fx.bolt(g.clone().add(V(rand(-8, 8), 70, rand(-8, 8))), g, PAL.storm.c, { width: 0.6, life: 0.5, branches: 7, i: 5 });
  k.fx.light(above(g, 4), PAL.storm.glow, 3.5, 35, 0.35); k.fx.impact(above(g, 0.5), V(0, 1, 0), PAL.storm, 1.5, 1);
  k.fx.decal(g, r * 0.7, { mode: 1, col: PAL.storm.glow, heat: 0.5, life: 5 });
  k.aoe(g, r, dmg, { type: 'electric', kb: 6, up: 6, d: 12, st: ['shock', 1.5], st2: ['stun', 0.8] }); k.fx.sfx('thunder', g, 0.6, 1.2);
}

export const synergies: SynergyDef[] = [
  syn('meteorDive', 'Meteor Dive', ['strength', 'flight'], 'meteor', 'physical', PAL.strength,
    'Climb high and drive both fists into the ground at supersonic speed. The crater is enormous and cracks split the streets in every direction.',
    { cd: 25, en: 40, range: 120, fn: (k) => {
      const g = k.aimGround(120);
      dive(k, g, 70, () => {
        k.fx.quake(g, 30, PAL.strength, 1, { power: 1 }); k.fx.sonicBoom(above(g, 2), V(0, 1, 0), 14, PAL.strength); k.scr.slowMo(0.35, 0.5);
        k.blast(g, 30, 120, { kb: 28, up: 18, d: 95, st: ['stun', 2.5], tags: ['ultimate'] }); k.scatter(g, 35, 28, 10);
        for (let i = 0; i < 6; i++) fissure(k, g, around(V(), 1, i * 1.047), 36, { dmg: 30, w: 3, h: 3.5, d: 40 });
        flyer(k)?.land(); k.p.onGround = true;
      }, (a, b) => k.ph.wakeLine(a, b, 1.2, { a: 0.25, life: 1.2 }));
    } }),

  syn('magmaFists', 'Magma Fists', ['strength', 'fire'], 'rage', 'fire', PAL.fire,
    'Your punches set enemies on fire. Activate to wreathe your fists in molten rock for 10 seconds: every blow bursts into flame and leaves the ground burning.',
    { cd: 30, en: 35, anim: 'powerUp', fn: (k) => {
      k.s.hot = true; const g = k.ground(k.pos);
      k.fx.quake(g, 10, PAL.fire, 1); k.blast(g, 10, 35, { kb: 14, up: 8, st: ['burn', 4, 6] });
      let a = 0;
      k.during(10, (dt) => { a += dt; if (a > 0.05) { a = 0; for (const s of ['handL', 'handR'] as const) k.ph.flip.play('fireball', k.sock(s), 0.4, { life: 0.3, grow: 0.5, i: 1.5, v: V(0, 1.5, 0) }); } if (k.cd('ml', 0.3)) k.fx.light(k.chest(), PAL.fire.glow, 1.5, 10, 0.4); }, () => { k.s.hot = false; });
    } },
    (k) => {
      k.pre('melee', (e) => { if (k.s.hot) e.damage.type = 'fire'; });
      k.on('hit', (e) => {
        for (const t of e.targets) k.st(t, 'burn', 3, 4);
        const at = mid(e.targets[0]); k.ph.flip.play('fireball', at, 1, { life: 0.4, grow: 1.4, i: 1.8 });
        if (k.s.hot && k.cd('mb', 0.3)) { k.fx.explosion(at, 4); k.aoe(at, 7, 25, { kb: 14, up: 8, d: 20, st: ['burn', 4, 6] }); if (k.cd('mz', 1.5)) burnZone(k, k.ground(at), 5, 4); }
      });
      tap(k, 'strength', 'onSlam', (at: Vec3, r: number) => { if (k.cd('ms', 1)) { k.ph.fireball(above(at, 2), r * 0.5); burnZone(k, at, r * 0.7, 4); } });
    }),

  syn('titanForm', 'Titan Form', ['strength', 'earth'], 'mountain', 'physical', PAL.earth,
    'Pull the bedrock up around your body and grow into a stone giant for 12 seconds. Your blows raise spikes of rock and your steps shake the street.',
    { cd: 45, en: 50, anim: 'powerUp', fn: (k) => {
      const g = k.ground(k.pos), S = 3;
      k.s.titan = true; k.scale(S); k.toughen('titan', 12, 0.4); k.buff('empower', 12, 0.4);
      k.fx.quake(g, 18, PAL.earth, 1); k.blast(g, 18, 60, { kb: 20, up: 14, d: 60 });
      k.p.avatar.setAura('earth', 0x8a7058, 0.8);
      let step = 0;
      k.during(12, (dt) => {
        if (Math.random() < dt * 6) k.ph.grit(above(k.pos, rand(2, 4.5)), 4, 2);
        step += dt;
        if (step > 0.5 && k.p.velocity.length() > 3) { step = 0; const p = k.ground(k.pos); k.ph.tremor(p, 8); k.ph.cracks(p, 5, 6); k.fx.shake(0.25); k.aoe(p, 8, 15, { kb: 12, up: 8, d: 30 }); }
      }, () => { k.s.titan = false; k.scale(1); k.p.avatar.setAura(null, 0, 0); if (!k.dead) { k.ph.chunks(above(k.pos, 3), 60, 12, 0.6, { r: 2 }); k.ph.dustBurst(above(k.pos, 2), 4, 10); } });
    } },
    (k) => k.on('melee', (e) => {
      if (!k.s.titan || !k.cd('tt', 0.4)) return;
      const d = flat(e.dir), mat = k.fx.rockMat(0xd8d0c8);
      fissure(k, k.pos, d, 28, { dmg: 40, w: 3.5, h: 3, d: 50, onStep: (p, i) => { if (i % 2) k.fx.erupt(p, 2.5, rand(4, 7), { kind: 'spike', mat, tilt: d.clone().multiplyScalar(0.4), life: 2.5 }); } });
    })),

  syn('stormRider', 'Storm Rider', ['flight', 'lightning'], 'bolt', 'electric', PAL.storm,
    'Fast flight charges your body and arcs lightning into enemies you pass. Activate to ride a storm front for 8 seconds, calling bolts down on everything below you.',
    { cd: 30, en: 40, anim: 'castUp', fn: (k) => {
      flyer(k)?.takeoff(); let a = 0.4, c = 0;
      k.during(8, (dt) => {
        a += dt; c += dt;
        if (c > 0.06) { c = 0; const q = around(k.pos, 22 * Math.sqrt(Math.random()), rand(0, 6.28), rand(16, 22)); k.ph.smoke.emit({ x: q.x, y: q.y, z: q.z, vx: k.p.velocity.x * 0.5, vz: k.p.velocity.z * 0.5, s0: 8, s1: 14, life: 3, a: 0.45, aspect: 1.8, rot: rand(-0.2, 0.2), spin: 0, drag: 1, rise: 0, ...k.ph.dustRGB(1, STORM) }); }
        if (Math.random() < dt * 8) k.fx.bolt(k.chest(), k.chest().add(V(rand(-3, 3), rand(-3, 3), rand(-3, 3))), PAL.storm.c, { width: 0.06, life: 0.1 });
        if (a > 0.45) { a = 0; const fs = k.foes(k.ground(k.pos), 40); const e = fs[(Math.random() * fs.length) | 0]; skyBolt(k, e ? e.position : around(k.pos, rand(5, 25), rand(0, 6.28)), 30, 7); }
      });
    } },
    (k) => onFly(k, 0.5, (f) => { if (f.speed < 20) return; for (const e of k.foes(k.pos, 25).slice(0, 2)) { k.fx.bolt(k.chest(), mid(e), PAL.storm.c, { width: 0.12 }); k.hit(e, 10, { st: ['shock', 0.6], st2: ['slow', 1, 0.3] }); } })),

  syn('blizzardFront', 'Blizzard Front', ['flight', 'ice'], 'snow', 'cold', PAL.ice,
    'Fly forward at the head of a freezing gale. Everything in a wide path is frozen solid and left among spikes of ice.',
    { cd: 22, en: 35, fn: (k) => {
      flyer(k)?.takeoff(); k.buff('invulnerable', 1.5);
      const d = k.aimFlat(), to = k.pos.clone().addScaledVector(d, 80); to.y = Math.max(k.ground(to).y + 4, Math.min(k.pos.y, k.ground(k.pos).y + 15));
      const seen = new Set<Entity>(); let a = 0, n = 0;
      zip(k, to, 80, () => { k.p.velocity.copy(d).multiplyScalar(20); }, { tick: (dt) => {
        a += dt; if (a < 0.05) return; a = 0; n++;
        const g = k.ground(k.pos), side = V(-d.z, 0, d.x);
        for (let i = 0; i < 3; i++) k.ph.wake(g.clone().addScaledVector(side, rand(-12, 12)).setY(g.y + rand(1, 5)), 3.5, { c: FROST, a: 0.2, life: 1.8, v: d.clone().multiplyScalar(25) });
        k.fx.burst(above(g, 3), { n: 30, kind: P.GLOW, col: 0xe8f4ff, i: 1.5, r: 10, dir: d, spread: 0.4, speed: 30, size: 0.06, grow: 1, life: 0.8, drag: 1 });
        if (n % 3 === 0) { k.fx.decal(g, 10, { mode: 2, col: 0x304050, heat: 0.2, life: 7 }); iceSpikes(k, g, 3, 9, 4); k.smash(g, 10, 20, d); }
        for (const e of k.foes(above(g, 3), 14)) if (!seen.has(e)) { seen.add(e); k.hit(e, 45, { tags: ['aoe'], st: ['freeze', 4] }); }
      } });
    } },
    (k) => tap(k, 'flight', 'onDive', (at: Vec3, r: number) => { iceSpikes(k, at, 10, r * 0.7, 4); k.aoe(at, r, 15, { kb: 0.1, up: 0, d: 0, st: ['freeze', 2.5] }); })),

  syn('gammaColossus', 'Gamma Colossus', ['strength', 'radiation'], 'rad', 'radiation', PAL.gamma,
    'Flood your muscles with radiation and swell into a colossus for 12 seconds. Your body irradiates everyone near you, and each blow releases a pulse of gamma energy.',
    { cd: 45, en: 50, anim: 'roar', fn: (k) => {
      k.s.gamma = true; k.scale(2.6); k.toughen('gamma', 12, 0.45); k.buff('empower', 12, 0.4); k.buff('regen', 12, 4);
      k.p.avatar.setAura('radiation', PAL.gamma.c, 1);
      const g = k.ground(k.pos); k.fx.quake(g, 18, PAL.gamma, 1); k.blast(g, 18, 60, { kb: 20, up: 12, d: 50, st: ['irradiated', 6, 8] });
      let a = 0;
      k.during(12, (dt) => {
        a += dt;
        if (Math.random() < dt * 15) k.ph.wake(above(k.pos, rand(1, 4)), 1.2, { c: GAMMA, a: 0.25, life: 1.2, v: V(0, 2, 0) });
        if (a > 0.5) { a = 0; k.fx.light(above(k.pos, 3), PAL.gamma.glow, 1.5, 16, 0.6); k.aoe(k.pos, 12, 8, { kb: 0.1, up: 0, d: 0, st: ['irradiated', 3, 6] }); }
      }, () => { k.s.gamma = false; k.scale(1); k.p.avatar.setAura(null, 0, 0); });
    } },
    (k) => k.on('melee', (e) => {
      if (!k.s.gamma || !k.cd('gp', 0.4)) return;
      const at = k.ground(k.pos.clone().addScaledVector(flat(e.dir), 6));
      k.fx.explosion(above(at, 2), 6, PAL.gamma); k.ph.tremor(at, 10); k.aoe(at, 12, 35, { kb: 18, up: 10, d: 45, st: ['irradiated', 5, 8] });
    })),

  syn('starfall', 'Starfall', ['flight', 'energy'], 'star', 'energy', PAL.energy,
    'Rise above the fight wrapped in energy and loose a dozen falling stars onto the enemies below.',
    { cd: 25, en: 40, anim: 'castUp', range: 80, fn: (k) => {
      flyer(k)?.takeoff(); const c = k.aimGround(80);
      zip(k, above(k.pos, 25), 70, () => {
        k.fx.one(k.chest(), P.GLOW, PAL.energy.c, 8, 0.6, 3); k.fx.light(k.chest(), PAL.energy.glow, 3, 40, 1.5);
        const fs = k.foes(c, 35);
        for (let i = 0; i < 12; i++) k.wait(i * 0.1, () => {
          const e = fs[i % Math.max(1, fs.length)], g = k.ground(e && e.alive ? e.position : around(c, rand(3, 20), rand(0, 6.28)));
          let prev = k.chest();
          k.shoot(prev, g, { speed: 90, arc: 10, col: PAL.energy.c, w: 0.4, r: 0.5, tick: (p) => { k.fx.one(p, P.GLOW, PAL.energy.c2, 1.2, 0.08, 3); k.ph.wakeLine(prev, p, 0.6, { a: 0.06, life: 0.7 }); prev = p.clone(); },
            onHit: (at) => { k.fx.explosion(above(at, 1), 4, PAL.energy); k.ph.tremor(at, 6); k.blast(at, 8, 30, { kb: 10, up: 10, d: 25 }); } });
        });
      });
    } }),

  syn('supernova', 'Supernova Impact', ['strength', 'flight', 'fire'], 'burst', 'fire', PAL.fire,
    'Climb into the upper sky, ignite, and fall like a dying star. The blast levels the district and leaves it burning.',
    { cd: 90, en: 80, range: 150, fn: (k) => {
      const g = k.aimGround(150);
      dive(k, g, 130, () => {
        k.scr.flash(0xffd8b0, 0.25, 0.5); k.scr.slowMo(0.3, 0.8);
        k.fx.quake(g, 45, PAL.fire, 1, { power: 1 });
        k.ph.fireball(above(g, 10), 16); k.wait(0.35, () => k.ph.fireball(above(g, 26), 12));
        for (let i = 0; i < 8; i++) k.wait(0.1 + i * 0.08, () => k.ph.fireball(around(g, 20, i * 0.785, 3), 7));
        k.ph.dustRing(g, 45, 40, { a: 0.4, life: 5 }); k.fx.light(above(g, 15), PAL.fire.glow, 4, 45, 3);
        k.blast(g, 50, 250, { kb: 40, up: 25, d: 100, st: ['burn', 6, 12], tags: ['ultimate'] }); k.scatter(g, 55, 40, 14);
        burnZone(k, g, 25, 8, 10);
        flyer(k)?.land(); k.p.onGround = true;
      }, (a, b) => { k.ph.fireTrail(a, b, 3); });
    } }),
];
