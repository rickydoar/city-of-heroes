import * as THREE from 'three';
import type { Entity, Prop, SynergyDef, Vec3 } from '@/contracts';
import { makeSynergy } from './core/build';
import { K, center } from './core/kit';
import { imbueThrow } from './core/moves';
import { fireFront, whirl } from './fire';
import { D, P, R, V, WHITE, rnd, type Col } from './fx/fx';
import { boulder } from './fx/models';
import { PAL, STEAM, arcs, cataclysm, crystals, explosion, fireSparks, fireball, flames, hitFx, lens, mist, shatter, shockRing, skyBolt, steam, trailFx } from './fx/recipes';

const F = PAL.fire, E = PAL.elec;
const above = (p: Vec3, y: number) => V(p.x, p.y + y, p.z);
const cold = (e: Entity) => e.statuses.has('freeze') || e.statuses.has('chill');
const CLOUD: Col = new THREE.Color(0.13, 0.135, 0.15);

/** Sudden heat on frozen matter: the ice bursts and flashes to steam. */
function thermalBurst(k: K, p: Vec3, r: number, dmg: number, o: { proc?: boolean; destr?: number } = {}) {
  const g = k.ground(p), c = above(g, 1);
  shatter(k.fx, c, 10 + r * 2, 8 + r, 0.08 + r * 0.02, g.y);
  k.fx.at(P.blast, above(g, r * 0.45), { vy: 3, s0: r * 1.3, s1: r * 1.7, life: 1.6 + r * 0.06, a: 1, floor: g.y });
  fireSparks(k.fx, c, 20 + r * 3, 10 + r);
  k.fx.burst(P.wisp, above(g, 1), 8 + r, r * 1.6, { s0: r * 0.3, s1: r * 0.8, life: 2.4, col: STEAM, a: 0.6, drag: 1.8, g: -3, up: 0.4, spread: r * 0.5, delay: 0.35 });
  k.fx.burst(P.smoke, above(g, 1), 4 + r * 0.5, r * 1.4, { s0: r * 0.3, s1: r * 0.8, life: 3, col: STEAM, a: 0.35, drag: 1.8, g: -3, up: 0.6, spread: r * 0.5, delay: 0.5 });
  lens(k.fx, c, r * 2, 0.6, 1.4); shockRing(k.fx, g, 'ice', r * 1.4, 0.7);
  k.fx.light(above(g, 3), F.hex, 4, r * 4, 0.8);
  k.fx.debris('rubble', c, 6 + r, 10, 0.15, { floor: g.y });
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
        k.after(0.05, () => thermalBurst(k, p, 3.5, 22, { proc: true, destr: 12 }));
      }
    });
  },
  ab: { cd: 20, cost: 40, range: 60, anim: 'castTwo', cast(k) {
    const r = 9 + k.m * 5, g = k.aimFar(60, r + 6), src = k.ground(k.pos), d = g.clone().sub(src), dist = d.length();
    k.st.quietT = k.now + 3; k.sound('ice.freeze', g, 1, 0.8);
    if (dist > 3) k.wave(src, d, dist, 1.5, 0, { el: 'ice', speed: 60, gap: 2, destr: 0, step: (p) => { k.fx.decal(D.frost, p, 1.8, 3); crystals(k.fx, p, 0.8, 3, 0.7, 1.2); } });
    const t0 = Math.min(0.6, dist / 60);
    k.after(t0, () => {
      k.hub.freeze(g, r, 4); k.fx.decal(D.frost, g, r * 1.2, 2.5);
      crystals(k.fx, g, r * 0.85, 40, 5, 1.6); mist(k.fx, above(g, 1), r * 0.6, 8); shockRing(k.fx, g, 'ice', r);
      k.sound('ice.burst', g, 1);
      for (const e of k.foes(g, r)) { k.dmg(e, 15, { type: 'cold', proc: true }); k.status(e, 'freeze', 2); }
      k.after(0.6, () => {
        const from = k.muzzle(), to = above(g, 1.5), T = 0.4;
        k.play('castTwo', 0.5); k.sound('fire.cast', from, 1, 0.7);
        k.proj({ from, to, speed: from.distanceTo(to) / T, life: T, noWorld: true, size: 1.8, onHit: () => {
          thermalBurst(k, g, r * 1.15, 80, { proc: true, destr: 55 });
          k.fx.sfx?.hitStop(0.06); k.fx.shake(0.7, 0.6);
          k.zone(g, { r, life: 4, dps: 8, fx: 0, decal: false, status: ['blind', 1.5, 1], tick: (z) => { if (z.t > 0.8) steam(k.fx, above(z.p, 1.5), r * 0.4, 3); } });
        } });
      });
    });
  } },
});

/** Point on a wing: u runs from shoulder (0) to tip (1). */
function wingAt(k: K, s: number, u: number, span: number, out: Vec3) {
  const f = k.fwd(), flap = Math.sin(k.now * 5) * 0.25, w = 0.2 + u * span;
  const lift = Math.sin(u * 2.3) * span * 0.28 + flap * w, back = 0.3 + u * u * span * 0.4;
  return out.set(k.pos.x - f.z * s * w - f.x * back, k.pos.y + 1.3 + lift, k.pos.z + f.x * s * w - f.z * back);
}
const WING = [0, 1].map(() => Array.from({ length: 8 }, () => V()));
function drawWings(k: K, span: number) {
  WING.forEach((pts, i) => {
    pts.forEach((q, j) => wingAt(k, i ? 1 : -1, j / 7, span, q));
    k.fx.strip(pts, (u) => span * (0.24 - u * 0.18), WHITE, (u) => 1.1 - u * 0.5, R.fire);
  });
}
/** Flames streaming off the wings for one frame. Short-lived and carried with the hero so they stay attached. */
function wings(k: K, dt: number, span: number) {
  const f = k.fwd(), v = k.pl.velocity, q = V();
  for (let i = k.fx.n(150 * dt); i > 0; i--) {
    const s = i % 2 ? 1 : -1, u = 0.1 + Math.random() * 0.9;
    wingAt(k, s, u, span, q).addScaledVector(f, -rnd(0, 0.2) * span * (1 - u * 0.6));
    const sz = (0.8 - u * 0.45) * span * rnd(0.13, 0.2), out = 8 + u * 6;
    k.fx.emit(P.streak, q.x, q.y, q.z, { vx: v.x - f.x * 6 - f.z * s * out, vy: v.y - 3, vz: v.z - f.z * 6 + f.x * s * out, s0: sz, s1: sz * 1.15, life: rnd(0.12, 0.22), spin: 0.05, a: 0.85 });
    if (Math.random() < 0.12) k.fx.emit(P.ember, q.x, q.y, q.z, { vx: v.x * 0.7, vy: rnd(-1, 2), vz: v.z * 0.7, s0: 0.05, s1: 0.02, life: 1, col: F.a, a: 8, turb: 1 });
  }
}

const phoenixWings = makeSynergy({
  id: 'phoenixWings', name: 'Phoenix Wings', powers: ['fire', 'flight'], icon: 'wing', el: 'fire',
  desc: 'Spread wings of fire and surge forward on their thrust for three seconds, steering with your aim. Everything you pass burns, and the run ends in a diving blast. Passively, fast flight leaves a burning wake that scorches the ground below.',
  install(k) {
    const wake = () => k.pl.flying && k.pl.velocity.length() >= 18 && k.now >= (k.st.wingT ?? 0);
    k.drawer(() => { if (k.now < (k.st.wingT ?? 0)) drawWings(k, 4); else if (wake()) drawWings(k, 2.5); });
    k.on('frame', ({ dt }) => {
      if (!wake()) return;
      wings(k, dt * 0.5, 2.5);
      if (k.cd('wake', 0.4)) {
        const g = k.ground(k.pos);
        if (k.pos.y - g.y < 40) {
          const from = k.chest, T = 0.5;
          k.proj({ from, to: g, speed: from.distanceTo(g) / T, life: T, noWorld: true, size: 0.4, noShape: true, trail: false, onHit: () => { k.hub.ignite(g, 2.5, 4); k.aoe(g, 4, 10, { fx: 'small', status: ['burn', 3, 3], destr: 4 }); } });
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
    fireSparks(k.fx, k.chest, 30, 14); fireball(k.fx, k.chest.addScaledVector(dir, -1.5), 6, 1.2, 6, 0.6); k.fx.sfx?.speedLines(0.6); k.ctx.cam?.fovKick(10, 1);
    const off = () => k.fx.sfx?.speedLines(0); k.onDispose(off);
    const light = k.fx.light(k.chest, F.hex, 4, 30, dur);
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
        wings(k, dt, 4);
        for (let i = k.fx.n(25 * dt); i > 0; i--) k.fx.at(P.streak, k.chest.addScaledVector(dir, -1.5), { vx: vel.x * 0.9, vy: vel.y * 0.9, vz: vel.z * 0.9, s0: rnd(0.25, 0.4), s1: 0.5, life: 0.3, spin: 0.1, a: 0.6 });
        light?.position.copy(k.chest);
        for (const e of k.foes(k.chest, 7)) if (!hit.has(e)) { hit.add(e); k.dmg(e, 45, { kb: 14, up: 8, dir, tags: ['ultimate'] }); k.afflict(e, 2); hitFx(k.fx, center(e), 'fire', 1.2); }
        if ((acc += dt) > 0.15) {
          acc = 0;
          if (k.count('wingImp', 3)) k.impact(k.chest.addScaledVector(dir, 4), 6, 35, 'fire', dir);
          const g = k.ground(k.pos);
          if (k.pos.y - g.y < 30) { if (Math.random() < 0.4) k.hub.ignite(g, 2, 3); flames(k.fx, above(g, 1), 2, 1.2, 3); for (const e of k.aoe(g, 7, 20, { fx: false, destr: 8 })) k.afflict(e); }
        }
      },
      end: () => {
        off(); k.st.wingT = 0; k.pl.avatar?.stop('flyFast');
        // The blast goes off ahead of the hero so the camera keeps a clear view.
        const ahead = k.pos.clone().addScaledVector(k.fwd(), 16), g = k.ground(ahead), low = k.pos.y - g.y < 18, c = low ? g : above(ahead, -2);
        if (low) k.hub.ignite(g, 6, 5);
        for (const e of k.aoe(c, 18, 80, { fx: false, kb: 20, up: 12, destr: 55, tags: ['ultimate'] })) k.afflict(e, 2);
        explosion(k.fx, above(c, 2), 'fire', 8, low ? g : null, 1);
        if (low) k.nova(g, 14, 20, { dur: 0.6, h: 2, destr: 0 });
        k.fx.sfx?.hitStop(0.06);
      },
    });
  } },
});

/** A chunk of burning debris. */
function ember(k: K, r: number) {
  const o = boulder(k.fx, r);
  o.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) { const mat = (m.material as THREE.MeshStandardMaterial).clone(); mat.color?.multiplyScalar(0.35); mat.emissive?.setRGB(0.9, 0.18, 0.02); mat.emissiveIntensity = 0.6; m.material = mat; } });
  return o;
}

const infernoOrbit = makeSynergy({
  id: 'infernoOrbit', name: 'Inferno Orbit', powers: ['fire', 'telekinesis'], icon: 'vortex', el: 'fire',
  desc: 'Tear loose nearby objects and chunks of street, set them alight and hold them in a ring around you for ten seconds. They burn anyone who comes close, block some incoming fire, and are hurled one by one at enemies. Passively, anything you throw telekinetically flies wreathed in flame and explodes.',
  install(k) {
    imbueThrow(k, 'fire', (p, o) => { k.aoe(p, 5 + Math.min(6, o.radius * 2), 25, { kb: 12, up: 7, world: true, status: ['burn', 4, 4], destr: 20 }); });
    k.guardIn((i) => { if (k.now < (k.st.orbitT ?? 0) && !i.tags?.includes('melee')) { fireSparks(k.fx, k.chest, 12, 8); return 0.5; } });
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
      const r = rnd(0.45, 0.7), o = k.attach(ember(k, r));
      o.position.set(k.pos.x + Math.cos(a) * R0, k.hub.floor(k.pos.x + Math.cos(a) * R0, k.pos.z + Math.sin(a) * R0, k.pos.y + 2), k.pos.z + Math.sin(a) * R0);
      k.fx.debris('rubble', o.position, 5, 6, 0.12, { floor: o.position.y });
      bodies.push({ o, p: o.position, a, r, gone: false });
    }
    k.impact(k.pos, R0, 6, 'force'); shockRing(k.fx, k.ground(k.pos), 'fire', 8);
    const light = k.fx.light(k.chest, F.hex, 4, 25, life);
    const drop = (b: Body) => { if (b.gone) return; b.gone = true; if (b.prop) { b.prop.setHeld(false); b.prop.launch(V(0, 2, 0), k.pl); } else k.fx.root.remove(b.o); };
    k.onDispose(() => bodies.forEach(drop));
    const goal = V(); let next = 1.2;
    const launch = (b: Body, e: Entity | null, to: Vec3) => {
      b.gone = true;
      const from = b.p.clone();
      const boom = (p: Vec3) => { for (const h of k.aoe(p, 5 + Math.min(2, b.r), 30, { kb: 12, up: 8, world: true, destr: 25, proc: false, ab: 'syn.infernoOrbit' })) k.afflict(h, 1.5); k.fx.debris('rubble', p, 10, 10, 0.2, { floor: k.ground(p).y }); };
      if (b.prop) {
        const pr = b.prop, d = to.clone().sub(from), T = Math.max(0.25, d.length() / 45);
        pr.setHeld(false); pr.launch(d.divideScalar(T).setY(d.y + 4.9 * T), k.pl, { amount: k.rt.dmg(20), type: 'fire', source: k.pl, powerId: 'fire', abilityId: 'syn.infernoOrbit', tags: ['thrown', 'proc'] });
        k.follow(pr, (p, dt) => trailFx(k.fx, p, 'fire', 0.8 + Math.min(1.5, b.r) * 0.5, dt), boom);
      } else {
        k.fx.root.remove(b.o);
        k.proj({ from, to, target: e, home: 4, speed: 50, obj: b.o, size: b.r, life: 2, data: { expire: true }, onHit: (p) => boom(p) });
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
        const fs = 1.1 + Math.min(1.2, b.r) * 0.5; trailFx(k.fx, b.p, 'fire', fs, dt * 0.8, V(-Math.sin(b.a) * 10, 4, Math.cos(b.a) * 10));
        if (Math.random() < dt * 14) k.fx.at(P.flame, above(b.p, fs * 0.4), { vy: rnd(2, 4), s0: fs * rnd(0.5, 0.9), s1: fs * 0.6, life: rnd(0.35, 0.6) });
        for (const e of k.foes(b.p, b.r + 0.8)) { const m = k.of(e); if ((m.orb ?? 0) > k.now) continue; m.orb = k.now + 0.6; k.dmg(e, 14, { kb: 12, up: 5, proc: true }); k.afflict(e); hitFx(k.fx, center(e), 'fire', 1.2); }
      }
      if (t > next && t < life) {
        next = t + 1.1;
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
        k.after(0.05, () => { skyBolt(k.fx, g, 0.8); crystals(k.fx, g, 4, 12, 2.5, 2); explosion(k.fx, above(g, 1), 'elec', 5, g); k.aoe(g, 8, 50, { kb: 14, up: 10, status: ['stun', 1.5, 1], destr: 30 }); k.sound('lightning.strike', g, 1); });
      }
    });
  },
  ab: { cd: 75, cost: 80, range: 90, anim: 'castUp', cast(k) {
    const r = 22 + k.m * 8, g = k.aimFar(90, r + 10), top = above(g, 45), dur = 6;
    const spot = (f = 1) => { const a = rnd(0, 6.283), d = Math.sqrt(Math.random()) * r * f; return k.ground(V(g.x + Math.cos(a) * d, g.y + 6, g.z + Math.sin(a) * d)); };
    const pick = () => { const f = k.foes(g, r); return f.length && Math.random() < 0.6 ? k.ground(f[(Math.random() * f.length) | 0].position) : spot(); };
    k.weather({ overcast: 0.8, storm: 0.2 }, dur + 2);
    k.sound('syn.primalCataclysm', g, 1); k.sound('thunder', g, 1);
    k.hub.mods.noQuench = true; k.onDispose(() => { k.hub.mods.noQuench = false; });
    // Storm cell: a slowly turning deck of cloud lit from inside.
    let glow = 0;
    k.run((dt, t) => {
      glow = Math.max(0, glow - dt * 3);
      for (let i = k.fx.n(26 * dt); i > 0; i--) {
        const a = rnd(0, 6.283), d = rnd(0.2, 1.3) * r, c = Math.cos(a), s = Math.sin(a);
        k.fx.emit(P.smoke, top.x + c * d, top.y + rnd(-4, 6), top.z + s * d, { vx: -s * 12, vz: c * 12, s0: r * 0.5, s1: r * 0.8, life: 3, col: CLOUD, a: 0.75, floor: -1e4, heat: glow });
      }
      return t < dur;
    });
    for (let i = 0; i < 18; i++) { const a = rnd(0, 6.283), d = rnd(0, 1.2) * r; k.fx.emit(P.smoke, top.x + Math.cos(a) * d, top.y + rnd(-3, 5), top.z + Math.sin(a) * d, { vx: -Math.sin(a) * 6, vz: Math.cos(a) * 6, s0: r * 0.3, s1: r * 0.8, life: dur + 2, col: CLOUD, a: 0.7, floor: -1e4 }); }
    // Phase 1: ice.
    k.nova(g, r, 30, { el: 'ice', dur: 1, h: 5, destr: 30, proc: true, tags: ['ultimate'], each: (e) => k.status(e, 'freeze', 3) });
    k.fx.decal(D.frost, g, r * 1.2, dur + 3); k.hub.freeze(g, 14, dur); crystals(k.fx, g, r * 0.8, 45, 4.5, dur);
    for (let i = 0; i < 7; i++) { const a = (i / 7) * 6.283, h = rnd(12, 20); k.fx.spike('crystal', V(g.x + Math.cos(a) * r * 0.7, g.y - 1, g.z + Math.sin(a) * r * 0.7), h, h * 0.2, { dir: V(-Math.cos(a) * 0.4, 1, -Math.sin(a) * 0.4), life: dur, grow: 0.6, delay: 0.4 + i * 0.08 }); }
    k.sound('ice.ultimate', g, 1);
    // Phase 2: lightning.
    k.every(0.28, 18, (i) => {
      if (i < 3) return;
      const p = pick(); glow = 1;
      skyBolt(k.fx, p, 1.1, E.a, 48); k.sound('lightning.strike', p, 0.8, rnd(0.8, 1.2));
      k.aoe(p, 7, 30, { el: 'elec', destr: i % 2 ? 0 : 30, proc: true, tags: ['ultimate'], status: ['stun', 1, 1], kb: 6, up: 6 });
      if (i % 3 === 0) { arcs(k.fx, top, 18, 4, E.a, 0.6); k.fx.light(top, E.hex, 6, 90, 0.4); }
    }, false);
    // Phase 3: fire.
    k.after(2.2, () => {
      whirl(k, g, 8, 42, dur - 2.2, 25);
      for (let i = 0; i < 5; i++) { const a = (i / 5) * 6.283; fireFront(k, g, V(Math.cos(a), 0, Math.sin(a)), r * 1.1, 3.5, 30, { speed: 18, destr: 25 }); }
      k.fx.light(above(g, 12), F.hex, 6, 80, dur - 2);
    });
    k.run((dt, t) => {
      if (t > 1) for (let i = k.fx.n(120 * dt); i > 0; i--) { const a = rnd(0, 6.283), d = rnd(0.3, 1) * r; k.fx.emit(P.shard, g.x + Math.cos(a) * d, g.y + rnd(2, 30), g.z + Math.sin(a) * d, { vx: -Math.sin(a) * 25, vy: -14, vz: Math.cos(a) * 25, s0: 0.05, life: 0.8, col: WHITE, a: 1.2, spin: 0.02 }); }
      if (t > dur - 1) for (let i = k.fx.n(80 * dt); i > 0; i--) { const a = rnd(0, 6.283), c = Math.cos(a), s = Math.sin(a); k.fx.emit(P.spark, g.x + c * r, g.y + rnd(1, 15), g.z + s * r, { vx: -c * r * 2, vz: -s * r * 2, s0: 0.06, life: 0.5, col: i % 2 ? F.b : E.b, a: 6 }); }
      return t < dur;
    });
    // Collapse.
    k.after(dur, () => {
      k.hub.mods.noQuench = false;
      for (const s of k.fx.solids.crystal.list) if (s.p.distanceTo(g) < r * 1.3) s.life = Math.min(s.life, s.t + 0.05);
      k.sound('explosion.huge', g, 1);
      cataclysm(k.fx, g, 'elec', r * 0.8);
      shatter(k.fx, above(g, 6), 80, 30, 0.8, g.y);
      steam(k.fx, above(g, 6), r * 0.4, 10);
      k.aoe(g, r * 1.3, 220, { big: true, kb: 30, up: 18, destr: 100, proc: true, tags: ['ultimate'] });
      k.aoe(g, r * 1.3, 60, { el: 'elec', fx: false, destr: 0, proc: true, tags: ['ultimate'] });
      k.aoe(g, r * 1.3, 60, { el: 'ice', fx: false, destr: 0, proc: true, tags: ['ultimate'] });
      lens(k.fx, above(g, 6), 70, 1.5, 2);
    });
  } },
});

export const synergies: SynergyDef[] = [thermalShock, phoenixWings, infernoOrbit, primalCataclysm];
