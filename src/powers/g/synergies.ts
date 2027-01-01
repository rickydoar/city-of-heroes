import type { Entity, PowerId, PowerRuntime, SynergyDef, Vec3 } from '@/contracts';
import { Kit, ability, icon, type Ab } from './core';
import { frostOf, type Frost } from './frost';
import * as E from './vfx/effects';
import { V, UP, rnd, type Ice } from './vfx/fx';

/** Synergies share the ice power's freezing state when it is installed. */
function kitFor(rt: PowerRuntime): Kit {
  if (rt.state.synKit) return rt.state.synKit;
  const k = new Kit(rt, 'ice'); rt.state.synKit = k; k.m = Math.min(1, 0.4 + rt.mastery * 0.8);
  const host = rt.ctx.powers?.runtime?.('ice')?.state.kit as Kit | undefined;
  if (host?.s.frost) k.s.frost = host.s.frost; else frostOf(k);
  return k;
}
const F = (k: Kit): Frost => frostOf(k);
const flat = (v: Vec3) => { const d = V(v.x, 0, v.z); return d.lengthSq() < 1e-6 ? V(0, 0, -1) : d.normalize(); };

function syn(id: string, name: string, other: PowerId, desc: string, ic: string, a: Omit<Ab, 'id' | 'name' | 'desc' | 'icon'>, passive?: (k: Kit) => void): SynergyDef {
  return { id: `syn.${id}`, name, description: desc, powers: ['ice', other], icon: icon(ic), ability: ability('synergy', { id, name, desc, icon: ic, slot: 'synergy1', ...a, ensure: kitFor }), install: (rt) => { const k = kitFor(rt); passive?.(k); } };
}
const VOLT = 0x5c9cff;
function zap(k: Kit, a: Vec3, b: Vec3, w = 0.3) { k.fx.arc(a, b, { w, color: VOLT, life: 0.3 }); k.fx.arc(a, b, { w: w * 0.5, color: VOLT, life: 0.2, jag: 0.2 }); }

const superconductor = syn('superconductor', 'Superconductor', 'lightning',
  'Raise a ring of supercooled ice pylons. Current races between them without resistance, caging and shocking everything inside until the pylons overload and burst.',
  'M12 2l-2 7h4l-2 6M5 22l2-9 2 9M15 22l2-9 2 9M7 15h10',
  { cd: 30, cost: 50, range: 50, anim: 'castGround', cast: (k) => {
    const f = F(k), c = k.aimGround(50), r = k.L(10, 16), n = 6, dur = 6; const tops: Vec3[] = [], pylons: Ice[] = [];
    const g = k.own(E.group());
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, p = k.ground(c.clone().add(V(Math.cos(a) * r, 0, Math.sin(a) * r)));
      const s = k.fx.ice('spire', p, 7, { life: dur + 1, delay: i * 0.07, glow: 1.2, clarity: 0.8, grow: 0.3 }); g.pieces.push(s); pylons.push(s); tops.push(p.clone().setY(p.y + 5.5)); }
    g.decals.push(k.fx.decal(c, r * 1.3, { kind: 'glaze', glow: 0.8, life: dur + 2, grow: 0.8 }));
    f.surface(c, r, dur + 4); k.impact(c, r, 25); k.fx.shake(0.5, 0.5); k.fx.sound('ice.burst', c); k.fx.sound('thunder', c, 0.8);
    const L = k.fx.glow(c.clone().setY(c.y + 5), VOLT, 3, r * 2.5, dur);
    k.every(0.2, dur, (i) => {
      for (let j = 0; j < n; j++) if ((i + j) % 2) zap(k, tops[j], tops[(j + 1) % n], 0.35);
      zap(k, tops[i % n], tops[(i + 3) % n], 0.25);
      pylons.forEach((p, j) => (p.glow = 0.8 + ((i + j) % 3) * 0.6));
      if (L) L.intensity = 2 + Math.random() * 2;
      if (i % 2) return;
      k.fx.sound('lightning.zap', c, 0.6);
      for (const e of k.near(c, r + 2, 10)) { const top = tops[Math.floor(Math.random() * n)]; zap(k, top, k.chest(e), 0.25);
        k.hit(e, 6, { type: 'electric', id: 'syn.superconductor', tags: ['aoe'] }); k.status(e, 'shock', 0.6, 1); if (!k.heavy(e)) k.status(e, 'stun', 0.3, 1); f.add(e, 0.8);
        if (!k.heavy(e) && e.position.distanceTo(c) > r * 0.7) e.applyImpulse(flat(V().subVectors(c, e.position)).multiplyScalar(8)); }
    });
    k.after(dur, () => { g.shatter(1.5); for (const t of tops) { zap(k, t, c.clone().setY(c.y + 2), 0.6); k.fx.glow(t, VOLT, 3, 14, 0.4); }
      E.nova(k.fx, c, r, { glow: 1 }); for (const e of k.aoe(c, r + 4, 60, { type: 'electric', id: 'syn.superconductor', kb: 12, up: 8, destr: 55, tags: ['ultimate', 'aoe'] })) f.shatter(e, 25, 5);
      k.fx.shake(0.7, 0.6); k.fx.sfx?.flash(VOLT, 0.25, 0.3); k.fx.sound('thunder', c); k.fx.sound('ice.shatter', c); });
  } },
  // frozen enemies conduct: electric hits arc onward
  (k) => k.on('entity:damaged', ({ target, info }) => { if (info.source !== k.p || info.type !== 'electric' || k.isProc(info) || !F(k).chilled(target) || !k.cd('cond', 0.4)) return;
    for (const e of k.near(target.position, 12, 3)) if (e !== target) { zap(k, k.chest(target), k.chest(e), 0.2); k.hit(e, 6, { type: 'electric' }); } }));

const permafrost = syn('permafrost', 'Permafrost', 'earth',
  'Freeze the bedrock under a wide area. Slabs of frozen earth and ice heave upward in spreading rings, trapping enemies in the ground before it all fractures.',
  'M2 18h20M4 18l3-8 4 3 3-9 3 8 3 6M6 21h12M12 13v5',
  { cd: 35, cost: 55, range: 50, anim: 'slam', cast: (k) => {
    const f = F(k), c = k.aimGround(45), R = k.L(16, 26), g = k.own(E.group());
    k.fx.shake(0.8, 2); k.fx.sound('earth.quake', c, 1, 0.7); k.fx.sound('ice.burst', c, 1, 0.5);
    g.decals.push(k.fx.decal(c, R * 1.2, { kind: 'glaze', dirt: 0.8, grow: 1.5, life: 12 }));
    f.erupt(c, 12, 40, { g, dirt: 0.45, life: 7, up: 14, destr: 60, id: 'syn.permafrost', n: 5 });
    for (let ring = 1; ring <= 3; ring++) k.after(ring * 0.4, () => {
      const rr = (R * ring) / 3.2, n = 6 + ring * 4;
      for (let i = 0; i < n; i++) { const a = (i / n) * 6.283 + ring, d = V(Math.cos(a), 0, Math.sin(a)), p = k.ground(c.clone().addScaledVector(d, rr * rnd(0.9, 1.1)));
        g.pieces.push(k.fx.ice(i % 3 ? 'slab' : 'block', p, rnd(3, 6) * (1.3 - ring * 0.2), { dirt: 0.5, life: 7, dir: d.clone().multiplyScalar(0.5).setY(1), grow: 0.35, delay: rnd(0, 0.15) }));
        if (i % 4 === 0) { k.ctx.destruction.debris(p, 'dirt', 6, 7); k.fx.mist(p, 2, 2, { kind: 'dust', size: 3, tint: [0.6, 0.55, 0.5], speed: 3 }); } }
      for (const e of k.aoe(c, rr + 3, 22, { type: 'physical', id: 'syn.permafrost', up: 8, destr: 45 })) { f.root(e, 4); f.add(e, 2); }
    });
    f.surface(c, R, 12, { walls: true });
    k.every(1, 5, () => { for (const e of k.dot(c, R, 8, { id: 'syn.permafrost' })) { f.add(e, 1); k.status(e, 'slow', 1.5, 0.6); } }, false);
    k.after(6, () => { g.shatter(1.4); k.fx.shards(c.clone().setY(c.y + 2), 50, 18, 0.9, { kind: 'chunk', spread: R * 0.5, dirt: 0.7, floor: c.y });
      k.aoe(c, R, 45, { type: 'physical', id: 'syn.permafrost', kb: 10, up: 8, destr: 60, tags: ['ultimate', 'aoe'] }); k.fx.shake(0.7, 0.6); k.fx.sound('ice.shatter', c, 1, 0.6); });
  } });

const zeroDash = syn('absoluteZeroDash', 'Absolute Zero Dash', 'speed',
  'Flash between up to eight enemies so fast the air freezes behind you. Each one stops dead, frozen solid. A heartbeat later they all shatter at once.',
  'M3 17l6-10 5 8 7-11M3 21h18M17 4h4v4',
  { cd: 25, cost: 45, range: 45, anim: 'dash', cast: (k) => {
    const f = F(k), first = k.target(45) ?? k.nearest(k.pos, 30);
    const list: Entity[] = []; let cur = first; const seen = new Set<Entity>();
    while (cur && list.length < 8) { list.push(cur); seen.add(cur); cur = k.nearest(cur.position, 25, seen); }
    const stops = list.length ? list.map((e) => e.position) : [0, 1, 2].map((i) => k.ground(k.pos.clone().addScaledVector(flat(k.aimDir()).applyAxisAngle(UP, (i - 1) * 0.5), 15 + i * 8)));
    k.status(k.p, 'invulnerable', 0.4 + stops.length * 0.15); k.fx.sfx?.desaturate(0.5, 1.5); k.fx.sfx?.tint(0xbcd4ec, 0.15, 1.5);
    const step = (i: number) => {
      if (i >= stops.length) {
        k.after(0.9, () => { k.fx.sfx?.hitStop(0.1); k.fx.shake(0.6, 0.4); k.fx.sound('ice.shatter', k.pos, 1, 0.8);
          stops.forEach((p, j) => { const e = list[j]; E.nova(k.fx, p, 5, { life: 2 }); if (e) { if (!f.shatter(e, 55, 5)) k.hit(e, 55, { id: 'syn.absoluteZeroDash', tags: ['ultimate'] }); }
            k.aoe(p, 5, 15, { type: 'kinetic', id: 'syn.absoluteZeroDash', kb: 10, destr: 25 }); }); });
        return;
      }
      const from = k.pos.clone(), tgt = stops[i], d = flat(V().subVectors(tgt, from));
      const to = k.ground(tgt.clone().addScaledVector(d, list.length ? 1.8 : 0)); const len = from.distanceTo(to);
      k.p.yaw = Math.atan2(-d.x, -d.z); k.anim('dash', 0.15); k.fx.sound('whoosh', from, 0.8, 1.4);
      const n = Math.min(14, Math.ceil(len / 1.5));
      for (let j = 0; j < n; j++) { const p = k.ground(from.clone().lerp(to, j / n)); const sg = j % 2 ? 1 : -1;
        k.fx.ice(j % 3 ? 'splinter' : 'blade', p.add(V(-d.z * sg, 0, d.x * sg)), rnd(0.8, 2), { dir: V(d.x - d.z * sg * 0.5, 1, d.z + d.x * sg * 0.5), life: 1.2 + (stops.length - i) * 0.12, end: 'shatter', delay: (j / n) * 0.1, clarity: 0.9 });
        if (j % 3 === 0) k.fx.mist(p.clone().setY(p.y + 1), 0.3, 1.5, { kind: 'wisp', size: 1, speed: 0.5, life: 1.2, alpha: 0.3 }); }
      k.fx.decal(from.clone().lerp(to, 0.5), 1.6, { kind: 'glaze', along: d, stretch: Math.max(1, len / 3), grow: 0.12, life: 6 });
      k.dash(to, 0.1, () => { const e = list[i]; if (e) { k.hit(e, 20, { type: 'kinetic', id: 'syn.absoluteZeroDash', tags: ['melee'] }); f.freeze(e, 4); } k.impact(to, 3, 12, d); k.after(0.03, () => step(i + 1)); });
    };
    step(0);
  } });

const avalanche = syn('avalancheFist', 'Avalanche Fist', 'strength',
  'Pack a boulder of compacted ice around your fist and drive it into the ground. An avalanche of ice and snow rolls down the street, burying everything in its path.',
  'M3 20L10 6l4 6 3-4 4 12zM8 20l3-5 3 5',
  { cd: 30, cost: 50, range: 60, anim: 'slam', cast: (k) => {
    const f = F(k), from = k.ground(k.pos), d = flat(k.aimDir()), side = V(-d.z, 0, d.x), len = k.L(40, 70);
    const fist = k.fx.ice('chunk', k.sock('handR'), 1.2, { life: 0.3, end: 'shatter' }); k.run(() => { if (!fist.alive) return false; k.p.avatar.socketWorld('handR', fist.pos); });
    k.after(0.3, () => {
      E.nova(k.fx, from, 8, { spikes: 8, h: 2 }); k.impact(from, 6, 25); k.fx.shake(0.9, 1.5); k.fx.sound('collapse', from); k.fx.sfx?.hitStop(0.08);
      const hit = new Set<Entity>(); const rocks: { c: Ice; o: number; s: number; z: number }[] = [];
      for (let i = 0; i < 26; i++) { const s = rnd(0.7, 2.8); rocks.push({ c: k.fx.ice('chunk', from, s, { life: 4, frost: 0.6 }), o: rnd(-1, 1), s, z: rnd(-4, 2) }); }
      k.run((dt, t) => {
        const u = t / 2.2, w = 5 + u * 10, c = from.clone().addScaledVector(d, 3 + u * len);
        if (u >= 1) { rocks.forEach((r, i) => (i % 3 ? (r.c.alive = false) : r.c.shatter())); return false; }
        for (const r of rocks) { r.c.pos.copy(c).addScaledVector(side, r.o * w).addScaledVector(d, r.z); r.c.pos.y = k.floor(r.c.pos.x, r.c.pos.z, c.y + 4) + r.s * 0.6 + Math.abs(Math.sin(t * 7 + r.o * 9)) * 1.5; r.c.quat.setFromAxisAngle(side, -t * 6 + r.o * 5); }
        const g = k.ground(c);
        k.fx.mist(g.clone().addScaledVector(side, rnd(-w, w)).setY(g.y + 1.5), 2, 70 * dt, { size: 4.5, speed: 14, dir: d, life: 1.6, alpha: 0.45 });
        if (k.cd('ava', 0.1)) { k.fx.shards(g.clone().setY(g.y + 1), 10, 14, 0.3, { dir: d, spread: w * 0.6 }); k.fx.decal(g, w, { kind: 'snow', grow: 0.3, life: 10 }); }
        if (k.cd('avaD', 0.6)) { k.impact(g, w * 0.7, 30); for (const p of k.ctx.props.query(g, w, 5000).slice(0, 6)) if (!p.held) p.launch(d.clone().multiplyScalar(22).setY(8), k.p, k.info(20)); }
        for (const e of k.foes(g, w)) { if (!k.heavy(e)) e.applyImpulse(d.clone().multiplyScalar(60 * dt * 3).setY(2)); if (!hit.has(e)) { hit.add(e); k.hit(e, 60, { type: 'physical', id: 'syn.avalancheFist', tags: ['ultimate', 'aoe'], kb: 20, up: 8, from }); k.after(0.8, () => f.freeze(e, 3)); } }
      });
    });
  } });

export const synergies: SynergyDef[] = [superconductor, permafrost, zeroDash, avalanche];
