import * as THREE from 'three';
import type { DestroyKind, GameContext, RayHit } from '@/contracts';
import { Field, FieldUniforms, MAX_WOUNDS, baseSdf, woundSize, type Wound } from './field';
import { Massing, edgesOf } from './shape';
import { Holes, holeRadius, type Hole } from './holes';
import { Shell, ShellSource } from './shell';
import { buildBreach, buildInterior, coreColor, SLAB } from './interior';
import { inRing, nearest, type Near } from './geo';
import { clamp, FABRIC, LOOK_LIST, R, rr, type Budget, type TypeLook } from './config';
import type { Shared } from './materials';
import type { Fx } from './fx';
import type { Decals } from './decals';
import type { Pile, PileSpec } from './rubble';

export interface Host {
  ctx: GameContext; sh: Shared; fx: Fx; decals: Decals; B: Budget; root: THREE.Group;
  now(): number;
  /** Whether buildings may collapse or lose whole sections. */
  readonly canCollapse: boolean;
  emitDestroyed(kind: DestroyKind, p: THREE.Vector3, size: number, byPlayer: boolean): void;
  addPile(spec: PileSpec, owner: number, grow?: number): Pile;
  removePile(p: Pile): void;
  spawnProp(p: THREE.Vector3, size: number, v: THREE.Vector3): void;
  debris(p: THREE.Vector3, kind: (typeof FABRIC)['concrete']['debris'], amount: number, speed: number, dir?: THREE.Vector3): void;
  activePieces(): number;
  activeCollapses(): number;
  crush(p: THREE.Vector3, r: number, power: number, byPlayer: boolean, except: number): void;
  ground(x: number, z: number): number;
}

export interface Hit { p: THREE.Vector3; n: THREE.Vector3; power: number; radius: number; look: TypeLook; dir: THREE.Vector3 | null; byPlayer: boolean; explosive: boolean; roof: boolean }

export type CollapseMode = 'pancake' | 'topple' | 'progressive' | 'crumble';

interface Piece {
  pivot: THREE.Group; shell: Shell; vel: THREE.Vector3; spin: THREE.Vector3; half: number; age: number;
  size: number; delay: number; probes: THREE.Vector3[]; center: THREE.Vector3; trail: number; big: boolean; landed: boolean;
}

interface Collapse {
  mode: CollapseMode; t: number; y0: number; f0: number;
  upper: Piece | null; drop: number; vel: number; angle: number; angVel: number;
  axis: THREE.Vector3; dir: THREE.Vector3; hinge: THREE.Vector3;
  parts: { p: Piece; rate: number; drop: number; axis: THREE.Vector3; tilt: number; out: THREE.Vector3 }[]; emit: number; split: boolean; pile: Pile | null; hold: number; steps: number; done: boolean; len: number;
}

const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _a = new THREE.Vector3(), _q = new THREE.Quaternion();
const _near: Near = { d: 0, x: 0, z: 0, nx: 0, nz: 0, e: 0, t: 0 };

export class Building {
  field = new Field();
  src: ShellSource;
  shell: Shell;
  /** Structural damage; 1 brings the building down, or marks it heavily damaged when collapse is off. */
  damage = 0;
  lastHit = 0;
  byPlayer = false;
  look: TypeLook = LOOK_LIST[0];
  char = 0;
  burning = false;
  state: 'damaged' | 'collapsing' | 'collapsed' | 'rebuilding' = 'damaged';
  pieces: Piece[] = [];
  piles: Pile[] = [];
  collapse: Collapse | null = null;
  core: THREE.Color; face: THREE.Color; dust: THREE.Color;
  private inner = new Map<number, { g: THREE.BufferGeometry; mesh: THREE.Mesh; f0: number; f1: number }>();
  private breach: THREE.Mesh | null = null;
  private breachDirty = false;
  private breachT = 0;
  // support grid
  private gx: number; private gz: number; private cs: number; private cells: Float32Array; private valid: Uint8Array; private perFloor = 0;
  private rebuildT = 0;
  private emitted = false;
  healFrom = 0;
  far = 0;

  constructor(public m: Massing, obj: THREE.Object3D, private H: Host) {
    this.src = new ShellSource(obj, m.toLocal);
    this.core = coreColor(m);
    this.face = m.color.clone();
    this.dust = new THREE.Color(FABRIC[m.fabric].dust).lerp(this.face, m.fabric === 'glass' ? 0.05 : 0.2).multiplyScalar(0.8);
    const u = new FieldUniforms();
    u.u.dxGrid.value.set(m.gridStart, m.fh, m.win ? m.bay : 1.6, m.win || m.fabric === 'glass' ? 1 : 0);
    const win = m.win ?? { w: 0.8, h: 0.7, sill: 0.15 };
    u.u.dxInner.value.set(1e5, -1e5, win.w, win.h);
    u.u.dxClip.value.w = win.sill + win.h / 2;
    const longest = [0, 0, 0, 0];
    for (const e of edgesOf(m.ring)) {
      const k = Math.abs(e.nx) > Math.abs(e.nz) ? (e.nx > 0 ? 0 : 1) : e.nz > 0 ? 2 : 3;
      if (e.len <= longest[k]) continue;
      longest[k] = e.len;
      u.u.dxFace.value[k].set(e.ax * e.tx + e.az * e.tz, e.len / Math.max(1, Math.floor(e.len / m.bay + 0.5)), 0, 0);
    }
    u.u.dxCore.value.set(this.core.r, this.core.g, this.core.b, m.fabric === 'glass' ? 0.5 : 1);
    this.shell = new Shell(this.src, u, H.sh, H.B.shadows);
    this.shell.group.matrixAutoUpdate = false;
    this.shell.group.matrix.copy(m.toWorld);
    this.shell.group.name = `damaged-${m.info.id}`;
    H.root.add(this.shell.group);
    this.shell.group.updateMatrixWorld(true);

    const w = m.maxX - m.minX, d = m.maxZ - m.minZ;
    this.cs = clamp(Math.max(w, d) / 8, 2.5, 10);
    this.gx = Math.max(1, Math.ceil(w / this.cs)); this.gz = Math.max(1, Math.ceil(d / this.cs));
    this.valid = new Uint8Array(this.gx * this.gz);
    for (let j = 0; j < this.gz; j++) for (let i = 0; i < this.gx; i++) {
      const x = m.minX + ((i + 0.5) / this.gx) * w, z = m.minZ + ((j + 0.5) / this.gz) * d;
      if (inRing(m.ring, x, z) || nearest(m.ring, x, z).d < this.cs * 0.4) { this.valid[j * this.gx + i] = 1; this.perFloor++; }
    }
    this.perFloor = Math.max(1, this.perFloor);
    this.cells = new Float32Array(this.gx * this.gz * m.floors).fill(1);
  }

  get id() { return this.m.info.id; }
  get solid() { return this.state === 'damaged' || (this.state === 'collapsing' && !!this.collapse && this.collapse.y0 > this.m.bottom + 1); }
  center(out = new THREE.Vector3()) { return out.set(this.m.ox, this.m.oy + this.m.height / 2, this.m.oz); }

  // ------------------------------------------------------------ geometry upkeep
  private ensureInterior(y0: number, y1: number) {
    const m = this.m, G = m.floors > 12 ? 3 : 4;
    let a = m.floorAt(y0), b = m.floorAt(y1);
    // Scattered holes share one built range, so windows stay open around all of them.
    if (this.holes?.list.length && this.inner.size) {
      for (const g of this.inner.values()) if (Math.abs(g.f0 - a) <= 12) { a = Math.min(a, g.f0); b = Math.max(b, g.f1 - 1); }
    }
    for (let k = Math.floor(a / G); k <= Math.floor(b / G); k++) {
      if (this.inner.has(k)) continue;
      const f0 = k * G, f1 = Math.min(m.floors, f0 + G);
      if (f0 >= f1) continue;
      const g = buildInterior(m, f0, f1, this.H.B.detail * (m.floors > 25 ? 0.6 : 1));
      this.inner.set(k, { g, mesh: this.shell.addInner(g), f0, f1 });
    }
    // Only advertise a contiguous built range around the latest request.
    let lo = Math.floor(a / G), hi = lo;
    while (this.inner.has(lo - 1)) lo--;
    while (this.inner.has(hi + 1)) hi++;
    const L0 = this.inner.get(lo), L1 = this.inner.get(hi);
    if (L0 && L1) { const v = this.shell.u.u.dxInner.value; v.x = m.levels[L0.f0]; v.y = m.levels[L1.f1]; }
  }

  private refresh() {
    this.shell.u.set(this.field);
    this.breachDirty = true;
  }

  private rebuildBreach() {
    this.breachDirty = false;
    this.breachT = this.H.now();
    if (this.breach) { this.breach.removeFromParent(); this.breach.geometry.dispose(); this.breach = null; }
    if (!this.field.wounds.some((w) => w.cut) && this.field.top > 1e4) return;
    this.breach = this.shell.addBreach(buildBreach(this.m, this.field, this.H.B.detail, this.char));
    this.breach.updateMatrixWorld(true);
  }

  private addWound(w: Wound) {
    const list = this.field.wounds;
    // Merge into an overlapping wound of the same kind.
    for (const o of list) {
      if (o.cut !== w.cut || o.section || w.section) continue;
      const d = Math.hypot(o.x - w.x, o.y - w.y, o.z - w.z), so = woundSize(o), sw = woundSize(w);
      if (d < Math.max(so, sw) * 0.8) {
        // Grow to enclose both.
        const grow = (c: 'x' | 'y' | 'z', e: 'ex' | 'ey' | 'ez') => {
          const R2 = Math.max(o.r, w.r);
          const lo = Math.min(o[c] - o[e] - o.r, w[c] - w[e] - w.r), hi = Math.max(o[c] + o[e] + o.r, w[c] + w[e] + w.r);
          o[c] = (lo + hi) / 2; o[e] = Math.min(10, Math.max(0, (hi - lo) / 2 - R2) + (w.cut ? 0.15 : 0));
        };
        if (w.cut) { grow('x', 'ex'); grow('y', 'ey'); grow('z', 'ez'); }
        o.r = Math.min(16, Math.max(o.r, w.r) * 1.05);
        o.amp = Math.max(o.amp, w.amp); o.type = w.type; o.born = w.born;
        o.halo = Math.max(o.halo, w.halo); o.glass = Math.max(o.glass, w.glass);
        this.refresh(); return o;
      }
    }
    if (w.cut) this.field.wounds = list.filter((o) => o.cut || baseSdf(w, o.x, o.y, o.z) > o.r * 0.5);
    const L = this.field.wounds;
    if (L.length >= MAX_WOUNDS) {
      // Drop the least significant: marks first, then the smallest cut, folding it into its neighbour.
      let k = L.findIndex((o) => !o.cut);
      if (k < 0) {
        if (!w.cut) return w;
        k = 0;
        for (let i = 1; i < L.length; i++) if (L[i].r + L[i].ex < L[k].r + L[k].ex) k = i;
        const o = L[k];
        let best: Wound | null = null, bd = 1e9;
        for (const q of L) if (q !== o && !q.section) { const d = Math.hypot(q.x - o.x, q.y - o.y, q.z - o.z); if (d < bd) { bd = d; best = q; } }
        if (best && bd < best.r + o.r + 2) best.r = Math.min(18, Math.max(best.r, (bd + best.r + o.r) / 2));
      }
      L.splice(k, 1);
    }
    L.push(w);
    this.refresh();
    return w;
  }

  // ------------------------------------------------------------ impacts
  hit(h: Hit) {
    if (this.state !== 'damaged') return;
    const { m, H } = this, fx = H.fx, look = h.look, now = H.now();
    this.lastHit = now; this.far = 0;
    if (h.byPlayer) this.byPlayer = true;
    const lp = m.local(h.p), ln = m.dirLocal(h.n.x, h.n.z).setY(h.n.y);
    const fab = FABRIC[m.fabric];
    const floorY = H.ground(h.p.x + h.n.x, h.p.z + h.n.z);
    const dust = fx.dustColor(this.dust, look);
    fx.trailColor.copy(dust);
    const pw = h.power;

    if (look.index === 4) fx.douse(h.p, 4 + pw * 0.2);

    // structural load
    const ratio = (pw * look.force * (h.explosive ? 1.1 : 1)) / m.lethal;
    const load = pw < 8 ? ratio ** 3 * 0.3 : ratio ** 3;
    this.damage += load;
    if (pw >= 12 || look.soot > 0.5) { if (load > 0.05 || this.look.index === 0) this.look = look; }
    if (look.soot > 0.5 && look.index !== 7) this.char = Math.min(0.8, this.char + load * 0.8 + 0.03);
    if (h.explosive) this.char = Math.min(0.8, this.char + 0.08);

    const glassR = pw < 4 ? 0 : (1.5 + pw * 0.32) * (m.fabric === 'glass' ? 1.5 : 1);
    const holeR = pw >= 11 ? clamp((0.9 + (pw - 11) * 0.14) * look.hole * (m.fabric === 'wood' ? 1.2 : 1), 0.8, 14) : 0;

    // immediate feedback
    const fxSize = clamp(0.5 + pw * 0.09, 0.5, 9);
    fx.burst(h.p, h.n, fxSize, 4 + pw * 0.4, dust, { floor: floorY, heat: look.index === 3 ? 0.6 : 0, alpha: 0.65 });
    fx.typed(look, h.p, h.n, fxSize, pw, floorY);
    if (h.explosive && pw >= 15) fx.explosion(h.p, clamp(pw * 0.16, 2.5, 14), h.n);
    const glow = look.glowAmt > 1 ? new THREE.Color(look.glow).multiplyScalar(look.glowAmt * (look.index === 3 ? 0.25 : 0.6)) : undefined;

    if (glassR > 0 && !h.roof && pw >= 6) {
      const n = fx.n((m.fabric === 'glass' ? 50 : 22) + pw * 2, h.p);
      fx.chunks.shatter(_v.copy(h.p).addScaledVector(h.n, 0.3), Math.min(n, 260), Math.min(glassR * 0.6, 8), h.n, 3 + pw * 0.15, m.fabric === 'glass' ? 0.2 : 0.12);
      if (pw >= 8) fx.sound(pw > 30 ? 'destruction.glass.large' : 'destruction.glass', h.p, 0.7, 0.4);
    }

    if (!H.canCollapse && this.damage >= 1) {
      this.damage = 1;
      if (!this.heavy) { this.heavy = true; this.heavyPending = true; }
    }

    if (this.damage >= 1 && H.canCollapse) {
      if (holeR > 0) this.carve(lp, ln, holeR, h, glassR);
      this.startCollapse(h, lp);
      return;
    }

    if (holeR <= 0) {
      const r = clamp(0.5 + pw * 0.12, 0.5, 2.5);
      this.addWound({ x: lp.x, y: lp.y, z: lp.z, r: r * 0.4, ex: 0, ey: 0, ez: 0, amp: 0.2, type: look.index, born: now, halo: r * 1.3, cut: false, glass: glassR });
      if (glassR > 0) this.ensureInterior(lp.y - glassR, lp.y + glassR);
      H.decals.forType(look, h.p, h.n, r * 1.5, this.id);
      fx.chunks.burst(m.fabric, _v.copy(h.p).addScaledVector(h.n, 0.15), fx.n(4 + pw, h.p), 0.2, h.n, 3 + pw * 0.4, 0.05 + pw * 0.006, this.face, this.core, { glow });
      fx.sound(m.fabric === 'wood' ? 'destruction.wood' : 'destruction.crack', h.p, 0.6);
      if (look.ignite >= 1 && pw >= 7 && R() < 0.35 * fab.burn) fx.ignite(h.p, h.n, 0.8, 12, this.id);
      this.notify(h.p, r);
      return;
    }

    if (!H.canCollapse) {
      this.punch(lp, holeR, h, glassR, glow);
      return;
    }

    // A heavy blow near a corner or the roofline shears a whole section away.
    const maxR = Math.max(2, Math.min(m.maxX - m.minX, m.maxZ - m.minZ) * 0.45);
    let sectioned = false;
    if (pw >= 28 && m.floors >= 3 && m.area > 150) sectioned = this.trySection(lp, ln, h, holeR);
    if (!sectioned) this.burst(this.carve(lp, ln, Math.min(holeR, Math.max(maxR, 3)), h, glassR), h, glow);
    else this.maybeIgnite(h, null);

    this.checkSupport(h, lp);
  }

  /** Debris, rubble, fire and events for a freshly opened hole. */
  private burst(w: Wound, h: Hit, glow: THREE.Color | undefined) {
    const { m, H } = this, fx = H.fx, look = h.look, pw = h.power, fab = FABRIC[m.fabric];
    const floorY = H.ground(h.p.x + h.n.x, h.p.z + h.n.z);
    const c = m.world(w.x, w.y, w.z), wr = woundSize(w);
    const out = _w.copy(h.n);
    if (h.dir && look.index !== 2) out.addScaledVector(h.dir, -0.3).normalize();
    const inward = look.index === 2;
    fx.chunks.burst(m.fabric, _v.copy(h.p).addScaledVector(h.n, inward ? 1.5 : 0.2), fx.n(14 + wr * 9, h.p), wr * 0.7,
      inward ? out.clone().negate() : out, 4 + pw * 0.22, clamp(0.12 + wr * 0.07, 0.12, 0.7), this.face, this.core, { char: look.soot * 0.4, glow });
    H.debris(h.p, fab.debris, Math.min(20, 6 + pw * 0.3), 5 + pw * 0.2, h.n);
    H.decals.removeWhere((d) => d.owner === this.id && d.pos.distanceTo(c) < wr);
    if (look.index === 5 || look.index === 4) H.decals.forType(look, h.p, h.n, wr * 2.4, this.id, 0.7);
    H.emitDestroyed('buildingPart', h.p, wr * 2, h.byPlayer);
    fx.shake(h.p, clamp(pw / 80, 0.1, 0.6), 0.4, 40 + pw);
    if (wr > 2.5 && R() < 0.5) H.spawnProp(_v.copy(h.p).addScaledVector(h.n, 1.5), clamp(wr * 0.25, 0.6, 1.4), _a.copy(h.n).multiplyScalar(5).setY(3));
    // spill at the foot of the wall
    if (!h.roof && wr > 1.2 && h.p.y - floorY < 60) this.spill(h.p, h.n, wr, wr * wr * 3, look);
    this.maybeIgnite(h, w);
    this.notify(c, wr);
    fx.chunks.wake(c, wr + 2);
  }

  // ------------------------------------------------------------ holes in standing buildings
  private holes: Holes | null = null;
  private lastGrow = -9;
  private lastGrowPower = 0;
  /** True once the building has taken the damage that would have brought it down. */
  heavy = false;
  private heavyPending = false;
  get holeCount() { return this.field.wounds.reduce((n, w) => n + (w.cut ? 1 : 0), 0); }

  holeAnchor(lp: THREE.Vector3) {
    const h = this.holes?.near(lp.x, lp.y, lp.z, 1);
    return h ? this.holes!.anchor(h) : null;
  }

  /** Open, widen or add holes within the limits that keep the building plausibly standing. */
  private punch(lp: THREE.Vector3, holeR: number, h: Hit, glassR: number, glow: THREE.Color | undefined) {
    const { m, H } = this, fx = H.fx, now = H.now(), look = h.look;
    const holes = (this.holes ??= new Holes(m, (r, y, roof, k) => this.shape(r, y, roof, k)));
    const size = holeRadius(holeR);
    const style = (r: number) => ({ type: look.index, born: now, glass: glassR, halo: clamp(r * (look.soot > 0.5 || look.index === 4 ? 2.0 : 1.0), 1.5, 14) * (h.explosive ? 1.3 : 1) });
    // Beams and multi-part blows land many impacts at once; let them widen holes at a readable pace.
    const mayGrow = now - this.lastGrow > 0.3 || h.power > this.lastGrowPower * 1.3;
    const res = holes.strike(lp.x, lp.y, lp.z, h.roof, size, style(size), mayGrow);
    if (!res) {
      // Nothing more gives way here: chips, dust and surface damage only.
      const r = clamp(1 + h.power * 0.04, 1, 4);
      if (!holes.near(lp.x, lp.y, lp.z, 0)) {
        this.addWound({ x: lp.x, y: lp.y, z: lp.z, r: r * 0.4, ex: 0, ey: 0, ez: 0, amp: 0.2, type: look.index, born: now, halo: r * 1.3, cut: false, glass: glassR });
        if (glassR > 0) this.ensureInterior(lp.y - glassR, lp.y + glassR);
      }
      fx.chunks.burst(m.fabric, _v.copy(h.p).addScaledVector(h.n, 0.2), fx.n(8 + h.power * 0.3, h.p), r * 0.5, h.n, 4 + h.power * 0.15, 0.12, this.face, this.core, { char: look.soot * 0.4, glow });
      fx.sound(m.fabric === 'wood' ? 'destruction.wood' : 'destruction.crack', h.p, 0.7);
      fx.shake(h.p, clamp(h.power / 120, 0.1, 0.4), 0.3, 40 + h.power);
      this.maybeIgnite(h, holes.near(lp.x, lp.y, lp.z, 1.5)?.w ?? null);
      this.notify(h.p, r);
      return;
    }
    this.lastGrow = now; this.lastGrowPower = h.power;
    const opened = [res.hole];
    // The heaviest blows break open more of the wall around the main hole.
    if (!res.grew && h.power >= 55) {
      for (let i = 0; i < (h.power >= 80 ? 2 : 1); i++) {
        const s = size * rr(0.45, 0.65), o = holes.beside(res.hole, s, style(s), size * 0.3);
        if (o) opened.push(o);
      }
    }
    for (const o of opened) {
      if (!this.field.wounds.includes(o.w)) this.addHole(o.w);
      this.ensureInterior(o.w.y - o.w.r - o.w.ey - glassR, o.w.y + o.w.r + o.w.ey + glassR);
    }
    this.refresh();
    const at = (o: Hole): Hit => {
      const [x, y, z, nx, ny, nz] = holes.anchor(o);
      return { ...h, p: m.world(x, y, z), n: m.dirWorld(nx, nz).setY(ny).normalize(), roof: o.roof };
    };
    const main = at(res.hole);
    this.burst(res.hole.w, main.p.distanceTo(h.p) < 2.5 ? h : main, glow);
    for (const o of opened.slice(1)) {
      const q = at(o), wr = woundSize(o.w);
      fx.burst(q.p, q.n, wr, 6, fx.dustColor(this.dust, look), { alpha: 0.6 });
      fx.chunks.burst(m.fabric, q.p, fx.n(10 + wr * 6, q.p), wr * 0.7, q.n, 4 + h.power * 0.15, clamp(0.12 + wr * 0.07, 0.12, 0.6), this.face, this.core, { char: look.soot * 0.4, glow });
      H.decals.removeWhere((d) => d.owner === this.id && d.pos.distanceTo(q.p) < wr);
      this.notify(q.p, wr);
    }
  }

  private addHole(w: Wound) {
    const L = (this.field.wounds = this.field.wounds.filter((o) => o.cut || baseSdf(w, o.x, o.y, o.z) > o.r * 0.5));
    if (L.length >= MAX_WOUNDS) { const k = L.findIndex((o) => !o.cut); if (k >= 0) L.splice(k, 1); }
    L.push(w);
  }

  private notify(p: THREE.Vector3, radius: number) {
    this.emitted = true;
    const heavy = this.heavyPending;
    this.heavyPending = false;
    this.H.ctx.events.emitAny('building:damaged', { id: this.id, collapsed: false, point: p.clone(), radius, damage: Math.min(1, this.damage), top: this.field.top < 1e4 ? this.field.top + this.m.oy : undefined,
      heavy, byPlayer: this.byPlayer, size: Math.max(this.m.height, this.m.radius) });
    if (heavy) this.H.fx.sound('destruction.collapse.small', p, 1, 0.8);
  }

  private maybeIgnite(h: Hit, w: Wound | null) {
    const fab = FABRIC[this.m.fabric];
    const chance = (h.look.ignite + (h.explosive ? 0.55 : 0)) * (h.look.ignite >= 1 ? 1.5 : fab.burn);
    if (chance <= 0 || R() > chance * (h.power >= 15 ? 1 : 0.5)) return;
    this.burning = true;
    const r = w ? woundSize(w) : 4;
    if (w && !h.roof) {
      const m = this.m, ln = m.dirLocal(h.n.x, h.n.z);
      let lit = 0; const o0 = m.local(h.p);
      for (let f = m.floorAt(w.y - w.ey - w.r); f < m.floors && lit < (h.power > 40 ? 3 : 2); f++) {
        const y = m.levels[f];
        if (y > w.y + w.ey + w.r * 0.6) break;
        for (let k = 0; k < 6; k++) {
          const o = rr(-0.6, 0.6) * r, d = 0.3;
          const x = o0.x - ln.z * o - ln.x * d, z = o0.z + ln.x * o - ln.z * d;
          if (this.field.sdf(x + ln.x * d, y + 1.5, z + ln.z * d, false, false) > -0.3) continue;
          const fire = this.H.fx.ignite(m.world(x, y + 0.05, z), h.n, clamp(r * 0.5, 1.2, 3.2), rr(25, 45) + h.power * 0.4, this.id, m.levels[f + 1] - y - SLAB);
          // One fire per opening feeds the tongues; the rest burn inside.
          if (fire.owner === this.id) fire.lips = lit ? (fire.lips ?? []) : this.lips(fire.pos, h.n, r);
          lit++; break;
        }
      }
      if (lit) return;
    }
    const n = h.power > 45 ? 3 : 1;
    for (let i = 0; i < n; i++) {
      const lp = this.m.local(h.p);
      if (i > 0) { const ln = this.m.dirLocal(h.n.x, h.n.z); const o = rr(-1.5, 1.5) * r; lp.x += -ln.z * o; lp.z += ln.x * o; lp.y = clamp(lp.y + rr(-1, 1.5) * r, 1, this.m.height - 2); }
      let p: THREE.Vector3;
      if (h.roof) p = this.m.world(lp.x, lp.y - 0.5, lp.z);
      else {
        const f = this.m.floorAt(lp.y - r * 0.4);
        const ln = this.m.dirLocal(h.n.x, h.n.z);
        const nr = nearest(this.m.tierAt(lp.y).ring, lp.x, lp.z);
        p = this.m.world(nr.x + ln.x * 0.6, this.m.levels[f] + 0.1, nr.z + ln.z * 0.6);
      }
      this.H.fx.ignite(p, h.roof ? UP : h.n, clamp(r * 0.6, 1, 4.5), rr(25, 45) + h.power * 0.4, this.id);
    }
  }

  /** Points along the top edge of the opening around a fire, where flames escape. */
  private lips(p: THREE.Vector3, n: THREE.Vector3, r: number): [number, number][] {
    const out: [number, number][] = [];
    const N = clamp(Math.round(r * 1.2), 3, 6);
    for (let i = 0; i < N; i++) {
      const u = ((i + rr(0.2, 0.8)) / N - 0.5) * r * 1.8;
      const l = this.m.local(_v.set(p.x - n.z * u + n.x * 0.3, p.y, p.z + n.x * u + n.z * 0.3));
      // Highest open point in this column, so stray chips in the edge don't count.
      let top = -1, open = 0;
      for (let y = 0.3; y < 18; y += 0.25) if (this.field.sdf(l.x, l.y + y, l.z) < 0) { top = y; open++; }
      if (open > 5) out.push([u, top]);
    }
    return out;
  }

  /** Stretch a breach irregularly; larger ones tear out whole bays between floor lines. `k` holds four draws in 0..1. */
  private shape(r: number, y: number, roof: boolean, k: [number, number, number, number]) {
    const m = this.m, mix = (a: number, b: number, t: number) => a + (b - a) * t;
    let along = r * mix(0.15, 0.6, k[0]), tall = r * mix(0, 0.35, k[1]), cy = y, rad = r * 0.8, deep = 0;
    if (!roof && r > 2.6) {
      const f0 = m.floorAt(y - r * mix(0.4, 0.9, k[2])), f1 = m.floorAt(y + r * mix(0.4, 1.0, k[3]));
      const y0 = m.levels[f0] + 0.3, y1 = m.levels[f1 + 1] - 0.5;
      rad = clamp(r * 0.6, 1.5, 3.5);
      cy = (y0 + y1) / 2; tall = Math.max(0, ((y1 - y0) / 2) * 0.85 - rad);
      along = Math.max(0.2, r * mix(0.75, 1.15, k[0]) - rad); deep = Math.max(0, r * 0.5 - rad);
    }
    return { along, tall, cy, rad, deep };
  }

  private carve(lp: THREE.Vector3, ln: THREE.Vector3, r: number, h: Hit, glassR: number) {
    const depthIn = r * 0.35;
    const { along, tall, cy, rad, deep } = this.shape(r, lp.y - ln.y * depthIn, h.roof, [R(), R(), R(), R()]);
    const ax = Math.abs(ln.x), az = Math.abs(ln.z);
    const w: Wound = {
      x: lp.x - ln.x * depthIn, y: cy, z: lp.z - ln.z * depthIn, r: rad,
      ex: h.roof ? along : az * along + ax * deep, ey: h.roof ? 0 : tall, ez: h.roof ? 0 : ax * along + az * deep,
      amp: clamp(Math.min(r * 0.4, rad * 0.75), 0.35, 2.6), type: h.look.index, born: this.H.now(), halo: clamp(r * (h.look.soot > 0.5 || h.look.index === 4 ? 2.0 : 1.0), 1.5, 14), cut: true, glass: glassR,
    };
    if (h.explosive) w.halo *= 1.3;
    const out = this.addWound(w);
    this.ensureInterior(out.y - out.r - out.ey - glassR, out.y + out.r + out.ey + glassR);
    this.load(out, 1);
    return out;
  }

  private cellPos(i: number, j: number): [number, number] {
    const m = this.m;
    return [m.minX + ((i + 0.5) / this.gx) * (m.maxX - m.minX), m.minZ + ((j + 0.5) / this.gz) * (m.maxZ - m.minZ)];
  }
  private load(w: Wound, k: number) {
    const m = this.m, ext = w.r + w.ey;
    const f0 = m.floorAt(w.y - ext), f1 = m.floorAt(w.y + ext);
    for (let f = f0; f <= f1; f++) {
      const y = (m.levels[f] + m.levels[f + 1]) / 2;
      for (let j = 0; j < this.gz; j++) for (let i = 0; i < this.gx; i++) {
        const c = j * this.gx + i; if (!this.valid[c]) continue;
        const [x, z] = this.cellPos(i, j);
        const d = baseSdf(w, x, y, z);
        const idx = f * this.gx * this.gz + c;
        this.cells[idx] = Math.max(0, this.cells[idx] - k * clamp(0.6 - d / (this.cs * 0.7), 0, 1));
      }
    }
  }
  private floorLoss(f: number) {
    const n = this.gx * this.gz; let s = 0;
    for (let c = 0; c < n; c++) if (this.valid[c]) s += 1 - this.cells[f * n + c];
    return s / this.perFloor;
  }

  private checkSupport(h: Hit, lp: THREE.Vector3) {
    const m = this.m;
    const top = m.floorAt(Math.min(this.field.top, m.height) - 0.1);
    for (let f = 0; f <= top; f++) {
      if (this.floorLoss(f) > 0.42) {
        const mode: CollapseMode = m.height < 14 ? 'crumble' : f > 0 && top - f >= 3 && h.power < 60 ? 'progressive' : this.pickMode(h, f);
        this.startCollapse(h, lp, mode, f);
        return;
      }
    }
    // Local overhang: a stack of cells with nothing beneath breaks away.
    const f = m.floorAt(lp.y);
    if (f >= top || this.damage < 0.3 || this.H.activePieces() >= this.H.B.pieces) return;
    const n = this.gx * this.gz;
    let cnt = 0, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let j = 0; j < this.gz; j++) for (let i = 0; i < this.gx; i++) {
      const c = j * this.gx + i;
      if (!this.valid[c] || this.cells[f * n + c] > 0.15 || this.cells[(f + 1) * n + c] < 0.5) continue;
      const [x, z] = this.cellPos(i, j);
      if (Math.hypot(x - lp.x, z - lp.z) > 14) continue;
      cnt++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
    if (cnt >= Math.max(2, Math.ceil(this.perFloor * 0.12)) || (cnt >= 1 && this.perFloor <= 4 && h.power > 25)) {
      const span = Math.min(top - f, 2 + Math.floor(R() * 4));
      const y0 = m.levels[f + 1] - 0.5, y1 = f + span >= top ? m.height + 30 : m.levels[f + 1 + span];
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      // extend outward past the facade
      const ol = Math.hypot(cx, cz) || 1;
      this.breakOff(cx + (cx / ol) * 2, (y0 + Math.min(y1, m.height + 4)) / 2, cz + (cz / ol) * 2,
        (x1 - x0) / 2 + this.cs * 0.5 + 1, (Math.min(y1, m.height + 4) - y0) / 2, (z1 - z0) / 2 + this.cs * 0.5 + 1, h);
    }
  }

  private trySection(lp: THREE.Vector3, ln: THREE.Vector3, h: Hit, r: number) {
    const m = this.m;
    if (this.H.activePieces() >= this.H.B.pieces) return false;
    const t = m.tierAt(lp.y);
    // distance to the nearest convex corner
    let best = 1e9, cx = 0, cz = 0;
    const ring = t.ring;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[(i + ring.length - 1) % ring.length], b = ring[i], c = ring[(i + 1) % ring.length];
      const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (cross >= 0) continue;
      const d = Math.hypot(b[0] - lp.x, b[1] - lp.z);
      if (d < best) { best = d; cx = b[0]; cz = b[1]; }
    }
    const roof = Math.min(t.y1, this.field.top);
    const size = clamp(r * 1.25, 4, 16);
    const nearTop = roof - lp.y < size * 1.3;
    const nearCorner = best < size * 1.2;
    if (!nearTop && !nearCorner) return false;
    if (!nearTop && h.power < 38) return false;
    const f0 = m.floorAt(Math.max(m.bottom + (nearCorner && !nearTop ? m.fh : 0), lp.y - size * 0.7));
    if (f0 === 0 && m.floors > 3 && !nearTop) return false;
    const y0 = m.levels[Math.max(f0, m.floors > 2 ? 1 : 0)];
    const y1 = nearTop ? roof + size : Math.min(roof + 6, m.levels[Math.min(m.floors, m.floorAt(lp.y + size) + 1)]);
    let x = lp.x, z = lp.z;
    if (nearCorner) { x = cx + (lp.x - cx) * 0.3; z = cz + (lp.z - cz) * 0.3; }
    else if (!h.roof) { x -= ln.x * size * 0.2; z -= ln.z * size * 0.2; }
    const half = Math.min(size * 0.75, Math.max(3, Math.min(m.maxX - m.minX, m.maxZ - m.minZ) * 0.4));
    this.breakOff(x, (y0 + y1) / 2, z, half, (y1 - y0) / 2, half, h);
    return true;
  }

  /** Detach a box-shaped section and let it fall. */
  breakOff(x: number, y: number, z: number, ex: number, ey: number, ez: number, h: Hit) {
    if (!this.H.canCollapse) return;
    const m = this.m, H = this.H;
    // Generous rounding keeps the break from reading as a sawn box.
    const rnd = clamp(Math.min(ex, ey, ez) * 0.95, 1.2, 9);
    const w: Wound = { x, y, z, r: rnd, ex: Math.max(0.3, ex - rnd), ey: Math.max(0.3, ey - rnd), ez: Math.max(0.3, ez - rnd), amp: clamp(Math.min(ex, ey, ez) * 0.55, 1, 3.6),
      type: h.look.index, born: H.now(), halo: 3 + (h.look.soot > 0.5 ? 4 : 0), cut: true, glass: 6 + h.power * 0.2, section: true };
    this.ensureInterior(y - ey - 8, y + ey + 8);
    // centre of the part actually inside the building
    const c = new THREE.Vector3(); let n = 0;
    const t = m.tierAt(clamp(y, m.bottom, m.height - 0.1));
    const yTop = Math.min(y + ey, m.height, this.field.top);
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) {
      const px = x + (i / 2) * ex * 0.9, pz = z + (j / 2) * ez * 0.9;
      if (inRing(t.ring, px, pz)) { c.x += px; c.z += pz; n++; }
    }
    if (n === 0 || yTop - (y - ey) < 1.5) { this.carve(new THREE.Vector3(x, y, z), new THREE.Vector3(), Math.min(ex, 8), h, w.glass); return; }
    c.multiplyScalar(1 / n); c.y = (y - ey + yTop) / 2;

    const u = this.cloneUniforms();
    u.set(this.field);
    u.u.dxKeepA.value.set(w.x, w.y, w.z, w.r); u.u.dxKeepB.value.set(w.ex, w.ey, w.ez, w.amp);
    const half = Math.max(1, (yTop - (y - ey)) / 2);
    const piece = this.makePiece(u, c, half, Math.max(ex, ez, half), y - ey, yTop);
    const out = m.dirWorld(c.x, c.z).normalize();
    if (out.lengthSq() < 0.1) out.copy(h.n).setY(0).normalize();
    piece.vel.copy(out).multiplyScalar(rr(4, 6) + h.power * 0.06); piece.vel.y = rr(0, 2);
    piece.spin.crossVectors(UP, out).multiplyScalar(rr(0.35, 0.7));
    piece.delay = 0.25;
    const ext = Math.min(ex, ez) * 0.5;
    piece.probes = [new THREE.Vector3(0, -half, 0), new THREE.Vector3(ext, -half, ext), new THREE.Vector3(-ext, -half, -ext), new THREE.Vector3(ext, -half, -ext), new THREE.Vector3(-ext, -half, ext)];

    this.addWound(w);
    this.load(w, 1.5);
    const wc = m.world(c.x, c.y, c.z);
    const dust = H.fx.dustColor(this.dust, h.look);
    H.fx.burst(wc, out, clamp(piece.size * 0.5, 2, 6), 12, dust, { speed: 6, life: 4 });
    H.fx.chunks.burst(m.fabric, wc, H.fx.n(40, wc), piece.size * 0.6, out, 6, 0.5, this.face, this.core, { char: this.char });
    H.decals.removeWhere((d) => d.owner === this.id && baseSdf(w, ...this.l3(d.pos)) < d.size * 0.5);
    H.fx.dropOwner(this.id, (f) => baseSdf(w, ...this.l3(f.pos)) < 1);
    H.emitDestroyed('buildingPart', wc, Math.max(13, piece.size * 2), h.byPlayer);
    H.fx.shake(wc, 0.5, 0.8, 120);
    this.notify(wc, Math.max(ex, ey, ez));
  }
  private l3(p: THREE.Vector3): [number, number, number] { return [this.m.lx(p.x, p.z), p.y - this.m.oy, this.m.lz(p.x, p.z)]; }

  private cloneUniforms() {
    const u = new FieldUniforms(), s = this.shell.u.u;
    u.u.dxGrid.value.copy(s.dxGrid.value); u.u.dxCore.value.copy(s.dxCore.value); u.u.dxInner.value.copy(s.dxInner.value);
    u.u.dxMisc.value.copy(s.dxMisc.value); u.u.dxClip.value.w = s.dxClip.value.w;
    s.dxFace.value.forEach((f, i) => u.u.dxFace.value[i].copy(f));
    return u;
  }

  private makePiece(u: FieldUniforms, c: THREE.Vector3, half: number, size: number, y0: number, y1: number, withBreach = false): Piece {
    const shell = new Shell(this.src, u, this.H.sh, this.H.B.shadows);
    for (const g of this.inner.values()) if (this.m.levels[g.f1] > y0 - 2 && this.m.levels[g.f0] < y1 + 2) shell.addInner(g.g);
    if (withBreach && this.breach) shell.addBreach(this.breach.geometry);
    shell.group.position.copy(c).negate();
    const pivot = new THREE.Group();
    pivot.add(shell.group);
    this.m.world(c.x, c.y, c.z, pivot.position);
    pivot.quaternion.setFromRotationMatrix(this.m.toWorld);
    this.H.root.add(pivot);
    pivot.updateMatrixWorld(true);
    const p: Piece = { pivot, shell, vel: new THREE.Vector3(), spin: new THREE.Vector3(), half, age: 0, size, delay: 0, probes: [], center: c.clone(), trail: 0, big: false, landed: false };
    this.pieces.push(p);
    return p;
  }

  private spills: { x: number; z: number; vol: number; pile: Pile }[] = [];
  /** Heap debris against the foot of a wall, growing any heap already there. */
  private spill(p: THREE.Vector3, n: THREE.Vector3, width: number, vol: number, look: TypeLook = this.look) {
    const nl = Math.hypot(n.x, n.z);
    if (nl < 0.3) return;
    const nx = n.x / nl, nz = n.z / nl;
    // anchor on the outer wall at ground level
    const m = this.m, nr = nearest(m.ring, m.lx(p.x, p.z), m.lz(p.x, p.z));
    let x = m.wx(nr.x, nr.z), z = m.wz(nr.x, nr.z);
    const old = this.spills.find((s) => Math.hypot(s.x - x, s.z - z) < 5 + Math.cbrt(s.vol));
    let from = 0.2;
    if (!this.H.canCollapse) {
      // Repeated blows on the same spot stop adding to a heap that already suits the building.
      const most = clamp(m.volume * 0.03, 12, 400);
      if (old && old.vol >= most && this.piles.includes(old.pile)) return;
      vol = Math.min(vol, most - (old?.vol ?? 0));
      if (vol <= 0) vol = most;
      width = Math.min(width, Math.cbrt(most) * 1.2);
    }
    if (old) {
      vol += old.vol; x = (x + old.x) / 2; z = (z + old.z) / 2; from = 0.6;
      if (this.piles.includes(old.pile)) this.H.removePile(old.pile);
      this.spills.splice(this.spills.indexOf(old), 1);
    }
    const k = Math.cbrt(vol);
    const height = clamp(k * 0.55, 0.7, 5), hx = clamp(Math.max(width * 0.9, k * 1.1), 1.8, 14), hz = clamp(k * 0.6, 1.2, 7);
    // local +z points away from the wall
    const pile = this.pile({ cx: x + nx * hz, cz: z + nz * hz, c: nz, s: -nx, ring: null, hx, hz, height, spill: hz * 0.9 + 1, stumps: false, talus: true,
      char: look.soot * 0.25, glow: look.glowAmt > 1 && look.index !== 3 ? new THREE.Color(look.glow).multiplyScalar(look.glowAmt * 0.3) : null, frost: look.index === 4 }, from);
    if (pile) this.spills.push({ x, z, vol, pile });
  }

  private pile(s: Partial<PileSpec> & Pick<PileSpec, 'cx' | 'cz' | 'c' | 's' | 'ring' | 'hx' | 'hz' | 'height' | 'spill' | 'stumps'>, grow = 0) {
    // Merge small spills that land on an existing heap.
    if (!s.ring && !s.talus && this.piles.some((p) => Math.hypot(p.patch.cx - s.cx, p.patch.cz - s.cz) < Math.max(p.patch.hx, s.hx) * 0.8)) return null;
    const hot = this.look.glowAmt > 1;
    const p = this.H.addPile({
      fabric: this.m.fabric, face: this.face, core: this.core, char: this.char, frost: this.look.index === 4,
      glow: hot ? new THREE.Color(this.look.glow).multiplyScalar(this.look.glowAmt * 0.5) : this.burning ? new THREE.Color(1.6, 0.5, 0.1) : null,
      seed: (this.id * 31 + this.piles.length * 7 + 1) | 0, ...s,
    }, this.id, grow);
    this.piles.push(p);
    return p;
  }

  // ------------------------------------------------------------ collapse
  private pickMode(h: Hit, f: number): CollapseMode {
    const m = this.m;
    const width = Math.min(m.maxX - m.minX, m.maxZ - m.minZ);
    const above = m.height - m.levels[f];
    if (m.height < 16 || m.floors < 4) return 'crumble';
    const slender = above / Math.max(width, 5);
    if (h.look.index === 2) return 'pancake'; // force and gravity pull straight down
    if (slender > 1.8 && above > 30) return (h.dir || h.power >= 70) && R() < 0.75 ? 'topple' : 'pancake';
    if (h.power < 55 && m.floors - f > 4) return 'progressive';
    return 'pancake';
  }

  startCollapse(h: Hit, lp: THREE.Vector3, mode?: CollapseMode, floor?: number) {
    if (this.state !== 'damaged' || !this.H.canCollapse) return;
    const { m, H } = this;
    this.state = 'collapsing';
    this.damage = 1;
    if (h.look.index !== 0) this.look = h.look;
    if (h.look.ignite >= 1 || (h.explosive && R() < 0.7) || R() < h.look.ignite * 0.5) this.burning = true;
    if (h.look.soot > 0.5) this.char = Math.max(this.char, 0.5);

    const standing = Math.min(m.height, this.field.top);
    let f = floor ?? m.floorAt(lp.y);
    mode ??= this.pickMode(h, Math.min(f, Math.floor(m.floors * 0.4)));
    if (floor === undefined) {
      // A single overwhelming blow fails the structure low down.
      if (mode === 'topple') f = clamp(f, Math.floor(m.floors * 0.12), Math.floor(m.floors * 0.4));
      else if (mode === 'pancake') f = f > m.floors * 0.5 && h.power < m.lethal * 1.3 ? Math.floor(f * 0.8) : Math.min(f, 1);
      else if (mode === 'crumble') f = 0;
    }
    if (mode === 'crumble' || (mode !== 'progressive' && m.levels[f] - m.bottom < 6)) f = mode === 'topple' ? f : 0;
    if (H.activeCollapses() >= H.B.collapses && mode === 'topple') mode = 'pancake';
    const y0 = f === 0 ? m.bottom : m.levels[f];

    // direction of fall
    const dir = new THREE.Vector3();
    if (h.dir && Math.hypot(h.dir.x, h.dir.z) > 0.3) dir.set(h.dir.x, 0, h.dir.z).normalize();
    else { m.dirWorld(lp.x, lp.z, dir); if (dir.lengthSq() < 1) dir.set(1, 0, 0); dir.normalize(); }
    // Towers hinge about a face of their frame.
    const ld = m.dirLocal(dir.x, dir.z);
    if (Math.abs(ld.x) > Math.abs(ld.z)) ld.set(Math.sign(ld.x) || 1, 0, 0); else ld.set(0, 0, Math.sign(ld.z) || 1);
    m.dirWorld(ld.x, ld.z, dir);

    const C: Collapse = { mode, t: 0, y0, f0: f, upper: null, drop: 0, vel: 0, angle: 0, angVel: 0, axis: new THREE.Vector3().crossVectors(UP, dir).normalize(), dir,
      hinge: new THREE.Vector3(), parts: [], emit: 0, split: false, pile: null, hold: 0, steps: 0, done: false, len: standing - y0 };
    this.collapse = C;

    const base = m.world(0, y0, 0);
    H.ctx.events.emitAny('building:damaged', { id: this.id, collapsed: true, point: base.clone(), radius: m.radius, damage: 1, mode, top: f === 0 ? m.oy + m.bottom : m.oy + y0 });
    this.emitted = true;
    H.emitDestroyed(f === 0 || y0 < m.height * 0.5 ? 'building' : 'buildingPart', m.world(0, y0 + C.len / 2, 0), Math.max(C.len, m.radius), this.byPlayer);
    H.decals.removeOwner(this.id);
    H.fx.dropOwner(this.id, (q) => q.pos.y > m.oy + y0 - 1);
    try { H.ctx.city?.alarm?.(base, 60 + m.height); } catch { /* optional */ }

    const far = base.distanceTo(H.fx.camPos) > H.B.fxRange * 1.6;
    this.field.topAmp = clamp(m.radius * 0.12, 1, 3.5);

    if (f > 0) this.ensureInterior(y0 - m.fh * 2, y0 + m.fh * (mode === 'progressive' ? 6 : 3));
    if (!far && mode !== 'crumble') {
      // a few storeys of interior so the broken ends aren't hollow
      if (mode === 'topple') for (let k = 1; k < 4; k++) { const yy = y0 + (C.len * k) / 4; this.ensureInterior(yy - 2, yy + 2); }
    }

    const u = this.cloneUniforms();
    const prevTop = this.field.top;
    u.set(this.field);
    u.u.dxClip.value.z = this.field.topAmp;
    this.field.top = f === 0 ? -1e4 : y0 + 0.6;
    if (f > 0) { this.refresh(); this.rebuildBreach(); } else { this.shell.group.visible = false; this.breachDirty = false; }

    const width = Math.max(m.maxX - m.minX, m.maxZ - m.minZ);
    const pileH = clamp(1 + Math.cbrt(m.volume * (C.len / m.height)) * 0.16 + C.len * 0.03, 1.2, 14);
    const mkPile = (grow: number) => {
      if (f > 0) return null;
      const cx = (m.minX + m.maxX) / 2, cz = (m.minZ + m.maxZ) / 2;
      return this.pile({ cx: m.wx(cx, cz), cz: m.wz(cx, cz), c: m.c, s: m.s, ring: m.ring.map(([x, z]) => [x - cx, z - cz] as [number, number]),
        hx: (m.maxX - m.minX) / 2, hz: (m.maxZ - m.minZ) / 2, height: mode === 'topple' ? pileH * 0.6 : pileH, spill: clamp(pileH * 1.6 + 2, 3, 18), stumps: mode !== 'topple' }, grow);
    };

    if (far) {
      C.pile = mkPile(1); C.done = true; this.finishCollapse(); return;
    }

    const dust = H.fx.dustColor(this.dust, this.look);
    H.fx.trailColor.copy(dust);
    H.fx.shake(base, clamp(0.4 + m.height / 100, 0.4, 1), 2.5 + C.len / 40, 150 + m.height * 3);

    if (mode === 'crumble') {
      // Split into a handful of chunks that drop and burst.
      const nx = clamp(Math.round((m.maxX - m.minX) / 7), 1, 3), nz = clamp(Math.round((m.maxZ - m.minZ) / 7), 1, 2);
      const sx = (m.maxX - m.minX) / nx, sz = (m.maxZ - m.minZ) / nz;
      const budget = Math.max(1, H.B.pieces - H.activePieces() + 2);
      let made = 0;
      for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
        if (made++ >= budget) break;
        const pu = this.cloneUniforms(); pu.set(this.field); pu.u.dxClip.value.y = prevTop;
        const cx = m.minX + (i + 0.5) * sx, cz = m.minZ + (j + 0.5) * sz;
        const ex = sx / 2 + (nx === 1 ? 20 : 0), ez = sz / 2 + (nz === 1 ? 20 : 0);
        // outer cells reach past the footprint to keep eaves
        const x0 = i === 0 ? cx - ex - 10 : cx - ex, x1 = i === nx - 1 ? cx + ex + 10 : cx + ex, z0 = j === 0 ? cz - ez - 10 : cz - ez, z1 = j === nz - 1 ? cz + ez + 10 : cz + ez;
        pu.u.dxKeepA.value.set((x0 + x1) / 2, m.height / 2, (z0 + z1) / 2, 0.01);
        pu.u.dxKeepB.value.set((x1 - x0) / 2, m.height + 40, (z1 - z0) / 2, 1.0);
        const pc = this.makePiece(pu, new THREE.Vector3(cx, m.bottom + C.len / 2, cz), C.len / 2, Math.max(sx, sz, C.len) * 0.6, 0, m.height);
        const o = m.dirWorld(cx, cz).normalize();
        pc.vel.copy(o).multiplyScalar(rr(1, 3)).addScaledVector(dir, 2 + h.power * 0.06); pc.vel.y = rr(1, 3) + h.power * 0.04;
        pc.spin.set(rr(-1, 1), rr(-0.5, 0.5), rr(-1, 1)).multiplyScalar(0.8);
        pc.delay = rr(0.05, 0.4); pc.half = C.len * 0.32;
        pc.probes = [new THREE.Vector3(0, -pc.half, 0)];
      }
      C.pile = mkPile(0.01);
      H.fx.surge(m.world(0, m.bottom, 0), m.radius * 0.6, 26, 8 + width * 0.4, clamp(width * 0.35, 3, 9), dust, 7);
      H.fx.plume(m.world(0, m.bottom, 0), m.radius * 0.5, m.height * 0.6, 12, clamp(width * 0.35, 3, 9), dust, 8);
      H.fx.chunks.burst(m.fabric, m.world(0, m.height / 2, 0), H.fx.n(70, base), Math.min(m.radius, 10) * 0.7, dir, 8 + h.power * 0.1, 0.45, this.face, this.core, { char: this.char, jitter: 1.2 });
      return;
    }

    // upper mass
    let c: THREE.Vector3;
    if (mode === 'topple') {
      const t = m.tierAt(y0 + 1);
      let reach = 0;
      for (const [x, z] of t.ring) reach = Math.max(reach, x * ld.x + z * ld.z);
      c = new THREE.Vector3(ld.x * reach * 0.8, y0, ld.z * reach * 0.8);
    } else c = new THREE.Vector3(0, y0, 0);
    C.hinge.copy(c);
    const pc = this.makePiece(u, c, C.len / 2, Math.max(C.len, width) / 2, y0, m.height + 40);
    const lo = f === 0 ? -1e5 : y0 + 0.6;
    pc.shell.setClip(lo, prevTop);
    pc.big = true; pc.landed = true; // driven by the collapse
    C.upper = pc;
    if (mode !== 'topple') {
      // Fracture the falling mass into blocks that sink and lean independently.
      const W = m.maxX - m.minX, D = m.maxZ - m.minZ;
      const room = H.B.pieces - H.activePieces();
      const nx = room >= 1 && W > 14 ? 2 : 1, nz = room >= 3 && D > 18 ? 2 : 1;
      const sx = m.minX + W * rr(0.38, 0.62), sz = m.minZ + D * rr(0.38, 0.62), BIG = 400;
      for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
        const x0 = i === 0 ? -BIG : sx, x1 = i === nx - 1 ? BIG : sx, z0 = j === 0 ? -BIG : sz, z1 = j === nz - 1 ? BIG : sz;
        let part = pc;
        if (i + j > 0) {
          const pu = this.cloneUniforms(); const keep = this.field.top; this.field.top = prevTop; pu.set(this.field); this.field.top = keep;
          part = this.makePiece(pu, c, C.len / 2, pc.size, y0, m.height + 40);
          part.shell.setClip(lo, prevTop); part.big = part.landed = true;
        }
        if (nx * nz > 1) { part.shell.u.u.dxKeepA.value.set((x0 + x1) / 2, 0, (z0 + z1) / 2, 0.01); part.shell.u.u.dxKeepB.value.set((x1 - x0) / 2, 2000, (z1 - z0) / 2, this.field.topAmp); }
        const bx = ((Math.max(x0, m.minX) + Math.min(x1, m.maxX)) / 2), bz = ((Math.max(z0, m.minZ) + Math.min(z1, m.maxZ)) / 2);
        const out = m.dirWorld(bx - (m.minX + m.maxX) / 2, bz - (m.minZ + m.maxZ) / 2);
        if (out.lengthSq() < 0.5) out.copy(dir); out.normalize();
        C.parts.push({ p: part, rate: i + j === 0 ? 1 : rr(0.82, 1.12), drop: 0, out, axis: new THREE.Vector3().crossVectors(UP, out).normalize(), tilt: rr(0.03, 0.11) * (R() < 0.3 ? -0.6 : 1) });
      }
    }
    C.pile = mkPile(0.01);
    C.angVel = 0.04;
    C.hold = mode === 'progressive' ? 0.3 : 0.5;
    // initial blast of dust and glass at the failure line
    this.ringBurst(y0 + 1.5, 1.4, dust);
    if (mode !== 'topple' && y0 - m.bottom < 25) H.fx.channel(m.world(0, m.bottom, 0), m.radius, clamp(50 + m.height * 0.8, 50, 150), clamp(m.radius * 0.55, 7, 14), dust);
    if (this.burning && h.explosive) H.fx.explosion(m.world(0, y0 + 3, 0), clamp(width * 0.4, 6, 16));
  }

  /** Dust jets and debris out of every wall at local height y. */
  private ringBurst(y: number, k: number, dust: THREE.Color, offsetY = 0) {
    const { m, H } = this, fx = H.fx;
    const t = m.tierAt(clamp(y, m.bottom, m.height - 0.1));
    const edges = edgesOf(t.ring);
    const per = edges.reduce((s, e) => s + e.len, 0);
    const c = m.world(0, y, 0); c.y += offsetY;
    const n = fx.n(clamp(per / 5, 8, 28) * k, c);
    const size = clamp(m.radius * 0.4, 3, 14) * (0.7 + 0.3 * k);
    const gy = H.ground(m.ox, m.oz);
    const cloud = fx.smoke.cloud(m.ox, m.oy + (this.collapse?.y0 ?? 0), m.oz, m.radius + 25, Math.max(20, m.height * 0.5)).id;
    for (let i = 0; i < n; i++) {
      let s = R() * per, e = edges[0];
      for (const q of edges) { if (s <= q.len) { e = q; break; } s -= q.len; }
      s = Math.min(s, e.len);
      const p = m.world(e.ax + e.tx * s, y + rr(-1, 2), e.az + e.tz * s, _v); p.y += offsetY;
      const d = m.dirWorld(e.nx, e.nz, _w);
      const sp = rr(8, 18) * k;
      fx.smoke.add({ x: p.x, y: p.y, z: p.z, vx: d.x * sp, vy: rr(-1, 3), vz: d.z * sp, s0: size * 0.4, s1: size * rr(0.9, 1.4), life: rr(4, 8), color: dust, alpha: 1, drag: 1.0, rise: rr(0.5, 2), floor: gy, fadeIn: 0.05, cloud, mass: i % 2 === 0 });
      if (i % 2 === 0) fx.chunks.burst(m.fabric, p, 3, 2, d, rr(6, 14), rr(0.4, 1.3), this.face, this.core, { char: this.char });
      if (i % 4 === 0) fx.chunks.shatter(p, 8, 2, d, 8, 0.2);
    }
  }

  private stepCollapse(dt: number) {
    const C = this.collapse!, { m, H } = this, fx = H.fx;
    C.t += dt;
    const dust = fx.dustColor(this.dust, this.look, _dust);
    if (C.pile) C.pile.target = C.mode === 'crumble' ? 1 : clamp(0.15 + (C.drop / Math.max(C.len, 1)) * 1.1 + (C.split ? 0.6 : 0), 0, 1);

    if (C.mode === 'crumble') {
      if (C.t > 1.2 && !this.pieces.length) this.finishCollapse();
      else if (C.t > 6) this.finishCollapse();
      return;
    }
    const U = C.upper;
    if (!U) { if (!this.pieces.some((p) => p.big) || C.t > 25) this.finishCollapse(); return; }

    if (C.hold > 0 && C.drop === 0 && C.mode !== 'progressive') {
      // shudder before giving way
      C.hold -= dt;
      m.world(C.hinge.x, C.hinge.y, C.hinge.z, U.pivot.position);
      U.pivot.position.x += rr(-0.08, 0.08); U.pivot.position.z += rr(-0.08, 0.08);
      return;
    }

    const crushY = m.oy + C.y0 + (C.pile ? C.pile.height * C.pile.patch.grow * 0.5 : 0);
    if (C.mode === 'topple') {
      const g = 9.81 * 1.5;
      C.angVel += ((1.5 * g) / Math.max(C.len, 20)) * Math.sin(C.angle + 0.06) * dt * 1.6;
      C.angle += C.angVel * dt;
      C.drop += dt * (1.5 + C.t * 1.5);
      _q.setFromAxisAngle(C.axis, C.angle);
      U.pivot.quaternion.setFromRotationMatrix(m.toWorld).premultiply(_q);
      m.world(C.hinge.x, C.hinge.y, C.hinge.z, U.pivot.position); U.pivot.position.y -= C.drop;
      U.shell.sync(H.now(), m.oy + C.y0 - 1);
      C.emit -= dt;
      if (C.emit <= 0) {
        C.emit = 0.3;
        this.ringBurst(C.y0 + 1, 0.3, dust);
        // dust streaming off the leaning mass
        U.pivot.updateMatrixWorld(true);
        for (let i = 0; i < fx.n(2, U.pivot.position); i++) {
          const a = m.ring[(R() * m.ring.length) | 0];
          _v.set(a[0] * 0.9, C.y0 + R() * R() * C.len * 0.6, a[1] * 0.9); U.shell.group.localToWorld(_v);
          const s = clamp(m.radius * 0.3, 4, 12);
          fx.smoke.add({ x: _v.x, y: _v.y, z: _v.z, vx: rr(-2, 2), vy: rr(-2, 1), vz: rr(-2, 2), s0: s * 0.6, s1: s * 1.8, life: rr(4, 7), color: dust, alpha: 0.6, drag: 1, mass: true, cloud: fx.smoke.cloud(m.ox, m.oy + C.y0, m.oz, m.radius + 25, m.height * 0.5).id });
          if (i === 0) fx.chunks.burst(m.fabric, _v, 3, 3, C.dir, 5, 0.8, this.face, this.core, { char: this.char });
        }
      }
      if (C.angle > 0.62) this.splitTower(C, U);
      return;
    }

    // pancake / progressive
    if (C.mode === 'progressive') {
      if (C.hold > 0) {
        C.hold -= dt;
        for (const q of C.parts) { m.world(0, C.y0, 0, q.p.pivot.position); q.p.pivot.position.y -= q.drop; q.p.pivot.position.x += rr(-0.05, 0.05); }
        if (C.hold <= 0) C.vel = 2;
        return;
      }
      C.vel += 16 * dt; C.drop += C.vel * dt;
      const target = (C.steps + 1) * m.fh * (C.len > 60 ? 2 : 1);
      if (C.drop >= target) {
        C.drop = target; C.steps++; C.vel = 0;
        // each failure comes quicker as momentum builds
        C.hold = Math.max(0.04, 0.55 * Math.pow(0.72, C.steps));
        this.ringBurst(C.y0 + 1.2, 1, dust);
        const p = m.world(0, C.y0, 0);
        fx.shake(p, 0.45, 0.5, 200);
        fx.sound('destruction.collapse.small', p, 0.9, 0.3);
        if (C.steps === 5) { C.mode = 'pancake'; C.vel = 6; C.hold = 0; }
      }
    } else {
      C.vel = Math.min(C.vel + 9.81 * 0.75 * dt, 38);
      C.drop += C.vel * dt;
    }
    const crush = C.f0 === 0 ? Math.max(crushY, m.oy + m.bottom - 0.5) : m.oy + C.y0;
    let least = Infinity;
    for (const q of C.parts) {
      const target = C.drop * (C.mode === 'progressive' ? 0.97 + (q.rate - 0.97) * 0.2 : q.rate);
      q.drop += Math.max(0, target - q.drop) * (C.mode === 'progressive' ? 1 : Math.min(1, dt * 8)) + (C.drop > C.len ? dt * 20 : 0);
      least = Math.min(least, q.drop);
      const k = Math.min(1, q.drop / Math.max(10, C.len * 0.6));
      _q.setFromAxisAngle(q.axis, q.tilt * k);
      q.p.pivot.quaternion.setFromRotationMatrix(m.toWorld).premultiply(_q);
      m.world(0, C.y0, 0, q.p.pivot.position); q.p.pivot.position.y -= q.drop;
      q.p.pivot.position.addScaledVector(q.out, k * 1.5);
      q.p.shell.sync(H.now(), crush);
    }

    const fl = Math.floor(C.drop / m.fh);
    if (C.mode === 'pancake' && fl > C.steps) {
      C.steps = fl;
      if (fl % (m.floors > 30 ? 3 : m.floors > 14 ? 2 : 1) === 0) this.ringBurst(C.y0 + 1.5, 0.9, dust);
    }
    C.emit -= dt;
    if (C.emit <= 0) {
      C.emit = 0.6;
      const g = m.world(0, C.y0, 0);
      const s = clamp(m.radius * 0.6, 6, 20);
      if (C.f0 === 0 || C.y0 < 25) fx.surge(g, m.radius * 0.8, 18, 12 + Math.min(18, m.height * 0.18), s, dust, 13);
      if (C.drop > 6) fx.plume(g, m.radius * 0.7, Math.min(C.drop * 0.6, 50), 8, s, dust, 12);
      fx.shake(g, 0.5, 0.8, 150 + m.height * 3);
    }
    if (least > C.len + Math.min(30, this.src.top - m.height) + 2 || C.t > 30) {
      const g = m.world(0, C.y0, 0);
      const s = clamp(m.radius * 0.65, 7, 22);
      fx.surge(g, m.radius * 0.7, 50, 15 + Math.min(20, m.height * 0.2), s, dust, 16);
      fx.plume(g, m.radius * 0.8, clamp(m.height * 0.4, 10, 70), 32, s, dust, 16);
      fx.shake(g, 0.8, 1.5, 200 + m.height * 3);
      if (C.f0 > 0) {
        // debris pours off the stump
        fx.chunks.burst(m.fabric, g, fx.n(60, g), m.radius * 0.6, UP, 10, 0.9, this.face, this.core, { char: this.char, jitter: 1.3 });
        for (let i = 0; i < 3; i++) {
          const a = m.ring[Math.floor((i / 3) * m.ring.length)], o = m.dirWorld(a[0], a[1]).normalize();
          const r = clamp(m.radius * 0.4, 4, 10);
          this.pile({ cx: m.wx(a[0], a[1]) + o.x * r * 0.6, cz: m.wz(a[0], a[1]) + o.z * r * 0.6, c: 1, s: 0, ring: null, hx: r, hz: r, height: clamp(C.len * 0.05, 1.5, 5), spill: r * 0.7, stumps: false });
        }
      } else H.crush(g, m.radius + 8, 30, this.byPlayer, this.id);
      this.finishCollapse();
    }
  }

  private splitTower(C: Collapse, U: Piece) {
    const { m, H } = this;
    C.split = true;
    U.pivot.updateMatrixWorld(true);
    const n = clamp(Math.round(C.len / 35), 2, Math.max(2, Math.min(4, H.B.pieces >> 1)));
    const seg = C.len / n;
    const prevTop = U.shell.u.u.dxClip.value.y;
    const dust = H.fx.dustColor(this.dust, this.look);
    for (let i = 0; i < n; i++) {
      const lo = C.y0 + i * seg, hi = i === n - 1 ? prevTop : lo + seg;
      const u = this.cloneUniforms();
      const saveTop = this.field.top; this.field.top = prevTop; u.set(this.field); this.field.top = saveTop;
      const c = new THREE.Vector3(0, lo + seg / 2, 0);
      const p = this.makePiece(u, c, seg / 2, Math.max(seg, m.radius) / 2, lo, lo + seg);
      p.shell.setClip(lo + (i === 0 ? 0.6 : 0), hi);
      p.shell.sync(H.now(), -1e5);
      // carry over the pose of the leaning mass
      p.pivot.position.copy(c); U.shell.group.localToWorld(p.pivot.position);
      p.pivot.quaternion.copy(U.pivot.quaternion);
      _v.subVectors(p.pivot.position, U.pivot.position);
      p.vel.crossVectors(C.axis, _v).multiplyScalar(C.angVel * 1.1);
      p.vel.y -= 4;
      p.spin.copy(C.axis).multiplyScalar(C.angVel * rr(0.8, 1.5));
      p.spin.x += rr(-0.08, 0.08); p.spin.z += rr(-0.08, 0.08);
      const t = m.tierAt(c.y);
      p.probes = [new THREE.Vector3(0, 0, 0), ...t.ring.filter((_, k) => k % Math.ceil(t.ring.length / 4) === 0).map(([x, z]) => new THREE.Vector3(x * 0.7, (R() - 0.5) * seg * 0.6, z * 0.7))];
      p.big = true; p.size = Math.max(seg * 0.5, Math.min(m.radius, 30) * 0.7);
      _w.set(0, lo, 0); U.shell.group.localToWorld(_w);
      H.fx.burst(_w, UP, clamp(m.radius * 0.5, 6, 16), 14, dust, { speed: 14, life: 8 });
      H.fx.chunks.burst(m.fabric, _w, H.fx.n(30, _w), m.radius * 0.5, C.dir, 10, 1.2, this.face, this.core, { char: this.char, jitter: 1.2 });
    }
    H.fx.sound('destruction.collapse', U.pivot.position, 1, 1);
    this.removePiece(U); C.upper = null;
  }

  private removePiece(p: Piece) {
    p.shell.dispose(); p.pivot.removeFromParent();
    const i = this.pieces.indexOf(p); if (i >= 0) this.pieces.splice(i, 1);
  }

  private stepPieces(dt: number) {
    const { H, m } = this;
    for (const p of [...this.pieces]) {
      if (p.landed) continue;
      p.shell.sync(H.now());
      if (p.delay > 0) { p.delay -= dt; p.pivot.position.x += rr(-0.04, 0.04); continue; }
      p.age += dt;
      p.vel.y -= (p.big ? 16 : 14) * dt;
      p.pivot.position.addScaledVector(p.vel, dt);
      const w = p.spin.length();
      if (w > 1e-4) p.pivot.quaternion.premultiply(_q.setFromAxisAngle(_a.copy(p.spin).divideScalar(w), w * dt));
      p.trail -= dt;
      if (p.trail <= 0) {
        p.trail = p.big ? 0.08 : 0.12;
        if (H.fx.n(1.5, p.pivot.position) > 0) {
          const s = clamp(p.size * 0.5, 1.5, 14), q = p.pivot.position;
          H.fx.smoke.add({ x: q.x + rr(-1, 1) * s, y: q.y + rr(-0.5, 0.5) * s, z: q.z + rr(-1, 1) * s, vx: p.vel.x * 0.2, vy: p.vel.y * 0.1, vz: p.vel.z * 0.2, s0: s * 0.5, s1: s * 1.5, life: rr(2.5, 5), color: this.dust, alpha: 0.55, drag: 1.5, soft: true });
        }
      }
      if (p.age < 0.25) continue;
      let hit: THREE.Vector3 | null = null;
      for (const pr of p.probes) {
        _v.copy(pr).applyQuaternion(p.pivot.quaternion).add(p.pivot.position);
        let g = H.ground(_v.x, _v.z);
        if (!p.big && this.collapse?.mode !== 'crumble') {
          const lx = m.lx(_v.x, _v.z), lz = m.lz(_v.x, _v.z), ly = _v.y - m.oy;
          if (p.age > 0.5 && ly < p.center.y - p.half - 3 && this.solid && m.inside(lx, lz, ly) && ly < Math.min(m.roofAt(lx, lz), this.field.top) && this.field.sdf(lx, ly, lz, false, false) > 0.5) g = _v.y;
        }
        if (_v.y <= g + (p.big ? 2 : 0)) { hit = _v; break; }
      }
      if (hit || p.age > 12) this.shatterPiece(p, hit ? hit.clone() : p.pivot.position.clone());
    }
  }

  private shatterPiece(p: Piece, at: THREE.Vector3) {
    const { H, m } = this, fx = H.fx;
    const c = p.pivot.position.clone();
    const g = H.ground(c.x, c.z);
    const onGround = at.y - H.ground(at.x, at.z) < 4;
    const dust = fx.dustColor(this.dust, this.look);
    const s = clamp(p.size, 2, 30);
    if (!onGround && !p.big && this.solid) this.spill(c, new THREE.Vector3(c.x - m.ox, 0, c.z - m.oz).normalize(), clamp(s * 0.6, 2, 10), s * s * s * 0.5);
    const speed = p.vel.length();
    const foot = new THREE.Vector3(c.x, onGround ? g : at.y, c.z);
    fx.chunks.burst(m.fabric, c, fx.n(clamp(s * 6, 20, 110), c), s * 0.6, _w.set(p.vel.x, 0, p.vel.z).normalize().multiplyScalar(0.5).setY(0.6), clamp(speed * 0.5, 5, 16), clamp(s * 0.09, 0.3, 1.6), this.face, this.core, { char: this.char, jitter: 1.1 });
    fx.chunks.shatter(c, fx.n(40, c), s * 0.5, UP, 10, 0.25);
    if (p.big) {
      fx.surge(foot, s * 0.6, 30, 18 + s * 0.6, clamp(s * 0.7, 8, 20), dust, 14);
      fx.plume(foot, s * 0.7, s * 1.2, 18, clamp(s * 0.7, 8, 18), dust, 14);
      fx.shake(foot, 1, 1.8, 500);
      fx.sound('destruction.collapse', foot, 1, 0.6);
      H.ctx.render?.fx?.shockwave?.(foot, 0.3, 0.7, s * 3);
      const r = clamp(s * 0.8, 6, 26);
      const d = this.collapse?.dir ?? _a.set(1, 0, 0);
      this.piles.push(H.addPile({ cx: c.x, cz: c.z, c: d.x, s: d.z, ring: null, hx: r * 1.3, hz: r, height: clamp(s * 0.3, 3, 9), spill: r * 0.6, stumps: false,
        fabric: m.fabric, face: this.face, core: this.core, char: this.char, glow: this.burning ? new THREE.Color(1.6, 0.5, 0.1) : null, seed: (R() * 1e6) | 0 }, this.id, 0.3));
      if (!this.channelled) { this.channelled = true; fx.channel(foot, r, clamp(40 + m.height * 0.7, 40, 130), clamp(s * 0.5, 7, 12), dust); }
      H.crush(foot, r * 1.2, 60, this.byPlayer, this.id);
      if (this.burning) fx.ignite(foot.clone().setY(g + clamp(s * 0.3, 3, 9) * 0.7), UP, 4, 50, this.id);
    } else {
      fx.burst(c, UP, clamp(s * 0.55, 2, 7), 12, dust, { speed: 8, life: 4.5, floor: g });
      if (onGround) fx.surge(foot, s * 0.5, 14, 8 + s, clamp(s * 0.5, 2.5, 8), dust, this.collapse ? 7 : 5);
      fx.shake(foot, clamp(s / 15, 0.2, 0.8), 0.7, 80 + s * 8);
      fx.sound(s > 6 ? 'destruction.collapse.small' : 'destruction.crumble', foot, 1, 0.25);
      if (onGround && this.collapse?.mode !== 'crumble') {
        const r = clamp(s * 0.7, 2, 12);
        const out = new THREE.Vector3(c.x - m.ox, 0, c.z - m.oz);
        if (this.solid && out.length() < m.radius + 15) this.spill(c, out.normalize(), r, s * s * s * 0.8);
        else this.pile({ cx: c.x, cz: c.z, c: 1, s: 0, ring: null, hx: r, hz: r, height: clamp(s * 0.3, 0.8, 5), spill: r * 0.6, stumps: false }, 0.2);
        H.crush(foot, r, 15 + s * 2, this.byPlayer, this.id);
      }
      if (R() < 0.6) H.spawnProp(foot.clone().setY(foot.y + 2), clamp(s * 0.15, 0.7, 1.6), new THREE.Vector3(rr(-3, 3), 4, rr(-3, 3)));
    }
    this.removePiece(p);
  }

  private finishCollapse() {
    const C = this.collapse!, { m, H } = this;
    if (C.upper) { this.removePiece(C.upper); C.upper = null; }
    for (const q of C.parts) if (this.pieces.includes(q.p)) this.removePiece(q.p);
    C.parts = [];
    for (const p of this.piles) p.target = 1;
    C.done = true;
    this.lastHit = H.now();
    if (this.burning) {
      const n = clamp(Math.round(m.radius / 8), 1, 4);
      for (let i = 0; i < n; i++) {
        const x = rr(m.minX, m.maxX) * 0.5, z = rr(m.minZ, m.maxZ) * 0.5;
        const p = m.world(x, C.y0, z);
        if (C.pile) { const y = C.pile.patch.at(p.x, p.z); const gr = C.pile.patch.grow || 1; p.y = y === y ? H.ground(p.x, p.z) + ((y - H.ground(p.x, p.z)) / gr) * 0.85 : H.ground(p.x, p.z); }
        else p.y = m.oy + m.levels[m.floorAt(C.y0 - 1)];
        H.fx.ignite(p, UP, clamp(m.radius * 0.15, 1.5, 5), rr(40, 70), this.id);
      }
    }
    if (C.f0 === 0) {
      this.state = 'collapsed';
      this.freeGeometry();
    } else {
      // The stump stands and can be brought down in turn.
      this.state = 'damaged';
      this.collapse = null;
      this.damage = 0.3;
      this.field.wounds = this.field.wounds.filter((w) => w.y - w.ey - w.r < this.field.top);
      const n = this.gx * this.gz;
      for (let i = 0; i < C.f0 * n; i++) this.cells[i] = Math.max(this.cells[i], 0.8);
      this.stump = true;
      this.refresh();
    }
  }
  stump = false;
  private channelled = false;

  private freeGeometry() {
    for (const p of [...this.pieces]) this.removePiece(p);
    for (const g of this.inner.values()) { g.mesh.removeFromParent(); g.g.dispose(); }
    this.inner.clear();
    if (this.breach) { this.breach.removeFromParent(); this.breach.geometry.dispose(); this.breach = null; }
  }

  // ------------------------------------------------------------ rebuild
  get busy() { return this.state === 'collapsing' || this.pieces.length > 0; }

  startRebuild() {
    const { m, H } = this;
    H.fx.dropOwner(this.id); H.decals.removeOwner(this.id);
    this.freeGeometry();
    for (const p of this.piles) p.target = -1;
    this.healFrom = this.state === 'collapsed' ? m.bottom - 2 : this.field.top < 1e4 ? this.field.top : 1e5;
    if (this.healFrom > 1e4) {
      // Partial damage heals by closing its wounds.
      this.healScale = this.field.wounds.map((w) => ({ ...w }));
    } else { this.field.wounds = []; this.healScale = []; }
    this.state = 'rebuilding'; this.rebuildT = 0; this.collapse = null;
    this.shell.group.visible = true;
    this.shell.u.u.dxInner.value.x = 1e5; this.shell.u.u.dxInner.value.y = -1e5;
    this.field.top = this.healFrom;
    this.shell.u.set(this.field);
    this.shell.sync(H.now(), -1e5, 0);
  }
  private healScale: Wound[] = [];
  rebuildDone = false;

  // ------------------------------------------------------------ per frame
  update(dt: number) {
    const now = this.H.now();
    this.shell.sync(now, -1e5, this.state === 'rebuilding' ? 0 : this.char * 0.35);
    if (this.breachDirty && now - this.breachT > 0.12) this.rebuildBreach();
    if (this.pieces.length) this.stepPieces(dt);
    if (this.state === 'collapsing' && this.collapse) this.stepCollapse(dt);
    if (this.state === 'rebuilding') {
      const dur = this.healFrom > 1e4 ? 6 : clamp(this.m.height / 8, 8, 20);
      this.rebuildT += dt / dur;
      const t = Math.min(1, this.rebuildT);
      if (this.healFrom > 1e4) {
        const k = 1 - t;
        this.field.wounds.forEach((w, i) => { const o = this.healScale[i]; if (!o) return; w.r = o.r * k - (1 - k) * Math.max(o.ex, o.ey, o.ez); w.halo = o.halo * k + 0.01; w.glass = o.glass * k; w.amp = o.amp * k + 0.01; });
      } else {
        const top = Math.max(this.m.height, this.src.top) + 5;
        this.field.top = this.healFrom + (top - this.healFrom) * t;
      }
      this.shell.u.set(this.field);
      if (t >= 1) this.rebuildDone = true;
    }
  }

  // ------------------------------------------------------------ collision
  private get cap() { return Math.min(this.field.top, 1e5); }

  /** Is local point inside remaining solid? */
  private filled(x: number, y: number, z: number) {
    return this.field.sdf(x, y, z, false, false) > 0;
  }

  floorAt(x: number, z: number, y: number): number | null {
    if (!this.solid) return null;
    const m = this.m;
    if (Math.abs(x - m.ox) > m.radius + 1 || Math.abs(z - m.oz) > m.radius + 1) return null;
    const lx = m.lx(x, z), lz = m.lz(x, z), ly = y - m.oy;
    const roof = m.roofAt(lx, lz);
    if (roof === -Infinity) return null;
    const cap = this.cap;
    if (roof <= ly && roof < cap && this.filled(lx, roof - 0.2, lz)) return roof + m.oy;
    // Highest surviving slab at or below y, provided the space above it has been opened.
    for (let f = m.floorAt(Math.min(ly, cap)); f >= 0; f--) {
      const L = m.levels[f];
      if (L > ly) continue;
      if (L > roof) continue;
      if (!m.inside(lx, lz, L + 0.5) && !m.inside(lx, lz, L - 0.5)) continue;
      const open = L + 1 > cap - 0.5 || this.field.sdf(lx, L + 1.2, lz, false, false) < 0.3 || !this.filled(lx, Math.min(roof, cap) - 0.2, lz) && ly > L;
      if (f === 0) return open && m.bottom > 0 ? L + m.oy : null;
      if (this.field.sdf(lx, L - SLAB / 2, lz, true, false) < 0) continue;
      return open ? L + m.oy : null;
    }
    return null;
  }

  collide(p: THREE.Vector3, rad: number, height: number, out?: THREE.Vector3) {
    if (!this.solid) return false;
    const m = this.m;
    if (Math.abs(p.x - m.ox) > m.radius + rad || Math.abs(p.z - m.oz) > m.radius + rad) return false;
    const lx = m.lx(p.x, p.z), lz = m.lz(p.x, p.z), ly = p.y - m.oy;
    if (ly >= Math.min(m.height, this.cap) - 0.01 || (m.bottom > 0 && ly + height <= m.bottom)) return false;
    const t = m.tierAt(clamp(ly + 0.3, m.bottom, m.height - 0.01));
    const top = Math.min(t.y1, this.cap);
    if (ly >= top - 0.01) return false;
    const nr = nearest(t.ring, lx, lz, _near);
    const ins = inRing(t.ring, lx, lz);
    if (!ins && nr.d >= rad) return false;
    const step = Math.min(0.6, height * 0.35);
    // Openings let bodies through the wall and keep them inside.
    const probeY = ly + Math.min(height * 0.5, 1.0);
    const openWall = !this.filled(nr.x, probeY, nr.z) || !this.filled(nr.x, ly + 0.4, nr.z) && !this.filled(nr.x, ly + height * 0.8, nr.z);
    if (openWall) {
      if (ins) {
        // stop at the back of the cavity
        const back = this.field.sdf(lx, probeY, lz, false, false);
        if (back > 0.6 && this.filled(lx, ly + height + 0.5, lz) && ly + height < top) {
          const e = 0.3, gx = this.field.sdf(lx + e, probeY, lz, false, false) - this.field.sdf(lx - e, probeY, lz, false, false), gz = this.field.sdf(lx, probeY, lz + e, false, false) - this.field.sdf(lx, probeY, lz - e, false, false);
          const gl = Math.hypot(gx, gz);
          if (gl > 1e-4) {
            const push = Math.min(back - 0.6, 0.5);
            m.dirWorld(-gx / gl, -gz / gl, _a);
            p.x += _a.x * push; p.z += _a.z * push; out?.copy(_a);
            return true;
          }
        }
      }
      return false;
    }
    if (ins) {
      const inside = this.field.sdf(lx, probeY, lz, false, false);
      if (inside < 0.8 || !this.filled(lx, top - 0.3, lz)) {
        // inside a cavity next to intact wall: keep in
        if (nr.d < rad) {
          m.dirWorld(-nr.nx, -nr.nz, _a);
          p.x = m.wx(nr.x - nr.nx * rad, nr.z - nr.nz * rad); p.z = m.wz(nr.x - nr.nx * rad, nr.z - nr.nz * rad);
          out?.copy(_a); return true;
        }
        return false;
      }
      if (ly > top - step) { p.y = top + m.oy; out?.set(0, 1, 0); return true; }
    }
    let nx: number, nz: number;
    if (nr.d < 1e-4) { nx = nr.nx; nz = nr.nz; }
    else if (ins) { nx = (nr.x - lx) / nr.d; nz = (nr.z - lz) / nr.d; }
    else { nx = (lx - nr.x) / nr.d; nz = (lz - nr.z) / nr.d; }
    const qx = nr.x + nx * rad, qz = nr.z + nz * rad;
    p.x = m.wx(qx, qz); p.z = m.wz(qx, qz);
    if (out) m.dirWorld(nx, nz, out);
    return true;
  }

  raycast(o: THREE.Vector3, d: THREE.Vector3, max: number): RayHit | null {
    if (!this.solid) return null;
    const m = this.m;
    const ox = m.lx(o.x, o.z), oz = m.lz(o.x, o.z), oy = o.y - m.oy;
    const dx = d.x * m.c + d.z * m.s, dz = -d.x * m.s + d.z * m.c, dy = d.y;
    // bounds
    let t0 = 0, t1 = max;
    const slab = (oo: number, dd: number, lo: number, hi: number) => {
      if (Math.abs(dd) < 1e-9) { if (oo < lo || oo > hi) t1 = -1; return; }
      let a = (lo - oo) / dd, b = (hi - oo) / dd; if (a > b) [a, b] = [b, a];
      if (a > t0) t0 = a; if (b < t1) t1 = b;
    };
    const bot = m.bottom > 0 ? m.bottom : -3;
    slab(ox, dx, m.minX, m.maxX); slab(oz, dz, m.minZ, m.maxZ); slab(oy, dy, bot, Math.min(m.height, this.cap));
    if (t0 > t1) return null;

    let best = t1 + 1e-3, hit = false, nx = 0, ny = 0, nz = 0, through = false;
    const consider = (t: number, ax: number, ay: number, az: number) => {
      if (t < 0 || t >= best) return;
      const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
      if (y > this.cap || !this.filled(x - ax * 0.05, y - ay * 0.05, z - az * 0.05)) { through = true; return; }
      best = t; hit = true; nx = ax; ny = ay; nz = az;
    };
    for (let i = 0; i < m.tiers.length; i++) {
      const T = m.tiers[i], r = T.ring, lo = i === 0 ? bot : T.y0;
      if (dy < 0 && oy >= T.y1) { const t = (T.y1 - oy) / dy; if (inRing(r, ox + dx * t, oz + dz * t)) consider(t, 0, 1, 0); }
      for (let e = 0; e < r.length; e++) {
        const a = r[e], b = r[(e + 1) % r.length], ex = b[0] - a[0], ez = b[1] - a[1];
        const den = dx * ez - dz * ex; if (Math.abs(den) < 1e-12) continue;
        const rx = a[0] - ox, rz = a[1] - oz, t = (rx * ez - rz * ex) / den;
        if (t < 0 || t >= best) continue;
        const u = (rx * dz - rz * dx) / den; if (u < 0 || u > 1) continue;
        const y = oy + dy * t; if (y < lo || y > T.y1) continue;
        const l = Math.hypot(ex, ez); let qx = -ez / l, qz = ex / l;
        if (qx * dx + qz * dz > 0) { qx = -qx; qz = -qz; }
        consider(t, qx, 0, qz);
      }
    }
    // March the interior for slabs and cavity backs when the ray got inside.
    const startIn = m.inside(ox, oz, clamp(oy, m.bottom, m.height - 0.01)) && oy < Math.min(m.height, this.cap) + 0.01 && oy > bot;
    if (through || startIn || (this.cap < m.height && dy < 0)) {
      const end = Math.min(best, t1, t0 + 120);
      let prevF = m.floorAt(oy + dy * t0);
      for (let t = t0; t < end; t += 0.4) {
        const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
        const f = m.floorAt(y);
        if (y <= this.cap && y >= m.bottom && y <= m.roofAt(x, z)) {
          const crossed = f !== prevF;
          const L = m.levels[Math.max(f, prevF)];
          if (this.field.sdf(x, y, z, false, false) > 0.8 && y < this.cap - 1.5 || (crossed && this.field.sdf(x, L - 0.1, z, true, false) > 0)) {
            best = t; hit = true;
            if (crossed || y > this.cap - 4) { nx = 0; ny = dy < 0 ? 1 : -1; nz = 0; if (crossed) best = Math.abs(dy) > 1e-6 ? clamp((L - oy) / dy, 0, t) : t; }
            else { nx = -dx; ny = 0; nz = -dz; }
            break;
          }
        }
        prevF = f;
      }
    }
    if (!hit) return null;
    const n = m.dirWorld(nx, nz).setY(ny).normalize();
    return { point: o.clone().addScaledVector(d, best), normal: n, dist: best, surface: m.info.surface, object: { type: 'building', id: this.id, buildingId: this.id } };
  }

  dispose() {
    this.freeGeometry();
    this.shell.dispose();
    this.src.dispose();
    this.H.fx.dropOwner(this.id);
    this.H.decals.removeOwner(this.id);
  }
  get wasEmitted() { return this.emitted; }
}
const _dust = new THREE.Color();
