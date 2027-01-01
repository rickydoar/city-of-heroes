import * as THREE from 'three';
import type { GameContext, GameModule, ImpactInfo, Landmark, LandmarkSystem, RayHit, Vec3 } from '@/contracts';
import { collapseEnabled } from '@/destruction/config';
import { Builder, rng, inPoly, type ChunkDef, type LightDef, type P2 } from './builder';
import { ColliderSet, type Col } from './collision';
import { DamageState, MAX_HITS, loadShared, makeDepthMaterial, makeMaterial, type Shared } from './materials';
import { mixc } from './kit';
import { GEO, type LandmarkDef, type LandmarkId } from './types';
import { DEFS } from './models';

const SITES: Record<LandmarkId, [string, number, number, number]> = {
  palaceFineArts: ['Palace of Fine Arts', 37.8029, -122.4484, 110],
  paintedLadies: ['Painted Ladies', 37.7762, -122.4328, 35],
  sutro: ['Sutro Tower', 37.7552, -122.4528, 60],
  oraclePark: ['Oracle Park', 37.7786, -122.3893, 140],
  alcatraz: ['Alcatraz', 37.8267, -122.4230, 120],
  cityHall: ['City Hall', 37.7793, -122.4193, 80],
  ghirardelli: ['Ghirardelli Square', 37.8059, -122.4229, 60],
  conservatory: ['Conservatory of Flowers', 37.7726, -122.4602, 50],
};
const KX = 111320 * Math.cos(37.788 * Math.PI / 180);
const project = (lat: number, lon: number) => new THREE.Vector3((lon + 122.4075) * KX, 0, -(lat - 37.788) * 110574);

interface Chunk { def: ChunkDef; hp: number; fall: number; state: 'up' | 'falling' | 'down'; tilt: P2; base: number; h: number; cx: number; cz: number; rubble?: THREE.Mesh; pivot?: THREE.Vector3 }
interface Hit { p: THREE.Vector3; r: number; hole: number; scorch: number; frost: number }

interface Site {
  def: LandmarkDef; name: string; origin: THREE.Vector3; group: THREE.Group;
  ground: (x: number, z: number) => number;
  cols: ColliderSet; chunks: Chunk[]; lights: LightDef[];
  meshes: (THREE.Mesh | null)[]; lod: number; center: THREE.Vector3; radius: number;
  dmg: DamageState | null; mat: THREE.Material | null; depth: THREE.Material | null;
  hits: Hit[]; lastHit: number; glare: THREE.Points | null; glareBase: Float32Array | null;
  live: Map<number, { release(): void }>;
}

export interface Landmarks3 extends LandmarkSystem, GameModule {
  /** Dev/debug hooks. */
  debug: {
    sites: { id: string; origin: THREE.Vector3; views: LandmarkDef['views'] }[];
    forceLod(lod: number | null): void;
    repairAll(): void;
    stats(): { id: string; lod: number; tris: number; chunks: number; down: number; colliders: number }[];
  };
}

export async function createLandmarks(ctx: GameContext): Promise<Landmarks3> {
  const sh: Shared = await loadShared(ctx);
  const baseMat = makeMaterial(sh), baseDepth = makeDepthMaterial(sh);
  const root = new THREE.Group(); root.name = 'landmarks3';
  ctx.scene.add(root);
  const qScale = { low: 0.5, medium: 0.75, high: 1, ultra: 1.4 }[ctx.quality] ?? 1;
  const maxLights = { low: 0, medium: 2, high: 4, ultra: 6 }[ctx.quality] ?? 4;
  const only = ctx.params?.get?.('landmarks3');
  const glareMat = makeGlareMaterial(sh);
  const sites: Site[] = [];
  const hidden: number[] = [];
  let forced: number | null = null, clock = 0, registered: (() => void) | null = null, lightTick = 0;

  const groundFn = (o: THREE.Vector3) => (x: number, z: number) => {
    const g = ctx.world.groundHeight(o.x + x, o.z + z);
    return (Number.isFinite(g) ? g : o.y) - o.y;
  };

  const access = (ctx.world as { buildings?: { at?(x: number, z: number): unknown } }).buildings;
  const occupiedFn = (o: THREE.Vector3) => access?.at ? (x: number, z: number) => !!access.at!(o.x + x, o.z + z) : (x: number, z: number) => Math.hypot(x, z) > 35;

  function makeMesh(g: THREE.BufferGeometry, s: Pick<Site, 'mat' | 'depth'>, lod: number) {
    const m = new THREE.Mesh(g, s.mat ?? baseMat);
    m.customDepthMaterial = s.depth ?? baseDepth;
    m.castShadow = lod < 2 || ctx.quality === 'ultra'; m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    return m;
  }

  function buildLod(s: Site, lod: number) {
    if (s.meshes[lod]) return s.meshes[lod]!;
    const b = new Builder(lod, s.ground); b.occupied = occupiedFn(s.origin);
    s.def.build(b, GEO[s.def.id]);
    // remap chunk ids to the canonical (LOD 2) list
    const map = b.chunks.map((c) => s.chunks.find((k) => k.def.name === c.name)?.def.id ?? 0);
    if (map.some((v, i) => v !== i)) for (let i = 0; i < b.msc.n; i += 4) b.msc.a[i] = map[b.msc.a[i]];
    const m = makeMesh(b.build(), s, lod); m.name = `${s.def.id}-lod${lod}`;
    s.meshes[lod] = m; s.group.add(m);
    return m;
  }

  for (const def of DEFS) {
    if (only && !only.split(',').includes(def.id)) continue;
    const [name, lat, lon] = SITES[def.id];
    const o = ctx.world.geoToWorld ? ctx.world.geoToWorld(lat, lon).clone() : project(lat, lon);
    const g0 = ctx.world.groundHeight(o.x, o.z);
    o.y = Number.isFinite(g0) ? Math.max(g0, ctx.world.seaLevel ?? 0) : 0;
    const ground = groundFn(o);
    const b = new Builder(2, ground); b.occupied = occupiedFn(o);
    try { def.build(b, GEO[def.id]); } catch (e) { console.error('[landmarks3] failed to build', def.id, e); continue; }
    if (!b.count) continue;
    const group = new THREE.Group(); group.name = def.id; group.position.copy(o); group.updateMatrixWorld(true);
    root.add(group);
    const geom = b.build();
    const mesh = makeMesh(geom, { mat: null, depth: null }, 2); mesh.name = `${def.id}-lod2`;
    group.add(mesh);
    const cols = new ColliderSet(b.colliders);
    const chunks: Chunk[] = b.chunks.map((c) => {
      const mine = cols.cols.filter((k) => k.chunk === c.id);
      for (const k of mine) { c.min[0] = Math.min(c.min[0], k.cx - k.hx); c.max[0] = Math.max(c.max[0], k.cx + k.hx); c.min[2] = Math.min(c.min[2], k.cz - k.hz); c.max[2] = Math.max(c.max[2], k.cz + k.hz); c.max[1] = Math.max(c.max[1], k.y1); c.min[1] = Math.min(c.min[1], k.y0); }
      const cx = (c.min[0] + c.max[0]) / 2, cz = (c.min[2] + c.max[2]) / 2;
      const base = Math.max(c.min[1], ground(cx, cz));
      return { def: c, hp: c.hp, fall: 0, state: 'up', tilt: [0, 0], base, h: Math.max(1, c.max[1] - base), cx, cz };
    });
    const sph = geom.boundingSphere!;
    const s: Site = {
      def, name, origin: o, group, ground, cols, chunks, lights: b.lights, meshes: [null, null, mesh], lod: 2,
      center: sph.center.clone().add(o), radius: sph.radius, dmg: null, mat: null, depth: null, hits: [], lastHit: 0,
      glare: null, glareBase: null, live: new Map(),
    };
    makeGlare(s);
    hideOverlaps(s);
    sites.push(s);
    await new Promise((r) => setTimeout(r, 0));
  }

  /** The world bakes its exclusions, so hide any generic building that still overlaps a modelled footprint. */
  function hideOverlaps(s: Site) {
    const acc = (ctx.world as { buildings?: { near(p: Vec3, r: number): { id: number; footprint: P2[]; baseY?: number; topY?: number }[]; setHidden(id: number, h: boolean): void } }).buildings;
    if (!acc?.near) return;
    const solidAt = (x: number, z: number, y0: number, y1: number) => {
      for (const c of s.cols.cell(x, z) ?? []) {
        if (!c.solid || c.y1 < y0 || c.y0 > y1) continue;
        const dx = x - c.cx, dz = z - c.cz;
        if (c.shape === 'cyl' ? dx * dx + dz * dz < c.hx * c.hx : Math.abs(dx * c.c - dz * c.s) < c.hx && Math.abs(dx * c.s + dz * c.c) < c.hz) return true;
      }
      return false;
    };
    for (const bi of acc.near(s.center, s.radius)) {
      const f: P2[] = bi.footprint.map(([x, z]) => [x - s.origin.x, z - s.origin.z]);
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const [x, z] of f) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
      if (x1 < s.cols.minX || x0 > s.cols.maxX || z1 < s.cols.minZ || z0 > s.cols.maxZ) continue;
      let n = 0, hit = 0;
      const by0 = (bi.baseY !== undefined ? bi.baseY - s.origin.y : s.ground((x0 + x1) / 2, (z0 + z1) / 2)) + 1, by1 = bi.topY !== undefined ? bi.topY - s.origin.y : by0 + 10;
      const k = 7;
      for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
        const x = x0 + (i + 0.5) / k * (x1 - x0), z = z0 + (j + 0.5) / k * (z1 - z0);
        if (!inPoly(f, x, z)) continue;
        n++; if (solidAt(x, z, by0, by1)) hit++;
      }
      const forced = (s.def.exclude ?? []).some(([x, z, r]) => Math.hypot((x0 + x1) / 2 - x, (z0 + z1) / 2 - z) < r);
      if (forced || (n > 0 && hit / n > 0.3)) { acc.setHidden(bi.id, true); hidden.push(bi.id); }
    }
  }

  function makeGlare(s: Site) {
    const L = s.lights.filter((l) => l.glare > 0); if (!L.length) return;
    const pos = new Float32Array(L.length * 3), col = new Float32Array(L.length * 3), par = new Float32Array(L.length * 2);
    const c = new THREE.Color();
    L.forEach((l, i) => { pos.set(l.p, i * 3); c.set(l.color); col.set([c.r, c.g, c.b], i * 3); par.set([l.glare, l.blink], i * 2); });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aC', new THREE.BufferAttribute(col, 3)); g.setAttribute('aP', new THREE.BufferAttribute(par, 2));
    s.glare = new THREE.Points(g, glareMat); s.glareBase = par.slice(); s.glare.renderOrder = 5;
    s.group.add(s.glare);
  }
  function refreshGlare(s: Site) {
    if (!s.glare) return;
    const a = s.glare.geometry.attributes.aP as THREE.BufferAttribute;
    s.lights.filter((l) => l.glare > 0).forEach((l, i) => a.setX(i, s.chunks[l.chunk]?.state === 'up' || l.chunk === 0 ? s.glareBase![i * 2] : 0));
    a.needsUpdate = true;
  }

  /** Extra exclusion circles over modelled structure reaching past the contract radius. */
  function coverOutside(s: Site): [number, number, number][] {
    const R = SITES[s.def.id][3], out: [number, number, number][] = [], known = s.def.exclude ?? [];
    const cols = s.cols.cols.filter((c) => c.solid && c.y1 - s.ground(c.cx, c.cz) > 2).sort((a, b) => b.hx * b.hz - a.hx * a.hz);
    for (const c of cols) {
      const r = Math.min(40, Math.max(6, Math.max(c.hx, c.hz)));
      if (Math.hypot(c.cx, c.cz) + r * 0.5 <= R) continue;
      if ([...known, ...out].some(([x, z, q]) => Math.hypot(x - c.cx, z - c.cz) < q)) continue;
      out.push([c.cx, c.cz, r]);
      if (out.length >= 16) break;
    }
    return out;
  }

  // ---------- destruction ----------
  const _p = new THREE.Vector3(), _w = new THREE.Vector3();
  const world = (s: Site, x: number, y: number, z: number) => _w.set(s.origin.x + x, s.origin.y + y, s.origin.z + z);

  function ensureDamage(s: Site) {
    if (s.dmg) return s.dmg;
    s.dmg = new DamageState(); s.mat = makeMaterial(sh, s.dmg); s.depth = makeDepthMaterial(sh, s.dmg);
    for (const m of s.meshes) if (m) { m.material = s.mat; m.customDepthMaterial = s.depth; }
    for (const c of s.chunks) writeChunk(s, c);
    return s.dmg;
  }
  function writeChunk(s: Site, c: Chunk) {
    s.dmg?.set(c.def.id, c.fall, c.def.indestructible ? 0 : 1 - Math.max(0, c.hp) / c.def.hp, c.cx, c.cz, c.base, c.h, c.tilt[0], c.tilt[1]);
    if (c.pivot) s.dmg?.topple(c.def.id, c.pivot.x, c.pivot.y, c.pivot.z, c.fall * c.fall * 1.5);
  }
  function writeHits(s: Site) {
    const u = s.dmg!.u; u.uHitN.value = s.hits.length;
    s.hits.forEach((h, i) => { u.uHits.value[i].set(h.p.x, h.p.y, h.p.z, h.r); u.uHitK.value[i].set(h.hole, h.scorch, h.frost, 0); });
  }
  const canCollapse = collapseEnabled(ctx.params);
  function addHit(s: Site, p: THREE.Vector3, r: number, hole: number, scorch: number, frost: number) {
    const near = s.hits.find((h) => h.p.distanceTo(p) < Math.max(h.r, r) * 0.6);
    if (near) {
      near.r = Math.min(Math.max(near.r, r) * 1.1, 30); near.hole = Math.min(Math.max(near.hole, hole) + hole * 0.25, canCollapse ? 14 : 7);
      near.scorch = Math.max(near.scorch, scorch); near.frost = Math.max(near.frost, frost);
    } else {
      if (s.hits.length >= MAX_HITS) { let k = 0; s.hits.forEach((h, i) => { if (h.r + h.hole < s.hits[k].r + s.hits[k].hole) k = i; }); s.hits.splice(k, 1); }
      s.hits.push({ p: p.clone(), r, hole, scorch, frost });
    }
    writeHits(s);
  }

  function collapse(s: Site, c: Chunk, dir: THREE.Vector3 | undefined, byPlayer: boolean, from?: Chunk) {
    if (c.state !== 'up' || c.def.indestructible) return;
    c.state = 'falling'; c.hp = 0; c.fall = 0.001;
    const a = Math.random() * Math.PI * 2;
    c.tilt = dir && Math.hypot(dir.x, dir.z) > 0.1 ? [dir.x, dir.z] : [Math.cos(a) * 0.5, Math.sin(a) * 0.5];
    c.pivot = undefined;
    if (s.def.topple && c.def.surface === 'metal' && c.h > 20) {
      if (from?.pivot) { c.pivot = from.pivot; c.tilt = from.tilt; } else c.pivot = new THREE.Vector3(c.cx, c.base, c.cz);
    }
    for (const k of s.cols.cols) if (k.chunk === c.def.id && !k.rubble) k.on = false;
    makeRubble(s, c);
    const size = Math.max(c.h, c.def.max[0] - c.def.min[0], c.def.max[2] - c.def.min[2]);
    const mid = world(s, c.cx, c.base + c.h * 0.5, c.cz).clone();
    ctx.destruction?.debris?.(mid, c.def.surface, Math.min(80, 15 + size), 12 + size * 0.2, dir);
    ctx.destruction?.debris?.(world(s, c.cx, c.base + 2, c.cz).clone(), 'concrete', Math.min(60, 10 + size), 8);
    ctx.audio?.play?.('collapse', { at: mid, volume: Math.min(1, 0.4 + size / 60) });
    ctx.events?.emit?.('world:destroyed', { kind: 'buildingPart', point: mid, size, byPlayer });
    ctx.events?.emitAny?.('landmark:damaged', { id: s.def.id, part: c.def.name, destroyed: true, point: mid });
    if (ctx.camera && ctx.camera.position.distanceTo(mid) < 150 + size * 2) ctx.cam?.shake?.(Math.min(0.8, 0.15 + size / 150), 1.2);
    for (const n of c.def.supports) { const d = s.chunks.find((k) => k.def.name === n); if (d) collapse(s, d, dir, byPlayer, c); }
    refreshGlare(s);
    if (s.chunks.every((k) => k.def.indestructible || k.state !== 'up')) {
      ctx.events?.emit?.('world:destroyed', { kind: 'building', point: s.center.clone(), size: s.radius, byPlayer });
      ctx.events?.emitAny?.('landmark:destroyed', { id: s.def.id, name: s.name, point: s.center.clone() });
    }
  }

  function makeRubble(s: Site, c: Chunk) {
    const b = new Builder(1, s.ground); b.collideLod = 1;
    const r = rng(c.def.id * 977 + 13);
    const mine = s.cols.cols.filter((k) => k.chunk === c.def.id && !k.rubble && k.solid);
    const foot = (mine.length ? mine : [{ cx: c.cx, cz: c.cz, hx: (c.def.max[0] - c.def.min[0]) / 2, hz: (c.def.max[2] - c.def.min[2]) / 2, rot: 0, y0: c.base, y1: c.base + c.h, shape: 'box' } as Col])
      .sort((a, k) => k.hx * k.hz - a.hx * a.hz).slice(0, 6);
    const tex = c.def.surface === 'brick' ? 'brick' : c.def.surface === 'wood' ? 'wood' : c.def.surface === 'metal' ? 'rust' : 'rubble';
    const colr = tex === 'brick' || tex === 'rust' ? 0xb0a8a0 : mixc(c.def.color, 0x77716a, 0.55);
    for (const f of foot) {
      const hx = Math.min(f.hx, 40), hz = Math.min(f.hz, 40);
      const g = s.ground(f.cx, f.cz);
      const H = Math.min(Math.max(0.8, (f.y1 - Math.max(f.y0, g)) * 0.18), 7, Math.max(hx, hz) * 0.6 + 0.5);
      b.at(f.cx, g, f.cz, f.rot, () => {
        b.set({ tex: 'rubble', color: mixc(c.def.color, 0x6e6860, 0.6), wear: 0.8 });
        const ph = r() * 9;
        b.grid(10, 10, (u, v) => {
          const x = (u * 2 - 1), z = (1 - v * 2), e = Math.max(0, 1 - Math.max(Math.abs(x), Math.abs(z)) ** 2.5);
          const n = 0.75 + 0.25 * Math.sin(x * 7 + ph) * Math.cos(z * 6 - ph);
          return [x * hx * 1.15, e * H * n - 0.6 + (e > 0 ? 0.6 : -1), z * hz * 1.15];
        }, { su: hx * 2.3, sv: hz * 2.3, ao: (u, v) => 0.6 + 0.4 * (1 - Math.abs(u * 2 - 1)) * (1 - Math.abs(v - 0.5)) });
        const n = Math.min(40, 8 + Math.floor(hx * hz / 6));
        for (let i = 0; i < n; i++) {
          const x = (r() * 2 - 1) * hx, z = (r() * 2 - 1) * hz, e = Math.max(0, 1 - Math.max(Math.abs(x / hx), Math.abs(z / hz)) ** 2.5);
          const sz = 0.3 + r() * Math.min(2.2, 0.6 + H * 0.4);
          b.set({ tex: i % 3 ? tex : 'rubble', color: i % 3 ? colr : 0x6a645c, wear: 0.9 });
          b.push(); b.move(x, e * H * 0.8, z, r() * 6.3); b.rotX(r() * 1.5); b.rotZ(r());
          if (i % 5 === 0) b.box(0, -0.1, 0, sz * 3, 0.25, 0.3, ''); else b.taper(0, -sz * 0.4, 0, sz * 1.4, sz, sz, sz * 0.7, sz * 0.7, sz * 0.2);
          b.pop();
        }
        b.solid(0, 0, hx * 1.6, hz * 1.6, -2, H * 0.75, { gable: (H * 0.75) / Math.max(hx * 0.8, 0.1), surface: 'concrete' });
      });
    }
    for (const k of b.colliders) s.cols.add(k, true);
    c.rubble = new THREE.Mesh(b.build(), baseMat); c.rubble.receiveShadow = true; c.rubble.castShadow = true;
    s.group.add(c.rubble);
  }

  function impact(i: ImpactInfo) {
    if (!i || !(i.power > 0)) return;
    for (const s of sites) {
      const reach = s.radius + i.radius + 10;
      if (i.point.distanceToSquared(s.center) > reach * reach) continue;
      _p.subVectors(i.point, s.origin);
      const R = Math.max(1, i.radius);
      const best = new Map<number, number>();
      let touched = false;
      s.cols.near(_p.x, _p.y, _p.z, R + 0.5, (c, d) => {
        touched = true;
        if (c.rubble || c.chunk === 0) return;
        best.set(c.chunk, Math.min(best.get(c.chunk) ?? Infinity, d));
      });
      // chunks without colliders (signs, masts, trim)
      for (const c of s.chunks) {
        if (c.def.indestructible || c.state !== 'up' || best.has(c.def.id)) continue;
        const { min, max } = c.def;
        const d = Math.hypot(Math.max(min[0] - _p.x, 0, _p.x - max[0]), Math.max(min[1] - _p.y, 0, _p.y - max[1]), Math.max(min[2] - _p.z, 0, _p.z - max[2]));
        if (d <= R) { best.set(c.def.id, d + R * 0.5); touched = true; }
      }
      if (!touched) continue;
      ensureDamage(s); s.lastHit = clock;
      const pw = i.power * (s.def.fragility ?? 1);
      const hot = i.type === 'fire' || i.type === 'energy' || i.type === 'electric' || i.type === 'radiation' || i.type === 'shadow';
      const scorchR = Math.min(25, Math.max(1.2, R * 0.8 + i.power * 0.06));
      const hole = i.power >= 12 ? Math.min(canCollapse ? 10 : 5, 0.6 + i.power * 0.07 + R * 0.15) : 0;
      if (i.power >= 3) addHit(s, _p, Math.max(scorchR, hole * 1.8), hole, i.type === 'cold' ? 0 : hot ? 1 : 0.55, i.type === 'cold' ? 1 : 0);
      let first: Chunk | undefined;
      for (const [id, d] of best) {
        const c = s.chunks[id]; if (!c || c.state !== 'up' || c.def.indestructible) continue;
        first ??= c;
        const fall = 1 - 0.5 * Math.min(1, d / R);
        // power 40 fells a house (~80 hp), 90 brings down a tower section (~600 hp)
        c.hp -= 90 * Math.pow(pw / 40, 2.4) * fall;
        if (!canCollapse) c.hp = Math.max(c.hp, c.def.hp * 0.01);
        if (c.hp <= 0) collapse(s, c, i.dir, !!i.byPlayer); else writeChunk(s, c);
      }
      if (i.power >= 5) ctx.destruction?.debris?.(i.point, first?.def.surface ?? 'concrete', Math.min(40, 4 + i.power * 0.5), 6 + i.power * 0.25, i.dir);
      if (first && first.state === 'up') ctx.events?.emitAny?.('landmark:damaged', { id: s.def.id, part: first.def.name, destroyed: false, point: i.point.clone() });
    }
  }

  function repair(s: Site) {
    for (const c of s.chunks) {
      c.hp = c.def.hp; c.fall = 0; c.state = 'up'; c.pivot = undefined;
      if (c.rubble) { s.group.remove(c.rubble); c.rubble.geometry.dispose(); c.rubble = undefined; }
    }
    s.cols.clearRubble(); for (const k of s.cols.cols) k.on = true;
    s.hits = [];
    for (const m of s.meshes) if (m) { m.material = baseMat; m.customDepthMaterial = baseDepth; }
    s.mat?.dispose(); s.depth?.dispose(); s.dmg?.tex.dispose(); s.mat = s.depth = s.dmg = null;
    refreshGlare(s);
    ctx.events?.emitAny?.('landmark:repaired', { id: s.def.id });
  }
  const offRepair = ctx.events?.onAny?.('landmarks:repair', (e?: { id?: string }) => { for (const s of sites) if (s.dmg && (!e?.id || e.id === s.def.id)) repair(s); });

  // ---------- queries ----------
  const hitOut = { t: 0, nx: 0, ny: 0, nz: 0, c: null as Col | null };
  const nrm = { x: 0, y: 0, z: 0 };
  const inXZ = (s: Site, x: number, z: number, m: number) => { const lx = x - s.origin.x, lz = z - s.origin.z, c = s.cols; return lx > c.minX - m && lx < c.maxX + m && lz > c.minZ - m && lz < c.maxZ + m; };

  function setLod(s: Site, lod: number) {
    const m = buildLod(s, lod);
    for (let i = 0; i < 3; i++) if (s.meshes[i]) s.meshes[i]!.visible = s.meshes[i] === m;
    s.lod = lod;
  }

  const api: Landmarks3 = {
    landmarks: sites.map((s): Landmark => ({ id: s.def.id, name: s.name, position: s.origin.clone(), radius: SITES[s.def.id][3] })),
    exclusions: sites.flatMap((s) => [{ id: s.def.id, x: s.origin.x, z: s.origin.z, radius: SITES[s.def.id][3] }, ...[...(s.def.exclude ?? []), ...coverOutside(s)].map(([x, z, r]) => ({ id: s.def.id, x: s.origin.x + x, z: s.origin.z + z, radius: r }))]),
    raycast(origin: Vec3, dir: Vec3, maxDist: number): RayHit | null {
      let best: RayHit | null = null, lim = maxDist;
      for (const s of sites) {
        _p.subVectors(s.center, origin);
        const t = _p.dot(dir); if (t < -s.radius - 20 || t - s.radius - 20 > lim) continue;
        if (_p.lengthSq() - t * t > (s.radius + 20) ** 2) continue;
        if (s.cols.raycast(origin.x - s.origin.x, origin.y - s.origin.y, origin.z - s.origin.z, dir.x, dir.y, dir.z, lim, hitOut)) {
          lim = hitOut.t;
          best = { point: origin.clone().addScaledVector(dir, lim), normal: new THREE.Vector3(hitOut.nx, hitOut.ny, hitOut.nz), dist: lim, surface: hitOut.c!.surface, object: { landmark: s.def.id, part: s.chunks[hitOut.c!.chunk]?.def.name } };
        }
      }
      return best;
    },
    collide(pos: Vec3, radius: number, height: number, outNormal?: Vec3) {
      let hit = false;
      for (const s of sites) {
        if (!inXZ(s, pos.x, pos.z, radius)) continue;
        _p.subVectors(pos, s.origin);
        if (s.cols.collide(_p, radius, height, nrm)) { pos.addVectors(_p, s.origin); outNormal?.set(nrm.x, nrm.y, nrm.z); hit = true; }
      }
      return hit;
    },
    floorHeight(x: number, z: number, y: number) {
      let best: number | null = null;
      for (const s of sites) {
        if (!inXZ(s, x, z, 0)) continue;
        const f = s.cols.floor(x - s.origin.x, z - s.origin.z, (y ?? Infinity) - s.origin.y);
        if (f !== null && (best === null || f + s.origin.y > best)) best = f + s.origin.y;
      }
      return best;
    },
    update(dt: number) {
      clock += dt;
      if (!registered && ctx.destruction?.register) registered = ctx.destruction.register({ impact }) ?? (() => {});
      const cam = ctx.camera.position;
      let built = false;
      for (const s of sites) {
        const d = Math.max(0, cam.distanceTo(s.center) - s.radius * 0.6);
        const [l0, l1] = s.def.lod ?? [250, 1200];
        const hyst = (k: number) => (s.lod <= k ? 1.15 : 1);
        let want = d < l0 * qScale * hyst(0) ? 0 : d < l1 * qScale * hyst(1) ? 1 : 2;
        if (ctx.quality === 'low' && want === 0 && d > l0 * 0.25) want = 1;
        if (forced !== null) want = forced;
        if (want !== s.lod && (s.meshes[want] || !built || forced !== null)) { if (!s.meshes[want]) built = true; setLod(s, want); }
        if (s.meshes[0] && want === 2 && d > l1 * 2 && forced === null) { const m = s.meshes[0]; s.group.remove(m); m.geometry.dispose(); s.meshes[0] = null; }
        if (s.glare) s.glare.visible = sh.uNight.value > 0.02 || s.lights.some((l) => l.blink > 0);
        if (s.dmg) {
          for (const c of s.chunks) if (c.state === 'falling') {
            c.fall = Math.min(1, c.fall + dt / (c.pivot ? 6 : Math.min(4, 1.2 + c.h / 40)));
            if (c.fall >= 1) c.state = 'down';
            writeChunk(s, c);
          }
          if (d > 900 && clock - s.lastHit > 90) repair(s);
        }
      }
      glareMat.uniforms.uScale.value = (ctx.render?.renderer?.domElement?.height ?? 800) * 0.5 * ctx.camera.projectionMatrix.elements[5];
      lightTick -= dt;
      if (lightTick <= 0 && maxLights > 0 && ctx.render?.light) {
        lightTick = 0.5;
        const night = sh.uNight.value > 0.3;
        const cand: { s: Site; i: number; d: number }[] = [];
        if (night) for (const s of sites) {
          if (cam.distanceTo(s.center) > s.radius + 250) continue;
          s.lights.forEach((l, i) => { if (l.intensity > 0 && (l.chunk === 0 || s.chunks[l.chunk]?.state === 'up')) cand.push({ s, i, d: world(s, ...l.p).distanceTo(cam) }); });
        }
        cand.sort((a, b) => a.d - b.d);
        const keep = cand.slice(0, maxLights);
        for (const s of sites) for (const [i, h] of s.live) if (!keep.some((k) => k.s === s && k.i === i)) { h.release(); s.live.delete(i); }
        for (const k of keep) if (!k.s.live.has(k.i)) { const l = k.s.lights[k.i]; const h = ctx.render.light(world(k.s, l.p[0], Math.max(l.p[1], k.s.ground(l.p[0], l.p[2]) + 2.5), l.p[2]).clone(), l.color, Math.min(2.5, 0.6 + l.intensity / 80), Math.min(45, l.range), Infinity); if (h) k.s.live.set(k.i, h); }
      }
    },
    dispose() {
      registered?.(); offRepair?.();
      for (const id of hidden) (ctx.world as { buildings?: { setHidden(id: number, h: boolean): void } }).buildings?.setHidden(id, false);
      for (const s of sites) { repair(s); for (const h of s.live.values()) h.release(); for (const m of s.meshes) m?.geometry.dispose(); s.glare?.geometry.dispose(); }
      ctx.scene.remove(root); baseMat.dispose(); baseDepth.dispose(); glareMat.dispose(); sh.dispose();
    },
    debug: {
      sites: sites.map((s) => ({ id: s.def.id, origin: s.origin, views: s.def.views })),
      forceLod(l) { forced = l; if (l !== null) for (const s of sites) setLod(s, l); },
      repairAll() { for (const s of sites) if (s.dmg) repair(s); },
      stats: () => sites.map((s) => ({ id: s.def.id, lod: s.lod, tris: (s.meshes[s.lod]?.geometry.index?.count ?? 0) / 3, chunks: s.chunks.length - 1, down: s.chunks.filter((c) => c.state !== 'up').length, colliders: s.cols.cols.length })),
    },
  };
  if (ctx.destruction?.register) registered = ctx.destruction.register({ impact }) ?? (() => {});
  return api;
}

function makeGlareMaterial(sh: Shared) {
  return new THREE.ShaderMaterial({
    uniforms: { uNight: sh.uNight, uTime: sh.uTime, uScale: { value: 800 } },
    vertexShader: /* glsl */`
      attribute vec3 aC; attribute vec2 aP; uniform float uNight; uniform float uTime; uniform float uScale; varying vec3 vC;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float on = uNight;
        if (aP.y > 0.0) on = max(uNight, 0.03) * smoothstep(0.35, 0.65, sin(uTime * aP.y) * 0.5 + 0.5);
        float d = max(-mv.z, 1.0);
        mv.xyz += normalize(-mv.xyz) * min(d * 0.5, aP.x * 0.6 + 0.5);
        float px = aP.x * uScale / d * 2.5;
        float sz = clamp(px, 5.0, 160.0);
        vC = aC * on * clamp(px / 5.0, 0.25, 1.0);
        gl_PointSize = aP.x > 0.0 && on > 0.01 ? sz : 0.0;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vC;
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0; float r = length(q);
        float a = exp(-r * r * 18.0) * 2.0 + exp(-r * 4.0) * 0.35 * (1.0 - smoothstep(0.6, 1.0, r));
        gl_FragColor = vec4(vC * a, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    // keep destination alpha: the engine stores material data there
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor, depthWrite: false, transparent: true,
  });
}
