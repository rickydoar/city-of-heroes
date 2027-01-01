import type { DamageType, Entity, PowerId, Prop, SynergyDef } from '@/contracts';
import { K, ability, icon, type AbilitySpec } from './core';
import { v3, rnd, TAU, lerp, clamp, flat, yawOf, easeOut, easeIn, PAL, type V3, type Palette } from './fx';
import { zip, rush, cyclone } from './speed';
import type { SpeedRun } from './speed/run';
import { fissure } from './earth/vfx';
import { kit } from './synfx/kit';
import { explode } from './synfx/fx';
import { arc as zap, blink, decoy, inkBurst, liveCurrent, phantomRush as rushFx, shadowWake, skyStrike } from './synfx/speed';
import { falloutStorm, fireWake, fireWhirl, quietTick, radWake, whirlBurst, windup } from './synfx/storms';
import { claim, bombHit, faultBurst, faultRun, gravHold, lavaBomb, pyroclasticFlow, stormStrike, tectonic as liftPlate, volcano } from './synfx/earth';

const around = (c: V3, r: number, a: number, y = 0) => v3(c.x + Math.cos(a) * r, c.y + y, c.z + Math.sin(a) * r);

function syn(id: string, name: string, powers: PowerId[], type: DamageType, pal: Palette, desc: string, setup: (k: K) => void, a: Omit<AbilitySpec, 'id' | 'name' | 'desc'>, requiresPoints = 5): SynergyDef {
  const sid = `syn.${id}`;
  return {
    id: sid, name, description: desc, powers, requiresPoints, icon: icon(a.icon),
    ability: ability('synergy', { ...a, id: sid, name, desc }),
    install(rt) {
      const k = new K(rt, type, powers[0]);
      // Synergies unlock early in both trees; keep them visibly grand from the start.
      k.m = clamp(0.3 + k.m * (powers.length > 2 ? 1.4 : 0.95)); // averaged mastery tops out at 0.75 (pairs) or 0.5 (triples)
      k.s.pal = pal; k.cur = sid; k.ability = sid;
      const vis = kit(k.ctx); rt.run(() => { vis.sync(); });
      setup(k); k.commit();
    },
  };
}
const runOf = (k: K) => k.b.speed as SpeedRun | undefined;
function recolor(k: K, pal: Palette) { const r = runOf(k); if (!r) return; const old = r.pal; r.setPalette(pal); k.rt.onDispose(() => r.setPalette(old)); }
function arc(k: K, a: V3, b: V3, w = 0.25, life = 0.25) { zap(k.fx, a, b, w, life); }
function chain(k: K, from: Entity, n: number, dmg: number) {
  const seen = new Set([from]); let cur = from;
  for (let i = 0; i < n; i++) { const nx = k.nearest(cur.position, 14, seen); if (!nx) break; seen.add(nx); arc(k, k.chest(cur), k.chest(nx)); k.hit(nx, dmg, { type: 'electric', status: ['shock', 1], tags: ['syn'] }); cur = nx; }
}
/** Circle the hero around a point to spin something up. */
function lap(k: K, c: V3, r: number, pal: Palette, mid: () => void) {
  const home = k.pos.clone(); let fired = false; k.buff('invulnerable', 0.9); windup(k.fx, c, r, pal === PAL.fire);
  k.drive((_dt, t) => {
    const a = t * 22; k.pos.copy(around(c, r, a)); k.pos.y = k.fx.floor(k.pos.x, k.pos.z, c.y + 3);
    k.p.yaw = yawOf(v3(-Math.sin(a), 0, Math.cos(a))); k.p.avatar.setLocomotion('sprint', 60);
    if (!fired && t > 0.3) { fired = true; mid(); }
    return t < 0.7;
  }, () => { if (!fired) mid(); zip(k, home, pal); k.face(c); });
}
function aimAhead(k: K, range: number, min: number) {
  const g = k.aim(range).ground; if (g.distanceTo(k.pos) < min) g.copy(k.fx.ground(k.pos.clone().addScaledVector(k.aimDir(), min))); return g;
}

const livingLightning = syn('livingLightning', 'Living Lightning', ['speed', 'lightning'], 'electric', PAL.volt,
  'Become a current. For several seconds you arc between every enemy nearby while lightning hammers down on each one you touch. Passively, your sprint and dodges discharge into enemies you pass.',
  (k) => {
    recolor(k, PAL.volt); k.mod('vortexGlow', PAL.volt);
    k.hook('speed.tick', (dt: number, r: SpeedRun) => {
      if (r.frac < 0.4) return;
      if (Math.random() < dt * 14) arc(k, k.chest(), k.fx.ground(k.pos.clone().add(v3(rnd(-3, 3), 0, rnd(-3, 3)))), 0.12, 0.12);
      if (k.cd('zap', 0.35)) { const e = k.nearest(k.pos, 12); if (e) { arc(k, k.chest(), k.chest(e)); k.hit(e, 8, { type: 'electric', status: ['shock', 0.8], tags: ['syn'] }); } }
    });
    k.hook('speed.dodge', (a: V3, b: V3) => { const A = a.clone().setY(a.y + 1), B = b.clone().setY(b.y + 1); arc(k, A, B, 0.4, 0.35); k.lineHit(A, B, 2.5, 12, { type: 'electric', status: ['shock', 1] }); });
  },
  { icon: 'bolt', cd: 40, cost: 50, range: 60, kind: 'toggle', max: 6,
    cast(k) {
      if (!k.foes(k.pos, 60).length) return false;
      const r = runOf(k); k.s.home = k.pos.clone(); k.s.on = true; if (r) r.boost = 1.4;
      k.p.avatar.setOpacity(0.35); k.buff('invulnerable', 6.5);
      k.fx.screen?.flash(0xcfe0ff, 0.15, 0.3);
      k.s.cur = liveCurrent(k);
      k.s.tick = 0; k.s.n = 0; k.s.seen = new Set<Entity>();
    },
    sustain(k, dt) {
      if (!k.s.on) return;
      if ((k.s.tick -= dt) > 0) return; k.s.tick = 0.22;
      const seen = k.s.seen as Set<Entity>; let e = k.nearest(k.pos, 60, seen); if (!e) { seen.clear(); e = k.nearest(k.pos, 60); }
      if (!e) { k.ctx.events.emitAny('ability:end', { abilityId: 'syn.livingLightning' }); return; }
      seen.add(e); const a = k.chest(); const ang = rnd(0, TAU);
      blink(k, k.beside(e, 1.2, around(e.position, 1, ang))); k.face(e.position);
      k.anim('punch', 0.15, 3); (k.s.cur as ReturnType<typeof liveCurrent>).hop(a, e, k.s.n);
      k.hit(e, 16, { type: 'electric', status: ['shock', 1.5], tags: ['syn'] });
      if (++k.s.n % 3 === 0) { skyStrike(k.fx, e.position, 1 + k.m * 0.5); k.aoe(e.position, 7, 25, { type: 'electric', kb: 8, up: 8, destr: 25 }); k.fx.shake(0.3, 0.2); }
      else chain(k, e, 2, 8);
    },
    release(k) {
      if (!k.s.on) return; k.s.on = false; const r = runOf(k); if (r) r.boost = 1;
      k.p.avatar.setOpacity(1); k.p.removeStatus('invulnerable');
      if (k.disposed) return;
      const c = k.pos.clone(); (k.s.cur as ReturnType<typeof liveCurrent>).end(c);
      k.aoe(c, 20, 60, { type: 'electric', kb: 20, up: 12, destr: 50, status: ['stun', 1.5], tags: ['ultimate'] }); k.fx.shake(0.8, 0.6);
    } });
// Guard against disposal without release.
const llInstall = livingLightning.install!;
livingLightning.install = (rt) => { llInstall(rt); const k = rt.state.k as K; rt.onDispose(() => { if (k.s.on) { k.s.on = false; k.p.avatar.setOpacity(1); } }); };

const fireTornado = syn('fireTornado', 'Fire Tornado', ['speed', 'fire'], 'fire', PAL.fire,
  'Ignite the air and sprint circles around it until it roars into a towering fire whirl. It follows your aim, burns everything it swallows and bursts when it dies. Passively, your sprint leaves a trail of flame.',
  (k) => {
    recolor(k, PAL.fire); k.mod('vortexFire', PAL.fire);
    k.hook('speed.tick', (dt: number, r: SpeedRun) => {
      if (r.mode !== 'ground') return;
      fireWake(kit(k.ctx), k.pos, dt);
      if (k.cd('ft', 0.3)) { k.aoe(k.pos, 4, 5, { type: 'fire', status: ['burn', 3, 4], destr: 3, tags: ['syn'] }); k.fx.decal(k.pos, { kind: 'scorch', size: 1.5, life: 6, glow: PAL.fire.mid, glowLife: 1.5 }); }
    });
    k.hook('speed.cyclone', (vx: { pos: V3 }, r: number, _h: number, dur: number) => k.every(0.5, () => { for (const e of k.foes(vx.pos, r * 1.3)) k.status(e, 'burn', 3, 5); }, Math.floor(dur * 2)));
  },
  { icon: 'fire', cd: 35, cost: 50, range: 50,
    cast(k) {
      const c = aimAhead(k, 50, 8); const dur = k.lv(6, 9);
      lap(k, c, 5, PAL.fire, () => {
        const vx = cyclone(k, c, 1.5, dur, { fire: PAL.fire, steer: true, carry: true, type: 'fire', status: ['burn', 4, 6], dmg: 1.6, vfx: (p, r, h, d) => fireWhirl(k.fx, p, r, h, d) });
        const r = k.lv(4, 9) * 1.5, h = k.lv(10, 30) * 1.5;
        const haze = k.fx.distort('haze', vx.pos, { size: r * 1.6, life: dur, strength: 0.8, follow: (o) => o.set(vx.pos.x, vx.pos.y + h * 0.3, vx.pos.z) });
        const off = k.guard(() => haze.end());
        k.fx.sound('explosion.large', c, 1, 0.8);
        k.during(dur, () => {
          if (k.cd('scorch', 0.5)) { quietTick(k.fx, vx.pos, () => k.wreck(vx.pos, r, 30, undefined, 'fire')); }
        }, () => {
          off(); const p = vx.pos.clone();
          whirlBurst(k.fx, p, r, h);
          k.aoe(p, r * 2.2, 70, { type: 'fire', kb: 25, up: 14, destr: 60, status: ['burn', 5, 8], tags: ['ultimate'] });
          k.fx.shake(0.9, 0.8); k.fx.screen?.shockwave(p, 1, 0.7, r * 3); k.fx.sound('explosion.large', p, 1, 0.7);
        });
      });
    } });

const phantomRush = syn('phantomRush', 'Phantom Rush', ['speed', 'shadow'], 'shadow', PAL.shadow,
  'Vanish into darkness and strike through the shadows of every enemy around you, leaving each terrified. Your health returns with every blow. Passively, dodging leaves a shadow that draws enemies off you.',
  (k) => {
    recolor(k, PAL.shadow); k.mod('vortexDust', 0x1a1620);
    k.hook('speed.dodge', (from: V3) => { decoy(k, from); k.buff('stealth', 1.5); for (const e of k.foes(from, 14)) k.status(e, 'confuse', 2.5); k.after(2.4, () => { inkBurst(k.fx, from.clone().setY(from.y + 1), 20, 1.4, 8); k.aoe(from, 6, 15, { type: 'shadow', status: ['blind', 2] }); }); });
    k.hook('speed.tick', (dt: number, r: SpeedRun) => { if (r.frac > 0.4) shadowWake(k.fx, k.chest(), dt); });
  },
  { icon: 'ghost', cd: 35, cost: 45, range: 50,
    cast(k) {
      if (!k.foes(k.pos, 50).length) return false;
      const home = k.pos.clone(); const n = Math.round(k.lv(10, 18));
      const vis = rushFx(k, home, n * 0.08);
      k.p.avatar.setVisible(false); const show = k.guard(() => k.p.avatar.setVisible(true));
      rush(k, n, 50, 14, (hits) => {
        blink(k, home); show(); k.anim('powerUp', 0.6); vis.back();
        k.after(0.3, () => {
          vis.finish([...new Set(hits)]);
          for (const e of new Set(hits)) { k.hit(e, 40, { type: 'shadow', status: [['fear', 3], ['vulnerable', 6, 0.25]], up: 6, tags: ['ultimate'] }); }
          k.heal(0.03 * hits.length); k.fx.shake(0.6, 0.5); k.fx.screen?.hitStop(0.08);
        });
      }, vis.step, blink);
    } });

const volcanoSyn = syn('volcano', 'Volcano', ['earth', 'fire'], 'fire', PAL.fire,
  'Force magma up through the bedrock until a volcano heaves out of the street. It rains molten bombs on nearby enemies and floods the ground around it. Passively, your earth powers run hot and burn.',
  (k) => {
    k.mod('heat', PAL.fire);
    k.deal((_t, i) => (i.powerId === 'earth' && i.type === 'physical' && !i.tags?.includes('syn') ? { ...i, type: 'fire', amount: i.amount * 1.1 } : undefined));
    k.hook('earth.fissureStep', (p: V3, w: number) => { for (const e of k.foes(p, w + 3)) k.status(e, 'burn', 4, 5); });
    k.hook('earth.fissureEnd', (p: V3, r: number) => { explode(kit(k.ctx), p, r * 0.6); k.aoe(p, r, 15, { type: 'fire', status: ['burn', 4, 6], tags: ['syn'] }); });
    k.hook('earth.boulderLanded', (p: V3) => { explode(kit(k.ctx), p, 4); k.aoe(p, 6, 18, { type: 'fire', status: ['burn', 4, 5], tags: ['syn'] }); });
  },
  { icon: 'mountain', cd: 50, cost: 60, range: 50, anim: 'castUp',
    cast(k) {
      const R = k.lv(9, 15); const c = aimAhead(k, 55, R * 2.4); const H = R * 0.95, dur = k.lv(7, 10);
      k.p.faceAim(); k.anim('castUp', 1); k.fx.shake(0.8, 1.5); k.fx.sound('collapse', c, 1, 0.5);
      claim(k.fx, c, dur + 2);
      k.aoe(c, R * 1.2, 50, { type: 'fire', up: 25, kb: 18, destr: 90, tags: ['ultimate'] });
      for (const p of k.props(c, R * 1.2, 20000)) k.fling(p, flat(v3().subVectors(p.position, c)).multiplyScalar(15).setY(20), 25);
      for (let i = 0; i < 3; i++) { const a = i * 2.09 + 0.4; fissure(k.fx, around(c, R * 0.9, a), v3(Math.cos(a), 0, Math.sin(a)), R * 1.2, 0.5, { scale: 0.45, heat: PAL.fire, finale: false }); }
      const v = volcano(k.fx, c, R, H, dur, (from) => {
        if (k.disposed) return; k.ability = 'syn.volcano';
        const foes = k.foes(c, 55); const e = foes.length && Math.random() < 0.8 ? foes[(Math.random() * foes.length) | 0] : null;
        const to = e ? e.position.clone() : k.fx.ground(around(c, rnd(R, 40), rnd(0, TAU)));
        lavaBomb(k, from, to, rnd(0.8, 1.4), 20, { speed: 28, arc: 30, onHit: (p) => { bombHit(k.fx, p, 4); k.aoe(p, 6, 22, { type: 'fire', kb: 10, up: 8, destr: 30, status: ['burn', 4, 6] }); } });
      });
      const off = k.guard(v.end); k.after(dur + 2.6, off);
      k.every(1, () => { k.aoe(c, R * 1.5, 10, { type: 'fire', status: ['burn', 3, 6], destr: 20, tags: ['dot'] }); k.fx.shake(0.2, 0.3); }, Math.floor(dur));
    } });

const tectonic = syn('tectonicUpheaval', 'Tectonic Upheaval', ['earth', 'gravity'], 'force', PAL.gravity,
  'Break loose a whole plate of the street, lift it and everything on it into the sky, then crush it back down under crushing gravity. Passively, enemies your earth powers launch hang helpless in the air.',
  (k) => {
    k.deal((t, i) => {
      if (i.powerId === 'earth' && (i.knockback?.y ?? 0) > 9 && !i.tags?.includes('syn') && !k.heavy(t) && k.cd('float' + t.id, 5)) {
        const y0 = t.position.y; gravHold(k.fx, t, 2); k.hold(t, 2, (f) => { t.position.y = y0 + easeOut(f * 3) * 4; }, () => { k.hit(t, 12, { type: 'force', kb: v3(0, -35, 0), tags: ['syn'] }); k.after(0.15, () => k.fx.quake(t.position, 3, { quiet: true, slabs: 2 })); });
      }
    });
  },
  { icon: 'up', cd: 45, cost: 60, range: 50, anim: 'lift',
    cast(k) {
      const c = aimAhead(k, 50, 12); const R = k.lv(10, 18), H = k.lv(14, 26), lift = 2.4;
      k.p.faceAim(); k.anim('castUp', 1.2); k.fx.sound('collapse', c, 1, 0.6);
      k.fx.screen?.chromatic(0.4, 1);
      const height = (t: number) => (t < lift ? easeOut(t / (lift * 0.8)) * H : H * (1 - easeIn((t - lift) / 0.3)));
      const slam = liftPlate(k, c, R, H, lift, height);
      const caught = k.foes(c, R * 1.2).filter((e) => !k.heavy(e));
      for (const e of caught) { const o = e.position.clone().sub(c); k.hold(e, lift + 0.3, (_f, t) => { e.position.set(c.x + o.x, c.y + height(t) + 1 + (e.id % 3), c.z + o.z); }); }
      const props: { p: Prop; o: V3 }[] = k.props(c, R * 1.2, 20000).slice(0, 10).map((p) => { p.setHeld(true, k.p); return { p, o: p.position.clone().sub(c) }; });
      const free = k.guard(() => props.forEach(({ p }) => p.setHeld(false)));
      k.during(lift + 0.3, (_dt, _f, t) => {
        const y = height(t);
        for (const { p, o } of props) p.position.set(c.x + o.x, c.y + y + 3 + o.y, c.z + o.z);
        if (t > lift && k.cd('slamA', 1)) { k.anim('slam', 0.5); k.fx.screen?.slowMo(0.5, 0.2); }
      }, () => {
        free();
        for (const { p } of props) k.fling(p, flat(v3().subVectors(p.position, c)).multiplyScalar(20).setY(15), 30);
        slam();
        k.aoe(c, R * 1.6, 130, { type: 'force', kb: 25, up: 15, destr: 100, status: ['stun', 2.5], tags: ['ultimate'] });
        k.fx.screen?.hitStop(0.12); k.fx.shake(1, 1.2); k.rubble(c, 'concrete', 60, 20);
      });
    } });

const faultRunner = syn('faultRunner', 'Fault Runner', ['speed', 'earth'], 'physical', PAL.earth,
  'Hold to sprint and tear the street open behind you. Release to stamp and set off an eruption. Passively, breaking the sound barrier splits the ground around you.',
  (k) => {
    k.hook('speed.boom', () => { k.fx.quake(k.pos, 8, { spikes: 6 }); k.aoe(k.pos, 10, 20, { up: 14, kb: 8, type: 'physical' }); });
    k.rt.onDispose(() => { const r = runOf(k); if (r && k.s.on) r.forced = false; });
  },
  { icon: 'crack', cd: 30, cost: 40, kind: 'hold', max: 5, drain: 8,
    cast(k) { const r = runOf(k); if (!r) return false; k.p.faceAim(); r.forced = true; k.s.on = true; k.s.last = k.pos.clone(); k.s.seen = new Set<Entity>(); k.s.vis = faultRun(k); },
    sustain(k) {
      const r = runOf(k); if (!r || !k.s.on) return;
      const last = k.s.last as V3; const d = last.distanceTo(k.pos);
      if (d > 6) {
        if (r.mode === 'ground' && d < 30) {
          (k.s.vis as ReturnType<typeof faultRun>).seg(last, k.pos);
          k.lineHit(last.clone().setY(last.y + 1), k.chest(), 5, 35, { type: 'physical', up: 18, kb: 6, status: ['stun', 1.2] }, k.s.seen);
          k.wreck(last, 6, 35);
        }
        last.copy(k.pos);
      }
    },
    release(k) {
      if (!k.s.on) return; k.s.on = false; const r = runOf(k); if (r) r.forced = false; (k.s.vis as ReturnType<typeof faultRun>).end();
      const p = k.fx.ground(k.pos.clone().addScaledVector(k.fwd(), 8)); k.anim('stomp', 0.5);
      faultBurst(k.fx, p, k.fwd(), k.m); k.aoe(p, lerp(6, 16, k.m), 70, { type: 'physical', up: 22, kb: 15, destr: 70, tags: ['ultimate'] });
    } });

const fallout = syn('falloutStorm', 'Fallout Storm', ['speed', 'radiation'], 'radiation', PAL.rad,
  'Vent radiation into the wind and run it up into a glowing storm that irradiates and weakens everything inside. Passively, your wake irradiates enemies you pass.',
  (k) => {
    recolor(k, PAL.rad);
    k.hook('speed.tick', (dt: number) => { radWake(kit(k.ctx), k.chest(), dt); if (k.cd('rad', 0.4)) for (const e of k.foes(k.pos, 7)) k.status(e, 'irradiated', 4, 4); });
  },
  { icon: 'tornado', cd: 35, cost: 45, range: 45,
    cast(k) {
      const c = aimAhead(k, 45, 8); const dur = 8;
      lap(k, c, 5, PAL.rad, () => {
        const vx = cyclone(k, c, 1.4, dur, { glow: PAL.rad, dust: 0x5c6a48, steer: true, type: 'radiation', status: ['irradiated', 5, 6], dmg: 1.3, vfx: (p, r, h, d) => falloutStorm(k.fx, p, r, h, d) });
        k.every(1, () => { for (const e of k.foes(vx.pos, 22)) k.hit(e, 8, { type: 'radiation', status: [['irradiated', 4, 5], ['weaken', 2, 0.3]], tags: ['dot'] }); }, dur);
      });
    } });

const thunderhead = syn('pyroclasticStorm', 'Pyroclastic Storm', ['earth', 'fire', 'lightning'], 'fire', PAL.fire,
  'Raise a volcano beneath a storm of your own making. Lightning tears through its ash cloud and strikes every enemy nearby.',
  () => {},
  { icon: 'boom', cd: 90, cost: 80, range: 60, anim: 'castUp',
    cast(k) {
      const c = aimAhead(k, 60, 40); const dur = 9; k.anim('castUp', 1.2); k.buff('invulnerable', 2);
      const prev = k.ctx.render.weather ? { ...k.ctx.render.weather } : {};
      k.ctx.render.setWeather({ overcast: 0.8, storm: 0.7, tint: 0xffb080 }, 1.5);
      const calm = k.guard(() => k.ctx.render.setWeather(prev, 3));
      claim(k.fx, c, dur + 2);
      k.aoe(c, 22, 80, { type: 'fire', up: 30, kb: 20, destr: 100, tags: ['ultimate'] });
      const v = volcano(k.fx, c, 16, 16, dur, (from) => { if (!k.disposed) lavaBomb(k, from, k.fx.ground(around(c, rnd(18, 45), rnd(0, TAU))), 1.2, 25, { speed: 30, arc: 30, splash: 7, onHit: (p) => bombHit(k.fx, p, 5) }); }, true);
      const off = k.guard(v.end); k.after(dur + 2.6, off);
      k.every(0.4, () => {
        const foes = k.foes(c, 60); const e = foes[(Math.random() * foes.length) | 0]; const p = e ? e.position.clone() : around(c, rnd(15, 45), rnd(0, TAU));
        stormStrike(k.fx, v, p);
        k.aoe(p, 8, 35, { type: 'electric', status: ['shock', 1.5], up: 8, destr: 30, tags: ['ultimate'] });
      }, 22);
      k.after(dur, () => { calm(); pyroclasticFlow(k.fx, c); k.aoe(c, 45, 100, { type: 'fire', kb: 30, up: 15, destr: 100, tags: ['ultimate'] }); k.fx.shake(1, 1.5); });
    } }, 10);

export const synergies: SynergyDef[] = [livingLightning, fireTornado, phantomRush, volcanoSyn, tectonic, faultRunner, fallout, thunderhead];
