import * as THREE from 'three';
import type { Entity, GameContext, PowerDef, Prop, Vec3 } from '@/contracts';
import { Kit, ability, buildTree, icon, type Tal } from './core';
import { Frost, frostOf } from './frost';
import * as E from './vfx/effects';
import { V, UP, getFx, rnd, type Handle, type Ice } from './vfx/fx';

const I = {
  flake: 'M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7M9 4l3 3 3-3M9 20l3-3 3 3M4 10.5l4-1-1-4M20 13.5l-4 1 1 4M4 13.5l4 1-1 4M20 10.5l-4-1 1-4',
  lance: 'M21 3L9 9l-2 6 6-2 8-10zM7 15l-4 6M10 17l-2 4M7 12l-4 2',
  gale: 'M3 8h11a3 3 0 10-3-3M3 12h16a3 3 0 11-3 3M3 16h8M6 20h5',
  surge: 'M2 20h20M4 20l3-7 2 7M9 20l4-12 3 12M15 20l3-16 3 16',
  wall: 'M3 20V9l3-3 3 3 3-5 3 5 3-3 3 3v11zM9 9v11M15 9v11M3 14h18',
  storm: 'M7 15a4 4 0 01-.5-8A5.5 5.5 0 0117 8a3.5 3.5 0 011 7zM8 18v.5M12 19v.5M16 18v.5M10 21.5v.5M14 21.5v.5',
  fist: 'M7 11V7a1.5 1.5 0 013 0v3-4a1.5 1.5 0 013 0v4-3a1.5 1.5 0 013 0v4-2a1.5 1.5 0 013 0v5a7 7 0 01-7 7h-1a6 6 0 01-6-6v-2a2 2 0 012-2z',
  slide: 'M3 20c6 0 10-3 13-8l4-7M3 16c4 0 7-2 9-5M14 5h6v6',
};
let cutN = 0;
const flat = (v: Vec3) => { const d = V(v.x, 0, v.z); return d.lengthSq() < 1e-6 ? V(0, 0, -1) : d.normalize(); };
const rot = (v: Vec3, a: number) => v.clone().applyAxisAngle(UP, a);

// ------------------------------------------------------------------ actives
function castLance(k: Kit) {
  const f = frostOf(k), a = k.aim(80);
  k.s.hand = !k.s.hand; k.s.shots = (k.s.shots ?? 0) + 1;
  const from = k.sock(k.s.hand ? 'handR' : 'handL');
  k.p.avatar.play(k.s.hand ? 'castOne' : 'castOneL', { duration: 0.35 });
  const size = k.L(0.8, 1.3), dir = V().subVectors(a.point, from).normalize();
  const heavy = k.has('icicle') && k.s.shots % 4 === 0 && k.log('icicle');
  const pierce = k.use('splinter');
  const to = pierce ? from.clone().addScaledVector(dir, Math.min(90, from.distanceTo(a.point) + 15)) : a.point;
  if (pierce) { const w = k.ctx.world.raycast(from, dir, from.distanceTo(to)); if (w) to.copy(w.point); }
  k.fx.mist(from, 0.15, 2, { size: 0.4 + size * 0.3, speed: 3, dir, life: 0.7 });
  k.fx.sound('ice.cast', from, 0.6, rnd(0.9, 1.15));
  f.lance(from, to, heavy ? 26 : 11, { size: heavy ? size * 2 : size, target: a.entity, pierce, chill: heavy ? 3 : 1.4, splash: heavy ? 5 : k.m > 0.5 ? 2.5 : 0, speed: 55, normal: a.normal, id: 'ice.lance',
    onHit: (p, e) => { if (heavy) { k.fx.shake(0.25); f.erupt(p, 2.5 + k.m * 2, 8, { n: 3, life: 2 }); } k.fire('lanceHit', p, e ?? a.entity, dir); } });
  if (k.use('fan')) for (const s of [-1, 1]) {
    const t = k.near(a.point, 14, 4).filter((e) => e !== a.entity)[s > 0 ? 1 : 0];
    const end = t ? k.chest(t) : from.clone().addScaledVector(rot(dir, s * 0.16), Math.max(20, from.distanceTo(a.point)));
    k.after(0.06, () => f.lance(from, end, 6, { size: size * 0.7, target: t, chill: 1, proc: true }));
  }
}

function galeTick(k: Kit, dt: number, t: number) {
  const f = frostOf(k); k.p.faceAim();
  const from = k.sock('handR').lerp(k.sock('handL'), 0.5);
  const range = k.L(12, 26), spread = k.has('crosswind') ? 0.6 : 0.38;
  const dir = k.aimDir(from, range * 1.5);
  E.jet(k.fx, from, dir, range, spread, dt, k.L(0.8, 2));
  k.s.galeAcc = (k.s.galeAcc ?? 0) + dt;
  if (k.s.galeAcc < 0.25) return; k.s.galeAcc = 0;
  if (k.has('crosswind')) k.log('crosswind');
  const hits = k.ctx.combat.cone(from, dir, range, spread + 0.1, k.info(3, { id: 'ice.gale', tags: ['aoe', 'channel'] }));
  for (const e of hits) {
    f.add(e, 1);
    if (!k.heavy(e)) e.applyImpulse(flat(dir).multiplyScalar(k.has('crosswind') ? 5 : 1.5));
  }
  // frost races along the ground and up whatever the wind strikes
  const d = flat(dir), reach = Math.min(range, 3 + t * range);
  const g = k.ground(k.pos.clone().addScaledVector(d, reach * rnd(0.5, 1)).addScaledVector(V(-d.z, 0, d.x), rnd(-1, 1) * reach * spread));
  if (k.cd('galeS', 0.5)) f.surface(g, 2.5 + reach * 0.2, 8, { quiet: true });
  const w = k.ctx.world.raycast(from, dir, range);
  if (w) { if (k.cd('galeW', w.normal.y > 0.7 ? 0.75 : 1)) k.fx.decal(w.point, w.normal.y > 0.7 ? 2 + k.m * 3 : 1.5, { normal: w.normal, grow: 0.6, life: 8, opacity: w.normal.y > 0.7 ? 1 : 0.5 }); if (k.cd('galeD', 0.75)) k.impact(w.point, 3, 5 + k.m * 12, dir); }
  if (k.cd('galeP', 1)) f.frostProps(g, 6);
  k.fire('gale', from, dir, range);
}

function castSurge(k: Kit) {
  const f = frostOf(k), a = k.aim(60), from = k.ground(k.pos), dir = flat(V().subVectors(a.point, from));
  const len = THREE.MathUtils.clamp(from.distanceTo(a.point) + 6, 14, k.L(22, 55));
  const h0 = k.L(1, 2.5), h1 = k.L(3, 11);
  const g = E.group();
  k.fx.shake(k.L(0.25, 0.6), 0.6); k.fx.sound('ice.burst', from, 1, 0.8);
  const end = (p: Vec3) => {
    f.erupt(p, h1 * 1.35, 25, { g, n: 5, up: 12, id: 'ice.surge', chill: 3, destr: k.L(15, 60) });
    f.surface(p, h1 + 4, 10, { walls: true }); k.fx.shake(0.4, 0.4); k.fx.sfx?.hitStop(0.06);
    k.fire('surgeEnd', p, dir, g);
  };
  f.ridge(from, dir, len, h0, h1, 28, { g, id: 'ice.surge', speed: k.L(28, 45), onEnd: end, onHit: (e) => k.fire('surgeHit', e), width: k.L(1, 1.6) });
  k.fire('surge', from, dir, len, h0, h1, g);
}

interface Wall { c: Vec3; dir: Vec3; w: number; h: number; g: E.Group; until: number }
function castRampart(k: Kit) {
  const f = frostOf(k); const a = k.aimGround(30); const dir = flat(V().subVectors(a, k.pos));
  const dist = THREE.MathUtils.clamp(a.distanceTo(k.pos), 4, 18);
  const c = k.ground(k.pos.clone().addScaledVector(dir, dist));
  raiseWall(k, c, dir, k.L(8, 20), k.L(3.5, 8));
  if (k.use('fortress')) for (const s of [-1, 1]) { const d2 = rot(dir, s * 1.9); raiseWall(k, k.ground(k.pos.clone().addScaledVector(d2, 6)), d2, k.L(8, 14), k.L(3, 6)); }
  f.surface(c, 6, 10);
  k.fx.shake(0.35, 0.4); k.fx.sound('ice.burst', c, 1, 0.7);
}
function raiseWall(k: Kit, c: Vec3, dir: Vec3, w: number, h: number) {
  const f = frostOf(k), life = 10;
  const walls: Wall[] = (k.s.walls ??= []);
  const W: Wall = { c, dir, w, h, g: k.own(E.wall(k.fx, c, dir, w, h, life)), until: k.now + life };
  walls.push(W); if (walls.length > 6) walls.shift()!.g.stop();
  const side = V(-dir.z, 0, dir.x), A = c.clone().addScaledVector(side, -w / 2).setY(c.y + 1), B = c.clone().addScaledVector(side, w / 2).setY(c.y + 1);
  for (const e of k.line(A, B, 2)) { k.hit(e, 22, { id: 'ice.rampart', tags: ['aoe'], up: 10, kb: 8 }); f.add(e, 2.5); }
  k.impact(c, w / 2, k.L(12, 35));
  // hold enemies on their side of the wall
  k.run(() => {
    if (!W.g.alive || k.now > W.until) { W.g.alive = false; const i = walls.indexOf(W); if (i >= 0) walls.splice(i, 1); k.fire('wallEnd', W); return false; }
    for (const e of k.foes(c, w / 2 + 2)) {
      if (k.heavy(e)) continue;
      const rx = e.position.x - c.x, rz = e.position.z - c.z, along = rx * side.x + rz * side.z, n = rx * dir.x + rz * dir.z, min = 1 + e.radius;
      if (Math.abs(along) < w / 2 && Math.abs(n) < min && e.position.y < c.y + h) { const push = (n >= 0 ? min : -min) - n; e.position.x += dir.x * push; e.position.z += dir.z * push; }
    }
  });
}

function castWhiteout(k: Kit) {
  const f = frostOf(k), c = k.aimGround(50), r = k.L(16, 38), dur = 9;
  k.s.storm?.stop();
  const follow = k.has('eye') ? k.pos : undefined;
  const st = (k.s.storm = k.own(E.blizzard(k.fx, follow ? k.ground(k.pos) : c, r, dur, { follow, power: k.L(0.8, 1.4) })));
  k.weather({ fog: 0.4, overcast: 0.7, tint: 0xc8d8e8 }, dur);
  k.fx.sfx?.desaturate(0.25, dur); k.fx.shake(0.5, 1); k.fx.sound('ice.ultimate', c, 1); const snd = k.loop('ice.loop', c, 0.7); k.after(dur, () => snd?.stop(1));
  k.ctx.events.emitAny('nature:gust', { point: st.center.clone(), radius: r, strength: 0.6 });
  E.nova(k.fx, st.center, r * 0.8, { spikes: 10, h: k.L(2, 5), life: dur });
  f.surface(st.center, r, dur + 6, { walls: true });
  k.fire('storm', st, r, dur);
  k.every(0.5, dur, (i) => {
    if (!st.alive) return false;
    const foes = k.dot(st.center, r, 7, { id: 'ice.whiteout', tags: ['dot', 'aoe', 'ultimate'] });
    for (const e of foes) { f.add(e, 1); k.status(e, 'blind', 1, 0.5); }
    for (let j = 0; j < 3 + Math.round(k.m * 3); j++) {
      const t = foes.length && j % 2 === 0 ? foes[Math.floor(Math.random() * foes.length)].position : st.center.clone().add(V(rnd(-r, r) * 0.7, 0, rnd(-r, r) * 0.7));
      f.hail(t, k.L(0.9, 2), 8, { id: 'ice.whiteout', destr: j ? 0 : k.L(8, 25), height: 30, time: 0.8 });
    }
    if (i % 4 === 3) f.surface(st.center.clone().add(V(rnd(-r, r) * 0.6, 0, rnd(-r, r) * 0.6)), r * 0.4, 8, { quiet: true });
    k.fire('stormTick', st, r, i);
  });
  k.after(dur, () => {
    // the storm ends by shattering everything it froze
    for (const e of k.foes(st.center, r)) if (!f.shatter(e, 40, 5)) k.hit(e, 20, { id: 'ice.whiteout', tags: ['ultimate'] });
    E.nova(k.fx, st.center, r * 0.7, { life: 3 }); k.impact(st.center, r * 0.6, k.L(40, 85));
    k.fx.shake(0.7, 0.6); k.fx.sfx?.flash(0xdde8f0, 0.25, 0.4); k.fx.sound('ice.shatter', st.center, 1, 0.6);
  });
}

const abilities = [
  ability('ice', { id: 'lance', name: 'Frost Lance', desc: 'Hurl a lance of ice that chills what it hits. Repeated chills freeze an enemy solid. Freezes water where it lands.', icon: I.lance, cd: 0.45, cost: 0, range: 80, slot: 'secondary', cast: castLance }),
  ability('ice', { id: 'gale', name: 'Arctic Gale', desc: 'Hold to blow a freezing wind from your hands. It chills and freezes enemies and glazes the ground and walls in its path.', icon: I.gale, cd: 6, cost: 20, range: 20, slot: 'slot1', anim: 'channel', kind: 'hold', maxDur: 3.5,
    cast: (k) => { k.s.galeAcc = 0.25; k.fx.sound('ice.cast', k.pos, 0.9, 0.7); k.s.galeSnd = k.loop('ice.loop', k.pos); }, hold: galeTick, end: (k) => { k.s.galeSnd?.stop(0.3); k.s.galeSnd = null; } }),
  ability('ice', { id: 'surge', name: 'Glacial Surge', desc: 'Drive a ridge of erupting ice through the ground ahead, throwing enemies into the air and tearing up the street.', icon: I.surge, cd: 9, cost: 25, range: 50, slot: 'slot2', anim: 'castGround', cast: castSurge }),
  ability('ice', { id: 'rampart', name: 'Ice Rampart', desc: 'Raise a wall of ice that launches enemies standing there, blocks their path and stops attacks coming through it.', icon: I.wall, cd: 12, cost: 20, range: 18, slot: 'slot3', anim: 'castUp', cast: castRampart }),
  ability('ice', { id: 'whiteout', name: 'Whiteout', desc: 'Call down a blizzard that blinds, batters with hail and freezes everything inside. When it ends, every frozen enemy shatters.', icon: I.storm, cd: 60, cost: 70, range: 50, slot: 'slot4', anim: 'castUp', cast: castWhiteout }),
];

// ------------------------------------------------------------------ movement
/** One override drives skating, walking on frozen water and riding ice ramps. */
function movement(k: Kit, f: Frost) {
  const wish = V(); let mode: '' | 'skate' | 'walk' | 'ramp' = ''; let air = 0, trail = 0, rampT = 0, heading = V(0, 0, -1), speed = 0;
  const last = V();
  const skate = k.has('skate'), ramp = k.has('skyway');
  const setMode = (m: typeof mode) => {
    if (m === mode) return;
    if (mode === 'skate' || mode === 'ramp') { k.ctx.render.fx.speedLines(0); }
    if (m === 'skate' || m === 'ramp') { heading = flat(k.p.velocity.lengthSq() > 4 ? k.p.velocity : k.fwd()); speed = Math.max(speed, Math.hypot(k.p.velocity.x, k.p.velocity.z)); k.ctx.cam.fovKick(6, 0.5); k.log(m === 'ramp' ? 'skyway' : 'skate'); }
    if (m === 'ramp') rampT = 0;
    mode = m;
  };
  k.cleanup(() => { if (mode) k.ctx.render.fx.speedLines(0); });
  k.override({ id: 'ice.move', priority: 5, update: (dt, pl) => {
    const inp = k.ctx.input, w = k.ctx.world;
    if (pl.flying || !pl.controlEnabled || ((pl as any).drive && mode !== 'ramp') || pl.statuses.has('root') || pl.statuses.has('freeze') || pl.statuses.has('stun')) { setMode(''); return false; }
    pl.wishDir(wish); const moving = wish.lengthSq() > 0.05;
    const pos = pl.position, v = pl.velocity;
    const overWater = w.isWater(pos.x, pos.z) && w.floorHeight(pos.x, pos.z, pos.y + 1) < w.seaLevel - 0.3;
    const floor = k.floor(pos.x, pos.z, pos.y + 1);
    const grounded = pos.y - floor < 0.4;
    const sprint = inp.down('sprint') && moving;

    if (mode && inp.pressed('dodge')) { setMode(''); k.ctx.kit.perform('dodge'); return false; }
    if (mode === 'ramp') {
      rampT += dt;
      if (!inp.down('jump') || rampT > 5 || inp.pressed('descend')) { setMode(''); air = 1; return false; }
    } else if (ramp && sprint && inp.down('jump') && !grounded && v.y < 6 && pos.y - floor > 1.2 && (mode === 'skate' || k.s.rampArm)) { k.s.rampArm = false; setMode('ramp'); }
    else if (skate && sprint && (grounded || mode === 'skate')) setMode('skate');
    else if (overWater && pos.y < w.seaLevel + 0.6 && (mode === 'walk' || mode === 'skate' || v.y <= 0.5) && (f.onIce(pos) || k.has('floe'))) setMode('walk');
    else if (mode === 'walk' && !grounded && air > 0 && overWater) { /* jumping on the sheet */ }
    else { setMode(''); speed = 0; return false; }

    if (mode === 'walk') {
      if (k.has('floe')) { k.log('floe'); if (!f.onIce(pos.clone().addScaledVector(wish, 2.5))) f.surface(pos.clone().addScaledVector(wish, 2), 5, 12); }
      const sp = sprint ? pl.locomotion.sprintSpeed : pl.locomotion.runSpeed, a = 1 - Math.exp(-10 * dt);
      v.x += (wish.x * sp - v.x) * a; v.z += (wish.z * sp - v.z) * a;
      if (moving) pl.yaw = Math.atan2(-wish.x, -wish.z);
    } else {
      const top = Math.max(pl.locomotion.sprintSpeed * 1.5, k.L(20, 38)) * (f.onIce(pos) ? 1.15 : 1);
      speed += (top - speed) * (1 - Math.exp(-1.8 * dt));
      if (moving) heading.lerp(flat(wish), 1 - Math.exp(-5 * dt)).normalize();
      v.x = heading.x * speed; v.z = heading.z * speed; pl.yaw = Math.atan2(-heading.x, -heading.z);
      k.ctx.render.fx.speedLines(0.25);
    }
    if (mode === 'ramp') {
      const climb = THREE.MathUtils.clamp(k.ctx.cam.pitch + 0.35, -0.5, 0.7);
      v.y = climb * speed * 0.8;
      pl.moveAndCollide(dt); pl.onGround = false;
      if ((trail -= speed * dt) <= 0) {
        trail = 0.9; const p = pos.clone().addScaledVector(heading, 1.0); p.y += climb * 0.8 - 0.1;
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.atan(climb * 0.8), pl.yaw, 0, 'YXZ'));
        q.multiply(new THREE.Quaternion().setFromAxisAngle(UP, rnd(-0.12, 0.12)));
        k.fx.ice('plank', p, 1.5, { quat: q, life: 2.5, grow: 0.08, frost: 0.3, clarity: 0.85 });
        if (Math.random() < 0.6) k.fx.ice('icicle', p.clone().add(V(rnd(-0.7, 0.7), -0.6, rnd(-0.7, 0.7))), rnd(0.5, 1.1), { dir: V(0, -1, 0), life: 3, grow: 0.3 });
        k.fx.mist(p, 0.5, 1, { size: 0.8, speed: 1, life: 1 });
      }
      pl.avatar.setLocomotion('crouch', 0);
      return true;
    }
    if (inp.pressed('jump') && grounded) { v.y = pl.locomotion.jumpSpeed * (mode === 'skate' ? 1.25 : 1); air = 1; k.s.rampArm = ramp; if (mode === 'walk') { setMode(''); pl.onGround = false; return false; } }
    else if (grounded && v.y <= 0) { v.y = 0; air = 0; }
    else v.y -= pl.locomotion.gravity * dt;
    last.copy(pos);
    pl.moveAndCollide(dt);
    const fl = k.floor(pos.x, pos.z, pos.y + 1);
    if (pos.y <= fl + 0.05 && v.y <= 0) { pos.y = overWater && pos.y < fl - 0.5 ? Math.min(fl, pos.y + 8 * dt) : fl; if (pos.y >= fl - 0.01) { v.y = 0; pl.onGround = true; } }
    else if (air === 0 && pos.y - fl < 1 && v.y <= 0) { pos.y = fl; pl.onGround = true; }
    const moved = Math.hypot(pos.x - last.x, pos.z - last.z);
    if (mode === 'skate') {
      if (dt > 0 && moved < speed * dt * 0.3) speed *= 0.9;
      if (pl.onGround && (trail -= moved) <= 0) {
        trail = 2.6; k.fx.decal(pos, 1.1, { kind: overWater ? 'sheet' : 'glaze', along: heading, stretch: 2, grow: 0.25, life: 6, opacity: 0.8 });
        if (overWater) f.surface(pos.clone().addScaledVector(heading, 4), 5, 10);
        k.fx.glints(pos, 4, 3, heading.clone().negate());
      }
      pl.avatar.setLocomotion(pl.onGround ? 'crouch' : 'jump', pl.onGround ? 0 : speed);
    } else pl.avatar.setLocomotion(moved / Math.max(dt, 1e-3) > 0.5 ? 'run' : 'idle', moved / Math.max(dt, 1e-3));
    return true;
  } });
}

// ------------------------------------------------------------------ talents
const T = (id: string, tier: number, name: string, enh: string, desc: string, on?: (k: Kit, f: Frost) => void, x: Partial<Tal> = {}): Tal => ({ id, tier, name, enh, desc, on: on && ((k) => on(k, frostOf(k))), ...x });

const rime: Tal[] = [
  T('knuckles', 0, 'Rime Knuckles', 'melee', 'Ice crusts over your fists. Punches and kicks deal cold damage and chill enemies toward a freeze.', (k, f) => {
    k.mod('knuckles', { stats: (s) => { s.meleeType = 'cold'; s.meleeDamage *= 1.25; s.meleeDestruction = Math.max(s.meleeDestruction, 4); } });
    k.melee('knuckles', (e) => { e.damage.type = 'cold'; e.damage.powerId = 'ice'; }, 'before');
    k.melee('knuckles', (e) => { k.log('knuckles'); for (const t of e.targets) { f.add(t, e.move === 'finisher' ? 2 : 1); E.impact(k.fx, k.chest(t), 0.6, undefined, { decal: false, dir: e.dir }); } });
  }),
  T('breaker', 1, 'Icebreaker', 'melee', 'Striking a frozen enemy shatters its ice for heavy damage and sprays shards into nearby enemies.', (k, f) => {
    k.melee('breaker', (e) => { for (const t of e.targets) if (f.frozen(t)) { k.log('breaker'); k.after(0, () => { f.shatter(t, 30, 4.5); k.fx.sfx?.hitStop(0.08); }); } }, 'before');
  }, { req: ['knuckles'] }),
  T('skin', 1, 'Hoarfrost Skin', 'defense', 'Frost hardens over your skin out of combat and absorbs damage. Enemies that strike you in melee are chilled.', (k, f) => {
    let calm = 10;
    k.onHurt((src) => { calm = 0; if (src && src !== k.p && src.position.distanceTo(k.pos) < 5 + src.radius) { k.log('skin'); f.add(src, 1.5); } });
    k.every(1, Infinity, () => { calm++; if (calm > 5 && !k.p.statuses.has('shield') && k.p.alive) { k.log('skin'); k.status(k.p, 'shield', 600, 20); k.fx.glints(k.chest(), 12, 1.5, undefined, 0.5); } });
  }),
  T('block', 2, 'Quarried Block', 'throw', 'Grabbing with nothing in reach freezes a block of ice in your hands. Thrown ice blocks burst into chilling shrapnel.', (k, f) => {
    k.move('block', 'grab', (e) => {
      if (e.prop || e.targets.length || e.cancelled) return;
      const p = k.chest().addScaledVector(k.fwd(), 1.2); const b = f.block(p, k.L(0.9, 1.8));
      if (b) { e.prop = b; k.log('block'); k.fx.mist(p, 0.5, 5, { size: 0.8 }); k.fx.sound('ice.freeze', p); }
    }, 'before');
    k.move('block', 'throw', (e) => {
      const b = e.prop as (Prop & { __iceDrop?: () => void }) | undefined; if (!b?.__iceDrop) return;
      let done = false; const burst = (q: Vec3) => { if (done) return; done = true; f.thrown.delete(b); const p = q.clone(); b.__iceDrop!(); E.impact(k.fx, p, 2.5); for (const t of k.aoe(p, 5, 22, { id: 'ice.block', kb: 6, destr: 15 })) f.add(t, 2.5); f.surface(p, 4, 8); k.fx.sound('ice.shatter', p); };
      f.thrown.set(b, burst); k.trackProp(b, burst);
    });
  }),
  T('hammer', 2, 'Glacier Hammer', 'melee', 'Your combo finisher forms a hammer of ice that smashes the ground and sends a short ridge of spikes forward.', (k, f) => {
    k.move('hammer', 'finisher', (e) => { k.log('hammer'); const d = flat(e.dir); f.ridge(k.ground(k.pos), d, k.L(8, 16), 0.8, k.L(1.8, 3.5), 14, { id: 'ice.hammer', life: 1.8 }); k.fx.shake(0.3); });
  }, { req: ['breaker'] }),
  T('thorns', 3, 'Splinter Guard', 'defense', 'When your frost shield breaks or you take a heavy hit, jagged ice bursts outward from your body and throws attackers back.', (k, f) => {
    k.onHurt((src, _, dealt) => { if (src && (dealt > k.p.maxHealth * 0.06 || !k.p.statuses.has('shield')) && k.cd('thorns', 6)) { k.log('thorns'); E.nova(k.fx, k.pos, 6, { spikes: 8, h: 1.6, life: 1.2, end: 'shatter' }); for (const e of k.aoe(k.pos, 6, 16, { kb: 12, up: 4, id: 'ice.thorns' })) f.add(e, 2); k.fx.sound('ice.shatter', k.pos); } });
  }, { req: ['skin'] }),
  T('hurl', 3, 'Cold Storage', 'throw', 'You can grab frozen enemies. Throwing one shatters it on impact and freezes the enemies around it.', (k, f) => {
    k.mod('hurl', { stats: (s) => { s.canGrabEnemies = true; s.maxGrabEnemyMass = Math.max(s.maxGrabEnemyMass, 600); } });
    k.move('hurl', 'grab', (e) => { const t = e.targets[0]; if (t && !e.prop) { k.log('hurl'); f.freeze(t, 4); } });
    let flying: Entity | null = null;
    const land = (t: Entity) => { if (flying !== t) return; flying = null;
      const p = t.position.clone(); E.nova(k.fx, p, 6, { spikes: 6, h: 1.5, life: 1.5 }); k.hit(t, 30, { id: 'ice.hurl' });
      for (const o of k.aoe(p, 6, 18, { id: 'ice.hurl', destr: 15 })) if (o !== t) f.freeze(o); k.fx.sound('ice.shatter', p); };
    k.onAny('kit:throwImpact', (e) => { if (e?.entity) land(e.entity); });
    k.move('hurl', 'throw', (e) => {
      const t = e.targets[0]; if (e.prop || !t) return; k.log('hurl'); flying = t;
      k.run((_, s) => { if (flying !== t) return false; if (s < 0.4) return; if (t.position.y - k.floor(t.position.x, t.position.z, t.position.y + 1) < 0.3 || s > 2.5) { land(t); return false; } });
    });
  }, { req: ['block'] }),
  T('stasis', 4, 'Cryostasis', 'defense', 'A blow that would drop you below a quarter health seals you in a cocoon of ice. You heal inside, untouchable, then burst out. Once a minute.', (k, f) => {
    k.guard((i) => {
      if (k.s.cocoon) return null;
      if (!(i.amount > 0)) return i;
      if (k.p.health - i.amount > k.p.maxHealth * 0.25 || !k.cd('stasis', 60)) return i;
      k.log('stasis'); const g = (k.s.cocoon = k.own(E.encase(k.fx, k.pos, 0.7, 2, 3)));
      k.status(k.p, 'root', 2.5, 1); k.every(0.25, 2.5, () => k.heal(0.04));
      k.after(2.5, () => { k.s.cocoon = null; g.shatter(1.5); k.p.removeStatus('root'); E.nova(k.fx, k.pos, 9, {}); for (const e of k.aoe(k.pos, 9, 25, { kb: 14, up: 5 })) f.freeze(e); k.fx.sound('ice.shatter', k.pos); });
      return null;
    });
  }, { req: ['thorns'] }),
  T('cleaver', 4, 'Icicle Cleave', 'melee', 'Each punch and kick flings a blade of ice forward, cutting enemies beyond arm\'s reach.', (k, f) => {
    k.move('cleaver', ['punch', 'kick', 'sprintAttack'], (e) => { if (!k.cd('cleaver', 0.25)) return; k.log('cleaver'); const from = k.chest(), d = flat(e.dir); const t = k.foes(from.clone().addScaledVector(d, 7), 6).find((x) => !e.targets.includes(x));
      f.lance(from.clone().addScaledVector(d, 2.5), t ? k.chest(t) : from.clone().addScaledVector(d, 16), 8, { size: 0.8, target: t, proc: true, chill: 1 }); });
  }, { req: ['hammer'] }),
  T('colossus', 6, 'Glacier Colossus', 'melee', 'Freezing or shattering enemies builds glacial armor on your body. Fully armored, you grow larger, shrug off damage, and every strike erupts ice under its target.', (k, f) => {
    let charge = 0, arm: Handle | null = null, until = 0;
    const gain = () => { if (arm) return; if (++charge < 5) return; charge = 0; k.log('colossus'); until = k.now + 15;
      arm = f.armor(8, 0.9); k.p.avatar.setScale(1.5); k.anim('roar', 0.8); E.nova(k.fx, k.pos, 10, { spikes: 10, h: 2.5, life: 2 }); k.fx.shake(0.5, 0.5); k.fx.sound('ice.burst', k.pos, 1, 0.6);
      k.status(k.p, 'empower', 15, 0.3); };
    const end = () => { if (!arm) return; arm.stop(); arm = null; k.p.avatar.setScale(1); };
    k.cleanup(end); k.hook('frozen', gain); k.hook('shattered', gain);
    k.run(() => { if (arm && k.now > until) end(); });
    k.guard((i) => (arm ? { ...i, amount: i.amount * 0.5, knockback: i.knockback?.clone().multiplyScalar(0.1) } : i));
    k.melee('colossus', (e) => { if (arm && k.cd('col', 0.6)) f.erupt(e.targets[0]?.position ?? k.pos.clone().addScaledVector(flat(e.dir), 3), 4, 12, { life: 1.5, n: 3 }); });
  }, { cap: true, req: ['cleaver'] }),
];

const lance: Tal[] = [
  T('fan', 0, 'Splinter Fan', '.lance', 'Each Frost Lance splits off two smaller splinters that seek other nearby enemies.'),
  T('brittle', 1, 'Brittle', 'passive', 'Frozen enemies take extra damage from every source, and killing one bursts it into a spray of chilling shards.', (k, f) => {
    k.amp((t, i) => (f.frozen(t) ? (k.log('brittle'), { ...i, amount: i.amount * 1.35 }) : i));
    k.onKill((e) => { if (f.chilled(e) && k.cd('brittle', 0.3)) { k.log('brittle'); const p = k.chest(e); E.impact(k.fx, p, 1.8); for (const o of k.aoe(p, 5, 12, { tags: ['proc'] })) f.add(o, 1.5); } });
  }),
  T('anchor', 1, 'Frost Anchor', '.lance', 'Frost Lance freezes the target\'s feet to the ground, rooting it in place.', (k, f) => {
    k.hook('lanceHit', (_: Vec3, e: Entity | null) => { if (e?.alive && !e.tags.has('flying') && k.cd('anchor' + e.id, 6)) { k.log('anchor'); f.root(e, 2); } });
  }, { req: ['fan'] }),
  T('splinter', 2, 'Piercing Lance', '.lance', 'Frost Lance punches straight through enemies and keeps going, hitting everything in its line.'),
  T('rimefall', 2, 'Weighted Wings', '.lance', 'Your ice drags flying enemies out of the sky. They crash down and take impact damage.', (k, f) => {
    k.onHit((e) => { if ((e.tags.has('flying') || e.position.y - k.floor(e.position.x, e.position.z) > 3) && !k.heavy(e) && k.cd('wings' + e.id, 4)) {
      k.log('rimefall'); f.freeze(e, 2); e.applyImpulse(V(0, -30, 0));
      k.run((dt, t) => { const fl = k.floor(e.position.x, e.position.z, e.position.y + 1); e.position.y = Math.max(fl, e.position.y - 30 * dt); if (e.position.y <= fl + 0.1 || t > 2) { E.impact(k.fx, e.position, 2); k.hit(e, 18, { id: 'ice.rimefall' }); k.status(e, 'stun', 1.5); return false; } }); } });
  }, { req: ['brittle'] }),
  T('icicle', 3, 'Great Icicle', '.lance', 'Every fourth Frost Lance is a massive icicle that explodes into a cluster of spikes.', undefined, { req: ['splinter'] }),
  T('creep', 3, 'Creeping Frost', 'passive', 'When an enemy freezes, frost creeps across the ground to the two nearest enemies and chills them.', (k, f) => {
    k.hook('frozen', (e: Entity) => { if (!k.cd('creep', 0.5)) return; for (const o of k.near(e.position, 12, 3).filter((x) => x !== e && !f.frozen(x)).slice(0, 2)) {
      k.log('creep'); const a = k.ground(e.position), b = k.ground(o.position), n = Math.ceil(a.distanceTo(b) / 1.5);
      for (let i = 1; i <= n; i++) k.fx.decal(k.ground(a.clone().lerp(b, i / n)), 1.1, { delay: i * 0.05, grow: 0.3, life: 5 });
      k.after(n * 0.05, () => { f.add(o, 2); k.hit(o, 5); }); } });
  }, { req: ['anchor'] }),
  T('rebound', 4, 'Ricochet Shards', '.lance', 'When Frost Lance hits, three shards ricochet onward to other enemies.', (k, f) => {
    k.hook('lanceHit', (p: Vec3, e: Entity | null) => { for (const o of k.near(p, 18, 4).filter((x) => x !== e).slice(0, 3)) { k.log('rebound'); f.lance(p, k.chest(o), 6, { size: 0.45, target: o, proc: true }); } });
  }, { req: ['icicle'] }),
  T('cascade', 5, 'Shatter Cascade', 'passive', 'Hitting a frozen enemy with Frost Lance shatters it, and the blast shatters other frozen enemies nearby in a chain.', (k, f) => {
    const chain = (e: Entity, depth: number) => { if (!f.shatter(e, 24, 5) || depth > 4) return; for (const o of k.foes(e.position, 9)) if (f.frozen(o)) k.after(0.15, () => chain(o, depth + 1)); };
    k.hook('lanceHit', (_: Vec3, e: Entity | null) => { if (e && f.frozen(e)) { k.log('cascade'); chain(e, 0); } });
  }, { req: ['creep'] }),
  T('crown', 6, 'Winter Crown', '.lance', 'In combat, six lances of ice grow in an arc above your shoulders. Each Frost Lance you throw looses one of them at a different enemy, freezing it on impact.', (k, f) => {
    const slots: (Ice | null)[] = Array(6).fill(null); let regrow = 0, awake = -1;
    const at = (i: number, out: Vec3) => { const a = ((i % 2 ? 1 : -1) * (0.35 + (i >> 1) * 0.5)); return out.set(Math.sin(a) * 1.3, 1.9 + Math.cos(a) * 0.9, 0.5).applyAxisAngle(UP, k.p.yaw).add(k.pos); };
    k.every(1, Infinity, () => { if (k.foes(k.pos, 40).length) awake = k.now + 6; });
    k.run((dt) => { regrow -= dt; const on = k.now < awake; slots.forEach((s, i) => {
      if (!on) { if (s) { s.stop(0.5); slots[i] = null; } return; }
      if (!s && regrow <= 0) { slots[i] = s = k.fx.ice('lance', at(i, V()), 0.6, { life: Infinity, grow: 0.5 }); regrow = 0.5; }
      if (s) { at(i, s.pos); s.quat.setFromUnitVectors(UP, k.fwd().setY(0.6).normalize()); } }); });
    k.cleanup(() => slots.forEach((s) => s?.stop(0.2)));
    const loose = () => { const i = slots.findIndex((s) => s); if (i < 0) return; const t = k.near(k.aim(80).point, 25, 6).filter((e) => !f.frozen(e)); const e = t[i % Math.max(1, t.length)]; if (!e) return;
      const s = slots[i]!; slots[i] = null; s.alive = false; regrow = Math.max(regrow, 1.2); k.log('crown'); f.lance(s.pos, k.chest(e), 18, { size: 0.9, target: e, freeze: true, proc: true, splash: 3 }); };
    k.hook('lanceHit', loose);
  }, { cap: true, req: ['rebound'] }),
];

const glacier: Tal[] = [
  T('surge', 0, 'Glacial Surge', '', 'Unlocks Glacial Surge: a ridge of ice erupts through the ground ahead.', undefined, { grants: 'surge', icon: I.surge }),
  T('blackice', 1, 'Black Ice', '.surge', 'Glacial Surge leaves a sheet of black ice. Enemies running across it slip and fall.', (k, f) => {
    k.hook('surge', (from: Vec3, dir: Vec3, len: number) => { for (let s = 4; s < len; s += 7) k.after(s / 30, () => f.surface(from.clone().addScaledVector(dir, s), 4.5, 12, { quiet: true })); });
    k.every(0.5, Infinity, () => { for (const p of f.patches) for (const e of k.foes(p.c, p.r)) if (!k.heavy(e) && !f.frozen(e) && k.chance(0.25) && k.cd('slip' + e.id, 5)) { k.log('blackice'); k.status(e, 'stun', 1.2); e.applyImpulse(V(rnd(-3, 3), 4, rnd(-3, 3))); k.fx.glints(e.position, 10, 3); } });
  }, { req: ['surge'] }),
  T('rampart', 1, 'Ice Rampart', '', 'Unlocks Ice Rampart: raise a wall of ice that blocks enemies and their attacks.', undefined, { grants: 'rampart', icon: I.wall }),
  T('fork', 2, 'Forked Fissure', '.surge', 'Glacial Surge splits into three ridges that fan out across the street.', (k, f) => {
    k.hook('surge', (from: Vec3, dir: Vec3, len: number, h0: number, h1: number, g: E.Group) => { k.log('fork'); for (const s of [-1, 1]) f.ridge(from, rot(dir, s * 0.4), len * 0.75, h0, h1 * 0.7, 18, { g, id: 'ice.surge', onHit: (e) => k.fire('surgeHit', e) }); });
  }, { req: ['blackice'] }),
  T('calving', 2, 'Calving', '.rampart', 'When Ice Rampart expires, or when you strike it, it collapses forward onto enemies in a wave of ice boulders.', (k, f) => {
    const calve = (W: Wall) => { if ((W as any).done) return; (W as any).done = true; k.log('calving'); W.g.shatter(1.4); W.until = 0;
      for (let i = 1; i <= 3; i++) k.after(i * 0.15, () => { const p = W.c.clone().addScaledVector(W.dir, i * 4); k.fx.shards(p.clone().setY(p.y + 1), 25, 10, 0.4, { dir: W.dir, spread: W.w * 0.3, kind: 'chunk' }); k.fx.groundFog(p, W.w * 0.5, 8);
        for (const e of k.aoe(p, W.w * 0.5, 14, { kb: 10, from: W.c, destr: 20, id: 'ice.calving' })) f.add(e, 1.5); });
      k.fx.sound('collapse', W.c, 0.8); k.fx.shake(0.4); };
    k.hook('wallEnd', calve);
    k.melee('calving', () => { for (const W of (k.s.walls ?? []) as Wall[]) if (W.g.alive && W.c.distanceTo(k.pos) < 7) calve(W); });
  }, { req: ['rampart'] }),
  T('heave', 3, 'Frost Heave', '.surge', 'Water in walls and pavement freezes and expands. Glacial Surge and your eruptions crack open nearby walls, and frozen props burst.', (k, f) => {
    k.hook('surgeEnd', (p: Vec3) => { k.log('heave'); for (let i = 0; i < 4; i++) k.after(0.3 + i * 0.25, () => { const q = p.clone().add(V(rnd(-6, 6), 0, rnd(-6, 6))); f.erupt(q, k.L(2.5, 6), 12, { destr: k.L(25, 60), life: 2.5 }); });
      for (const pr of k.ctx.props.query(p, 12).slice(0, 8)) if (pr.kind !== 'ice' && !pr.held) { pr.damage(k.info(60)); E.impact(k.fx, pr.position, 2); } });
  }, { req: ['fork'] }),
  T('impale', 3, 'Impaler', '.surge', 'Enemies thrown up by Glacial Surge come down on a bed of fresh spikes.', (k, f) => {
    let n = 0; k.hook('surge', () => (n = 0));
    k.hook('surgeHit', (e: Entity) => { if (n++ > 6) return; k.log('impale'); k.after(0.8, () => { if (e.alive) { f.erupt(e.position, 2.2, 14, { n: 2, up: 2, life: 1.5 }); f.root(e, 1.5); } }); });
  }, { req: ['surge'] }),
  T('fortress', 4, 'Winter Fortress', '.rampart', 'Ice Rampart raises two more walls at your flanks. Standing inside slowly restores health and regrows frost armor.', (k, f) => {
    k.every(1, Infinity, () => { if (((k.s.walls ?? []) as Wall[]).some((w) => w.g.alive && w.c.distanceTo(k.pos) < 12)) { k.heal(0.03); if (!k.p.statuses.has('shield')) k.status(k.p, 'shield', 10, 10); } });
  }, { req: ['calving'] }),
  T('aftershock', 5, 'Pressure Ridge', '.surge', 'A second after Glacial Surge lands, all of its ice detonates outward in a storm of shards.', (k, f) => {
    k.hook('surgeEnd', (_: Vec3, __: Vec3, g: E.Group) => k.after(1.2, () => { k.log('aftershock'); const hit = new Set<Entity>();
      g.pieces.forEach((p, i) => { if (i % 3) return; for (const e of k.foes(p.pos, 5)) if (!hit.has(e)) { hit.add(e); k.hit(e, 20, { id: 'ice.aftershock', kb: 8, up: 4, from: p.pos }); f.add(e, 2); } });
      g.shatter(1.3); k.fx.sound('ice.shatter', k.pos, 1, 0.7); k.fx.shake(0.4); }));
  }, { req: ['impale'] }),
  T('iceage', 6, 'Ice Age', '.surge', 'Glacial Surge ends by heaving a towering glacier out of the earth. It stands for several seconds, freezing the district around it, then calves apart.', (k, f) => {
    k.hook('surgeEnd', (p: Vec3, dir: Vec3) => { if (!k.cd('iceage', 15)) return; k.log('iceage');
      const g = k.own(E.group()); const c = k.ground(p.clone().addScaledVector(dir, 6));
      g.pieces.push(k.fx.ice('crag', c, 32, { grow: 1.4, life: 9, frost: 0.5 }));
      for (let i = 0; i < 9; i++) { const a = (i / 9) * 6.28, d = V(Math.cos(a), 0, Math.sin(a)); g.pieces.push(k.fx.ice(i % 2 ? 'crag' : 'slab', k.ground(c.clone().addScaledVector(d, rnd(9, 15))), rnd(10, 20), { grow: 1, delay: 0.2 + i * 0.08, life: 9, dir: d.multiplyScalar(0.4).setY(1) })); }
      k.fx.shake(0.9, 1.5); k.fx.sound('collapse', c, 1, 0.6); k.fx.groundFog(c, 30, 40, { size: 8, life: 4 });
      for (const e of k.aoe(c, 22, 60, { up: 18, kb: 12, destr: 90, id: 'ice.iceage', tags: ['ultimate', 'aoe'] })) f.freeze(e, 4);
      f.surface(c, 35, 16, { walls: true }); k.ctx.events.emitAny('ground:cut', { id: 'ice.iceage', x: c.x, z: c.z, r: 14, duration: 30 }); k.own(E.linger(k.fx, c, 25, 7, 14));
      k.every(1, 6, () => { for (const e of k.dot(c, 35, 6)) f.add(e, 1.5); }, false);
      k.after(7, () => { g.shatter(1.5); k.fx.shards(c.clone().setY(c.y + 12), 40, 22, 1.6, { kind: 'chunk', spread: 8, floor: c.y, life: 3 }); E.nova(k.fx, c, 30, {}); k.aoe(c, 32, 50, { kb: 16, up: 6, destr: 70, id: 'ice.iceage' }); k.fx.shake(0.8, 0.8); k.fx.sound('ice.shatter', c, 1, 0.5); });
    });
  }, { cap: true, req: ['heave'] }),
];

const drift: Tal[] = [
  T('skate', 0, 'Ice Slide', 'sprint', 'Sprinting lays a track of ice under your feet and you skate along it far faster than you can run.'),
  T('floe', 1, 'Floe Walker', 'sprint', 'Water freezes beneath your feet, so you can run and skate across the bay.', undefined, { req: ['skate'] }),
  T('gale', 0, 'Arctic Gale', '', 'Unlocks Arctic Gale: hold to blow a freezing wind.', undefined, { grants: 'gale', icon: I.gale }),
  T('slip', 1, 'Cold Slip', 'dodge', 'Dodging becomes a long, low slide on ice that leaves a frozen slick and chills enemies you pass.', (k, f) => {
    k.move('slip', 'dodge', (e) => { if (e.cancelled || !k.p.onGround) return; e.cancelled = true; k.log('slip');
      const d = flat(e.dir), from = k.pos.clone(), to = k.ground(from.clone().addScaledVector(d, k.L(9, 14)));
      k.status(k.p, 'invulnerable', 0.35); k.anim('dash', 0.35); k.fx.sound('whoosh', from, 0.7);
      k.fx.decal(from.clone().lerp(to, 0.5), 1.5, { kind: 'glaze', along: d, stretch: 4, grow: 0.3, life: 6 });
      for (const t of k.line(k.chest(), to.clone().setY(to.y + 1), 2)) { f.add(t, 2); k.hit(t, 6); }
      k.dash(to, 0.3, () => f.surface(k.pos, 3.5, 6, { quiet: true }), (p) => k.fx.mist(p, 0.3, 1, { size: 0.6, life: 0.8 }));
    }, 'before');
  }),
  T('pillar', 2, 'Upthrust', 'jump', 'Jump again in midair and a pillar of ice punches up beneath you, launching you higher.', (k) => {
    k.p.locomotion.airJumps += 1;
    k.move('pillar', 'jump', (e) => { if (e.step < 1 || e.cancelled) return; k.log('pillar'); const g = k.ground(k.pos), h = Math.min(14, k.pos.y - g.y);
      k.p.velocity.y = Math.max(k.p.velocity.y, k.p.locomotion.jumpSpeed * 1.5);
      if (h > 0.5) k.fx.ice('spire', V(g.x, k.pos.y - h - 0.5, g.z), h + 0.5, { sx: Math.min(1, 5 / h + 0.3), sz: Math.min(1, 5 / h + 0.3), grow: 0.15, life: 1.2, end: 'shatter' });
      k.fx.mist(k.pos, 0.6, 5, { size: 1 }); k.fx.sound('ice.spike', k.pos); });
  }, { req: ['slip'] }),
  T('crosswind', 2, 'Crosswind', '.gale', 'Arctic Gale widens and shoves enemies backward, carrying hailstones that batter them.', (k, f) => {
    k.hook('gale', (from: Vec3, dir: Vec3, range: number) => { const d = dir.clone().add(V(rnd(-0.4, 0.4), rnd(-0.1, 0.1), rnd(-0.4, 0.4))).normalize(); f.lance(from, from.clone().addScaledVector(d, range), 5, { size: 0.35, proc: true, speed: 45 }); });
  }, { req: ['gale'] }),
  T('comet', 3, 'Hailfall Landing', 'jump', 'Attacking in midair or landing from a height drives you down inside a mass of ice that blasts the ground into a frozen crater. You take no fall damage.', (k, f) => {
    k.p.locomotion.noFallDamage = true;
    const slam = (pw: number) => { if (!k.cd('comet', 1)) return; k.log('comet'); const r = 5 + pw * 7; E.nova(k.fx, k.pos, r, { spikes: 8 + Math.round(pw * 6), h: 1.5 + pw * 2.5, life: 2.5 });
      for (const e of k.aoe(k.pos, r, 15 + pw * 25, { kb: 10, up: 6, destr: 10 + pw * 35, id: 'ice.comet' })) f.add(e, 2.5); f.surface(k.pos, r, 8); k.fx.shake(0.3 + pw * 0.4); if (pw > 0.5) k.ctx.events.emitAny('ground:cut', { id: 'ice.comet' + (cutN++ % 4), x: k.pos.x, z: k.pos.z, r: r * 0.4, duration: 20 }); k.fx.sound('ice.burst', k.pos); };
    k.move('comet', 'land', (e) => { const sp = (e as any).speed ?? (e.step ? 30 : 0); if (sp > 18) slam(Math.min(1, (sp - 14) / 30)); });
    k.move('comet', 'airAttack', (e) => { const g = k.ground(k.pos), h = k.pos.y - g.y; if (e.step === 1 && h < 1.5) { slam(0.6); return; } if (h < 3) return;
      const to = k.ground(k.pos.clone().addScaledVector(k.fwd(), Math.min(10, h)));
      k.dash(to, Math.max(0.15, h / 50), () => slam(Math.min(1, 0.3 + h / 30)), (p) => k.fx.mist(p, 0.5, 2, { size: 1, life: 0.8 })); });
  }, { req: ['pillar'] }),
  T('skyway', 4, 'Skyway', 'jump', 'Hold jump while skating off the ground to grow a bridge of ice through the air. Look up or down to climb or descend.', undefined, { req: ['floe'] }),
  T('whiteout', 4, 'Whiteout', '', 'Unlocks Whiteout: a blizzard that freezes everything inside and then shatters it.', undefined, { grants: 'whiteout', icon: I.storm, req: ['crosswind'] }),
];
const driftCap = T('eye', 6, 'Eye of the Storm', '.whiteout', 'Whiteout travels with you. Inside it you skate faster, your cooldowns recover quicker, and house-sized hailstones pound the strongest enemies.', (k, f) => {
  k.hook('storm', () => { k.log('eye'); k.status(k.p, 'haste', 9, 0.4); });
  k.hook('stormTick', (st: { center: Vec3 }, r: number, i: number) => { k.cooldown('*', 0.5); if (i % 3) return;
    const t = k.foes(st.center, r).sort((a, b) => b.maxHealth - a.maxHealth)[0]; f.hail(t ? t.position : st.center.clone().add(V(rnd(-10, 10), 0, rnd(-10, 10))), 3, 35, { big: true, r: 8, height: 45, time: 0.9, chill: 4, destr: 50 }); });
}, { cap: true, req: ['whiteout'] });

drift.push(driftCap);

const tree = buildTree('ice', [
  { id: 'lance', icon: I.lance, talents: lance }, { id: 'glacier', icon: I.surge, talents: glacier },
  { id: 'rime', icon: I.fist, talents: rime }, { id: 'drift', icon: I.slide, talents: drift },
]);

function install(k: Kit) {
  const f = new Frost(k);
    // walls stop attacks crossing them
  k.guard((i) => {
    const src = i.source; if (!src || !k.s.walls?.length) return i;
    for (const W of k.s.walls as Wall[]) {
      if (!W.g.alive) continue;
      const a = (k.pos.x - W.c.x) * W.dir.x + (k.pos.z - W.c.z) * W.dir.z, b = (src.position.x - W.c.x) * W.dir.x + (src.position.z - W.c.z) * W.dir.z;
      if (a * b < 0 && src.position.distanceTo(W.c) < 60) { const t = a / (a - b), x = k.pos.clone().lerp(src.position, t); if (x.distanceTo(W.c) < W.w / 2 + 1) { if (k.cd('wfx', 0.2)) E.impact(k.fx, x.setY(W.c.y + 1.5), 0.8, W.dir, { decal: false }); return src.tags.has('boss') ? { ...i, amount: i.amount * 0.5 } : null; } }
    }
    return i;
  });
  // breath and drifting cold around a practised wielder
  if (k.m > 0.2) k.every(0.4, Infinity, () => { if (k.p.alive && k.p.onGround) k.fx.groundFog(k.pos, 1 + k.m * 1.5, k.m * 2, { speed: 0.8, alpha: 0.18, size: 0.7, life: 2 }); });
  movement(k, f);
  tree.install(k);
}

function preview(ctx: GameContext, at: Vec3) {
  const fx = getFx(ctx); const was = { q: fx.quiet, a: fx.autoClock }; fx.quiet = true; fx.autoClock = true;
  let g = E.group(); const offs: (() => void)[] = []; let live: Handle[] = [];
  const right = V(1, 0, 0).applyQuaternion(ctx.camera.quaternion).setY(0).normalize();
  const P = (x: number, y = 0, z = 0) => at.clone().addScaledVector(right, x).add(V(-right.z * z, y, right.x * z));
  const cycle = () => {
    g.stop(0.5); g = E.group(); const G = g; const on = (t: number, fn: () => void) => offs.push(fx.after(t, fn));
    G.decals.push(fx.decal(at, 7, { grow: 1.5, life: 8 }));
    live.push(E.linger(fx, at, 6, 7, 8));
    for (let i = 0; i < 3; i++) on(0.2 + i * 0.3, () => { const s = P(-7, 2.5, 1), e = P(-1 + i, 0.3, 0); const b = E.bolt(fx, s, V().subVectors(e, s), 0.9); live.push(b);
      offs.push(fx.run((_, t) => { const u = Math.min(1, t / 0.3); b.pos.lerpVectors(s, e, u); if (u >= 1) { b.stop(); E.impact(fx, e, 1.3); return false; } })); });
    on(1.3, () => E.ridge(fx, P(-5), right, 9, 1, 3.5, { g: G, life: 6, speed: 14 }));
    on(2.0, () => E.cluster(fx, P(1.5, 0, -1), 7.5, { g: G, life: 6, n: 6, grow: 0.5 }));
    on(3.2, () => { const s = E.blizzard(fx, at, 7, 3, { height: 7, power: 0.7 }); live.push(s); });
    on(6.3, () => { G.pieces.forEach((p) => (p.stress = 1)); });
    on(6.8, () => { G.shatter(1); E.nova(fx, at, 7, { life: 0.5, g: G }); });
  };
  cycle(); let next = 8.5;
  const loop = fx.run((_, t) => { if (t > next) { next += 8.5; offs.length = 0; live = []; cycle(); } });
  return () => { loop(); offs.forEach((o) => o()); live.forEach((h) => h.stop(0.1)); g.pieces.forEach((p) => (p.alive = false)); g.stop(0.1); fx.quiet = was.q; fx.autoClock = was.a; };
}

export const ice: PowerDef = {
  id: 'ice', name: 'Ice Control', tagline: 'Freeze the city solid, then break it.',
  description: 'Pull the heat out of air, water and stone. Chill enemies until they freeze, raise glaciers through the streets, skate across the bay and bury whole blocks in a blizzard.',
  color: '#a9cfe0', color2: '#eef5f8', damageType: 'cold', icon: icon(I.flake),
  branches: [
    { id: 'lance', name: 'Frostbite', description: 'Lances, spreading chill and shattering chains.' },
    { id: 'glacier', name: 'Glacier', description: 'Eruptions, walls and crushing masses of ice.' },
    { id: 'rime', name: 'Rime', description: 'Ice-clad fists, thrown blocks and frozen armor.' },
    { id: 'drift', name: 'Drift', description: 'Skating, frozen crossings and winter storms.' },
  ],
  baseAbility: 'ice.lance', abilities, talents: tree.nodes,
  install: (rt) => install(new Kit(rt, 'ice')),
  preview, previewDistance: 17, previewHeight: 3,
};
