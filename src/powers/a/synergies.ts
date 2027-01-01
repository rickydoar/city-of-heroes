import type { DamageType, Entity, HeroAnim, PowerId, SynergyDef, Vec3 } from '@/contracts';
import { K, V, ability, above, around, flat, kitOf, mid, rand } from './core';
import { fissure } from './constructs';
import { zip, type FlightState } from './flight';
import { PAL, type Pal } from './fx/fx';
import { icon } from './icons';
import * as vfx from './synfx/effects';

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
    install(rt) { const k = new K(rt, full, type, pal); if (type === 'fire') k.ph.flip.warm(); vfx.warm(k); if (passive) k.wait(0, () => { passive(k); k.commit(); }); },
  };
}

/** Climb above a point and come down on it. */
function dive(k: K, to: Vec3, h: number, land: () => void) {
  const f = flyer(k); f?.takeoff(); k.buff('invulnerable', 2.5);
  zip(k, above(k.pos.clone().lerp(to, 0.6), h), 120, () => zip(k, to, 200, () => { k.play('landHard', 0.7); k.p.velocity.set(0, 0, 0); land(); }));
}

function burnZone(k: K, at: Vec3, r: number, dur: number, dmg = 6) {
  let b = 0;
  vfx.burnField(k, at, r, dur);
  k.during(dur, (dt) => {
    b += dt;
    if (b > 0.5) { b = 0; k.aoe(at, r, dmg, { kb: 0.1, up: 0, d: 0, type: 'fire', st: ['burn', 2, 4] }); }
  });
}

function skyBolt(k: K, at: Vec3, dmg: number, r = 5) {
  const g = k.ground(at);
  vfx.stormBolt(k, g);
  k.aoe(g, r, dmg, { type: 'electric', kb: 6, up: 6, d: 12, st: ['shock', 1.5], st2: ['stun', 0.8] }); k.fx.sfx('thunder', g, 0.6, 1.2);
}

export const synergies: SynergyDef[] = [
  syn('meteorDive', 'Meteor Dive', ['strength', 'flight'], 'meteor', 'physical', PAL.strength,
    'Climb high and drive both fists into the ground at supersonic speed. The crater is enormous and cracks split the streets in every direction.',
    { cd: 25, en: 40, range: 120, fn: (k) => {
      const g = k.aimGround(120), fl = vfx.meteorFlight(k, g);
      dive(k, g, 70, () => {
        fl.stop(); vfx.meteorImpact(k, g); k.scr.slowMo(0.35, 0.5);
        k.blast(g, 30, 120, { kb: 28, up: 18, d: 95, st: ['stun', 2.5], tags: ['ultimate'] }); k.scatter(g, 35, 28, 10);
        for (let i = 0; i < 6; i++) fissure(k, g, around(V(), 1, i * 1.047), 36, { dmg: 30, w: 3, h: 3.5, d: 40, calm: 99, onStep: (p, j) => vfx.fissureStep(k, p, j) });
        flyer(k)?.land(); k.p.onGround = true;
      });
    } }),

  syn('magmaFists', 'Magma Fists', ['strength', 'fire'], 'rage', 'fire', PAL.fire,
    'Your punches set enemies on fire. Activate to wreathe your fists in molten rock for 10 seconds: every blow bursts into flame and leaves the ground burning.',
    { cd: 30, en: 35, anim: 'powerUp', fn: (k) => {
      k.s.hot = true; const g = k.ground(k.pos);
      vfx.magmaStart(k, g, 10); k.blast(g, 10, 35, { kb: 14, up: 8, st: ['burn', 4, 6] });
      k.during(10, () => {}, () => { k.s.hot = false; });
    } },
    (k) => {
      k.pre('melee', (e) => { if (k.s.hot) e.damage.type = 'fire'; });
      k.on('hit', (e) => {
        for (const t of e.targets) k.st(t, 'burn', 3, 4);
        const at = mid(e.targets[0]);
        if (k.s.hot && k.cd('mb', 0.3)) { vfx.magmaHit(k, at, true); k.aoe(at, 7, 25, { kb: 14, up: 8, d: 20, st: ['burn', 4, 6] }); if (k.cd('mz', 1.5)) burnZone(k, k.ground(at), 5, 4); } else vfx.magmaHit(k, at, false);
      });
      tap(k, 'strength', 'onSlam', (at: Vec3, r: number) => { if (k.cd('ms', 1)) { vfx.magmaSlam(k, at, r); burnZone(k, at, r * 0.7, 4); } });
    }),

  syn('titanForm', 'Titan Form', ['strength', 'earth'], 'mountain', 'physical', PAL.earth,
    'Pull the bedrock up around your body and grow into a stone giant for 12 seconds. Your blows raise spikes of rock and your steps shake the street.',
    { cd: 45, en: 50, anim: 'powerUp', fn: (k) => {
      const g = k.ground(k.pos), S = 3;
      k.s.titan = true; k.scale(S); k.toughen('titan', 12, 0.5); k.buff('empower', 12, 0.25);
      vfx.titanStart(k, g, 12); k.blast(g, 18, 60, { kb: 20, up: 14, d: 60 });
      k.p.avatar.setAura('earth', 0x8a7058, 0.8);
      let step = 0;
      k.during(12, (dt) => {
        step += dt;
        if (step > 0.5 && k.p.velocity.length() > 3) { step = 0; const p = k.ground(k.pos); vfx.titanStep(k, p); k.aoe(p, 8, 15, { kb: 12, up: 8, d: 30 }); }
      }, () => { k.s.titan = false; k.scale(1); k.p.avatar.setAura(null, 0, 0); if (!k.dead) vfx.titanEnd(k); });
    } },
    (k) => k.on('melee', (e) => {
      if (!k.s.titan || !k.cd('tt', 0.4)) return;
      const d = flat(e.dir);
      fissure(k, k.pos, d, 28, { dmg: 40, w: 3.5, h: 3, d: 50, calm: 99, onStep: (p, i) => { if (i % 2) vfx.titanSpike(k, p, d, i); } });
    })),

  syn('stormRider', 'Storm Rider', ['flight', 'lightning'], 'bolt', 'electric', PAL.storm,
    'Fast flight charges your body and arcs lightning into enemies you pass. Activate to ride a storm front for 8 seconds, calling bolts down on everything below you.',
    { cd: 30, en: 40, anim: 'castUp', fn: (k) => {
      flyer(k)?.takeoff(); let a = 0.4;
      vfx.stormStart(k, 8);
      k.during(8, (dt) => {
        a += dt;
        if (a > 0.45) { a = 0; const fs = k.foes(k.ground(k.pos), 40); const e = fs[(Math.random() * fs.length) | 0]; skyBolt(k, e ? e.position : around(k.pos, rand(5, 25), rand(0, 6.28)), 30, 7); }
      });
    } },
    (k) => onFly(k, 0.5, (f) => { if (f.speed < 20) return; for (const e of k.foes(k.pos, 25).slice(0, 2)) { vfx.stormArc(k, e); k.hit(e, 10, { st: ['shock', 0.6], st2: ['slow', 1, 0.3] }); } })),

  syn('blizzardFront', 'Blizzard Front', ['flight', 'ice'], 'snow', 'cold', PAL.ice,
    'Fly forward at the head of a freezing gale. Everything in a wide path is frozen solid and left among spikes of ice.',
    { cd: 22, en: 35, fn: (k) => {
      flyer(k)?.takeoff(); k.buff('invulnerable', 1.5);
      const d = k.aimFlat(); let to = k.pos.clone().addScaledVector(d, 80); to.y = Math.max(k.ground(to).y + 4, Math.min(k.pos.y, k.ground(k.pos).y + 15)); to = k.clearTo(to, above(k.pos, 2), 3);
      const seen = new Set<Entity>(); let a = 0, n = 0;
      const gale = vfx.blizzardStart(k, d);
      zip(k, to, 80, () => { k.p.velocity.copy(d).multiplyScalar(20); gale.end(); }, { tick: (dt) => {
        a += dt; if (a < 0.05) return; a = 0; n++;
        const g = k.ground(k.pos);
        if (n % 3 === 0) { gale.step(g); k.smash(g, 10, 20, d); }
        for (const e of k.foes(above(g, 3), 14)) if (!seen.has(e)) { seen.add(e); k.hit(e, 45, { tags: ['aoe'], st: ['freeze', 4] }); gale.freeze(e); }
      } });
    } },
    (k) => tap(k, 'flight', 'onDive', (at: Vec3, r: number) => { vfx.iceBurst(k, at, r * 0.7); k.aoe(at, r, 15, { kb: 0.1, up: 0, d: 0, st: ['freeze', 2.5] }); })),

  syn('gammaColossus', 'Gamma Colossus', ['strength', 'radiation'], 'rad', 'radiation', PAL.gamma,
    'Flood your muscles with radiation and swell into a colossus for 12 seconds. Your body irradiates everyone near you, and each blow releases a pulse of gamma energy.',
    { cd: 45, en: 50, anim: 'roar', fn: (k) => {
      k.s.gamma = true; k.scale(2.6); k.toughen('gamma', 12, 0.5); k.buff('empower', 12, 0.25); k.buff('regen', 12, 4);
      k.p.avatar.setAura('radiation', PAL.gamma.c, 1);
      const g = k.ground(k.pos); vfx.gammaStart(k, g, 12); k.blast(g, 18, 60, { kb: 20, up: 12, d: 50, st: ['irradiated', 6, 8] });
      let a = 0;
      k.during(12, (dt) => {
        a += dt;
        if (a > 0.5) { a = 0; vfx.gammaTick(k); k.aoe(k.pos, 12, 8, { kb: 0.1, up: 0, d: 0, st: ['irradiated', 3, 6] }); }
      }, () => { k.s.gamma = false; k.scale(1); k.p.avatar.setAura(null, 0, 0); if (!k.dead) vfx.gammaEnd(k); });
    } },
    (k) => k.on('melee', (e) => {
      if (!k.s.gamma || !k.cd('gp', 0.4)) return;
      const at = k.ground(k.pos.clone().addScaledVector(flat(e.dir), 6));
      vfx.gammaPulse(k, at); k.aoe(at, 12, 35, { kb: 18, up: 10, d: 45, st: ['irradiated', 5, 8] });
    })),

  syn('starfall', 'Starfall', ['flight', 'energy'], 'star', 'energy', PAL.energy,
    'Rise above the fight wrapped in energy and loose a dozen falling stars onto the enemies below.',
    { cd: 25, en: 40, anim: 'castUp', range: 80, fn: (k) => {
      flyer(k)?.takeoff(); const c = k.aimGround(80); vfx.starRise(k);
      zip(k, above(k.pos, 25), 70, () => {
        const slot = vfx.starHalo(k);
        const fs = k.foes(c, 35);
        for (let i = 0; i < 12; i++) k.wait(i * 0.1, () => {
          const e = fs[i % Math.max(1, fs.length)], g = k.ground(e && e.alive ? e.position : around(c, rand(3, 20), rand(0, 6.28)));
          const from = k.chest(), star = vfx.starShot(k, slot(i), g, i), T = Math.max(1, from.distanceTo(g)) / 90; let t = 0;
          k.shoot(from, g, { speed: 90, arc: 10, r: 0.5, tick: (p, dt) => { t += dt; star.move(p, t / T); },
            onHit: (at) => { star.hit(at); k.blast(at, 8, 30, { kb: 10, up: 10, d: 25 }); } });
        });
      });
    } }),

  syn('supernova', 'Supernova Impact', ['strength', 'flight', 'fire'], 'burst', 'fire', PAL.fire,
    'Climb into the upper sky, ignite, and fall like a dying star. The blast devastates the district and leaves it burning.',
    { cd: 90, en: 80, range: 150, fn: (k) => {
      const g = k.aimGround(150), fl = vfx.novaFlight(k, g);
      dive(k, g, 130, () => {
        k.scr.flash(0xffd8b0, 0.25, 0.5); k.scr.slowMo(0.3, 0.8);
        fl.stop(); vfx.novaImpact(k, g);
        k.blast(g, 50, 250, { kb: 40, up: 25, d: 100, st: ['burn', 6, 12], tags: ['ultimate'] }); k.scatter(g, 55, 40, 14);
        k.wait(2.5, () => burnZone(k, g, 25, 8, 10));
        flyer(k)?.land(); k.p.onGround = true;
      });
    } }),
];
