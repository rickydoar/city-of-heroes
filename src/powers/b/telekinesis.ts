import * as THREE from 'three';
import type { Entity } from '@/contracts';
import { isProp, type Body, type Grip, type Kit } from './core/kit';
import { halo, own, ripple, trig, volley, wave } from './core/moves';
import { tree, type Act } from './core/tree';
import { airstream, dome, floatRocks, hold, satellites, tremor } from './fx/effects';
import { easeIn, easeOut, lerp, pal, rand, randDir, ringDir, V } from './fx/fx';

// Telekinesis emits no light: it shows as displaced air, dust and grit.
export const TK = pal('#c9c4d8', '#77748a', 1.8, true);
const HAZE = new THREE.Color(0.46, 0.44, 0.42), GRIT = new THREE.Color(0.16, 0.145, 0.13), VAPOR = new THREE.Color(0.58, 0.54, 0.49);

/** A travelling front of compressed air. */
function front(k: Kit, from: THREE.Vector3, dir: THREE.Vector3, len: number, w: number, dur = 0.35) {
  const A = from.clone(), d = dir.clone().normalize(), side = V().crossVectors(d, V(0, 1, 0)).normalize();
  for (let i = 0; i < (w > 3 ? 3 : 1); i++) k.fx.later(i * 0.07 + 0.001, () => k.fx.temp('front', { power: 1.7, wobble: 0.12 }, dur, (m, t) => {
    const e = easeOut(t), s = lerp(0.6, w * (1 - i * 0.2), e);
    m.pos.copy(A).addScaledVector(d, len * e); m.face(d); m.scale(s, s * 0.45, s); m.alpha = (1 - t * t) * (1 - i * 0.25);
  }));
  // Streaks of vapour torn along by the push.
  for (let i = 0, n = k.fx.n(w > 3 ? 70 : 10); i < n; i++) {
    const f = rand(0, 0.7), p = A.clone().addScaledVector(d, len * f).add(randDir().multiplyScalar(w * (0.3 + f)));
    p.y = Math.max(p.y, k.floorY(p) + 0.3);
    k.fx.puff({ p, v: d.clone().multiplyScalar(len * rand(2, 3.5)), color: VAPOR, size: 0.015 + w * 0.006, life: rand(0.2, 0.4), shape: 'streak', stretch: 0.04, alpha: 0.22, delay: f * dur * 0.5 });
  }
  if (w > 3) for (let i = 1; i <= 4; i++) k.fx.later(i * dur * 0.15, () => { const p = k.ground(A.clone().addScaledVector(d, (len * i) / 5)); k.fx.debris(p, 6, 8, 0.12, { dir: d, radius: w * 0.6 }); k.fx.ejecta(p, 3, 30, d); });
  // Helical streamlines of disturbed air mark the path of the push.
  const up = V().crossVectors(side, d), strands = w > 3 ? 6 : 3, sd = rand(0, 9);
  k.fx.anim(dur + 0.35, (t01) => {
    const head = easeOut(t01 * 1.6), tail = easeIn(t01);
    for (let i = 0; i < strands; i++) {
      const ph = (i / strands) * 6.283 + sd;
      const pts = k.fx.path(20, (q, o) => { const f = lerp(tail, head, q), rr = w * (0.15 + f * 0.75), a = ph + f * 5; o.copy(A).addScaledVector(d, len * f).addScaledVector(side, Math.cos(a) * rr).addScaledVector(up, Math.sin(a) * rr * 0.6); });
      k.fx.ribbon(pts, (q) => (0.15 + w * 0.13) * (0.5 + q), VAPOR, (q) => Math.sin(q * Math.PI) * 0.5 * (1 - t01), 'flow', sd + i, true);
    }
  });
  k.fx.warp(A.clone().addScaledVector(d, len * 0.4), w * 1.6, dur + 0.1);
  const big = w > 3;
  for (let i = 0, n = k.fx.n(big ? 14 + w * 3 : 6); i < n; i++) {
    const f = rand(0.15, 1), p = A.clone().addScaledVector(d, len * f).addScaledVector(side, rand(-1, 1) * w * (0.3 + f));
    p.y = k.floorY(p) + 0.4 + w * 0.1;
    k.fx.puff({ p, v: d.clone().multiplyScalar(rand(10, 22)).add(V(0, rand(0.5, 2.5), 0)), color: HAZE, size: 0.4 + w * 0.1, size2: 1 + Math.min(w, 12) * 0.35, life: rand(0.9, 1.6), drag: 3, alpha: big ? 0.42 : 0.22, shape: i % 2 ? 'smoke' : 'haze', delay: f * dur * 0.6 });
  }
  for (let i = 0, n = k.fx.n(big ? 120 : 14); i < n; i++) {
    const f = rand(0.1, 0.9), p = A.clone().addScaledVector(d, len * f).addScaledVector(side, rand(-1, 1) * w * f);
    p.y = k.floorY(p) + rand(0.1, big ? 1.5 : 0.8);
    k.fx.puff({ p, v: d.clone().multiplyScalar(rand(15, 35)).add(V(rand(-3, 3), rand(1, 6), rand(-3, 3))), color: GRIT, size: rand(0.02, 0.05), life: rand(0.5, 1.1), drag: 1.5, grav: 12, shape: 'streak', stretch: 0.025, alpha: 0.8, delay: f * dur * 0.5 });
  }
}
function knock(k: Kit, p: THREE.Vector3, r = 1.5) {
  k.fx.warp(p, r * 2, 0.3); k.fx.billow(p, r * 0.8, 2, 0x8a8076, 1.4); k.fx.debris(p, 4 + r * 3, 5 + r * 2, 0.1 + r * 0.05);
  k.fx.ejecta(p, r, 14 + r * 8);
}
function crash(k: Kit, p: THREE.Vector3, r: number) {
  const g = k.ground(p);
  knock(k, p, r * 0.6); k.fx.plume(g, r, 2.2); k.fx.scorch(g, TK, r * 0.9, 5); k.fx.ring(g, TK, r * 1.4, 0.45);
}
const held = new WeakMap<Body, { seen: number }>();
/** Strain on a held body, refreshed every frame: swirling compressed air and grit. */
function strain(k: Kit, b: Body, seed = 0, a = 0.5) {
  const fx = k.fx, r = isProp(b) ? b.radius : Math.max(b.radius, b.height * 0.5);
  let h = held.get(b);
  if (!h || fx.time - h.seen > 0.15) {
    const st = (h = { seen: fx.time }); held.set(b, st);
    const c = V();
    hold(fx, () => (fx.time - st.seen > 0.15 || k.disposed ? null : k.center(b, c)), r, 60, Math.min(1, a * 1.6));
  }
  h.seen = fx.time;
  if (a >= 0.6 || (a >= 0.5 && seed % 3 === 1)) airstream(fx, k.sock(seed % 2 ? 'handR' : 'handL'), k.center(b), 0.25 + r * 0.2, a, seed);
}
/** Rip a piece out of whatever is under the crosshair: wall or street. */
function tear(k: Kit, size: number, at?: THREE.Vector3, quiet = false): Grip | null {
  let p: THREE.Vector3, kind = 'slab';
  const { origin, dir } = k.p.aimRay();
  const w = at ? null : k.ctx.world.raycast(origin, dir, 45);
  if (w && w.normal.y < 0.6) { p = w.point.clone().addScaledVector(w.normal, size * 0.8); kind = 'rubble'; k.smash(w.point, size * 1.5, 10 + size * 8); k.fx.crackWall(w.point, w.normal, size * 2); k.fx.debris(w.point, 10, 6, 0.25, { dir: w.normal }); k.fx.smokePuff(w.point, size, 5, 0x857c72, { speed: 3 }); }
  else { p = k.ground(at ?? w?.point ?? k.pos.clone().addScaledVector(k.fwd(), 5)); k.smash(p, size * 1.5, 8 + size * 6); if (quiet) { k.fx.dust(p, size * 1.2, 3, undefined, { size: Math.min(3, size), alpha: 0.35 }); k.fx.ejecta(p, size, 20); k.fx.debris(p, 5, 7, 0.2); } else crash(k, p, size * 1.5); p.y += size * 0.4; }
  const q = k.spawnProp(kind, p, size);
  return q ? k.grip(q, { stiff: 6, maxTime: 14 }) : null;
}
/** Grit and dust lifting off the ground beneath a suspended body. */
function updraft(k: Kit, at: THREE.Vector3) {
  const g = k.ground(at);
  for (let i = 0, n = k.fx.n(10); i < n; i++) k.fx.puff({ p: g.clone().add(V(rand(-1, 1), 0.1, rand(-1, 1))), v: V(0, rand(2, 6), 0), color: GRIT, size: rand(0.02, 0.05), life: 1, swirl: g, swirlSpeed: 4, shape: 'streak', stretch: 0.04 });
  k.fx.puff({ p: g.clone().setY(g.y + 0.5), v: V(0, 2.5, 0), color: HAZE, size: 0.6, size2: 1.6, life: 1.4, alpha: 0.25, shape: 'haze' });
}
const massDmg = (g: Grip, base: number) => base * (0.7 + Math.min(1.5, Math.sqrt(g.body.mass) / 50));

// ---------------- actives ----------------
const repulse: Act = {
  id: 'repulse', name: 'Repulse', icon: 'wave', cd: 6, cost: 15, range: 25, anim: 'castTwo', slot: 'slot1',
  desc: 'Shove everything in front of you away with a wall of force. Enemies, cars and debris go flying.',
  cast(k) {
    const d = k.fwd(), len = k.lv(14, 30), w = k.lv(4, 9), o = k.chest();
    k.castFx(o.clone().addScaledVector(d, 1)); k.fx.sound('telekinesis.push', o, 1, 0.8); k.fx.shake(0.25 + k.m * 0.3);
    const all = k.use('omni');
    const push = (e: Entity) => {
      const away = all ? e.position.clone().sub(k.pos).setY(0).normalize() : d;
      k.hit(e, 22, { kb: away.clone().multiplyScalar(k.lv(20, 32)), up: 6, status: ['stun', 0.8] });
      if (k.has('whiplash')) k.later(0.35, () => {
        const c = k.center(e), hitW = k.ctx.world.raycast(c, away, 4 + e.radius), other = k.foes(c, 2.5).find((f) => f !== e);
        if ((hitW || other) && k.use('whiplash')) { k.hit(e, 18, { status: ['stun', 2] }); if (other) k.hit(other, 12, { status: ['stun', 1.5] }); knock(k, c, 2); if (hitW) k.smash(hitW.point, 3, 20); }
      });
    };
    if (all) {
      k.fx.shellPop(o, TK, 1, len * 0.7, 0.5); k.fx.ring(k.ground(k.pos), TK, len * 0.7, 0.5); k.fx.shockwall(k.ground(k.pos), TK, len * 0.7, 1.6); k.fx.dust(k.ground(k.pos), len * 0.5, 10, undefined, { size: 2.5, alpha: 0.35 }); k.fx.debris(k.ground(k.pos), 40, 14, 0.18, { radius: 8 }); k.fx.ejecta(k.ground(k.pos), 6, 120);
      ripple(k, k.pos, len * 0.7, 0.4, push); k.shoveProps(k.pos, len * 0.7, 26, 8, k.lv(2000, 20000), 20); k.smash(k.pos, len * 0.6, 10 + k.m * 25);
    } else {
      front(k, o, d, len, w, 0.5); k.fx.screen?.shockwave(o.clone().addScaledVector(d, len * 0.4), 0.4, 0.4, w * 2);
      for (const e of k.inCone(d, len, 0.6)) k.later(0.02 + e.position.distanceTo(k.pos) / 80, () => push(e));
      for (const q of k.props(k.pos.clone().addScaledVector(d, len / 2), len / 2 + 2, k.lv(2000, 20000)).sort((a, b) => b.mass - a.mass).slice(0, 16)) q.launch(d.clone().multiplyScalar(rand(22, 32)).add(V(rand(-3, 3), rand(5, 10), rand(-3, 3))), k.p, k.info(15, { tags: ['thrown'] }));
      for (let i = 1; i <= 3; i++) k.smash(o.clone().addScaledVector(d, (len * i) / 3), w, 8 + k.m * 25, d);
    }
    if (k.use('recoil')) k.later(0.9, () => {
      const fs = all ? k.foes(k.pos, len) : k.inCone(d, len * 1.6, 0.8);
      for (const e of fs) { k.pull(e, k.pos.clone().addScaledVector(d, 3), 26); e.applyImpulse(V(0, 5, 0)); k.zap(e, 10); k.fx.warp(k.center(e), 2.5, 0.3); }
      k.fx.implode(k.chest(), TK, 8, 40, 0.35);
    });
    if (k.use('bulldoze')) wave(k, k.pos, d, 45, 6, 35, (p, i) => {
      k.fx.dust(p, 4, 1, undefined, { alpha: 0.35 }); k.fx.debris(p, 5, 9, 0.3, { radius: 4 }); k.smash(p, 6, 35, d);
      if (i % 2 === 0) { k.fx.scorch(p, TK, 5, 6); k.fx.warp(p.clone().add(V(0, 2, 0)), 8, 0.4); const g = tear(k, 1.6, p.clone().add(k.right().multiplyScalar(rand(-4, 4))), i % 4 !== 0); g?.hurl(p.clone().addScaledVector(d, 14), 35, 15, { trail: false }); }
      k.shoveProps(p.clone().addScaledVector(d, -4), 7, 30, 10, 30000, 4);
    }, (e) => k.hit(e, 25, { kb: d.clone().multiplyScalar(25), up: 12 }), 4);
  },
};

const suspend: Act = {
  id: 'suspend', name: 'Suspension', icon: 'hand', cd: 12, cost: 20, range: 50, anim: 'lift', slot: 'slot2',
  desc: 'Seize a group of enemies with your mind, hold them helpless in the air, then slam them down.',
  cast(k) {
    const at = k.aimGround(50, 4), R = k.lv(7, 16), dur = 3.5;
    const foes = k.nearest(at, R).slice(0, Math.round(k.lv(4, 14)));
    if (!foes.length) { const f = k.nearest(k.pos, 40)[0]; if (!f) return false; foes.push(...k.nearest(f.position, R).slice(0, 6)); at.copy(k.ground(f.position)); }
    k.castFx(); k.fx.decal('sigil', at, TK, R, dur, 1.6); k.fx.sound('telekinesis.grab', at, 1, 0.8);
    const gs: Grip[] = [];
    for (const e of foes) { if (k.movable(e, k.lv(600, 8000))) { const g = k.grip(e, { stiff: 4 }); gs.push(g); k.fx.dust(e.position, 1.5, 4); } else { k.hit(e, 15, { status: ['stun', 1.5] }); } }
    const base = gs.map((g) => g.pos.clone());
    const squeeze = k.has('constrict');
    own(k, floatRocks(k.fx, at, Math.min(R, 9), 24 + k.m * 30, 5, dur + 0.2, 0.13));
    k.fx.ring(at, TK, R, 0.6);
    k.zone(dur, 0.5, () => {
      gs.forEach((g, i) => {
        if (!g.held || isProp(g.body)) return;
        if (squeeze && k.use('constrict')) { k.zap(g.body, 5, { status: ['vulnerable', 2, 0.25] }); k.fx.implode(k.center(g.body), TK, 2, 10, 0.25); }
      });
    }, (_t, dt, t) => {
      if (Math.random() < dt * 12) { const i = Math.floor(rand(0, gs.length)); if (gs[i]) updraft(k, base[i]); }
      gs.forEach((g, i) => { if (!g.held) return; g.target.copy(base[i]).sub(at).multiplyScalar(1.2).add(at); g.target.y = base[i].y + 3 + (i % 4) * 1.1 + Math.sin(t * 2 + i) * 0.25; strain(k, g.body, i, i < 8 ? 0.55 : 0.3); });
      tremor(k.fx, at, R, dt, 15);
    }, () => {
      if (k.disposed) return;
      const left = gs.filter((g) => g.held);
      left.forEach((g, i) => k.later(0.01 + i * 0.04, () => k.slamDown(g, 30, (p) => crash(k, p, 3.5), 4)));
      k.later(0.2, () => k.fx.shake(0.4));
    });
  },
};

const storm: Act = {
  id: 'storm', name: 'Debris Storm', icon: 'orbit', cd: 16, cost: 25, anim: 'castUp', slot: 'slot3',
  desc: 'Pull every loose object around you into a whirling ring, tearing up the pavement if there is too little. The ring batters attackers, then you fire it all at your target.',
  cast(k) {
    const n = Math.round(k.lv(6, 14)), dur = 5, fx = k.fx;
    const gs = k.gather(k.pos, k.lv(18, 35), 5, { props: false, fill: false, foes: k.use('abduct'), foeMass: 1500 });
    gs.push(...k.gather(k.pos, k.lv(18, 35), n - gs.length, { maxMass: k.lv(1600, 15000), heavy: k.m > 0.4, size: k.lv(1.2, 2), fill: 'slab' }));
    k.castFx(k.chest(), 2); fx.ring(k.ground(k.pos), TK, 10, 0.6); fx.dust(k.ground(k.pos), 6, 14); fx.sound('telekinesis.throw', k.pos);
    k.st.storm = gs;
    own(k, satellites(fx, () => k.chest(), Math.round(fx.n(16)), 5 + k.m * 2, dur, { size: 0.14, speed: 2.8, kind: 'rubble', tilt: 0.2 }));
    const big = k.use('abduct'), R = (big ? 5.5 : 4.5) + k.m * 1.5;
    let tick = 0;
    halo(k, gs, R, dur, {
      h: 2.2, speed: big ? 2.4 : 2.2,
      each: (g, i) => { if (i % 3 === 0) strain(k, g.body, i, 0.35); if (Math.random() < 0.3) k.fx.puff({ p: k.center(g.body), v: g.vel.clone().multiplyScalar(0.5), color: HAZE, size: g.radius * 0.5, size2: g.radius * 1.2, life: 0.8, drag: 3, alpha: 0.2, shape: 'haze' }); },
      end: (left) => { k.st.storm = null; volley(k, left, 0.07, 55, 20, (p) => crash(k, p, 3.5), 4); },
    });
    k.during(dur, (_t, dt, t) => {
      tick -= dt;
      for (let i = 0; i < 4; i++) { const pts = fx.path(32, (q, o) => { const a = i * 1.57 + t * 2.4 + q * 2.6, rr = R + (i % 2) * 1.5; o.set(k.pos.x + Math.cos(a) * rr, k.pos.y + 1 + i * 1.1 + q, k.pos.z + Math.sin(a) * rr); }); fx.ribbon(pts, (q) => 0.4 + q * 0.9, i % 2 ? HAZE : VAPOR, (q) => Math.sin(q * Math.PI) * 0.5, 'flow', i * 5, true); }
      for (let i = 0, m = fx.n(dt * 120); i < m; i++) { const a = rand(0, 6.28), rr = R * rand(0.7, 1.3); fx.puff({ p: V(k.pos.x + Math.cos(a) * rr, k.pos.y + rand(0.2, 5), k.pos.z + Math.sin(a) * rr), color: GRIT, size: rand(0.03, 0.07), life: 1, swirl: k.pos, swirlSpeed: -2.4, shape: 'streak', stretch: 0.04, alpha: 0.8 }); }
      if (Math.random() < dt * 20) { const a = rand(0, 6.28); fx.puff({ p: k.pos.clone().add(V(Math.cos(a) * R, 0.6, Math.sin(a) * R)), color: HAZE, size: 1, size2: 2.2, life: 1, swirl: k.pos, swirlSpeed: -2.5, alpha: 0.25, shape: 'haze' }); }
      if (tick > 0) return; tick = 0.4;
      for (const e of k.foes(k.pos, R + 2.5)) if (!gs.some((g) => g.body === e)) { k.zap(e, 6, { kb: 8, up: 3 }); fx.burst(k.center(e), TK, { n: 8 }); }
      if (big) k.smash(k.pos, R + 2, 15);
    });
    // Melee during the storm fires one piece early.
    k.st.fireOne = () => { const g = gs.find((x) => x.held && x.stiff >= 0); if (!g) return; const f = k.target(60) ?? k.nearest(k.pos, 50)[0]; g.hurl(f ? k.center(f) : k.aimAt(60), 55, massDmg(g, 18), { onHit: (p) => crash(k, p, 3) }); };
    k.later(dur, () => { k.st.fireOne = null; });
  },
};

const upheaval: Act = {
  id: 'upheaval', name: 'Upheaval', icon: 'up', cd: 60, cost: 70, range: 80, anim: 'powerUp', slot: 'slot4',
  desc: 'Tear an entire intersection out of the ground, with its cars, its enemies and chunks of the surrounding buildings. Hold it overhead, then bring it all down at once.',
  cast(k) {
    const fx = k.fx, g = k.aimGround(80, 15), R = k.lv(18, 32), lift = 2.6;
    k.play('powerUp', 1.5); fx.sound('collapse', g, 1, 0.8); fx.screen?.slowMo(0.5, 0.4);
    fx.decal('sigil', g, TK, R, lift + 0.5, 2); fx.scorch(g, TK, R, 10);
    own(k, floatRocks(fx, g, R, 70, 14, lift + 0.3, 0.35));
    const gs = k.gather(g, R, 30, { foes: true, maxMass: 1e6, foeMass: 20000, heavy: true, fill: false });
    const city = k.use('skyline');
    const items = gs.map((x) => ({ g: x, b: x.pos.clone(), h: rand(8, 18), d: rand(0, 0.8) }));
    const add = (x: Grip | null, h = rand(8, 20)) => { if (x) items.push({ g: x, b: x.pos.clone(), h, d: 0 }); };
    k.repeat(city ? 16 : 10, 0.08, (i) => add(tear(k, rand(3, city ? 7 : 5.5), g.clone().add(ringDir(i * 2.4).multiplyScalar(R * rand(0.2, 0.7))), i % 4 !== 0)));
    for (let i = 0; i < (city ? 14 : 6); i++) k.later(0.3 + i * 0.1, () => {
      const o = g.clone().add(V(0, rand(6, 20), 0)), w = k.ctx.world.raycast(o, ringDir(i * 2.4 + rand(0, 1)), R * 2.2);
      if (!w) return;
      k.smash(w.point, city ? 12 : 7, city ? 70 : 45); fx.crackWall(w.point, w.normal, 6); fx.debris(w.point, 14, 8, 0.6, { dir: w.normal, radius: 3 }); if (i % 2 === 0) fx.billow(w.point, 4, 1);
      const q = k.spawnProp('rubble', w.point.clone().addScaledVector(w.normal, 3), city ? rand(5, 8) : rand(3.5, 5)); if (q) add(k.grip(q), 6);
    });
    const top = g.clone().add(V(0, 22, 0));
    const clump = city;
    k.during(lift + 0.6, (_t, dt, t) => {
      tremor(fx, g, R, dt, 50); if (Math.random() < dt * 6) fx.shake(0.3, 0.3);
      for (let i = 0; i < 6; i++) { const a0 = i * 1.047 + t * 0.5, rr = R * (0.3 + (i % 3) * 0.15); const pts = fx.path(20, (q, o) => { const a = a0 + q * 1.6; o.set(g.x + Math.cos(a) * rr, g.y + q * 20, g.z + Math.sin(a) * rr); }); fx.ribbon(pts, 2.5 + (i % 2), HAZE, (q) => Math.sin(q * Math.PI) * 0.35 * Math.min(1, t * 2), 'flow', i * 2.3, true); }
      if (Math.random() < dt * 4) fx.dust(g.clone().add(ringDir(rand(0, 6.28)).multiplyScalar(rand(0, R))), 5, 2, undefined, { alpha: 0.35 });
      items.forEach((it, i) => {
        if (!it.g.held) return; it.g.stiff = 3; it.g.spin = 0.6;
        if (i % 5 === 0) strain(k, it.g.body, i, 0.45);
        if (isProp(it.g.body) && it.g.radius > 1) for (let j = 0, n = fx.n(dt * 14); j < n; j++) fx.puff({ p: it.g.pos.clone().add(V(rand(-1, 1) * it.g.radius * 0.7, -it.g.radius * 0.4, rand(-1, 1) * it.g.radius * 0.7)), v: V(0, -2, 0), color: GRIT, size: rand(0.05, 0.12), life: 1, grav: 14, shape: 'streak', stretch: 0.03, alpha: 0.85 });
        if (Math.random() < dt * 1.2) fx.puff({ p: it.g.pos.clone(), v: V(0, -4, 0), color: HAZE, size: it.g.radius * 0.5, size2: it.g.radius * 1.3, life: 1.5, alpha: 0.25, shape: 'haze' });
        const e = easeOut((t - it.d) / 1.8);
        it.g.target.copy(it.b); it.g.target.y += it.h * e;
        if (clump && t > 1.8) it.g.target.lerp(top.clone().add(V().setFromSphericalCoords(6 + it.g.radius, (i * 0.7) % 3, i * 2.4)), easeIn((t - 1.8) / 1.3));
      });
    }, () => {
      if (k.disposed) return;
      items.forEach((it, i) => {
        if (clump) { it.g.stiff = 0; const from = it.g.pos.clone(), to = from.clone().setY(g.y + 1); k.during(0.3, (t) => { it.g.pos.lerpVectors(from, to, easeIn(t)); }, () => it.g.release(V(0, -30, 0))); }
        else k.later(0.01 + (i % 10) * 0.03, () => k.slamDown(it.g, 60, (p) => { if (i % 3 === 0) crash(k, p, 5); }, 6));
      });
      k.later(0.3, () => {
        fx.explode(g, TK, R * 0.6); fx.shockwall(g, TK, R * 1.4, 8, 0.9); fx.warp(g.clone().add(V(0, 4, 0)), R * 1.6, 1);
        for (let i = 0; i < 8; i++) fx.billow(g.clone().add(ringDir(i * 0.785).multiplyScalar(R * 0.6)).setY(g.y + 3), 7, 1, 0x857c72, 3.5);
        fx.screen?.hitStop(0.12); fx.shake(1, 1.4); k.ctx.cam?.fovKick(10, 0.8);
        k.aoe(g, R * 1.15, clump ? 190 : 150, { kb: 25, up: 14, destr: 100, tags: ['ultimate'], status: ['stun', 2] });
      });
    });
  },
};

// ---------------- tree ----------------
export const telekinesis = tree({
  id: 'telekinesis', name: 'Telekinesis', tagline: 'Move the world without touching it', color: '#c9b8ff', color2: '#6f63b8', type: 'force', icon: 'hand', pal: TK,
  desc: 'Your grab reaches across the street and can seize enemies, and your strikes land from a distance. Grow from tossing bins to hurling buses and finally tearing a whole intersection out of the ground.',
  perk: { name: 'Distant Grip', description: 'Grab and throw objects and enemies from across the street. Your strikes land from several meters away.', enhances: 'throw' },
  view: { distance: 15, height: 3.2 },
  enhances: {
    throw: 'cars quarry multi seeker wrecking ricochet buses pileDriver rend colossus',
    melee: 'yank clap lance ground restrain fling topple',
    repulse: 'whiplash recoil omni bulldoze cataclysm',
    jump: 'levitate cushion soar', dodge: 'thrust rampart', defense: 'barrier ward aegis reflex sanctum',
    suspend: 'constrict', storm: 'trigger abduct', upheaval: 'skyline',
  },
  free(k) {
    k.stats((s) => {
      s.grabRange = Math.max(s.grabRange, k.lv(25, 60)); s.maxLiftMass = Math.max(s.maxLiftMass, 400);
      s.canGrabEnemies = true; s.maxGrabEnemyMass = Math.max(s.maxGrabEnemyMass, 200);
      s.meleeRange = Math.max(s.meleeRange, k.lv(7, 14)); s.meleeArc = Math.max(s.meleeArc, 0.5); s.meleeType = 'force'; s.meleeKnockback *= 1.8; s.throwSpeed *= 1.3;
      s.meleeDestruction = Math.max(s.meleeDestruction, 3 + k.m * 12);
    });
    k.anim_((m) => (m === 'punch' ? 'castOne' : m === 'kick' || m === 'finisher' ? 'castTwo' : m === 'grab' ? 'castOne' : null));
    k.on('melee', (e) => {
      const from = k.sock(e.step % 2 ? 'handL' : 'handR'), t = e.targets[0];
      const to = t ? k.center(t) : from.clone().addScaledVector(e.dir, 6), d = to.clone().sub(from);
      const big = e.move === 'finisher' || e.move === 'kick';
      front(k, from, d, Math.max(2, d.length()), (big ? 1.6 : 0.9) * k.s, 0.22);
      for (const f of e.targets) k.fx.warp(k.center(f), 2 * k.s, 0.3);
      if (k.st.fireOne && k.use('trigger')) k.st.fireOne();
    });
    k.whileHeld((b, dt) => {
      strain(k, b, 1, 0.6);
      if (Math.random() < dt * 8) k.fx.puff({ p: k.center(b).add(randDir().multiplyScalar(b.radius)), v: V(0, -1, 0), color: GRIT, size: 0.05, life: 0.8, grav: 9, shape: 'grit' });
    });
  },
  branches: [
    { id: 'grip', name: 'Grip', desc: 'Lift heavier things, and more of them.', nodes: [
      ['cars', 'Deadlift', 'car', 'Your grab is strong enough to lift and throw cars and heavy enemies.', (k) => k.stats((s) => { s.maxLiftMass = Math.max(s.maxLiftMass, 3000); s.maxGrabEnemyMass = Math.max(s.maxGrabEnemyMass, 2000); })],
      ['quarry', 'Quarry', 'rock', 'Grab at bare ground or a wall and you tear a slab out of it to throw.', (k) => {
        const t = trig(k, 0.8);
        // The engine skips `after` hooks for an empty grab, so claim it in `before`.
        k.pre('grab', (e) => {
          if (e.cancelled || e.prop || e.targets.length || k.ctx.kit.held() || k.st.slab?.held || !t()) return;
          const g = tear(k, k.lv(1.2, 3) * (k.st.rend ? 1.8 : 1)); if (!g) return; k.st.slab = g; e.cancelled = true; k.play('lift', 0.5);
          k.run((_dt, tm) => {
            if (!g.held) return false;
            g.target.copy(k.pos).addScaledVector(k.fwd(), 4 + g.radius).addScaledVector(k.right(), 1.5).add(V(0, 2.5 + g.radius * 0.5, 0)); strain(k, g.body);
            const inp = k.ctx.input;
            if (tm > 0.4 && (inp.pressed('primary') || inp.pressed('secondary') || inp.pressed('interact') || tm > 6 || k.st.throwSlab)) { k.st.throwSlab = false; launchSlab(k, g); return false; }
          });
        });
        k.pre(['grab', 'melee'], (e) => { const g: Grip | undefined = k.st.slab; if (g?.held && g.t > 0.3) { e.cancelled = true; k.st.slab = null; launchSlab(k, g); } });
      }],
      ['multi', 'Many Hands', 'clone', 'When you grab one object, up to three more nearby rise with it and fly in the same throw.', (k) => {
        let extra: Grip[] = [];
        const t = trig(k);
        k.onMove('grab', (e) => {
          const b = e.prop ?? e.targets[0]; if (!b) return;
          extra.forEach((g) => g.release());
          extra = k.gather(b.position, 14, Math.round(k.lv(3, 6)), { maxMass: k.ctx.kit.stats.maxLiftMass, fill: false });
          if (!extra.length) return; t();
          const mine = extra;
          k.run((_dt, tm) => { if (!mine.some((g) => g.held && g.stiff > 0)) return false; if (tm > 0.5 && !k.ctx.kit.held() && extra === mine) { mine.forEach((g) => g.release()); return false; }
            mine.forEach((g, i) => { const a = (i / mine.length) * Math.PI - Math.PI / 2 + (i - 1) * 0.3; g.target.copy(b.position).addScaledVector(k.right(), Math.sin(a + 0.8) * (3 + i)).add(V(0, 1 + Math.cos(a) + i * 0.4, 0)); }); });
        });
        k.onThrow(() => { const mine = extra; extra = []; volley(k, mine.filter((g) => g.held), 0.1, 45, 16, (p) => crash(k, p, 3)); });
      }],
      ['seeker', 'Guided Throw', 'target', 'You keep steering what you throw, curving it into the nearest enemy.', (k) => k.onThrow((b) => {
        const f = k.target(70, 0.5) ?? k.nearest(b.position, 50, isProp(b) ? null : b)[0]; if (!f) return;
        if (!isProp(b)) { k.later(0.03, () => { if (k.movable(b, 1e5)) k.grip(b).hurl(k.center(f), 45, 18, { onHit: (p) => crash(k, p, 3) }); }); return; }
        k.run((dt, t) => { if (t > 1.5 || !f.alive || b.held) return false; if (t < 0.05) return; const sp = Math.max(30, b.velocity.length()); b.velocity.lerp(k.center(f).sub(b.position).setLength(sp), 1 - Math.exp(-10 * dt)); if (b.position.distanceTo(k.center(f)) < b.radius + 1) return false; });
      })],
      ['wrecking', 'Wrecking Ball', 'burst', 'Attacking while you hold something swings it in a wide arc through everyone in front of you.', (k) => {
        const t = trig(k, 0.6);
        k.pre('melee', (e) => {
          const b = k.ctx.kit.held(); if (!b || !t()) return; e.cancelled = true;
          const d = k.fwd(), r = 5 + b.radius * 2; k.play('castTwo', 0.4);
          k.fx.slash(k.chest().addScaledVector(d, 1), d, TK, r, 0.1, 0.3); front(k, k.chest(), d, r, r * 0.6, 0.3);
          for (const f of k.inCone(d, r + 2, 1.3)) if (f !== b) { k.hit(f, 16 + b.radius * 5, { kb: 16, up: 6 }); knock(k, k.center(f), 1); }
          if (!isProp(b)) k.zap(b, 10);
          k.smash(k.chest().addScaledVector(d, r * 0.7), r * 0.6, 10 + b.radius * 6);
        });
      }],
      ['ricochet', 'Ricochet', 'swap', 'After a thrown object hits, you whip it onward into up to three more enemies.', (k) => k.onLand((p, b) => {
        const first = k.nearest(p, 6)[0]; const seen: Entity[] = first ? [first] : []; if (!isProp(b)) seen.push(b);
        const from: Body = b;
        const hop = (i: number) => {
          const f = k.nearest(from.position, 25, seen)[0]; if (!f || i > 2) return; seen.push(f);
          if (!isProp(from) && !k.movable(from, 1e5)) return;
          const g = k.grip(from); g.target.y += 2;
          k.later(0.12, () => g.hurl(k.center(f), 50, 16, { radius: 2.5, onHit: (q) => { knock(k, q, 1.5); if (isProp(from)) k.hit(f, 10, { tags: ['thrown'] }); hop(i + 1); } }));
        };
        k.later(0.05, () => hop(0));
      })],
      ['buses', 'Heavy Haulage', 'wall', 'Lift buses, trucks and the largest enemies short of giants.', (k) => k.stats((s) => { s.maxLiftMass = Math.max(s.maxLiftMass, 30000); s.maxGrabEnemyMass = Math.max(s.maxGrabEnemyMass, 10000); s.throwSpeed *= 1.2; })],
      ['pileDriver', 'Pile Driver', 'down', 'When a thrown enemy lands, you pick them up again and hammer them into the ground three times.', (k) => {
        const pound = (e: Entity) => { if (!k.movable(e, 1e5)) return; const g = k.grip(e, { stiff: 0 }); const base = k.ground(e.position); let n = 0;
          k.during(1.2, (t) => { if (!g.held) return false; const ph = (t * 3) % 1; g.pos.set(base.x, base.y + Math.sin(ph * Math.PI) * 4, base.z); if (Math.floor(t * 3) > n || t >= 1) { n++; k.hit(e, 12, { tags: ['thrown'] }); k.aoe(base, 4, 6, { kb: 6 }); crash(k, base, 3); k.fx.shake(0.25, 0.2); } }, () => g.release()); };
        k.onLand((_p, b) => { if (!isProp(b)) pound(b); });
      }],
      ['rend', 'Rend', 'rock', 'Slabs you tear free are far larger, and each throw drags a trail of broken pavement that hits along its path.', (k) => {
        k.st.rend = true;
        k.onThrow((b) => { const d = k.aimAt(50).sub(b.position); const L = Math.min(40, d.length()); wave(k, b.position, d, L, 3, 40, (p) => { k.fx.debris(p, 3, 7, 0.25); k.fx.dust(p, 2, 1); }, (e) => { if (e !== b) k.hit(e, 12, { up: 10, kb: 4 }); }); });
      }],
      ['colossus', 'Atlas Grip', 'crown', 'Nothing loose is too heavy. Each throw also rips a mass of the street and nearby facades loose and hurls it alongside.', (k) => {
        k.stats((s) => { s.maxLiftMass = Math.max(s.maxLiftMass, 1e7); s.maxGrabEnemyMass = Math.max(s.maxGrabEnemyMass, 1e6); s.grabRange = Math.max(s.grabRange, 90); });
        const t = trig(k, 3);
        k.onThrow(() => {
          if (!t()) return; const to = k.aimAt(80), gs: Grip[] = [];
          for (let i = 0; i < 6; i++) { const g = tear(k, rand(2, 3.5), k.pos.clone().add(ringDir(i * 1.05).multiplyScalar(rand(5, 10))), i % 3 !== 0); if (g) { g.target.y += 8 + i; gs.push(g); } }
          gs.forEach((g, i) => k.later(0.5 + i * 0.1, () => g.hurl(to.clone().add(V(rand(-4, 4), 0, rand(-4, 4))), 60, 25, { radius: 6, destr: 40, onHit: (p) => crash(k, p, 5) })));
        });
      }],
    ] },
    { id: 'force', name: 'Force', desc: 'Push and pull with raw pressure.', nodes: [
      ['shove', 'Repulse', 'wave', 'New ability: Repulse. Blast everything in front of you away.', repulse],
      ['yank', 'Yank', 'chain', 'Attacking while sprinting pulls a distant enemy off their feet and into your reach.', (k) => {
        const t = trig(k, 1);
        k.onMove('sprintAttack', (e) => {
          const f = k.target(40, 0.5) ?? k.nearest(k.pos, 35)[0]; if (!f || e.targets.includes(f) && f.position.distanceTo(k.pos) < 4 || !t()) return;
          const to = k.pos.clone().addScaledVector(k.fwd(), 2 + f.radius);
          if (!k.movable(f, 5000)) { k.hit(f, 10, { status: ['stun', 1] }); return; }
          const g = k.grip(f, { stiff: 0 }), a = f.position.clone();
          k.during(0.3, (s) => { g.pos.lerpVectors(a, to, easeIn(s)); g.pos.y += Math.sin(s * Math.PI) * 1.5; strain(k, f); }, () => { g.release(); if (!k.disposed) { k.hit(f, 14, { status: ['stun', 1.2] }); knock(k, k.center(f), 1.2); } });
        });
      }],
      ['whiplash', 'Whiplash', 'wall', 'Enemies that Repulse throws into walls or into each other take heavy extra damage and are stunned.', null],
      ['clap', 'Collision', 'swap', 'Your finisher grabs two nearby enemies and smashes them into each other.', (k) => k.on('finisher', (e) => {
        const fs = k.nearest(e.targets[0]?.position ?? k.aimAt(30), 18).filter((f) => k.movable(f, 4000)).slice(0, 2);
        if (fs.length < 2) { if (fs[0]) k.lift(fs[0], 5, 0.4, 16, (p) => crash(k, p, 3)); return; }
        const [a, b] = fs.map((f) => k.grip(f, { stiff: 0 })), A = a.pos.clone(), B = b.pos.clone(), M = A.clone().lerp(B, 0.5).add(V(0, 1.5, 0));
        k.during(0.35, (s) => { a.pos.lerpVectors(A, M, easeIn(s)); b.pos.lerpVectors(B, M, easeIn(s)); }, () => { a.release(V(0, 4, 0)); b.release(V(0, 4, 0)); if (k.disposed) return; for (const f of fs) k.hit(f, 20, { status: ['stun', 1.5] }); knock(k, M.clone().add(V(0, 1, 0)), 2); k.smash(M, 3, 10); });
      })],
      ['recoil', 'Backdraft', 'down', 'A moment after Repulse, you pull everything you threw straight back in.', null],
      ['lance', 'Pressure Spike', 'beam', 'Kicks focus your push into a narrow spike that pierces every enemy in a long line and punches through walls.', (k) => k.on('kick', (e) => {
        const f = k.target(50, 0.3), a = k.chest(), d = f ? k.center(f).sub(a).normalize() : e.dir.clone().normalize(), b = a.clone().addScaledVector(d, 45);
        front(k, a, d, 30, 1.4, 0.3); for (let i = 1; i < 8; i++) k.later(i * 0.025, () => k.fx.warp(a.clone().addScaledVector(d, i * 5.5), 2.5, 0.3));
        k.fx.burst(a, TK, { n: 40, dir: d, spread: 0.04, speed: 90, life: 0.5, drag: 0.5, grav: 0 });
        for (const x of k.inLine(a, b, 1.2)) k.hit(x, 16, { kb: d.clone().multiplyScalar(10) });
        const w = k.ctx.world.raycast(a, d, 45); if (w) { k.smash(w.point, 3, 30, d); knock(k, w.point, 2); if (w.normal.y < 0.6) k.fx.crackWall(w.point, w.normal, 3); }
      })],
      ['omni', 'Shock Front', 'burst', 'Repulse now bursts outward in every direction around you.', null],
      ['ground', 'Pluck', 'down', 'Your ranged strikes drag flying enemies out of the air and into the ground.', (k) => {
        const t = trig(k, 1.5);
        k.onMove('melee', () => { const f = k.foes(k.pos, 60).find((e) => (e.tags.has('flying') || e.position.y - k.ctx.world.groundHeight(e.position.x, e.position.z) > 4) && k.movable(e, 6000)); if (!f || !t()) return; const g = k.grip(f); k.hit(f, 8, { tags: ['antiAir'] }); k.slamDown(g, 20, (p) => crash(k, p, 4), 4); });
      }],
      ['bulldoze', 'Bulldoze', 'grid', 'Repulse keeps going down the street as a rolling front that rips up pavement and flattens what it meets.', null],
      ['cataclysm', 'Open Hand', 'crown', 'Every third time you use Repulse or a finisher, you sweep one enormous push across the whole block, levelling walls in its path.', (k) => {
        let n = 0; const t = trig(k, 6);
        const go = () => { if (!t()) return false; const d = k.fwd(); front(k, k.chest(), d, 60, 22, 0.7); k.fx.shake(0.9, 1);
          wave(k, k.pos, d, 70, 16, 70, (p) => { k.smash(p, 16, 70, d); k.fx.dust(p, 12, 6); k.fx.debris(p, 10, 14, 0.5, { radius: 10, dir: d }); k.shoveProps(p.clone().addScaledVector(d, -6), 16, 40, 14, 1e6, 8); }, (e) => k.hit(e, 50, { kb: d.clone().multiplyScalar(40), up: 14 }), 8); return true; };
        k.onMove('finisher', () => { if (++n >= 3 && go()) n = 0; });
        k.rt.onDispose(k.ctx.events.on('ability:cast', (e) => { if (e.abilityId === 'telekinesis.repulse' && ++n >= 3 && go()) n = 0; }));
      }],
    ] },
    { id: 'guard', name: 'Guard', desc: 'Hold the world between you and harm, and carry yourself.', nodes: [
      ['levitate', 'Self-Lift', 'wing', 'Hold jump in the air to lift your own body and glide where you look.', (k) => k.hover({ speed: 12, rise: 3, maxTime: 6, draw: (dt) => { if (Math.random() < dt * 5) k.fx.warp(k.pos, 1.6, 0.5); if (Math.random() < dt * 20) k.fx.puff({ p: k.pos.clone().add(V(rand(-0.5, 0.5), 0, rand(-0.5, 0.5))), v: V(0, -4, 0), color: GRIT, size: 0.04, life: 0.6, shape: 'streak', stretch: 0.04 }); } })],
      ['barrier', 'Catch', 'shield', 'Every few seconds you stop an incoming projectile in midair and throw it back at whoever fired it.', (k) => {
        const t = trig(k, 4);
        k.incoming((i) => {
          if (i.tags?.includes('dot') || !i.source || i.source === k.p) return;
          const ranged = i.tags?.includes('projectile') || (!i.tags?.includes('melee') && i.source.position.distanceTo(k.pos) > 8); if (!ranged || !t()) return;
          const src = i.source, at = k.chest().add(k.center(src).sub(k.chest()).setLength(1.5));
          k.fx.shellPop(at, TK, 0.3, 1.2, 0.4, 'barrier');
          k.later(0.25, () => k.shoot({ from: at, to: k.center(src), home: src, speed: 50, size: 0.25, hit: (p, e) => { knock(k, p, 1); if (e) k.zap(e, 15, { kb: 8 }); } }));
          return false;
        });
      }],
      ['ward', 'Debris Screen', 'orbit', 'In a fight you keep loose rubble circling you. It blocks part of every hit.', (k) => {
        const t = trig(k); const s = own(k, satellites(k.fx, () => k.chest(), 5, 1.5, Infinity, { size: 0.16, speed: 2.5, kind: 'rubble' })); s.on = 0;
        k.every(0.5, () => { s.on = k.foes(k.pos, 25).length ? 1 : 0; });
        k.incoming((i) => { if (!s.on) return; t(); i.amount *= 0.75; k.fx.debris(k.chest(), 3, 4, 0.08); });
      }],
      ['thrust', 'Kinetic Dash', 'dash', 'Dodging throws your body much farther and bowls over enemies in the way.', (k) => k.pre('dodge', (e) => {
        e.cancelled = true; const a = k.pos.clone(), b = k.blinkDest(e.dir, 12); k.play('dash', 0.3);
        front(k, k.chest(), e.dir, a.distanceTo(b), 1.5, 0.3);
        for (const f of k.inLine(a.clone().add(V(0, 1, 0)), b.clone().add(V(0, 1, 0)), 1.5)) k.hit(f, 10, { kb: 12, up: 6 });
        k.dash(b, 0.22);
      })],
      ['aegis', 'Held Cover', 'wall', 'Anything you are holding doubles as cover and absorbs most damage from the front.', (k) => { const t = trig(k); k.incoming((i) => { const b = k.ctx.kit.held(); if (!b) return; t(); i.amount *= 0.3; knock(k, k.center(b), 1); }); }],
      ['cushion', 'Soft Landing', 'down', 'You never take falling damage. Air attacks drive you and everything beneath you into the ground.', (k) => {
        k.p.locomotion.noFallDamage = true; k.p.locomotion.airJumps += 1;
        k.on('airAttack', (e) => { const slam = (g: THREE.Vector3) => { crash(k, g, 6); k.fx.shockwall(g, TK, 8, 2); k.aoe(g, 8, 18, { kb: 12, up: 8 }); k.fx.shake(0.4); };
          // Step 1 is the engine's own slam and arrives on touchdown.
          if ((e.step === 1 && k.pos.y - k.floorY(k.pos) < 1) || !k.airborne) slam(k.ground(k.pos)); else { const g = k.ground(k.pos.clone().addScaledVector(k.fwd(), 2)); k.dash(g, 0.18, { ease: false, end: () => slam(g) }); } });
      }],
      ['reflex', 'Reflex', 'eye', 'When a blow would take a large share of your health, you throw up a dome of force that hurls attackers away.', (k) => {
        const t = trig(k, 12);
        k.incoming((i) => { if (i.amount < k.p.maxHealth * 0.05 || !t()) return; own(k, dome(k.fx, () => k.chest(), TK, 3, 1.2)); k.fx.warp(k.chest(), 10, 0.5); k.fx.shockwall(k.ground(k.pos), TK, 9, 1.2); k.fx.debris(k.ground(k.pos), 16, 10, 0.15, { radius: 3 }); k.aoe(k.pos, 10, 12, { kb: 22, up: 8, tags: ['proc'], destr: 5 }); k.shield(0.15, 5); return false; });
      }],
      ['soar', 'Sustained Lift', 'up', 'Carry yourself through the air indefinitely and at speed.', (k) => { k.p.locomotion.canHover = true; k.hover({ speed: 24, rise: 9, prio: 6, draw: (dt, _t, v) => { if (v.length() > 15 && Math.random() < dt * 8) k.fx.puff({ p: k.chest().add(randDir().multiplyScalar(1.5)), v: v.clone().multiplyScalar(-0.5), color: HAZE, size: 0.02, life: 0.3, shape: 'streak', stretch: 0.05, alpha: 0.3 }); } }); }],
      ['rampart', 'Rampart', 'wall', 'Dodging tears a row of pavement up in front of where you stood, launching enemies and leaving cover.', (k) => {
        const t = trig(k, 5);
        k.onMove('dodge', () => { if (!k.foes(k.pos, 20).length || !t()) return; const c = k.pos.clone().addScaledVector(k.fwd(), 3), r = k.right();
          for (let i = -2; i <= 2; i++) { const g = tear(k, 1.8, c.clone().addScaledVector(r, i * 2.2), i !== 0); if (!g) continue; g.spin = 0; g.target.y += 1.2; if (isProp(g.body)) g.body.object.rotation.set(1.3, Math.atan2(r.x, r.z), 0, 'YXZ'); k.later(4, () => g.release()); }
          k.aoe(c, 6, 14, { up: 14, kb: 4 }); });
      }],
      ['sanctum', 'Sanctum', 'crown', 'Under sustained attack you raise a vast dome. Enemies inside are pinned in the air and nothing outside can reach you for its duration.', (k) => {
        const t = trig(k, 25); let acc = 0;
        k.every(1, () => { acc *= 0.7; });
        k.incoming((i) => { if (k.st.sanctum) { k.st.sanctum.hit = 1; return false; } acc += i.amount / k.p.maxHealth; if (acc < 0.08 || !t()) return; acc = 0;
          const c = k.ground(k.pos); k.st.sanctum = own(k, dome(k.fx, () => c, TK, 14, 5)); own(k, floatRocks(k.fx, c, 14, 40, 8, 5, 0.25)); k.fx.ring(c, TK, 14, 0.7);
          for (const e of k.foes(c, 14)) k.lift(e, 5, 4.5, 30, (p) => crash(k, p, 3));
          k.zone(5, 0.5, () => { for (const e of k.foes(c, 18)) k.push(e, c, 15, 4); }, undefined, () => { k.st.sanctum = null; });
          return false; });
      }],
    ] },
    { id: 'dominion', name: 'Dominion', desc: 'Control crowds and reshape the block.', nodes: [
      ['restrain', 'Restrain', 'shield', 'Your strikes keep a restraining hold on enemies, weakening their attacks for several seconds.', (k) => k.onHit((e) => { k.status(e, 'weaken', 4, 0.3); k.fx.implode(k.center(e), TK, 1.5, 6, 0.2); })],
      ['fling', 'Fling', 'missile', 'Your finisher snatches the nearest loose object and flings it at an enemy.', (k) => k.on('finisher', () => {
        const f = k.target(40) ?? k.nearest(k.pos, 35)[0]; if (!f) return;
        const g = k.gather(k.pos, 20, 1, { maxMass: 2000, fill: 'rubble', size: 0.8 })[0]; if (!g) return;
        g.target.y += 3; k.later(0.25, () => g.hurl(k.center(f), 45, massDmg(g, 14), { onHit: (p) => crash(k, p, 2.5) }));
      })],
      ['suspension', 'Suspension', 'hand', 'New ability: Suspension. Hold a group of enemies in the air, then slam them down.', suspend],
      ['debrisStorm', 'Debris Storm', 'orbit', 'New ability: Debris Storm. Whirl surrounding objects around you, then fire them.', storm],
      ['constrict', 'Constrict', 'fist', 'You squeeze suspended enemies, damaging them and leaving them vulnerable.', null],
      ['trigger', 'Hand Cannon', 'missile', 'Attacking during Debris Storm fires one orbiting object at your target immediately.', null],
      ['abduct', 'Abduction', 'up', 'Debris Storm widens, grinds through walls and sweeps nearby enemies into the ring to be thrown with the rest.', null],
      ['topple', 'Topple', 'wall', 'Finishers near a building wrench its face down onto the enemies below.', (k) => {
        const t = trig(k, 4);
        k.onMove('finisher', (e) => {
          const c = (e.targets[0] ?? k.nearest(k.pos, 30)[0])?.position.clone() ?? k.ground(k.aimAt(30));
          for (let i = 0; i < 8; i++) { const w = k.ctx.world.raycast(c.clone().add(V(0, 8, 0)), ringDir(i * 0.785), 30); if (!w || w.normal.y > 0.6) continue; if (!t()) return;
            k.smash(w.point, 6, 40); k.fx.billow(w.point, 4, 2);
            for (let j = 0; j < 4; j++) { const q = k.spawnProp('rubble', w.point.clone().addScaledVector(w.normal, 2).add(V(rand(-2, 2), j, rand(-2, 2))), 2); if (q) k.grip(q).hurl(c.clone().add(V(rand(-2, 2), 0, rand(-2, 2))), 35, 14, { radius: 5, onHit: (p) => crash(k, p, 4) }); }
            return; }
        });
      }],
      ['upheave', 'Upheaval', 'up', 'New ultimate: Upheaval. Tear up an intersection and bring it down.', upheaval],
      ['skyline', 'Skyline Breaker', 'crown', 'Upheaval rips whole sections from the surrounding towers, packs everything into one mass overhead and drops it as a single blow.', null],
    ] },
  ],
  preview(fx, _at, s) {
    s.keep(fx.mesh('sigil', { a: TK.a, b: TK.b, at: s.p(0, 0.1, 0), scale: 7, power: 0.2 }));
    const c = s.p(0, 3.5, 0);
    const sat = satellites(fx, () => c, 9, 4.5, Infinity, { size: 0.8, speed: 0.9, tilt: 0.25 }); s.onEnd(sat.stop);
    s.onEnd(hold(fx, () => c, 1.6, 1e6).stop);
    s.loop((dt, t) => { tremor(fx, s.at, 6, dt, 25); sat.r = 4 + Math.sin(t * 0.8) * 0.8; });
    s.every(3, (i) => { const p = s.p(Math.cos(i * 2) * 3, 0, Math.sin(i * 2) * 3); fx.shellPop(c, TK, 0.5, 7, 0.6); fx.warp(c, 8, 0.6); fx.plume(p, 3); fx.debris(p, 12, 8, 0.2); fx.ring(s.at, TK, 8, 0.6); }, 1);
  },
});

function launchSlab(k: Kit, g: Grip) {
  k.st.slab = null; k.play('throw', 0.4);
  const f = k.target(70, 0.3);
  g.hurl(f ? k.center(f) : k.aimAt(70), 50, 20 + g.radius * 6, { radius: 3 + g.radius * 1.5, destr: 15 + g.radius * 10, onHit: (p) => crash(k, p, 3 + g.radius) });
}
