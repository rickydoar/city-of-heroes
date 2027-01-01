import * as THREE from 'three';
import type { Entity, Vec3 } from '@/contracts';
import { DUST, HUE, P, R, S, SIM, VAPOR, synFx, type SynFx } from '@/powers/a/synfx/core';
import { TAU, UP, V, dir3, in3, mix, out3, pick, polar, rr, sat, smooth, type Hue } from '@/powers/a/synfx/glsl';
import { around, blast, column, comet, jets, linger, mark, orb, pool, quake, shell, stream, surge, wall, wave } from '@/powers/a/synfx/recipes';
import { hole } from '@/powers/a/synfx/hole';
import { BOOMS } from '@/powers/a/synfx/sims';
import { sheath } from '@/powers/a/synfx/skin';
import { rockGeometry, rockMesh } from '@/powers/d/fx/rocks';
import { bolt as iceBolt, cluster, encase, impact as iceImpact, nova as iceNova } from '@/powers/g/vfx/effects';
import type { Body, Grip, Kit } from './core/kit';

const up = (p: Vec3, h: number) => V(p.x, p.y + h, p.z);
const _v = V(), _p = V(), _q = V(), _w = V();
const own = <T extends { stop(): void } | null>(k: Kit, h: T): T => { if (h) k.rt.onDispose(() => h.stop()); return h; };
const AIR = new THREE.Color(0.62, 0.6, 0.6), EARTH = new THREE.Color(0.32, 0.26, 0.2), TOXIC = new THREE.Color(0.14, 0.22, 0.09), FROST = new THREE.Color(0.8, 0.88, 0.95);

/** Load what a synergy will need before its first cast. */
export function warm(k: Kit) {
  const fx = synFx(k.ctx);
  // Hosts that only run this pack never tick the shared effects.
  k.run(() => { fx.base.sync(); });
  if (k.type === 'cold') void fx.ice; else if (k.type === 'physical') void fx.rocks; else fx.sims.warm(...BOOMS, 'ball');
}

/** The feedback of the stock explosion, so shake, hit stop and sound stay as they were. */
function feel(k: Kit, p: Vec3, r: number, kinetic = false, c?: THREE.Color) {
  const fx = k.fx, s = sat(r / 14);
  fx.shake(0.15 + s * 0.85, 0.3 + s);
  fx.screen?.shockwave(p, 0.3 + s * 0.6, 0.5 + s * 0.5, r * 2.5);
  if (r > 5) { fx.screen?.chromatic(0.2 + s * 0.5, 0.4 + s * 0.4); if (!kinetic) fx.screen?.flash(c ?? k.pal.a, 0.06 + s * 0.14, 0.25); }
  if (r > 8) fx.screen?.hitStop(0.05 + s * 0.07);
  fx.sound(kinetic && r <= 9 ? 'impact.heavy' : r > 9 ? 'explosion.large' : r > 4 ? 'explosion.medium' : 'explosion.small', p, 0.6 + s * 0.4);
}

/** Bands of disturbed air circling a held body, drawn for one frame. */
function gripAir(fx: SynFx, c: Vec3, r: number, a: number, seed: number, col: THREE.Color | Hue = AIR, n = 3) {
  const t = fx.time, glow = !(col instanceof THREE.Color);
  for (let i = 0; i < n; i++) {
    const pts = fx.path(20, (q, o) => { const an = -t * 7 + i * (TAU / n) + seed + q * 3.2; polar(c, r * (1 + q * 0.35), an, (q - 0.5) * r * 1.4 * (i % 2 ? 1 : -1), o); });
    fx.b.ribbon(pts, (q) => r * (glow ? 0.12 : 0.22 + q * 0.3), col, (q) => Math.sin(q * Math.PI) * a * (glow ? 1 : 0.5), glow ? R.FILAMENT : R.AIR, { seed: seed + i, tile: 1 / Math.max(0.5, r), speed: 1 });
  }
}
/** Strand of disturbed air between two points. */
function airLink(fx: SynFx, a: Vec3, b: Vec3, w: number, alpha: number, seed: number, col = AIR) {
  const t = fx.time, L = a.distanceTo(b);
  for (let i = 0; i < 2; i++) fx.b.ribbon(fx.path(20, (s, o) => { o.lerpVectors(a, b, s); const e = Math.sin(s * Math.PI); o.y += e * L * 0.1 + Math.sin(s * 8 - t * 10 + seed + i * 3) * e * w * 1.5; o.x += Math.cos(s * 7 - t * 9 + seed + i * 3) * e * w * 1.5; }), (s) => w * (0.5 + s * 1.5), col, (s) => Math.sin(s * Math.PI) * 0.5 * alpha, R.AIR, { seed: seed + i, tile: 0.4, speed: 2 });
}

// ---------------------------------------------------------------- orbital barrage
export function barrageWheel(k: Kit, n: number, f: Vec3, r: Vec3, dur: number) {
  const fx = synFx(k.ctx), h = HUE.ion, c = V(), g = fx.ground(k.pos);
  wave(fx, g, 7, h, { life: 0.6 }); fx.sparks(up(k.chest(), 2), h, { n: 60, r: 6, inward: true, life: 0.4, size: 0.03 });
  mark(fx, g, 5, h, { life: dur + 1, heat: 0.8, hold: dur * 0.6, cool: 1, pulse: 6, occ: 0.4 });
  const orbs = Array.from({ length: n }, (_, i) => own(k, orb(fx, k.chest(), 0.3, h, { light: i === 0, rings: 2 })));
  const live = orbs.map(() => true);
  own(k, fx.anim(dur + 0.3, (_u, dt, t) => {
    c.copy(k.chest()).addScaledVector(f, 2.4); c.y += 2.2;
    const e = out3(t / 0.3) * sat((dur + 0.3 - t) / 0.4);
    for (let j = 0; j < 4; j++) {
      const rad = (j % 2 ? 2.2 : 3) * e;
      fx.b.ribbon(fx.path(32, (s, p) => { const a = t * 3 + j * 1.57 - s * 1.8, w = rad * (1 + s * 0.12); p.copy(c).addScaledVector(r, Math.cos(a) * w * 1.2).addScaledVector(f, (j % 2 ? 0.4 : -0.4)); p.y += Math.sin(a) * w * 0.8; }), (s) => 0.3 * Math.sin(s * Math.PI), h, e * 0.7, R.FLOW, { seed: j, tile: 1 });
    }
    // telekinetic threads from both hands feed the wheel
    for (const [i, hd] of (['handL', 'handR'] as const).entries()) { const j = (i * 5 + Math.floor(t * 3)) % n; if (live[j]) stream(fx, k.sock(hd), orbs[j].pos, h, 0.08, e * 0.7, { seed: i, strands: 1, bow: 0.5 }); }
    if (Math.random() < dt * 12) { const i = (Math.random() * n) | 0, j = (i + 2) % n; if (live[i] && live[j]) fx.bolt(orbs[i].pos, orbs[j].pos, h, { w: 0.2, life: 0.1, jag: 0.2 }); }
  }));
  return orbs.map((o, i) => {
    let shot: ReturnType<typeof comet> | null = null;
    return {
      pos: o.pos,
      launch() { live[i] = false; o.stop(); shot = own(k, comet(fx, o.pos, 0.4, h, { tail: 0.5, strands: 1 })); fx.flash(o.pos, h, 1.6, 0.15); },
      move(p: Vec3) { shot?.pos.copy(p); },
      hit(p: Vec3) {
        shot?.stop();
        if (i % 6 === 0) feel(k, p, 2.5);
        const big = i % 3 === 0;
        const g2 = fx.ground(p);
        blast(fx, p, big ? 4.2 : 3, h, { ground: true, lobes: big ? 2 : 1, smoke: 0.25, light: i % 2 === 0, mark: big, debris: false, col: big, life: 1.1 });
        if (big) { column(fx, g2, 1.1, 14, h, { life: 0.5, scroll: 5, taper: 0.8 }); fx.ph.chunks(g2, 10, 10, 0.14, { r: 1.5 }); }
      },
    };
  });
}

// ---------------------------------------------------------------- glacier lances
export function lanceFan(k: Kit) {
  const fx = synFx(k.ctx), ice = fx.ice, g = fx.ground(k.pos);
  ice.decal(g, 4.5, { grow: 0.5, life: 6, opacity: 0.7 }); ice.groundFog(g, 4, 5, { alpha: 0.18 });
  ice.glints(up(g, 2), 60, 5, undefined, 2.5);
}
export function lance(k: Kit, from: Vec3, to: Vec3, wait: number, i: number) {
  const fx = synFx(k.ctx), ice = fx.ice, f = k.fwd();
  // Held in a wide crown ahead of the hero, splayed outward so each lance shows its length.
  const ch = k.chest(), off = from.clone().sub(ch), at = ch.clone().addScaledVector(off, 0.85).addScaledVector(f, 3); at.y -= 0.6;
  const d = to.clone().sub(at).normalize();
  const out = off.clone().addScaledVector(f, -off.dot(f)).normalize();
  if (Math.abs(out.y) > 0.9) out.addScaledVector(k.right(), i < 5 ? -0.5 : 0.5).normalize();
  const rest = out.clone().multiplyScalar(0.9).addScaledVector(d, 1).normalize(), aim = V();
  const b = own(k, iceBolt(ice, at, rest, 1.5, { grow: 0.35, clarity: 0.75, frost: 0.45, glow: 0.3, trail: 0.5, sx: 0.85, sz: 0.85 }));
  const tr = fx.trail(FROST, 0.2, 0.4, R.AIR, 0.4, 1.5);
  // moisture spiralling in to freeze
  for (let j = fx.n(14); j > 0; j--) { dir3(_v).multiplyScalar(1.6); ice.emit({ kind: j % 2 ? 'glint' : 'wisp', x: at.x + _v.x, y: at.y + _v.y, z: at.z + _v.z, vx: -_v.x * 3, vy: -_v.y * 3, vz: -_v.z * 3, life: 0.33, size: j % 2 ? 0.04 : 0.3, size1: j % 2 ? 0.02 : 0.15, alpha: j % 2 ? 1 : 0.15 }); }
  let flying = false;
  own(k, fx.anim(wait + 0.1, (_u, _dt, t) => {
    if (flying) return false;
    const u = t / wait; b.aim(aim.lerpVectors(rest, d, smooth(0.7, 1, u) * 0.6)); b.pos.copy(at).addScaledVector(aim, -in3((u - 0.6) / 0.4) * 0.6);
    gripAir(fx, b.pos, 0.4, 0.4 * sat(t * 4), i, FROST, 1);
    if (i % 3 === 0) airLink(fx, k.sock(i % 2 ? 'handL' : 'handR'), b.pos, 0.12, 0.6, i);
  }));
  const start = V();
  return {
    launch() { flying = true; start.copy(b.pos); fx.ph.vaporRing(at, d, 0.8, { n: 8, a: 0.2, life: 0.3, drift: 6 }); ice.glints(at, 12, 6, d); },
    move(p: Vec3, v: Vec3, t: number) { const q = smooth(0, 0.25, t); b.pos.lerpVectors(start, p, q).addScaledVector(out, Math.sin(q * Math.PI) * 1.5); b.aim(v); tr.push(b.pos); },
    end() { b.stop(); tr.end(); },
    hit(p: Vec3, e: Entity | null) {
      if (i % 2 === 0) iceImpact(ice, p, 1, undefined, { dir: d.clone().negate().setY(0.5) }); else ice.shards(p, 14, 7, 0.1, { dir: d.clone().negate().setY(0.5) });
      ice.shards(p, 6, 9, 0.22, { dir: d, kind: 'chunk' });
      fx.ph.pressure(p, 3, { k: 0.8, life: 0.3 });
      if (e && e.alive && e.height < 6 && !(k.st.cased as Set<Entity> | undefined)?.has(e)) {
        const set: Set<Entity> = (k.st.cased ??= new Set()); set.add(e);
        encase(ice, e.position.clone(), e.radius, e.height, 2.4, e.object); fx.after(2.6, () => set.delete(e));
      }
      if (i % 3 === 0) {
        const g = fx.ground(p);
        cluster(ice, polar(g, 1.2, rr(0, TAU)), rr(2.6, 3.6), { n: 4, life: 2.8, end: 'shatter', lean: d.clone().setY(0).normalize() });
        ice.decal(g, 4.5, { kind: 'glaze', grow: 0.5, life: 7 });
      }
    },
  };
}

// ---------------------------------------------------------------- tesla puppets
export function puppets(k: Kit, fs: Entity[], dur: number) {
  const fx = synFx(k.ctx), h = HUE.volt;
  const hub = V(); const centre = () => { hub.set(0, 0, 0); let n = 0; for (const e of fs) if (e.alive) { hub.add(k.center(e, _q)); n++; } if (n) hub.divideScalar(n).y += 6; return n; };
  centre();
  const node = own(k, orb(fx, hub, 1, h, { life: dur, rings: 3, arcs: 20 }));
  const L = fx.light(hub, h.hex, 3, 30, dur);
  for (const e of fs) { own(k, sheath(fx, e.object, h, dur, { flicker: 0.7, i: 1.3, flow: 2, push: 0.04 })); const g = fx.ground(e.position); wave(fx, g, 4, h, { life: 0.5 }); mark(fx, g, 3, h, { burn: true, life: dur + 2, hold: dur, cool: 1.5, heat: 0.8 }); }
  own(k, sheath(fx, k.p.avatar.object, h, dur, { flicker: 0.5, i: 0.8, flow: 2 }));
  fx.flash(hub, h, 6, 0.3);
  let arc = 0;
  own(k, fx.anim(dur, (_u, dt, t) => {
    if (!centre()) return false;
    node.pos.lerp(hub, 1 - Math.exp(-dt * 5)); L?.position.copy(node.pos);
    const e0 = Math.min(1, t * 4, (dur - t) * 4);
    // marionette strings of current from the node to every body
    fs.forEach((e, i) => {
      if (!e.alive) return;
      const c = k.center(e, _p).clone(), r = Math.max(e.radius, e.height * 0.5);
      stream(fx, node.pos, up(c, e.height * 0.3), h, 0.22, e0, { seed: i, strands: 1, bow: 0.8, core: false });
      gripAir(fx, c, r * 1.2, e0, i, h, 3);
      fx.b.sprite(c, r * 2, h, 0.35 * e0 * (0.6 + Math.random() * 0.6), S.GLOW);
      // current earthing under each body
      const fl = fx.floor(c.x, c.y, c.z);
      if (Math.random() < dt * 5) fx.bolt(c, V(c.x + rr(-1.5, 1.5), fl, c.z + rr(-1.5, 1.5)), h, { w: 0.35, life: 0.1, jag: 0.2 });
      if (Math.random() < dt * 20) fx.spark(c, dir3(_v).multiplyScalar(6), h.mid, 5, 0.03, rr(0.4, 0.9), { grav: 16, drag: 0.5 });
    });
    stream(fx, k.sock('handR'), node.pos, h, 0.25, e0 * 0.8, { bow: 2.5, core: false });
    stream(fx, k.sock('handL'), node.pos, h, 0.2, e0 * 0.7, { bow: 1.8, seed: 3, core: false });
    for (let j = 0; j < 2; j++) fx.b.ribbon(fx.path(32, (s, p) => polar(node.pos, 3.5 + s, t * 5 + j * 3.14 - s * 3, Math.sin(s * 3 + t) * 0.4, p)), (s) => 0.35 * (1 - s * 0.7), h, (s) => (1 - s) * e0, R.FLOW, { seed: j, tile: 0.8 });
    if ((arc -= dt) <= 0) {
      arc = 0.05; const e = pick(fs);
      if (e.alive) { const c = k.center(e); fx.bolt(node.pos, c, h, { w: 0.7, life: 0.12, forks: 2, i: 1.2 }); fx.bolt(c, c.clone().addScaledVector(dir3(), e.height * 1.3), h, { w: 0.35, life: 0.1, jag: 0.3 }); }
    }
  }));
  return {
    feed(e: Entity) { fx.bolt(k.sock('handR'), node.pos, h, { w: 0.8, life: 0.25, regen: 0.06, forks: 3, from: () => k.sock('handR'), bow: V(0, 2, 0) }); fx.bolt(node.pos, k.center(e), h, { w: 0.8, life: 0.2, forks: 3 }); },
    link(a: Entity, b: Entity) { const p = k.center(b); fx.bolt(k.center(a), p, h, { w: 0.65, life: 0.25, regen: 0.08, forks: 2 }); fx.flash(p, h, 2.5, 0.15); },
    zap(a: Entity, p: Vec3, ground: boolean) {
      fx.bolt(k.center(a), p, h, { w: 1, life: 0.3, forks: 4 }); fx.flash(p, h, 3, 0.2);
      fx.sparks(p, h, { n: 24, speed: 14, up: 5 });
      if (ground) { mark(fx, p, 3, h, { burn: true, life: 4, cool: 1.2, heat: 1.3 }); fx.cloud(up(p, 0.5), 0.6, { v: V(0, 3, 0), s1: 2, life: 1.5, a: 0.3, c: new THREE.Color(0.15, 0.15, 0.17) }); }
    },
  };
}
export function puppetSlam(k: Kit, p: Vec3) {
  const fx = synFx(k.ctx), h = HUE.volt;
  blast(fx, p, 3.6, h, { ground: true, lobes: 1, smoke: 0.3, life: 1, debris: false });
  for (let i = 0; i < 3; i++) fx.bolt(up(p, 0.3), polar(p, rr(3, 5), rr(0, TAU), 0.2), h, { w: 0.3, life: 0.3, regen: 0.07 });
  fx.ph.chunks(p, 8, 8, 0.12);
}

// ---------------------------------------------------------------- boulder storm
/** Dress a spawned boulder in scanned rock without changing its collision size. */
export function dressBoulder(obj: THREE.Object3D, i: number) {
  if (!rockGeometry('boulder', i).attributes.uv) return;
  obj.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(obj), size = box.getSize(V()), c = box.getCenter(V());
  for (const ch of obj.children) ch.visible = false;
  const m = rockMesh('boulder', Math.max(size.x, size.y, size.z) * 0.55, i);
  obj.worldToLocal(c); m.position.copy(c); m.rotation.set(rr(0, 6), rr(0, 6), 0); obj.add(m);
  const m2 = rockMesh('boulder', Math.max(size.x, size.z) * 0.3, i + 1); m2.position.copy(c).add(V(size.x * 0.25, size.y * 0.15, 0)); obj.add(m2);
}
export function boulderRise(k: Kit, p: Vec3, i: number) {
  const fx = synFx(k.ctx), dl = i * 0.04;
  fx.after(dl, () => {
    fx.ph.cracks(p, 3.2, 8); fx.ph.crater(p, 1.8, { life: 7, heave: 0.9 });
    if (fx.clearView(p, 8) > 0.5) fx.ph.burstCloud(up(p, 1), 1.8, { c: EARTH, a: 0.45, v: V(0, 4, 0) });
    fx.rocks.debris(p, 14, 10, 0.22, { radius: 1.2, trail: 0.15 });
    for (let j = 0; j < 2; j++) { const a = rr(0, TAU); fx.rocks.erupt(polar(p, 1.8, a), { shape: 'roadslab', height: 0.8, width: 0.8, dir: V(Math.cos(a), 1, Math.sin(a)), hold: 2, sink: 1 }); }
    fx.ph.grit(p, 20, 12);
  });
}
export function boulderHalo(k: Kit, gs: Grip[], dur: number) {
  const fx = synFx(k.ctx), g = fx.ground(k.pos);
  wave(fx, g, 10, null, { occ: 0.5 }); surge(fx, g, 9, { n: 10, c: EARTH, a: 0.25, r0: 4, life: 1.6 });
  const items = gs.map((gr, i) => ({ gr, i, tr: fx.trail(EARTH, 0.7, 0.6, R.AIR, 0.55, 2), air: fx.trail(AIR, 0.5, 0.3, R.AIR, 0.5, 1.5), prev: gr.body.position.clone(), thrown: false, done: false,
    sats: Array.from({ length: 4 }, (_, j) => ({ r: fx.rocks.add('chunk', gr.pos, 0.001, undefined, true), a: j * 1.57 + rr(), s: rr(0.12, 0.28), y: rr(-1, 1) })) }));
  own(k, fx.anim(dur + 4, (_u, dt, t) => {
    let any = false; const c = k.chest();
    const e = out3(t / 0.4) * sat((dur + 0.8 - t) / 0.6);
    if (e > 0) for (let j = 0; j < 4; j++) fx.b.ribbon(fx.path(32, (s, p) => polar(c, 6.5 + (j % 2) * 1.5, t * 3 + j * 1.57 - s * 2.2, 1.5 + j * 0.9 + s, p)), (s) => 0.5 + s * 0.8, j % 2 ? EARTH : AIR, (s) => Math.sin(s * Math.PI) * 0.4 * e, R.AIR, { seed: j, tile: 0.25 });
    if (t < dur) for (let j = fx.n(dt * 12); j > 0; j--) fx.cloud(polar(g, 6.5, rr(0, TAU), 0.8, _p), 1, { v: _v.set(0, 2, 0), s1: 2.2, life: 1.2, a: 0.2 * fx.clearView(_p, 8), c: EARTH, swirl: 2.5, c0: g, floor: g.y, rise: 2 });
    for (const it of items) {
      if (it.done) continue;
      const b = it.gr.body, p = b.position;
      if (!it.gr.held && !it.thrown) { it.thrown = true; fx.ph.vaporRing(p, _v.subVectors(p, it.prev).normalize(), 2.5, { n: 14, a: 0.35, life: 0.4 }); fx.ph.pressure(p, 4, { life: 0.3 }); for (const s of it.sats) { s.r.vel.subVectors(p, it.prev).divideScalar(Math.max(dt, 1e-3)).multiplyScalar(0.6); fx.rocks.ballistic(s.r, g.y, 1.2); } }
      if (it.thrown && (t > dur + 3.5 || (p.distanceToSquared(it.prev) < 0.01 && t > dur + 1.2) || !b.object.parent)) { it.done = true; it.tr.end(); it.air.end(); continue; }
      any = true; it.tr.push(p); if (it.thrown) it.air.push(p);
      if (!it.thrown) {
        gripAir(fx, p, 1.7, 0.9, it.i);
        if (it.i % 2 === 0) airLink(fx, k.sock(it.i % 4 ? 'handL' : 'handR'), p, 0.2, 0.7 * e, it.i);
        for (const s of it.sats) { s.a += dt * 5; polar(p, 2.1, s.a, s.y, s.r.pos); s.r.scale.setScalar(s.s * Math.min(1, t * 3)); s.r.quat.y += dt; s.r.quat.normalize(); }
        if (Math.random() < dt * 10) fx.ph.grit(p, 3, 2);
        if (Math.random() < dt * 4) fx.rocks.debris(p, 1, 2, 0.12, { life: 1.5 });
      }
      it.prev.copy(p);
    }
    if (!any && t > dur) return false;
  }, () => { for (const it of items) { it.tr.end(); it.air.end(); if (!it.thrown) it.sats.forEach((s) => s.r.kill()); } }));
}
export function boulderHit(k: Kit, p: Vec3) {
  const fx = synFx(k.ctx), g = fx.ground(p);
  fx.rocks.debris(p, 22, 14, 0.35, { radius: 1, trail: 0.1, life: 3.5, spread: 1 });
  for (let j = 0; j < 2; j++) { const a = rr(0, TAU); fx.rocks.erupt(polar(g, 1.5, a), { shape: 'spike', height: rr(1.8, 3), width: 2.4, dir: V(Math.cos(a), 1.2, Math.sin(a)), hold: 2, sink: 0.8 }); }
  fx.rocks.debris(p, 4, 10, 0.6, { shape: 'boulder', radius: 0.8, life: 4 });
  if (Math.random() < 0.5) fx.ph.burstCloud(up(g, 1.5), 2.4, { c: EARTH, a: 0.45, v: V(0, 4, 0), life: 1.4 });
  jets(fx, g, 5, 3, { c: EARTH.clone().multiplyScalar(0.6), size: 0.6 });
  wave(fx, g, 7, null, { occ: 0.5, life: 0.5 }); fx.ph.cracks(g, 4.5, 8); fx.ph.pressure(p, 6, { k: 1.2, life: 0.35 });
  fx.ph.sparks(p, 16, 16);
}

// ---------------------------------------------------------------- singularities
/** Black hole with an accretion disc, inflowing matter and optional polar jets. */
function singularity(k: Kit, c: Vec3, h: Hue, r: number, dur: number, o: { reach: number; jets?: number; tilt?: number; dust?: THREE.Color; power?: number; over?: boolean }) {
  const fx = synFx(k.ctx), B = k.fx, tilt = o.tilt ?? 0.15, g = fx.ground(c), drop = c.y - g.y, dust = o.dust ?? DUST;
  const m = hole(fx, c, h, tilt, o.over);
  const lens = B.grab.enabled ? B.mesh('bhLens', { at: c, scale: 0.01 }) : null;
  const disc = fx.shape('disc', { h, at: c, alb: dust, occ: 0.4, heat: 0.55, x: [0.5, 0.45, 4, 1.1], soft: r * 2, order: 9 });
  const side = V().subVectors(c, fx.ctx.camera.position).setY(0).normalize();
  const nrm = V(0, 1, 0).applyAxisAngle(side, -tilt).applyAxisAngle(V(-side.z, 0, side.x), -0.17).normalize();
  disc.face(nrm);
  const t1 = V().crossVectors(nrm, side).normalize(), t2 = V().crossVectors(nrm, t1);
  const jet = o.jets ? [1, -1].map((s) => ({ s, a: fx.shape('column', { h, heat: 1.4, occ: 0.25, x: [4, 1.5, 0.8, 1.8], soft: r, order: 13 }), b: fx.shape('column', { h, heat: 1.8, occ: 0.2, x: [7, -1, 0.6, 2.2], soft: r, order: 13 }) })) : [];
  const L = fx.light(up(c, -r), h.hex, 3, r * 14, Infinity);
  /** A point on the rim of the disc, where beams leave without crossing the shadow. */
  const rim = (to: Vec3) => { const o = to.clone().sub(c); o.addScaledVector(nrm, -o.dot(nrm)); if (o.lengthSq() < 1e-4) o.copy(t1); return o.normalize().multiplyScalar(api.r * 1.8).add(c); };
  const api = { r, c, rim, charge: 0, stop: () => task.stop() };
  const rocks = Array.from({ length: fx.n(18 + r * 5) }, (_, i) => {
    const rk = fx.rocks.add(i % 4 ? 'chunk' : 'plate', c, 0.001, undefined, true); rk.glow.copy(h.mid);
    return { rk, ph: Math.random(), a: (i % 4) * 1.5708 + rr(-0.5, 0.5), T: rr(2.2, 4), s: (0.08 + r * 0.14) * (0.4 + Math.random() ** 2 * 1.5), low: i % 2 ? 1 : 0.3 };
  });
  const at = (d: number, a: number, low: number, out: Vec3) => out.copy(c).addScaledVector(t1, Math.cos(a) * d).addScaledVector(t2, Math.sin(a) * d).setY(out.y - low);
  const task = fx.anim(dur, (_u, dt, t) => {
    const s = out3(t / 0.7) * (1 - in3((t - dur + 0.4) / 0.4)), Q = api.r * Math.max(0.01, s), reach = o.reach;
    m.set(Q, Math.min(1, s * 1.5), (o.power ?? 1) * (0.9 + api.charge * 0.3), dt);
    if (lens) { lens.scale(Q * 7); lens.alpha = Math.min(1, s * 1.5); }
    disc.s(Math.min(reach, Q * 9)); disc.a = s;
    for (const j of jet) {
      const len = (j.s > 0 ? o.jets! : Math.min(o.jets!, drop)) * (0.4 + api.charge * 0.8) * s, base = _p.copy(c).addScaledVector(nrm, j.s * Q * 1.1);
      _v.copy(nrm).multiplyScalar(j.s);
      j.a.pos.copy(base); j.a.face(_v); j.a.s(Q * 0.5, len, Q * 0.5); j.a.a = s * (0.4 + api.charge * 0.6);
      j.b.pos.copy(base); j.b.face(_v); j.b.s(Q * 0.18, len * 1.3, Q * 0.18); j.b.a = s;
      fx.b.ribbon(fx.path(32, (q, p) => { const an = q * 14 - t * 16, w = Q * (0.3 + q * 1); p.copy(base).addScaledVector(_v, q * len).addScaledVector(t1, Math.cos(an) * w).addScaledVector(t2, Math.sin(an) * w); }), Q * 0.15, h, (q) => (1 - q) * s, R.FILAMENT, { seed: j.s, speed: 3 });
    }
    for (const it of rocks) {
      const q = (it.ph + t / it.T) % 1, e = q * q * 0.6 + q * 0.4, d = mix(reach, Q * 1.5, e);
      at(d, it.a - e * 5 - t * 0.3, (1 - e) ** 2 * drop * it.low, it.rk.pos);
      it.rk.scale.setScalar(it.s * s * Math.min(1, q * 6, (1 - q) * 5) + 0.001); it.rk.quat.x += dt * 2; it.rk.quat.normalize(); it.rk.glowAmt = e * e * 3;
    }
    // spiral arms of matter torn off the street
    for (let i = 0; i < 5; i++) {
      const base = i * 1.2566 - t * 1.1, low = drop * (i % 2 ? 0.95 : 0.5);
      const pts = fx.path(36, (q, p) => at(mix(reach, Q * 2.6, q), base - q * 4.5, (1 - q) ** 2 * low, p));
      if (i % 2) fx.b.ribbon(pts, (q) => Q * (1.1 - q * 0.8), dust, (q) => Math.sin(q * Math.PI) * 0.5 * s, R.AIR, { seed: i, tile: 0.3 / Q, speed: 1.5 });
      else fx.b.ribbon(pts, (q) => Q * (0.2 + q * 0.3), h, (q) => Math.sin(q * Math.PI) * q * s * (0.6 + api.charge * 0.5), R.FLOW, { seed: i, tile: 0.4 / Q, speed: 2 });
    }
    for (let i = fx.n(dt * 70); i > 0; i--) {
      const a = rr(0, TAU), d = Q * rr(3.5, 7), l = rr(0.4, 0.8);
      at(d, a, rr(-0.3, 0.3) * Q, _p);
      _v.subVectors(c, _p).multiplyScalar(0.5 / l).addScaledVector(_q.crossVectors(nrm, _w.subVectors(_p, c).normalize()), -d * 0.8);
      fx.spark(_p, _v, h.mid, 4, 0.02 + r * 0.015, l, { drag: 0, stretch: 0.05 });
    }
    for (let i = fx.n(dt * 10); i > 0; i--) {
      const a = rr(0, TAU), d = reach * rr(0.5, 1);
      fx.cloud(polar(g, d, a, 1, _p), 1 + r * 0.6, { v: _v.set(-Math.cos(a) * d * 0.6, drop * 0.5, -Math.sin(a) * d * 0.6), s1: 1.5 + r, life: 1.6, a: 0.25 * s, c: dust, drag: 0.5, rise: drop * 0.2, swirl: -1.2, c0: g, floor: g.y });
    }
  }, () => { m.stop(); lens?.remove(); fx.free(disc); jet.forEach((j) => { fx.free(j.a); fx.free(j.b); }); rocks.forEach((i) => i.rk.kill()); L?.release(); });
  return own(k, api);
}

/** Release of everything a singularity swallowed. */
function release(fx: SynFx, c: Vec3, g: Vec3, r: number, h: Hue, o: { pillar?: number; smoke?: number } = {}) {
  fx.flash(c, h, r, 0.35, 0.9);
  shell(fx, c, r * 1.2, h, { life: 0.7, flat: 0.3, delay: 0.05, heat: 1.2 });
  blast(fx, c, r * 0.4, h, { ground: false, lobes: 3, smoke: o.smoke ?? 0.45, life: 1.8, shell: false, heat: 0.95 });
  // an equatorial ring of ejecta
  for (let i = 0, n = Math.max(6, fx.n(10)); i < n; i++) { const a = (i / n) * TAU + rr(-0.2, 0.2); fx.sims.play(BOOMS[i % 3], polar(c, r * 0.2, a, rr(-1, 1)), r * rr(0.16, 0.24), h, { life: rr(1.1, 1.6), grow: 1.7, delay: rr(0, 0.1), start: 0.05, end: 0.7, heat: 0.95, cool: 0.7, smoke: 0.3, v: V(Math.cos(a) * r * 1.8, 0, Math.sin(a) * r * 1.8), drag: 2.5 }); }
  fx.anim(0.7, (u) => { for (let i = 0; i < 14; i++) { const a = i * 2.4, y = ((i * 0.618) % 1) * 1.2 - 0.3, s = Math.sqrt(1 - y * y), d0 = r * out3(u) * 1.3; fx.b.ribbon(fx.path(8, (q, p) => { const d = d0 * (1 - q * 0.6); p.set(c.x + Math.cos(a) * s * d, c.y + y * d, c.z + Math.sin(a) * s * d); }), (q) => r * 0.04 * (1 - q * 0.8), h, (q) => (1 - q) * (1 - u), R.FLOW, { seed: i, tile: 3 / r }); } });
  if (o.pillar) { column(fx, g, r * 0.16, o.pillar, h, { life: 1.2, scroll: 4, taper: 0.6, heat: 1.5, dens: 2 }); column(fx, g, r * 0.3, o.pillar * 0.7, h, { life: 1.4, scroll: 2.5, twist: 2, taper: 1 }); }
  wave(fx, g, r * 1.3, h, { life: 0.8, heat: 1.4 }); wave(fx, g, r, h, { life: 0.7, delay: 0.15, occ: 0.1 });
  wall(fx, g, r * 1.1, r * 0.2, h, { life: 1, heat: 0.9, occ: 0.3, alb: h.smoke });
  mark(fx, g, r * 0.7, h, { life: 10, heat: 1.1, cool: 6, hold: 1 });
  surge(fx, g, r * 1.2, { n: 16, a: 0.3 });
  fx.rocks.debris(up(g, 1), 24, 20, 0.35, { glow: h.hex, glowAmt: 5, radius: r * 0.3, trail: 0.15, life: 4 });
  fx.sparks(c, h, { n: 160, speed: r * 2.5, life: 1.2, size: 0.07, drag: 1.2 });
  fx.light(c, h.hex, 3, 40, 1);
}

export function horizon(k: Kit, at: Vec3, g: Vec3, dur: number) {
  // drawn a little above the pull so the hero does not hide it
  const fx = synFx(k.ctx), h = HUE.ion, c = up(at, 2.5);
  const bh = singularity(k, c, h, 1.8, dur, { reach: 18, jets: 30 });
  mark(fx, g, 16, h, { life: dur + 0.5, heat: 0.8, hold: dur, cool: 0.5, reveal: dur * 0.7, pulse: -7, occ: 0.5 });
  fx.sparks(c, h, { n: 100, r: 14, inward: true, life: 0.6, size: 0.05 });
  fx.beam(k.sock('handR'), c, h, 0.4, 0.5);
  let w = 0;
  own(k, fx.anim(dur, (u, dt) => {
    bh.r = 1.8 + u * 1; bh.charge = u;
    const hand = k.sock('handR'), side = V().subVectors(c, hand).setY(0).normalize();
    for (const s of [-1, 1]) {
      const R1 = bh.r * 3, al = Math.min(1, (1 - u) * 10);
      fx.b.ribbon(fx.path(28, (q, p) => { const e = Math.sin(q * Math.PI) * 3 + q * R1; p.lerpVectors(hand, c, q); p.x -= side.z * s * e; p.z += side.x * s * e; p.y += Math.sin(q * Math.PI) * 1.5 + Math.sin(q * 9 - fx.time * 8 + s) * 0.3; }), (q) => (0.3 + u * 0.3) * (0.4 + Math.sin(q * Math.PI) * 0.8), h, al, R.FLOW, { seed: s, speed: 3, tile: 0.5 });
    }
    fx.b.sprite(k.sock('handR'), 0.6, h, 1, S.CORE);
    if ((w -= dt) <= 0) { w = 0.7; fx.decal('wave', g, 20, { h, heat: 0.9, occ: 0.2 }, 0.7, (s, q) => { s.k = 0.75 * (1 - q); s.a = Math.sin(q * Math.PI); }); }
  }));
  return {
    lash(p: Vec3, ground: boolean) {
      fx.beam(bh.rim(p), p, h, ground ? 0.35 : 0.45, 0.3, { helix: 1 });
      fx.sparks(p, h, { n: 16, speed: 14, up: 4 });
      if (ground) { fx.sims.play(pick(BOOMS), up(p, 1), 2, h, { life: 0.8, grow: 1.4, end: 0.6, smoke: 0.3, cool: 0.7 }); mark(fx, p, 2.5, h, { life: 3, cool: 1.5 }); }
    },
    end() { feel(k, c, 18); release(fx, c, g, 24, h, { pillar: 90 }); linger(fx, g, 14, 4, h); },
  };
}

export function gammaWell(k: Kit, at: Vec3, g: Vec3, dur: number) {
  const fx = synFx(k.ctx), h = HUE.gamma, c = up(at, 3);
  const bh = singularity(k, c, h, 1.8, dur, { reach: 16, dust: TOXIC, tilt: -0.2 });
  const fun = [0, 1].map((i) => fx.shape('funnel', { h, at: g, alb: TOXIC, occ: i ? 0.15 : 0.4, heat: i ? 0.9 : 0.6, x: [0.8 + i * 0.5, 0.6, 1.5, 1.2], soft: 2 }));
  mark(fx, g, 17, h, { life: dur + 6.5, heat: 1, hold: dur + 3, cool: 3.5, reveal: 1.5, pulse: -5, occ: 0.6 });
  for (let i = 0; i < 6; i++) { const p = fx.ground(polar(g, rr(4, 13), i * 1.05 + rr())); if (fx.open(p, g.y)) pool(fx, p, rr(2, 3.5), h, dur + 6, { heat: 0.8, occ: 0.7 }); }
  own(k, fx.anim(dur, (u, dt, t) => {
    const s = out3(t / 0.8) * sat((dur - t) / 0.4); bh.r = 1.8 + u * 0.7; bh.charge = u;
    fun.forEach((f, i) => { const q = (i ? 3 : 4.5) * (0.5 + s * 0.5); f.s(q, c.y - g.y - bh.r * 0.5, q); f.a = s; });
    for (let i = fx.n(dt * 50); i > 0; i--) fx.spark(polar(g, rr(2, 14), rr(0, TAU), 0.3, _p), _v.set(0, rr(2, 6), 0), h.mid, 4, rr(0.05, 0.1), rr(1, 2), { kind: P.EMBER, drag: 0.3 });
    for (let i = fx.n(dt * 8); i > 0; i--) { const a = rr(0, TAU); polar(c, bh.r * 4.5, a, rr(-1, 1), _p); fx.sims.play('ball', _p, bh.r * 0.8, h, { v: _v.set(-Math.cos(a) * 6 + Math.sin(a) * 6, 0, -Math.sin(a) * 6 - Math.cos(a) * 6), life: 0.7, grow: 0.5, heat: 0.8, a: 0.6, smoke: 0.15 }); }
  }, () => { fun.forEach((f) => fx.free(f)); }));
  return {
    pulse() {
      wave(fx, g, 18, h, { life: 0.7, heat: 1.1, occ: 0.1 });
      shell(fx, c, 14, h, { life: 0.6, r0: bh.r * 2, heat: 0.9, fill: 0.2, flat: 0.25 });
      for (const e of k.nearest(at, 22).slice(0, 3)) { const p = k.center(e); fx.bolt(bh.rim(p), p, h, { w: 0.6, life: 0.25, jag: 0.18, regen: 0.08 }); }
    },
    end() {
      feel(k, g, 15); release(fx, c, g, 20, h, { smoke: 0.35 });
      // a squat mushroom of fallout
      for (let i = 0; i < 5; i++) { const a = i * 1.257; fx.sims.play(BOOMS[i % 3], polar(c, 5, a, 6), 6, h, { life: 2.4, grow: 1.4, delay: 0.2 + i * 0.05, end: 0.7, heat: 0.95, cool: 0.6, smoke: 0.3, v: V(Math.cos(a) * 5, 8, Math.sin(a) * 5), drag: 1 }); }
      column(fx, g, 3, 22, h, { life: 1.6, scroll: 2, occ: 0.5, alb: TOXIC });
      linger(fx, g, 15, 6.5, h, { rate: 90, haze: TOXIC, a: 0.2 });
      fx.light(up(g, 3), h.hex, 2, 28, 6);
      fx.anim(6, (u, dt) => {
        for (let i = fx.n(dt * 14 * (1 - u * 0.7)); i > 0; i--) fx.sims.play('blaze', polar(g, rr(2, 13), rr(0, TAU), 0, _p), rr(1.2, 2.2), h, { life: 1.4, heat: 0.9, a: 0.8, smoke: 0.3 });
        for (let i = fx.n(dt * 30); i > 0; i--) fx.spark(polar(g, rr(0, 15), rr(0, TAU), rr(6, 12), _p), _v.set(rr(-0.5, 0.5), -2, rr(-0.5, 0.5)), h.mid, 3, 0.06, 3, { kind: P.EMBER, drag: 0.1 });
      });
    },
  };
}

// ---------------------------------------------------------------- orbit breaker
export function breaker(k: Kit, start: Vec3, to: Vec3, gs: Grip[]) {
  const fx = synFx(k.ctx), h = HUE.warp;
  quake(fx, start, 10, { dust: 0.3, debris: 0.6 });
  wave(fx, start, 14, h, { life: 0.6, heat: 0.8 });
  const lens = k.fx.grab.enabled ? k.fx.mesh('warp', { a: h.mid, b: h.deep, param: 1, scale: 0.01, at: start }) : null;
  const tr = gs.slice(0, 8).map((g) => ({ g, t: fx.trail(AIR, Math.min(1.2, 0.4 + g.radius * 0.5), 0.6, R.AIR, 0.5, 2) }));
  const mine = [fx.trail(VAPOR, 0.4, 0.8, R.AIR, 0.6, 3), fx.trail(VAPOR, 0.4, 0.8, R.AIR, 0.6, 3)];
  const ring = fx.shape('disc', { h, alb: DUST, occ: 0.35, heat: 0.6, x: [0.8, 0.5, 4, 1.05], soft: 2 });
  const d = V(0, 1, 0); let down = false;
  const task = own(k, fx.anim(2.5, (_u, _dt, t) => {
    const c = k.chest(), e = out3(t / 0.3);
    if (lens) { lens.pos.copy(c); lens.scale(9 * e); lens.alpha = 0.7; }
    ring.pos.copy(c).y -= 2; ring.s(9 * e); ring.a = e;
    mine[0].push(k.sock('handL')); mine[1].push(k.sock('handR'));
    tr.forEach(({ g, t: x }, i) => { if (!g.held) return; const p = k.center(g.body, _p).clone(); x.push(p); gripAir(fx, p, Math.max(1, g.radius * 1.3), 0.8, i, AIR, 2); if (i < 5) stream(fx, c, p, h, 0.15, 0.6, { seed: i, strands: 1, core: false, bow: 0.5 }); });
    for (let j = 0; j < 3; j++) fx.b.ribbon(fx.path(28, (s, p) => polar(c, 3 + s * 4, t * 10 + j * 2.1 + s * 4, (down ? 1 : -1) * s * 14, p)), (s) => 0.4 + s, VAPOR, (s) => Math.sin(s * Math.PI) * 0.45, R.AIR, { seed: j, tile: 0.2, speed: 2 });
    fx.ph.airStreaks(c, d.clone().negate(), 6, 70, { r: 6, spread: 0.05, len: 0.1 });
  }, () => { lens?.remove(); tr.forEach((x) => x.t.end()); mine.forEach((x) => x.end()); fx.free(ring); }));
  return {
    apex() {
      down = true; const c = k.chest(); d.subVectors(to, c).normalize();
      fx.ph.vaporRing(c, d, 12, { n: 24, a: 0.3, life: 0.6 }); k.fx.warp(c, 16, 0.5);
      fx.decal('wave', to, 20, { h, heat: 1, occ: 0.2 }, 0.45, (s, u) => { s.k = 0.8 * (1 - u); });
    },
    land() {
      task.stop(); feel(k, to, 15, true);
      quake(fx, to, 22, { dust: 0.45, debris: 0.7 });
      wave(fx, to, 30, h, { life: 0.8, heat: 1.1 }); wave(fx, to, 22, h, { life: 0.7, heat: 0.9, delay: 0.15, occ: 0 });
      mark(fx, to, 14, h, { life: 8, heat: 0.7, cool: 3, occ: 0.5 });
      fx.after(0.08, () => fx.ph.vaporRing(up(to, 10), UP, 14, { n: 24, a: 0.3, life: 0.7, drift: 5 }));
      k.fx.warp(up(to, 2), 30, 0.7);
      // debris hangs weightless for a beat, then drops
      for (let i = 0, n = fx.n(30); i < n; i++) {
        const a = around(fx, to, i, n, 20), p = polar(to, rr(7, 18), a, 0.3), s = rr(0.2, 0.6), hgt = rr(1.5, 7), hold = rr(0.8, 1.6);
        if (!fx.open(p, to.y)) continue;
        const rk = fx.rocks.add(i % 3 ? 'chunk' : 'plate', p, s, (r, dt) => { r.pos.y = p.y + hgt * out3(r.t / 0.6); r.quat.x += dt; r.quat.normalize(); r.glowAmt = 2 * (1 - r.t / hold); if (r.t > hold) fx.rocks.ballistic(r, p.y, 2.5); }, true);
        rk.glow.copy(h.mid);
      }
    },
  };
}

// ---------------------------------------------------------------- cosmic collapse
export function collapse(k: Kit, c: Vec3, g: Vec3, dur: number, R0: number) {
  const fx = synFx(k.ctx), h = HUE.cosmic, I = HUE.ion;
  fx.overSmoke(dur + 5);
  const bh = singularity(k, c, h, 5, dur, { reach: 45, jets: 120, power: 1.1, tilt: 0.25, over: true });
  const sats = [0, 1, 2, 3].map(() => own(k, orb(fx, c, 1.8, I, { life: dur, rings: 3, arcs: 6 })));
  const tails = sats.map(() => fx.trail(I, 1.6, 0.6, R.FLOW, 0.9));
  const fun = [0, 1].map((i) => fx.shape('funnel', { h, at: g, alb: DUST, occ: i ? 0.15 : 0.45, heat: i ? 0.9 : 0.5, x: [0.5 + i * 0.4, 0.5, 1.5, 1.2], soft: 5 }));
  mark(fx, g, 50, h, { life: dur + 0.5, heat: 1.1, hold: dur, cool: 0.5, reveal: dur * 0.8, pulse: -6, occ: 0.6 });
  fx.flash(c, h, 30, 0.6); fx.beam(k.sock('handR'), c, I, 1, 0.8);
  // slabs of street lifted and circling
  const slabs = Array.from({ length: fx.n(40) }, (_, i) => {
    const a = rr(0, TAU), d = rr(10, R0 * 0.7), p = fx.ground(polar(g, d, a)), s = rr(0.5, 2.2), hgt = rr(6, 30), dl = rr(0, 2);
    const r = fx.rocks.add(i % 2 ? 'roadslab' : 'chunk', p, 0.001, (r, dt) => {
      const t = r.t - dl; if (t < 0) return; const u = sat(t / (dur - dl));
      polar(g, d * (1 - u * 0.6), a - t * (0.3 + u), p.y - g.y + hgt * out3(t / 3), r.pos); r.scale.setScalar(s * Math.min(1, t * 3)); r.quat.x += dt * 0.8; r.quat.normalize(); r.glowAmt = u * 4;
    }, s < 1);
    r.glow.copy(h.mid); return r;
  });
  let w = 0;
  own(k, fx.anim(dur, (u, dt, t) => {
    const s = out3(t / 1) * sat((dur - t) / 0.4); bh.r = 5 + t * 0.5; bh.charge = u;
    fun.forEach((f, i) => { const q = (i ? 7 : 11) * (0.5 + s * 0.5); f.s(q, c.y - g.y - bh.r * 0.5, q); f.a = s; });
    sats.forEach((o, i) => { tails[i].push(o.pos); if (o.pos.distanceTo(c) > bh.r * 2.2) stream(fx, o.pos, bh.rim(o.pos), I, 0.7 + u * 0.6, s, { seed: i, bow: 3 }); });
    for (let i = fx.n(dt * 14); i > 0; i--) { const a = rr(0, TAU); fx.cloud(polar(g, rr(6, 16), a, rr(1, 10), _p), 3, { v: _v.set(0, 12, 0), s1: 7, life: 1.8, a: 0.25 * s, swirl: -2, c0: g, rise: 10, drag: 1, floor: g.y, sim: SIM.WISP }); }
    if ((w -= dt) <= 0) { w = 0.8; fx.decal('wave', g, R0, { h, heat: 1, occ: 0.3 }, 0.8, (q, x) => { q.k = 0.8 * (1 - x); q.a = Math.sin(x * Math.PI); }); }
  }, () => { fun.forEach((f) => fx.free(f)); tails.forEach((t) => t.end()); slabs.forEach((r) => r.kill()); }));
  return {
    sats,
    lash(from: Vec3, p: Vec3) { fx.beam(from, p, I, 0.8, 0.35, { helix: 1 }); fx.sparks(p, I, { n: 20, speed: 25, size: 0.08, up: 8 }); fx.sims.play(pick(BOOMS), p, 4, I, { life: 0.8, grow: 1.4, end: 0.6, smoke: 0.2, cool: 0.7 }); },
    implode() {
      fx.sparks(c, h, { n: 300, r: 35, inward: true, life: 0.4, size: 0.15, stretch: 0.06 });
      fx.temp('disc', { h, at: c, heat: 1.5, occ: 0.2, x: [2, 0.5, 5, 1.4], soft: 5 }, 0.4, (s, u) => { s.s(mix(45, 2, in3(u))); s.a = u; });
      fx.anim(0.4, (u) => { fx.b.sprite(c, 4 + u * 10, h, 1.5, S.CORE); fx.b.sprite(c, 10 + u * 30, h, u, S.FLARE, 0, 2.5); });
    },
    burst() {
      feel(k, c, 28); feel(k, g, 30);
      release(fx, c, g, R0, h, { pillar: 220, smoke: 0.35 });
      // supernova remnant: nested shells and an equatorial ring of filaments
      shell(fx, c, R0 * 1.3, I, { life: 1.3, r0: 5, heat: 1.3, fill: 0.4 });
      shell(fx, c, R0 * 1.6, h, { life: 1.6, flat: 0.12, heat: 1.4, fill: 0.6, delay: 0.1 });
      fx.temp('disc', { h, at: c, heat: 1.1, occ: 0.2, x: [-0.6, 0.3, 7, 1.15], soft: 8 }, 3, (s, u) => { s.s(mix(10, R0 * 1.5, out3(u))); s.a = 1 - u; });
      fx.temp('shell', { h: HUE.warp, at: c, heat: 1, occ: 0.1, x: [1.2, 0.8, 0, 0], soft: 8 }, 3.5, (s, u) => { s.s(mix(15, R0 * 0.8, out3(u))); s.k = u * 0.6; s.a = 1 - u; }, 0.2);
      for (let i = 0; i < 6; i++) { const d = dir3(); d.y = Math.abs(d.y) * 0.7; fx.sims.play(BOOMS[i % 3], c.clone().addScaledVector(d, 14), rr(12, 18), i % 3 ? h : I, { life: rr(2.2, 3.2), grow: 1.6, delay: i * 0.06, end: 0.7, heat: 0.95, cool: 0.7, smoke: 0.3, v: d.multiplyScalar(30), drag: 1.2 }); }
      fx.sparks(c, HUE.solar, { n: 300, speed: 110, life: 2, size: 0.2, drag: 1, grav: 10 });
      linger(fx, g, R0 * 0.7, 6, h, { rate: 80 });
    },
    fall(to: Vec3) {
      const cm = own(k, comet(fx, up(to, 24), 1.3, h, { tail: 0.4 }));
      return { move: (p: Vec3) => cm.pos.copy(p), hit: (p: Vec3) => { cm.stop(); blast(fx, p, 6, h, { ground: true, lobes: 2, smoke: 0.35, debris: false }); } };
    },
  };
}

// ---------------------------------------------------------------- tidal grip
export function tidalCarry(k: Kit, b: Body) {
  const fx = synFx(k.ctx), h = HUE.warp, r = Math.max(1, Math.min(3, b.radius * 1.4));
  const lens = k.fx.grab.enabled ? k.fx.mesh('warp', { a: h.mid, b: h.deep, param: 1, scale: 0.01, at: b.position }) : null;
  const tr = [fx.trail(h, r * 0.8, 0.45, R.FLOW, 1), fx.trail(h, r * 0.6, 0.45, R.FLOW, 0.9), fx.trail(AIR, r * 0.6, 0.6, R.AIR, 0.4, 2)];
  const c = k.center(b);
  const rocks = Array.from({ length: 8 }, () => ({ r: fx.rocks.add('chunk', c, 0.001, undefined, true), a: rr(0, TAU), d: rr(1.5, 3), s: rr(0.15, 0.35) }));
  const task = own(k, fx.anim(1.2, (u, dt, t) => {
    k.center(b, c); const e = out3(t / 0.2);
    if (lens) { lens.pos.copy(c); lens.scale(r * 4 * e); }
    gripAir(fx, c, r * 1.2, e, 0, h, 3); gripAir(fx, c, r * 1.6, e, 2, AIR, 2);
    tr.forEach((x, i) => x.push(polar(c, r, t * 20 + i * 2.1, Math.cos(t * 20 + i * 2.1) * r, _p)));
    fx.b.sprite(c, r * 3, h, 0.4 * e, S.GLOW);
    for (const o of rocks) { o.a += dt * 9; polar(c, o.d * r * (1 - u * 0.5), o.a, Math.sin(o.a) * 0.5, o.r.pos); o.r.scale.setScalar(o.s * e + 0.001); }
    for (const e2 of k.nearest(b.position, 10).slice(0, 3)) if (e2 !== b) stream(fx, k.center(e2), c, h, 0.3, 0.9, { strands: 1, core: false });
    if (k.st.tidalDone === task) return false;
  }, () => { lens?.remove(); tr.forEach((x) => x.end()); rocks.forEach((o) => o.r.kill()); }));
  k.st.tidal = task;
}
export function tidalLand(k: Kit, p: Vec3) {
  const fx = synFx(k.ctx), h = HUE.warp, g = fx.ground(p);
  k.st.tidalDone = k.st.tidal;
  fx.sparks(p, h, { n: 60, r: 9, inward: true, life: 0.3, size: 0.04 });
  fx.decal('wave', g, 12, { h, heat: 1, occ: 0.3 }, 0.3, (s, u) => { s.k = 0.8 * (1 - u); });
  fx.temp('disc', { h, at: up(g, 1.5), alb: DUST, occ: 0.4, heat: 1.3, x: [1.5, 0.5, 4, 1.4] }, 0.35, (s, u) => { s.s(mix(10, 1, in3(u))); s.a = Math.min(1, u * 4); });
  fx.anim(0.35, (u, _dt, t) => { for (let j = 0; j < 6; j++) fx.b.ribbon(fx.path(20, (s, p) => { const q = sat(u * 1.4 - s * 0.5); polar(g, mix(11, 0.5, q), j * 1.047 + q * 3 + t * 4, mix(0.5, 2, q) + (j % 2) * 2 * (1 - q), p); }), (s) => 0.6 * (1 - s * 0.7), h, (s) => (1 - s) * Math.min(1, u * 5), R.FLOW, { seed: j, tile: 0.6 }); });
}
export function tidalCrush(k: Kit, p: Vec3) {
  const fx = synFx(k.ctx), h = HUE.warp, g = fx.ground(p);
  feel(k, p, 6.75, true); k.fx.warp(p, 10, 0.5);
  fx.flash(up(g, 1.5), h, 8, 0.3); blast(fx, up(g, 1.5), 4, h, { ground: true, lobes: 2, smoke: 0.3, mark: false, debris: false, col: false, light: false, life: 1 });
  wave(fx, g, 11, h, { life: 0.6, heat: 1.2 }); mark(fx, g, 8, h, { life: 5, cool: 2, heat: 1.1 });
  column(fx, g, 2, 14, h, { life: 0.6, scroll: 4, heat: 1.4 });
  fx.ph.cracks(g, 7, 8); surge(fx, g, 10, { n: 10, a: 0.3, life: 1.6 }); jets(fx, g, 7, 4);
  fx.ph.chunks(g, 24, 12, 0.18, { r: 3, slabs: 0.15 });
  fx.sparks(up(g, 1), h, { n: 50, speed: 20, flat: true, up: 5, size: 0.04 });
  fx.light(up(g, 3), h.hex, 2.5, 20, 0.5);
}
