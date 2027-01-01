import * as THREE from 'three';
import type { DamageType, Entity, PowerId, PowerRuntime, SynergyDef, Vec3 } from '@/contracts';
import { ability, center, flat, makeK, svg, type K } from './kit';
import { P, R, D, v3, rnd, clamp01, easeOut, col, randDir } from './vfx/core';
import * as F from './vfx/fx';
import { ENERGY, SHADOW, SOLAR, FROST, DRAIN, type Palette } from './vfx/fx';

const mk = (hex: number, deep: number, accent: number, dark: boolean, ink = 0x0a090d): Palette =>
  ({ core: col(0xffffff, 2), mid: col(hex, dark ? 1 : 1.5), deep: col(deep, dark ? 0.5 : 1), accent: col(accent, 1.4), ink: col(ink), dark, hex });
const VOID = mk(0x8a6ad0, 0x2a1c50, 0xd0b8ff, true, 0x060508);
const DUSK = mk(0xffb070, 0xc04a20, 0x8a70d0, false, 0x08070a);

interface Syn { id: string; name: string; desc: string; powers: PowerId[]; pal: Palette; type: DamageType; icon: string; cd: number; energy: number; range: number; cast: (k: K) => boolean | void; install?: (k: K) => void }
function syn(s: Syn): SynergyDef {
  const get = (rt: PowerRuntime): K => rt.state.k ?? makeK(rt, s.pal, s.type, s.powers[0]);
  const icon = svg(s.icon);
  return {
    id: s.id, name: s.name, description: s.desc, powers: s.powers, icon,
    install: (rt) => { const k = get(rt); s.install?.(k); },
    ability: ability({ id: s.id, name: s.name, description: s.desc, powerId: 'synergy', icon, cooldown: s.cd, energy: s.energy, range: s.range, preferredSlot: 'synergy1', cast: s.cast }, get),
  };
}
const ULT = ['aoe', 'ultimate'];

const voidMaw = syn({
  id: 'syn.voidMaw', name: 'Void Maw', powers: ['shadow', 'gravity'], pal: VOID, type: 'shadow', cd: 40, energy: 50, range: 50,
  desc: 'Open a gravity well wrapped in shadow. It drags in enemies and loose objects while tendrils crush them, then collapses.',
  icon: '<circle cx="12" cy="12" r="3"/><path d="M12 3a9 9 0 0 1 9 9M12 21a9 9 0 0 1-9-9M12 6.5a5.5 5.5 0 0 0-5.5 5.5M12 17.5a5.5 5.5 0 0 0 5.5-5.5"/>',
  cast: (k) => {
    k.pl.faceAim(); k.anim('castForward', 0.8);
    const g = k.aimGround(45), c = g.clone().setY(g.y + 6), r = 16 * k.sc(0.5), dur = 4;
    const o = k.own(() => F.orb(k.fx, c, 0.3, VOID, 1, { trail: false, disc: true, light: true }));
    F.decal(k.fx, D.ink, g, r * 0.8, VOID, dur + 2);
    F.sfx(k.fx, 'shadow.blast', c, 1, 0.5);
    k.fx.debris(g, 40, 3, 0.25, g.y, c);
    for (let i = 0; i < 5; i++) { const a = (i / 5) * 6.283 + rnd(-0.4, 0.4), d = rnd(6, 10); F.tendril(k.fx, g.clone().add(v3(Math.cos(a) * d, 0, Math.sin(a) * d)), 10, rnd(0.3, 0.5), VOID, dur, { toward: c.clone().add(v3(Math.cos(a) * 2, -1, Math.sin(a) * 2)), delay: rnd(0, 0.6) }); }
    const props = k.props(g, r, 6000, true).slice(0, 8); props.forEach((p) => k.hold(p));
    const caught = new Set<Entity>();
    let acc = 0;
    k.loop(dur, (t, dt) => {
      o.setScale(0.3 + 2.6 * easeOut(t / 0.8) * (t > dur - 0.3 ? (dur - t) / 0.3 : 1));
      F.chargeTick(k.fx, c, VOID, 1, 9);
      const spin = (p: Vec3, i: number) => { const a = t * 2.5 + i * 1.3, rr = Math.max(2.5, 7 - t * 1.5); p.lerp(v3(c.x + Math.cos(a) * rr, c.y - 1 + Math.sin(i * 2 + t) * 1.5, c.z + Math.sin(a) * rr), Math.min(1, dt * 3)); };
      let i = 0; for (const e of caught) { spin(e.position, i++); k.place(e); }
      props.forEach((p, j) => { spin(p.position, j + 20); k.place(p); });
      if ((acc += dt) > 0.4) {
        acc = 0;
        for (const e of k.foes(g, r)) {
          if (!caught.has(e) && k.canHold(e) && caught.size < 14) { caught.add(e); k.hold(e); }
          k.hit(e, 9, { type: Math.random() < 0.5 ? 'force' : 'shadow', tags: ULT, id: 'syn.voidMaw' });
        }
        k.heal(2); k.wreck(g, r * 0.5, 20);
      }
    }, (ab) => {
      o.kill(); k.fx.releaseDebris(c, 25);
      for (const e of caught) k.release(e, ab ? undefined : randDir().setY(0.3).multiplyScalar(20));
      for (const p of props) k.release(p, ab ? undefined : flat(p.position.clone().sub(c)).multiplyScalar(25).setY(8));
      if (ab) return;
      F.explosion(k.fx, c, 12, VOID, 1, { ground: true }); F.feel(k.fx, c, 1, VOID, true);
      k.aoe(g, r, 90, { kb: 25, up: 12, dest: 75, tags: ULT, id: 'syn.voidMaw' });
    });
  },
});

const nightfall = syn({
  id: 'syn.nightfall', name: 'Nightfall', powers: ['shadow', 'flight'], pal: SHADOW, type: 'shadow', cd: 35, energy: 45, range: 60,
  desc: 'Soar up on wings of shadow, sweep over the battlefield trailing a blinding pall, then dive into the ground.',
  icon: '<path d="M12 20V8M12 10C9 5 5 4 2 5c2 2 2 4 2 6 2-1 4 0 5 2 1-1 2-1 3-1M12 10c3-5 7-6 10-5-2 2-2 4-2 6-2-1-4 0-5 2-1-1-2-1-3-1"/>',
  cast: (k) => {
    k.pl.faceAim();
    const A = k.pos.clone(), B = k.aimGround(60);
    if (B.distanceTo(A) < 10) B.copy(k.ground(A.clone().addScaledVector(k.fwd(), 25)));
    const dir = flat(B.clone().sub(A)), side = v3(-dir.z, 0, dir.x), T = 2.6;
    k.buff('invulnerable', T + 0.3); k.anim('fly', T, true);
    F.smoke(k.fx, k.chest(), 14, 1.5, SHADOW, 6); F.sfx(k.fx, 'whoosh.large', A, 1, 0.7);
    const path = (u: number) => { const p = A.clone().lerp(B, u < 0.8 ? (u / 0.8) * 0.85 : 0.85 + ((u - 0.8) / 0.2) * 0.15); p.y += u < 0.8 ? 16 * easeOut(u / 0.3) : 16 * (1 - Math.pow((u - 0.8) / 0.2, 2)); return p; };
    const tr = k.fx.trail({ style: R.smoke, c: SHADOW.ink, c2: SHADOW.mid, w: 2.5 }, 1.2);
    let last = 0;
    k.ctx.render.fx.speedLines(0.25); k.on(() => k.ctx.render.fx.speedLines(0));
    k.dash((t) => path(Math.min(1, t / T)).sub(k.pos).multiplyScalar(12), T, (t) => {
      const c = k.chest(); tr.push(c, k.fx.time);
      const flap = Math.sin(t * 9) * 1.5;
      for (const s of [-1, 1]) for (let i = 0; i < 5; i++) {
        const tip = c.clone().addScaledVector(side, s * (9 - i * 1.3)).addScaledVector(dir, -1.5 - i * 1.4).setY(c.y + flap * 1.5 + 1.5 - i * 0.6);
        const mid = c.clone().lerp(tip, 0.45).addScaledVector(dir, 1.5).setY(c.y + 3 + flap);
        const pts = new THREE.QuadraticBezierCurve3(c, mid, tip).getPoints(12);
        k.fx.ribbon(pts, { style: R.smoke, c: SHADOW.ink, c2: SHADOW.mid, w: (u) => 1.8 * (1 - u * 0.6), seed: i + s, scale: 2, scroll: 3 });
        if (i === 0) k.fx.emit({ p: tip, v: dir.clone().multiplyScalar(-4), kind: P.wisp, c: SHADOW.ink, c2: SHADOW.deep, size: 1.2, size1: 2.5, life: 0.9, a: 0.7 });
      }
      if (t - last > 0.25 && t < T * 0.8) {
        last = t; const g = k.ground(k.pos);
        F.cloud(k.fx, g.clone().setY(g.y + 1.5), v3(7, 3, 7), SHADOW, 4, { density: 0.4 });
        F.decal(k.fx, D.ink, g, 7, SHADOW, 6);
        F.beam(k.fx, c, g, 0.8, SHADOW, 0.5, 0.4);
        k.zone(g, 7, 4, 0.5, (fs) => fs.forEach((e) => k.hit(e, 6, { tags: ['aoe', 'dot'], status: ['blind', 1.5], id: 'syn.nightfall' })));
      }
    }, () => {
      tr.alive = false; k.ctx.render.fx.speedLines(0); k.pl.avatar.stop('fly'); k.anim('landHard', 0.8);
      const g = k.ground(k.pos);
      F.explosion(k.fx, g, 13 * k.sc(0.4), SHADOW, 1, { ground: true }); F.feel(k.fx, g, 1, SHADOW, true);
      k.aoe(g, 14 * k.sc(0.4), 110, { kb: 22, up: 14, dest: 70, tags: ULT, status: ['fear', 3], id: 'syn.nightfall' });
      k.shove(g, 16, 25, 10);
    });
    k.after(T + 0.5, () => { tr.alive = false; k.ctx.render.fx.speedLines(0); });
  },
});

const frozenNight = syn({
  id: 'syn.frozenNight', name: 'Frozen Night', powers: ['shadow', 'ice'], pal: FROST, type: 'cold', cd: 35, energy: 45, range: 25,
  desc: 'Breathe out a freezing darkness that rolls across the ground, locks enemies in black ice, then shatters them.',
  icon: '<path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 3 3-3M9 20l3-3 3 3"/>',
  install: (k) => k.onDealt((e, i) => { if (i.type === 'shadow' && k.cd('chill' + e.id, 1)) k.status(e, 'chill', 3, 0.3); }, true),
  cast: (k) => {
    k.anim('castGround', 1);
    const g = k.ground(k.pos), r = 20 * k.sc(0.4), frozen: Entity[] = [];
    F.decal(k.fx, D.frost, g, r * 1.1, FROST, 8);
    F.cloud(k.fx, g.clone().setY(g.y + 1), v3(r * 0.8, 2.5, r * 0.8), FROST, 4, { density: 0.3, albedo: col(0x1c2026), swirl: 0.4 });
    F.sfx(k.fx, 'ice.freeze', g, 1, 0.7);
    k.fx.burst({ p: g.clone().setY(g.y + 1), n: 50, kind: P.smoke, c: col(0x8090a0), c2: F.NONE, flat: true, speed: [r, r * 2], size: 2, grow: 2.5, life: [1.5, 2.5], drag: 2, a: 0.35 });
    for (let i = 0; i < 14; i++) { const a = rnd(0, 6.28), d = rnd(4, r); F.spikes(k.fx, k.ground(g.clone().add(v3(Math.cos(a) * d, 0, Math.sin(a) * d))), rnd(1, 2.2), FROST, 3.5, d / 30); }
    k.loop(0.8, (t) => {
      for (const e of k.foes(g, (r * t) / 0.8 + 2)) if (!frozen.includes(e)) {
        frozen.push(e); k.hit(e, 20, { tags: ULT, status: ['freeze', 3], id: 'syn.frozenNight' });
        F.spikes(k.fx, k.ground(e.position), e.height * 0.9, FROST, 2.6);
      }
    });
    k.after(3, () => {
      F.sfx(k.fx, 'ice.shatter', g, 1, 1); F.feel(k.fx, g, 0.8, FROST, true);
      for (const e of frozen) {
        if (!e.alive) continue; const c = center(e);
        k.fx.burst({ p: c, n: 30, kind: P.spark, c: FROST.core, c2: FROST.mid, speed: [6, 18], size: 0.04, life: [0.4, 0.9], grav: 14, stretch: 1 });
        F.smoke(k.fx, c, 5, 1.2, SHADOW, 5);
        k.hit(e, 90, { type: 'shadow', kb: 10, up: 8, tags: ULT, id: 'syn.frozenNight' }); k.heal(3);
      }
      k.wreck(g, r * 0.7, 45);
    });
  },
});

const eclipse = syn({
  id: 'syn.eclipse', name: 'Eclipse', powers: ['energy', 'shadow'], pal: DUSK, type: 'energy', cd: 60, energy: 60, range: 60,
  desc: 'Raise a black sun over the battlefield. Darkness falls while lances of corona light strike every enemy beneath it, ending in a total flare.',
  icon: '<circle cx="12" cy="12" r="6"/><path d="M12 6a6 6 0 0 0 0 12 4 6 0 0 1 0-12zM12 1v2M12 21v2M1 12h2M21 12h2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M19.8 4.2l-1.4 1.4M5.6 18.4l-1.4 1.4"/>',
  install: (k) => {
    // alternating elements: energy hits leave a shadow burn, shadow hits prime a flare
    const primed = new WeakMap<Entity, string>();
    k.onDealt((e, i) => {
      if (i.type !== 'energy' && i.type !== 'shadow') return;
      const prev = primed.get(e); primed.set(e, i.type);
      if (prev && prev !== i.type && k.cd('ecl', 0.5)) { F.impact(k.fx, center(e), DUSK, 0.8); F.smoke(k.fx, center(e), 3, 0.8, SHADOW, 3); k.hit(e, 10, { type: prev as DamageType, tags: ['proc'] }); }
    }, true);
  },
  cast: (k) => {
    k.pl.faceAim(); k.anim('castUp', 1.5);
    const g = k.aimGround(50), c = g.clone().setY(g.y + 26), r = 24 * k.sc(0.4), dur = 5;
    const fx = k.ctx.render.fx; fx.desaturate(0.35, dur); k.darken(dur, 1);
    F.sfx(k.fx, 'charge', c, 1, 0.4);
    k.own(() => k.fx.shell('flare', { p: c, c: DUSK.mid, c2: DRAIN.mid, s: 4, dur: dur + 0.2, params: [2, 0, 0, 0], fadeIn: 0.1, fadeOut: 0.03,
      update: (m, t, _d, age) => { m.scale.setScalar(4 + 14 * easeOut(age / 1.2)); m.u.uP.value.y = clamp01((t - 0.8) * 5) * 2; } }));
    k.own(() => k.fx.shell('decal', { p: g.clone().setY(g.y + 0.1), c: SHADOW.ink, c2: DUSK.deep, s: r * 1.3, dur: dur + 1, t: 1, params: [D.ink, 0, 0, 0], a: 0.8 }));
    F.cloud(k.fx, g.clone().setY(g.y + 2), v3(r, 5, r), SHADOW, dur, { density: 0.5, swirl: 0.5 });
    for (const e of k.foes(g, r)) k.status(e, 'fear', 2);
    k.after(1, () => k.every(dur - 1.2, 0.22, (i) => {
      const fs = k.foes(g, r), e = fs.length ? fs[i % fs.length] : null;
      const p = e ? center(e) : g.clone().add(v3(rnd(-r, r) * 0.7, 0, rnd(-r, r) * 0.7));
      const an = rnd(3.4, 6.0), rt = v3().crossVectors(c.clone().sub(k.ctx.camera.position).normalize(), v3(0, 1, 0)).normalize();
      F.beam(k.fx, c.clone().addScaledVector(rt, Math.cos(an) * 7.6).add(v3(0, Math.sin(an) * 7.6, 0)), p, 0.7, DUSK, 0.6, 0.35);
      F.explosion(k.fx, p, 3.5, DUSK, 0.3, { quiet: i % 3 !== 0, minor: i % 3 !== 0 });
      k.aoe(p, 4.5, 22, { kb: 6, up: 6, dest: 25, tags: ULT, id: 'syn.eclipse', type: i % 2 ? 'shadow' : 'energy' });
    }));
    k.after(dur, () => {
      F.beam(k.fx, c, g, 4, DUSK, 1, 1);
      F.explosion(k.fx, g, 16, DUSK, 1, { ground: true }); F.explosion(k.fx, g.clone().setY(g.y + 3), 12, SHADOW, 1, { quiet: true });
      fx.flash(0xffe0c0, 0.4, 0.8); F.feel(k.fx, g, 1, DUSK, true);
      k.aoe(g, r, 120, { kb: 28, up: 15, dest: 95, tags: ULT, id: 'syn.eclipse' }); k.shove(g, r, 30, 12);
    });
  },
});

const lightLance = syn({
  id: 'syn.lightspeedLance', name: 'Lightspeed Lance', powers: ['energy', 'speed'], pal: ENERGY, type: 'energy', cd: 25, energy: 40, range: 80,
  desc: 'Become a lance of light and cross the battlefield in an instant. The wake you leave detonates a moment later.',
  icon: '<path d="M3 21 21 3M21 3h-7M21 3v7M4 14l6-6M10 20l6-6"/>',
  install: (k) => k.onMove(['sprint'], () => { if (k.cd('ll', 0.3)) for (const e of k.foes(k.chest(), 3)) { k.hit(e, 6, { kb: 10, up: 3 }); F.impact(k.fx, center(e), ENERGY, 0.5); } }),
  cast: (k) => {
    k.pl.faceAim();
    const A = k.pos.clone(), dir = flat(k.pl.aimRay().dir);
    let L = 60 * k.sc(0.4);
    const wh = k.ctx.world.raycast(k.chest(), dir, L); if (wh) L = Math.max(8, wh.dist - 1.5);
    const B = k.ground(A.clone().addScaledVector(dir, L));
    const a = A.clone().setY(A.y + 1.2), b = B.clone().setY(B.y + 1.2);
    const victims = k.inLine(a, b, 4);
    k.buff('invulnerable', 1); k.ctx.render.fx.slowMo(0.3, 0.6); k.ctx.cam.fovKick(12, 0.6);
    F.sfx(k.fx, 'energy.blast', A, 1, 1.4);
    k.pl.avatar.setVisible(false); k.on(() => k.pl.avatar.setVisible(true));
    F.beam(k.fx, a, b, 1.4, ENERGY, 1, 0.9);
    for (let d = 0; d < L; d += 6) { const p = a.clone().lerp(b, d / L); if (d % 18 === 0) F.distort(k.fx, p, 6, 0, 1, 0.5); F.decal(k.fx, D.scorch, p, 3, ENERGY, 8); }
    for (const e of victims) k.hit(e, 30, { tags: ULT, status: ['stun', 1.5], id: 'syn.lightspeedLance' });
    k.after(0.12, () => { k.blink(B); k.pl.avatar.setVisible(true); k.anim('land', 0.5); F.impact(k.fx, k.chest(), ENERGY, 1); });
    const n = Math.ceil(L / 7);
    for (let i = 0; i <= n; i++) k.after(0.6 + i * 0.05, () => {
      const p = a.clone().lerp(b, i / n);
      F.explosion(k.fx, p, 4.5, ENERGY, 0.2, { quiet: i % 3 !== 0, ground: true, minor: i % 3 !== 0 });
      k.aoe(p, 6, 28, { kb: 18, up: 14, dest: 45, tags: ULT, id: 'syn.lightspeedLance' });
    });
  },
});

const cinderShroud = syn({
  id: 'syn.cinderShroud', name: 'Cinder Shroud', powers: ['shadow', 'fire'], pal: mk(0xff7a30, 0x902008, 0xffc080, true), type: 'fire', cd: 30, energy: 35, range: 12,
  desc: 'Wrap yourself in burning black smoke for eight seconds. Enemies inside choke, burn and feed you their life.',
  icon: '<path d="M12 22c-4 0-7-3-7-7 0-4 4-6 4-11 3 2 4 4 4 6 1-1 2-2 2-4 3 3 4 6 4 9 0 4-3 7-7 7z"/>',
  cast: (k) => {
    k.anim('roar', 0.8); const r = 9 * k.sc(0.4);
    k.own(() => k.fx.shell('vortex', { p: k.pos, c: SHADOW.ink, c2: SOLAR.mid, s: v3(r * 0.8, 7, r * 0.8), dur: 8, params: [0, 1, 0, 0], follow: () => k.pos, spin: 2 }));
    k.every(8, 0.5, () => {
      for (let i = 0; i < 6; i++) { const a = rnd(0, 6.28), p = k.pos.clone().add(v3(Math.cos(a) * r * 0.7, 0.5, Math.sin(a) * r * 0.7));
        k.fx.emit({ p, v: v3(-Math.sin(a) * 5, 3, Math.cos(a) * 5), kind: P.plasma, c: SOLAR.mid, c2: SOLAR.deep, size: 1.2, size1: 2.2, life: 1 });
        F.smoke(k.fx, p, 1, 1.5, SHADOW, 1, 1.5, 3); }
      for (const e of k.foes(k.pos, r)) { k.hit(e, 8, { tags: ['aoe', 'dot'], status: ['burn', 3, 5], id: 'syn.cinderShroud' }); k.heal(0.8); }
      k.wreckSoft(k.pos, r * 0.6, 10);
    });
  },
});

export const synergies: SynergyDef[] = [voidMaw, nightfall, frozenNight, eclipse, lightLance, cinderShroud];
