import * as THREE from 'three';
import type { Entity, Vec3 } from '@/contracts';
import { DUST, HUE, P, R, S, SIM, VAPOR, synFx, type SynFx } from '@/powers/a/synfx/core';
import { TAU, UP, V, dir3, in3, mix, out3, pick, polar, rr, sat, smooth, type Hue } from '@/powers/a/synfx/glsl';
import { away, blast, column, comet, crystals, fire, jets, linger, mark, orb, pool, quake, rift, shell, shock, spray, stream, surge, wall, wave } from '@/powers/a/synfx/recipes';
import { hole } from '@/powers/a/synfx/hole';
import { BOOMS } from '@/powers/a/synfx/sims';
import { sheath } from '@/powers/a/synfx/skin';
import { rockGeometry, rockMaterial, rockMesh } from '@/powers/d/fx/rocks';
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
  if (k.type === 'cold') void fx.ice; else if (k.type === 'physical') void fx.rocks; else { void fx.rocks; fx.sims.warm(...BOOMS, 'ball', 'blaze'); }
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
const ORE = HUE.earth;
let oreMat: THREE.MeshStandardMaterial | null = null;
const dressed = new WeakMap<object, THREE.Object3D>();
/** Dress a spawned boulder in scanned rock without changing its collision size. */
export function dressBoulder(obj: THREE.Object3D, i: number) {
  if (!rockGeometry('boulder', i).attributes.uv) return;
  oreMat ??= rockMaterial({ tint: new THREE.Color(0.75, 0.8, 0.95), glow: ORE.hex, glowAmt: 0.3 });
  obj.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(obj), size = box.getSize(V()), c = box.getCenter(V()), R0 = Math.max(size.x, size.y, size.z) * 0.5;
  for (const ch of obj.children) ch.visible = false;
  const skin = new THREE.Group(); obj.worldToLocal(c); skin.position.copy(c); obj.add(skin);
  const m = rockMesh('boulder', R0, i); m.material = oreMat; m.rotation.set(rr(0, 6), rr(0, 6), 0); skin.add(m);
  for (let j = 0; j < 2; j++) {
    const d = dir3(), s = rockMesh('spike', V(R0 * 1.4, R0 * 0.9, R0 * 1.4), i + j); s.material = oreMat;
    s.position.copy(d).multiplyScalar(R0 * 0.45); s.quaternion.setFromUnitVectors(UP, d); skin.add(s);
  }
  dressed.set(obj, skin);
}
export function boulderRise(k: Kit, p: Vec3, i: number) {
  const fx = synFx(k.ctx), dl = i * 0.05;
  if (i === 0) fx.calm(k.pos, 60, 8, { dust: 0.15, fire: 0.1, debris: 0.3, slabs: 0.1, id: 'boulders' });
  fx.after(dl, () => {
    mark(fx, p, 2.4, ORE, { life: 5, heat: 0.9, cool: 2, occ: 0.8 });
    if (fx.clearView(p, 7) < 0.6) return;
    fx.cloud(up(p, 0.8), 0.8, { c: EARTH, a: 0.35, v: V(0, 5, 0), s1: 2, life: 1.1, floor: p.y, sim: SIM.BILLOW });
    fx.rocks.debris(p, 10, 10, 0.2, { radius: 1, up: 1.3, life: 2.5 });
    for (let j = 0; j < 2; j++) { const a = j * 3.1 + rr(); fx.rocks.erupt(polar(p, 1.4, a), { shape: 'roadslab', height: 0.5, width: 0.45, dir: V(Math.cos(a), 1, Math.sin(a)), hold: 2.5, sink: 1 }); }
    fx.sparks(up(p, 0.3), ORE, { n: 12, speed: 10, up: 8, life: 0.5 });
    column(fx, p, 0.8, 5, ORE, { life: 0.5, scroll: 4, heat: 0.8, occ: 0.2, alb: EARTH });
  });
}
export function boulderHalo(k: Kit, gs: Grip[], dur: number) {
  const fx = synFx(k.ctx), g = fx.ground(k.pos);
  wave(fx, g, 10, ORE, { occ: 0.4, heat: 0.8 }); shock(fx, up(g, 0.4), 11, null, { occ: 0.5, life: 0.5 });
    const items = gs.map((gr, i) => {
    let skin: THREE.Object3D | undefined; gr.body.object.traverse((o) => { skin ??= dressed.get(o); });
    return { gr, i, skin, tr: fx.trail(EARTH, 0.4, 0.35, R.AIR, 0.3, 1.5), hot: fx.trail(ORE, 0.6, 0.3, R.FLOW, 0.9), prev: gr.body.position.clone(), thrown: false, done: false,
      sats: Array.from({ length: 5 }, (_, j) => ({ r: fx.rocks.add('chunk', gr.pos, 0.001, undefined, true), a: j * 1.26 + rr(), s: rr(0.1, 0.25), y: rr(-1, 1) })) };
  });
  own(k, fx.anim(dur + 4, (_u, dt, t) => {
    let any = false; const c = k.chest();
    const e = out3(t / 0.4) * sat((dur + 0.8 - t) / 0.6);
    if (e > 0) for (let j = 0; j < 6; j++) {
      const glow = j % 3 === 0;
      fx.b.ribbon(fx.path(32, (s, p) => polar(c, 6.5 + (j % 2) * 1.5, t * 3 + j * 1.05 - s * 1.8, 1.2 + j * 0.6 + s * 0.8, p)), (s) => (glow ? 0.3 : 0.25 + s * 0.4), glow ? ORE : AIR, (s) => Math.sin(s * Math.PI) * (glow ? 0.6 : 0.3) * e, glow ? R.FLOW : R.AIR, { seed: j, tile: glow ? 0.8 : 0.3 });
    }
    for (const it of items) {
      if (it.done) continue;
      const b = it.gr.body, p = b.position;
      // boulders swinging past the lens shrink out of the way
      const vis = smooth(3, 8, p.distanceTo(fx.cam));
      it.skin?.scale.setScalar(Math.max(0.001, vis));
      if (!it.gr.held && !it.thrown) {
        it.thrown = true; _v.subVectors(p, it.prev).normalize();
        shock(fx, p, 3, ORE, { n: _v.clone(), life: 0.3 }); fx.ph.pressure(p, 4, { life: 0.3 });
        for (const s of it.sats) { s.r.vel.subVectors(p, it.prev).divideScalar(Math.max(dt, 1e-3)).multiplyScalar(0.6); fx.rocks.ballistic(s.r, g.y, 1.2); }
      }
      if (it.thrown && (t > dur + 3.5 || (p.distanceToSquared(it.prev) < 0.01 && t > dur + 1.2) || !b.object.parent)) { it.done = true; it.tr.end(); it.hot.end(); it.skin?.scale.setScalar(1); continue; }
      any = true; it.tr.a = 0.3 * vis; it.tr.push(p);
      if (it.thrown) { it.hot.a = 0.9 * vis; it.hot.push(p); }
      else {
        if (vis > 0.1) {
          gripAir(fx, p, 1.7, 0.6 * vis, it.i, AIR, 2); gripAir(fx, p, 2, 1 * vis, it.i + 3, ORE, 2);
          if (it.i % 2 === 0) airLink(fx, k.sock(it.i % 4 ? 'handL' : 'handR'), p, 0.15, 0.6 * e * vis, it.i);
        }
        for (const s of it.sats) { s.a += dt * 5; polar(p, 2.1, s.a, s.y, s.r.pos); s.r.scale.setScalar(s.s * Math.min(1, t * 3) * vis + 0.001); s.r.quat.y += dt; s.r.quat.normalize(); }
        if (Math.random() < dt * 10) fx.ph.grit(p, 3, 2);
      }
      it.prev.copy(p);
    }
    if (!any && t > dur) return false;
  }, () => { for (const it of items) { it.tr.end(); it.hot.end(); it.skin?.scale.setScalar(1); if (!it.thrown) it.sats.forEach((s) => s.r.kill()); } }));
}
export function boulderHit(k: Kit, p: Vec3) {
  const fx = synFx(k.ctx), g = fx.ground(p), a0 = away(fx, g);
  fx.calm(g, 40, 5, { dust: 0.15, fire: 0.1, debris: 0.3, slabs: 0.1, id: 'boulders' });
  fx.flash(up(g, 1.5), ORE, 5, 0.22);
  fx.rocks.debris(p, 18, 15, 0.35, { radius: 1, trail: 0.08, life: 3, spread: 1, glow: ORE.hex, glowAmt: 0.6 });
  fx.rocks.debris(p, 3, 11, 0.55, { shape: 'boulder', radius: 0.8, life: 3.5 });
  for (let j = 0; j < 3; j++) { const a = a0 + (j - 1) * 1.3 + rr(-0.3, 0.3), h = rr(5, 8); fx.rocks.erupt(polar(g, 2, a), { shape: 'crag', height: h, width: h * 0.9, dir: V(Math.cos(a) * 0.7, 1, Math.sin(a) * 0.7), hold: 1.8, sink: 0.8, rise: 0.12, glow: ORE.hex, glowAmt: 0.7, tint: 0.65 }); }
  spray(fx, g, 12, 22, ORE, { life: 0.9, w: 0.35, arc: TAU });
  column(fx, g, 1.6, 11, ORE, { life: 0.55, scroll: 4, heat: 1.1, occ: 0.3, alb: EARTH });
  fire(fx, up(g, 1.5), 2.6, { id: pick(BOOMS), h: ORE, life: 0.9, end: 0.6, smoke: 0.3, cool: 0.8, heat: 1 });
  if (Math.random() < 0.35) fx.cloud(up(g, 1.2), 1.2, { c: EARTH, a: 0.25, v: V(0, 6, 0), s1: 3, life: 1.3, floor: g.y, sim: SIM.BILLOW });
    wave(fx, g, 7, ORE, { occ: 0.4, life: 0.45, heat: 0.9 }); mark(fx, g, 4, ORE, { life: 6, cool: 2 });
  shock(fx, up(g, 0.5), 6, null, { occ: 0.5, life: 0.35 });
  fx.ph.pressure(p, 6, { k: 1.2, life: 0.35 });
  fx.sparks(up(g, 0.8), ORE, { n: 24, speed: 18, up: 6, life: 0.6, size: 0.04 });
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
function release(fx: SynFx, c: Vec3, g: Vec3, r: number, h: Hue, o: { pillar?: number; smoke?: number; core?: number } = {}) {
  fx.calm(g, r * 2.2, 10, { dust: 0.15, fire: 0.1, debris: 0.4, slabs: 0.2 });
  fx.flash(c, h, r, 0.35, 0.9);
  shell(fx, c, r * 1.2, h, { life: 0.7, flat: 0.3, delay: 0.05, heat: 1.2 });
  blast(fx, c, r * (o.core ?? 0.4), h, { ground: false, lobes: 3, smoke: o.smoke ?? 0.45, life: 1.8, shell: false, heat: 0.95 });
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
  fx.calm(g, 45, dur + 4, { fire: 0.1 });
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
  fx.calm(g, 50, dur + 10, { dust: 0.1, fire: 0.05, debris: 0.35, slabs: 0.1, depth: 0.8, id: 'gammawell' });
  const bh = singularity(k, c, h, 1.8, dur, { reach: 16, dust: TOXIC, tilt: -0.2, jets: 14 });
  // three electron orbits give the well an atomic silhouette
  const view = V().subVectors(c, fx.cam).setY(0).normalize(), right = V(-view.z, 0, view.x);
  const ax = [0, 1, 2].map((i) => { const an = 0.5 + i * 2.09, a = right.clone().multiplyScalar(Math.cos(an)).addScaledVector(UP, Math.sin(an)); return [a, V().crossVectors(view, a).multiplyScalar(0.38).addScaledVector(view, 0.9)]; });
  const fun = [0, 1].map((i) => fx.shape('funnel', { h, at: g, alb: TOXIC, occ: i ? 0.15 : 0.4, heat: i ? 0.9 : 0.6, x: [0.8 + i * 0.5, 0.6, 1.5, 1.2], soft: 2 }));
  mark(fx, g, 17, h, { life: dur + 0.5, heat: 1.1, hold: dur, cool: 0.5, reveal: 1.5, pulse: 5, occ: 0.6 });
    own(k, fx.anim(dur, (u, dt, t) => {
    const s = out3(t / 0.8) * sat((dur - t) / 0.4); bh.r = 1.8 + u * 0.7; bh.charge = u;
    fun.forEach((f, i) => { const q = (i ? 3 : 4.5) * (0.5 + s * 0.5); f.s(q, c.y - g.y - bh.r * 0.5, q); f.a = s; });
    ax.forEach(([a, b], i) => {
      const R1 = bh.r * (4.2 + i * 0.4) * s, ph = t * (4 + i) + i * 2;
      const at = (q: number, p: Vec3) => p.copy(c).addScaledVector(a, Math.cos(ph - q) * R1).addScaledVector(b, Math.sin(ph - q) * R1);
      fx.b.ribbon(fx.path(40, (q, p) => at(q * TAU, p)), 0.2, h, 0.5 * s, R.GLOW);
      fx.b.ribbon(fx.path(24, (q, p) => at(q * 2.4, p)), (q) => 0.7 * (1 - q * 0.9), h, (q) => (1 - q) * s, R.FLOW, { seed: i, tile: 0.5 });
      fx.b.sprite(at(0, _p), 1.4 * s, h, 1, S.CORE, i);
    });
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
      feel(k, g, 15); release(fx, c, g, 20, h, { smoke: 0.2, core: 0.28 });
      shock(fx, c, 26, h, { life: 0.8, heat: 1.2 }); shock(fx, c, 18, h, { life: 0.7, delay: 0.12, n: V(0.3, 1, 0.2) });
      // a compact mushroom: a rolling cap on a narrow stem
      for (let i = 0; i < 7; i++) { const a = (i / 7) * TAU; fire(fx, polar(c, 3.5, a, 4), 3.6, { id: BOOMS[i % 3], h, life: 2.2, grow: 1.4, delay: 0.15 + i * 0.03, end: 0.7, heat: 1, cool: 0.7, smoke: 0.2, v: V(Math.cos(a) * 5, 9, Math.sin(a) * 5), drag: 1.2 }); }
      fire(fx, up(c, 7), 5, { id: 'boom3', h, life: 2.4, delay: 0.25, end: 0.7, heat: 1, cool: 0.7, smoke: 0.2, v: V(0, 10, 0), drag: 1.2 });
      column(fx, g, 1.6, 20, h, { life: 1.8, scroll: 2, occ: 0.4, alb: TOXIC, taper: 0.6 });
      column(fx, g, 3, 16, h, { life: 1.4, scroll: 1.5, twist: 2, occ: 0.3, alb: TOXIC, heat: 0.8 });
      for (let i = 0; i < 7; i++) { const a = i * 0.9; rift(fx, polar(g, 2, a), V(Math.cos(a), 0, Math.sin(a)), rr(12, 18), 0.5, h, { life: 8, reveal: 0.4, hold: 3, cool: 4 }); }
      // fallout: irradiated crystals, rooted vents and drifting motes
      const vents: Vec3[] = [];
      for (let i = 0; i < 9; i++) {
        const p = fx.ground(polar(g, i ? rr(6, 14) : 0, i * 2.4)); if (!fx.open(p, g.y) && i) continue;
        vents.push(p);
        pool(fx, p, rr(2.2, 3.4), h, 7, { heat: 1, occ: 0.8 });
        crystals(fx, p, i ? 6 : 9, i ? rr(3.5, 5.5) : 9, h, 6.5, 0.2 + i * 0.05);
        fx.sims.play('blaze', p, rr(1.6, 2.2), h, { life: 6, delay: 0.4, heat: 1, a: 0.6, smoke: 0.3 });
      }
      linger(fx, g, 14, 6.5, h, { rate: 80 });
      fx.light(up(g, 3), h.hex, 2, 28, 6);
      let w = 0;
      fx.anim(6.2, (u, dt, t) => {
        const f = Math.min(1, t * 2) * (1 - smooth(0.7, 1, u));
        // slow ribbons of vapour curling up out of the vents
        vents.forEach((v, i) => {
          fx.b.ribbon(fx.path(16, (q, p) => polar(v, 0.3 + q * 1.5, i + q * 5 - t * 2, q * (i ? 8 : 14), p)), (q) => 0.6 + q * 0.6, h, (q) => Math.sin(q * Math.PI) * 0.8 * f, R.FLOW, { seed: i, tile: 0.4, speed: 1 });
          fx.b.sprite(up(v, 1.5), i ? 3 : 6, h, 0.25 * f * (0.7 + 0.3 * Math.sin(t * 4 + i)), S.GLOW);
        });
        // the remnant of the core hangs over the field
        const o = up(g, 11 + Math.sin(t) * 0.5);
        fx.b.sprite(o, 3 * f, h, 1, S.CORE, 3); fx.b.sprite(o, 9, h, 0.35 * f, S.GLOW);
        ax.forEach(([a, b], i) => fx.b.ribbon(fx.path(24, (q, p) => { const an = t * 3 + i * 2 - q * 3; p.copy(o).addScaledVector(a, Math.cos(an) * 5.5).addScaledVector(b, Math.sin(an) * 5.5); }), (q) => 0.55 * (1 - q * 0.9), h, (q) => (1 - q) * f, R.FLOW, { seed: i, tile: 0.5 }));
        if ((w -= dt) <= 0 && vents.length) {
          w = 0.35; const v = pick(vents), o = pick(vents);
          wave(fx, v, 5, h, { life: 0.8, heat: 0.8 * f, occ: 0 });
          fx.bolt(o, up(v, 2), h, { w: 0.6, life: 0.25, i: f });
          fx.cloud(up(v, 2.5), 0.8, { v: V(0, 3, 0), s1: 2.2, life: 2, a: 0.2 * f, c: TOXIC, rise: 2, sim: SIM.WISP });
        }
        for (let i = fx.n(dt * 40); i > 0; i--) fx.spark(polar(g, rr(0, 15), rr(0, TAU), rr(6, 12), _p), _v.set(rr(-0.5, 0.5), -2.5, rr(-0.5, 0.5)), h.mid, 4, 0.1, 3, { kind: P.EMBER, drag: 0.1 });
      });
    },
  };
}

// ---------------------------------------------------------------- orbit breaker
export function breaker(k: Kit, start: Vec3, to: Vec3, gs: Grip[]) {
  const fx = synFx(k.ctx), h = HUE.warp;
  fx.calm(to, 50, 9, { dust: 0.15, fire: 0.1, debris: 0.25, slabs: 0.1, depth: 0.7, id: 'breaker' });
  quake(fx, start, 10, { dust: 0.2, debris: 0.3 });
  wave(fx, start, 14, h, { life: 0.6, heat: 1 }); shock(fx, up(start, 0.6), 16, h, { life: 0.6 });
  column(fx, start, 2.5, 30, h, { life: 0.8, scroll: 4, twist: 2, heat: 0.9, occ: 0.2 });
  const lens = k.fx.grab.enabled ? k.fx.mesh('warp', { a: h.mid, b: h.deep, param: 1, scale: 0.01, at: start }) : null;
  const tr = gs.slice(0, 8).map((g) => ({ g, t: fx.trail(h, Math.min(0.9, 0.3 + g.radius * 0.4), 0.4, R.FLOW, 0.8) }));
  const mine = [fx.trail(VAPOR, 0.35, 0.7, R.AIR, 0.5, 3), fx.trail(h, 0.8, 0.5, R.FLOW, 0.8)];
  const ring = fx.shape('disc', { h, alb: DUST, occ: 0.3, heat: 0.8, x: [0.8, 0.5, 4, 1.05], soft: 2 });
  const d = V(0, 1, 0); let down = false, pulse = 0;
  const task = own(k, fx.anim(2.5, (_u, dt, t) => {
    const c = k.chest(), e = out3(t / 0.3);
    if (lens) { lens.pos.copy(c); lens.scale(9 * e); lens.alpha = 0.7; }
    ring.pos.copy(c).y -= 2; ring.s(9 * e); ring.a = e;
    mine[0].push(k.sock('handL')); mine[1].push(c);
    tr.forEach(({ g, t: x }, i) => { if (!g.held) return; const p = k.center(g.body, _p).clone(); x.push(p); gripAir(fx, p, Math.max(1, g.radius * 1.3), 0.9, i, h, 2); if (i < 6) stream(fx, c, p, h, 0.18, 0.8, { seed: i, strands: 1, core: false, bow: 0.5 }); });
    for (let j = 0; j < 4; j++) fx.b.ribbon(fx.path(28, (s, p) => polar(c, 2.5 + s * 3.5, t * 10 + j * 1.57 + s * 4, (down ? 1 : -1) * s * 12, p)), (s) => (j % 2 ? 0.4 : 0.4 + s * 0.8), j % 2 ? h : VAPOR, (s) => Math.sin(s * Math.PI) * (j % 2 ? 0.8 : 0.35), j % 2 ? R.FLOW : R.AIR, { seed: j, tile: 0.3, speed: 2 });
    if ((pulse -= dt) <= 0) { pulse = 0.15; shock(fx, c, 8, h, { n: d, life: 0.4, heat: 0.9 }); }
    fx.ph.airStreaks(c, d.clone().negate(), 6, 70, { r: 6, spread: 0.05, len: 0.1 });
  }, () => { lens?.remove(); tr.forEach((x) => x.t.end()); mine.forEach((x) => x.end()); fx.free(ring); }));
  return {
    apex() {
      down = true; const c = k.chest(); d.subVectors(to, c).normalize();
      shock(fx, c, 18, h, { n: d, life: 0.5 }); fx.flash(c, h, 6, 0.25); k.fx.warp(c, 16, 0.5);
      fx.decal('wave', to, 22, { h, heat: 1.1, occ: 0.3 }, 0.45, (s, u) => { s.k = 0.8 * (1 - u); });
      fx.temp('disc', { h, at: up(to, 0.6), heat: 0.9, occ: 0.3, alb: DUST, x: [1.5, 0.5, 5, 1.2], soft: 1 }, 0.45, (s, u) => { s.s(mix(22, 6, u)); s.a = u; });
    },
    land() {
      task.stop(); feel(k, to, 15, true);
      fx.calm(to, 50, 8, { dust: 0.15, fire: 0.1, debris: 0.25, slabs: 0.1, depth: 0.7, id: 'breaker' });
      const a0 = away(fx, to);
      fx.flash(polar(to, 10, a0, 3), h, 5, 0.2, 0.6); fx.light(up(to, 5), h.hex, 4, 36, 1.2);
      fx.ph.pressure(to, 30, { dome: true, k: 1.3, life: 0.6 }); k.fx.warp(up(to, 2), 30, 0.7);
      shock(fx, up(to, 1), 30, h, { life: 0.6, heat: 1, r0: 8 });
      for (let i = 0; i < 3; i++) shock(fx, up(to, 5 + i * 7), 18 - i * 4, h, { life: 0.6, delay: 0.06 + i * 0.07 });
            wave(fx, to, 30, h, { life: 0.8, heat: 0.9 });
      wall(fx, to, 28, 3, h, { life: 0.9, heat: 1, occ: 0.3, alb: DUST, r0: 10 });
      mark(fx, to, 18, h, { life: 9, heat: 0.95, hold: 1.2, cool: 4, pulse: 6, occ: 0.7 });
      for (let i = 0; i < 6; i++) { const a = a0 + (i - 2.5) * 0.7; rift(fx, polar(to, 3, a), V(Math.cos(a), 0, Math.sin(a)), rr(16, 26), 0.6, h, { life: 8, reveal: 0.3, hold: 1, cool: 3, heat: 0.9 }); }
      spray(fx, to, 18, 26, h, { life: 0.9, w: 0.3, r0: 5 });
      surge(fx, to, 28, { n: 14, r0: 12, size: 2, a: 0.3, life: 1.8, lift: 0.4 });
      for (let i = 0; i < 6; i++) { const p = fx.ahead(to, rr(14, 22), 1.4); fire(fx, up(p, 2), rr(2.5, 3.5), { id: BOOMS[i % 3], h, life: 1.3, delay: 0.05 + i * 0.04, end: 0.65, smoke: 0.25, cool: 0.7, v: V(0, 4, 0), drag: 1.5 }); }
      // the field lingers: debris hangs weightless, circles, then slams down
      const T = 2.8;
      for (let i = 0; i < 4; i++) { const s = i % 2 ? 1 : -1, j = i >> 1, a = a0 + s * (0.9 - j * 0.4), d = Math.min(13 + j * 8, fx.run(to, a, 26) - 2); if (d > 8) crystals(fx, fx.ground(polar(to, d, a)), 6, 2.6 + j * 1.2, h, 3.2, 0.1 + j * 0.1); }
      fx.temp('disc', { h, at: up(to, 0.8), heat: 0.6, occ: 0.25, alb: DUST, x: [0.6, 0.5, 5, 1.1], soft: 1.5 }, T, (s, u, t) => { s.s(mix(8, 18, out3(t / 0.6))); s.a = Math.min(1, t * 4) * (1 - smooth(0.6, 1, u)); });
      for (let i = 0, n = Math.max(14, fx.n(36)); i < n; i++) {
        const a = a0 + rr(-1.5, 1.5), dist = rr(9, 22), p = fx.ground(polar(to, dist, a)), big = i % 3 === 0, s = big ? rr(0.9, 1.5) : rr(0.3, 0.6), hgt = rr(2, 8), hold = rr(1.8, 2.6);
        if (!fx.open(p, to.y)) continue;
        const rk = fx.rocks.add(big ? 'roadslab' : i % 2 ? 'chunk' : 'plate', p, s, (r, dt) => {
          polar(to, dist, a + r.t * 0.35, p.y - to.y + hgt * out3(r.t / 0.7) + Math.sin(r.t * 3 + i) * 0.3, r.pos);
          r.quat.x += dt * 0.7; r.quat.normalize(); r.glowAmt = 0.8;
          if (r.t > hold) { r.vel.set(0, -25, 0); fx.rocks.ballistic(r, fx.floor(r.pos.x, r.pos.y, r.pos.z), 2.5); if (big) { const q = fx.ground(r.pos); fx.after(0.2, () => { wave(fx, q, 4, h, { life: 0.4, occ: 0.2 }); fx.cloud(up(q, 0.6), 0.8, { s1: 2, life: 1, a: 0.35, floor: q.y }); }); } }
        }, !big);
        rk.glow.copy(h.mid);
      }
      fx.anim(T, (u, dt, t) => {
        const f = Math.min(1, t * 5) * (1 - smooth(0.6, 1, u));
        for (let j = 0; j < 6; j++) {
          const an = a0 + (j - 2.5) * 0.5 + 0.25, R1 = 12 + (j % 3) * 4;
          fx.b.ribbon(fx.path(20, (q, p) => polar(to, R1 - q * 2, an + q * 0.5 + t * 0.3, q * 9, p)), (q) => 0.9 * Math.sin(q * Math.PI), h, f * 0.9, R.FLOW, { seed: j, tile: 0.25, speed: 1.5 });
        }
        for (let i = fx.n(dt * 50 * f); i > 0; i--) fx.spark(polar(to, rr(4, 18), a0 + rr(-2, 2), 0.5, _p), _v.set(0, rr(3, 8), 0), h.mid, 4, 0.07, 1.2, { kind: P.EMBER, drag: 0.5 });
      });
    },
  };
}

// ---------------------------------------------------------------- cosmic collapse
export function collapse(k: Kit, c: Vec3, g: Vec3, dur: number, R0: number) {
  const fx = synFx(k.ctx), h = HUE.cosmic, I = HUE.ion;
  fx.overSmoke(dur + 5); fx.calm(g, R0 * 2.2, dur + 8, { dust: 0.2, fire: 0.1 });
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
