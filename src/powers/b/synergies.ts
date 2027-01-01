import * as THREE from 'three';
import type { Entity, SynergyDef } from '@/contracts';
import { isProp, type Grip, type Kit } from './core/kit';
import { drop, halo, maelstrom, own, trig, volley } from './core/moves';
import { synergy } from './core/tree';
import { assets, rubbleMesh } from './fx/assets';
import { blackHole, floatRocks, nova, orb, tremor, vortex } from './fx/effects';
import { easeOut, lerp, pal, rand, randDir, ringDir, UP, V, type Pal, type Trail } from './fx/fx';
import { geo } from './fx/geometry';
import { WARP } from './gravity';
import { TK } from './telekinesis';

const ION = pal('#4f9dff', '#2450d0', 1.8);
const ICE = pal('#cfeeff', '#5d9cc8', 1.8);
const VOLT = pal('#d6e4ff', '#6d86e0', 3);
const STONE = pal('#d8c3a5', '#7a6650', 1.4, true);
const GAMMA = pal('#b6f27a', '#3f8a2a', 2.4);
const GALE = pal('#e4ecf2', '#8496a8', 1.6, true);
const COSMIC = pal('#ffd9a8', '#7a5cc8', 2.8);

/** A physical projectile mesh with optional trail. */
function missile(k: Kit, obj: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, o: { speed?: number; home?: Entity | null; curve?: THREE.Vector3; delay?: number; c?: Pal; trail?: number; align?: boolean; radius?: number; hit: (p: THREE.Vector3, e: Entity | null) => void }) {
  obj.visible = false; obj.position.copy(from); k.fx.root.add(obj);
  let tr: Trail | null = null, done = false;
  const end = () => { if (done) return; done = true; obj.removeFromParent(); if (tr) tr.alive = false; };
  const guard = k.later((o.delay ?? 0) + 4.5, end);
  k.shoot({ from, to, home: o.home, speed: o.speed ?? 60, curve: o.curve, delay: o.delay, radius: o.radius ?? 0.8, trail: 0, turn: 7,
    draw: (p, v, _t, dt) => {
      obj.visible = true; obj.position.copy(p);
      if (o.align) obj.quaternion.setFromUnitVectors(UP, v.clone().normalize()); else { obj.rotation.x += dt * 8; obj.rotation.z += dt * 5; }
      if (o.trail) { tr ??= k.fx.trail(new THREE.Color(0.8, 0.88, 0.95), o.trail, 14, 'smoke', true); tr.set(p); }
    },
    hit: (p, e) => { guard(); end(); o.hit(p, e); } });
}
const targets = (k: Kit, n: number, r = 60) => { const at = k.aimAt(r); let fs = k.nearest(at, 30); if (!fs.length) fs = k.nearest(k.pos, r); return Array.from({ length: n }, (_, i) => ({ e: fs[i % Math.max(1, fs.length)] as Entity | undefined, p: fs.length ? k.center(fs[i % fs.length]) : at.clone().add(V(rand(-6, 6), 0, rand(-6, 6))) })); };
const lance = (len: number) => { const m = new THREE.Mesh(geo('shard'), assets.ice); m.scale.set(len * 0.3, len * 0.5, len * 0.3); m.castShadow = true; const g = new THREE.Group(); g.add(m); return g; };

export const synergies: SynergyDef[] = [
  synergy('orbitalBarrage', 'Orbital Barrage', ['telekinesis', 'energy'], 'orbit', 'Gather a dozen spheres of energy into orbit around you, then send them down on every enemy near your aim.', ION, 'energy', { act: { cd: 18, cost: 35, anim: 'castUp', cast(k) {
    const n = 12, ts = targets(k, n), f = k.fwd(), r = k.right();
    for (let i = 0; i < n; i++) {
      const o = own(k, orb(k.fx, k.chest(), ION, 0.24, 6, { light: i === 0, power: 0.45 }));
      const hold = 0.8 + i * 0.09;
      // An upright wheel ahead of the hero keeps the spheres clear of the camera.
      k.during(hold, (_s, _dt, t) => { const a = (i / n) * 6.283 + t * 3, R = (i % 2 ? 2.2 : 3) * easeOut(t * 3); o.pos.copy(k.chest()).addScaledVector(f, 2 + (i % 2) * 0.8).addScaledVector(r, Math.cos(a) * R * 1.2); o.pos.y += 2.2 + Math.sin(a) * R * 0.8; }, () => {
        if (k.disposed) return o.stop();
        const { e, p } = ts[i];
        k.shoot({ from: o.pos, to: p, home: e, speed: 55, curve: r.clone().multiplyScalar(rand(-25, 25)).addScaledVector(f, 20).setY(rand(25, 40)), turn: 6, color: ION, trail: 0.2, draw: (q) => { o.pos.copy(q); },
          hit: (q) => { o.stop(); k.blast(q, 5, 16, { c: ION, fx: false, destr: 15 }); if (i % 3 === 0) k.fx.explode(q, ION, 2.5, { quiet: i % 6 !== 0 }); else k.fx.impact(q, ION, 1.5); } });
      });
    }
  } } }),

  synergy('glacierLance', 'Glacier Lance Volley', ['telekinesis', 'ice'], 'snow', 'Freeze the moisture in the air into a fan of ice lances and drive them through your enemies, freezing whatever they hit.', ICE, 'cold', { act: { cd: 14, cost: 30, anim: 'castForward', cast(k) {
    const n = 10, ts = targets(k, n), r = k.right();
    for (let i = 0; i < n; i++) {
      const a = (i / (n - 1) - 0.5) * 2.6, from = k.chest().addScaledVector(r, Math.sin(a) * 3.5).add(V(0, 1 + Math.cos(a) * 2.5, 0));
      const m = lance(3); m.position.copy(from); m.quaternion.setFromUnitVectors(UP, ts[i].p.clone().sub(from).normalize()); k.fx.root.add(m);
      k.fx.smokePuff(from, 0.6, 1, 0xc8dcea, { alpha: 0.2, life: 0.8, shape: 'haze' });
      const wait = 0.5 + i * 0.07;
      k.during(wait, (s) => { m.scale.setScalar(easeOut(s * 2) + 0.01); }, () => {
        m.removeFromParent(); if (k.disposed) return;
        missile(k, m, from, ts[i].p, { home: ts[i].e, speed: 70, align: true, trail: 0.25, hit: (p, e) => {
          if (e) k.hit(e, 18, { status: ['freeze', 2.5] });
          k.aoe(p, 3.5, 6, { status: ['chill', 3, 0.4], destr: 10 });
          k.fx.burst(p, ICE, { n: 24, shape: 'shard', speed: 12, size: 0.25, grav: 15, life: 0.7, alpha: 0.5 }); k.fx.smokePuff(p, 1.5, 2, 0xc8dcea, { alpha: 0.3, speed: 3, shape: 'haze' });
          if (i % 3 === 0) { const g = k.ground(p); k.fx.spikes(g, 5, 2, 2.2, 2.5); k.fx.decal('frost', g, ICE, 4, 5); }
        } });
      });
    }
    k.fx.sound('ice.spike', k.pos);
  } } }),

  synergy('teslaPuppets', 'Tesla Puppets', ['telekinesis', 'lightning'], 'bolt', 'Hoist a group of enemies into the air and run a current through them. Lightning jumps between the bodies and out to anyone nearby.', VOLT, 'electric', { act: { cd: 18, cost: 35, anim: 'lift', cast(k) {
    const at = k.aimGround(50); let fs = k.nearest(at, 18).slice(0, 8); if (!fs.length) fs = k.nearest(k.pos, 45).slice(0, 8); if (!fs.length) return false;
    fs.forEach((e) => k.lift(e, rand(4, 7), 4, 20, (p) => { k.fx.impact(p, VOLT, 2.5); }));
    fs.forEach((e) => { k.status(e, 'shock', 4); k.status(e, 'stun', 4); });
    const L = k.fx.light(k.center(fs[0]), VOLT.a, 60, 30, 4);
    k.zone(4, 0.3, () => {
      const live = fs.filter((e) => e.alive); if (!live.length) return;
      k.fx.bolt(k.sock('handR'), k.center(live[0]), VOLT, 0.18, 0.2); k.fx.sound('lightning.chain', k.center(live[0]), 0.6);
      live.forEach((e, i) => { const o = live[(i + 1) % live.length]; if (o !== e) k.fx.bolt(k.center(e), k.center(o), VOLT, 0.14, 0.2); k.zap(e, 5, { type: 'electric' }); });
      const out = k.nearest(live[0].position, 20, fs)[0], src = live[Math.floor(rand(0, live.length))];
      if (out) { k.fx.bolt(k.center(src), k.center(out), VOLT, 0.2, 0.25, 0.12, 2); k.zap(out, 10, { status: ['stun', 0.6] }); }
      else { const g = k.ground(src.position).add(V(rand(-5, 5), 0, rand(-5, 5))); k.fx.bolt(k.center(src), g, VOLT, 0.15, 0.2); k.fx.impact(g, VOLT, 1); k.smash(g, 2, 10); }
      L?.position.copy(k.center(src));
    });
  } } }),

  synergy('boulderStorm', 'Boulder Storm', ['telekinesis', 'earth'], 'rock', 'Pull a ring of boulders up out of the bedrock and sling them one after another into your target.', STONE, 'physical', { act: { cd: 16, cost: 30, anim: 'castUp', cast(k) {
    const gs: Grip[] = [];
    for (let i = 0; i < 8; i++) {
      const p = k.ground(k.pos.clone().add(ringDir(i * 0.785).multiplyScalar(5)));
      k.fx.dust(p, 3, 5); k.fx.debris(p, 8, 7, 0.25); k.fx.scorch(p, STONE, 2, 4);
      const q = k.spawnProp('boulder', p, 2.4, rubbleMesh('boulder', 1.4)); if (q) gs.push(k.grip(q));
    }
    k.fx.shake(0.4, 0.5);
    halo(k, gs, 5, 1.3, { h: 3, speed: 3, end: (left) => volley(k, left, 0.13, 55, 24, (p) => { k.fx.explode(p, STONE, 3.5, { quiet: true }); k.fx.shake(0.25, 0.2); k.fx.sound('impact.heavy', p); }, 5) });
  } } }),

  synergy('eventHorizon', 'Event Horizon', ['gravity', 'energy'], 'hole', 'Open a small black hole and pump it full of energy. It drags enemies in while lashing them with beams, then releases everything at once.', ION, 'energy', { act: { cd: 30, cost: 50, anim: 'castForward', cast(k) {
    const g = k.aimGround(60, 10), c = g.clone().add(V(0, 6, 0)), dur = 4.5;
    const bh = own(k, blackHole(k.fx, c, ION, 1.2, dur, { inflow: 16 }));
    maelstrom(k, c, { r: 22, dur, max: 16, orbit: 4, dps: 10, foeMass: 4000, maxMass: 5000, swallow: false });
    k.fx.decal('grid', g, ION, 20, dur);
    k.zone(dur, 0.35, (t) => {
      bh.r = 1.2 + t * 0.25;
      for (const e of k.nearest(c, 30).sort(() => Math.random() - 0.5).slice(0, 2)) { k.fx.beam(c, k.center(e), ION, 0.25, 0.25); k.zap(e, 6); }
      const w = k.ground(g.clone().add(ringDir(rand(0, 6.28)).multiplyScalar(rand(6, 18)))); k.fx.beam(c, w, ION, 0.2, 0.2); k.fx.impact(w, ION, 1.5); k.smash(w, 3, 15);
    }, () => k.fx.tether(k.sock('handR'), c, ION, 0.2, 1), () => {
      if (k.disposed) return;
      k.fx.pillar(g, ION, 5, 80, 1); nova(k.fx, g, ION, 24); k.blast(c, 24, 90, { c: ION, kb: 25, up: 12, destr: 70, tags: ['ultimate'] });
    });
  } } }),

  synergy('gammaSingularity', 'Gamma Singularity', ['gravity', 'radiation'], 'rad', 'Collapse radioactive matter into a singularity that pulls enemies in and irradiates them. Its fallout lingers after it bursts.', GAMMA, 'radiation', { act: { cd: 30, cost: 50, anim: 'castForward', cast(k) {
    const g = k.aimGround(60, 10), c = g.clone().add(V(0, 5, 0)), dur = 5;
    own(k, blackHole(k.fx, c, GAMMA, 1.4, dur, { inflow: 16 }));
    own(k, vortex(k.fx, g, GAMMA, 7, 6, dur));
    maelstrom(k, c, { r: 22, dur, max: 16, orbit: 4, dps: 6, foeMass: 4000 });
    k.fx.decal('grid', g, GAMMA, 18, dur + 6, 2.5);
    k.zone(dur, 0.5, () => { for (const e of k.foes(c, 22)) { k.status(e, 'irradiated', 4, 3); k.status(e, 'vulnerable', 3, 0.15); } k.fx.shellPop(c, GAMMA, 1, 16, 0.6); },
      (_s, dt) => { for (let i = 0, n = k.fx.n(dt * 60); i < n; i++) k.fx.emit({ p: c.clone().add(randDir().multiplyScalar(rand(2, 14))), v: randDir(), color: GAMMA.glow, size: 0.06, size2: 0, life: 1, shape: 'ember' }); },
      () => {
        if (k.disposed) return;
        k.blast(g, 20, 70, { c: GAMMA, destr: 55, status: ['irradiated', 5, 4], tags: ['ultimate'] });
        k.zone(6, 0.5, () => k.dot(g, 16, 3, { status: ['irradiated', 2, 3] }), (_s, dt) => { if (Math.random() < dt * 10) k.fx.emit({ p: g.clone().add(V(rand(-12, 12), 1, rand(-12, 12))), v: V(0, 1, 0), color: GAMMA.glow2, size: 3, size2: 5, life: 2, shape: 'wisp', alpha: 0.25 }); });
      });
  } } }),

  synergy('orbitBreaker', 'Orbit Breaker', ['gravity', 'flight'], 'meteor', 'Seize the enemies around you, carry them high into the sky on your own flight, then dive and drive them into the ground.', GALE, 'kinetic', { act: { cd: 25, cost: 40, anim: 'castUp', cast(k) {
    const start = k.ground(k.pos), to = k.aimGround(70, 10);
    const gs = k.gather(k.pos, 20, 12, { foes: true, foeMass: 6000, maxMass: 4000, fill: false });
    const apex = start.clone().lerp(to, 0.5).add(V(0, 45, 0));
    k.fx.dust(start, 8, 16); k.fx.ring(start, GALE, 12, 0.5); k.play('fly', 1);
    const carry = (t: number) => gs.forEach((g, i) => { g.stiff = 10; g.target.copy(k.pos).add(ringDir(i * 2.4 + t * 3).multiplyScalar(4 + g.radius)).add(V(0, -1 - (i % 3), 0)); });
    const tr = k.fx.wake(GALE, 1, 24);
    k.ctx.render?.fx.speedLines(0.6);
    k.dash(apex, 0.9, { each: (p, s) => { carry(s); tr.set(p); }, end: () => {
      k.play('slam', 0.5);
      k.dash(to, 0.4, { ease: false, each: (p, s) => { carry(1 + s); tr.set(p); }, end: () => {
        tr.alive = false; k.ctx.render?.fx.speedLines(0);
        for (const g of gs) { g.release(V(rand(-8, 8), 8, rand(-8, 8))); if (!isProp(g.body)) k.hit(g.body, 60, { status: ['stun', 2] }); }
        nova(k.fx, to, WARP, 26); k.blast(to, 20, 80, { c: WARP, kb: 20, up: 14, destr: 75, tags: ['ultimate'] });
      } });
    } });
    k.rt.onDispose(() => { tr.alive = false; k.ctx.render?.fx.speedLines(0); });
  } } }),

  synergy('cosmicCollapse', 'Cosmic Collapse', ['telekinesis', 'gravity', 'energy'], 'star', 'Tear up everything around the target, crush it inside a black hole, overcharge the core with energy and let the whole mass go supernova.', COSMIC, 'energy', { pts: 10, act: { cd: 90, cost: 80, anim: 'powerUp', cast(k) {
    const fx = k.fx, g = k.aimGround(90, 25), c = g.clone().add(V(0, 24, 0)), dur = 7, R = 55;
    k.play('powerUp', 2); fx.screen?.slowMo(0.3, 0.8); k.dim(dur + 0.5); fx.sound('charge', c, 1, 0.3);
    const bh = own(k, blackHole(fx, c, COSMIC, 3, dur, { inflow: 40 }));
    own(k, floatRocks(fx, g, R * 0.6, 80, 20, dur, 0.5)); own(k, vortex(fx, g, COSMIC, 14, 16, dur));
    fx.decal('grid', g, COSMIC, R, dur, 2.5);
    const storm = maelstrom(k, c, { r: R, dur, max: 50, maxMass: 1e7, foeMass: 1e6, swallow: true, keep: 7, dps: 20, speed: 12, fill: 14 });
    const sats = [0, 1, 2, 3].map(() => own(k, orb(fx, c, ION, 1.2, dur, { light: false, arcs: 1 })));
    k.zone(dur, 0.4, (t) => {
      bh.r = 3 + t * 0.5; fx.shake(0.35, 0.4);
      k.smash(g, R * 0.6, 40 + t * 8);
      for (let i = 0; i < 4; i++) { const w = k.ctx.world.raycast(c, ringDir(rand(0, 6.28), rand(-0.5, 0.2)).normalize(), R * 1.5); if (w && w.normal.y < 0.7) { k.smash(w.point, 12, 60 + t * 6); fx.debris(w.point, 10, 6, 1, { pull: c, life: 3, radius: 4 }); } }
      for (const s of sats) { const e = k.nearest(g, R)[Math.floor(rand(0, 4))]; const p = e ? k.center(e) : k.ground(g.clone().add(ringDir(rand(0, 6.28)).multiplyScalar(rand(10, 40)))); fx.beam(s.pos, p, ION, 0.5, 0.3); if (e) k.zap(e, 15); }
    }, (_s, dt, t) => {
      tremor(fx, g, R * 0.6, dt, 60);
      sats.forEach((s, i) => { const a = t * 1.5 + i * 1.571, r = lerp(22, 8, t / dur); s.pos.copy(c).add(V(Math.cos(a) * r, Math.sin(a * 2) * 4, Math.sin(a) * r)); fx.tether(s.pos, c, ION, 0.5, 2, 0.8, i); });
    }, () => {
      if (k.disposed) return;
      for (const it of storm.items) if (it.g.held) it.g.consume();
      fx.implode(c, COSMIC, 30, 200, 0.4, 0.4);
      k.later(0.4, () => {
        fx.screen?.flash('#fff1dc', 0.6, 1.2); fx.screen?.hitStop(0.15); fx.screen?.chromatic(1, 1.5); k.ctx.cam?.fovKick(14, 1.2);
        fx.explode(c, COSMIC, 28, { ground: false }); fx.explode(g, COSMIC, 30); nova(fx, g, COSMIC, R * 1.4);
        fx.pillar(g, COSMIC, 12, 200, 2); fx.shellPop(c, ION, 5, R * 1.3, 1.2); fx.warp(c, R * 2, 1.5);
        k.repeat(10, 0.08, (i) => drop(k, k.ground(g.clone().add(ringDir(i * 2.4).multiplyScalar(rand(15, R)))), 24, 0.5, (p) => fx.sprite(p, 4, COSMIC.glow, 1, 'core', i), (p) => fx.explode(p, COSMIC, 6, { quiet: true })));
        k.aoe(g, R * 1.2, 300, { kb: 45, up: 25, destr: 100, tags: ['ultimate'] }); k.aoe(c, R, 150, { kb: 40, up: 10, destr: 100, tags: ['ultimate'] });
      });
    });
  } } }),

  // Passive pairing of this pack's two powers.
  synergy('tidalGrip', 'Tidal Grip', ['telekinesis', 'gravity'], 'spiral', 'Passive: anything you throw with telekinesis carries its own gravity, sweeping up enemies along its flight and crushing them together on impact.', TK, 'force', { install(k) {
    const t = trig(k, 1);
    k.onThrow((b) => { if (!t()) return; k.zone(1.2, 0.15, () => { for (const e of k.foes(b.position, 10)) if (e !== b) k.pull(e, b.position, 14); }); });
    k.onLand((p) => { k.fx.implode(p, WARP, 8, 50, 0.3); for (const e of k.foes(p, 14)) k.pull(e, p, 20); k.later(0.3, () => { k.fx.warp(p, 10, 0.5); k.blast(p, 9, 25, { c: WARP, kb: 2, up: 2, status: ['stun', 1.5], tags: ['proc'] }); }); });
  } }),
];
