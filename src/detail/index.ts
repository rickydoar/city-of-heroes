import * as THREE from 'three';
import type { BuildingAccess, GameContext, GameModule, ImpactInfo, Quality } from '@/contracts';
import { Debris } from './debris';
import { buildKind, KINDS } from './kit';
import { Env, layout, Layout, SignBook, Span, spanHits, STRIDE } from './layout';
import { createMaterial, DetailMaterial } from './material';
import { LOOK, makePool, Pool } from './pool';
import { probe } from './probe';
import type { Info } from './styles';

export interface Budget {
  /** Streaming radius in metres. */
  radius: number;
  /** Scale on the full-detail distance. */
  lod: number;
  density: number;
  maxInstances: number;
  maxTris: number;
  perBuilding: number;
  debris: number;
  shadows: boolean;
  /** Milliseconds per frame spent laying out buildings. */
  ms: number;
  tex: number; aniso: number;
  /** Radius within which the world's mesh is inspected for exact fit. */
  probe: number;
}

export const BUDGETS: Record<Quality, Budget> = {
  low: { radius: 150, lod: 0.45, density: 0.5, maxInstances: 6000, maxTris: 250e3, perBuilding: 250, debris: 12, shadows: false, ms: 1.5, tex: 256, aniso: 2, probe: 70 },
  medium: { radius: 230, lod: 0.75, density: 0.8, maxInstances: 14000, maxTris: 600e3, perBuilding: 450, debris: 24, shadows: true, ms: 2, tex: 512, aniso: 4, probe: 110 },
  high: { radius: 320, lod: 1, density: 1, maxInstances: 26000, maxTris: 1.2e6, perBuilding: 700, debris: 40, shadows: true, ms: 2.5, tex: 512, aniso: 8, probe: 150 },
  ultra: { radius: 420, lod: 1.4, density: 1.2, maxInstances: 40000, maxTris: 2e6, perBuilding: 1000, debris: 64, shadows: true, ms: 3, tex: 512, aniso: 16, probe: 200 },
};

interface Entry { info: Info; lay: Layout | null; probed: boolean; born: number; seen: number; dist: number }
interface Damage { hidden: boolean; lost: Set<number>; at: number; x: number; z: number }

export interface DetailSystem extends GameModule {
  root: THREE.Group;
  stats: { buildings: number; instances: number; tris: number; draws: number; debris: number; pending: number };
  /** Lay out and fill everything around the camera now. */
  settle(): void;
  setEnabled(on: boolean): void;
}

const MAX_RANGE = Math.max(...KINDS.map((k) => k.range));

class Detail implements DetailSystem {
  root = new THREE.Group();
  stats = { buildings: 0, instances: 0, tris: 0, draws: 0, debris: 0, pending: 0 };
  private near: Pool; private far: Pool;
  private geos: THREE.BufferGeometry[] = []; private tris: number[] = [];
  private counts = new Int32Array(KINDS.length);
  private mat16 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  private look = new Float32Array(LOOK);
  private entries = new Map<number, Entry>();
  private active: Entry[] = [];
  private queue: Entry[] = [];
  private damage = new Map<number, Damage>();
  private pendingHide: { id: number; collapsed: boolean }[] = [];
  private lastImpact: ImpactInfo | null = null;
  private debris: Debris;
  private env: Env;
  private cam = new THREE.Vector3(); private dir = new THREE.Vector3();
  private lastCam = new THREE.Vector3(1e9, 0, 0); private lastDir = new THREE.Vector3();
  private queryAt = new THREE.Vector3(1e9, 0, 0);
  private clock = 0; private sinceFill = 0; private sinceQuery = 0; private dirty = true; private enabled = true;
  private off: (() => void)[] = [];
  private v = new THREE.Vector3();
  private ownClock: boolean;
  private reach = 1;

  constructor(private ctx: GameContext, private access: BuildingAccess, private B: Budget, private M: DetailMaterial) {
    this.root.name = 'detail'; this.root.matrixAutoUpdate = false;
    this.env = { world: ctx.world, access, density: B.density, maxPerBuilding: B.perBuilding, signs: new SignBook() };
    this.ownClock = !ctx.render?.uniforms?.time;
    for (const k of KINDS) this.geos.push(buildKind(k, false));
    KINDS.forEach((k, i) => this.geos.push(k.near > 0 ? buildKind(k, true) : this.geos[i]));
    this.tris = this.geos.map((g) => g.index!.count / 3);
    const batched = !ctx.params?.has('detailNoBatch') && !!ctx.render?.renderer?.extensions?.has('WEBGL_multi_draw');
    this.near = makePool(this.root, batched, this.geos, M, Math.ceil(B.maxInstances * 0.6), B.shadows, 'near');
    this.far = makePool(this.root, batched, this.geos, M, B.maxInstances, false, 'far');
    this.debris = new Debris(ctx, makePool(this.root, batched, this.geos.slice(0, KINDS.length), M, B.debris, B.shadows, 'debris'), this.geos, B.debris);
    ctx.scene.add(this.root);

    const ev = ctx.events;
    const on = (k: string, f: (e: any) => void) => { const u = ev?.onAny?.(k, f); if (u) this.off.push(u); };
    on('building:damaged', (e) => { if (e && e.id !== undefined) this.pendingHide.push({ id: e.id, collapsed: !!e.collapsed }); });
    on('building:restored', (e) => {
      if (!e || e.id === undefined) return;
      this.pendingHide = this.pendingHide.filter((p) => p.id !== e.id);
      if (this.damage.delete(e.id)) { const en = this.entries.get(e.id); if (en) en.born = this.clock; this.dirty = true; }
    });
    on('world:impact', (e) => this.impact(e));
  }

  private distTo(b: Info, p: THREE.Vector3) {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of b.footprint) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    return Math.hypot(Math.max(0, x0 - p.x, p.x - x1), Math.max(0, p.y - b.topY, b.baseY - p.y), Math.max(0, z0 - p.z, p.z - z1));
  }

  private query() {
    const R = this.B.radius * MAX_RANGE * this.reach;
    this.queryAt.copy(this.cam); this.sinceQuery = 0;
    const list = (this.access.near(this.cam, R + 20) ?? []) as Info[];
    this.active = [];
    for (const b of list) {
      if (!b?.footprint || b.footprint.length < 3) continue;
      let e = this.entries.get(b.id);
      if (!e) { e = { info: b, lay: null, probed: false, born: -1, seen: 0, dist: 0 }; this.entries.set(b.id, e); }
      e.seen = this.clock; e.dist = this.distTo(b, this.cam);
      this.active.push(e);
    }
    this.active.sort((a, b) => a.dist - b.dist);
    this.queue = this.active.filter((e) => e.born < 0 || (!e.probed && e.dist < this.B.probe * this.reach && !this.damage.has(e.info.id)));
    if (this.entries.size > 2500) for (const [id, e] of this.entries) if (this.clock - e.seen > 30) { this.entries.delete(id); this.env.signs.release(id); }
    this.dirty = true;
  }

  private work(ms: number, instant: boolean) {
    const t0 = performance.now();
    let i = 0;
    for (; i < this.queue.length; i++) {
      if (i > 0 && performance.now() - t0 > ms) break;
      const e = this.queue[i];
      const wantProbe = e.dist < this.B.probe * this.reach;
      try {
        const pr = wantProbe ? probe(this.access, e.info) : null;
        const fresh = e.born < 0;
        e.lay = layout(e.info, this.env, pr);
        e.probed = e.probed || wantProbe;
        if (fresh) e.born = instant ? 0 : Math.max(this.clock, 1e-3);
      } catch (err) { console.warn('[detail] layout failed', e.info.id, err); e.lay = null; e.born = 0; e.probed = true; }
      this.dirty = true;
    }
    this.queue.splice(0, i);
    this.stats.pending = this.queue.length;
  }

  private fill() {
    this.dirty = false; this.sinceFill = 0;
    this.lastCam.copy(this.cam); this.lastDir.copy(this.dir);
    this.near.reset(); this.far.reset(); this.counts.fill(0);
    const m = this.mat16, look = this.look, NK = KINDS.length;
    const { x: cx, y: cy, z: cz } = this.cam, B = this.B, R = B.radius * this.reach;
    const hl = Math.hypot(this.dir.x, this.dir.z), cull = hl > 0.5, fx = this.dir.x / (hl || 1), fz = this.dir.z / (hl || 1);
    const keep = B.shadows ? 70 : 40;
    let n = 0, tris = 0, nb = 0;
    for (const e of this.active) e.dist = e.lay ? Math.max(0, Math.hypot(e.lay.cx - cx, e.lay.cz - cz) - e.lay.rad) : e.dist;
    this.active.sort((a, b) => a.dist - b.dist);
    outer: for (const e of this.active) {
      const L = e.lay; if (!L) continue;
      const dmg = this.damage.get(e.info.id);
      if (dmg?.hidden) continue;
      const d = L.data, born = e.born > 0 ? e.born : -10;
      nb++;
      for (const sp of L.spans) this.anchor(sp, d);
      for (let i = 0, o = 0; i < L.count; i++, o += STRIDE) {
        const k = d[o], K = KINDS[k];
        if (L.spans.length && K.span) { const sp = L.spans.find((q) => q.i === i); if (!sp?.ok || this.damage.get(sp.to)?.hidden) continue; }
        const dx = d[o + 1] - cx, dy = d[o + 2] - cy, dz = d[o + 3] - cz, dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const range = R * K.range;
        if (dist > range) continue;
        if (cull && dist > keep && (dx * fx + dz * fz) / dist < -0.1) continue;
        if (K.wall && dist > keep) { const yaw = d[o + 4]; if ((Math.sin(yaw) * dx + Math.cos(yaw) * dz) / dist > 0.25) continue; }
        if (dmg && dmg.lost.has(i)) continue;
        if (this.counts[k] >= K.cap) continue;
        let g = K.near > 0 && dist > K.near * B.lod ? k + NK : k;
        if (tris + this.tris[g] > B.maxTris) { g = k + NK; if (tris + this.tris[g] > B.maxTris * 1.25) continue; }
        const c = Math.cos(d[o + 4]), s = Math.sin(d[o + 4]);
        m[0] = c * d[o + 5]; m[2] = -s * d[o + 5]; m[5] = d[o + 6]; m[8] = s * d[o + 7]; m[10] = c * d[o + 7];
        m[12] = d[o + 1]; m[13] = d[o + 2]; m[14] = d[o + 3];
        for (let q = 0; q < 9; q++) look[q] = d[o + 8 + q];
        look[9] = range; look[10] = d[o + 17]; look[11] = born;
        const caster = g === k && K.shadow && dist < 160;
        if (!(caster && this.near.add(g, m, look, 0)) && !this.far.add(g, m, look, 0)) continue;
        this.counts[k]++; tris += this.tris[g];
        if (++n >= B.maxInstances) break outer;
      }
    }
    this.near.commit(); this.far.commit();
    Object.assign(this.stats, { buildings: nb, instances: n, tris, draws: this.near.draws + this.far.draws });
  }

  /** Move a cross-street cable to the first anchor that clears the building opposite. */
  private anchor(sp: Span, d: Float32Array) {
    const other = this.entries.get(sp.to);
    const lay = other && other.born >= 0 ? other.lay : undefined;
    if (lay === undefined) { sp.ok = false; return; }
    if (lay === sp.other) return;
    sp.other = lay; sp.ok = false;
    const o = sp.i * STRIDE;
    for (const [x, y, z, len, to] of sp.alts) {
      const t = this.entries.get(to);
      if (!t || t.born < 0 || (t.lay && spanHits(t.lay.data, d[o], x, y, z, d[o + 4], len))) continue;
      d[o + 1] = x; d[o + 2] = y; d[o + 3] = z; d[o + 5] = len / 16;
      sp.to = to; sp.other = t.lay; sp.ok = true;
      return;
    }
  }

  private dmg(id: number, e?: Entry) {
    let d = this.damage.get(id);
    if (!d) { d = { hidden: false, lost: new Set(), at: this.clock, x: e?.lay?.cx ?? 0, z: e?.lay?.cz ?? 0 }; this.damage.set(id, d); }
    d.at = this.clock;
    return d;
  }

  private knock(e: Entry, i: number, from: THREE.Vector3, speed: number, dir?: THREE.Vector3) {
    const d = e.lay!.data, o = i * STRIDE, yaw = d[o + 4], K = KINDS[d[o]];
    const v = this.v.set(d[o + 1] - from.x, (d[o + 2] - from.y) * 0.5, d[o + 3] - from.z).normalize().multiplyScalar(speed);
    if (K.wall || K.name.startsWith('blade')) { v.x += Math.sin(yaw) * speed * 0.8; v.z += Math.cos(yaw) * speed * 0.8; }
    if (dir) v.addScaledVector(dir, speed * 0.4);
    v.y += 1.5 + Math.random() * speed * 0.5;
    this.debris.spawn(d[o], d, o, v, 1.5 + speed * 0.3);
  }

  private impact(im: ImpactInfo) {
    if (!im?.point || !(im.power >= 2) || !this.enabled) return;
    this.lastImpact = im;
    const P = im.point;
    if (P.distanceTo(this.cam) > this.B.radius) return;
    const R = Math.min(60, (im.radius || 1) + 1 + im.power * 0.12);
    let budget = Math.min(this.B.debris, 2 + Math.floor(im.power * 0.6)), bursts = 0;
    for (const e of this.active) {
      const L = e.lay; if (!L) continue;
      if (Math.hypot(L.cx - P.x, L.cz - P.z) > L.rad + R + 3 || P.y > L.y1 + R || P.y < L.y0 - R) continue;
      if (this.damage.get(e.info.id)?.hidden) continue;
      const d = L.data, groups = new Set<number>();
      for (let i = 0, o = 0; i < L.count; i++, o += STRIDE) {
        const K = KINDS[d[o]]; if (!K.hold) continue;
        const half = (K.size[0] * d[o + 5]) / 2, yaw = d[o + 4], tx = Math.cos(yaw), tz = -Math.sin(yaw);
        const rx = P.x - d[o + 1], rz = P.z - d[o + 3], along = Math.max(-half, Math.min(half, rx * tx + rz * tz));
        const h = K.size[1] * d[o + 6], up = Math.max(-0.5, Math.min(h, P.y - d[o + 2]));
        const dist = Math.hypot(rx - tx * along, P.y - d[o + 2] - up, rz - tz * along);
        if (dist > R) continue;
        const force = im.power * (1 - 0.6 * (dist / R));
        if (force < K.hold) continue;
        const dm = this.dmg(e.info.id, e);
        if (dm.lost.has(i)) continue;
        dm.lost.add(i); this.dirty = true;
        if (d[o + 18]) groups.add(d[o + 18]);
        if (budget-- > 0) this.knock(e, i, P, 3 + Math.min(14, im.power * 0.3), im.dir);
        if (bursts++ < 4) this.ctx.destruction?.debris?.(this.v.set(d[o + 1], d[o + 2] + 0.5, d[o + 3]), K.surface, 5, 5, im.dir);
      }
      if (groups.size) { // a bay window comes down whole
        const dm = this.dmg(e.info.id, e);
        for (let i = 0, o = 0; i < L.count; i++, o += STRIDE) if (groups.has(d[o + 18]) && !dm.lost.has(i)) { dm.lost.add(i); if (budget-- > -4) this.knock(e, i, P, 3); }
      }
    }
  }

  private applyHides() {
    for (const { id, collapsed } of this.pendingHide) {
      const e = this.entries.get(id), dm = this.dmg(id, e);
      if (dm.hidden) continue;
      dm.hidden = true; this.dirty = true;
      const L = e?.lay;
      if (!e || !L || !L.count || Math.hypot(L.cx - this.cam.x, L.cz - this.cam.z) > this.B.radius) continue;
      // Shake a few more pieces off as the rest disappears.
      const from = this.lastImpact && Math.hypot(this.lastImpact.point.x - L.cx, this.lastImpact.point.z - L.cz) < L.rad + 30 ? this.lastImpact.point : new THREE.Vector3(L.cx, L.y0, L.cz);
      let n = Math.ceil(this.B.debris * (collapsed ? 0.4 : 0.15));
      for (let t = 0; t < n * 4 && n > 0; t++) {
        const i = Math.floor(Math.random() * L.count);
        if (!KINDS[L.data[i * STRIDE]].hold || dm.lost.has(i)) continue;
        this.knock(e, i, from, collapsed ? 5 : 3); n--;
      }
    }
    this.pendingHide.length = 0;
  }

  private readCam() {
    this.ctx.camera.getWorldPosition(this.cam); this.ctx.camera.getWorldDirection(this.dir);
    // From the air, rooftops stay in view further out.
    const g = this.ctx.world.groundHeight?.(this.cam.x, this.cam.z);
    const alt = Number.isFinite(g) ? this.cam.y - g : 0;
    this.reach = 1 + THREE.MathUtils.clamp((alt - 40) / 200, 0, 0.6);
  }

  update(dt: number) {
    if (!this.enabled) return;
    this.clock += dt;
    this.M.u.uClock.value = this.clock;
    if (this.ownClock) this.M.u.uDTime.value = this.clock;
    if (this.pendingHide.length) this.applyHides();
    this.readCam();
    this.sinceFill += dt; this.sinceQuery += dt;
    const moved = Math.hypot(this.cam.x - this.queryAt.x, this.cam.z - this.queryAt.z);
    if (moved > this.B.radius) this.settle();
    else {
      if (moved > 25 || this.sinceQuery > 4) this.query();
      if (this.queue.length) this.work(this.B.ms, false);
      const step = this.cam.distanceTo(this.lastCam), turn = this.dir.dot(this.lastDir);
      if ((this.dirty && this.sinceFill > 0.12) || step > 10 || (turn < 0.85 && this.sinceFill > 0.1) || (step > 4 && this.sinceFill > 1)) this.fill();
    }
    // Knocked-off pieces on buildings nobody restores come back once the player has left.
    if (this.damage.size && this.sinceQuery === 0) for (const [id, d] of this.damage) if (!d.hidden && this.clock - d.at > 90 && Math.hypot(d.x - this.cam.x, d.z - this.cam.z) > this.B.radius) this.damage.delete(id);
    this.debris.update(dt);
    this.stats.debris = this.debris.count;
  }

  settle() {
    this.readCam();
    if (this.pendingHide.length) this.applyHides();
    this.query(); this.work(Infinity, true); this.fill();
  }

  setEnabled(on: boolean) { this.enabled = on; this.root.visible = on; }

  dispose() {
    for (const f of this.off) f();
    this.near.dispose(); this.far.dispose(); this.debris.dispose();
    for (const g of new Set(this.geos)) g.dispose();
    this.M.dispose();
    this.root.removeFromParent();
    this.entries.clear(); this.active = []; this.queue = [];
  }
}

/** Streams cornices, fire escapes, awnings, signs and rooftop plant onto the world's buildings near the camera. */
export async function createDetail(ctx: GameContext): Promise<GameModule> {
  const access = ctx.world?.buildings;
  if (!access || typeof access.near !== 'function') return {};
  const B = BUDGETS[ctx.quality] ?? BUDGETS.medium;
  const M = await createMaterial(ctx, B.tex, B.aniso);
  return new Detail(ctx, access, B, M);
}
