import * as THREE from 'three';
import type { Entity } from '@/contracts';
import { isProp, type Kit } from './core/kit';
import { maelstrom, own, trig, wave } from './core/moves';
import { tree, type Act } from './core/tree';
import { blackHole, floatRocks, lens, nova, satellites, tremor, vortex } from './fx/effects';
import { easeIn, easeOut, lerp, pal, rand, randDir, ringDir, UP, V, type Trail } from './fx/fx';

// Blackbody amber for compressed matter, cold slate blue for warped space.
export const GRAV = pal('#ffa850', '#b8401a', 2.4);
export const WARP = pal('#b9c8e8', '#5a6a9a', 1.8, true);
const GRIT = new THREE.Color(0.16, 0.145, 0.13);

/** A column of downward force. */
function press(k: Kit, at: THREE.Vector3, r: number, h = 8) {
  const fx = k.fx, top = at.clone().add(V(0, h, 0));
  fx.temp('shell', { a: WARP.a, b: WARP.b, at: top, power: 0.3 }, 0.28, (m, t) => { m.pos.y = lerp(top.y, at.y, easeIn(t)); m.scale(r, lerp(r * 0.8, 0.3, t), r); m.alpha = 1 - t * 0.5; });
  fx.later(0.2, () => {
    fx.ring(at, WARP, r * 1.8, 0.45); fx.plume(at, r * 1.1); fx.ejecta(at, r, 30 + r * 8); fx.warp(at.clone().add(V(0, 1, 0)), r * 2, 0.4);
    fx.debris(at, 4 + r * 2, 5 + r, 0.12 + r * 0.03, { radius: r * 0.7 });
  });
  for (let i = 0, n = fx.n(30 + r * 12); i < n; i++) { const a = rand(0, 6.28), d = Math.sqrt(Math.random()) * r; fx.puff({ p: V(at.x + Math.cos(a) * d, at.y + rand(h * 0.5, h), at.z + Math.sin(a) * d), v: V(0, -h * 4, 0), color: GRIT, size: 0.03 + r * 0.006, life: 0.22, shape: 'streak', stretch: 0.05, alpha: 0.6 }); }
}
function implode(k: Kit, at: THREE.Vector3, r: number, c = WARP) {
  k.fx.implode(at, c, r, 30, 0.3, 0.12);
  k.fx.temp('shell', { a: c.a, b: c.b, at, power: 0.4, wobble: 0.2 }, 0.3, (m, t) => { m.scale(lerp(r, 0.1, easeIn(t))); m.alpha = 0.5 + t * 0.5; });
  k.fx.later(0.28, () => { k.fx.warp(at, r * 1.6, 0.4); k.fx.flash(at, c, r, 0.2); });
}
/** Short-lived local pull. */
function sink(k: Kit, at: THREE.Vector3, r: number, dur: number, dps: number, boom = 0) {
  const c = at.clone();
  own(k, lens(k.fx, c, WARP, 0.5 + r * 0.08, dur));
  k.zone(dur, 0.25, () => {
    for (const e of k.foes(c, r)) { k.pull(e, c, 9); if (dps) k.zap(e, dps / 4, { tags: ['dot'] }); }
    for (const q of k.props(c, r, 300).slice(0, 4)) q.launch(c.clone().sub(q.position).multiplyScalar(1.5).add(V(0, 3, 0)), k.p);
  }, (_t, dt) => {
    k.fx.implode(c, WARP, r * 0.6, 30 * dt, 0.5);
    if (Math.random() < dt * 8) k.fx.puff({ p: c.clone().add(randDir().multiplyScalar(r * 0.6)), color: new THREE.Color(0.6, 0.57, 0.53), size: 1.2, size2: 0.2, life: 0.8, swirl: c, swirlSpeed: 3, pull: 1, alpha: 0.35 });
  }, () => { if (boom && !k.disposed) { k.fx.explode(c, WARP, r * 0.45, { quiet: true }); k.aoe(c, r, boom, { kb: 10, up: 6, tags: ['proc'] }); } });
}
function thud(k: Kit, p: THREE.Vector3, r = 2.5) { const g = k.ground(p); k.fx.ring(g, WARP, r * 1.5, 0.4); k.fx.plume(g, r); k.fx.scorch(g, WARP, r * 0.8, 4); k.fx.debris(g, 6, 6, 0.15); }
const weightless = (k: Kit, e: Entity, h: number, dur: number, slam: number) => k.lift(e, h, dur, slam, slam ? (p) => thud(k, p) : undefined);

// ---------------- actives ----------------
const well: Act = {
  id: 'well', name: 'Gravity Well', icon: 'spiral', cd: 10, cost: 20, range: 60, anim: 'castForward', slot: 'slot1',
  desc: 'Create a point of intense gravity. Enemies and loose objects nearby fall toward it and are ground together.',
  cast(k) {
    const to = k.aimGround(60, 6);
    k.castFx(); implode(k, to.clone().add(V(0, 3, 0)), 5);
    k.later(0.3, () => openWell(k, to, 1));
  },
};
function openWell(k: Kit, g: THREE.Vector3, scale: number) {
  const fx = k.fx, R = k.lv(9, 20) * scale, dur = 4, c = g.clone().add(V(0, (3 + 1.5 * k.s) * (0.5 + scale * 0.5), 0));
  fx.sound('gravity.well', c, 1, 1, dur); fx.screen?.shockwave(c, 0.5, 0.6, R);
  const dec = fx.decal('grid', g, WARP, R, dur, 2); dec.param = 1.4;
  const core = k.m > 0.45 ? own(k, blackHole(fx, c, GRAV, (0.35 + 0.35 * k.s) * scale, dur, { inflow: R * 0.6, tilt: -0.25 })) : own(k, lens(fx, c, WARP, 2 * scale + 0.6, dur));
  const vx = own(k, vortex(fx, g, WARP, R * 0.35, c.y - g.y, dur));
  own(k, floatRocks(fx, g, R * 0.7, 22 * scale, 4, dur, 0.14));
  const shear = k.has('shear'), drift = k.use('drift');
  if (scale === 1 && k.use('binary')) openWell(k, k.ground(g.clone().add(k.right().multiplyScalar(R))), 0.7);
  const storm = maelstrom(k, c, { r: R, dur, max: Math.round(k.lv(6, 18) * scale), maxMass: k.lv(800, 6000), foeMass: k.lv(400, 3000), orbit: 3.2 * k.s, dps: 8, speed: 9 });
  const w = { c, R }; (k.st.wells ??= []).push(w);
  let tick = 0;
  k.zone(dur, 0.5, () => {
    tick++;
    fx.debris(g, 4, 3, 0.2, { pull: c, radius: R * 0.6, life: 1.5 });
    if (shear && tick % 2 === 0 && k.use('shear')) {
      for (const e of k.foes(c, R * 0.6)) { k.zap(e, 7, { status: ['vulnerable', 3, 0.25] }); fx.impact(k.center(e), WARP, 0.8); }
      for (const it of storm.items) it.d *= 0.5;
      implode(k, c, 4);
    }
    if (k.m > 0.5) k.smash(g, R * 0.6, 6 + k.m * 10);
  }, (_t, dt) => {
    if (drift) { const d = k.aimGround(70).sub(g).setY(0), l = d.length(); if (l > 1) { d.multiplyScalar(Math.min(l, 7 * dt) / l); g.add(d); c.add(d); core.pos.copy(c); vx.pos.copy(g); dec.pos.set(g.x, g.y + 0.12, g.z); } }
    fx.implode(c, WARP, R * 0.5, 40 * dt, 0.6);
    tremor(fx, g, R, dt, 20);
  }, () => {
    k.st.wells.splice(k.st.wells.indexOf(w), 1);
    if (k.disposed) return;
    if (k.use('slingshot')) { storm.fling(45, 22); nova(fx, g, WARP, R); k.aoe(c, R, 25, { kb: 22, up: 10, destr: 20 + k.m * 25 }); fx.shake(0.5); }
    else { implode(k, c, R * 0.35); k.later(0.28, () => { k.aoe(c, R * 0.7, 18, { kb: 4, up: 5 }); fx.impact(c, WARP, 3); }); }
  });
}

const crush: Act = {
  id: 'crush', name: 'Crush', icon: 'down', cd: 7, cost: 15, range: 60, anim: 'castGround', slot: 'slot2',
  desc: 'Multiply gravity over an area. Enemies are pinned flat, fliers are pulled out of the sky and cars are pressed into the road.',
  cast(k) {
    const g = k.aimGround(60, 3), R = k.lv(5, 12);
    crushAt(k, g, R, 26);
    if (k.use('aftershock')) k.repeat(3, 0.5, (i) => k.later(0.5, () => { const r = R * (1.25 + i * 0.3); press(k, g, r * 0.8, 6); k.fx.shake(0.25); k.aoe(g, r, 9, { status: ['slow', 2, 0.5], destr: 10 }); }));
    if (k.use('faultline')) wave(k, g, k.fwd(), 32, 4, 28, (p, i) => { if (i % 2 === 0) { press(k, p, 3.5, 7); k.fx.scorch(p, WARP, 3.5, 5); k.smash(p, 4, 22); } }, (e) => k.hit(e, 22, { kb: V(0, -20, 0), status: ['stun', 1.5] }), 2.5);
  },
};
function crushAt(k: Kit, g: THREE.Vector3, R: number, dmg: number) {
  const fx = k.fx;
  fx.decal('grid', g, WARP, R * 1.2, 1.8, 2.5);
  press(k, g, R, 10 + R);
  if (k.has('anvil')) {
    const load = k.gather(g, R * 2.5, 6, { maxMass: 6000, fill: false });
    if (load.length && k.use('anvil')) {
      load.forEach((x, i) => { x.stiff = 6; x.target.copy(g).add(ringDir(i * 2.4).multiplyScalar(i ? R * 0.4 : 0)).add(V(0, 12 + i, 0)); });
      k.later(0.7, () => load.forEach((x) => k.slamDown(x, 20, (p) => { k.aoe(p, 3 + x.radius, 8, { kb: 6, destr: 25 }); fx.explode(p, WARP, 2 + x.radius, { quiet: true }); })));
    }
  }
  k.later(0.2, () => {
    const foes = k.aoe(g, R, dmg, { status: ['root', 2.5], destr: 15 + k.m * 35, falloff: 0.2 });
    for (const e of k.foes(g.clone().add(V(0, 20, 0)), 25)) if (e.tags.has('flying') && Math.hypot(e.position.x - g.x, e.position.z - g.z) < R * 1.5 && !foes.includes(e)) { k.hit(e, dmg, { kb: V(0, -40, 0), tags: ['antiAir'], status: ['stun', 2] }); press(k, k.ground(e.position), 2, e.position.y - g.y + 2); }
    for (const q of k.props(g, R, 20000).slice(0, 8)) { q.damage(k.info(dmg)); fx.debris(q.position, 5, 6, 0.2); fx.dust(k.ground(q.position), q.radius + 1, 4); }
    fx.scorch(g, WARP, R, 7); fx.shockwall(g, WARP, R * 1.3, 2.5); fx.billow(g.clone().add(V(0, 1, 0)), R * 0.45, 4);
    fx.shake(0.3 + k.m * 0.4, 0.4); fx.screen?.shockwave(g, 0.6, 0.5, R * 2); fx.sound('gravity.crush', g);
    if (k.m > 0.5) fx.screen?.hitStop(0.06);
    for (const e of foes) {
      if (k.use('compress')) { k.status(e, 'vulnerable', 6, 0.3); k.status(e, 'slow', 6, 0.3); }
      if (k.has('pancake') && e.alive && e.health < e.maxHealth * 0.25 && !e.tags.has('boss') && k.use('pancake')) { thud(k, e.position, 3); k.hit(e, 500, { tags: ['execute'] }); }
    }
    if (k.use('hypergravity')) {
      fx.decal('grid', g, GRAV, R * 1.3, 6, 1);
      const caught = k.gather(g, R * 1.3, 10, { foes: true, props: false, fill: false, foeMass: 6000 });
      caught.forEach((x) => { x.stiff = 10; x.target.y = k.floorY(x.pos); });
      k.zone(6, 0.5, () => { k.dot(g, R * 1.3, 3, { status: ['slow', 0.7, 0.8] }); for (const e of k.foes(g, R * 1.3)) e.applyImpulse(V(0, -20, 0)); k.smash(g, R, 12); fx.ring(g, WARP, R * 1.3, 0.5); },
        (_t, dt) => tremor(fx, g, R * 1.3, dt, 60), () => caught.forEach((x) => x.release()));
    }
  });
}

const inversion: Act = {
  id: 'inversion', name: 'Gravity Inversion', icon: 'up', cd: 14, cost: 25, anim: 'castUp', slot: 'slot3',
  desc: 'Reverse gravity around you. Enemies and vehicles fall upward and hang there, then crash down when you let go.',
  cast(k) {
    const fx = k.fx, g = k.ground(k.pos), R = k.lv(10, 24), H = k.lv(6, 14), dur = 3;
    fx.decal('grid', g, WARP, R, dur, 2); fx.ring(g, WARP, R, 0.7); fx.warp(k.chest(), R, 0.8);
    own(k, floatRocks(fx, g, R, 50, H, dur, 0.18));
    fx.sound('gravity.lift', g); fx.screen?.shockwave(g, 0.6, 0.8, R);
    const gs = k.gather(g, R, Math.round(k.lv(8, 26)), { foes: true, maxMass: k.lv(2000, 20000), foeMass: k.lv(1000, 5000), fill: false });
    const caught = new Set(gs.map((x) => x.body));
    const heavy = k.foes(g, R).filter((e) => !caught.has(e));
    for (const e of heavy) k.hit(e, 15, { up: 14, status: ['slow', dur, 0.6] });
    const base = gs.map((x) => x.pos.clone()), hs = gs.map(() => H * rand(0.6, 1.2));
    const spin = k.use('gyre');
    k.during(dur, (_t, dt, t) => {
      gs.forEach((x, i) => {
        if (!x.held) return; x.stiff = 3;
        const b = base[i].clone().sub(g); if (spin) b.applyAxisAngle(UP, t * 1.6);
        x.target.copy(g).add(b); x.target.y = base[i].y + hs[i] * easeOut(t / 1.4) + Math.sin(t * 2 + i) * 0.3;
      });
      for (let i = 0, n = fx.n(dt * 25); i < n; i++) fx.puff({ p: g.clone().add(ringDir(rand(0, 6.28)).multiplyScalar(R * Math.sqrt(Math.random()))).setY(g.y + 0.5), v: V(0, rand(3, 7), 0), color: new THREE.Color(0.6, 0.57, 0.52), size: 0.8, size2: 2.5, life: 2, alpha: 0.25, shape: 'haze' });
      for (let i = 0, n = fx.n(dt * 120); i < n; i++) fx.puff({ p: g.clone().add(ringDir(rand(0, 6.28)).multiplyScalar(R * Math.sqrt(Math.random()))), v: V(0, rand(6, 14), 0), color: GRIT, size: rand(0.03, 0.08), life: 1.2, grav: -6, shape: 'grit' });
    }, () => {
      if (k.disposed) return;
      for (const e of heavy) if (e.alive) k.later(0.3, () => { k.hit(e, 35); thud(k, e.position, 4); });
      if (k.use('skyfall')) {
        const tgt = k.aimGround(70, 8);
        fx.decal('grid', tgt, GRAV, 10, 1.5, 1);
        gs.forEach((x, i) => k.later(i * 0.05 + 0.01, () => x.hurl(tgt.clone().add(V(rand(-5, 5), 0, rand(-5, 5))), 60, 35, { radius: 5, destr: 30, trail: false, onHit: (p) => fx.explode(p, WARP, 2.5, { quiet: true }) })));
        k.later(0.7, () => { press(k, tgt, 10, 16); k.blast(tgt, 12, 30, { destr: 55, c: WARP }); });
        return;
      }
      gs.forEach((x, i) => k.later(i * 0.03 + 0.01, () => k.slamDown(x, 35, (p) => { thud(k, p, 2.5 + x.radius); if (isProp(x.body)) k.aoe(p, 4 + x.radius, 15, { kb: 8, up: 5 }); }, 4)));
      k.later(0.2, () => { fx.shake(0.7, 0.6); fx.ring(g, WARP, R * 1.2, 0.7); fx.sound('explosion.large', g); });
    });
    if (spin) k.every(0.5, () => gs.forEach((x) => { if (x.held && !isProp(x.body)) k.zap(x.body, 4); }), dur);
  },
};

const singularity: Act = {
  id: 'singularity', name: 'Singularity', icon: 'hole', cd: 60, cost: 70, range: 80, anim: 'powerUp', slot: 'slot4',
  desc: 'Compress gravity at one point until it collapses into a black hole. It swallows vehicles and enemies and cracks open nearby buildings, then bursts when you release it.',
  cast(k) {
    const fx = k.fx, g = k.aimGround(80, 22), R = k.lv(26, 45), dur = 7, size = k.lv(2.4, 3.6);
    const c = g.clone().add(V(0, 9 + size * 2, 0));
    k.play('powerUp', 1.2);
    implode(k, c, 14); fx.sound('gravity.singularity', c, 1, 1, dur);
    fx.screen?.slowMo(0.4, 0.5); k.dim(dur + 1);
    k.later(0.5, () => {
      let mass = 0;
      const grow = k.has('accretion'), super_ = k.use('supermassive');
      const reach = super_ ? R * 1.5 : R;
      const bh = own(k, blackHole(fx, c, GRAV, size * (super_ ? 1.4 : 1), dur, { inflow: R * 0.5 }));
      fx.screen?.shockwave(c, 1, 1, R); fx.shake(0.6, 1); fx.warp(c, R, 1);
      fx.decal('grid', g, GRAV, R, dur, 0.8).param = 1.5;
      own(k, vortex(fx, g, WARP, R * 0.2, (c.y - g.y) * 0.5, dur));
      const storm = maelstrom(k, bh.pos, { r: reach, dur, max: super_ ? 45 : 30, maxMass: 1e6, foeMass: super_ ? 1e5 : 8000, swallow: true, dps: 14, speed: super_ ? 11 : 9, fill: 6, keep: size * 1.6,
        onSwallow: (x) => { mass += x.body.mass; fx.burst(bh.pos, GRAV, { n: 8, speed: 14, size: 0.1, radius: bh.r * 2 }); if (grow && k.use('accretion')) bh.r = Math.min(size * 2.2, bh.r + 0.15); } });
      k.zone(dur, 0.4, (t) => {
        fx.debris(g, 10, 6, 0.3, { pull: bh.pos, radius: R * 0.4, life: 3.5 });
        fx.shake(0.2, 0.4); fx.dust(g, R * 0.4, 3);
        if (t > 1.5) k.smash(g, R * 0.4, 15 + t * 5);
        for (let i = 0; i < (super_ ? 8 : 4); i++) {
          const d = ringDir(rand(0, 6.28), rand(-0.4, 0.3)).normalize(), w = k.ctx.world.raycast(bh.pos, d, reach * 1.3);
          if (!w || w.normal.y > 0.7) continue;
          k.smash(w.point, 8, Math.min(90, (30 + t * 8) * (super_ ? 1.5 : 1))); fx.debris(w.point, 8, 5, 0.7, { pull: bh.pos, life: 3, radius: 3 }); if (i === 0) fx.smokePuff(w.point, 2.5, 1, 0x857c72, { speed: 3, life: 1.6, alpha: 0.3 });
          if (super_ && i < 2) { const q = k.spawnProp('rubble', k.ground(g.clone().add(ringDir(rand(0, 6.28)).multiplyScalar(R * rand(0.3, 0.8)))).add(V(0, 1, 0)), 2); if (q) storm.add(k.grip(q)); }
        }
      }, (_t, dt) => tremor(fx, g, R * 0.8, dt, 50), () => {
        if (k.disposed) return;
        const bonus = Math.min(100, mass / 400) * (grow ? 1.5 : 1);
        for (const it of storm.items) if (it.g.held) { if (isProp(it.g.body)) it.g.consume(); else it.g.release(randDir().multiplyScalar(25)); }
        fx.implode(c, GRAV, 20, 140, 0.3, 0.3);
        k.later(0.3, () => {
          fx.explode(c, GRAV, 16, { ground: false }); fx.explode(g, WARP, 20); nova(fx, g, WARP, R * 1.2); fx.warp(c, R * 1.5, 1.2);
          fx.screen?.flash('#ffe2c0', 0.35, 0.7); fx.screen?.hitStop(0.12); k.ctx.cam?.fovKick(10, 0.8);
          k.aoe(g, reach, 130 + bonus, { kb: 35, up: 20, destr: 100, tags: ['ultimate'] }); k.aoe(c, reach, 60, { kb: 30, up: 10, destr: 90, tags: ['ultimate'] });
        });
      });
    });
  },
};

// ---------------- tree ----------------
export const gravity = tree({
  id: 'gravity', name: 'Gravity Control', tagline: 'Decide how heavy the world is', color: '#aab8dc', color2: '#ffb36b', type: 'force', icon: 'hole', pal: WARP,
  desc: 'You control weight. Your blows land with crushing force and your own body is light on its feet. With mastery you pull crowds into gravity wells, flatten streets and collapse a point in space into a black hole.',
  perk: { name: 'Heavy Hands', description: 'Your blows and throws land with multiplied weight and slow what they hit. Your own body falls gently and takes no fall damage.', enhances: 'melee' },
  view: { distance: 20, height: 5 },
  enhances: {
    well: 'shear drift slingshot lensing binary',
    melee: 'tether grapple greatAttractor hammer uppercut seed massdriver burden',
    throw: 'lodestone ballast seize haul',
    crush: 'compress aftershock anvil faultline pancake hypergravity',
    defense: 'density repulsor', jump: 'moonjump float meteorfall sovereign', dodge: 'sidestep lag', sprint: 'wake',
    inversion: 'gyre skyfall', singularity: 'accretion supermassive',
  },
  free(k) {
    k.stats((s) => { s.meleeType = 'force'; s.meleeDamage *= 1.35 + k.m * 0.5; s.meleeDestruction = Math.max(s.meleeDestruction, 4 + k.m * 14); s.throwDamage *= 1.4; s.maxLiftMass = Math.max(s.maxLiftMass, 300); s.grabRange = Math.max(s.grabRange, 8); });
    k.p.locomotion.gravity *= 0.7; k.p.locomotion.noFallDamage = true;
    k.on('melee', (e) => {
      const at = e.targets[0] ? k.center(e.targets[0]) : k.chest().addScaledVector(e.dir, 1.5);
      k.fx.warp(at, 1.5 * k.s, 0.3); if (e.targets.length) k.fx.impact(at, WARP, 0.5 * k.s);
      for (const t of e.targets) k.status(t, 'slow', 1.5, 0.35);
    });
  },
  branches: [
    { id: 'collapse', name: 'Attraction', desc: 'Pull enemies and objects together.', nodes: [
      ['wellspring', 'Gravity Well', 'spiral', 'New ability: Gravity Well. Pull enemies and loose objects into one point.', well],
      ['tether', 'Draw In', 'chain', 'Your combo finisher makes the struck enemy a center of gravity that drags others into it.', (k) => k.on('finisher', (e) => {
        const c = e.targets[0] ? k.center(e.targets[0]) : k.chest().addScaledVector(e.dir, 4);
        implode(k, c, 4);
        for (const f of k.nearest(c, 12 * k.s, e.targets[0]).slice(0, 6)) { k.pull(f, c, 16); f.applyImpulse(V(0, 4, 0)); }
      })],
      ['shear', 'Tidal Stress', 'wave', 'Gravity Well periodically clenches, smashing caught enemies together and leaving them vulnerable.', null],
      ['lodestone', 'Heavy Landing', 'target', 'Where a thrown object lands, you leave a brief pull that drags nearby enemies to the impact.', (k) => k.onLand((p) => sink(k, p.clone().add(V(0, 1.5, 0)), 8, 2.5, 6))],
      ['drift', 'Shifting Center', 'orbit', 'You can steer an active Gravity Well with your aim, sweeping up whatever it passes.', null],
      ['grapple', 'Fall Forward', 'dash', 'Attacking while sprinting lets you fall sideways toward a distant enemy and hit with the full momentum.', (k) => {
        const t = trig(k, 1.5);
        k.pre('sprintAttack', (e) => {
          const f = k.target(35, 0.5) ?? k.nearest(k.pos, 30)[0]; if (!f || !t()) return;
          e.cancelled = true; const to = f.position.clone().add(k.pos.clone().sub(f.position).setY(0).setLength(f.radius + 1.2));
          k.play('dash', 0.3); k.ctx.cam?.fovKick(8, 0.4);
          k.dash(to, 0.3, { arc: 1, ease: false, end: () => { nova(k.fx, k.ground(k.pos), WARP, 6); k.aoe(k.pos, 6, 18, { kb: 10, up: 6 }); k.fx.shake(0.3); } });
        });
      }],
      ['slingshot', 'Reversal', 'burst', 'When Gravity Well ends you reverse its pull, flinging everything it caught outward.', null],
      ['lensing', 'Deflection', 'shield', 'While your Gravity Well is active, its pull bends incoming attacks away from you.', (k) => { const t = trig(k); k.incoming((i) => { const w = k.st.wells?.[0]; if (!w || i.tags?.includes('dot')) return; t(); k.fx.warp(k.chest(), 3, 0.3); k.fx.burst(k.chest(), WARP, { n: 12, dir: w.c.clone().sub(k.chest()).normalize(), spread: 0.2, speed: 25 }); return false; }); }],
      ['binary', 'Twin Wells', 'clone', 'You open a second Gravity Well beside the first.', null],
      ['greatAttractor', 'Great Attractor', 'crown', 'Every few finishers you pull an entire block of enemies and vehicles into one crushing mass, then drop it.', (k) => {
        const t = trig(k, 12);
        k.on(['finisher', 'kick'], (e) => {
          if (!t()) return; const f = e.targets[0] ?? k.nearest(k.pos, 40)[0];
          const c = (f ? f.position.clone() : k.pos.clone().addScaledVector(k.fwd(), 12)).add(V(0, 8, 0));
          own(k, blackHole(k.fx, c, GRAV, 1.1, 3.5, { inflow: 20 }));
          maelstrom(k, c, { r: 32, dur: 3.5, max: 18, orbit: 3.5, dps: 10, maxMass: 6000, foeMass: 3000, speed: 14 });
          k.later(3.5, () => { press(k, k.ground(c), 10, 10); k.blast(k.ground(c), 14, 45, { c: WARP, destr: 45, tags: ['proc'] }); });
        });
      }],
    ] },
    { id: 'crush', name: 'Weight', desc: 'Make things unbearably heavy.', nodes: [
      ['hammer', 'Downforce', 'down', 'Attacks in midair drive enemies straight into the ground hard enough to crack it.', (k) => k.on('airAttack', (e) => {
        const g = e.targets[0] ? k.ground(e.targets[0].position) : k.ground(k.pos.clone().addScaledVector(k.fwd(), 3));
        press(k, g, 3 * k.s); k.fx.scorch(g, WARP, 3 * k.s, 4); k.aoe(g, 4 * k.s, 16, { status: ['stun', 1] });
        for (const f of e.targets) f.applyImpulse(V(0, -35, 0));
      })],
      ['ballast', 'Ballast', 'car', 'Lighten cars enough to lift them, then restore many times their weight on impact so they crater the street.', (k) => {
        k.stats((s) => { s.maxLiftMass = Math.max(s.maxLiftMass, 2500); s.grabRange = Math.max(s.grabRange, 15); });
        k.onLand((p, b) => { const r = 3 + b.radius * 1.5; k.blast(p, r, 14 + b.radius * 4, { c: WARP, destr: 12 + b.radius * 8 }); });
      }],
      ['crusher', 'Crush', 'down', 'New ability: Crush. Pin an area flat and pull fliers out of the sky.', crush],
      ['density', 'Immovable', 'shield', 'Stand still for a second to anchor yourself with immense weight. You take half damage and melee attackers are driven to the ground.', (k) => {
        const t = trig(k); let still = 0;
        k.run((dt) => { still = k.p.velocity.length() < 0.8 ? still + dt : 0; if (still > 1) tremor(k.fx, k.pos, 1.5, dt, 6); });
        k.incoming((i) => { if (still <= 1) return; t(); i.amount *= 0.5; const s = i.source; if (s && s !== k.p && s.position.distanceTo(k.pos) < 6 && k.cd('dens', 1)) { press(k, k.ground(s.position), 1.5, 5); k.zap(s, 8, { status: ['stun', 1] }); } });
      }],
      ['compress', 'Buckled', 'target', 'Enemies hit by Crush stay weighed down: slower and easier to hurt.', null],
      ['aftershock', 'Aftershock', 'wave', 'Crush is followed by three widening pulses of pressure.', null],
      ['anvil', 'Dead Weight', 'meteor', 'Crush first lifts nearby vehicles and debris high over the target, then drops them with multiplied weight.', null],
      ['faultline', 'Rolling Front', 'grid', 'Crush continues forward as a rolling line of pressure that flattens everything along the street.', null],
      ['pancake', 'Terminal Load', 'skull', 'Crush finishes off badly wounded enemies outright.', null],
      ['hypergravity', 'Hundredfold', 'crown', 'Crush leaves a wide field of extreme gravity that holds even huge enemies down and slowly breaks up the surroundings.', null],
    ] },
    { id: 'weightless', name: 'Weightlessness', desc: 'Remove or redirect your own weight.', nodes: [
      ['moonjump', 'Low Gravity', 'jump', 'Jump much higher and push off twice more in midair. Each push shoves away enemies below.', (k) => {
        k.p.locomotion.airJumps += 2; k.p.locomotion.jumpSpeed *= 1.3;
        k.on('jump', () => { k.fx.warp(k.pos, 2.5, 0.35); if (k.airborne) { const g = k.ground(k.pos); k.fx.dust(g, 3, 5); k.aoe(g, 5, 5, { kb: 10, destr: 0 }); } });
      }],
      ['uppercut', 'Unweight', 'up', 'Your kicks cancel the target\'s weight so they drift helplessly upward before dropping.', (k) => k.onHit((e) => { weightless(k, e, 4, 1.6, 8); k.fx.dust(e.position, 1.5, 4); }, 'kick')],
      ['float', 'Suspension', 'wing', 'Hold jump in the air to cancel your weight and drift where you steer.', (k) => k.hover({ speed: 11, rise: 2.5, maxTime: 6, draw: (dt) => {
        if (Math.random() < dt * 6) k.fx.puff({ p: k.pos.clone().add(V(rand(-0.6, 0.6), 0, rand(-0.6, 0.6))), v: V(0, -3, 0), color: new THREE.Color(0.6, 0.6, 0.6), size: 0.4, size2: 1.2, life: 0.8, alpha: 0.2, shape: 'haze' });
      } })],
      ['meteorfall', 'Terminal Velocity', 'meteor', 'Press descend in midair, or land from a great height, to multiply your weight and hit the ground like a meteor.', (k) => {
        const t = trig(k, 1); let peak = 0, diving = false;
        k.run(() => { const h = k.pos.y - k.floorY(k.pos); if (k.p.onGround) return; peak = Math.max(peak, h); if (h > 3 && k.ctx.input.down('descend')) diving = true; if (diving) k.p.velocity.y = Math.min(k.p.velocity.y, -55); });
        k.onMove('land', () => { const h = peak, d = diving; peak = 0; diving = false; if ((h > 6 || d) && t()) { const r = Math.min(16, 5 + h * 0.4); nova(k.fx, k.pos, WARP, r); k.fx.scorch(k.pos, WARP, r * 0.6); k.aoe(k.pos, r, 12 + Math.min(30, h), { kb: 12, up: 8 }); k.fx.shake(0.5); } });
      }],
      ['inverter', 'Gravity Inversion', 'up', 'New ability: Gravity Inversion. Everything around you falls upward, then back down.', inversion],
      ['sidestep', 'Sidefall', 'dash', 'Dodging becomes a long sideways fall, and the spot you left drags at pursuers.', (k) => k.pre('dodge', (e) => {
        e.cancelled = true; const from = k.pos.clone();
        k.play('dodge', 0.3); k.dash(k.blinkDest(e.dir, 11), 0.25);
        sink(k, from.add(V(0, 1, 0)), 5, 1.5, 4);
      })],
      ['gyre', 'Orbit', 'orbit', 'Everything lifted by Gravity Inversion circles you and is battered as it goes.', null],
      ['repulsor', 'Counterweight', 'shield', 'When enemies crowd you, a pulse of reversed gravity throws them back. Projectiles curve off and lose force.', (k) => {
        const t = trig(k, 5);
        k.incoming((i) => { if (i.tags?.includes('projectile')) { i.amount *= 0.4; k.proc('repulsor'); k.fx.warp(k.chest(), 2.5, 0.3); } });
        k.every(0.5, () => { if (k.foes(k.pos, 4).length >= 2 && t()) { nova(k.fx, k.ground(k.pos), WARP, 8); k.aoe(k.pos, 8, 10, { kb: 20, up: 6, destr: 5, tags: ['proc'] }); } });
      }],
      ['skyfall', 'Redirected Fall', 'meteor', 'End Gravity Inversion by changing which way is down, so everything you lifted falls onto your target.', null],
      ['sovereign', 'Free Fall', 'crown', 'Fly freely for as long as you hold jump. In combat, rubble torn from the street circles you and absorbs one heavy blow every few seconds.', (k) => {
        const t = trig(k);
        k.hover({ speed: 20, rise: 7, draw: () => {}, start: t, prio: 6 });
        const sat = own(k, satellites(k.fx, () => k.chest(), 6, 1.8, Infinity, { size: 0.16, speed: 1.8 })); sat.on = 0;
        k.every(0.5, () => { sat.on = k.foes(k.pos, 30).length ? 1 : 0; });
        k.incoming(() => { if (sat.on && k.cd('sov', 4)) { t(); k.fx.debris(k.chest(), 10, 6, 0.15); k.fx.warp(k.chest(), 4, 0.4); return false; } });
      }],
    ] },
    { id: 'void', name: 'Collapse', desc: 'Push gravity toward its limit.', nodes: [
      ['seed', 'Pressure Point', 'orb', 'Every fourth strike leaves a small knot of gravity that tugs nearby enemies off balance.', (k) => { let n = 0; const t = trig(k); k.onMove('melee', (e) => { if (++n % 4 === 0 && t()) sink(k, e.targets[0] ? k.center(e.targets[0]) : k.chest().addScaledVector(e.dir, 3), 6, 2, 6); }); }],
      ['massdriver', 'Gravity Lance', 'beam', 'Kicks send a narrow surge of gravity along the ground that bowls through a line of enemies.', (k) => k.on('kick', (e) => {
        const f = k.target(40, 0.4), dir = f ? f.position.clone().sub(k.pos).setY(0).normalize() : e.dir.clone();
        wave(k, k.pos, dir, 22 * Math.min(1.6, k.s), 1.8, 45, (p, i) => { k.fx.dust(p, 1.5, 1, undefined, { life: 1 }); if (i % 3 === 0) { k.fx.warp(p.clone().add(V(0, 1, 0)), 2.5, 0.3); k.fx.debris(p, 2, 5, 0.1); } }, (x) => { k.hit(x, 12, { kb: dir.clone().multiplyScalar(10), up: 3 }); k.fx.impact(k.center(x), WARP, 0.8); }, 2);
      })],
      ['burden', 'Burden', 'down', 'Enemies you hit three times in a row buckle under accumulated weight and are stunned.', (k) => {
        const t = trig(k), n = new Map<Entity, number>();
        k.onMove('melee', (e) => { for (const f of e.targets) { const c = (n.get(f) ?? 0) + 1; n.set(f, c % 3); if (c >= 3 && t()) { press(k, k.ground(f.position), 1.5 + f.radius, 5); k.zap(f, 10, { status: ['stun', 1.8] }); } } });
      }],
      ['lag', 'Lead Feet', 'clock', 'Dodging near enemies suddenly multiplies their weight, leaving them crawling for a few seconds.', (k) => {
        const t = trig(k, 8);
        k.onMove('dodge', () => { const fs = k.foes(k.pos, 14); if (!fs.length || !t()) return; k.fx.ring(k.ground(k.pos), WARP, 14, 0.6); k.fx.decal('grid', k.ground(k.pos), WARP, 14, 2.5); for (const e of fs) { k.status(e, 'slow', 4, 0.7); k.status(e, 'weaken', 4, 0.25); } });
      }],
      ['seize', 'Seize', 'hand', 'Your grab can take hold of an enemy\'s weight. While held, they are steadily crushed.', (k) => {
        k.stats((s) => { s.canGrabEnemies = true; s.maxGrabEnemyMass = Math.max(s.maxGrabEnemyMass, 2000); s.grabRange = Math.max(s.grabRange, 25); });
        k.whileHeld((b, dt, tm) => { if (!isProp(b) && Math.floor(tm * 3) !== Math.floor((tm - dt) * 3)) { k.zap(b, 5); k.fx.implode(k.center(b), WARP, 2, 10, 0.25); } });
      }],
      ['haul', 'Mass Haul', 'wall', 'You can cancel the weight of buses, trucks and heavy rubble and throw them.', (k) => {
        k.stats((s) => { s.maxLiftMass = Math.max(s.maxLiftMass, 40000); s.grabRange = Math.max(s.grabRange, 35); s.maxGrabEnemyMass = Math.max(s.maxGrabEnemyMass, 8000); });
        k.onLand((p, b) => { if (b.mass > 3000) { nova(k.fx, k.ground(p), WARP, 12); k.aoe(p, 12, 30, { kb: 14, up: 8, destr: 50 }); } });
      }],
      ['horizon', 'Singularity', 'hole', 'New ultimate: Singularity. Collapse a point into a black hole.', singularity],
      ['wake', 'Wake', 'dash', 'While sprinting you tilt gravity behind you, dragging enemies along in your wake.', (k) => {
        const t = trig(k); let tr: Trail | null = null;
        k.run(() => { if (k.sprinting) { tr ??= k.fx.wake(WARP, 0.8, 20); tr.set(k.pos.clone().add(V(0, 0.3, 0))); } else if (tr) { tr.alive = false; tr = null; } }, () => { if (tr) tr.alive = false; });
        k.every(0.4, () => { if (!k.sprinting || !t()) return; k.dot(k.pos, 7, 3, { pull: 10, status: ['slow', 1, 0.4] }); });
      }],
      ['accretion', 'Accretion', 'spiral', 'Your Singularity grows with every object it swallows and hits harder when released.', null],
      ['supermassive', 'Supermassive', 'crown', 'Your Singularity is far larger, reaches across the district, holds the heaviest enemies and swallows far more of the street.', null],
    ] },
  ],
  preview(fx, _at, s) {
    const c = s.p(0, 5.5, 0);
    s.keep(fx.mesh('grid', { a: GRAV.a, b: GRAV.b, at: s.p(0, 0.1, 0), scale: 9, power: 2, param: 1.4 }));
    s.onEnd(blackHole(fx, c, GRAV, 1.2, 1e6, { inflow: 9 }).stop);
    s.onEnd(satellites(fx, () => c, 12, 6, Infinity, { size: 0.5, speed: 1.1, tilt: 0.2 }).stop);
    s.every(1.5, () => fx.debris(s.at, 10, 4, 0.3, { pull: c, radius: 8, life: 2.5 }));
    s.loop((dt) => tremor(fx, s.at, 8, dt, 30));
  },
});
