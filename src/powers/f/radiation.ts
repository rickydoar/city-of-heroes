import type { BaseMoveEvent, Entity, PowerDef, PowerRuntime, Prop, StatusId, Vec3 } from '@/contracts';
import { Kit, ability, buildTree, icon, type Ab, type AoeOpts, type Tal } from './core';
import { V } from './vfx/fx';
import { GAMMA, beamFx, chargeUp, explosion, mushroom, nova, orb, radZone } from './vfx/effects';
import { CHERENKOV, HEAL, TOXIC, coneFx, distort, healFx, lance, radHit, radPreview, shimmer, slag, stream, vapor, vent } from './radiation-fx';

// ---------- shared state: contaminated ground and irradiated metal
interface Zone { pos: Vec3; r: number; left: number; age: number; water: boolean; dose: number; vis: { stop(): void }; visR: number }
interface Hot { prop: Prop; left: number; age: number }
interface Rad { zones: Zone[]; hot: Hot[]; bolts: number; beam: Beam | null }
interface Beam { vis: ReturnType<typeof beamFx>; end: Vec3; t: number; tick: number; n: number; stop(): void }

const R = (k: Kit) => k.s.rad as Rad;
const flat = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);
const up = (p: Vec3, y: number) => V(p.x, p.y + y, p.z);
const MAX_ZONES = 8, MAX_R = 22;
const DEBUFFS: StatusId[] = ['burn', 'chill', 'freeze', 'shock', 'stun', 'root', 'slow', 'fear', 'confuse', 'irradiated', 'weaken', 'vulnerable', 'blind'];

const isWater = (k: Kit, g: Vec3) => k.ctx.world.isWater(g.x, g.z) && g.y - k.ctx.world.seaLevel < 2;
const isMetal = (p: Prop) => p.surface === 'metal' || /car|bus|truck|taxi|van|vehicle|lamp|hydrant/i.test(p.kind);
const zoneAt = (k: Kit, p: Vec3, pad = 0) => R(k).zones.find((z) => flat(z.pos, p) <= z.r + pad && Math.abs(z.pos.y - p.y) < 8);
const inZone = (k: Kit, z: Zone) => k.foes(z.pos, z.r + 4).filter((e) => flat(e.position, z.pos) <= z.r + e.radius);

function drawZone(k: Kit, z: Zone) {
  z.vis?.stop(); z.visR = z.r;
  z.vis = radZone(k.fx, z.pos, z.r, Infinity, z.water ? CHERENKOV : GAMMA, z.pos);
}
function removeZone(k: Kit, z: Zone) {
  const zs = R(k).zones, i = zs.indexOf(z);
  if (i >= 0) { zs.splice(i, 1); z.vis.stop(); }
}
function addZone(k: Kit, pos: Vec3, r: number, dur: number): Zone {
  const zs = R(k).zones, g = k.ground(pos), water = isWater(k, g);
  if (water) { r *= 1.5; dur *= 1.5; }
  r = Math.min(r, MAX_R);
  let z = zs.find((o) => flat(o.pos, g) < Math.max(o.r, r) * 0.75 && Math.abs(o.pos.y - g.y) < 4);
  const merged = !!z;
  if (z) {
    const w = (r * r) / (r * r + z.r * z.r);
    z.pos.lerp(g, w * 0.5); z.pos.y = k.floor(z.pos.x, z.pos.z, z.pos.y + 2);
    z.r = Math.min(MAX_R, Math.max(z.r, r, Math.sqrt(z.r * z.r + r * r * 0.5)));
    z.left = Math.min(30, Math.max(z.left, dur) + dur * 0.25); z.dose++;
    if (z.r > z.visR * 1.15) drawZone(k, z);
  } else {
    if (zs.length >= MAX_ZONES) removeZone(k, zs.reduce((a, b) => (a.left * a.r < b.left * b.r ? a : b)));
    z = { pos: g, r, left: dur, age: 0, water, dose: 1, vis: null!, visR: r };
    drawZone(k, z); zs.push(z);
  }
  activateMetal(k, z.pos, z.r, dur);
  k.fire('zone', z, merged);
  return z;
}

function activateMetal(k: Kit, c: Vec3, r: number, dur = 8) {
  const hot = R(k).hot;
  for (const prop of k.ctx.props.query(c, r)) {
    if (!isMetal(prop) || prop.held) continue;
    const h = hot.find((o) => o.prop === prop);
    if (h) { h.left = Math.max(h.left, dur); continue; }
    if (hot.length >= 6) break;
    const n = { prop, left: dur, age: 0 }; hot.push(n);
    shimmer(k.fx, () => (hot.includes(n) ? up(prop.position, -0.5) : null), 1.5, dur + 10, GAMMA, Math.min(2, prop.radius));
    k.fire('metal', n);
  }
}
function dropHot(k: Kit, h: Hot) { const a = R(k).hot, i = a.indexOf(h); if (i >= 0) a.splice(i, 1); }

function setup(rt: PowerRuntime) {
  const k = new Kit(rt, 'radiation', 'radiation', GAMMA);
  const rad: Rad = { zones: [], hot: [], bolts: 0, beam: null };
  k.s.rad = rad; k.s.zones = rad.zones;
  k.s.addZone = (pos: Vec3, r: number, dur: number) => { if (!k.s.dead) addZone(k, pos, r, dur); };
  k.cleanup(() => { k.s.dead = true; rad.beam?.stop(); rad.zones.forEach((z) => z.vis.stop()); rad.zones.length = 0; rad.hot.length = 0; });
  let acc = 0;
  k.run((dt) => {
    for (const z of rad.zones) { z.left -= dt; z.age += dt; }
    if ((acc += dt) < 0.5) return;
    acc = 0;
    for (const z of [...rad.zones]) {
      if (z.left <= 0) { removeZone(k, z); continue; }
      const foes = inZone(k, z);
      for (const e of foes) {
        k.hit(e, 1.2 + Math.min(1.5, z.dose * 0.3), { tags: ['dot', 'aoe'], id: 'radiation.zone' });
        k.status(e, 'irradiated', 3, 1.5);
        if (z.water) k.status(e, 'slow', 1.5, 0.3);
      }
      if (z.water && Math.random() < 0.4) vapor(k.fx, up(z.pos, 0.5), z.r * 0.6, 3, CHERENKOV, 2.5);
      k.fire('zoneTick', z, foes.filter((e) => e.alive));
    }
    for (const h of [...rad.hot]) {
      h.left -= 0.5; h.age += 0.5;
      if (h.left <= 0 || h.prop.health <= 0) { dropHot(k, h); continue; }
      const p = h.prop.position;
      k.dot(p, h.prop.radius + 3, 1.5, { status: ['irradiated', 3, 2] });
      if (Math.random() < 0.3) k.fx.sparks(p, GAMMA.hot, 5, 5);
      k.fire('metalTick', h);
    }
  });
  return k;
}

// ---------- helpers
const zone = (k: Kit, p: Vec3, r: number, dur: number) => addZone(k, p, r, dur);
const irrad = (k: Kit, e: Entity, dur = 5, mag = 3) => k.status(e, 'irradiated', dur, mag);
function blast(k: Kit, p: Vec3, r: number, dmg: number, o: AoeOpts = {}) {
  const g = k.ground(p);
  explosion(k.fx, p, r * 0.6, GAMMA, g.y);
  k.fx.shake(Math.min(0.8, 0.1 + r * 0.03), 0.3);
  activateMetal(k, g, r);
  return k.aoe(p, r, dmg, { kb: 8, up: 4, status: ['irradiated', 5, 3], ...o });
}
function pulse(k: Kit, r: number, dmg: number, o: AoeOpts = {}, pal = GAMMA) {
  const g = k.ground(k.pos);
  nova(k.fx, g, r, pal);
  k.fx.sound('explosion.small', g, 0.6, 1.3);
  return k.aoe(k.chest(), r, dmg, { destr: 3, ...o });
}
function mend(k: Kit, frac: number) { k.heal(frac); if (k.cd('mendfx', 0.8)) healFx(k.fx, k.pos); }
const cleanse = (k: Kit) => DEBUFFS.forEach((s) => k.p.statuses.has(s) && k.p.removeStatus(s));
const glow = (k: Kit, life: number, pal = GAMMA) => k.own(shimmer(k.fx, () => k.pos, k.p.height, life, pal));
const glowOn = (k: Kit, e: Entity, life: number, pal = GAMMA) => k.own(shimmer(k.fx, () => (e.alive ? e.position : null), e.height, life, pal, e.radius));
const hp = (k: Kit) => k.p.health / k.p.maxHealth;
const moveDir = (k: Kit, e: BaseMoveEvent) => { const d = V(e.dir.x, 0, e.dir.z); return d.lengthSq() > 1e-4 ? d.normalize() : k.fwd(); };
const front = (k: Kit, e: BaseMoveEvent, d = 2) => (e.targets[0] ? k.chest(e.targets[0]) : k.chest().addScaledVector(moveDir(k, e), d));
function cone(k: Kit, from: Vec3, dir: Vec3, len: number, dmg: number, st?: [StatusId, number, number?]) {
  coneFx(k.fx, from, dir, len);
  const hits = k.ctx.combat.cone(from, dir, len, 0.6, k.info(dmg));
  for (const e of hits) { irrad(k, e); if (st) k.status(e, ...st); }
  k.impact(from.clone().addScaledVector(dir, len * 0.6), len * 0.4, 5, dir);
  return hits;
}
const sprinting = (k: Kit) => k.sprinting;

// ---------- actives
function boltHit(k: Kit, p: Vec3, e: Entity | null, n: number, dir: Vec3) {
  const g = k.ground(p), id = 'radiation.neutrinoBolt';
  radHit(k.fx, p, k.L(0.9, 1.8), GAMMA, g.y); k.fx.flash(p, GAMMA.main, k.L(1.5, 3), 0.25, 3);
  k.fx.sound('impact.light', p, 0.5, 1.4);
  if (e) k.hit(e, 11, { id, tags: ['projectile'], status: ['irradiated', 4, 2.5], kb: 1.5 });
  if (k.m > 0.4) k.aoe(p, k.L(1.5, 3.5), 4, { destr: 0, tags: ['proc'] });
  k.impact(p, k.L(1.2, 3), k.L(3, 8), dir);
  activateMetal(k, p, 2.5);
  if (isWater(k, g) && p.y - g.y < 4) zone(k, g, 2.5, 5);
  k.fire('bolt', p, e, n);
}

function beamEnd(k: Kit, from: Vec3) {
  const a = k.aim(70), dir = a.point.clone().sub(from).normalize();
  if (a.entity || k.has('penetrate')) {
    const w = k.ctx.world.raycast(from, dir, 70);
    return { end: from.clone().addScaledVector(dir, k.has('penetrate') ? 70 : Math.min(70, (w?.dist ?? 70), from.distanceTo(a.point) + 15)), dir };
  }
  return { end: a.point, dir };
}
function stopBeam(k: Kit) {
  const b = R(k).beam; if (!b) return;
  b.stop();
  if (k.s.dead || !k.p.alive) return;
  const from = k.sock('handR'), dir = b.end.clone().sub(from).normalize();
  lance(k.fx, from, b.end, k.L(0.5, 1.1));
  blast(k, b.end, k.L(4, 7), 14 + b.t * 4, { id: 'radiation.gammaBeam', tags: ['aoe'], destr: k.L(8, 20) });
  k.fx.sfx?.hitStop(0.05);
  k.fire('beamEnd', b.end, dir, b.t);
}

function detonate(k: Kit, g: Vec3, r: number, dmg: number) {
  mushroom(k.fx, g, r * 0.6, GAMMA, k.L(8, 12));
  const s = k.fx.sfx;
  s?.flash(0xf4f8ec, 0.8, 0.5); s?.hitStop(0.1); s?.slowMo(0.5, 0.4); s?.chromatic(0.6, 1.2); s?.shockwave(g, 1, 1.2, r * 2); s?.tint(0x8a9a70, 0.25, 3);
  k.fx.shake(1, 2); k.ctx.cam.fovKick(8, 1);
  k.ctx.city?.alarm(g, r * 4);
  k.fire('preNuke', g, r);
  k.aoe(up(g, 2), r, dmg, { id: 'radiation.atomicBlast', tags: ['aoe', 'ultimate'], kb: 25, up: 14, destr: k.L(60, 95), falloff: 0.5, status: ['irradiated', 10, 6] });
  for (const e of k.foes(g, r * 1.8)) k.status(e, 'blind', 4);
  zone(k, g, r * 0.6, 14);
  k.fire('nuke', g, r);
}

const ab = (a: Ab) => ability('radiation', { ensure: setup, ...a });
const TREFOIL = 'M12 10a2 2 0 100 4 2 2 0 000-4zM10.5 9.4L7.5 4.2a9 9 0 019 0l-3 5.2M15 12h6a9 9 0 01-4.5 7.8l-3-5.2M9 12H3a9 9 0 004.5 7.8l3-5.2';
const I_BOLT = 'M3 21l9-9M14 4l1.5 4.5L20 10l-4.5 1.5L14 16l-1.5-4.5L8 10l4.5-1.5z';
const I_PULSE = 'M2 12h5l2-6 4 12 2-6h7';
const I_BEAM = 'M3 12h3M8 12h13M10 9h11M10 15h11M4 9v6';
const I_NUKE = 'M5 10a7 5 0 1114 0zM10 10v9M14 10v9M6 21h12';

const abilities = [
  ab({ id: 'neutrinoBolt', name: 'Neutrino Bolt', icon: I_BOLT, cd: 0.5, cost: 0, range: 70, slot: 'secondary', anim: 'castOne',
    desc: 'Fire a focused burst of radiation from your hand. It damages and irradiates the target, contaminates water, and makes metal radioactive.',
    cast: (k) => {
      const n = ++R(k).bolts, from = k.sock(n % 2 ? 'handR' : 'handL'), a = k.aim(70);
      const dir = a.point.clone().sub(from).normalize();
      k.fx.flash(from, GAMMA.hot, k.L(0.5, 1.2), 0.12, 2);
      k.fx.sound('whoosh', from, 0.4, 1.6);
      stream(k.fx, from, a.point, GAMMA, 0.2, 0.2);
      k.projectile(from, a.point, 60, orb(k.fx, from, k.L(0.28, 0.55)), (p, e) => boltHit(k, p, e, n, dir), { homing: a.entity });
    } }),
  ab({ id: 'irradiate', name: 'Irradiate', icon: TREFOIL, cd: 8, cost: 15, range: 50, slot: 'slot1', anim: 'castForward',
    desc: 'Flood the target area with radiation. Enemies there are damaged, and the ground stays contaminated for several seconds. Contaminated water spreads further, and metal in the area becomes radioactive.',
    cast: (k) => {
      const g = k.aimGround(50), r = k.L(6, 10), from = k.sock('handR');
      stream(k.fx, from, up(g, 1), GAMMA, 0.6, 0.3);
      k.after(0.25, () => {
        nova(k.fx, g, r); vapor(k.fx, up(g, 1), r, 10);
        k.fx.shake(0.25); k.fx.sound('explosion.small', g, 0.8, 0.8);
        k.aoe(up(g, 1), r, 18, { id: 'radiation.irradiate', tags: ['aoe'], destr: k.L(5, 12), status: ['irradiated', 6, 2] });
        k.fire('irradiate', zone(k, g, r, 10));
      });
    } }),
  ab({ id: 'metabolism', name: 'Accelerated Metabolism', icon: I_PULSE, cd: 12, cost: 20, range: 12, slot: 'slot2', anim: 'powerUp',
    desc: 'Speed up your metabolism with a pulse of radiation. You heal, recover energy, shed harmful effects and move faster, while nearby enemies are hurt and weakened.',
    cast: (k) => {
      cleanse(k); k.heal(0.2); k.energy(25);
      k.status(k.p, 'regen', 8, 3); k.status(k.p, 'haste', 8, 0.3); k.status(k.p, 'empower', 8, 0.15);
      healFx(k.fx, k.pos, k.L(1, 2)); glow(k, 8, HEAL);
      k.p.avatar.flash(HEAL.main, 0.6);
      const r = k.L(10, 16);
      pulse(k, r, 12, { id: 'radiation.metabolism', tags: ['aoe'], kb: 6, destr: 4, status: ['weaken', 8, 0.25] });
      k.s.metaUntil = k.now + 8;
      
    } }),
  ab({ id: 'gammaBeam', name: 'Gamma Beam', icon: I_BEAM, kind: 'hold', maxDur: 3.5, cd: 8, cost: 20, range: 70, slot: 'slot3', anim: 'beam',
    desc: 'Hold to emit a continuous beam of gamma radiation from your hands for up to 3.5 seconds. It burns through enemies and scorches whatever it hits. Releasing it ends in a burst.',
    cast: (k) => {
      R(k).beam?.stop();
      const from = k.sock('handR'), { end } = beamEnd(k, from);
      const vis = beamFx(k.fx, from, end, k.L(0.25, 0.7));
      const snd = k.ctx.audio.play('beam.loop', { at: from, loop: true, volume: 0.7 });
      const b: Beam = { vis, end, t: 0, tick: 0, n: 0, stop: () => { if (R(k).beam !== b) return; R(k).beam = null; vis.stop(); snd?.stop(0.2); } };
      R(k).beam = b;
    },
    hold: (k, dt, t) => {
      const b = R(k).beam; if (!b) return;
      if (t > 3.5 || !k.p.alive) { stopBeam(k); k.ctx.events.emitAny('ability:end', { abilityId: 'radiation.gammaBeam' }); return; }
      k.p.faceAim();
      const from = k.sock('handR'), { end, dir } = beamEnd(k, from);
      b.end = end; b.t = t; b.vis.set(from, end);
      if ((b.tick -= dt) > 0) return;
      b.tick = 0.25; b.n++;
      const direct = b.n % 3 === 1;
      const hits = k.line(from, end, k.L(0.8, 1.6));
      for (const e of hits) k.hit(e, 6, { id: 'radiation.gammaBeam', tags: direct ? ['beam'] : ['dot', 'beam'], status: ['irradiated', 4, 3] });
      if (b.n % 2 === 1) {
        k.impact(end, k.L(1.5, 3.5), k.L(4, 12), dir);
        const g = k.ground(end);
        if (end.y - g.y < 4) { k.fx.decal('scorch', g, k.L(1.5, 3), { color: GAMMA.main, life: 6, power: 1.5 }); k.fx.rubble(g, 3, 7, 0.1); }
        k.fx.shake(0.08, 0.2);
        activateMetal(k, end, 3);
      }
      k.fire('beamTick', from, end, hits, b.n);
    },
    end: (k) => stopBeam(k) }),
  ab({ id: 'atomicBlast', name: 'Atomic Blast', icon: I_NUKE, cd: 60, cost: 60, range: 80, slot: 'slot4', anim: 'castUp',
    desc: 'Build your radiation to criticality and fire it at the target, where it detonates in a nuclear blast. The blast devastates the area, blinds survivors and leaves lasting fallout.',
    cast: (k) => {
      const g = k.aimGround(80), r = k.L(18, 32);
      chargeUp(k.fx, () => up(k.pos, 2.6), k.L(2, 4), 0.8);
      k.fx.sound('charge', k.pos); k.fx.sfx?.desaturate(0.4, 0.8); k.fx.shake(0.2, 0.8);
      distort(k.fx, k.chest(), 6, 0.4, 0.8);
      k.status(k.p, 'shield', 3, 30);
      k.after(0.8, () => {
        const from = up(k.pos, 2.6);
        k.anim('castTwo', 0.6);
        k.projectile(from, up(g, 0.5), 60, orb(k.fx, from, k.L(0.6, 1.2)), () => detonate(k, g, r, 150), { arc: 6, pierce: () => {} });
      });
    } }),
];

// ---------- talents
const T = (tier: number, id: string, name: string, desc: string, req: string | string[] | undefined, on: (k: Kit) => void): Tal =>
  ({ tier, id, name, desc, req: typeof req === 'string' ? [req] : req, on, cap: tier === 6 });
const G = (tier: number, id: string, req?: string): Tal => {
  const a = abilities.find((x) => x.id === `radiation.${id}`)!;
  return { tier, id, name: a.name, desc: `Learn ${a.name}. ${a.description}`, grants: id, req: req ? [req] : undefined };
};

const fallout: Tal[] = [
  G(0, 'irradiate'),
  T(0, 'residue', 'Residue', 'Every third Neutrino Bolt leaves a patch of contaminated ground where it hits.', undefined, (k) =>
    k.hook('bolt', (p: Vec3, _e, n: number) => { if (n % 3 === 0) { k.log('residue'); zone(k, p, 3.5, 6); } })),
  T(1, 'enervate', 'Enervating Field', 'Enemies standing in your contaminated ground are weakened and take more damage from all attacks.', 'irradiate', (k) =>
    k.hook('zoneTick', (_: Zone, foes: Entity[]) => { if (!foes.length) return; k.log('enervate'); for (const e of foes) { k.status(e, 'weaken', 2, 0.25); k.status(e, 'vulnerable', 2, 0.2); } })),
  T(1, 'sickness', 'Radiation Sickness', 'Enemies in contaminated ground become sick and move much slower. After two seconds of exposure they double over, briefly stunned.', 'residue', (k) => {
    const exp = new Map<Entity, number>();
    k.hook('zoneTick', (_: Zone, foes: Entity[]) => {
      if (!foes.length) return; k.log('sickness');
      if (exp.size > 60) exp.clear();
      for (const e of foes) {
        k.status(e, 'slow', 2, 0.4);
        const x = (exp.get(e) ?? 0) + 0.5; exp.set(e, x);
        if (x === 2) { k.status(e, 'stun', 1.2); vapor(k.fx, k.chest(e), 1.2, 4, TOXIC); }
      }
    });
  }),
  T(2, 'hotMetal', 'Overheated Metal', 'Cars and other metal you irradiate heat up, burning nearby enemies. After two seconds the metal ruptures in a burst of heat and shrapnel.', 'enervate', (k) => {
    k.hook('zone', (z: Zone) => activateMetal(k, z.pos, z.r + 4));
    k.hook('metalTick', (h: Hot) => {
      const p = h.prop.position; k.log('hotMetal');
      k.dot(p, h.prop.radius + 4, 2, { status: ['burn', 3, 3] });
      if (h.age >= 2) {
        dropHot(k, h);
        blast(k, p.clone(), 5 + h.prop.radius * 1.5, 12 + Math.min(12, h.prop.mass / 150), { destr: 10, status: ['burn', 4, 4] });
        k.ctx.destruction.debris(p, 'metal', 12, 12);
        // Fixed fixtures vent their heat and stay standing; loose metal is destroyed.
        if (!h.prop.anchored) h.prop.damage(k.info(200));
      }
    });
  }),
  T(2, 'boil', 'Boiling Water', 'Contaminated water boils. Scalding radioactive steam vents under enemies in and near it, burning them.', 'sickness', (k) =>
    k.hook('zoneTick', (z: Zone) => {
      if (!z.water || !k.cd('boil', 1)) return;
      k.log('boil');
      const foes = k.near(z.pos, z.r + 6, 3);
      for (const p of foes.length ? foes.map((e) => k.ground(e.position)) : [z.pos]) {
        vent(k.fx, p, 1.2, 6, CHERENKOV);
        k.dot(up(p, 1), 3.5, 8, { status: ['burn', 3, 4] });
      }
    })),
  T(3, 'critical', 'Critical Mass', 'Adding more radiation to ground that is already contaminated pushes it critical, setting off an explosion there.', 'hotMetal', (k) =>
    k.hook('zone', (z: Zone, merged: boolean) => {
      if (!merged || !k.cd('critical', 2.5)) return;
      k.log('critical');
      const c = up(z.pos, 1), r = z.r;
      chargeUp(k.fx, () => c, 2, 0.35);
      k.after(0.35, () => { blast(k, c, r, 25, { destr: 10 }); k.fx.sfx?.hitStop(0.05); });
    })),
  T(4, 'vitrify', 'Vitrified Ground', 'The heat of Irradiate melts the ground into slag that burns enemies and traps their feet for a few seconds.', 'critical', (k) =>
    k.hook('irradiate', (z: Zone) => {
      k.log('vitrify'); slag(k.fx, z.pos, z.r, 6);
      for (const e of inZone(k, z)) { k.status(e, 'root', 3); k.status(e, 'burn', 5, 4); }
    })),
  T(5, 'carrier', 'Contaminated Remains', 'Enemies killed in contaminated ground, or by radiation, burst and contaminate the ground around them.', 'boil', (k) =>
    k.onKill((e, i) => {
      if (!(zoneAt(k, e.position, 1) || i.type === 'radiation') || !k.cd('carrier', 0.6)) return;
      k.log('carrier');
      const c = k.chest(e);
      k.after(0.1, () => { radHit(k.fx, c, 1.6); k.aoe(c, 5, 12, { destr: 2, status: ['irradiated', 5, 4] }); zone(k, c, 4, 6); });
    })),
  T(6, 'exclusion', 'Exclusion Zone', 'Irradiate now contaminates a whole block. For ten seconds the contaminated area keeps spreading outward and sends out repeated waves of radiation and heat.', ['vitrify', 'carrier'], (k) =>
    k.hook('irradiate', (z: Zone) => {
      if (!k.cd('exclusion', 6)) return;
      k.log('exclusion');
      const c = z.pos.clone(); z.left = Math.max(z.left, 12);
      k.fx.decal('molten', c, 16, { color: GAMMA.main, color2: GAMMA.hot, life: 12, power: 1.4, fadeIn: 2 });
      k.weather({ fog: 0.3, tint: 0x7d8a6a }, 10);
      k.every(1, 9.5, (i) => {
        const r = 8 + i * 1.6;
        z.r = Math.max(z.r, r); z.left = Math.max(z.left, 4);
        if (i % 3 === 0) { if (R(k).zones.includes(z)) drawZone(k, z); k.fx.dust(c, r, 16); distort(k.fx, up(c, 1), r, 0.5, 0.8); }
        if (i % 2 === 1) {
          nova(k.fx, c, r); vapor(k.fx, up(c, 1), r, 10); k.fx.shake(0.3);
          k.aoe(up(c, 1), r, 22, { destr: 10, kb: 6, status: ['burn', 3, 5] });
        }
      });
    })),
];

const emission: Tal[] = [
  T(0, 'scatter', 'Scatter', 'Neutrino Bolt scatters when it hits, damaging and irradiating enemies around the target.', undefined, (k) =>
    k.hook('bolt', (p: Vec3, e: Entity | null) => {
      const foes = k.near(p, 7, 5).filter((f) => f !== e).slice(0, 4);
      if (!foes.length) return; k.log('scatter');
      for (const f of foes) { stream(k.fx, p, k.chest(f), GAMMA, 0.2, 0.2); k.hit(f, 5, { status: ['irradiated', 4, 2] }); }
    })),
  T(0, 'infection', 'Radiation Infection', 'Neutrino Bolt breaks down the target\'s defenses. It loses any resistance to radiation and takes more damage for several seconds.', undefined, (k) => {
    const saved = new Map<Entity, number>();
    const restore = (e: Entity) => { const v = saved.get(e); if (v !== undefined) { e.resist.radiation = v; saved.delete(e); } };
    k.cleanup(() => [...saved.keys()].forEach(restore));
    k.hook('bolt', (_p: Vec3, e: Entity | null) => {
      if (!e?.alive) return; k.log('infection');
      if (!e.statuses.has('vulnerable')) glowOn(k, e, 5, TOXIC);
      k.status(e, 'vulnerable', 6, 0.2);
      const res = e.resist.radiation;
      if (res !== undefined && res < 1) { saved.set(e, res); e.resist.radiation = 1; k.after(6, () => restore(e)); }
    });
  }),
  T(1, 'flash', 'Blinding Flash', 'Every fourth Neutrino Bolt goes off in a blinding flash that leaves nearby enemies unable to see.', 'scatter', (k) =>
    k.hook('bolt', (p: Vec3, _e, n: number) => {
      if (n % 4 !== 0) return; k.log('flash');
      k.fx.flash(p, 0xffffff, 5, 0.35, 4); k.fx.light(p, 0xf0f4e8, 5, 30, 0.4); k.fx.sfx?.flash(0xffffff, 0.15, 0.25);
      for (const e of k.foes(p, 8)) k.status(e, 'blind', 3);
    })),
  G(1, 'gammaBeam'),
  T(2, 'penetrate', 'Penetrating Beam', 'Gamma Beam passes straight through enemies and walls to its full range, and leaves a trail of contaminated ground beneath its path.', 'gammaBeam', (k) =>
    k.hook('beamTick', (a: Vec3, b: Vec3, _h: Entity[], n: number) => {
      if (n % 4 !== 1) return; k.log('penetrate');
      const len = Math.min(40, a.distanceTo(b)), d = b.clone().sub(a).normalize();
      for (let s = 8; s <= len; s += 10) zone(k, a.clone().addScaledVector(d, s), 3, 5);
    })),
  T(2, 'overdose', 'Acute Dose', 'Each direct radiation hit adds to the target\'s dose. On the fourth hit the target suffers acute poisoning, taking heavy damage and staggering.', 'infection', (k) => {
    const dose = new Map<Entity, number>();
    k.onHit((e) => {
      if (!e.alive) return;
      if (dose.size > 60) dose.clear();
      const d = (dose.get(e) ?? 0) + 1; dose.set(e, d);
      if (d < 4) return;
      dose.delete(e); k.log('overdose');
      radHit(k.fx, k.chest(e), 1.5, TOXIC);
      k.hit(e, 22, { status: ['stun', 1] }); irrad(k, e, 6, 5);
    });
  }),
  T(3, 'vent', 'Heat Vent', 'When you release Gamma Beam, the leftover heat blasts out in a wide cone in front of you, burning and knocking back enemies.', 'penetrate', (k) =>
    k.hook('beamEnd', (_e: Vec3, dir: Vec3, t: number) => {
      k.log('vent');
      for (const e of cone(k, k.chest(), dir, 14 + t * 3, 15 + t * 5, ['burn', 4, 4])) if (!k.heavy(e)) e.applyImpulse(dir.clone().setY(0.3).multiplyScalar(12));
      k.fx.shake(0.35);
    })),
  G(4, 'atomicBlast', 'vent'),
  T(5, 'secondary', 'Secondary Detonations', 'Atomic Blast sets off every patch of contaminated ground nearby. Each one explodes in turn.', 'atomicBlast', (k) => {
    k.hook('preNuke', (g: Vec3) => {
      const zs = R(k).zones.filter((z) => flat(z.pos, g) < 80);
      if (!zs.length) return;
      const spots = zs.map((z) => ({ p: z.pos.clone(), r: Math.max(6, z.r) }));
      zs.forEach((z) => removeZone(k, z));
      k.log('secondary');
      spots.forEach((s, i) => k.after(0.5 + i * 0.25, () => blast(k, up(s.p, 1), s.r * 1.3, 40, { destr: 20, kb: 12 })));
    });
  }),
  T(6, 'thermonuclear', 'Thermonuclear Blast', 'Atomic Blast becomes a two-stage detonation. A second, much larger blast follows the first and spreads fallout across the surrounding area.', 'secondary', (k) =>
    k.hook('nuke', (g: Vec3, r: number) => {
      k.log('thermonuclear');
      k.weather({ fog: 0.15, overcast: 0.5, tint: 0x80786a }, 14);
      k.after(1.5, () => {
        const R2 = r * 1.6;
        mushroom(k.fx, g, R2 * 0.42, GAMMA, 12);
        distort(k.fx, up(g, 5), R2 * 2.5, 1, 1.6);
        k.fx.sfx?.flash(0xffffff, 0.9, 0.6); k.fx.sfx?.hitStop(0.1); k.fx.shake(1, 2.5);
        k.aoe(up(g, 2), R2, 120, { kb: 30, up: 15, destr: 100, falloff: 0.5, tags: ['proc', 'ultimate'], status: ['irradiated', 12, 8] });
        for (let i = 0; i < 5; i++) { const a = i * 1.2566; zone(k, V(g.x + Math.cos(a) * r, g.y, g.z + Math.sin(a) * r), 10, 15); }
      });
    })),
];

const metabolism: Tal[] = [
  T(0, 'backscatter', 'Backscatter', 'When an enemy hits you, your body releases a burst of radiation that damages and irradiates the attacker.', undefined, (k) =>
    k.onHurt((src) => {
      if (!src?.alive || src === k.p || !k.cd('backscatter', 0.8)) return;
      k.log('backscatter');
      stream(k.fx, k.chest(), k.chest(src)); radHit(k.fx, k.chest(src), 0.8);
      k.hit(src, 8, { status: ['irradiated', 4, 3] });
    })),
  T(0, 'radiotroph', 'Radiotroph', 'Your body feeds on radiation. When an irradiated enemy dies near you, you absorb its remaining radiation and recover health and energy.', undefined, (k) =>
    k.onKill((e, i) => {
      if (i.type !== 'radiation' && !zoneAt(k, e.position) && !e.statuses.has('irradiated')) return;
      k.log('radiotroph');
      stream(k.fx, k.chest(e), k.chest(), HEAL, 0.3, 0.5);
      mend(k, 0.05); k.energy(8);
    })),
  G(1, 'metabolism'),
  T(1, 'choking', 'Choking Cloud', 'Dodging vents a cloud of radioactive vapor where you stood. Enemies caught in it are blinded and sickened.', 'backscatter', (k) =>
    k.move('choking', 'dodge', () => {
      if (!k.cd('choking', 1.5)) return; k.log('choking');
      const c = k.chest();
      vapor(k.fx, c, 3.5, 14, TOXIC, 3);
      k.every(0.5, 2.6, () => { for (const e of k.dot(c, 4.5, 3, { status: ['blind', 2] })) irrad(k, e, 3, 2); });
    })),
  T(2, 'callus', 'Sapping Exposure', 'When an enemy hits you, a dose of radiation saps its strength. For several seconds that enemy deals much less damage, and you take less damage from any weakened enemy.', 'radiotroph', (k) => {
    k.guard((i) => (i.source?.statuses.has('weaken') ? { ...i, amount: i.amount * 0.8 } : i));
    k.onHurt((src) => {
      if (!src?.alive || src === k.p || !k.cd('callus', 3)) return; k.log('callus');
      k.status(src, 'weaken', 6, 0.4);
      stream(k.fx, k.chest(), k.chest(src), TOXIC, 0.3, 0.3);
      vapor(k.fx, k.chest(src), 1.5, 5, TOXIC); glowOn(k, src, 5, TOXIC);
    });
  }),
  T(2, 'fever', 'Radiation Fever', 'While Accelerated Metabolism is active, your punches, kicks and direct radiation hits burn the target and heal you a little.', 'metabolism', (k) =>
    k.onHit((e) => {
      if ((k.s.metaUntil ?? 0) < k.now) return; k.log('fever');
      k.status(e, 'burn', 4, 4);
      if (k.cd('fever', 0.3)) mend(k, 0.02);
    }, true)),
  T(3, 'flareUp', 'Flare-Up', 'When your health falls below half, your body discharges a blast that throws nearby enemies back, and your regeneration surges.', 'callus', (k) =>
    k.onHurt(() => {
      if (!k.p.alive || hp(k) > 0.5 || !k.cd('flareUp', 15)) return; k.log('flareUp');
      pulse(k, 10, 25, { kb: 16, up: 6, destr: 8, status: ['stun', 1.5] });
      mend(k, 0.15); k.status(k.p, 'regen', 6, 4); k.fx.shake(0.4);
    })),
  T(4, 'emitter', 'Living Emitter', 'You constantly give off radiation. Enemies close to you take damage over time and are weakened.', 'fever', (k) => {
    glow(k, Infinity);
    k.every(1, Infinity, () => {
      if (!k.p.alive) return;
      const foes = k.dot(k.chest(), 7, 4, { status: ['weaken', 2, 0.15] });
      if (foes.length) { k.log('emitter'); vapor(k.fx, k.chest(), 3, 3); }
    });
  }),
  T(5, 'purge', 'Thermal Purge', 'Being hit triggers a wave of heat from your body that burns away harmful effects on you and sets nearby enemies burning.', 'flareUp', (k) =>
    k.onHurt(() => {
      if (!k.p.alive || !k.cd('purge', 8)) return; k.log('purge');
      cleanse(k);
      vent(k.fx, k.ground(k.pos), 1.5, 5);
      pulse(k, 8, 15, { status: ['burn', 5, 5], destr: 4 });
    })),
  T(6, 'undying', 'Runaway Regeneration', 'A blow that would kill or nearly kill you is survived. Your body regenerates rapidly, cannot be hurt for a moment, and releases a massive blast of radiation.', ['purge', 'emitter'], (k) =>
    k.guard((i) => {
      if (i.amount < k.p.health && (k.p.health - i.amount) / k.p.maxHealth > 0.18) return i;
      if (!k.cd('undying', 60)) return i;
      k.log('undying');
      cleanse(k); k.status(k.p, 'invulnerable', 2.5); k.status(k.p, 'regen', 8, 8);
      k.after(0, () => {
        mend(k, 0.4); glow(k, 8, HEAL); k.anim('roar', 1);
        k.fx.sfx?.slowMo(0.4, 0.6); k.fx.sfx?.flash(HEAL.hot, 0.4, 0.6); k.fx.shake(0.7, 0.8);
        explosion(k.fx, k.chest(), 8, GAMMA, k.pos.y);
        pulse(k, 18, 60, { kb: 20, up: 10, destr: 20, status: ['irradiated', 8, 6] });
      });
      return null;
    })),
];

const reactor: Tal[] = [
  T(0, 'fists', 'Irradiated Fists', 'Your punches release radiation on contact, dealing radiation damage and irradiating whatever you hit.', undefined, (k) => {
    k.move('fists', 'punch', (e) => { e.damage.type = 'radiation'; e.damage.powerId = 'radiation'; e.damage.amount *= 1.2; }, 'before');
    k.move('fists', 'punch', (e) => {
      if (!e.targets.length) return; k.log('fists');
      for (const t of e.targets) { irrad(k, t, 4, 3); radHit(k.fx, k.chest(t), k.L(0.5, 1.1)); }
    });
  }),
  T(0, 'haze', 'Electron Haze', 'Your kicks release a short cone of radiation that damages and weakens every enemy in front of you.', undefined, (k) =>
    k.move('haze', 'kick', (e) => { k.log('haze'); cone(k, k.chest(), moveDir(k, e), k.L(6, 10), 8, ['weaken', 4, 0.2]); })),
  T(1, 'leap', 'Thermal Thrust', 'Press jump again in midair to vent a blast of heat downward. It propels you into a second jump and burns enemies below.', 'fists', (k) => {
    k.p.locomotion.airJumps += 1;
    let air = false;
    k.move('leap', 'jump', (e) => { air = e.step > 0 || !k.p.onGround; }, 'before');
    k.move('leap', 'jump', () => {
      if (!air) return; k.log('leap');
      const g = k.ground(k.pos);
      k.fx.burst(k.pos, { kind: 'fire', count: 10, color: GAMMA.main, dir: V(0, -1, 0), cone: 0.35, speed: [8, 16], life: [0.3, 0.5], size: 0.5, size1: 2, intensity: 1.2 });
      k.fx.burst(k.pos, { kind: 'smoke', count: 10, color: 0x8a8c86, dir: V(0, -1, 0), cone: 0.5, speed: [5, 10], life: [0.8, 1.4], size: 0.5, size1: 3, intensity: 1, alpha: 0.35 });
      k.fx.sparks(k.pos, GAMMA.hot, 16, 12, V(0, -1, 0));
      distort(k.fx, k.pos, 4, 0.5, 0.4); k.fx.sound('whoosh', k.pos, 0.7, 0.8);
      if (k.pos.y - g.y < 10) { k.fx.dust(g, 4, 10); k.aoe(up(g, 1), 5, 10, { destr: 2, kb: 4, status: ['burn', 3, 3] }); }
    });
  }),
  T(1, 'trail', 'Fallout Trail', 'While you sprint, your body sheds radiation that leaves a trail of contaminated ground behind you.', 'haze', (k) => {
    let last = V(1e9, 0, 0);
    k.every(0.4, Infinity, () => {
      if (!k.p.alive || !sprinting(k) || flat(last, k.pos) < 5) return;
      last = k.pos.clone(); k.log('trail');
      zone(k, k.pos, 2.5, 4);
    });
  }),
  T(2, 'discharge', 'Discharge', 'The last hit of your melee combo discharges built-up radiation in an explosion at the point of impact.', 'leap', (k) =>
    k.move('discharge', 'finisher', (e) => {
      k.log('discharge');
      blast(k, front(k, e), k.L(4, 7), 20, { destr: k.L(6, 14), kb: 10 });
      k.fx.sfx?.hitStop(0.06);
    })),
  T(2, 'hotHands', 'Hot Hands', 'Anything you grab becomes radioactive and exposes enemies near you while you carry it. When thrown, it bursts on impact and contaminates the ground.', 'trail', (k) => {
    const heldOf = (e: BaseMoveEvent) => e.prop ?? e.targets[0] ?? k.ctx.kit.held();
    k.move('hotHands', 'grab', (e) => {
      const o = heldOf(e); if (!o) return; k.log('hotHands');
      k.own(shimmer(k.fx, () => (k.ctx.kit.held() === o ? o.position : null), 1, 20));
      k.every(0.5, 20, () => { if (k.ctx.kit.held() !== o) return false; k.dot(o.position, 5, 3, { status: ['irradiated', 3, 3] }); });
    });
    k.move('hotHands', 'throw', (e) => { e.damage.type = 'radiation'; e.damage.powerId = 'radiation'; }, 'before');
    k.move('hotHands', 'throw', (e) => {
      const boom = (p: Vec3) => { blast(k, p, 6, 22, { destr: 10 }); zone(k, p, 4, 6); };
      if (e.prop) { k.log('hotHands'); k.trackProp(e.prop, boom); }
      else if (e.targets[0]) { k.log('hotHands'); k.trackThrown(e.targets[0], boom); }
    });
  }),
  T(3, 'drop', 'Downpour', 'Attacking in midair fires a burst of radiation at the ground below and ahead of you. It explodes there and leaves contaminated ground.', 'discharge', (k) =>
    k.move('drop', 'airAttack', (e) => {
      if (!k.cd('drop', 0.8)) return; k.log('drop');
      const from = k.sock('handR'), t = e.targets[0] ?? k.nearest(k.pos.clone().addScaledVector(moveDir(k, e), 6), 10);
      const g = k.ground(t ? t.position : k.pos.clone().addScaledVector(moveDir(k, e), 6));
      k.projectile(from, up(g, 0.3), 60, orb(k.fx, from, k.L(0.3, 0.5)), () => { blast(k, up(g, 0.5), 6, 22, { destr: 10 }); zone(k, g, 4, 5); }, { pierce: () => {} });
    })),
  T(4, 'rush', 'Heat Wave', 'Your sprint attack releases a wave of heat that rolls forward along the ground, burning every enemy in its path.', 'hotHands', (k) =>
    k.move('rush', 'sprintAttack', (e) => {
      if (!k.cd('rush', 1.2)) return; k.log('rush');
      const o = k.pos.clone(), d = moveDir(k, e), seen = new Set<Entity>();
      k.fx.sound('whoosh', o, 0.8, 0.7);
      k.every(0.08, 0.6, (i) => {
        const g = k.ground(o.clone().addScaledVector(d, 2 + i * 2.2));
        k.fx.burst(up(g, 0.4), { kind: 'fire', count: 5, color: GAMMA.main, dir: d.clone().setY(0.4).normalize(), cone: 0.6, speed: [4, 9], life: [0.3, 0.5], size: 0.9, size1: 2, intensity: 1.2, spread: 1.5 });
        k.fx.dust(g, 3, 4);
        if (i % 3 === 0) { distort(k.fx, up(g, 1), 4, 0.5, 0.4); k.impact(g, 3, 5, d); k.fx.decal('scorch', g, 2.5, { color: GAMMA.main, life: 5, power: 1.5 }); }
        for (const f of k.foes(up(g, 1), 3)) if (!seen.has(f)) { seen.add(f); k.hit(f, 20, { from: o, kb: 6, status: ['burn', 4, 4] }); }
      });
    })),
  T(5, 'crater', 'Cushioning Vent', 'When you fall fast, you vent heat downward to slow your descent, so falls no longer hurt you. The vented heat scorches and contaminates the ground beneath you.', 'drop', (k) => {
    k.p.locomotion.noFallDamage = true;
    let venting = false;
    k.run((dt) => {
      const v = k.p.velocity;
      if (k.p.onGround || k.p.flying || k.driven) { venting = false; return; }
      if (!venting && v.y < -14) { venting = true; k.log('crater'); }
      if (!venting) return;
      if (v.y < -8) v.y = Math.min(-8, v.y + 90 * dt);
      if (k.cd('craterFx', 0.1)) {
        k.fx.burst(k.pos, { kind: 'fire', count: 3, color: GAMMA.main, dir: V(0, -1, 0), cone: 0.3, speed: [12, 18], life: 0.35, size: 0.5, size1: 2.2, intensity: 1 });
        k.fx.burst(k.pos, { kind: 'smoke', count: 2, color: 0x8a8c86, dir: V(0, -1, 0), cone: 0.4, speed: 10, life: 1, size: 0.6, size1: 3, intensity: 1, alpha: 0.3 });
      }
      const g = k.ground(k.pos);
      if (k.pos.y - g.y < 8 && k.cd('craterGround', 2)) {
        vent(k.fx, g, 2, 4); k.fx.dust(g, 7, 14);
        k.aoe(up(g, 1), 8, 25, { destr: 6, kb: 8, status: ['burn', 4, 4] });
        zone(k, g, 5, 6);
      }
    });
  }),
  T(6, 'brute', 'Runaway Criticality', 'After eight melee hits your radiation output runs away for twelve seconds. You emit radiation continuously over a wide area and automatically fire bursts at nearby enemies.', ['crater', 'rush'], (k) => {
    let n = 0, until = -1;
    k.melee('brute', () => {
      if (until > k.now || ++n < 8) return;
      n = 0; until = k.now + 12; k.log('brute');
      k.p.avatar.flash(GAMMA.hot, 1); k.fx.sound('charge', k.pos, 1, 0.7);
      k.status(k.p, 'empower', 12, 0.3);
      glow(k, 12); k.fx.shake(0.5, 0.6); k.fx.sfx?.chromatic(0.4, 0.6); k.fx.sfx?.tint(0x8a9a70, 0.15, 2);
      pulse(k, 12, 30, { kb: 12, up: 5, destr: 12 });
      k.every(0.5, 11.6, (i) => {
        if (!k.p.alive) { until = -1; return false; }
        const c = k.chest();
        k.dot(c, 12, 5, { status: ['irradiated', 3, 5] });
        k.fx.light(c, GAMMA.main, 2, 20, 0.5);
        if (i % 2 === 0) { vapor(k.fx, c, 4, 5); k.fx.haze(c, 5, 0.6, 1.5); distort(k.fx, c, 12, 0.5, 0.6); }
        for (const e of k.near(k.pos, 30, 2)) {
          const to = k.chest(e);
          lance(k.fx, c, to, 0.25, 0.15); radHit(k.fx, to, 1.2);
          k.aoe(to, 3, 12, { destr: 4 });
        }
      }, false);
    });
  }),
];

const tree = buildTree('radiation', [
  { id: 'fallout', icon: TREFOIL, talents: fallout },
  { id: 'emission', icon: I_BOLT, talents: emission },
  { id: 'metabolism', icon: I_PULSE, talents: metabolism },
  { id: 'reactor', icon: 'M12 3c3 4 6 7 6 11a6 6 0 01-12 0c0-4 3-7 6-11zM12 11v6M9.5 14.5h5', talents: reactor },
]);

export const radiation: PowerDef = {
  id: 'radiation', name: 'Radiation Emission', tagline: 'Your body is a reactor.',
  description: 'Emit gamma radiation from your own body. Sicken and weaken enemies, contaminate the ground, water and metal around them, heal yourself by speeding up your metabolism, and finally unleash a nuclear blast.',
  color: '#8fbf6a', color2: '#dfe8cc', damageType: 'radiation', icon: icon(TREFOIL),
  branches: [
    { id: 'fallout', name: 'Fallout', description: 'Contaminate ground, water and metal.' },
    { id: 'emission', name: 'Emission', description: 'Focused bursts, beams and nuclear blasts.' },
    { id: 'metabolism', name: 'Metabolism', description: 'Heal, endure and strike back with radiation.' },
    { id: 'reactor', name: 'Reactor', description: 'Release radiation and heat through your strikes and movement.' },
  ],
  baseAbility: 'radiation.neutrinoBolt', abilities, talents: tree.nodes,
  install: (rt) => tree.install(setup(rt)),
  preview: radPreview, previewDistance: 14, previewHeight: 2.5,
};
