import * as THREE from 'three';
import type { BuildingAccess, DamageType, DestroyKind, GameContext, GameModule, ImpactInfo, LandmarkSystem, Prop, RayHit, SurfaceKind, Vec3 } from '@/contracts';
import { powerScale } from '@/contracts';
import { L, loadAssets } from './assets';
import { BUDGETS, clamp, collapseEnabled, lookOf, LOOKS, MASK, R, rr, type Budget, type TypeLook } from './config';
import { surfaceMaterial, type Shared } from './materials';
import type { Env } from './particles';
import { Fx } from './fx';
import { Decals, type PostCtx } from './decals';
import { Massing, type InfoEx } from './shape';
import { Building, type CollapseMode, type Hit, type Host } from './building';
import { buildPile, type Pile, type PileSpec } from './rubble';
import { buildCrater, craterOffset, type Crater, type Cut } from './ground';

export type DestructionModule = GameModule & Required<Pick<LandmarkSystem, 'raycast' | 'collide' | 'floorHeight'>> & {
  /** Restore everything now. */
  reset(): void;
  /** Bring a building down regardless of damage. Does nothing unless `settings.collapse` is on. */
  collapse(id: number, mode?: CollapseMode, type?: DamageType, dir?: Vec3): boolean;
  /** Begin rebuilding one building, or all. */
  rebuild(id?: number): void;
  stats(): Record<string, number>;
  settings: { rebuildDelay: number; rebuildDistance: number; enabled: boolean; collapse: boolean };
};

/** Optional extras callers may attach to an ImpactInfo. */
type ImpactEx = ImpactInfo & { explosive?: boolean; tags?: string[]; kind?: string };

const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);

export async function createDestruction(ctx: GameContext): Promise<DestructionModule> {
  const B = BUDGETS[ctx.quality] ?? BUDGETS.medium;
  const assets = await loadAssets(B.tex);
  return new Destruction(ctx, B, assets);
}

class Destruction implements Host {
  root = new THREE.Group();
  sh: Shared; env: Env; fx: Fx; decals: Decals;
  settings = { rebuildDelay: 75, rebuildDistance: 320, enabled: true, collapse: false };
  private time = 0;
  private world: GameContext['world'] & { setGroundCuts?: (l: Cut[]) => void; pavedHeight?: (x: number, z: number) => number };
  private access: BuildingAccess | null;
  /** World queries captured before the engine layers ours over them. */
  private wFloor: (x: number, z: number, y?: number) => number;
  private wRay: (o: Vec3, d: Vec3, max: number) => RayHit | null;
  private buildings = new Map<number, Building>();
  private shapes = new Map<number, Massing>();
  private piles: Pile[] = [];
  private craters: Crater[] = [];
  private props: { p: Prop; t: number }[] = [];
  private moundMat: THREE.Material; private bitMat: THREE.Material; private craterMat: THREE.Material;
  private offs: (() => void)[] = [];
  private cutsDirty = false;
  private tick = 0;
  private queue: (() => void)[] = [];
  private recent: { x: number; y: number; z: number; t: number; power: number }[] = [];
  private budgetFrame = 0;
  private debrisT = 0;
  private lastRebuild = 0;
  private seed = 1;
  private tmp = { p: new THREE.Vector3(), n: new THREE.Vector3(), d: 0, roof: false, edge: 0 };
  private exposure = 1;

  constructor(public ctx: GameContext, public B: Budget, private assets: Shared['assets']) {
    const w = (this.world = ctx.world as any);
    const acc = w?.buildings;
    this.access = acc && typeof acc.near === 'function' && typeof acc.extract === 'function' && typeof acc.setHidden === 'function' ? acc : null;
    this.wFloor = w.floorHeight.bind(w); this.wRay = w.raycast.bind(w);
    const ru = (ctx.render?.uniforms ?? {}) as any;
    this.sh = { assets, time: { value: 0 }, night: ru.night ?? { value: 0 }, amb: { value: new THREE.Color(0.5, 0.5, 0.5) }, emit: { value: 1 } };
    const render = ctx.render as any;
    const hooked = typeof render?.addPostHook === 'function';
    this.env = {
      sunDir: { value: new THREE.Vector3(0.4, 0.6, 0.3).normalize() }, sun: { value: new THREE.Color(3, 3, 3) }, sky: { value: new THREE.Color(0.5, 0.55, 0.6) },
      ground: { value: new THREE.Color(0.3, 0.25, 0.2) }, fog: { value: new THREE.Color(0.6, 0.6, 0.6) }, fogDensity: { value: 0.0003 },
      depth: { value: null }, screen: { value: new THREE.Vector4(1, 1, 0.3, 20000) }, hasDepth: { value: 0 }, wind: new THREE.Vector3(2.2, 0, 0.9),
    };
    this.fx = new Fx(ctx, this.sh, this.env, B, (x, z, y) => this.floorAny(x, z, y));
    if (this.access) this.fx.smoke.obstacle = (x, z) => {
      let top = -Infinity;
      try {
        const b = this.access!.at?.(x, z);
        if (b) {
          const d = this.buildings.get(b.id);
          if (!d) top = b.topY; else if (d.solid) top = Math.min(b.topY, d.field.top + b.baseY);
        }
      } catch { /* ignore */ }
      return top;
    };
    this.decals = new Decals(B.decals, this.sh, this.env, hooked);
    if (hooked) {
      this.offs.push(render.addPostHook('afterOpaque', (c: PostCtx) => {
        this.env.depth.value = c.depth; this.env.hasDepth.value = 1;
        this.env.screen.value.set(1 / c.width, 1 / c.height, c.camera.near, c.camera.far);
        this.decals.render(c);
      }));
    } else this.root.add(this.decals.mesh);
    this.moundMat = surfaceMaterial(this.sh, { macro: true, fill: 0.35 });
    this.bitMat = surfaceMaterial(this.sh, { fill: 0.35 });
    this.craterMat = surfaceMaterial(this.sh, { macro: true, fill: 0.25 });
    this.root.name = 'destruction';
    this.root.add(this.fx.group);
    ctx.scene.add(this.root);

    const delay = Number(ctx.params?.get?.('rebuild'));
    if (ctx.params?.has?.('rebuild') && Number.isFinite(delay)) { this.settings.rebuildDelay = delay; this.settings.rebuildDistance = 0; }

    this.settings.collapse = collapseEnabled(ctx.params);

    this.offs.push(ctx.destruction.register({ impact: (i) => this.impact(i) }));
    const on = (k: string, f: (e: any) => void) => { const off = ctx.events?.onAny?.(k, f); if (off) this.offs.push(off); };
    on('ground:cut', (e) => this.externalCut(e));
    on('destruction:reset', () => this.reset());
    on('destruction:rebuild', (e) => this.rebuild(e?.id));
    on('destruction:collapse', (e) => { if (e) this.collapse(e.id, e.mode, e.type, e.dir); });
    on('destruction:ignite', (e) => { if (e?.point) this.fx.ignite(new THREE.Vector3().copy(e.point), e.normal ? new THREE.Vector3().copy(e.normal) : UP, e.size ?? 2, e.duration ?? 30); });
    on('destruction:extinguish', (e) => { if (e?.point) this.fx.douse(new THREE.Vector3().copy(e.point), e.radius ?? 10); });
    this.readLight();
    ctx.camera.getWorldPosition(this.fx.camPos);
  }

  // ------------------------------------------------------------ Host
  now() { return this.time; }
  get canCollapse() { return this.settings.collapse; }
  ground(x: number, z: number) {
    const g = this.world.groundHeight(x, z);
    return Number.isFinite(g) ? g : 0;
  }
  private floorAny(x: number, z: number, y: number) {
    let a = this.wFloor(x, z, y);
    if (!Number.isFinite(a)) a = this.ground(x, z);
    const b = this.floorHeight(x, z, y);
    if (b === null) return a;
    if (b >= a) return b;
    const g = this.ground(x, z);
    return b < g && a <= (this.world.pavedHeight?.(x, z) ?? g) + 0.05 ? b : a;
  }
  emitDestroyed(kind: DestroyKind, p: Vec3, size: number, byPlayer: boolean) {
    this.ctx.events.emit('world:destroyed', { kind, point: p.clone(), size, byPlayer });
  }
  addPile(spec: PileSpec, owner: number, grow = 0) {
    if (this.piles.length >= this.B.piles) {
      // retire the smallest old heap
      let k = 0, best = Infinity;
      this.piles.forEach((p, i) => { const s = p.height * p.patch.radius - (this.time - p.born) * 0.05; if (s < best) { best = s; k = i; } });
      this.removePile(this.piles[k]);
    }
    const p = buildPile(spec, (x, z) => this.ground(x, z), this.moundMat, this.bitMat, this.B.detail, this.B.shadows);
    p.owner = owner; p.born = this.time; p.patch.grow = grow; p.target = 1;
    p.group.userData.y = p.group.position.y;
    this.placePile(p);
    this.root.add(p.group);
    this.piles.push(p);
    return p;
  }
  private placePile(p: Pile) {
    const g = p.patch.grow;
    p.group.position.y = p.group.userData.y - (1 - g) * (p.height * 1.6 + 1.5);
    p.group.visible = g > 0.01;
  }
  removePile(p: Pile) {
    p.group.removeFromParent(); p.mound.geometry.dispose(); p.bits.geometry.dispose();
    this.piles.splice(this.piles.indexOf(p), 1);
    const b = this.buildings.get(p.owner);
    if (b) { const i = b.piles.indexOf(p); if (i >= 0) b.piles.splice(i, 1); }
  }
  spawnProp(p: Vec3, size: number, v: Vec3) {
    if (!this.ctx.props?.spawn || this.B.props <= 0) return;
    const pl = this.ctx.player?.position;
    if (pl && pl.distanceTo(p) > 80) return;
    if (this.props.length >= this.B.props) {
      const i = this.props.findIndex((q) => !q.p.held);
      if (i < 0) return;
      try { this.ctx.props.remove(this.props[i].p); } catch { /* already gone */ }
      this.props.splice(i, 1);
    }
    try {
      const prop = this.ctx.props.spawn('rubble', p.clone(), size);
      if (prop) { prop.velocity?.copy(v); this.props.push({ p: prop, t: this.time }); }
    } catch { /* optional */ }
  }
  debris(p: Vec3, kind: SurfaceKind, amount: number, speed: number, dir?: Vec3) {
    if (this.time - this.debrisT < 0.2) return;
    this.debrisT = this.time;
    try { this.ctx.destruction.debris(p.clone(), kind, amount, speed, dir?.clone()); } catch { /* optional */ }
  }
  activePieces() { let n = 0; for (const b of this.buildings.values()) n += b.pieces.length; return n; }
  activeCollapses() { let n = 0; for (const b of this.buildings.values()) if (b.state === 'collapsing') n++; return n; }

  /** Falling masonry hurts monsters and batters whatever it lands on. */
  crush(p: Vec3, r: number, power: number, byPlayer: boolean, except: number) {
    const at = p.clone();
    this.queue.push(() => {
      try { this.ctx.city?.alarm?.(at, r * 3); } catch { /* optional */ }
      const pl = this.ctx.player;
      if (byPlayer && pl && this.ctx.combat?.damageArea) {
        try {
          this.ctx.combat.damageArea({ center: at, radius: r, amount: (10 + power * 0.6) * powerScale(pl.level || 1), type: 'physical', source: pl, abilityId: 'destruction.collapse', knockback: 8, lift: 4, falloff: 0.5, destruction: 0, tags: ['aoe', 'collapse'] });
        } catch { /* optional */ }
      }
      if (power >= 50 && this.access) {
        for (const info of this.near(at, r)) {
          if (info.id === except) continue;
          const b = this.buildings.get(info.id);
          if (b && b.state !== 'damaged') continue;
          const m = this.massing(info); if (!m) continue;
          // Only clearly smaller neighbours go down, which bounds any chain.
          const src = this.buildings.get(except);
          if (src && m.volume > src.m.volume * 0.5) continue;
          this.hitBuilding(m, at, r, m.lethal * 0.75, LOOKS.physical, null, byPlayer, false);
        }
      }
    });
  }

  // ------------------------------------------------------------ impacts
  private near(p: Vec3, r: number): InfoEx[] {
    try { return (this.access!.near(p, r) ?? []) as InfoEx[]; } catch { return []; }
  }
  private massing(info: InfoEx): Massing | null {
    let m = this.shapes.get(info.id) ?? this.buildings.get(info.id)?.m;
    if (m) return m;
    if (!info.footprint || info.footprint.length < 3 || !(info.topY > info.baseY) || info.indestructible) return null;
    m = new Massing(info);
    if (m.ring.length < 3) return null;
    if (this.shapes.size > 400) this.shapes.clear();
    this.shapes.set(info.id, m);
    return m;
  }

  impact(i: ImpactEx) {
    if (!this.settings.enabled || !i?.point || !(i.power >= 1.5)) return;
    const p = i.point;
    if (!Number.isFinite(p.x + p.y + p.z)) return;
    const power = clamp(i.power, 0, 100), radius = clamp(Number.isFinite(i.radius) ? i.radius : 2, 0.3, 150);
    // Beams and damage-over-time fields can call every frame; thin out repeats.
    this.recent = this.recent.filter((q) => this.time - q.t < 0.25);
    const rep = this.recent.find((q) => Math.abs(q.x - p.x) + Math.abs(q.y - p.y) + Math.abs(q.z - p.z) < Math.max(1.5, radius * 0.5) && power <= q.power * 1.2);
    if (rep && this.time - rep.t < (power < 20 ? 0.12 : 0.05)) return;
    if (this.budgetFrame > 10 && power < 40) return;
    this.budgetFrame++;
    this.recent.push({ x: p.x, y: p.y, z: p.z, t: this.time, power });

    const look = lookOf(i.type);
    let dir: THREE.Vector3 | null = i.dir ? new THREE.Vector3(i.dir.x || 0, i.dir.y || 0, i.dir.z || 0) : null;
    if (dir) { if (dir.lengthSq() > 1e-6) dir.normalize(); else dir = null; }
    const tags = i.tags ?? [];
    const explosive = i.explosive ?? (tags.includes('explosive') || tags.includes('explosion') || i.kind === 'explosion' ||
      // Every area attack arrives undirected, so only fiery ones count as blasts.
      (!dir && radius >= 5 && power >= 25 && (look.index === 3 || (look.index === 6 && power >= 50))));
    const byPlayer = !!i.byPlayer;
    const at = new THREE.Vector3(p.x, p.y, p.z);
    // The living city draws its own vehicle explosions; only scorch the street under them.
    if (!dir && (this.ctx.props as any)?.isSelf?.(i)) {
      const g = this.ground(at.x, at.z);
      if (at.y - g < 3) this.decals.forType(look, at.setY(g), UP, clamp(radius * 0.4, 2, 5), -1, 0.8);
      return;
    }

    let hitAny = false, onRoof = false;
    if (this.access) {
      const reach = Math.max(radius, 1) + 0.75;
      const cands: { m: Massing; d: number }[] = [];
      for (const info of this.near(at, reach)) {
        const b = this.buildings.get(info.id);
        if (b && (b.state === 'collapsing' || b.state === 'collapsed')) continue;
        const m = this.massing(info); if (!m) continue;
        const s = m.surface(m.local(at, _l), this.tmp);
        if (s.d <= reach) cands.push({ m, d: s.d });
      }
      cands.sort((a, b) => a.d - b.d);
      const max = power >= 60 ? 8 : power >= 30 ? 5 : 3;
      let k = 0;
      for (const c of cands) {
        if (k >= max) break;
        // The struck building takes the full blow; neighbours less with distance.
        const direct = c.d < 1.5 || (k === 0 && c.d < Math.min(reach, 4));
        const f = direct ? 1 : 1 - 0.55 * clamp(c.d / reach, 0, 1);
        const pw = power * (k === 0 || power >= 80 ? f : f * 0.85);
        if (pw < 2) continue;
        const run = () => this.hitBuilding(c.m, at, radius, pw, look, dir, byPlayer, explosive && k === 0);
        if (k < 2) { const r = run(); if (r) { hitAny = true; if (r === 2) onRoof = true; } }
        else this.queue.push(run);
        k++;
      }
    } else hitAny = this.fallbackWall(at, radius, power, look, dir, explosive);

    if (look.index === 4) this.fx.douse(at, radius + 2);
    if (!onRoof) this.groundHit(at, radius, power, look, dir, byPlayer, explosive, hitAny);
  }

  /** Returns 0 miss, 1 wall, 2 roof. */
  private hitBuilding(m: Massing, at: Vec3, radius: number, power: number, look: TypeLook, dir: Vec3 | null, byPlayer: boolean, explosive: boolean) {
    let b = this.buildings.get(m.info.id);
    if (b?.state === 'rebuilding') { this.restore(b); b = undefined; }
    if (b && b.state !== 'damaged') return 0;
    const lp = m.local(at, new THREE.Vector3());
    const s = m.surface(lp, this.tmp);
    const hp = s.p.clone(), hn = s.n.clone();
    let roof = s.roof;
    if (b) {
      // Follow the blow into existing damage.
      const cap = b.field.top;
      if (cap < m.height && lp.y > cap - 1) {
        if (lp.y - cap > Math.max(radius, 3) + 2) return 0;
        hp.set(clamp(lp.x, m.minX, m.maxX), cap - 1.5, clamp(lp.z, m.minZ, m.maxZ));
        if (!m.inside(hp.x, hp.z, hp.y)) { hp.x *= 0.7; hp.z *= 0.7; }
        hn.set(0, 1, 0); roof = true;
      } else if (!this.settings.collapse) {
        // Holes stay on the shell: a blow landing inside one counts against that hole.
        if (m.inside(lp.x, lp.z, lp.y) && b.field.sdf(lp.x, lp.y, lp.z, false, false) < 0.5) {
          const a = b.holeAnchor(lp);
          if (a) { hp.set(a[0], a[1], a[2]); hn.set(a[3], a[4], a[5]); roof = a[4] > 0.5; }
        }
      } else if (b.field.sdf(hp.x, hp.y, hp.z, false, false) < 0.2) {
        const d = dir ? m.dirLocal(dir.x, dir.z).setY(dir.y) : hn.clone().negate();
        if (m.inside(lp.x, lp.z, lp.y) && b.field.sdf(lp.x, lp.y, lp.z, false, false) < 0) hp.copy(lp);
        let found = false;
        for (let t = 0; t < 40; t += 0.5) {
          const x = hp.x + d.x * t, y = hp.y + d.y * t, z = hp.z + d.z * t;
          if (y < m.bottom) { hp.set(x, m.bottom + 0.5, z); found = true; break; }
          if (t > 1 && !m.inside(x, z, y)) break;
          if (b.field.sdf(x, y, z, false, false) > 0.3) { hp.set(x, y, z); hn.copy(d).negate(); found = true; break; }
        }
        if (!found) {
          if (power < 25) return 0;
          hp.addScaledVector(d, 2);
        }
      }
    }
    if (!roof) hp.y = Math.max(hp.y, m.bottom + Math.min(1.2, m.height * 0.3));
    const wp = m.world(hp.x, hp.y, hp.z), wn = m.dirWorld(hn.x, hn.z).setY(hn.y).normalize();

    if (!b) {
      // Faint or distant scratches stay decals.
      const distant = wp.distanceTo(this.fx.camPos) > this.B.fxRange;
      if (power < 4 || (distant && power < 30)) {
        if (!distant) { this.decals.forType(look, wp, wn, 0.6 + power * 0.15, -1, 0.7); this.fx.burst(wp, wn, 0.5, 2, this.fx.dustColor(0xa39a8e, look)); }
        return roof ? 2 : 1;
      }
      b = this.open(m) ?? undefined;
      if (!b) {
        this.decals.forType(look, wp, wn, 1 + power * 0.1);
        this.fx.burst(wp, wn, 1 + power * 0.08, 6, this.fx.dustColor(0xa39a8e, look));
        return roof ? 2 : 1;
      }
    }
    const h: Hit = { p: wp, n: wn, power, radius, look, dir, byPlayer, explosive, roof };
    b.hit(h);
    return roof ? 2 : 1;
  }

  private open(m: Massing): Building | null {
    let live = 0;
    for (const b of this.buildings.values()) if (b.state !== 'collapsed') live++;
    if (live >= this.B.buildings) {
      // Evict the least important idle building.
      let worst: Building | null = null, ws = Infinity;
      for (const b of this.buildings.values()) {
        if (b.busy || b.state === 'collapsed') continue;
        const d = b.center(_l).distanceTo(this.fx.camPos);
        const s = b.damage * 100 + (b.stump ? 200 : 0) - d * 0.2 - (this.time - b.lastHit) * 0.5;
        if (s < ws) { ws = s; worst = b; }
      }
      if (!worst) return null;
      this.restore(worst);
    }
    let obj: THREE.Object3D | null = null;
    try { obj = this.access!.extract(m.info.id); } catch (e) { console.warn('[destruction] extract failed', e); }
    if (!obj) return null;
    const b = new Building(m, obj, this);
    if (b.src.empty) { b.dispose(); return null; }
    this.access!.setHidden(m.info.id, true);
    this.buildings.set(m.info.id, b);
    b.lastHit = this.time;
    return b;
  }

  private restore(b: Building) {
    for (const p of [...b.piles]) this.removePile(p);
    b.dispose();
    this.buildings.delete(b.id);
    try { this.access!.setHidden(b.id, false); } catch { /* world gone */ }
    if (b.wasEmitted) this.ctx.events.emitAny('building:restored', { id: b.id });
  }

  /** Without building access, mark whatever wall the world's raycast finds. */
  private fallbackWall(at: Vec3, radius: number, power: number, look: TypeLook, dir: Vec3 | null, explosive: boolean) {
    let hit: RayHit | null = null;
    const reach = Math.max(1.5, Math.min(radius, 12));
    const probe = (d: Vec3) => {
      _o.copy(at).addScaledVector(d, -1);
      const h = this.wRay(_o, d, reach + 1);
      if (h && Math.abs(h.normal.y) < 0.6 && (!hit || h.dist < hit.dist)) hit = h;
    };
    if (dir) probe(dir);
    if (!hit) for (let k = 0; k < 8; k++) probe(_d.set(Math.cos(k * 0.785), 0, Math.sin(k * 0.785)));
    if (!hit) {
      const g = this.ground(at.x, at.z), f = this.wFloor(at.x, at.z, at.y + 1);
      if (f > g + 2 && at.y - f < 2) { const h = this.wRay(_o.set(at.x, f + 1, at.z), DOWN, 3); if (h) hit = h; }
    }
    const h = hit as RayHit | null;
    if (!h) return false;
    const size = clamp(0.6 + power * 0.12, 0.6, 10);
    this.decals.forType(look, h.point, h.normal, size * 1.4);
    if (power > 14 && look.crack > 0.5) this.decals.add({ pos: h.point, normal: h.normal, size: size * 1.6, mask: MASK.crater, opacity: 0.9 });
    const dust = this.fx.dustColor(0xa39a8e, look);
    this.fx.burst(h.point, h.normal, size * 0.8, 3 + power * 0.3, dust);
    this.fx.typed(look, h.point, h.normal, size, power, this.ground(h.point.x, h.point.z));
    if (explosive) this.fx.explosion(h.point, clamp(power * 0.15, 2.5, 12), h.normal);
    const fab = h.surface === 'brick' ? 'brick' : h.surface === 'wood' ? 'wood' : h.surface === 'glass' ? 'glass' : 'concrete';
    this.fx.chunks.burst(fab, _o.copy(h.point).addScaledVector(h.normal, 0.3), this.fx.n(5 + power * 0.6, h.point), size * 0.4, h.normal, 4 + power * 0.2, 0.06 + power * 0.006, _grey, _grey);
    if (fab === 'glass') this.fx.chunks.shatter(h.point, this.fx.n(30, h.point), size, h.normal, 6);
    if ((look.ignite >= 1 || explosive) && power >= 12) this.fx.ignite(_o.copy(h.point).setY(h.point.y - (Math.abs(h.normal.y) < 0.5 ? 1 : 0)), h.normal, clamp(size * 0.5, 1, 4), 25);
    return true;
  }

  // ------------------------------------------------------------ ground
  private get canCut() { return typeof this.world.setGroundCuts === 'function'; }

  private groundHit(at: Vec3, radius: number, power: number, look: TypeLook, dir: Vec3 | null, byPlayer: boolean, explosive: boolean, hitWall: boolean) {
    const g = this.ground(at.x, at.z);
    let f = this.wFloor(at.x, at.z, at.y + 1);
    if (!Number.isFinite(f)) f = g;
    const above = at.y - f;
    const reach = Math.max(1.6, Math.min(radius, 30) * 0.6);
    if (above > reach) return;
    if (this.world.isWater?.(at.x, at.z) && f <= (this.world.seaLevel ?? 0) + 0.5) {
      if (power > 8) this.debris(at, 'water', Math.min(30, power), 6 + power * 0.2);
      return;
    }
    // Standing in a wall? Step the mark out of footprints.
    if (this.access?.at) { try { const b = this.access.at(at.x, at.z); if (b && this.buildings.get(b.id)?.state !== 'collapsed') return; } catch { /* ignore */ } }
    const k = 1 - 0.5 * clamp(above / reach, 0, 1);
    const pw = power * (hitWall && dir && Math.abs(dir.y) < 0.5 ? 0.6 : 1) * k;
    const p = new THREE.Vector3(at.x, f, at.z);
    let kind: SurfaceKind = 'concrete';
    try { kind = this.world.surfaceAt(at.x, at.z) ?? 'concrete'; } catch { /* default */ }
    const soft = kind === 'dirt' || kind === 'grass' || kind === 'foliage';
    const dust = this.fx.dustColor(soft ? 0x8a7660 : 0x9a948c, look);
    const onDeck = f > g + 0.6;
    const existing = this.floorHeight(at.x, at.z, f + 2);
    if (existing !== null && existing > f + 0.5) { // struck rubble
      this.fx.burst(p.setY(existing), UP, 1 + pw * 0.08, 6, dust);
      return;
    }

    const craterAt = soft ? 12 : 16;
    // Impacts travelling flat along the ground (charges, fissures) scuff a trail instead of digging a row of bowls.
    const trail = !!dir && Math.abs(dir.y) < 0.35 && pw >= craterAt;
    // Chasms drawn by another module own the ground around them.
    const chasm = this.craters.some((c) => c.form === 'pit' && Math.hypot(c.x - p.x, c.z - p.z) < 30 + c.r * 4);
    if (trail || chasm) {
      if (!soft && !chasm) this.decals.forType(look, p, UP, clamp(1 + pw * 0.08, 1, 5), -1, 0.7);
      this.fx.burst(p, UP, clamp(pw * 0.05, 0.8, 3), 3, dust, { floor: f, life: 2.5 });
      this.fx.chunks.burst('concrete', _o.copy(p).setY(f + 0.2), this.fx.n(6, p), 1, UP, 6, 0.12, soft ? _soil : _asph, soft ? _soil : _grey);
      return;
    }
    if (pw < craterAt || onDeck) {
      if (pw < 3) return;
      const size = clamp(0.7 + pw * 0.13 + Math.min(radius, 10) * 0.15, 0.7, 9);
      if (look.soot > 0.3 || look.index === 4 || !soft) this.decals.forType(look, p, UP, size, -1, clamp(0.5 + pw / 15, 0.5, 1));
      this.fx.burst(p, UP, size * 0.6, 2 + pw * 0.4, dust, { floor: f });
      if (pw > 8) this.fx.surge(p, size * 0.4, 8, 5 + pw * 0.4, size * 0.6, dust, 2.5);
      this.fx.typed(look, p, UP, size * 0.7, pw, f);
      if (!soft || pw > 8) this.fx.chunks.burst('concrete', _o.copy(p).setY(f + 0.1), this.fx.n(3 + pw * 0.6, p), size * 0.3, UP, 3 + pw * 0.3, 0.04 + pw * 0.006, soft ? _soil : _asph, soft ? _soil : _asph);
      if (look.ignite >= 1 && pw > 9 && R() < 0.4) this.fx.ignite(p, UP, 0.9, 10);
      return;
    }

    const r = clamp((1.2 + (pw - 12) * 0.17) * (0.75 + 0.25 * look.hole) + Math.min(radius, 40) * 0.08, 1.5, 22);
    const scorch = clamp(Math.max(look.soot, explosive ? 0.8 : 0) * (look.index === 4 ? 0 : 1), 0, 1);
    // Another module already opened the ground for this same blow.
    const claimed = this.craters.find((c) => c.external !== undefined && c.sunk && Math.hypot(c.x - p.x, c.z - p.z) < Math.max(c.r, r * 0.6));
    if (claimed) {
      if (explosive) this.fx.explosion(_o.copy(p).setY(p.y + r * 0.3), clamp(r * 0.9, 3, 16));
      if (look.ignite >= 1) this.fx.ignite(_o.set(p.x, p.y + craterOffset(claimed, p.x, p.z), p.z), UP, clamp(r * 0.3, 1, 4), 20);
      this.emitDestroyed('ground', p, r * 2, byPlayer);
      return;
    }
    // Re-striking a crater widens it.
    let rr0 = r;
    for (const c of [...this.craters]) {
      if (c.external !== undefined) continue;
      const d = Math.hypot(c.x - p.x, c.z - p.z);
      if (d < Math.max(c.r, r) * 0.9) {
        if (d < c.r * 0.5) { rr0 = Math.min(24, Math.max(rr0, c.r * (this.time - c.born < 1 ? 1 : 1.12))); p.x = (p.x + c.x) / 2; p.z = (p.z + c.z) / 2; }
        if (d + c.r * 0.3 < rr0 || d < c.r * 0.5 || c.r <= rr0) this.removeCrater(c);
      }
    }
    const own = this.craters.filter((c) => c.external === undefined);
    if (own.length >= this.B.craters) this.removeCrater(own[0]);
    const cap = this.fx.calm.depth(p.x, p.z), full = clamp(rr0 * 0.28, 0.4, 5);
    const c = this.makeCrater(p.x, p.z, rr0, kind, look, scorch, this.canCut, this.canCut && cap < full ? { depth: cap, rim: Math.min(clamp(rr0 * 0.09, 0.12, 1.6), cap * 0.3) } : {});
    this.decals.removeWhere((d) => d.owner === -1 && Math.hypot(d.pos.x - c.x, d.pos.z - c.z) < c.r);
    if (!soft) this.decals.add({ pos: p, normal: UP, size: c.r * 2.2, mask: MASK.crack2, opacity: 0.6, depth: 0.6 });
    if (look.index > 2) this.decals.forType(look, p, UP, c.r * 1.8, -1, 0.7);

    p.y = c.y;
    this.fx.surge(p, c.r * 0.6, 14 + c.r * 2, 8 + c.r * 2.2, clamp(c.r * 0.7, 1.5, 12), dust, 4 + c.r * 0.5);
    this.fx.burst(p, UP, clamp(c.r * 0.6, 1.2, 10), 8 + c.r, dust, { speed: 8 + c.r * 1.5, floor: c.y, life: 3 + c.r * 0.4 });
    this.fx.typed(look, p, UP, c.r * 0.6, pw, c.y);
    if (explosive) this.fx.explosion(_o.copy(p).setY(c.y + c.r * 0.3), clamp(c.r * 0.9, 3, 16));
    const n = this.fx.n(16 + c.r * 5, p);
    for (let i = 0; i < n; i++) {
      const a = R() * 6.283, d = R() * c.r * 0.7, s = rr(5, 12) + c.r;
      _o.set(c.x + Math.cos(a) * d, c.y + 0.3, c.z + Math.sin(a) * d);
      _d.set(Math.cos(a) * s * 0.7, s * rr(0.6, 1.4), Math.sin(a) * s * 0.7);
      const slab = !soft && R() < 0.35;
      this.fx.chunks.spawn(slab ? 'slab' : 'rock', _o, _d, (slab ? 0.5 : 0.12) + R() * c.r * 0.06, soft ? L.dirt : kind === 'asphalt' ? L.asphalt : L.broken, soft ? _soil : kind === 'asphalt' ? _asph : _grey, { char: scorch * 0.6, trail: slab });
    }
    this.debris(p, kind, Math.min(24, 8 + pw * 0.3), 6 + pw * 0.2, UP);
    if ((look.ignite >= 1 || (explosive && R() < 0.6) || R() < look.ignite * 0.6) && look.index !== 4) {
      const cnt = c.r > 8 ? 3 : 1;
      for (let i = 0; i < cnt; i++) {
        const a = R() * 6.283, d = cnt > 1 ? c.r * 0.4 : 0;
        const q = new THREE.Vector3(c.x + Math.cos(a) * d, 0, c.z + Math.sin(a) * d);
        q.y = this.ground(q.x, q.z) + craterOffset(c, q.x, q.z);
        this.fx.ignite(q, UP, clamp(c.r * 0.3, 1, 4), rr(15, 30));
      }
    }
    this.fx.shake(p, clamp(pw / 90, 0.15, 0.8), 0.5, 50 + pw * 1.5);
    this.emitDestroyed('ground', p, c.r * 2, byPlayer);
  }

  private makeCrater(x: number, z: number, r: number, kind: SurfaceKind, look: TypeLook, scorch: number, sunk: boolean, o: Partial<Crater> = {}, bare = false) {
    const c: Crater = { x, z, y: this.ground(x, z), r, depth: sunk ? clamp(r * 0.28, 0.4, 5) : 0, rim: clamp(r * 0.09, 0.12, 1.6), sunk, scorch, born: this.time,
      group: new THREE.Group(), seed: this.seed++ * 7919, heal: 1, expires: Infinity, collide: true, form: 'bowl', maxSink: Infinity, ...o };
    c.group.name = 'destruction-crater';
    buildCrater(c, kind, look, (a, b) => this.ground(a, b), this.craterMat, this.B.detail, this.B.shadows, bare, this.fx.calm.at('slabs', x, z));
    this.root.add(c.group);
    this.craters.push(c);
    this.cutsDirty = true;
    return c;
  }
  private removeCrater(c: Crater) {
    c.group.removeFromParent();
    c.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    const i = this.craters.indexOf(c); if (i >= 0) this.craters.splice(i, 1);
    this.cutsDirty = true;
  }

  /**
   * ground:cut { id, x, z, r, scorch?, duration }.
   * Optional extras: shape 'bed' | 'pit', depth, cut, fill, collide, debris, type.
   */
  private externalCut(e: any) {
    if (!e) return;
    const id = String(e.id ?? `${e.x},${e.z}`);
    const old = this.craters.find((c) => c.external === id);
    const r = Number(e.r ?? e.radius) || 0;
    const x = Number(e.x ?? e.point?.x), z = Number(e.z ?? e.point?.z);
    const dur = Number(e.duration);
    // Cuts without a finite duration still expire eventually.
    const expires = this.time + (dur > 0 && Number.isFinite(dur) ? dur : 600);
    if (old && r > 0 && Math.abs(old.r - r) < 0.05 && Math.hypot(old.x - x, old.z - z) < 0.05) { old.expires = expires; return; }
    if (old) this.removeCrater(old);
    if (!(r > 0) || !Number.isFinite(x + z)) return;
    const ext = this.craters.filter((c) => c.external !== undefined);
    if (ext.length >= 16) this.removeCrater(ext[0]);
    const R2 = clamp(r, 0.3, 80);
    const cut = e.cut !== false;
    const scorch = clamp(Number(e.scorch ?? (cut ? 0.3 : 1)) || 0, 0, 1);
    // Chasms from the earth powers draw their own interior over a deep opening and keep walking on the surface.
    const pit = e.shape ? e.shape === 'pit' : id.startsWith('powersD.');
    if (!cut || e.fill === false || !this.canCut) {
      if (!this.canCut) return;
      this.craters.push({ x, z, y: this.ground(x, z), r: R2, depth: 0, rim: 0, sunk: cut, scorch, born: this.time, group: new THREE.Group(), seed: 0, heal: 1, expires, collide: false, external: id, form: 'bed', maxSink: 0 });
      this.cutsDirty = true;
      return;
    }
    // Take over any crater of ours from the same blow.
    for (const c of [...this.craters]) {
      if (c.external !== undefined) continue;
      const d = Math.hypot(c.x - x, c.z - z);
      if (pit ? d < c.r + R2 + 12 && this.time - c.born < 3 : d < c.r + R2 * 0.5) this.removeCrater(c);
    }
    let kind: SurfaceKind = 'dirt';
    try { kind = this.world.surfaceAt(x, z) ?? 'dirt'; } catch { /* default */ }
    const asked = Number(e.depth) > 0 ? clamp(Number(e.depth), 0.1, 40) : 0;
    if (pit) {
      this.makeCrater(x, z, R2, kind, lookOf(e.type), scorch, true, { external: id, expires, form: 'pit', depth: asked || clamp(R2 * 2, 2, 5), rim: 0, collide: e.collide === true }, true);
    } else {
      // Callers that probe the floor to confirm the hole may ignore offsets beyond half a metre.
      // A second blow inside an existing bed is measured from that bed's floor, so sink a little further.
      let below = 0, R3 = R2;
      for (const c of [...this.craters]) {
        if (c.form !== 'bed' || c.external === undefined) continue;
        const d = Math.hypot(c.x - x, c.z - z);
        below = Math.max(below, -craterOffset(c, x, z));
        if (d < Math.min(c.r, R2) * 0.5) { R3 = Math.max(R3, c.r); this.removeCrater(c); }
      }
      const sink = Math.min(1.2, below + 0.38);
      const depth = asked || Math.max(clamp(R3 * 0.14, 0.5, 1.1), sink + 0.1);
      this.makeCrater(x, z, R3, kind, lookOf(e.type), scorch * 0.6, true, { external: id, expires, form: 'bed', depth, rim: 0, collide: e.collide !== false, maxSink: asked ? Infinity : sink }, e.debris === false);
    }
  }

  private pushCuts() {
    this.cutsDirty = false;
    if (!this.canCut) return;
    const cam = this.fx.camPos;
    // External cuts first, then our nearest.
    const list = this.craters.filter((c) => c.sunk).sort((a, b) => (a.external !== undefined ? -1e6 : 0) + Math.hypot(a.x - cam.x, a.z - cam.z) - ((b.external !== undefined ? -1e6 : 0) + Math.hypot(b.x - cam.x, b.z - cam.z)));
    const cuts: Cut[] = [];
    for (const c of this.craters) if (!c.sunk && c.external !== undefined) cuts.push({ x: c.x, z: c.z, r: c.r, cut: false, scorch: Math.max(0.05, c.scorch) });
    const out: Cut[] = list.slice(0, 24).map((c) => ({ x: c.x, z: c.z, r: c.r, cut: true, scorch: Math.max(0.01, c.scorch * 0.8 * c.heal) }));
    for (const c of list.slice(24)) c.group.visible = false;
    for (const c of list.slice(0, 24)) c.group.visible = true;
    try { this.world.setGroundCuts!([...out, ...cuts].slice(0, 24)); } catch (e) { console.warn('[destruction] setGroundCuts failed', e); }
  }

  // ------------------------------------------------------------ collision API
  floorHeight = (x: number, z: number, y: number): number | null => {
    if (y === undefined) y = 1e5;
    let best: number | null = null;
    for (let i = 0; i < this.craters.length; i++) {
      const c = this.craters[i];
      if (!c.collide || Math.abs(x - c.x) > c.r * 1.4 || Math.abs(z - c.z) > c.r * 1.4) continue;
      const o = craterOffset(c, x, z);
      if (Math.abs(o) < 0.02) continue;
      const h = this.ground(x, z) + o;
      if (o < 0 || h <= y) best = best === null ? h : o < 0 ? Math.min(best, h) : Math.max(best, h);
    }
    for (let i = 0; i < this.piles.length; i++) {
      const P = this.piles[i].patch;
      const rr2 = P.hx + P.hz;
      if (Math.abs(x - P.cx) > rr2 || Math.abs(z - P.cz) > rr2) continue;
      const h = P.at(x, z);
      // Heaps are solid all the way down, so report the top even from slightly inside.
      if (h === h && (h <= y + 3) && (best === null || h > best)) best = h;
    }
    for (const b of this.buildings.values()) {
      const h = b.floorAt(x, z, y);
      if (h !== null && (best === null || h > best)) best = h;
    }
    return best;
  };

  collide = (pos: Vec3, radius: number, height: number, out?: Vec3): boolean => {
    let hit = false;
    for (const b of this.buildings.values()) if (b.collide(pos, radius, height, out)) hit = true;
    return hit;
  };

  raycast = (o: Vec3, d: Vec3, max: number): RayHit | null => {
    if (!this.buildings.size && !this.piles.length && !this.craters.length) return null;
    const len = d.length(); if (len < 1e-9) return null;
    const dir = Math.abs(len - 1) > 1e-4 ? _rd.copy(d).divideScalar(len) : d;
    let best: RayHit | null = null, lim = max;
    for (const b of this.buildings.values()) { const h = b.raycast(o, dir, lim); if (h) { best = h; lim = h.dist; } }
    const march = (cx: number, cz: number, rad: number, lo: number, hi: number, at: (x: number, z: number) => number, surface: SurfaceKind) => {
      // clip to bounding cylinder-ish box
      const fx = o.x - cx, fz = o.z - cz, a = dir.x * dir.x + dir.z * dir.z;
      let t0 = 0, t1 = lim;
      if (a > 1e-9) {
        const bb = fx * dir.x + fz * dir.z, cc = fx * fx + fz * fz - rad * rad, disc = bb * bb - a * cc;
        if (disc < 0) return;
        const s = Math.sqrt(disc); t0 = Math.max(0, (-bb - s) / a); t1 = Math.min(lim, (-bb + s) / a);
      } else if (fx * fx + fz * fz > rad * rad) return;
      if (Math.abs(dir.y) > 1e-9) {
        let ta = (lo - o.y) / dir.y, tb = (hi - o.y) / dir.y; if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
      } else if (o.y < lo || o.y > hi) return;
      if (t0 > t1) return;
      const step = clamp(rad / 30, 0.25, 1.5);
      let prev = t0;
      for (let t = t0; t <= t1 + step; t += step) {
        const tt = Math.min(t, t1);
        const h = at(o.x + dir.x * tt, o.z + dir.z * tt);
        if (h === h && o.y + dir.y * tt <= h) {
          let a0 = prev, a1 = tt;
          for (let k = 0; k < 6; k++) { const mid = (a0 + a1) / 2, hm = at(o.x + dir.x * mid, o.z + dir.z * mid); if (hm === hm && o.y + dir.y * mid <= hm) a1 = mid; else a0 = mid; }
          const p = new THREE.Vector3(o.x + dir.x * a1, o.y + dir.y * a1, o.z + dir.z * a1);
          const e = 0.5, hx = at(p.x + e, p.z) - at(p.x - e, p.z), hz = at(p.x, p.z + e) - at(p.x, p.z - e);
          const n = new THREE.Vector3(Number.isFinite(hx) ? -hx : 0, 1, Number.isFinite(hz) ? -hz : 0).normalize();
          best = { point: p, normal: n, dist: a1, surface }; lim = a1;
          return;
        }
        prev = tt;
        if (tt >= t1) return;
      }
    };
    for (const p of this.piles) {
      const P = p.patch; if (P.grow < 0.3) continue;
      const y = p.group.userData.y as number;
      march(P.cx, P.cz, P.radius, y - 30, y + p.height * 1.6 + 30, (x, z) => P.at(x, z), 'concrete');
    }
    for (const c of this.craters) {
      if (!c.collide) continue;
      march(c.x, c.z, c.r * 1.4, c.y - c.depth - c.r, c.y + c.rim + c.r, (x, z) => (Math.hypot(x - c.x, z - c.z) < c.r * 1.4 ? this.ground(x, z) + craterOffset(c, x, z) : NaN), 'dirt');
    }
    return best;
  };

  // ------------------------------------------------------------ frame
  private readLight() {
    const r = this.ctx.render as any, u = r?.uniforms;
    if (!u) return;
    const E = this.env;
    if (u.sunDir?.value) E.sunDir.value.copy(u.sunDir.value).normalize();
    const sc: THREE.Color | undefined = u.sunColor?.value;
    const night = u.night?.value ?? 0;
    if (sc) {
      // Some hosts pass sun colour premultiplied by intensity, others a plain tint.
      const mx = Math.max(sc.r, sc.g, sc.b);
      const k = r.lighting || mx > 1.5 ? 1 : 4.5 * (1 - night * 0.9);
      E.sun.value.copy(sc).multiplyScalar(k * 0.4);
      // Multiple scattering in dust mutes the sun's tint.
      const l = E.sun.value.r * 0.3 + E.sun.value.g * 0.6 + E.sun.value.b * 0.1;
      E.sun.value.lerp(_n.setRGB(l, l, l), 0.35);
    }
    const fog: THREE.Color = u.fogColor?.value ?? _grey;
    E.fog.value.copy(fog);
    if (u.skyFill?.value) {
      E.sky.value.copy(u.skyFill.value).multiplyScalar(0.42);
      E.ground.value.copy(u.groundFill?.value ?? u.skyFill.value).multiplyScalar(0.3);
    } else {
      E.sky.value.copy(fog).multiplyScalar(0.75);
      E.ground.value.setRGB(0.35, 0.3, 0.25).multiplyScalar(1 - night * 0.9);
    }
    E.fogDensity.value = (r.lighting?.fogDensity ?? 0.00025) + (u.haze?.value ?? 0) * 0.15;
    this.exposure = r.lighting?.exposure ?? 1;
    // Keep fire about equally bright on screen across the day's exposure range.
    this.sh.emit.value = clamp(1 / Math.sqrt(this.exposure), 0.7, 1.4) * (1 - night * 0.35);
    this.sh.amb.value.copy(E.sky.value).lerp(E.ground.value, 0.4).multiplyScalar(1.6);
  }

  update = (dt: number) => {
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.1);
    this.time += dt; this.sh.time.value = this.time;
    this.budgetFrame = 0;
    this.readLight();

    // Spread heavy secondary work over frames.
    const t0 = performance.now();
    while (this.queue.length && performance.now() - t0 < 6) this.queue.shift()!();

    for (const b of [...this.buildings.values()]) {
      b.update(dt);
      if (b.rebuildDone) this.restore(b);
    }
    for (const p of [...this.piles]) {
      const P = p.patch;
      if (p.target < 0) { P.grow -= dt / 4; if (P.grow <= 0) { this.removePile(p); continue; } this.placePile(p); }
      else if (P.grow < p.target) { P.grow = Math.min(p.target, P.grow + dt * 1.5); this.placePile(p); }
    }
    for (const c of [...this.craters]) {
      if (this.time > c.expires) { this.removeCrater(c); continue; }
      if (c.heal < 1) {
        c.heal -= dt / 6;
        if (c.heal <= 0.02) { this.removeCrater(c); continue; }
        c.group.scale.set(1, Math.max(0.05, c.heal), 1);
        if (!c.sunk) c.group.position.y = c.y - (1 - c.heal) * (c.rim + 0.3);
      }
    }
    if ((this.tick -= dt) <= 0) { this.tick = 1; this.slowTick(); }
    if (this.cutsDirty) this.pushCuts();
    this.decals.update(dt);
    this.fx.update(dt, this.ctx.camera);
  };

  private slowTick() {
    const pl = this.ctx.player?.position ?? this.fx.camPos;
    const { rebuildDelay, rebuildDistance } = this.settings;
    let pick: Building | null = null;
    for (const b of this.buildings.values()) {
      if (b.busy || b.state === 'rebuilding') continue;
      const d = Math.max(0, Math.hypot(b.m.ox - pl.x, b.m.oz - pl.z) - b.m.radius);
      const need = rebuildDistance > 0 ? rebuildDistance + Math.min(300, b.m.height * 1.5) : 0;
      b.far = d >= need ? b.far + 1 : 0;
      const wait = rebuildDelay * (b.state === 'collapsed' || b.stump ? 1.5 : b.damage < 0.05 ? 0.5 : 1);
      if (this.time - b.lastHit > wait && b.far > Math.min(10, rebuildDelay)) if (!pick || b.lastHit < pick.lastHit) pick = b;
    }
    // One building at a time, so the skyline recovers gradually.
    if (pick && this.time - this.lastRebuild > Math.min(6, rebuildDelay * 0.2)) { this.lastRebuild = this.time; pick.startRebuild(); }
    for (const c of this.craters) {
      if (c.external !== undefined || c.heal < 1) continue;
      if (this.time - c.born > rebuildDelay * 1.5 && Math.hypot(c.x - pl.x, c.z - pl.z) >= rebuildDistance * 0.6) {
        if (c.sunk) this.removeCrater(c); else c.heal = 0.999;
        break;
      }
    }
    for (const p of this.piles) if (!this.buildings.has(p.owner) && this.time - p.born > rebuildDelay) p.target = -1;
    this.props = this.props.filter((q) => {
      if (this.time - q.t < 120 || q.p.held) return true;
      try { this.ctx.props.remove(q.p); } catch { /* gone */ }
      return false;
    });
  }

  // ------------------------------------------------------------ control
  collapse(id: number, mode?: CollapseMode, type: DamageType = 'physical', dir?: Vec3) {
    if (!this.access || !this.settings.collapse) return false;
    let b = this.buildings.get(id);
    if (!b) {
      let info: InfoEx | undefined = this.shapes.get(id)?.info;
      const anyAcc = this.access as any;
      info ??= anyAcc.get?.(id) ?? anyAcc.byId?.(id);
      if (!info) {
        const c = this.ctx.player?.position ?? this.fx.camPos;
        info = this.near(c, 1500).find((q) => q.id === id);
      }
      const m = info && this.massing(info);
      if (!m) return false;
      b = this.open(m) ?? undefined;
      if (!b) return false;
    }
    if (b.state !== 'damaged') return false;
    const m = b.m;
    const d = dir ? new THREE.Vector3(dir.x, 0, dir.z).normalize() : null;
    const lp = new THREE.Vector3(m.maxX, Math.min(m.height * 0.25, 20), 0);
    if (d) { const l = m.dirLocal(-d.x, -d.z); lp.x = l.x * m.radius * 0.5; lp.z = l.z * m.radius * 0.5; }
    const f = mode === 'progressive' ? Math.max(1, Math.floor(m.floors * 0.35)) : undefined;
    b.startCollapse({ p: m.world(lp.x, lp.y, lp.z), n: UP.clone(), power: 90, radius: 10, look: lookOf(type), dir: d, byPlayer: false, explosive: false, roof: false }, lp, mode, f);
    return true;
  }
  rebuild(id?: number) {
    for (const b of this.buildings.values()) if ((id === undefined || b.id === id) && !b.busy && b.state !== 'rebuilding') b.startRebuild();
  }
  reset() {
    this.queue.length = 0;
    for (const b of [...this.buildings.values()]) this.restore(b);
    for (const p of [...this.piles]) this.removePile(p);
    for (const c of [...this.craters]) this.removeCrater(c);
    for (const q of this.props) try { this.ctx.props.remove(q.p); } catch { /* gone */ }
    this.props = [];
    this.decals.clear(); this.decals.update(0); this.fx.clear();
    this.pushCuts();
  }
  stats() {
    let col = 0, holes = 0, heavy = 0; for (const b of this.buildings.values()) { if (b.state === 'collapsed') col++; holes += b.holeCount; if (b.heavy) heavy++; }
    return { buildings: this.buildings.size, collapsed: col, holes, heavy, pieces: this.activePieces(), piles: this.piles.length, craters: this.craters.length, fires: this.fx.fires.length, dust: this.fx.smoke.count, decals: this.decals.list.length };
  }
  dispose() {
    this.reset();
    for (const off of this.offs) off?.();
    this.fx.dispose(); this.decals.dispose();
    this.moundMat.dispose(); this.bitMat.dispose(); this.craterMat.dispose();
    this.assets.dispose();
    this.root.removeFromParent();
  }
}

const _l = new THREE.Vector3(), _o = new THREE.Vector3(), _d = new THREE.Vector3(), _rd = new THREE.Vector3();
const _n = new THREE.Color();
const _grey = new THREE.Color(0x8d877e), _soil = new THREE.Color(0x6e5c48), _asph = new THREE.Color(0x454545);
