import * as THREE from 'three';
import type { Entity, Prop, SynergyDef, Vec3 } from '@/contracts';
import { makeSynergy } from './core/build';
import { K, center } from './core/kit';
import { fireFront, whirl } from './fire';
import { V, rnd } from './fx/fx';
import { PAL } from './fx/recipes';
import { Cataclysm, pocketStorm } from './syn/cataclysm';
import { Orbit, comet, guardFlash, slag } from './syn/orbit';
import { Phoenix, featherFall } from './syn/phoenix';
import { Thermal, thermalPop } from './syn/thermal';

const F = PAL.fire;
const above = (p: Vec3, y: number) => V(p.x, p.y + y, p.z);
const cold = (e: Entity) => e.statuses.has('freeze') || e.statuses.has('chill');

/** Sudden heat on frozen matter: the ice bursts and flashes to steam. */
function thermalBurst(k: K, p: Vec3, r: number, dmg: number, o: { proc?: boolean; destr?: number } = {}) {
  const g = k.ground(p), c = above(g, 1);
  k.hub.clearAt(g, r, 'frost');
  for (const s of k.fx.solids.crystal.list) if (s.p.distanceTo(g) < r * 1.2) s.life = Math.min(s.life, s.t + 0.05);
  k.sound('explosion.medium', g, 0.9, 1.1);
  return k.aoe(c, r, dmg, { fx: false, kb: 12, up: 9, destr: o.destr ?? 20 + r * 3, proc: o.proc, tags: ['thermal'], status: ['vulnerable', 5, 0.3] });
}

const thermalShock = makeSynergy({
  id: 'thermalShock', name: 'Thermal Shock', powers: ['fire', 'ice'], icon: 'burst', el: 'fire',
  desc: 'Flash-freeze the ground around your target, then drive a blast of heat into it. The sudden swing shatters ice, concrete and armor in a burst of steam. Passively, hitting a chilled enemy with fire or a burning one with cold sets off a smaller burst.',
  install(k) {
    k.on('anyHit', ({ e, info }) => {
      const m = k.of(e);
      const wasCold = cold(e) || k.now - (m.cold ?? -9) < 1, wasHot = e.statuses.has('burn') || k.now - (m.hot ?? -9) < 1;
      if (info.type === 'cold') m.cold = k.now;
      if (info.type === 'fire') m.hot = k.now;
      if (((info.type === 'fire' && wasCold) || (info.type === 'cold' && wasHot)) && k.now > (k.st.quietT ?? 0) && k.cd('ts', 1.2)) {
        m.cold = m.hot = -9; e.removeStatus('freeze'); e.removeStatus('chill'); e.removeStatus('burn');
        const p = e.position.clone();
        k.after(0.05, () => { thermalPop(k, k.ground(p), 3.5); thermalBurst(k, p, 3.5, 22, { proc: true, destr: 12 }); });
      }
    });
  },
  ab: { cd: 20, cost: 40, range: 60, anim: 'castTwo', cast(k) {
    const r = 9 + k.m * 5, g = k.aimFar(60, r + 6), src = k.ground(k.pos), d = g.clone().sub(src), dist = d.length();
    k.st.quietT = k.now + 3; k.sound('ice.freeze', g, 1, 0.8);
    const t0 = Math.min(0.6, dist / 60), vis = new Thermal(k, src, g, r, t0);
    if (dist > 3) k.wave(src, d, dist, 1.5, 0, { el: 'ice', speed: 60, gap: 2, destr: 0, step: (p, i) => vis.step(p, i) });
    k.after(t0, () => {
      k.hub.freeze(g, r, 4); vis.freeze();
      k.sound('ice.burst', g, 1);
      for (const e of k.foes(g, r)) { k.dmg(e, 15, { type: 'cold', proc: true }); k.status(e, 'freeze', 2); }
      k.after(0.6, () => {
        const from = k.muzzle(), to = above(g, 1.5), T = 0.4;
        k.play('castTwo', 0.5); k.sound('fire.cast', from, 1, 0.7);
        vis.launch(k.proj({ from, to, speed: from.distanceTo(to) / T, life: T, noWorld: true, size: 1.8, noShape: true, trail: false, quietTrail: true, onHit: () => {
          vis.burst(r * 1.15);
          thermalBurst(k, g, r * 1.15, 80, { proc: true, destr: 55 });
          k.fx.sfx?.hitStop(0.06); k.fx.shake(0.7, 0.6);
          k.zone(g, { r, life: 4, dps: 8, fx: 0, decal: false, status: ['blind', 1.5, 1] });
        } }));
      });
    });
  } },
});

const phoenixWings = makeSynergy({
  id: 'phoenixWings', name: 'Phoenix Wings', powers: ['fire', 'flight'], icon: 'wing', el: 'fire',
  desc: 'Spread wings of fire and surge forward on their thrust for three seconds, steering with your aim. Everything you pass burns, and the run ends in a diving blast. Passively, fast flight leaves a burning wake that scorches the ground below.',
  install(k) {
    const wake = () => k.pl.flying && k.pl.velocity.length() >= 18 && k.now >= (k.st.wingT ?? 0);
    const ph: Phoenix = (k.st.phoenix = new Phoenix(k));
    k.on('frame', () => {
      if (!wake()) return;
      ph.glide();
      if (k.cd('wake', 0.4)) {
        const g = k.ground(k.pos);
        if (k.pos.y - g.y < 40) {
          const from = k.chest, T = 0.5;
          featherFall(k.fx, k.proj({ from, to: g, speed: from.distanceTo(g) / T, life: T, noWorld: true, size: 0.4, noShape: true, trail: false, quietTrail: true, onHit: () => { k.hub.ignite(g, 2.5, 4); k.aoe(g, 4, 10, { fx: 'small', status: ['burn', 3, 3], destr: 4 }); } }));
        }
      }
    });
  },
  ab: { cd: 22, cost: 40, range: 100, anim: 'flyFast', cast(k) {
    const dur = 3, dir = k.aimDir(), hit = new Set<Entity>(), start = k.pos.clone();
    k.st.wingT = k.now + dur;
    if (k.pl.onGround) dir.y = Math.max(dir.y, 0.25);
    dir.normalize();
    k.sound('fire.ultimate', start, 1); k.sound('flight.takeoff', start, 1);
    const ph: Phoenix = k.st.phoenix; ph.start(dur, dir); k.fx.sfx?.speedLines(0.15); k.ctx.cam?.fovKick(10, 1);
    const off = () => k.fx.sfx?.speedLines(0); k.onDispose(off);
    const light = k.fx.light(above(k.chest, 2.5), F.hex, 3, 30, dur);
    const vel = V(); let acc = 0;
    k.pl.avatar?.play('flyFast', { hold: true });
    k.dash(() => vel.copy(dir).multiplyScalar(45), dur, {
      frame: (t, dt) => {
        const want = k.pl.aimRay().dir.clone().normalize();
        if (t > dur - 0.7) want.y = Math.min(want.y, -0.35);
        else {
          want.y = k.air < 6 ? Math.max(want.y, 0.25) : Math.max(-0.15, Math.min(0.25, want.y));
          // Climb over trees and walls in the way.
          const f = k.fwd(), ahead = k.pos.clone().addScaledVector(f, 15);
          if (k.ctx.world.raycast(k.chest, f, 18) || k.ctx.world.treesNear?.(ahead, 12).length) if (k.air < 14) want.y = Math.max(want.y, 0.4);
        }
        dir.lerp(want.normalize(), Math.min(1, dt * 3.5)).normalize();
        k.pl.yaw = Math.atan2(-dir.x, -dir.z);
        ph.steer(dir);
        light?.position.copy(k.chest).setY(k.pos.y + 3.5);
        for (const e of k.foes(k.chest, 7)) if (!hit.has(e)) { hit.add(e); k.dmg(e, 45, { kb: 14, up: 8, dir, tags: ['ultimate'] }); k.afflict(e, 2); ph.strike(center(e)); }
        if ((acc += dt) > 0.15) {
          acc = 0;
          if (k.count('wingImp', 3)) k.impact(k.chest.addScaledVector(dir, 4), 6, 35, 'fire', dir);
          const g = k.ground(k.pos);
          if (k.pos.y - g.y < 30) { if (Math.random() < 0.4) k.hub.ignite(g, 2, 3); ph.scorch(g); for (const e of k.aoe(g, 7, 20, { fx: false, destr: 8 })) k.afflict(e); }
        }
      },
      end: () => {
        off(); k.st.wingT = 0; k.pl.avatar?.stop('flyFast');
        // The blast goes off ahead of the hero so the camera keeps a clear view.
        const ahead = k.pos.clone().addScaledVector(k.fwd(), 16), g = k.ground(ahead), low = k.pos.y - g.y < 18, c = low ? g : above(ahead, -2);
        if (low) k.hub.ignite(g, 6, 5);
        ph.finish(c, low ? g : null);
        for (const e of k.aoe(c, 18, 80, { fx: false, kb: 20, up: 12, destr: 55, tags: ['ultimate'] })) k.afflict(e, 2);
        if (low) k.nova(g, 14, 20, { fx: false, dur: 0.6, h: 2, destr: 0 });
        k.fx.sfx?.hitStop(0.06);
      },
    });
  } },
});

const infernoOrbit = makeSynergy({
  id: 'infernoOrbit', name: 'Inferno Orbit', powers: ['fire', 'telekinesis'], icon: 'vortex', el: 'fire',
  desc: 'Tear loose nearby objects and chunks of street, set them alight and hold them in a ring around you for ten seconds. They burn anyone who comes close, block some incoming fire, and are hurled one by one at enemies. Passively, anything you throw telekinetically flies wreathed in flame and explodes.',
  install(k) {
    k.on('grab', (e) => { k.st.held = e.prop ?? e.targets[0] ?? k.ctx.kit.held(); });
    k.on('throw', (e) => {
      const o = k.thrown(e); k.st.held = null; if (!o) return;
      const vis = comet(k, o.position, o.radius);
      k.follow(o, vis.keep, (p) => { const r = 5 + Math.min(6, o.radius * 2); vis.end(p, r); k.aoe(p, r, 25, { fx: false, kb: 12, up: 7, world: true, status: ['burn', 4, 4], destr: 20 }); });
    });
    k.guardIn((i) => { if (k.now < (k.st.orbitT ?? 0) && !i.tags?.includes('melee')) { guardFlash(k, i.source?.position); return 0.5; } });
  },
  ab: { cd: 25, cost: 40, range: 50, anim: 'castUp', cast(k) {
    const life = 10, n = 8, R0 = 5;
    k.st.orbitT = k.now + life;
    k.sound('telekinesis.cast', k.pos, 1); k.sound('fire.ignite', k.pos, 1);
    const loose = k.hub.props(k.pos, 25, 2500).filter((p) => !p.held && !p.anchored && p.radius < 2.6 && p.surface !== 'foliage' && !/tree|palm/.test(p.kind)).slice(0, 3);
    type Body = { o: THREE.Object3D; prop?: Prop; p: Vec3; a: number; r: number; gone: boolean };
    const bodies: Body[] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283, prop = loose[i];
      if (prop) { prop.setHeld(true, k.pl); bodies.push({ o: prop.object, prop, p: prop.position, a, r: prop.radius, gone: false }); continue; }
      const r = rnd(0.45, 0.7), o = k.attach(slag(k.fx, r));
      o.position.set(k.pos.x + Math.cos(a) * R0, k.hub.floor(k.pos.x + Math.cos(a) * R0, k.pos.z + Math.sin(a) * R0, k.pos.y + 2), k.pos.z + Math.sin(a) * R0);
      bodies.push({ o, p: o.position, a, r, gone: false });
    }
    k.impact(k.pos, R0, 6, 'force');
    const vis = new Orbit(k, bodies, R0, life);
    const light = k.fx.light(k.chest, F.hex, 4, 25, life);
    const drop = (b: Body) => { if (b.gone) return; b.gone = true; if (b.prop) { b.prop.setHeld(false); b.prop.launch(V(0, 2, 0), k.pl); } else k.fx.root.remove(b.o); };
    k.onDispose(() => bodies.forEach(drop));
    const goal = V(); let next = 1.2;
    const launch = (b: Body, e: Entity | null, to: Vec3) => {
      b.gone = true; vis.launch(b);
      const from = b.p.clone();
      const boom = (p: Vec3) => { vis.boom(b, p); for (const h of k.aoe(p, 5 + Math.min(2, b.r), 30, { fx: false, kb: 12, up: 8, world: true, destr: 25, proc: false, ab: 'syn.infernoOrbit' })) k.afflict(h, 1.5); k.fx.debris('rubble', p, 8, 10, 0.15, { floor: k.ground(p).y }); };
      if (b.prop) {
        const pr = b.prop, d = to.clone().sub(from), T = Math.max(0.25, d.length() / 45);
        pr.setHeld(false); pr.launch(d.divideScalar(T).setY(d.y + 4.9 * T), k.pl, { amount: k.rt.dmg(20), type: 'fire', source: k.pl, powerId: 'fire', abilityId: 'syn.infernoOrbit', tags: ['thrown', 'proc'] });
        k.follow(pr, (p) => vis.track(b, p), boom);
      } else {
        k.fx.root.remove(b.o);
        k.proj({ from, to, target: e, home: 4, speed: 50, obj: b.o, size: b.r, life: 2, trail: false, quietTrail: true, data: { expire: true }, onHit: (p) => boom(p) });
      }
    };
    k.run((dt, t) => {
      light?.position.copy(k.chest);
      const left = bodies.filter((b) => !b.gone);
      if (!left.length) { k.st.orbitT = 0; light?.release(); return false; }
      for (const b of left) {
        b.a += dt * 2.2;
        goal.set(k.pos.x + Math.cos(b.a) * R0, k.pos.y + 1.8 + Math.sin(t * 2 + b.a * 3) * 0.8, k.pos.z + Math.sin(b.a) * R0);
        b.p.lerp(goal, Math.min(1, dt * (t < 1 ? 4 : 12)));
        b.o.rotation.x += dt * 2; b.o.rotation.z += dt * 1.3;
        for (const e of k.foes(b.p, b.r + 0.8)) { const m = k.of(e); if ((m.orb ?? 0) > k.now) continue; m.orb = k.now + 0.6; k.dmg(e, 14, { kb: 12, up: 5, proc: true }); k.afflict(e); vis.hit(center(e)); }
      }
      if (t > next && t < life) {
        next = t + 1.1; vis.armed(next);
        const foes = k.near(k.pos, 45, 4);
        if (foes.length) { const e = foes[(Math.random() * foes.length) | 0]; launch(left[0], e, center(e)); }
      }
      if (t >= life) {
        const { p, e } = k.aim(60), foes = k.near(p, 20, 8);
        left.forEach((b, i) => { const f = foes[i % Math.max(1, foes.length)] ?? e; launch(b, f, f ? center(f) : p.clone().add(V(rnd(-4, 4), 0, rnd(-4, 4)))); });
        k.st.orbitT = 0; return false;
      }
    });
  } },
});

const primalCataclysm = makeSynergy({
  id: 'primalCataclysm', name: 'Primal Cataclysm', powers: ['fire', 'ice', 'lightning'], icon: 'storm', el: 'fire', req: 8,
  desc: 'Force fire, ice and lightning into one storm over the target. Glacial spires lock the area in ice, lightning hammers down through them, and a fire whirl tears through the middle before the whole storm collapses in a single detonation. Passively, striking one enemy with all three elements in quick succession triggers a localized storm.',
  install(k) {
    k.on('anyHit', ({ e, info }) => {
      const t = info.type; if (t !== 'fire' && t !== 'cold' && t !== 'electric') return;
      const m = k.of(e); m[t] = k.now;
      if (['fire', 'cold', 'electric'].every((x) => k.now - (m[x] ?? -99) < 6) && k.cd('pc', 4)) {
        m.fire = m.cold = m.electric = -99;
        const g = k.ground(e.position);
        k.after(0.05, () => { pocketStorm(k, g); k.aoe(g, 8, 50, { fx: false, kb: 14, up: 10, status: ['stun', 1.5, 1], destr: 30 }); k.sound('lightning.strike', g, 1); });
      }
    });
  },
  ab: { cd: 75, cost: 80, range: 90, anim: 'castUp', cast(k) {
    const r = 22 + k.m * 8, g = k.aimFar(90, r + 10), dur = 6;
    const spot = (f = 1) => { const a = rnd(0, 6.283), d = Math.sqrt(Math.random()) * r * f; return k.ground(V(g.x + Math.cos(a) * d, g.y + 6, g.z + Math.sin(a) * d)); };
    const pick = () => { const f = k.foes(g, r); return f.length && Math.random() < 0.6 ? k.ground(f[(Math.random() * f.length) | 0].position) : spot(); };
    k.weather({ overcast: 0.8, storm: 0.2 }, dur + 2);
    k.sound('syn.primalCataclysm', g, 1); k.sound('thunder', g, 1);
    k.hub.mods.noQuench = true; k.onDispose(() => { k.hub.mods.noQuench = false; });
    const vis = new Cataclysm(k, g, r, dur);
    // Phase 1: ice.
    k.nova(g, r, 30, { el: 'ice', fx: false, dur: 1, h: 5, destr: 30, proc: true, tags: ['ultimate'], each: (e) => k.status(e, 'freeze', 3) });
    k.hub.freeze(g, 14, dur);
    k.sound('ice.ultimate', g, 1);
    // Phase 2: lightning.
    k.every(0.28, 18, (i) => {
      if (i < 3) return;
      const p = pick(); vis.strike(p, i);
      k.sound('lightning.strike', p, 0.8, rnd(0.8, 1.2));
      k.aoe(p, 7, 30, { el: 'elec', fx: false, destr: i % 2 ? 0 : 30, proc: true, tags: ['ultimate'], status: ['stun', 1, 1], kb: 6, up: 6 });
    }, false);
    // Phase 3: fire.
    k.after(2.2, () => {
      vis.ignite(whirl(k, g, 8, 42, dur - 2.2, 25, undefined, true));
      for (let i = 0; i < 5; i++) { const a = (i / 5) * 6.283, d = V(Math.cos(a), 0, Math.sin(a)); vis.front(d, r * 1.1); fireFront(k, g, d, r * 1.1, 3.5, 30, { speed: 18, destr: 25, step: (p, j) => vis.frontStep(p, j) }); }
    });
    // Collapse.
    k.after(dur, () => {
      k.hub.mods.noQuench = false;
      for (const s of k.fx.solids.crystal.list) if (s.p.distanceTo(g) < r * 1.3) s.life = Math.min(s.life, s.t + 0.05);
      k.sound('explosion.huge', g, 1);
      vis.collapse();
      k.aoe(g, r * 1.3, 220, { big: true, fx: false, kb: 30, up: 18, destr: 100, proc: true, tags: ['ultimate'] });
      k.aoe(g, r * 1.3, 60, { el: 'elec', fx: false, destr: 0, proc: true, tags: ['ultimate'] });
      k.aoe(g, r * 1.3, 60, { el: 'ice', fx: false, destr: 0, proc: true, tags: ['ultimate'] });
    });
  } },
});

export const synergies: SynergyDef[] = [thermalShock, phoenixWings, infernoOrbit, primalCataclysm];
