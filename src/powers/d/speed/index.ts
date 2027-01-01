import type { DamageInfo, Entity, GameContext, Prop } from '@/contracts';
import { definePower, type K, type TalentSpec } from '../core';
import { v3, rnd, TAU, lerp, flat, dirOf, yawOf, easeOut, PAL, type V3, type Palette } from '../fx';
import { SpeedRun, sonicBoom } from './run';
import { previewLoop } from '../preview';

const R = (k: K) => k.s.run as SpeedRun;
const pal = (k: K): Palette => R(k).pal;
const T = (id: string, name: string, desc: string, on?: (k: K) => void, x: Partial<TalentSpec> = {}): TalentSpec => ({ id, name, desc, on, ...x });

/** Blur from one point to another, leaving streaks and afterimages. */
export function zip(k: K, to: V3, p: Palette = PAL.speed) {
  const a = k.chest(); const from = k.pos.clone();
  k.fx.ghost(k.p.avatar.object, { color: p.mid, life: 0.35, alpha: 0.5, hdr: 1.5 });
  const dest = to.clone(); const pr = dest.clone(); pr.y += 0.5; if (k.ctx.world.collide(pr, k.p.radius, Math.max(0.5, k.p.height - 0.5))) { dest.x = pr.x; dest.z = pr.z; }
  dest.y = Math.max(dest.y, k.fx.floor(dest.x, dest.z, dest.y + 1));
  k.p.teleport(dest); k.pos.copy(dest);
  const b = k.chest();
  k.fx.smear(a, b, p, 8 + 8 * k.m, 0.6, 0.4);
  k.fx.line(a, b, { color: p.mid, color2: p.edge, width: 0.5, life: 0.25, hdr: 1, style: 'wind' });
  k.fx.dust(from, 3, 4, 0.5, { life: [0.6, 1.2] });
  k.emit('speed.zip', a, b);
  return from;
}
export function strike(k: K, e: Entity, dmg: number, o: Parameters<K['hit']>[2] = {}, s = 0.7) {
  const c = k.chest(e); const d = flat(v3().subVectors(e.position, k.pos));
  const P = (k.s.run as SpeedRun | undefined)?.pal ?? k.s.pal ?? PAL.speed;
  k.fx.slash(c.clone().addScaledVector(d, -0.6), d, 1.1 + s * 0.5, P);
  if (P === PAL.shadow) k.fx.burst(c, { n: 5, speed: 4, size: 0.6, smoke: true, spr: 'wisp', color: 0x0c0a10, alpha: 0.7, life: 0.8 }); else k.fx.impact(c, P, s, { dir: d, quiet: s < 1.5 });
  return k.hit(e, dmg, { tags: ['melee'], ...o });
}
export function gust(k: K, from: V3, dir: V3, range: number, s = 1) {
  const fx = k.fx;
  fx.burst(from, { n: 16 * s, speed: [range * 1.5, range * 3], dir, spread: 0.35, size: [0.5, 1.1 * s], grow: 3.5, smoke: true, spr: 'wisp', color: 0xb8b0a6, alpha: 0.3, life: [0.4, 0.8], drag: 2.5, stretch: 0.03 });
  fx.burst(from, { n: 20 * s, speed: [range * 2, range * 3.5], dir, spread: 0.4, size: [0.015, 0.03], grow: 1, stretch: 0.06, spr: 'streak', color: 0xfff2e0, hdr: 1.5, alpha: 0.6, life: [0.25, 0.45], drag: 2 });
  for (let i = 1; i <= 3; i++) fx.after(i * 0.05, () => fx.distort('wave', from.clone().addScaledVector(dir, (range * i) / 4), { size: 1, size1: 2 + i * 1.3 * s, life: 0.3, strength: 0.8 }));
  const g = fx.ground(from.clone().addScaledVector(dir, range * 0.4));
  fx.dust(g, 8 * s, range, 0.8 * s, { dir, spread: 0.5, up: 0.1, radius: 2 });
}

export interface CycloneOpts { fire?: Palette; glow?: Palette; dust?: number; steer?: boolean; carry?: boolean; type?: DamageInfo['type']; status?: [string, number, number?]; dmg?: number; /** Replaces the stock vortex visuals. */ vfx?: (at: V3, r: number, h: number, dur: number) => { pos: V3; end(): void } }
export function cyclone(k: K, at: V3, scale = 1, dur = k.lv(4, 7), o: CycloneOpts = {}) {
  const big = k.s.supercell && scale === 1 && !o.dmg ? 1.7 : 1; const r = k.lv(4, 9) * scale * big, h = k.lv(10, 30) * scale * big;
  const vx = o.vfx ? o.vfx(at, r, h, dur) : k.fx.vortex(at, r, h, { glow: o.glow ?? k.b.mods.vortexGlow, fire: o.fire ?? k.b.mods.vortexFire, dust: o.dust ?? k.b.mods.vortexDust, debris: 16 + 30 * k.m });
  const mul = (o.dmg ?? 1);
  const caught = new Map<Entity, { a: number; y: number }>();
  const props = new Map<Prop, number>();
  const release = () => { for (const e of caught.keys()) if (e.alive) e.setHeld(false); caught.clear(); for (const p of props.keys()) if (p.held) p.setHeld(false); props.clear(); };
  const unguard = k.guard(() => { release(); vx.end(); });
  k.emit('speed.cyclone', vx, r, h, dur);
  let tick = 0;
  k.during(dur, (dt, _f, t) => {
    if (o.steer || (k.has('steer') && scale === 1)) { if (!o.steer) k.mark('steer'); const tgt = k.aim(70).ground; const d = v3().subVectors(tgt, vx.pos).setY(0); const l = d.length(); if (l > 1) vx.pos.addScaledVector(d, Math.min(l, 12 * dt) / l); vx.pos.y = k.fx.floor(vx.pos.x, vx.pos.z, vx.pos.y + 3); }
    for (const e of k.foes(vx.pos, r * 1.6)) {
      if (caught.has(e)) continue;
      if (e.tags.has('flying') && k.use('downdraft')) { k.push(e, v3(0, -30 * dt * 10, 0)); }
      if (k.heavy(e) || e.tags.has('braced')) continue;
      const d = v3().subVectors(vx.pos, e.position).setY(0);
      if (d.length() < r) { e.setHeld(true, k.p); caught.set(e, { a: Math.atan2(e.position.z - vx.pos.z, e.position.x - vx.pos.x), y: e.position.y - vx.pos.y }); }
      else k.push(e, d.normalize().multiplyScalar(40 * dt));
    }
    for (const [e, c] of caught) {
      if (!e.alive) { caught.delete(e); continue; }
      c.a += dt * 5; c.y = Math.min(h * 0.55, c.y + dt * 6); const rr = r * (0.35 + (c.y / h));
      e.position.set(vx.pos.x + Math.cos(c.a) * rr, vx.pos.y + c.y, vx.pos.z + Math.sin(c.a) * rr);
    }
    if (o.carry || k.has('shrapnel')) for (const p of k.props(vx.pos, r * 1.5, 3000)) if (props.size < 8 && !props.has(p)) { k.mark('shrapnel'); p.setHeld(true, k.p); props.set(p, rnd(0, TAU)); }
    let i = 0; for (const [p, a0] of props) { const a = a0 + t * 4, y = Math.min(h * 0.5, t * 5) * (0.5 + (i++ % 4) * 0.2); p.position.set(vx.pos.x + Math.cos(a) * r * 0.8, vx.pos.y + 1 + y, vx.pos.z + Math.sin(a) * r * 0.8); }
    tick -= dt;
    if (tick <= 0) { tick = 0.5; const bonus = 1 + props.size * 0.1; for (const e of caught.keys()) k.hit(e, 6 * bonus * scale * mul, { tags: ['dot'], type: o.type, status: o.status }); k.aoe(vx.pos, r, 3 * scale * mul, { destr: k.lv(4, 25) * scale, tags: ['dot'], type: o.type }); }
  }, () => {
    const fling = k.use('fling');
    for (const e of caught.keys()) {
      if (!e.alive) continue; e.setHeld(false);
      const out = flat(v3().subVectors(e.position, vx.pos));
      if (fling) { const tgt = k.aim(80).ground; const d = v3().subVectors(tgt, e.position); const T_ = 0.9; e.applyImpulse(v3(d.x / T_, d.y / T_ + 11, d.z / T_)); k.after(T_, () => { k.hit(e, 30, { status: ['stun', 1.5] }); k.fx.impact(e.position, pal(k), 2); k.wreck(e.position, 4, 20); }); }
      else k.hit(e, 15 * scale * mul, { kb: out.multiplyScalar(14).setY(6), type: o.type });
    }
    caught.clear();
    for (const p of props.keys()) { p.setHeld(false); const tgt = k.nearest(p.position, 40); const d = tgt ? v3().subVectors(k.chest(tgt), p.position).normalize() : flat(v3().subVectors(p.position, vx.pos)); k.fling(p, d.multiplyScalar(40).setY(d.y + 4), 25); }
    props.clear(); unguard();
  });
  return vx;
}

export function rush(k: K, count: number, range: number, dmg: number, done?: (hits: Entity[]) => void, each?: (e: Entity, from: V3) => void, move?: (k: K, to: V3) => V3) {
  const hits: Entity[] = []; let i = 0; let last: Entity | undefined;
  k.buff('invulnerable', count * 0.09 + 0.3);
  const stepFn = () => {
    const pool = k.foes(k.pos, range); if (i >= count || !pool.length) { done?.(hits); return; }
    const fresh = pool.filter((e) => !hits.includes(e)); const e = (fresh[0] ?? pool.find((x) => x !== last) ?? pool[0]); last = e;
    const a = rnd(0, TAU); const from = (move ?? zip)(k, k.beside(e, 1, v3(e.position.x + Math.cos(a), e.position.y, e.position.z + Math.sin(a))), k.s.run?.pal ?? k.s.pal ?? PAL.speed); each?.(e, from);
    k.face(e.position); k.anim(i % 3 === 2 ? 'kick' : i % 2 ? 'punchAlt' : 'punch', 0.15, 3);
    if (move) k.hit(e, dmg, { tags: ['melee'], kb: 3, up: 3, status: ['stun', 0.6] });
    else strike(k, e, dmg, { kb: 3, up: 3, status: ['stun', 0.6] }, 1);
    k.fx.sound('impact.heavy', e.position, 0.4, 1.5);
    hits.push(e); i++; k.after(0.08, stepFn);
  };
  stepFn();
}

export const speed = definePower({
  id: 'speed', name: 'Super Speed', tagline: 'Outrun everything.', color: '#f0a040', color2: '#c8401e', damageType: 'kinetic', icon: 'run', baseAbility: '', previewDistance: 18, previewHeight: 4,
  perk: { name: 'Accelerated', description: 'Hold Sprint to build up to superhuman speed and Dodge to blur aside. Your punches come faster and hit harder with momentum.', enhances: 'sprint' },
  enhances: { jump: 'longJump airStep glide', sprint: 'waterRun wallRun instant wallSide drift mach perimeter ram wake brake metabolism', melee: 'gapClose flurry ricochet launcher drag infiniteMass windKick downdraft', throw: 'fastball', barrage: 'airBarrage', cyclone: 'shrapnel steer fling twins supercell', defense: 'evade deflect lastStep', dodge: 'counter afterimage', overclock: 'deferred', passive: 'secondWind' },
  description: 'Your body moves faster than the eye can follow. Hold Sprint to accelerate far beyond any vehicle, and Dodge becomes a blur. Build momentum to hit harder, whip up winds and cross the city in seconds.',
  base(k) {
    const run = (k.s.run = new SpeedRun(k)); k.b.speed = run; k.s.momentum = 0;
    k.rt.onDispose(() => { if (k.b.speed === run) k.b.speed = undefined; });
    k.p.locomotion.runSpeed *= 1.35; k.p.locomotion.acceleration *= 1.5;
    k.stats((s) => { s.meleeSpeed *= 1.5; s.meleeType = 'kinetic'; s.comboLength += 1; });
    k.p.avatar.setAura('speed', 0xf0a040, 0.2 + k.m * 0.6);
    run.onTick.push((dt, r) => { k.s.momentum = Math.min(1, k.s.momentum + dt * 0.5 * r.frac + dt * 0.1); });
    k.run((dt) => { if (!run.active) k.s.momentum = Math.max(0, k.s.momentum - dt * (k.s.keep ?? 0.25)); });
    // Dodge becomes a blur step.
    k.pre(['dodge'], (e) => {
      if (k.driving) return; e.cancelled = true;
      const d = e.dir && e.dir.lengthSq() > 0.01 ? flat(e.dir) : k.fwd(); const from = k.pos.clone(); const len = k.lv(9, 16);
      k.fx.ghost(k.p.avatar.object, { color: pal(k).mid, life: 0.4, alpha: 0.5, hdr: 1.5 });
      k.emit('speed.dodgeStart'); k.s.iframes = k.now + 0.3; k.fx.fov(6, 0.25); k.fx.sound('speed.dash', from, 0.6, 1.2);
      k.dash(from.clone().addScaledVector(d, len), 90, { done: () => { k.fx.smear(from.clone().setY(from.y + 1), k.chest(), pal(k), 8, 0.5); k.fx.dust(k.pos, 4, 4, 0.5); k.emit('speed.dodge', from, k.pos.clone()); } });
    });
    k.hurt((i) => { if (k.now < (k.s.iframes ?? 0)) { k.emit('speed.evaded', i); return null; } });
    k.pre(null, (e) => { e.damage.amount *= 1.15 + k.s.momentum * 0.6; });
    k.post(null, (e) => {
      const c = e.targets[0] ? k.chest(e.targets[0]) : k.chest().addScaledVector(flat(e.dir), 1.3);
      k.fx.smear(k.chest(), c, pal(k), 3, 0.25, 0.15);
      if (e.targets[0]) { k.fx.sparks(c, pal(k), 6 + 10 * k.m, 10, { dir: flat(e.dir), spread: 0.7 }); k.fx.distort('wave', c, { size: 0.3, size1: 1.4 + k.m, life: 0.2, strength: 0.5 }); }
    });
  },
  abilities: [
    { id: 'barrage', name: 'Hundred Punches', desc: 'Throw a storm of punches so fast your arms blur, battering everything in front of you and finishing with a blow that blasts them away.', icon: 'fist', cd: 7, cost: 20, range: 6, slot: 'slot1', anim: 'punch',
      cast(k) {
        k.p.faceAim(); k.fx.sound('speed.flurry', k.pos); const n = Math.round(k.lv(10, 28)); const dir = k.aimDir(); let i = 0;
        const reach = k.use('airBarrage') ? 22 : 4.5;
        k.every(0.05, () => {
          i++; const from = k.chest().add(v3(rnd(-0.5, 0.5), rnd(-0.4, 0.4), rnd(-0.5, 0.5)));
          const to = from.clone().addScaledVector(dir, reach * rnd(0.6, 1)).add(v3(rnd(-1, 1), rnd(-0.6, 0.6), rnd(-1, 1)).multiplyScalar(reach * 0.15));
          k.fx.line(from, to, { color: pal(k).core, color2: pal(k).edge, width: 0.1, life: 0.12, hdr: 1.6 });
          k.fx.p({ x: to.x, y: to.y, z: to.z, size: 0.25, size1: 0.6, life: 0.1, color: pal(k).mid, hdr: 1.2 });
          if (i % 3 === 0) { k.anim(i % 2 ? 'punch' : 'punchAlt', 0.12, 4); k.fx.ghost(k.p.avatar.object, { color: pal(k).mid, life: 0.15, alpha: 0.4, at: k.pos.clone().add(v3(rnd(-0.6, 0.6), 0, rnd(-0.6, 0.6))) }); k.fx.sound('whoosh', from, 0.3, 2); }
          if (i % 2 === 0) { for (const e of k.coneHit(reach + 1, 0.6, 3.2, { kb: 1, status: ['stun', 0.3], tags: ['melee'] }, dir)) k.fx.sparks(k.chest(e), pal(k), 5, 10, { dir }); k.fx.shake(0.08, 0.08); }
          if (reach > 10 && i % 4 === 0) k.fx.distort('wave', to, { size: 0.5, size1: 3, life: 0.25 });
          if (i === n) {
            const end = k.chest().addScaledVector(dir, Math.min(reach, 8));
            k.anim('kick', 0.4, 1.5); k.coneHit(reach + 4, 0.7, 22, { kb: 26, up: 8, tags: ['melee'] }, dir);
            k.fx.impact(end, pal(k), 2 + k.m * 2, { dir }); gust(k, k.chest(), dir, reach + 8, 1 + k.m); k.wreck(end, 4 + k.m * 4, 10 + 25 * k.m, dir);
            k.fx.screen?.hitStop(0.06); k.emit('speed.barrageEnd', end, dir);
          }
        }, n);
      } },
    { id: 'cyclone', name: 'Cyclone', desc: 'Sprint in tight circles around the target area until the air itself becomes a tornado that lifts enemies off the ground.', icon: 'tornado', cd: 14, cost: 30, range: 40, slot: 'slot2',
      cast(k) {
        const c = k.aim(40).ground; const home = k.pos.clone(); const r = k.lv(4, 9);
        k.buff('invulnerable', 0.8);
        let vx: ReturnType<typeof cyclone> | null = null;
        k.drive((_dt, t) => {
          const a = t * 22; const prev = k.chest();
          k.pos.set(c.x + Math.cos(a) * r * 0.7, c.y, c.z + Math.sin(a) * r * 0.7); k.pos.y = k.fx.floor(k.pos.x, k.pos.z, c.y + 3); k.p.yaw = yawOf(v3(-Math.sin(a), 0, Math.cos(a)));
          k.p.avatar.setLocomotion('sprint', 60);
          if (t > 0.03) k.fx.smear(prev, k.chest(), pal(k), 4, 0.5, 0.3);
          if (!vx && t > 0.25) { vx = cyclone(k, c); k.fx.sound('whoosh', c, 1, 0.5); if (k.use('twins')) for (const s of [-1, 1]) { const o = c.clone().add(v3(Math.cos(k.p.yaw) * s * r * 2.2, 0, -Math.sin(k.p.yaw) * s * r * 2.2)); cyclone(k, k.fx.ground(o), 0.6, 5); } }
          return t < 0.7;
        }, () => { if (!vx) cyclone(k, c); zip(k, home, pal(k)); k.face(c); });
      } },
    { id: 'overclock', name: 'Accelerated Perception', desc: 'Push your reflexes so far that the world seems to crawl. For a few seconds every enemy around you moves and attacks at a fraction of their speed.', icon: 'eye', cd: 24, cost: 35, slot: 'slot3', anim: 'powerUp',
      cast(k) {
        const dur = k.lv(4, 7), r = k.lv(30, 70); k.s.slowUntil = k.now + dur;
        k.fx.screen?.desaturate(0.6, dur); k.fx.screen?.tint(0x8aa0c0, 0.25, dur); k.fx.screen?.slowMo(0.3, 0.4);
        k.fx.wave(k.chest(), 25, 0.8, 1.4); k.fx.sound('charge', k.pos, 0.8, 0.5);
        k.ctx.events.emitAny('powers:timeDilation', { center: k.pos.clone(), radius: r, scale: 0.15, duration: dur, source: k.p });
        k.buff('haste', dur, 0.5);
        const stored = new Map<Entity, number>(); k.s.stored = stored;
        k.every(0.25, () => { for (const e of k.foes(k.pos, r)) { k.status(e, 'slow', 0.4, 0.85); k.status(e, 'weaken', 0.4, 0.5); } }, Math.floor(dur * 4));
        k.during(dur, (dt) => { if (k.cd('slowghost', 0.12) && k.p.velocity.lengthSq() > 9) k.fx.ghost(k.p.avatar.object, { color: 0xaabbcc, life: 0.6, alpha: 0.3, hdr: 1 }); k.fx.burst(k.chest(), { n: dt * 20, radius: 12, speed: 0.2, size: 0.04, grow: 1, life: 1.5, color: 0xdde6f0, hdr: 2 }); },
          () => { k.s.stored = null; k.emit('speed.slowEnd', stored); k.fx.wave(k.chest(), 15, 0.5); });
      } },
    { id: 'flashRush', name: 'Everywhere at Once', desc: 'Run between every enemy in a wide area faster than sight, striking each many times. When you stop, all the blows land together in one thunderclap.', icon: 'chain', cd: 60, cost: 70, range: 60, slot: 'slot4',
      cast(k) {
        const range = k.lv(35, 70); if (!k.foes(k.pos, range).length) return false;
        const home = k.pos.clone(); k.fx.screen?.desaturate(0.5, 2.5); k.fx.screen?.slowMo(0.5, 1.5);
        rush(k, Math.round(k.lv(14, 30)), range, 9, (hits) => {
          zip(k, home, pal(k)); k.anim('powerUp', 0.8);
          k.after(0.35, () => {
            sonicBoom(k, k.chest(), k.fwd(), 2.5, pal(k)); k.fx.screen?.hitStop(0.12); k.fx.screen?.flash(0xfff0dd, 0.3, 0.4);
            for (const e of new Set(hits)) { const n = hits.filter((h) => h === e).length; k.fx.impact(k.chest(e), pal(k), 3, { quiet: true }); k.hit(e, 50 + n * 8, { kb: 20, up: 16, tags: ['ultimate'], status: ['stun', 2] }); k.wreck(e.position, 8, 45); }
            k.fx.shake(1, 1); k.emit('speed.rushEnd', home);
          });
        });
      } },
  ],
  branches: [
    { id: 'velocity', name: 'Velocity', desc: 'Run where nothing else can.', icon: 'run', talents: [
      T('longJump', 'Running Leap', 'Jumping at full sprint launches you in a long, soaring arc across streets and rooftops.', (k) => { R(k).flags.longJump = true; k.p.locomotion.noFallDamage = true; R(k).onJump.push(() => { k.mark('longJump'); k.fx.wave(k.chest(), 4, 0.4); }); }, { icon: 'up' }),
      T('waterRun', 'Surface Tension', 'At sprinting speed your feet strike water faster than it gives way, so you can run across the bay.', (k) => { R(k).flags.water = true; }, { icon: 'drop' }),
      T('wallRun', 'Vertical Sprint', 'Sprint straight at a building to run up its face and vault onto the roof. Jump to kick off.', (k) => { R(k).flags.wall = true; }, { icon: 'wall' }),
      T('instant', 'Explosive Start', 'Dig in and explode off the line, reaching most of your top speed in the first stride.', (k) => { R(k).flags.instant = true; R(k).onStart.push(() => { k.mark('instant'); k.fx.impact(k.chest(), pal(k), 1.5, { dir: dirOf(R(k).heading).negate() }); k.aoe(k.pos, 5, 8, { kb: 10, up: 4 }); }); }),
      T('wallSide', 'Wall Ride', 'Sprint at a wall from a shallow angle to run along it sideways. Jump to spring away.', (k) => { R(k).flags.wallSide = true; }),
      T('airStep', 'Air Step', 'In mid-sprint, a kick fast enough to compress the air under your foot gives you a second burst forward. Two bursts per jump.', (k) => { R(k).flags.airDash = 2; }, { icon: 'dash' }),
      T('drift', 'Hairpin Turn', 'Carve through sharp corners and reverse direction without losing any speed.', (k) => { R(k).flags.drift = true; R(k).onTick.push((dt, r) => { if (Math.abs(r.turn) > 0.5 || r.pivoted) { r.pivoted = false; k.mark('drift'); k.fx.sparks(k.pos, pal(k), dt * 60, 9, { up: 0.5 }); } }); }),
      T('glide', 'Terminal Glide', 'Hold Jump while falling from a sprint to spread out against the rushing air and glide.', (k) => { R(k).flags.glide = true; }),
      T('mach', 'Mach Two', 'Train your stride until your top speed climbs far higher, and crossing the sound barrier scatters enemies and traffic around you.', (k) => { R(k).flags.topBonus = 35; R(k).onBoom.push(() => { k.mark('mach'); k.aoe(k.pos, 16, 25, { kb: 22, up: 8, destr: 20 }); for (const p of k.props(k.pos, 16, 3000)) k.fling(p, flat(v3().subVectors(p.position, k.pos)).multiplyScalar(18).setY(10), 20); }); }, { icon: 'boom' }),
      T('perimeter', 'Lap of the City', 'Sustain top speed for three seconds and you circle back through every enemy near your path in an instant, striking each one. Recharges over 12 seconds.', (k) => {
        let t = 0; R(k).onTick.push((dt, r) => { t = r.frac > 0.85 ? t + dt : 0; if (t > 3 && k.foes(k.pos, 80).length && k.cd('lap', 12)) { k.mark('perimeter'); t = 0; const home = k.pos.clone(); r.release(true); rush(k, 12, 80, 25, () => { zip(k, home, pal(k)); sonicBoom(k, k.chest(), k.fwd(), 2, pal(k)); k.aoe(k.pos, 20, 30, { kb: 20, up: 10 }); }); } });
      }, { cap: true, icon: 'swirl' }),
    ] },
    { id: 'blitz', name: 'Blitz', desc: 'Fists and feet driven by momentum.', icon: 'fist', talents: [
      T('gapClose', 'Closing Speed', 'Attacking an enemy up to 20 m away carries you to them in a blink before the punch lands.', (k) => k.pre(null, (e) => { if (e.targets.length || k.driving) return; const t = k.target(20, 0.5); if (t && t.position.distanceTo(k.pos) > 3) { zip(k, k.beside(t), pal(k)); k.face(t.position); e.targets.push(t); e.origin.copy(k.pos); } }), { icon: 'dash' }),
      T('flurry', 'Flurry', 'Each punch is followed by two more jabs too quick to see.', (k) => k.post(['punch'], (e) => { const t = e.targets[0]; if (!t) return; for (let i = 1; i <= 2; i++) k.after(i * 0.07, () => strike(k, t, 3.5, { kb: 0.5 }, 0.4)); })),
      T('barrageT', 'Hundred Punches', 'Unlocks Hundred Punches: a blinding barrage finished by a launching blow.', undefined, { grants: 'barrage' }),
      T('ram', 'Battering Ram', 'Sprint through enemies to bowl them over. Heavier impacts at higher speed.', (k) => { const seen = new Map<Entity, number>(); R(k).onTick.push((_dt, r) => { if (r.speed < 20) return; for (const e of k.foes(k.chest(), 1.8)) { if ((seen.get(e) ?? 0) > k.now) continue; seen.set(e, k.now + 1); k.mark('ram'); k.hit(e, 10 + 20 * r.frac, { kb: 18, up: 10, from: k.pos.clone().addScaledVector(dirOf(r.heading), -2) }); k.fx.impact(k.chest(e), pal(k), 1.5); } }); }),
      T('ricochet', 'Ricochet Combo', 'Your combo finisher bounces you on to strike up to three more nearby enemies.', (k) => k.post(['finisher'], (e) => { if (!k.cd('rico', 1.5)) return; const seen = new Set(e.targets); for (let i = 0; i < 3; i++) k.after(0.1 + i * 0.1, () => { const t = k.nearest(k.pos, 15, seen); if (!t) return; seen.add(t); zip(k, k.beside(t), pal(k)); k.face(t.position); k.anim('kick', 0.2, 2.5); strike(k, t, 12, { kb: 10, up: 5 }, 1.2); }); }), { icon: 'chain' }),
      T('fastball', 'Fastball', 'Whip your arm through a throw at super speed. Thrown objects fly like railgun slugs and punch through everything on their line.', (k) => { k.stats((s) => { s.throwSpeed *= 2.5; s.throwDamage *= 1.5; }); k.post(['throw'], (e) => { const a = e.origin.clone(); const d = e.dir.clone().normalize(); const b = a.clone().addScaledVector(d, 60); k.fx.smear(a, b, pal(k), 10, 0.4, 0.5); k.fx.wave(a.clone().addScaledVector(d, 2), 4, 0.3); for (const t of k.lineHit(a, b, 1.5, 20, { kb: d.clone().multiplyScalar(20), tags: ['projectile'] })) k.fx.impact(k.chest(t), pal(k), 1.2, { quiet: true }); }); }, { icon: 'throw' }),
      T('airBarrage', 'Piston Gust', 'Hundred Punches now drives columns of compressed air ahead of your fists, hitting enemies far down the street.', undefined, { icon: 'wind', req: ['barrageT'] }),
      T('launcher', 'Juggle', 'Kicks pop enemies into the air, and you chase them up with a mid-air combo before spiking them down.', (k) => k.post(['kick'], (e) => { const t = e.targets[0]; if (!t || k.heavy(t) || !k.cd('juggle', 3)) return; const base = t.position.clone(); k.hold(t, 0.7, (f) => { t.position.y = base.y + Math.sin(f * Math.PI * 0.5) * 6; }, () => { k.hit(t, 20, { kb: v3(0, -40, 0), status: ['stun', 1.2] }); k.after(0.15, () => { k.fx.quake(base, 4); k.aoe(base, 5, 10, { kb: 8, up: 5 }); }); }); for (let i = 1; i <= 3; i++) k.after(i * 0.17, () => { if (!t.alive) return; zip(k, k.beside(t), pal(k)); k.face(t.position); k.anim('punch', 0.15, 3); strike(k, t, 5, {}, 0.8); }); }), { icon: 'up' }),
      T('drag', 'Abduction Run', 'Sprint-attack an enemy to seize them, drag them along the asphalt and hurl them ahead.', (k) => k.post(['sprintAttack'], (e) => { const t = e.targets[0] ?? k.target(8); if (!t || k.heavy(t)) return; const d = k.aimDir(); const to = k.pos.clone().addScaledVector(d, 25); k.hold(t, 0.45, () => { t.position.copy(k.pos).addScaledVector(d, 1.5); k.fx.sparks(t.position, pal(k), 4, 8); k.fx.dust(t.position, 1, 3, 0.6); }, () => k.hit(t, 30, { kb: d.clone().multiplyScalar(35).setY(10), status: ['stun', 1.5] })); k.dash(to, 60); })),
      T('infiniteMass', 'Runaway Freight', 'Store momentum as you run. Your next sprint attack after a full charge releases all of it in one punch that flattens everything in a long cone.', (k) => { k.s.keep = 0.08; k.post(['sprintAttack', 'finisher'], (e) => { if (k.s.momentum < 0.7) return; k.s.momentum = 0; const d = flat(e.dir); sonicBoom(k, k.chest().addScaledVector(d, 2), d, 2.5, pal(k)); gust(k, k.chest(), d, 50, 3); k.coneHit(50, 0.4, 120, { kb: 45, up: 15, tags: ['ultimate'] }, d); for (let i = 1; i <= 6; i++) k.after(i * 0.05, () => { const p = k.fx.ground(k.pos.clone().addScaledVector(d, i * 8)); k.fx.quake(p, 5, { quiet: true }); k.wreck(p, 8, 70, d); }); k.fx.screen?.hitStop(0.1); }); }, { cap: true, icon: 'boom' }),
    ] },
    { id: 'gale', name: 'Gale Force', desc: 'Winds torn loose by raw speed.', icon: 'wind', talents: [
      T('wake', 'Slipstream', 'The wake behind your sprint yanks light enemies and loose objects off their feet.', (k) => R(k).onTick.push((_dt, r) => { if (r.speed < 25 || !k.cd('wake', 0.2)) return; k.mark('wake'); const d = dirOf(r.heading); for (const e of k.foes(k.pos, 6)) { k.push(e, d.clone().multiplyScalar(10).setY(5)); k.hit(e, 3); } for (const p of k.props(k.pos, 6, 200)) k.fling(p, d.clone().multiplyScalar(15).setY(6), 8); })),
      T('cycloneT', 'Cyclone', 'Unlocks Cyclone: run circles around a target to raise a tornado.', undefined, { grants: 'cyclone', icon: 'tornado' }),
      T('windKick', 'Gale Kick', 'A spinning kick at the end of a combo sends a blade of wind slicing forward.', (k) => { k.animFor((m) => (m === 'finisher' ? 'kickSpin' : null)); k.post(['finisher'], (e) => { const d = flat(e.dir); const range = k.lv(18, 35); k.shoot(k.chest(), d.clone().multiplyScalar(50), { life: range / 50, radius: 2, pierce: true, tick: (p, _v, dt) => { if (k.cd('wk', 0.04)) k.fx.slash(p, d, 2.5, PAL.wind, 0.1, 0.15); k.fx.vapor(p, dt * 60, 3, 0.8); }, hit: (t, p) => { k.hit(t, 14, { kb: 12, up: 3 }); k.fx.impact(p, PAL.wind, 0.8, { quiet: true }); } }); }); }),
      T('brake', 'Dead Stop', 'Stop from full speed on a dime. The air you were pushing slams forward into whatever is ahead.', (k) => { R(k).flags.brake = true; R(k).onStop.push((r, sp) => { if (sp < 30) return; k.mark('brake'); const d = dirOf(r.heading); gust(k, k.chest(), d, 20, 1.5); k.coneHit(20, 0.6, 10 + sp * 0.25, { kb: 25, up: 6 }, d); k.wreck(k.pos.clone().addScaledVector(d, 8), 6, 15, d); }); }),
      T('shrapnel', 'Debris Funnel', 'Your Cyclone tears loose objects and cars off the street, grinds them through its victims and spits them at other enemies.', undefined, { req: ['cycloneT'], icon: 'rock' }),
      T('steer', 'Herding the Storm', 'Keep running the edge of your Cyclone to steer it toward wherever you aim.', undefined, { req: ['cycloneT'], icon: 'target' }),
      T('downdraft', 'Downdraft', 'Your Cyclone drags flying enemies out of the sky, and air attacks hammer them into the ground.', (k) => k.post(['airAttack'], (e) => { for (const t of e.targets.length ? e.targets : k.foes(k.pos, 8)) { k.hit(t, 15, { kb: v3(0, -45, 0), tags: ['antiAir'], status: ['stun', 1] }); k.fx.smear(k.chest(t), k.fx.ground(t.position), PAL.wind, 6, 0.8); } }), { icon: 'down' }),
      T('fling', 'Fastball Exit', 'When your Cyclone ends you bat every trapped enemy toward your crosshair, where they crash down hard.', undefined, { req: ['cycloneT'], icon: 'throw' }),
      T('twins', 'Triple Funnel', 'Run a wider, weaving pattern that spins up two more tornadoes beside the first.', undefined, { req: ['cycloneT'], icon: 'tornado' }),
      T('supercell', 'Supercell', 'Sprint a full circuit of the block as you cast Cyclone. The funnel grows to the size of a city block, rips up the street and hurls everything skyward when it bursts.', (k) => { k.s.supercell = true; k.hook('speed.cyclone', (vx: { pos: V3 }, r: number, h: number, dur: number) => { if (r < 8) return; k.every(1, () => { k.fx.quake(vx.pos, r * 0.6, { quiet: true, dust: 0.5 }); k.wreck(vx.pos, r * 1.5, 50); k.ctx.city?.alarm(vx.pos, r * 4); }, Math.floor(dur)); k.after(dur, () => { const c = v3(vx.pos.x, vx.pos.y + 3, vx.pos.z); sonicBoom(k, c, v3(0, 1, 0), 3, pal(k)); k.aoe(vx.pos, r * 2.5, 60, { kb: 30, up: 30, destr: 60, tags: ['ultimate'] }); k.fx.plume(vx.pos, r * 0.6, h, 0.8); }); }); }, { cap: true, icon: 'tornado', req: ['cycloneT'] }),
    ] },
    { id: 'reflex', name: 'Reflex', desc: 'See it coming. Never be there.', icon: 'eye', talents: [
      T('evade', 'Hair Trigger', 'One attack in five misses as you twitch aside on reflex.', (k) => k.hurt((i) => { if (i.tags?.includes('dot') || Math.random() > 0.2) return; k.fx.ghost(k.p.avatar.object, { color: pal(k).mid, life: 0.3, alpha: 0.5 }); return null; })),
      T('metabolism', 'Fast Metabolism', 'Keep sprinting and your accelerated body knits its wounds closed.', (k) => R(k).onTick.push((dt) => { if (k.p.health < k.p.maxHealth) { k.mark('metabolism'); k.heal(0.02 * dt); } }), { icon: 'heart' }),
      T('counter', 'Counter Blur', 'Dodging just as an attack arrives lets you slip behind the attacker and drop them with one blow.', (k) => { k.s.dodgeAt = -9; k.hook('speed.dodge', () => { k.s.dodgeAt = k.now; }); k.hook('speed.dodgeStart', () => { k.s.dodgeAt = k.now; }); const riposte = (i: DamageInfo) => { if (k.now - k.s.dodgeAt > 0.6 || !i.source || i.source === k.p) return false; const s = i.source; k.s.dodgeAt = -9; k.after(0.2, () => { if (!s.alive) return; zip(k, k.beside(s, 1, s.position.clone().multiplyScalar(2).sub(k.pos)), pal(k)); k.face(s.position); k.anim('uppercut', 0.3, 2); strike(k, s, 30, { up: 12, kb: 4, status: ['stun', 1.5] }, 2); k.fx.screen?.hitStop(0.08); }); return true; }; k.hook('speed.evaded', riposte); k.hurt((i) => (riposte(i) ? null : undefined)); }),
      T('overclockT', 'Accelerated Perception', 'Unlocks Accelerated Perception: the world crawls while you move freely.', undefined, { grants: 'overclock', icon: 'clock' }),
      T('afterimage', 'Decoy Blur', 'Move so unpredictably that enemies lose track of you after a dodge and swing at empty air.', (k) => k.hook('speed.dodge', (from: V3) => { k.fx.ghost(k.p.avatar.object, { at: from, color: pal(k).mid, life: 1.5, alpha: 0.6, hold: true }); for (const e of k.foes(from, 15)) k.status(e, 'confuse', 2); }), { icon: 'ghost' }),
      T('deflect', 'Snatch and Return', 'Pluck incoming projectiles out of the air and throw them straight back.', (k) => k.hurt((i) => { if (!i.tags?.includes('projectile') || !i.source || !k.cd('deflect', 1)) return; const s = i.source; k.fx.smear(k.chest(), k.chest(s), pal(k), 6, 0.3); k.anim('throw', 0.25, 2); k.hit(s, 18, { kb: 8, tags: ['projectile'] }); k.fx.impact(k.chest(s), pal(k), 1.2); return null; }), { icon: 'hand' }),
      T('deferred', 'Deferred Impact', 'Blows you land during Accelerated Perception pile up and detonate together when time catches up.', (k) => { k.deal((t, i) => { if (k.s.stored && !i.tags?.includes('deferred')) k.s.stored.set(t, (k.s.stored.get(t) ?? 0) + i.amount); }); k.hook('speed.slowEnd', (m: Map<Entity, number>) => { for (const [e, a] of m) if (e.alive) { k.fx.impact(k.chest(e), pal(k), 2.5); k.ctx.combat.damage(e, { amount: a, type: 'kinetic', source: k.p, powerId: 'speed', abilityId: 'speed.deferred', tags: ['deferred', 'proc'], knockback: v3(0, 14, 0) }); } }); }, { req: ['overclockT'] }),
      T('secondWind', 'Runner\'s High', 'Each enemy you drop floods you with adrenaline, restoring energy and topping up your momentum.', (k) => k.onKill((e) => { k.energy(10); k.s.momentum = Math.min(1, k.s.momentum + 0.25); k.fx.smear(k.chest(e), k.chest(), pal(k), 4, 0.3); })),
      T('lastStep', 'One Step Ahead', 'Once a minute, a blow that would kill you never lands: you are already twenty metres away.', (k) => k.hurt((i) => { if (i.amount < k.p.health || !k.cd('last', 60)) return; const d = dirOf(rnd(0, TAU)); zip(k, k.fx.ground(k.pos.clone().addScaledVector(d, 20)), pal(k)); k.heal(0.25); k.buff('invulnerable', 1.5); k.fx.screen?.slowMo(0.3, 0.8); return null; }), { icon: 'shield' }),
      T('flashRushT', 'Everywhere at Once', 'Unlocks Everywhere at Once: strike every enemy around you in the same heartbeat.', undefined, { grants: 'flashRush', cap: true, icon: 'chain' }),
    ] },
  ],
  preview: (ctx, at) => speedPreview(ctx, at),
});

function speedPreview(ctx: GameContext, at: V3) {
  return previewLoop(ctx, at, (fx, c, api) => {
    const p = PAL.speed; const head = v3(); const tr = [0.4, 1, 1.5].map((y, i) => api.keep(fx.trail({ follow: () => v3(head.x, head.y + y, head.z), width: i === 1 ? 0.5 : 0.12, life: 0.6, color: i === 1 ? p.mid : p.core, color2: p.edge, hdr: i === 1 ? 1 : 3, style: i === 1 ? 'wind' : 'energy' })));
    let vx: ReturnType<typeof fx.vortex> | null = null;
    api.run((dt, t) => {
      const u = t % 6;
      if (u < 3.2) {
        const a = u * 7, r = lerp(7, 3.5, easeOut(u / 3)); head.set(c.x + Math.cos(a) * r, c.y, c.z + Math.sin(a) * r);
        tr.forEach((x) => (x.intensity = 1));
        fx.dust(head, dt * 30, 4, 0.6, { life: [0.8, 1.5] }); fx.sparks(v3(head.x, head.y + 0.2, head.z), p, dt * 50, 8);
        if (ctx.player?.avatar && Math.random() < dt * 14) fx.ghost(ctx.player.avatar.object, { at: head, yaw: yawOf(v3(-Math.sin(a), 0, Math.cos(a))) - ctx.player.yaw, color: p.mid, life: 0.4, alpha: 0.6, hdr: 1.5 });
        if (u > 1.2 && !vx) vx = api.keep(fx.vortex(c, 4.5, 14));
      } else if (tr[0].intensity) {
        tr.forEach((x) => (x.intensity = 0)); vx?.end(); vx = null;
        const m = v3(c.x, c.y + 1.5, c.z); fx.wave(m, 12, 0.7, 1.3); fx.impact(m, p, 3, { quiet: true });
        for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; fx.smear(m, v3(c.x + Math.cos(a) * 12, c.y + 1, c.z + Math.sin(a) * 12), p, 5, 0.5, 0.6); }
      }
    });
  });
}
