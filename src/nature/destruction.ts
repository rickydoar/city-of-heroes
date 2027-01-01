import * as THREE from 'three';
import type { DamageInfo, Entity, GameContext, ImpactInfo, Prop } from '@/contracts';
import { Batch, type Field } from './field';
import { NatureFx, P } from './fx';
import { buildStump, type TreeModel } from './geometry';
import type { Grass } from './grass';
import type { SharedUniforms } from './materials';
import type { Tree } from './placement';
import { isPalm, type SpeciesInfo } from './species';
import { clamp, type QualityPreset } from './util';

type Mode = 'stand' | 'fall' | 'fly' | 'rest' | 'gone' | 'held';
interface Dyn {
  t: Tree; mode: Mode; pos: THREE.Vector3; vel: THREE.Vector3; q: THREE.Quaternion; spin: THREE.Vector3;
  axis: THREE.Vector3; dir: THREE.Vector3; ang: number; angV: number; rest: number; pivot: number;
  fire: number; char: number; glow: number; frost: number; strip: number; age: number; emit: number; byPlayer: boolean;
  thrown?: { by?: Entity; dmg: DamageInfo }; prop?: Prop;
  stump: boolean; spread: number; h: number; light: { release(): void; intensity: number; position: THREE.Vector3 } | null;
}
const NAMES = ['iPlace', 'iScale', 'iTint', 'iFx', 'iRot'];
const UP = new THREE.Vector3(0, 1, 0);

export class TreeDestruction {
  group = new THREE.Group();
  list: Dyn[] = [];
  private byTree = new Map<Tree, Dyn>();
  private batches = new Map<number, Batch>();
  private stumps = new Map<number, Batch>();
  private lost: { t: Tree; age: number }[] = [];
  private blasts = [0, 1, 2, 3].map(() => ({ k: 0, age: 9 }));
  private bi = 0;
  private v = new THREE.Vector3(); private c = new THREE.Vector3(); private e = new THREE.Vector3();
  private tq = new THREE.Quaternion(); private yq = new THREE.Quaternion();
  private lights = 0;
  private soundT = 0;
  regrowAfter = 150;

  constructor(private ctx: GameContext, private field: Field, private models: TreeModel[], private species: SpeciesInfo[], private mats: { mat: THREE.Material; depth: THREE.Material }, private fx: NatureFx, private grass: Grass, private u: SharedUniforms, private q: QualityPreset) {
    this.group.name = 'nature-destruction';
  }

  private batch(map: Map<number, Batch>, key: number, geo: () => THREE.BufferGeometry) {
    let b = map.get(key);
    if (!b) { b = new Batch(geo(), this.mats.mat, this.mats.depth, 8, NAMES); map.set(key, b); this.group.add(b.mesh); }
    return b;
  }
  private crown(d: Dyn, out: THREE.Vector3) {
    const M = this.models[d.t.model];
    return out.set(M.crown.x * d.t.sx, M.crown.y * d.t.sy, M.crown.z * d.t.sz).applyQuaternion(d.q).add(d.pos);
  }
  private ext(t: Tree) { const M = this.models[t.model]; return this.e.set(M.crownR.x * t.sx, M.crownR.y * t.sy, M.crownR.z * t.sz); }
  private sound(name: string, at: THREE.Vector3, volume = 0.7) {
    if (this.soundT > 0) return;
    this.soundT = 0.12;
    try { this.ctx.audio?.play(name, { at: at.clone(), volume }); } catch { /* optional */ }
  }
  private debris(at: THREE.Vector3, kind: 'wood' | 'foliage' | 'dirt', n: number, s: number, dir?: THREE.Vector3) {
    try { this.ctx.destruction?.debris?.(at.clone(), kind, n, s, dir); } catch { /* optional */ }
  }

  blast(p: THREE.Vector3, r: number, k: number) {
    const i = this.bi++ % 4;
    this.u.uBlast.value[i].set(p.x, p.y, p.z, r);
    this.blasts[i] = { k, age: 0 };
  }

  impact(i: ImpactInfo) {
    if (!i || !(i.power > 0) || !i.point) return;
    const R = Math.max(0.5, i.radius || 1);
    if (i.power > 6 && R > 2) this.blast(i.point, R * 2.5 + 8, clamp(i.power / 30, 0.2, 2.5));
    const hot = i.type === 'fire' || i.type === 'electric' || (i.type === 'energy' && i.power > 25);
    if ((hot || i.power > 20) && R > 1.5) {
      const g = this.ctx.world.groundHeight(i.point.x, i.point.z);
      if (i.point.y - g < R + 2) this.grass.scar(i.point.x, i.point.z, Math.min(R, 30), hot ? 1 : 0.7);
    }
    const hits = this.field.query(i.point, R);
    let budget = 40;
    for (const t of hits) {
      const M = this.models[t.model], S = this.species[t.sp];
      const h = M.height * t.sy, cr = Math.max(M.crownR.x, M.crownR.z) * t.sx;
      const hd = Math.hypot(t.x - i.point.x, t.z - i.point.z);
      const cy = t.y + M.crown.y * t.sy;
      // distance to the trunk segment or the crown
      const ty = clamp(i.point.y, t.y, t.y + h);
      const dTrunk = Math.hypot(hd, i.point.y - ty) - M.trunkR * t.sx;
      const dCrown = Math.hypot(hd, (i.point.y - cy) * 1.2) - cr * 0.7;
      const d = Math.max(0, Math.min(dTrunk, dCrown));
      if (d > R) continue;
      if (budget-- <= 0 && t.shrub) continue;
      const fall = R > 3 ? 1 - 0.6 * (d / R) : 1;
      // Hitting only foliage transfers less to the trunk.
      const eff = i.power * fall * (dTrunk > R + 1 ? 0.6 : 1);
      const tough = S.toughness * clamp(0.5 + t.sy * 0.6, 0.6, 1.6);
      this.hit(t, i, eff, tough, hot);
    }
  }

  private take(t: Tree, byPlayer: boolean): Dyn | null {
    const ex = this.byTree.get(t);
    if (ex) return ex;
    if (this.list.length >= this.q.maxDynamic * 2) {
      const k = this.list.findIndex((d) => d.mode === 'rest' || d.mode === 'gone' || (d.mode === 'stand' && d.fire <= 0));
      if (k < 0) return null;
      this.retire(k);
    }
    const M = this.models[t.model];
    const d: Dyn = { t, mode: 'stand', pos: new THREE.Vector3(t.x, t.y, t.z), vel: new THREE.Vector3(), q: new THREE.Quaternion().setFromAxisAngle(UP, t.yaw), spin: new THREE.Vector3(), axis: new THREE.Vector3(1, 0, 0), dir: new THREE.Vector3(), ang: 0, angV: 0, rest: 1.45, pivot: 0, fire: 0, char: 0, glow: 0, frost: 0, strip: 0, age: 0, emit: 0, byPlayer, stump: false, spread: 0, h: M.height * t.sy, light: null };
    t.state = 1; this.field.shaking.delete(t); this.field.dirty = true;
    this.list.push(d); this.byTree.set(t, d);
    return d;
  }

  private retire(k: number) {
    const d = this.list[k];
    this.dropLight(d);
    this.list.splice(k, 1); this.byTree.delete(d.t);
    if (d.mode === 'stand' && d.char < 0.3) { d.t.state = 0; d.t.damage = 0; this.field.dirty = true; }
    else this.lost.push({ t: d.t, age: d.age });
  }
  private dropLight(d: Dyn) { if (d.light) { d.light.release(); d.light = null; this.lights--; } }

  ignite(t: Tree, byPlayer = false, strength = 1) {
    const d = this.take(t, byPlayer);
    if (!d || d.mode === 'gone' || d.char > 0.9) return;
    d.frost = 0;
    if (d.fire <= 0) {
      d.fire = (t.shrub ? 5 : 9 + d.h * 0.5) * strength;
      d.spread = 4 + Math.random() * 4;
      this.ctx.events?.emitAny?.('nature:ignite', { point: new THREE.Vector3(t.x, t.y, t.z), height: d.h });
      if (!d.light && this.lights < 3 && !t.shrub && this.ctx.render?.light) {
        try { d.light = this.ctx.render.light(this.crown(d, new THREE.Vector3()), 0xff7a2a, 2, Math.min(24, 12 + d.h), Infinity); this.lights++; } catch { d.light = null; }
      }
      this.sound('fire.ignite', d.pos, 0.5);
    }
  }

  /** Ground fire reaching the trees around p. */
  igniteAt(p: THREE.Vector3, r: number, byPlayer: boolean) {
    let burning = 0;
    for (const d of this.list) if (d.fire > 0) burning++;
    if (burning > this.q.maxDynamic / 2) return;
    for (const t of this.field.query(p, r)) {
      if (t.state || Math.abs(t.y - p.y) > 8) continue;
      if (Math.hypot(t.x - p.x, t.z - p.z) < r + 1) this.ignite(t, byPlayer);
    }
  }
  quench(p: THREE.Vector3, r: number) {
    for (const d of this.list) if (d.fire > 0 && Math.hypot(d.t.x - p.x, d.t.z - p.z) < r) { d.fire = 0; d.glow *= 0.3; this.dropLight(d); }
  }

  private hit(t: Tree, i: ImpactInfo, eff: number, tough: number, hot: boolean) {
    const M = this.models[t.model];
    const by = !!i.byPlayer;
    let d = this.byTree.get(t);
    if (d?.mode === 'gone' || d?.mode === 'held' || (d?.mode === 'fly' && d.age < 0.3)) return;
    const dir = new THREE.Vector3(t.x - i.point.x, 0, t.z - i.point.z);
    if (i.dir && Math.hypot(i.dir.x, i.dir.z) > 0.1) dir.normalize().multiplyScalar(i.radius > 4 ? 1 : 0.3).add(this.v.set(i.dir.x, 0, i.dir.z).normalize());
    if (dir.lengthSq() < 1e-4) dir.set(Math.random() - 0.5, 0, Math.random() - 0.5);
    dir.normalize();
    const near = Math.hypot(t.x - this.u.uView.value.x, t.z - this.u.uView.value.z) < 220;
    const crown = this.c.set(t.x, t.y + M.crown.y * t.sy, t.z);

    if (i.type === 'cold') {
      d = this.take(t, by) ?? undefined;
      if (d) { d.fire = 0; d.glow = 0; this.dropLight(d); d.frost = Math.min(1, d.frost + 0.4 + eff / 20); }
      if (eff < tough * 1.5) return;
    }
    if (hot) {
      if (i.type !== 'electric' || eff > 6 || Math.random() < 0.5) this.ignite(t, by);
      d = this.byTree.get(t);
      if (i.type === 'electric' && d) d.char = Math.max(d.char, 0.25);
      if (i.type === 'fire' && eff < tough * 2.5) return;
    }
    if (i.type === 'shadow' || i.type === 'radiation') {
      d = this.take(t, by) ?? undefined;
      if (d) d.strip = Math.min(0.9, d.strip + eff / 30);
      if (eff < tough * 1.5) return;
    }

    t.damage += eff / tough;
    const frozen = d && d.frost > 0.5 ? 0.6 : 1;
    const ratio = (eff / tough) / frozen * (d && d.char > 0.5 ? 1.6 : 1);

    if (d && d.mode !== 'stand') {
      if (ratio > 0.8 && near) this.launch(d, dir, eff);
      return;
    }
    if (ratio < 1 && t.damage < 2.2) {
      if (!d) { t.shake = Math.min(1.5, 0.4 + ratio * 1.5); this.field.shaking.add(t); }
      if (near) {
        this.fx.leaves(crown, this.ext(t), Math.floor(10 + ratio * 50), M.tile, t.tint, t.y);
        const at = this.v.set(t.x, clamp(i.point.y, t.y + 0.5, t.y + 3), t.z).addScaledVector(dir, -M.trunkR * t.sx);
        if (!t.shrub) this.fx.splinters(at, Math.floor(3 + ratio * 10), 5, 0.25, t.y);
      }
      return;
    }
    if (!near || this.active() >= this.q.maxDynamic) {
      // Out of range or over budget: remove without simulation.
      if (d) { d.mode = 'gone'; d.fire = 0; this.dropLight(d); } else { t.state = 1; this.lost.push({ t, age: 0 }); }
      this.field.dirty = true;
      this.destroyed(t, by);
      return;
    }
    d = this.take(t, by) ?? undefined;
    if (!d) { t.state = 1; this.lost.push({ t, age: 0 }); this.field.dirty = true; this.destroyed(t, by); return; }
    this.destroyed(t, by);
    const at = new THREE.Vector3(t.x, t.y + 1, t.z);
    this.fx.leaves(crown, this.ext(t), t.shrub ? 20 : 70, M.tile, t.tint, t.y, this.v.copy(dir).multiplyScalar(3), 3);
    if (t.shrub) {
      this.fx.splinters(at.setY(t.y + 0.4), 6, 5, 0.3, t.y, dir);
      if (ratio > 2) this.launch(d, dir, eff); else this.fell(d, dir, 1.5);
      return;
    }
    this.debris(at, 'wood', 8, 8, dir);
    if (ratio > 3.2 && eff > 45) {
      // Overwhelming force: the tree bursts apart.
      this.fx.splinters(at, 40, 16, 1.1 * t.sy + 0.3, t.y, dir);
      this.fx.splinters(this.v.set(t.x, t.y + d.h * 0.4, t.z), 25, 14, 1.4, t.y, dir);
      this.fx.leaves(crown, this.ext(t), 90, M.tile, t.tint, t.y, this.v.copy(dir).multiplyScalar(8).setY(4), 8);
      this.fx.dust(at.setY(t.y), 8, 3, 6);
      d.strip = 0.75;
      this.launch(d, dir, eff);
      this.sound('impact.heavy', at, 0.9);
    } else if (ratio > 2 || (i.type === 'force' && ratio > 1.3)) {
      this.fx.splinters(at, 24, 10, 0.8, t.y, dir);
      this.fx.dust(this.v.set(t.x, t.y, t.z), 6, 2.5, 4);
      this.debris(at, 'dirt', 10, 8);
      this.launch(d, dir, eff);
      this.sound('impact.heavy', at, 0.8);
    } else {
      d.strip = Math.max(d.strip, ratio * 0.15);
      this.fell(d, dir, 0.25 + ratio * 0.5);
    }
  }
  massOf(t: Tree) { const M = this.models[t.model]; return this.species[t.sp].mass * Math.pow((M.height * t.sy) / M.height, 2.5); }

  /** Tears a tree out of the ground as a throwable prop. */
  uproot(t: Tree, by?: Entity): Prop | null {
    const d = this.take(t, true);
    if (!d || d.mode === 'gone' || d.mode === 'held') return null;
    const M = this.models[t.model];
    if (d.mode === 'stand') this.destroyed(t, true);
    if (d.mode !== 'fly') d.pos.add(this.v.set(0, d.h * 0.5, 0).applyQuaternion(d.q));
    d.mode = 'held'; d.pivot = 0; d.stump = false; d.age = 0; d.vel.set(0, 0, 0);
    const at = new THREE.Vector3(t.x, t.y, t.z);
    this.fx.dust(at, 6, 2.5, 4); this.fx.splinters(at, 14, 6, 0.6, t.y); this.debris(at, 'dirt', 14, 7);
    const obj = new THREE.Object3D();
    const mass = this.massOf(t);
    const prop: Prop = {
      id: 1e6 + t.id, kind: 'tree', object: obj, position: d.pos, velocity: d.vel, radius: clamp(d.h * 0.22, 1, 4), mass, health: 100, held: false, surface: 'wood', anchored: false,
      setHeld: (h) => { prop.held = h; if (!h && d.mode === 'held') { d.mode = 'fly'; d.vel.set(0, 0, 0); d.spin.set(0.5, 0, 0.3); } },
      launch: (v, who, dmg) => {
        prop.held = false; d.mode = 'fly'; d.vel.copy(v); d.age = 0;
        d.spin.set(v.z, 0, -v.x).normalize().multiplyScalar(v.length() > 8 ? 2.5 : 0.8);
        d.thrown = dmg ? { by: who ?? by, dmg } : undefined;
      },
      damage: (info) => { if (info.type === 'fire') this.ignite(t, true); },
    };
    d.prop = prop;
    return prop;
  }

  private thrownHit(d: Dyn) {
    const th = d.thrown; if (!th) return;
    d.thrown = undefined;
    const c = d.pos.clone(), r = clamp(d.h * 0.3, 2, 6);
    const team = th.by?.team ?? 'player';
    for (const e of this.ctx.entities?.hostiles(team, c, r) ?? []) this.ctx.combat?.damage(e, { ...th.dmg, point: c.clone() });
    this.ctx.destruction?.impact({ point: c, radius: r * 0.7, power: clamp(10 + this.massOf(d.t) / 250, 10, 45), type: 'physical', byPlayer: true });
  }

  private active() { let n = 0; for (const d of this.list) if (d.mode === 'fall' || d.mode === 'fly') n++; return n; }
  private destroyed(t: Tree, byPlayer: boolean) {
    if (t.shrub) return;
    const M = this.models[t.model];
    this.ctx.events?.emit('world:destroyed', { kind: 'tree', point: new THREE.Vector3(t.x, t.y, t.z), size: M.height * t.sy, byPlayer });
  }

  private fell(d: Dyn, dir: THREE.Vector3, v: number) {
    const t = d.t, M = this.models[t.model];
    d.mode = 'fall'; d.dir.copy(dir); d.axis.crossVectors(UP, dir).normalize();
    d.ang = 0.01; d.angV = v;
    d.pivot = t.shrub ? 0 : clamp(0.9 + Math.random() * 0.5, 0.6, d.h * 0.2);
    d.stump = !t.shrub;
    const reach = d.h * 0.7;
    const gy = this.ctx.world.groundHeight(t.x + dir.x * reach, t.z + dir.z * reach);
    const lift = (isPalm(t.sp) ? 0.06 : clamp((M.crownR.x * t.sx) / d.h, 0.1, 0.5) * 0.35);
    d.rest = clamp(Math.PI / 2 - lift - Math.atan2(gy - t.y, reach), 0.8, 1.9);
    if (!t.shrub) {
      const at = this.v.set(t.x, t.y + d.pivot, t.z);
      this.fx.splinters(at, 22, 7, 0.35 + M.trunkR * t.sx * 1.5, t.y, dir);
      this.sound('destruction.wood', at, 0.6);
    }
  }

  private launch(d: Dyn, dir: THREE.Vector3, eff: number) {
    const t = d.t;
    if (d.mode === 'stand') { d.pivot = t.shrub ? 0 : 0.5; d.stump = !t.shrub; d.pos.y += 0.3; }
    // Re-centre motion on the middle of the tree.
    const mid = this.v.set(0, d.h * 0.5, 0).applyQuaternion(d.q);
    d.pos.add(mid);
    d.mode = 'fly';
    const s = clamp(eff * 0.35, 6, 32) * (t.shrub ? 1.3 : 1);
    d.vel.copy(dir).multiplyScalar(s).setY(s * 0.6 + 3);
    d.spin.crossVectors(UP, dir).multiplyScalar(1.5 + Math.random() * 3).add(this.v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5));
    d.age = 0;
  }

  private land(d: Dyn, strength: number) {
    const t = d.t, M = this.models[t.model];
    const c = this.crown(d, new THREE.Vector3());
    const g = this.ctx.world.groundHeight(c.x, c.z);
    if (d.char < 0.6) this.fx.leaves(c, this.ext(t), Math.floor((t.shrub ? 8 : 35) * strength), M.tile, t.tint, g, undefined, 3);
    if (!t.shrub) {
      this.fx.dust(this.v.set(c.x, g, c.z), Math.ceil(7 * strength), 2 + d.h * 0.15, 4);
      this.fx.splinters(this.v.set(c.x, g + 0.5, c.z), Math.ceil(10 * strength), 5, 0.7, g);
      this.debris(this.v, 'foliage', 10, 5);
      this.sound('impact.heavy', c, 0.6 * strength + 0.2);
      this.ctx.events?.emitAny?.('nature:treefall', { point: c, height: d.h });
      const pl = this.ctx.player?.position;
      if (pl && pl.distanceTo(c) < 25) this.ctx.cam?.shake?.(0.15 * strength, 0.3);
    }
  }

  /** Restores every tree. */
  reset() {
    for (const d of this.list) { this.dropLight(d); d.t.state = 0; d.t.damage = 0; }
    for (const l of this.lost) { l.t.state = 0; l.t.damage = 0; }
    this.list = []; this.lost = []; this.byTree.clear(); this.grass.clearScars(); this.fx.clear(); this.field.dirty = true;
    this.draw();
  }

  update(dt: number) {
    this.soundT -= dt;
    const k = this.u.uBlastK.value;
    this.blasts.forEach((b, i) => { b.age += dt; k.setComponent(i, b.age > 3 ? 0 : b.k * Math.exp(-b.age * 1.8) * Math.cos(b.age * 7) * Math.min(1, b.age * 12)); });
    const view = this.u.uView.value;
    for (let i = this.lost.length - 1; i >= 0; i--) {
      const l = this.lost[i]; l.age += dt;
      if (l.age > this.regrowAfter && Math.hypot(l.t.x - view.x, l.t.z - view.z) > 250) { l.t.state = 0; l.t.damage = 0; this.lost.splice(i, 1); this.field.dirty = true; }
    }
    if (!this.list.length) return;
    const w = this.ctx.world;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const d = this.list[i], t = d.t, M = this.models[t.model];
      d.age += dt;
      if (d.mode === 'fall') {
        d.angV += ((1.5 * 9.8) / Math.max(2, d.h)) * Math.sin(d.ang + 0.05) * dt * 1.3;
        d.ang += d.angV * dt;
        if (d.ang >= d.rest) {
          d.ang = d.rest;
          if (d.angV > 0.5) { this.land(d, clamp(d.angV / 1.5, 0.4, 1.2)); d.angV *= -0.18; d.strip = Math.min(0.8, d.strip + 0.1); }
          else { d.mode = 'rest'; d.angV = 0; }
        }
        this.yq.setFromAxisAngle(UP, t.yaw);
        d.q.setFromAxisAngle(d.axis, d.ang).multiply(this.yq);
        const off = this.v.set(0, d.pivot, 0).applyQuaternion(d.q);
        d.pos.set(t.x - off.x + d.dir.x * d.ang * 0.3, t.y + d.pivot - off.y - d.ang * 0.25 * d.pivot, t.z - off.z + d.dir.z * d.ang * 0.3);
      } else if (d.mode === 'held') {
        if (d.prop?.held) d.age = 0; else if (d.age > 0.5) { d.mode = 'fly'; d.spin.set(0.5, 0, 0.3); }
      } else if (d.mode === 'fly') {
        // d.pos holds the centre of mass while flying
        d.vel.y -= (d.thrown ? 9.81 : 14) * dt; d.pos.addScaledVector(d.vel, dt);
        if (d.thrown && d.age > 0.1) {
          const r = clamp(d.h * 0.25, 1.5, 5);
          const wall = w.buildings?.at(d.pos.x, d.pos.z);
          if ((wall && d.pos.y < wall.topY) || (this.ctx.entities?.hostiles(d.thrown.by?.team ?? 'player', d.pos, r).length ?? 0) > 0) { this.thrownHit(d); d.vel.multiplyScalar(-0.15); }
        }
        const sl = d.spin.length();
        if (sl > 1e-3) d.q.premultiply(this.tq.setFromAxisAngle(this.v.copy(d.spin).divideScalar(sl), sl * dt));
        const g = w.groundHeight(d.pos.x, d.pos.z);
        const upness = Math.abs(this.v.set(0, 1, 0).applyQuaternion(d.q).y);
        const floor = g + M.trunkR * t.sx + upness * d.h * 0.3 + 0.3;
        if (d.pos.y < floor && d.vel.y < 0) {
          d.pos.y = floor;
          this.thrownHit(d);
          const sp = d.vel.length();
          const save = d.pos.clone();
          d.pos.sub(this.e.set(0, d.h * 0.5, 0).applyQuaternion(d.q));
          if (sp > 6) this.land(d, clamp(sp / 15, 0.4, 1.2));
          if (sp < 9 || d.age > 4 || w.isWater(d.pos.x, d.pos.z)) {
            // settle lying down
            const ax = this.v.set(0, 1, 0).applyQuaternion(d.q);
            const flat = new THREE.Vector3(ax.x, 0.08, ax.z); if (Math.hypot(ax.x, ax.z) < 0.1) flat.x = 1;
            d.q.premultiply(this.tq.setFromUnitVectors(ax, flat.normalize()));
            d.pos.copy(save).sub(this.e.set(0, d.h * 0.5, 0).applyQuaternion(d.q));
            d.pos.y = g + M.trunkR * t.sx * 0.8;
            d.mode = w.isWater(save.x, save.z) ? 'gone' : 'rest';
            if (d.mode === 'gone') { d.fire = 0; this.dropLight(d); }
          } else {
            d.pos.copy(save);
            d.vel.y *= -0.2; d.vel.x *= 0.45; d.vel.z *= 0.45; d.spin.multiplyScalar(0.4);
            d.strip = Math.min(0.85, d.strip + 0.15);
          }
        }
      }
      if (d.fire > 0) {
        d.fire -= dt;
        const total = t.shrub ? 5 : 9 + d.h * 0.5;
        d.char = Math.min(1, d.char + dt / (total * 0.8));
        d.glow = Math.min(1, d.glow + dt * 1.5);
        d.emit -= dt;
        const far = d.pos.distanceTo(view);
        if (d.emit <= 0 && far < 400) {
          const load = this.list.length > 12 ? 2 : 1;
          d.emit = (t.shrub ? 0.12 : 0.05) * load;
          const c = this.center(d), e = this.ext(t), f = this.fx;
          const inten = Math.min(1, d.fire / 3) * (1 - d.char * 0.5);
          const sc = clamp(d.h / 10, 0.35, 2);
          const n = t.shrub ? 1 : 3;
          for (let j = 0; j < n; j++) if (Math.random() < inten + 0.2) {
            const a = f.r(0, 6.28), r = Math.sqrt(Math.random()) * 0.6;
            const s = f.r(2.0, 3.6) * sc;
            f.emit(P.Fire, c.x + Math.cos(a) * r * e.x, c.y + f.r(-0.6, 0.1) * e.y * (d.mode === 'stand' ? 1 : 0.4), c.z + Math.sin(a) * r * e.z, f.r(-0.3, 0.3), f.r(0.3, 1.0), f.r(-0.3, 0.3), f.r(0.6, 1.1), s, s * 0.7);
          }
          if (d.mode === 'stand' && !t.shrub && Math.random() < 0.4) f.emit(P.Fire, t.x + f.r(-0.3, 0.3), t.y + f.r(0.5, M.crown.y * t.sy), t.z + f.r(-0.3, 0.3), 0, 1.5, 0, 0.7, 1.2 * sc + 0.4, 0.6);
          if (Math.random() < 0.35) f.emit(P.Smoke, c.x + f.r(-1, 1) * e.x * 0.6, c.y + e.y * 0.5, c.z + f.r(-1, 1) * e.z * 0.6, f.r(-0.8, 0.8), f.r(2, 3.5), f.r(-0.8, 0.8), f.r(5, 8), 3 * sc + 1, 12 * sc + 4, 0.09, 0.085, 0.08);
          if (Math.random() < 0.5) f.emit(P.Ember, c.x + f.r(-1, 1) * e.x, c.y + f.r(-0.5, 1) * e.y, c.z + f.r(-1, 1) * e.z, f.r(-1, 1), f.r(2, 5), f.r(-1, 1), f.r(1.5, 3), 0.09, 0.05);
        }
        if (d.light) { d.light.position.copy(this.center(d)); d.light.intensity = (1.8 + Math.sin(d.age * 17) * 0.4 + Math.sin(d.age * 7.3) * 0.4) * Math.min(1, d.fire / 3); }
        d.spread -= dt;
        if (d.spread <= 0 && d.char > 0.3) {
          d.spread = 1e9;
          let burning = 0; for (const o of this.list) if (o.fire > 0) burning++;
          if (burning < 10) {
            const nb = this.field.query(d.pos, M.crownR.x * t.sx).find((o) => !o.state && Math.hypot(o.x - t.x, o.z - t.z) < (M.crownR.x * t.sx + this.models[o.model].crownR.x * o.sx) * 0.9);
            if (nb && Math.random() < 0.6) this.ignite(nb, d.byPlayer);
          }
        }
        if (d.fire <= 0) {
          this.dropLight(d);
          if (d.mode === 'stand') {
            this.destroyed(t, d.byPlayer);
            if (t.shrub) d.mode = 'gone';
            else if (Math.random() < 0.35) this.fell(d, new THREE.Vector3(Math.random() - 0.5, 0, Math.random() - 0.5).normalize(), 0.1);
          }
        }
      } else {
        d.glow = Math.max(0, d.glow - dt * 0.15);
        if (d.frost > 0) {
          d.frost = Math.max(0, d.frost - dt / 40);
        }
        if (d.mode === 'stand' && d.frost <= 0 && d.char <= 0 && d.strip <= 0) { this.retire(i); continue; }
      }
      if (d.age > this.regrowAfter && d.fire <= 0 && Math.hypot(t.x - view.x, t.z - view.z) > 250) {
        this.dropLight(d); t.state = 0; t.damage = 0; this.list.splice(i, 1); this.byTree.delete(t); this.field.dirty = true;
      }
    }
    this.draw();
  }
  private center(d: Dyn) {
    if (d.mode === 'fly' || d.mode === 'held') return this.c.copy(d.pos);
    return this.crown(d, this.c);
  }

  private put(b: Batch, t: Tree, p: THREE.Vector3, q: THREE.Quaternion, sx: number, sy: number, sz: number, clip: number, fx: number, ch: number, gl: number, fr: number) {
    const o = b.slot(), a = b.data;
    a[o] = p.x; a[o + 1] = p.y; a[o + 2] = p.z; a[o + 3] = clip;
    a[o + 4] = sx; a[o + 5] = sy; a[o + 6] = sz; a[o + 7] = t.rnd;
    a[o + 8] = t.tint[0]; a[o + 9] = t.tint[1]; a[o + 10] = t.tint[2]; a[o + 11] = t.model;
    a[o + 12] = fx; a[o + 13] = ch; a[o + 14] = gl; a[o + 15] = fr;
    a[o + 16] = q.x; a[o + 17] = q.y; a[o + 18] = q.z; a[o + 19] = q.w;
  }
  private draw() {
    for (const b of this.batches.values()) b.count = 0;
    for (const b of this.stumps.values()) b.count = 0;
    const view = this.u.uView.value;
    for (const d of this.list) {
      const t = d.t, M = this.models[t.model];
      if (d.stump) {
        const r = M.trunkR * t.sx * 0.95;
        this.put(this.batch(this.stumps, M.bark, () => buildStump(M.bark, M.bark + 3)), t, this.v.set(t.x, t.y, t.z), this.yq.setFromAxisAngle(UP, t.yaw), r, d.pivot, r, -1e3, 0, d.char, d.glow * 0.5, 0);
      }
      if (d.mode === 'gone') continue;
      const lod = d.pos.distanceTo(view) < 45 * this.q.lodScale && this.list.length < 16 ? 0 : 1;
      const b = this.batch(this.batches, t.model * 2 + lod, () => M.lods[lod]);
      const p = this.v.copy(d.pos);
      if (d.mode === 'fly' || d.mode === 'held') p.sub(this.e.set(0, d.h * 0.5, 0).applyQuaternion(d.q));
      this.put(b, t, p, d.q, t.sx, t.sy, t.sz, d.pivot > 0 ? d.pivot / t.sy : -1e3, d.mode === 'rest' ? 0.2 : 1, d.char, d.glow, d.frost > 0 ? d.frost : -d.strip);
    }
    for (const b of this.batches.values()) b.commit();
    for (const b of this.stumps.values()) b.commit();
  }
  dispose() { for (const d of this.list) this.dropLight(d); for (const b of [...this.batches.values(), ...this.stumps.values()]) b.dispose(); }
}
