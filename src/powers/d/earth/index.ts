import * as THREE from 'three';
import type { Entity, GameContext, HeroSocket, Prop } from '@/contracts';
import { definePower, type K, type TalentSpec } from '../core';
import { v3, rnd, TAU, lerp, clamp, flat, yawOf, dirOf, easeOut, easeIn, damp, angleDiff, rockMesh, type V3, type Palette, type Rock } from '../fx';
import { previewLoop } from '../preview';
import { fissure, eruption, raiseWall, sinkhole, upheavalRing, sandBlast, type Wall } from './vfx';

const T = (id: string, name: string, desc: string, on?: (k: K) => void, x: Partial<TalentSpec> = {}): TalentSpec => ({ id, name, desc, on, ...x });
const heat = (k: K): Palette | undefined => k.b.mods.heat;
const around = (c: V3, r: number, a: number) => v3(c.x + Math.cos(a) * r, c.y, c.z + Math.sin(a) * r);

/** Hurl a rock along a ballistic or straight path. */
export function throwRock(k: K, from: V3, to: V3, size: number, dmg: number, o: { speed?: number; arc?: number; home?: Entity | null; splash?: number; onHit?: (p: V3) => void; heat?: Palette } = {}) {
  const r = k.fx.rocks.add(size > 0.5 ? 'boulder' : 'chunk', from, size); const H = o.heat ?? heat(k);
  if (H) { r.glow.set(H.mid); r.glowAmt = 2.5; }
  const sp = o.speed ?? 45; const d = v3().subVectors(to, from); const t = Math.max(0.15, d.length() / sp); const g = o.arc ?? 10;
  const vel = d.multiplyScalar(1 / t); vel.y += 0.5 * g * t;
  const done = k.guard(() => r.kill());
  k.shoot(from, vel, { life: t + 1, grav: g, radius: size + 0.4, home: o.home, turn: 6,
    tick: (p, _v, dt) => { r.pos.copy(p); r.quat.x += dt * 5; r.quat.normalize(); k.fx.dust(p, dt * 25, 0.5, size * 0.6, { life: [0.4, 0.8], alpha: 0.3 }); if (H) { k.fx.flames(p, H, dt * 30, 1, size, { life: [0.2, 0.4], hdr: 1.8 }); k.fx.smoke(p, dt * 12, 0.5, size, { life: [0.8, 1.5], alpha: 0.4 }); } },
    hit: (e) => k.hit(e, dmg, { kb: 8 + size * 6, up: 3, tags: ['projectile'], from }),
    end: (p) => { done(); k.fx.shatter(p, Math.max(0.4, size), H?.mid); if (o.splash) k.aoe(p, o.splash, dmg * 0.6, { kb: 10, up: 6, destr: 10 + size * 15 }); else k.wreck(p, 1.5 + size, 5 + size * 10); k.fx.sound('impact.heavy', p, 0.5, 1.1); o.onHit?.(p); } });
}

export function runFissure(k: K, from: V3, dir: V3, len: number, scale = 1, dmg = 24) {
  const seen = new Set<Entity>(); const m = k.m; const ab = k.ability;
  const impale = k.has('impale'), prison = k.has('swallow');
  fissure(k.fx, from, dir, len, m, { scale, heat: heat(k),
    onStep: (p, i, w) => {
      if (k.disposed) return; k.ability = ab;
      for (const e of k.foes(p, w + 2.5)) {
        if (seen.has(e)) continue; seen.add(e);
        k.hit(e, dmg * scale, { kb: 3, up: 12 + 8 * m, status: ['stun', 0.8 + m] });
        if (impale) { k.mark('impale'); k.fx.spike(e.position, 3 + 3 * m, { hold: 1.5, glow: heat(k)?.mid }); k.hit(e, 12, { status: [['root', 2.5], ['vulnerable', 5, 0.25]] }); }
        if (prison && !k.heavy(e)) { k.mark('swallow'); const y0 = e.position.y; k.hold(e, 1.6, (f) => { e.position.y = y0 - Math.sin(f * Math.PI) * e.height * 0.7; }, () => { e.position.y = y0; k.hit(e, 20, { up: 18 }); k.fx.shatter(e.position, 1); }); }
      }
      for (const pr of k.props(p, w + 2, 4000)) k.fling(pr, v3(rnd(-6, 6), 12 + 10 * m, rnd(-6, 6)), 15);
      if (i % 2 === 0) { k.wreck(p, w + 3, (12 + 50 * m) * scale, dir); k.fx.shake(0.15 + 0.3 * m, 0.2); }
      k.emit('earth.fissureStep', p, w, i);
    },
    onEnd: (p) => {
      if (k.disposed) return; k.ability = ab;
      const r = lerp(3, 13, m) * scale;
      k.aoe(p, r, dmg * scale, { kb: 14, up: 16 + 10 * m, destr: 20 + 60 * m, status: ['stun', 1.5] });
      k.rubble(p, 'concrete', 20 + 40 * m, 14);
      if (m > 0.5) k.fx.screen?.hitStop(0.07);
      if (k.use('aftershock')) for (let i = 1; i <= 3; i++) k.after(i * 0.7, () => { k.fx.quake(p, r * (0.6 + i * 0.25), { heat: heat(k), dust: 0.5 }); k.aoe(p, r * (0.6 + i * 0.25), 8 * scale, { up: 10, kb: 6 }); });
      if (k.use('splinters')) for (let i = 0; i < 8; i++) { const t = scale < 1 && i > 2 ? undefined : k.foes(p, 35)[i]; const a = (i / 8) * TAU; throwRock(k, v3(p.x, p.y + 4, p.z), t ? k.chest(t) : around(p, 18, a), 0.6, 10, { arc: 20, speed: 25, splash: 4 }); }
      k.emit('earth.fissureEnd', p, r);
    } });
  k.fx.sound('earth.quake', from, 0.9);
}

function addWall(k: K, mid: V3, n: V3, len: number, h: number, life: number) {
  const w = raiseWall(k.fx, mid, n, len, h, life, { arc: 0.5, heat: heat(k), spiky: k.has('thorns') });
  (k.s.walls as Wall[]).push(w); const drop = k.guard(() => w.rocks.forEach((r) => r.kill())); k.after(life + 4, drop);
  for (const e of k.lineHit(w.a, w.b, 2.5, 15, { kb: n.clone().multiplyScalar(10).setY(12) })) if (k.use('thorns')) k.hit(e, 15, { status: ['bleed', 4, 4] });
  k.wreck(mid, len * 0.4, 10); k.fx.shake(0.35, 0.4); k.fx.sound('earth.wall', mid, 1);
  return w;
}

/** Surf on a moving slab of earth. */
function startSurf(k: K) {
  const slab = k.fx.rocks.add('slab', k.pos, v3(1.5, 1.2, 1.8)); let on = false, sp = 0, head = 0; const wish = v3();
  k.keep(slab, (r) => r.kill()); slab.scale.setScalar(0.001);
  k.run(() => { const eng = k.p as typeof k.p & { sprinting?: boolean }; if (on && eng.sprinting !== undefined) eng.sprinting = true; });
  const stop = () => { if (!on) return; on = false; slab.scale.setScalar(0.001); k.fx.shatter(k.pos, 0.8); k.emit('earth.surfEnd'); };
  k.rt.onDispose(k.p.addOverride({ id: 'earth.surf', priority: 5, update: (dt, p) => {
    const inp = k.ctx.input; p.wishDir(wish);
    const eng = p as typeof p & { sprinting?: boolean; drive?: unknown; canAct?: boolean };
    if (on && inp.pressed('dodge')) { stop(); k.ctx.kit.perform('dodge'); return false; }
    const go = inp.down('sprint') && wish.lengthSq() > 0.1 && !p.flying && p.controlEnabled !== false && eng.canAct !== false && !eng.drive;
    if (!on) { if (!go || !p.onGround) return false; on = true; sp = 8; head = yawOf(wish); k.mark('surf'); k.fx.dust(p.position, 8, 5, 1); }
    if (!go) { stop(); return false; }
    head += clamp(angleDiff(head, yawOf(wish)), -3 * dt, 3 * dt); sp = damp(sp, k.lv(20, 34), 1.5, dt);
    const d = dirOf(head); const nx = p.position.x + d.x * sp * dt, nz = p.position.z + d.z * sp * dt;
    const probe = v3(nx, p.position.y + 0.6, nz);
    if (k.ctx.world.collide(probe, p.radius + 0.5, p.height)) { if (k.use('plough')) { k.wreck(probe, 5, 40, d); k.fx.shatter(probe, 1.5, undefined, d); } sp *= 0.9; }
    const fl = k.fx.floor(probe.x, probe.z, probe.y + 1.5);
    p.velocity.set(d.x * sp, 0, d.z * sp);
    if (inp.pressed('jump')) { p.velocity.y = 14; p.onGround = false; stop(); return false; }
    p.position.set(probe.x, damp(p.position.y, fl + 0.7, 12, dt), probe.z); if (p.position.y < fl + 0.7) p.position.y = fl + 0.7;
    p.onGround = p.position.y - fl < 1.5; p.yaw = head; p.avatar.setLocomotion('idle', 0);
    slab.pos.set(p.position.x, p.position.y - 0.35, p.position.z); slab.scale.set(1.3, 1.1, 1.7); slab.quat.setFromEuler(new THREE.Euler(0.15, head, 0));
    const g = v3(p.position.x, fl, p.position.z);
    k.fx.dust(g, dt * 30, 5, 0.9, { dir: d.clone().negate(), spread: 0.8 }); k.fx.ejecta(g, dt * 12, 7, 0.6);
    if (k.cd('surfrut', 0.15)) { k.fx.rocks.debris(g, 2, 6, 0.15); k.fx.rocks.erupt(g.clone().addScaledVector(v3(-d.z, 0, d.x), rnd(-1.5, 1.5)), { shape: 'roadslab', width: 0.6, height: 0.7, tilt: 0.8, hold: 1.5 }); }
    k.emit('earth.surf', dt, d, sp);
    return true;
  } }));
}

function armor(k: K, on: boolean) {
  for (const m of (k.s.plates ?? []) as THREE.Object3D[]) m.removeFromParent();
  k.s.plates = [];
  if (!on) return;
  const spots: [HeroSocket, number][] = [['chest', 0.32], ['handL', 0.16], ['handR', 0.16], ['back', 0.34], ['head', 0.17], ['footL', 0.16], ['footR', 0.16]];
  spots.forEach(([s, r], i) => { const sock = k.p.avatar.socket(s); if (!sock) return; const m = rockMesh('boulder', r, i); const ws = sock.getWorldScale(v3()); m.scale.divide(ws); m.userData.noGhost = true; sock.add(m); k.s.plates.push(m); });
}

export const earth = definePower({
  id: 'earth', name: 'Earth Mastery', tagline: 'The ground obeys.', color: '#b08a5a', color2: '#5a4632', damageType: 'physical', icon: 'mountain', baseAbility: '', previewDistance: 22, previewHeight: 5,
  perk: { name: 'Weight of Stone', description: 'Your melee hits land with the weight of rock. Grab with nothing in reach to tear a boulder out of the ground.', enhances: 'throw' },
  enhances: { jump: 'tremor pillar', fissure: 'impale fork aftershock swallow splinters', melee: 'faultKick sling hammer gravelRoll sandKick burrow', passive: 'sense orbit ballast antlion sandstorm', throw: 'gauntlet cage', rampart: 'thorns bulwarkRing avalanche', defense: 'skin rooted mend rebound entomb steadfast colossus', dodge: 'brace dustDevil', sprint: 'surf plough', sinkhole: 'mire crush' },
  description: 'Command soil, stone and the bedrock under the city. Your blows carry the weight of rock, and with an empty hand you tear a boulder from the street to throw.',
  base(k) {
    k.s.walls = [] as Wall[]; k.b.earth ??= {}; const B = k.b.earth; B.k = k; B.fissure = (a: V3, d: V3, l: number, s = 1) => runFissure(k, a, d, l, s);
    k.rt.onDispose(() => { armor(k, false); if (B.k === k) { B.k = undefined; B.fissure = undefined; } });
    k.p.avatar.setAura('earth', 0xb08a5a, 0.15 + k.m * 0.5);
    k.stats((s) => { s.meleeDamage *= 1.3; s.meleeKnockback *= 1.4; s.meleeDestruction = Math.max(s.meleeDestruction, 6 + 14 * k.m); s.maxLiftMass = Math.max(s.maxLiftMass, 400 + 3000 * k.m); s.grabRange = Math.max(s.grabRange, 6); });
    k.post(null, (e) => { const t = e.targets[0]; const c = t ? k.chest(t) : null; if (!c) return; k.fx.rocks.debris(c, 4 + 6 * k.m, 6, 0.07 + 0.05 * k.m, { dir: flat(e.dir).multiplyScalar(0.6) }); k.fx.dust(c, 2, 3, 0.4, { life: [0.5, 1] }); });
    // Empty-handed grab tears a boulder out of the ground.
    k.pre(['grab'], (e) => {
      if (e.prop || e.targets.length || k.ctx.kit.held()) return;
      const at = k.fx.ground(k.pos.clone().addScaledVector(k.fwd(), 2.2)); const size = k.lv(0.55, 1.3) * (k.s.boulder ?? 1);
      const pr = k.spawnRock(v3(at.x, at.y + size, at.z), size); if (!pr) return;
      k.s.own = pr; e.prop = pr; k.fx.quake(at, 1.5 + size, { slabs: 3, quiet: true }); k.fx.sound('earth.crumble', at, 0.7);
    });
    k.post(['throw'], (e) => { if (e.prop && e.prop === k.s.own) { k.emit('earth.boulderThrown', e.prop); trackBoulder(k, e.prop); } });
    // Walls stop attackers and shove enemies back.
    k.run(() => {
      const ws = (k.s.walls as Wall[]).filter((w) => w.alive); k.s.walls = ws;
      for (const w of ws) for (const e of k.foes(w.mid, w.len * 0.6)) {
        const rel = v3().subVectors(e.position, w.mid); const dn = rel.dot(w.n);
        if (Math.abs(dn) < 2 + e.radius && !k.heavy(e)) { e.position.addScaledVector(w.n, (dn >= 0 ? 1 : -1) * (2 + e.radius - Math.abs(dn))); if (k.has('thorns') && k.cd('th' + e.id, 1)) { k.mark('thorns'); k.hit(e, 8, { kb: 6 }); } }
      }
    });
    k.hurt((i) => {
      const src = i.source; if (!src) return;
      for (const w of k.s.walls as Wall[]) {
        const a = v3().subVectors(k.pos, w.mid).dot(w.n), b = v3().subVectors(src.position, w.mid).dot(w.n);
        if (w.alive && a * b < 0 && k.pos.distanceTo(w.mid) < w.len && src.position.distanceTo(w.mid) < 60) { k.fx.shatter(v3(w.mid.x, w.mid.y + w.h * 0.6, w.mid.z), 0.4); k.emit('earth.blocked', src, w); return src.tags.has('boss') ? { ...i, amount: i.amount * 0.5 } : null; }
      }
    });
  },
  abilities: [
    { id: 'fissure', name: 'Fissure', desc: 'Stamp and drive a rupture through the ground ahead of you. Enemies along its path are thrown into the air, and bedrock erupts where it ends.', icon: 'crack', cd: 6, cost: 20, range: 70, slot: 'slot1', anim: 'stomp',
      cast(k) {
        k.p.faceAim(); const d = k.aimDir(); const len = k.lv(16, 70); const from = k.pos.clone().addScaledVector(d, 1.5);
        k.anim('stomp', 0.5); k.fx.quake(from, 1.5 + 2 * k.m, { slabs: 2, dust: 0.3, debris: 8 });
        k.after(0.15, () => { runFissure(k, from, d, len); if (k.use('fork')) for (const s of [-1, 1]) runFissure(k, from, d.clone().applyAxisAngle(v3(0, 1, 0), s * 0.4), len * 0.75, 0.65, 16); });
      } },
    { id: 'rampart', name: 'Rampart', desc: 'Heave a wall of bedrock out of the street. It blocks attacks from the far side and knocks back anything standing on it.', icon: 'wall', cd: 10, cost: 20, range: 25, slot: 'slot2', anim: 'castUp',
      cast(k) {
        k.p.faceAim(); const d = k.aimDir(); const a = k.aim(25).ground; const dist = clamp(a.distanceTo(k.pos), 5, 14);
        const mid = k.fx.ground(k.pos.clone().addScaledVector(d, dist)); const len = k.lv(8, 22), h = k.lv(3, 7);
        k.anim('castUp', 0.6);
        if (k.use('bulwarkRing') && k.foes(k.pos, 10).length >= 3) { for (let i = 0; i < 6; i++) { const n = dirOf((i / 6) * TAU); addWall(k, k.fx.ground(k.pos.clone().addScaledVector(n, 7)), n, 8, h, 8); } return; }
        const w = addWall(k, mid, d, len, h, k.lv(6, 8));
        if (k.use('avalanche')) k.after(1.2, () => { // shove the wall forward as a rolling landslide
          if (!w.alive) return; w.alive = false; const seen = new Set<Entity>(); const start = w.rocks.map((r) => r.pos.clone()); const offs = w.rocks.map((r) => r.quat.clone());
          w.rocks.forEach((r) => (r.drive = undefined)); let pushed = 0;
          k.during(1.4, (dt, f) => { pushed = easeIn(f) * 30 + f * 5; w.rocks.forEach((r, i) => { r.pos.copy(start[i]).addScaledVector(d, pushed); r.quat.copy(offs[i]).multiply(new THREE.Quaternion().setFromAxisAngle(v3(1, 0, 0), pushed * 0.15)); });
            const c = mid.clone().addScaledVector(d, pushed); k.fx.dust(c, dt * 40, 6, h * 0.5, { radius: len * 0.4 });
            const s = v3(-d.z, 0, d.x).multiplyScalar(len / 2); k.lineHit(c.clone().sub(s).setY(c.y + 1), c.clone().add(s).setY(c.y + 1), 3, 35, { kb: d.clone().multiplyScalar(25).setY(8) }, seen);
            if (k.cd('avaW', 0.2)) { k.wreck(c, len * 0.4, 45, d); k.fx.shake(0.3, 0.2); } },
            () => { w.alive = true; w.rocks.forEach((r, i) => { if (i % 2) k.fx.shatter(r.pos, 1); r.kill(); }); w.alive = false; });
        });
      } },
    { id: 'sinkhole', name: 'Sinkhole', desc: 'Churn the ground under your target into a sinking pit of sand and rubble that drags enemies to its centre and holds them.', icon: 'swirl', cd: 14, cost: 30, range: 40, slot: 'slot3', anim: 'castGround',
      cast(k) {
        k.p.faceAim(); k.anim('castGround', 0.7); const c = k.aim(40).ground; const r = k.lv(5, 13), dur = k.lv(4, 6);
        const end = k.guard(sinkhole(k.fx, c, r, dur, heat(k))); k.fx.sound('collapse', c, 0.8, 0.7); k.wreck(c, r, 15 + 30 * k.m);
        k.emit('earth.sinkhole', c, r, dur);
        let tick = 0;
        k.during(dur, (dt) => {
          for (const e of k.foes(c, r * 1.3)) { if (k.heavy(e)) continue; const d = v3().subVectors(c, e.position).setY(0); const l = d.length(); if (l > 0.5) e.position.addScaledVector(d, (Math.min(l, 6 * dt)) / l); }
          for (const p of k.props(c, r, 5000)) { const d = v3().subVectors(c, p.position).setY(0); if (d.length() > 1) p.position.addScaledVector(d.normalize(), 3 * dt); }
          if ((tick -= dt) <= 0) { tick = 0.5; for (const e of k.foes(c, r)) k.hit(e, 5, { tags: ['dot'], status: k.has('mire') ? [['slow', 1, 0.7], ['weaken', 1.5, 0.3]] : ['slow', 1, 0.6] }); if (k.has('mire')) k.mark('mire'); }
        }, () => {
          end();
          if (k.use('crush')) { for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; k.fx.crag(around(c, r * 0.6, a), r * 0.9, { dir: v3(-Math.cos(a), 0.9, -Math.sin(a)), n: 1, hold: 1.5 }); } k.fx.quake(c, r, { heat: heat(k) }); k.aoe(c, r, 45, { up: 4, status: ['stun', 2.5], destr: 40 }); }
          else { k.fx.dust(c, 12, 6, 2); k.aoe(c, r, 10, { status: ['root', 1.5] }); }
        });
      } },
    { id: 'upheaval', name: 'Continental Upheaval', desc: 'Drive both fists into the street and heave up the ground across the whole district. Rings of rupturing earth roll outward and a mountain of bedrock bursts up beneath your target.', icon: 'mountain', cd: 75, cost: 75, range: 60, slot: 'slot4', anim: 'slam',
      cast(k) {
        const c = k.fx.ground(k.pos); const tgt = k.aim(50).ground; if (tgt.distanceTo(c) < 15) tgt.copy(k.fx.ground(c.clone().addScaledVector(k.aimDir(), 22)));
        k.anim('slam', 1); k.buff('invulnerable', 2.5); k.fx.screen?.slowMo(0.4, 0.5); k.fx.shake(0.6, 3);
        k.fx.quake(c, 8, { heat: heat(k) }); k.ctx.city?.alarm(c, 150);
        const R = k.lv(30, 60);
        for (let i = 0; i < 5; i++) k.after(0.3 + i * 0.35, () => { const r = R * (0.25 + i * 0.19); upheavalRing(k.fx, c, r, k.m, heat(k)); k.aoe(c, r, 28, { up: 14, kb: 8, falloff: 0, destr: 50 + i * 8, tags: ['ultimate'], status: ['stun', 1.5] }); k.fx.sound('explosion.large', c, 1, 0.5 + i * 0.05); for (const p of k.props(c, r, 20000)) if (p.position.distanceTo(c) > r - R * 0.2) k.fling(p, v3(rnd(-8, 8), rnd(15, 28), rnd(-8, 8)), 30); });
        for (let i = 0; i < 4; i++) k.after(0.4 + i * 0.1, () => fissure(k.fx, c, dirOf(k.p.yaw + 0.785 + i * 1.5708), R, Math.max(0.6, k.m), { scale: 0.7, finale: false, heat: heat(k) }));
        k.after(2.1, () => {
          eruption(k.fx, tgt, 1, { scale: k.lv(1.1, 1.8), heat: heat(k), onBurst: () => { if (k.disposed) return; k.aoe(tgt, 30, 60, { kb: 30, up: 15, destr: 80, tags: ['ultimate'] }); k.fx.shake(1, 1); } });
          k.aoe(tgt, 24, 110, { up: 35, kb: 15, destr: 100, tags: ['ultimate'] }); k.fx.screen?.hitStop(0.12); k.fx.shake(1, 1.5); k.rubble(tgt, 'concrete', 80, 25);
          k.emit('earth.upheaval', tgt);
        });
      } },
  ],
  branches: [
    { id: 'seismic', name: 'Seismic', desc: 'Split and shake the ground.', icon: 'crack', talents: [
      T('fissureT', 'Fissure', 'Unlocks Fissure: stamp a rupture through the ground ahead of you.', undefined, { grants: 'fissure' }),
      T('tremor', 'Tremor Landing', 'Landing from any height sends a shock through the ground that knocks nearby enemies down.', (k) => k.on('player:landed', (e) => { if (e.speed < 9 || !k.cd('tremor', 0.8)) return; const r = clamp(e.speed * 0.35, 4, 12); k.fx.quake(e.point, r); k.aoe(e.point, r, 8 + e.speed * 0.6, { up: 8, kb: 8, status: ['stun', 1] }); }), { icon: 'down' }),
      T('impale', 'Stone Skewers', 'Spikes of rock spear up under every enemy your Fissure hits, pinning them and leaving them exposed.', undefined, { req: ['fissureT'], icon: 'spike' }),
      T('faultKick', 'Fault Kick', 'Your combo finisher stamps out a short fissure of its own.', (k) => k.post(['finisher'], (e) => { if (k.cd('fk', 3)) runFissure(k, k.pos.clone().addScaledVector(flat(e.dir), 1.5), flat(e.dir), k.lv(8, 18), 0.5, 16); }), { icon: 'foot' }),
      T('fork', 'Forked Fault', 'Fissure splits into three ruptures that fan out across the street.', undefined, { req: ['fissureT'] }),
      T('aftershock', 'Aftershock', 'The ground where Fissure ends keeps heaving, with three more shocks that toss enemies again.', undefined, { req: ['fissureT'], icon: 'wave' }),
      T('sense', 'Seismic Sense', 'Feel footsteps through the ground. Enemies moving near you are betrayed by tremors at their feet and take extra damage from you.', (k) => k.every(1, () => { for (const e of k.foes(k.pos, 40)) if (!e.tags.has('flying')) { k.status(e, 'vulnerable', 1.2, 0.15); k.fx.dust(e.position, 1.5, 2, 0.5, { flat: true }); } }), { icon: 'eye' }),
      T('swallow', 'Swallowed', 'Enemies caught by Fissure drop waist-deep into the crack, are crushed, then spat back out.', undefined, { req: ['fissureT'], icon: 'down' }),
      T('splinters', 'Shrapnel Burst', 'The eruption at the end of Fissure blasts boulders outward at surrounding enemies.', undefined, { req: ['fissureT'], icon: 'boom' }),
      T('upheavalT', 'Continental Upheaval', 'Unlocks Continental Upheaval: heave up the ground across an entire district.', undefined, { grants: 'upheaval', cap: true, icon: 'mountain' }),
    ] },
    { id: 'stone', name: 'Stonework', desc: 'Shape rock with your hands.', icon: 'rock', talents: [
      T('sling', 'Stone Sling', 'Every third punch kicks a stone up from the ground and fires it at the enemy you are aiming at.', (k) => { let n = 0; k.post(['punch', 'kick'], () => { if (++n % 3) return; const t = k.target(35); const from = k.chest().addScaledVector(k.fwd(), 1); throwRock(k, from, t ? k.chest(t) : k.aim(35).point, 0.3 + 0.2 * k.m, 10, { home: t, arc: 2 }); }); }, { icon: 'throw' }),
      T('rampartT', 'Rampart', 'Unlocks Rampart: raise a defensive wall of bedrock.', undefined, { grants: 'rampart', icon: 'wall' }),
      T('gauntlet', 'Quarry Hauler', 'Tear much larger boulders from the street. They burst on impact and crush everything nearby.', (k) => { k.s.boulder = 1.6; k.s.splash = true; k.stats((s) => { s.throwDamage *= 1.5; }); }),
      T('pillar', 'Pillar Launch', 'Jump again in mid-air and a stone pillar punches up beneath you, hurling you skyward.', (k) => { let used = false; k.run(() => { if (k.p.onGround) { used = false; return; } if (!used && !k.p.flying && !k.b.speed?.active && !(k.p as { drive?: unknown }).drive && k.ctx.input.pressed('jump') && k.pos.y - k.fx.floor(k.pos.x, k.pos.z, k.pos.y) > 0.8) { used = true; const g = k.fx.ground(k.pos); const h = k.pos.y - g.y + 1; k.fx.rocks.erupt(g, { shape: 'pillar', height: h + 2, width: 3, tilt: 0, hold: 0.8 }); k.fx.quake(g, 3, { quiet: true }); k.p.velocity.y = 24; k.aoe(g, 4, 10, { up: 12 }); k.fx.sound('impact.heavy', g, 0.7, 0.9); } }); k.p.locomotion.noFallDamage = true; }, { icon: 'up' }),
      T('thorns', 'Jagged Rampart', 'Your walls rise bristling with stone spikes that wound anything touching them.', undefined, { req: ['rampartT'], icon: 'spike' }),
      T('orbit', 'Quarry Guard', 'Keep three stones circling you. When an enemy closes in, one flies out to strike it, and a fresh stone rises to replace it.', (k) => {
        const st = [0, 1, 2].map((i) => ({ r: k.keep(k.fx.rocks.add('chunk', k.pos, 0.28), (r) => r.kill()), i, back: 0 }));
        k.run((_dt, t) => { for (const s of st) { const a = t * 2.2 + (s.i * TAU) / 3; s.r.pos.set(k.pos.x + Math.cos(a) * 1.4, k.pos.y + 1.3 + Math.sin(t * 3 + s.i) * 0.15, k.pos.z + Math.sin(a) * 1.4); s.r.scale.setScalar(t < s.back ? 0.001 : 0.28); if (t >= s.back && k.cd('orbitChk' + s.i, 0.3)) { const e = k.nearest(k.pos, 14); if (e && k.cd('orbit', 0.8)) { s.back = t + 3; throwRock(k, s.r.pos.clone(), k.chest(e), 0.3, 12, { home: e, arc: 0 }); } } } });
      }, { icon: 'shield' }),
      T('cage', 'Stone Cage', 'Grabbing at a distant enemy closes slabs of rock around them, trapping them in place.', (k) => k.pre(['grab'], (e) => { const t = k.target(30, 0.3); if (!t || t.position.distanceTo(k.pos) < 6 || !k.cd('cage', 6)) return; e.cancelled = true; const g = k.fx.ground(t.position); for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; k.fx.rocks.erupt(around(g, t.radius + 0.8, a), { shape: 'crag', height: t.height * 1.5, width: t.height * 1.3, dir: v3(-Math.cos(a) * 0.35, 1, -Math.sin(a) * 0.35), hold: 3.5 }); } k.fx.quake(g, 3); k.hit(t, 15, { status: [['root', 3.5], ['stun', 3.5]] }); k.anim('castGround', 0.5); })),
      T('bulwarkRing', 'Stone Redoubt', 'When you are surrounded, Rampart raises a full ring of walls around you.', undefined, { req: ['rampartT'], icon: 'shield' }),
      T('avalanche', 'Landslide', 'A moment after Rampart rises, shove the whole wall forward as a rolling landslide that flattens what it crosses.', undefined, { req: ['rampartT'], icon: 'dash' }),
      T('hammer', 'Tectonic Hammer', 'Where your thrown boulder lands, or on every fourth finisher, you lever a colossal slab of bedrock upright and slam it down onto the target.', (k) => { let n = 0; const go = (at: V3) => { if (++n % 4 || !k.cd('hammer', 5)) return; k.mark('hammer'); topple(k, at); }; k.post(['finisher', 'sprintAttack'], (e) => go(e.targets[0]?.position.clone() ?? k.aim(20).ground)); k.hook('earth.boulderLanded', (p: V3) => { n = 3; go(p); }); }, { cap: true, icon: 'fist' }),
    ] },
    { id: 'bedrock', name: 'Bedrock', desc: 'Wear the mountain.', icon: 'shield', talents: [
      T('skin', 'Stoneskin', 'A crust of rock hardens over your skin and absorbs part of every hit, chipping off as gravel.', (k) => k.hurt((i) => { k.fx.rocks.debris(k.chest(), 3, 5, 0.06); return { ...i, amount: i.amount * 0.85 }; })),
      T('rooted', 'Rooted', 'Stand still for a second to anchor into the ground. You shrug off far more damage and cannot be knocked back.', (k) => { let t = 0; k.run((dt) => { const was = t > 1; t = k.p.velocity.lengthSq() < 1 && k.p.onGround ? t + dt : 0; if (!was && t > 1) { k.fx.dustRing(k.pos, 2, 8, 0.5); for (let i = 0; i < 5; i++) k.fx.rocks.erupt(around(k.fx.ground(k.pos), 0.9, i * 1.256), { shape: 'chunk', height: 0.35, hold: 1.5 }); } k.s.rooted = t > 1; }); k.hurt((i) => (k.s.rooted ? { ...i, amount: i.amount * 0.75, knockback: undefined } : undefined)); }, { icon: 'foot' }),
      T('mend', 'Earthen Mending', 'While you stand on the ground, packed earth slowly seals your wounds, three times faster on soil or grass.', (k) => { k.every(1, () => { const s = k.ctx.world.surfaceAt(k.pos.x, k.pos.z); if (k.p.onGround && k.p.health < k.p.maxHealth) { k.heal(s === 'dirt' || s === 'grass' ? 0.025 : 0.008); k.fx.dust(k.pos, 2, 1, 0.4, { up: 1.5 }); } }); }, { icon: 'heart' }),
      T('rebound', 'Splinter Guard', 'Attackers who strike you up close are hit by stone shards bursting from your hide.', (k) => k.hurt((i) => { const s = i.source; if (s && s !== k.p && s.position.distanceTo(k.pos) < 6 && k.cd('reb', 0.5)) { k.hit(s, 10, { kb: 10 }); k.fx.shatter(k.chest(s), 0.4); } })),
      T('brace', 'Bulwark Step', 'Dodging throws up a short stone barricade where you stood.', (k) => k.post(['dodge'], (e) => { if (!k.cd('brace', 4)) return; const n = flat(e.dir).negate(); addWall(k, k.fx.ground(e.origin), n, 5, 2.5, 4); }), { icon: 'wall' }),
      T('gravelRoll', 'Gathering Stone', 'Each melee hit packs more rock onto you as a temporary shield.', (k) => k.post(null, (e) => { if (e.targets.length && (k.p.statuses.get('shield')?.magnitude ?? 0) < k.p.maxHealth * 0.25) k.shield(0.02, 6); })),
      T('entomb', 'Entomb', 'When your health drops below a third, the earth folds over you. You are untouchable for three seconds, heal, then burst free.', (k) => k.hurt((i) => { if (k.p.health - i.amount > k.p.maxHealth * 0.33 || !k.cd('entomb', 45)) return; const g = k.fx.ground(k.pos); k.buff('invulnerable', 3); const rs: Rock[] = []; for (let j = 0; j < 7; j++) { const a = (j / 7) * TAU; rs.push(k.fx.rocks.erupt(around(g, 1.6, a), { shape: 'crag', height: 4, width: 4, dir: v3(-Math.cos(a) * 0.5, 1, -Math.sin(a) * 0.5), hold: 3 })); } k.every(0.5, () => k.heal(0.06), 6); k.after(3, () => { rs.forEach((r) => r.kill()); k.fx.quake(g, 9, { spikes: 6 }); k.aoe(g, 10, 40, { kb: 25, up: 10, status: ['stun', 2] }); }); return null; })),
      T('steadfast', 'Immovable', 'Dust and grit scour away what clings to you: slows, roots, burns and chills fall off within a second.', (k) => k.on('status:applied', (e) => { if (e.target === k.p && ['slow', 'root', 'burn', 'chill', 'freeze', 'stun'].includes(e.status.id)) k.after(0.7, () => { k.p.removeStatus(e.status.id); k.fx.dust(k.chest(), 5, 3, 0.5); }); })),
      T('ballast', 'Ballast', 'Enemies you knock into the air have rock clamped to their legs and come down crushing their neighbours.', (k) => k.deal((t, i) => { if ((i.knockback?.y ?? 0) > 9 && !i.tags?.includes('ballast') && k.cd('bal' + t.id, 3)) k.after(0.9, () => { const g = k.fx.ground(t.position); k.fx.quake(g, 3.5, { quiet: true, slabs: 2 }); k.aoe(g, 4, 12, { kb: 6, tags: ['ballast'] }); }); }), { icon: 'down' }),
      T('colossus', 'Mountain Clad', 'Encasing yourself in tonnes of bedrock, you grow to giant size whenever combat starts. Your hide is armoured, your reach is enormous and every step shakes the street.', (k) => {
        let on = false, calm = 0; const set = (v: boolean) => { on = v; armor(k, v); k.p.avatar.setScale(v ? 2.2 : 1); k.fx.quake(k.pos, 6); if (v) { k.shield(0.3, 20); k.anim('roar', 1); } };
        k.rt.onDispose(() => { if (on) k.p.avatar.setScale(1); });
        k.stats((s) => { s.meleeRange *= 1.8; s.meleeDamage *= 1.25; s.meleeDestruction = Math.max(s.meleeDestruction, 40); });
        k.every(0.5, () => { const near = k.foes(k.pos, 30).length > 0; calm = near ? 0 : calm + 0.5; if (near && !on) set(true); else if (on && calm > 6) set(false); if (on && k.p.velocity.lengthSq() > 9) { k.fx.dust(k.pos, 4, 4, 1.2); k.fx.shake(0.12, 0.15); k.aoe(k.pos, 5, 6, { kb: 8, up: 4 }); } });
        k.hurt((i) => (on ? { ...i, amount: i.amount * 0.75, knockback: undefined } : undefined));
        k.post(null, (e) => { if (on) { const p = k.fx.ground(k.pos.clone().addScaledVector(flat(e.dir), 4)); k.fx.quake(p, 5, { quiet: true }); k.aoe(p, 6, 15, { kb: 15, up: 8 }); } });
      }, { cap: true, icon: 'mountain' }),
    ] },
    { id: 'shift', name: 'Shifting Ground', desc: 'Sand, pits and moving earth.', icon: 'swirl', talents: [
      T('sandKick', 'Blinding Sand', 'Your kicks fling a spray of sand that blinds enemies in front of you.', (k) => k.post(['kick'], (e) => { if (!k.cd('sand', 2)) return; const d = flat(e.dir); sandBlast(k.fx, k.chest(), d, 9); k.coneHit(9, 0.6, 4, { status: ['blind', 2.5] }, d); }), { icon: 'wind' }),
      T('surf', 'Earth Surf', 'Hold Sprint to ride a slab of earth that plows along the street.', (k) => startSurf(k), { icon: 'wave' }),
      T('sinkholeT', 'Sinkhole', 'Unlocks Sinkhole: open a churning pit that drags enemies in.', undefined, { grants: 'sinkhole' }),
      T('burrow', 'Burrow Strike', 'A sprint attack, or Dodge while holding Descend, dives you under the surface. You tunnel forward unseen and explode up beneath your target.', (k) => k.pre(['sprintAttack', 'dodge'], (e) => { if (e.move === 'dodge' && !k.ctx.input.down('descend')) return; const t = k.target(30); if (!t || k.driving || !k.cd('burrow', 4)) return; e.cancelled = true; k.p.avatar.setVisible(false); k.buff('invulnerable', 1); k.fx.quake(k.pos, 2.5, { quiet: true }); const show = k.guard(() => k.p.avatar.setVisible(true)); k.dash(k.beside(t, 0.5), 40, { tick: (_a, b) => { k.fx.ejecta(b, 2, 6, 0.7); if (k.cd('bur', 0.06)) k.fx.rocks.erupt(k.fx.ground(b), { shape: 'chunk', height: 0.6, hold: 0.6, tilt: 1 }); }, done: () => { show(); k.anim('uppercut', 0.5); k.fx.quake(k.pos, 6, { spikes: 5 }); k.aoe(k.pos, 6, 30, { up: 20, status: ['stun', 1.2] }); } }); }), { icon: 'down' }),
      T('mire', 'Clinging Mire', 'Enemies stuck in your Sinkhole are caked in mud and deal less damage.', undefined, { req: ['sinkholeT'], icon: 'drop' }),
      T('plough', 'Ploughshare', 'Raise a wedge of rock ahead of your Earth Surf that rams enemies aside and smashes through obstacles.', (k) => k.hook('earth.surf', (_dt: number, d: V3) => { if (!k.cd('plough', 0.15)) return; const p = k.pos.clone().addScaledVector(d, 2.5); for (const e of k.aoe(p, 3.5, 14, { kb: 18, up: 10, destr: 25 })) k.fx.shatter(k.chest(e), 0.4); for (const pr of k.props(p, 4, 5000)) k.fling(pr, d.clone().multiplyScalar(20).setY(12), 20); }), { req: ['surf'] }),
      T('dustDevil', 'Dust Devil', 'Dodging whips the dirt behind you into a roaming dust devil that scours and slows enemies.', (k) => k.post(['dodge'], (e) => { if (!k.cd('devil', 5)) return; const vx = k.fx.vortex(k.fx.ground(e.origin), 2.5, 7, { debris: 10 }); const endV = k.guard(() => vx.end()); let tgt = k.nearest(vx.pos, 30); k.during(5, (dt) => { if (!tgt?.alive) tgt = k.nearest(vx.pos, 30); if (tgt) { const d = v3().subVectors(tgt.position, vx.pos).setY(0); const l = d.length(); if (l > 0.5) vx.pos.addScaledVector(d, Math.min(l, 8 * dt) / l); } if (k.cd('devilHit', 0.5)) k.aoe(vx.pos, 3.5, 5, { status: ['slow', 1, 0.4], destr: 2, up: 2 }); }, endV); }), { icon: 'tornado' }),
      T('crush', 'Closing Jaws', 'When Sinkhole ends, the walls of the pit slam together and crush everything inside.', undefined, { req: ['sinkholeT'] }),
      T('antlion', 'Grasping Earth', 'Enemies that linger near you find the ground clutching their legs, rooting one in place every few seconds.', (k) => k.every(4, () => { const e = k.nearest(k.pos, 18); if (!e || e.tags.has('flying')) return; k.hit(e, 8, { status: ['root', 2.5] }); for (let i = 0; i < 4; i++) { const a = i * 1.57; k.fx.spike(around(e.position, e.radius + 0.3, a), 1.6, { dir: v3(-Math.cos(a) * 0.6, 1, -Math.sin(a) * 0.6), hold: 2.3, cluster: 0 }); } }), { icon: 'hand' }),
      T('sandstorm', 'Haboob', 'In combat you lift the topsoil of whole blocks into a rolling wall of sand around you. Enemies inside are blinded, slowed and worn down, and their missiles fall short.', (k) => {
        let power = 0; const R = 28;
        k.run((dt) => { const fight = k.cd('hbChk', 0.5) ? (k.s.hb = k.foes(k.pos, R).length > 0) : k.s.hb; power = damp(power, fight ? 1 : 0, 1.5, dt); if (power < 0.05) return;
          for (let i = k.fx.n(dt * 40 * power); i > 0; i--) { const a = rnd(0, TAU), r = rnd(6, R); k.fx.s({ x: k.pos.x + Math.cos(a) * r, y: k.pos.y + rnd(0.5, 9), z: k.pos.z + Math.sin(a) * r, vy: rnd(0, 2), life: rnd(1.5, 2.5), size: rnd(2, 4), size1: rnd(5, 8), color: 0x8f7a60, alpha: 0.28 * power, spr: i % 2 ? 'wisp' : 'smoke', floor: k.pos.y }, { x: k.pos.x, z: k.pos.z, w: 0.9 }); } });
        k.every(1, () => { if (power > 0.5) for (const e of k.foes(k.pos, R)) k.hit(e, 7, { tags: ['dot'], status: [['blind', 1.2], ['slow', 1.2, 0.35]] }); });
        k.hurt((i) => (power > 0.5 && i.tags?.includes('projectile') && Math.random() < 0.5 ? null : undefined));
      }, { cap: true, icon: 'tornado' }),
    ] },
  ],
  preview: (ctx, at) => earthPreview(ctx, at),
});

function trackBoulder(k: K, pr: Prop) {
  let t0 = 0; const last = v3().copy(pr.position); let prevSpeed = 0;
  k.run((dt, t) => {
    t0 = t; const sp = pr.position.distanceTo(last) / Math.max(dt, 1e-3); last.copy(pr.position);
    const gone = pr.health <= 0;
    const landed = gone || t > 0.15 && ((prevSpeed > 8 && sp < prevSpeed * 0.4) || k.foes(pr.position, pr.radius + 0.5).length > 0);
    prevSpeed = Math.max(prevSpeed, sp);
    if (landed || t0 > 4) {
      const p = pr.position.clone();
      if (landed) { if (k.s.splash) { k.mark('gauntlet'); k.fx.quake(p, 4 + pr.radius * 2); k.aoe(p, 4 + pr.radius * 2, 25, { kb: 14, up: 8, destr: 35 }); } else k.fx.shatter(p, pr.radius); k.emit('earth.boulderLanded', p); if (!gone) k.ctx.props.remove(pr); }
      return false;
    }
  });
}

/** Lever a giant slab upright beside the target and bring it crashing down. */
function topple(k: K, at: V3) {
  const g = k.fx.ground(at); const d = flat(v3().subVectors(g, k.pos)); const H = 16; const hinge = k.fx.ground(g.clone().addScaledVector(d, H * 0.6));
  const axis = v3(-d.z, 0, d.x); const r = k.fx.rocks.add('crag', hinge, v3(H * 1.3, H, H * 1.3)); const drop = k.guard(() => r.kill());
  if (heat(k)) { r.glow.set(heat(k)!.mid); r.glowAmt = 2; }
  k.fx.quake(hinge, 7); const q = new THREE.Quaternion(), yaw = new THREE.Quaternion().setFromAxisAngle(v3(0, 1, 0), yawOf(d));
  k.during(1.0, (_dt, _f, t) => {
    const rise = easeOut(t / 0.5), fall = easeIn((t - 0.55) / 0.45);
    r.pos.copy(hinge).setY(hinge.y - H * (1 - rise) - 1);
    r.quat.copy(q.setFromAxisAngle(axis, fall * 1.45)).multiply(yaw);
  }, () => { drop(); for (let i = 1; i <= 4; i++) { const p = hinge.clone().addScaledVector(d, (-H * i) / 4.5); k.fx.quake(p, 6, { quiet: i > 1, heat: heat(k) }); k.fx.shatter(p, 2); } k.lineHit(hinge, hinge.clone().addScaledVector(d, -H), 6, 90, { up: 10, kb: 10, status: ['stun', 2.5], tags: ['ultimate'] }); k.wreck(g, 12, 80); k.fx.screen?.hitStop(0.1); });
}

function earthPreview(ctx: GameContext, at: V3) {
  return previewLoop(ctx, at, (fx, c, api) => {
    // Run across the view so the opening reads from the selection camera.
    const across = () => { const v = flat(v3().subVectors(c, ctx.camera.position)); return v3(-v.z, 0, v.x).addScaledVector(v, 0.45).normalize(); };
    api.every(5, (i) => {
      const d = across().multiplyScalar(i % 2 ? -1 : 1);
      fissure(fx, c.clone().addScaledVector(d, -11), d, 18, 0.6, { scale: 0.6, speed: 24, life: 4.5 });
    }, 0.1);
    api.every(5, () => { const v = flat(v3().subVectors(c, ctx.camera.position)); raiseWall(fx, c.clone().addScaledVector(v, 7), v, 12, 4, 2.5, { arc: 0.6 }); }, 1.2);
  });
}
