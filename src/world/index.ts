import * as THREE from 'three';
import type { GameContext, GameModule, WorldSystem, Landmark, District, RoadPath, RayHit, SurfaceKind, Vec3, ImpactInfo, BuildingAccess } from '@/contracts';
import { loadWorld, WorldData, LAT0, LON0, M_LAT, M_LON, RF, RK, assetUrl } from './data';
import { Gfx, QUALITY } from './gfx';
import { cityMaterial } from './cityShader';
import { TerrainView } from './terrain';
import { roadMaterial, emitDecks } from './roads';
import { createWater } from './water';
import { Collider } from './collide';
import { buildingAccess } from './access';
import { Streamer } from './stream';
import { Geo } from './mesh';
import { GLASS_TINTS, setShops } from './buildings';

const SPANS = new Set(['bay-bridge', 'golden-gate-bridge']);
const STARTER = 'rincon-waterfront';
const WHITE = new THREE.Color(1, 1, 1);
const KINDS: RoadPath['kind'][] = ['highway', 'major', 'street', 'path', 'cablecar', 'rail', 'street', 'path', 'path'];

export class World implements WorldSystem, GameModule {
  bounds: WorldSystem['bounds'];
  seaLevel = 0;
  landmarks: Landmark[];
  districts: District[];
  startPoint: Vec3;
  buildings!: BuildingAccess;
  /** Extra: opening view direction (yaw 0 faces north). */
  startYaw: number;
  /** Extra: opening sun bearing. Runs along the SoMa grid and side-lights the skyline seen from the start. */
  sunBearing = 216;
  /** Extra: landmark footprints kept clear; the engine appends more. */
  exclusions: { id: string; x: number; z: number; radius: number }[];
  /** Extra: suggested site of the origin accident, in open water off the promenade. */
  originSite: Vec3;
  /** Extra: attribution for every data source. */
  credits: { name: string; license: string; url: string }[];
  root = new THREE.Group();
  gfx: Gfx; col: Collider; terrain: TerrainView; stream!: Streamer;
  cityMat!: THREE.Material; roadMat!: THREE.Material;
  water!: Awaited<ReturnType<typeof createWater>>;
  private roadCache = new Map<number, RoadPath>();
  private mapImg = new Image(); private mapCanvas?: HTMLCanvasElement;
  private camPos = new THREE.Vector3();

  constructor(public ctx: GameContext, public data: WorldData) {
    const m = data.m, [minX, minZ, maxX, maxZ] = m.bounds;
    this.bounds = { minX, maxX, minZ, maxZ };
    this.gfx = new Gfx(ctx, QUALITY[ctx.quality] ?? QUALITY.high, m.bounds);
    this.col = new Collider(data);
    const at = (x: number, z: number) => new THREE.Vector3(x, Math.max(0, this.col.surface(x, z)), z);
    this.districts = m.districts.map((d) => ({ id: d.id, name: d.name, center: at(d.x, d.z), radius: d.r, minLevel: d.min, maxLevel: d.max }));
    this.landmarks = m.places.map((p) => ({ id: p.id, name: p.name, position: at(p.x, p.z), radius: p.r }));
    this.startPoint = at(m.start[0], m.start[2]);
    this.startPoint.y = Math.max(this.startPoint.y, this.col.paved(this.startPoint.x, this.startPoint.z));
    this.startYaw = Math.atan2(-(1000 - m.start[0]), -(-560 - m.start[2]));
    this.exclusions = m.exclusions.map((e) => ({ id: e.id, x: e.x, z: e.z, radius: e.r }));
    this.originSite = at(m.origin_site[0], m.origin_site[2]);
    // The baked districts put the start on Rincon Hill (level 4+), so carve out level 1 shoreline around it.
    const home = this.districtAt(this.startPoint.x, this.startPoint.z);
    if (home && home.minLevel > 1) this.districts.push({ id: STARTER, name: 'Rincon Waterfront', center: at((this.startPoint.x + this.originSite.x) / 2, (this.startPoint.z + this.originSite.z) / 2), radius: 380, minLevel: 1, maxLevel: 8 });
    this.credits = Object.values(m.sources).filter((s) => s.license).map((s) => ({ name: s.name, license: s.license, url: s.url }));
    this.terrain = new TerrainView(data, this.gfx);
    this.root.name = 'world';
    this.mapImg.src = assetUrl('map.webp');
  }

  async init(progress: (f: number, l: string) => void) {
    progress(0.65, 'Loading materials');
    await Promise.all([this.gfx.load(), this.terrain.init(), createWater(this.data, this.gfx, this.terrain.craters, this.terrain.craterN).then((w) => (this.water = w))]);
    setShops(await (await fetch(assetUrl('tex/shops.json'))).json());
    this.cityMat = cityMaterial(this.gfx, GLASS_TINTS);
    this.roadMat = roadMaterial(this.gfx, this.terrain.craters, this.terrain.craterN);
    this.stream = new Streamer(this.data, this.gfx, this.col, this.cityMat, this.roadMat);
    this.buildings = buildingAccess(this.data, this.col, this.stream, this.gfx, this.cityMat);
    const g = new Geo(65536); emitDecks(g, this.data);
    const decks = new THREE.Mesh(g.build(), this.cityMat); decks.receiveShadow = true; decks.castShadow = this.gfx.q.shadows;
    this.root.add(this.terrain.group, this.water.group, decks, this.stream.group);
    this.ctx.scene.add(this.root);
    progress(0.85, 'Building the Embarcadero');
    await new Promise((r) => setTimeout(r, 0));
    // build the start area now; the rest streams in
    this.terrain.update(this.startPoint, 0); this.stream.update(this.startPoint, Infinity, 700); this.water.update(this.startPoint);
    progress(1, 'San Francisco ready');
  }

  /** Synchronously build everything visible from p. */
  settle(p: Vec3) {
    this.terrain.update(p, Infinity); this.stream.update(p, Infinity);
    this.water.update(p);
  }

  /** Extra: cut holes in terrain and road rendering and scorch around them. cut=false only scorches. */
  setGroundCuts(list: { x: number; z: number; r: number; cut?: boolean; scorch?: number }[]) {
    const c = this.terrain.craters.value, n = Math.min(list.length, c.length);
    for (let i = 0; i < n; i++) { const k = list[i], s = Math.max(0.01, k.scorch ?? 1); c[i].set(k.x, k.z, k.r, k.cut === false ? -s : s); }
    this.terrain.craterN.value = n;
  }

  update(dt: number) {
    const u = this.gfx.u;
    if (!this.ctx.render?.uniforms?.time) u.uTime.value += dt;
    const night = u.uNight.value as number;
    const fog = u.uFogCol.value as THREE.Color;
    const ru = this.ctx.render?.uniforms as any;
    const sc: THREE.Color | undefined = ru?.sunColor?.value;
    const sun = u.uSunCol.value as THREE.Color, amb = u.uAmb.value as THREE.Color;
    if (sc) { const m = Math.max(sc.r, sc.g, sc.b, 1e-3); sun.setRGB(sc.r / m, sc.g / m, sc.b / m); }
    if (ru?.skyFill && ru.interiorGlow) {
      const s: THREE.Color = ru.skyFill.value, gr: THREE.Color = ru.groundFill.value;
      amb.setRGB(s.r * 0.55 + gr.r * 0.35, s.g * 0.55 + gr.g * 0.35, s.b * 0.55 + gr.b * 0.35).multiplyScalar(1 - night * 0.9);
      u.uGlow.value = ru.interiorGlow.value;
      sun.multiplyScalar(Math.min(1, (sc ? Math.max(sc.r, sc.g, sc.b) : 5) / 4));
      (this.ctx.render as any).groundLevel = Math.max(0, this.col.ground(this.camPos.x, this.camPos.z));
    } else {
      const fl = Math.max(0.02, fog.r * 0.3 + fog.g * 0.6 + fog.b * 0.1);
      amb.setRGB(fog.r / fl, fog.g / fl, fog.b / fl).lerp(WHITE, 0.5).multiplyScalar(0.8 * (1 - night) + 0.05 * night);
      u.uGlow.value = 0.4 + night * 1.1;
    }
    u.uExt.value = this.cityMat.customProgramCacheKey() !== 'sfw-city' ? 1 : 0;
    const cam = this.ctx.camera; cam.getWorldPosition(this.camPos);
    this.terrain.update(this.camPos, 2);
    this.stream.update(this.camPos);
    this.water.update(this.camPos);
  }

  dispose() {
    this.ctx.scene.remove(this.root);
    this.root.traverse((o: any) => { o.geometry?.dispose(); });
  }

  // ---------- WorldSystem
  geoToWorld(lat: number, lon: number) { const x = (lon - LON0) * M_LON, z = -(lat - LAT0) * M_LAT; return new THREE.Vector3(x, this.groundHeight(x, z), z); }
  worldToGeo(p: Vec3) { return { lat: LAT0 - p.z / M_LAT, lon: LON0 + p.x / M_LON }; }
  groundHeight(x: number, z: number) { return this.col.ground(x, z); }
  floorHeight(x: number, z: number, y?: number) { return this.col.floor(x, z, y ?? Infinity); }
  /** Extra: `groundHeight` raised to the pavement drawn over it. */
  pavedHeight(x: number, z: number) { return this.col.paved(x, z); }
  isWater(x: number, z: number) { return this.col.isWater(x, z); }
  surfaceAt(x: number, z: number): SurfaceKind { return this.col.surfaceKind(x, z); }
  raycast(o: Vec3, d: Vec3, max: number): RayHit | null { return this.col.raycast(o, d, max); }
  collide(p: Vec3, r: number, h: number, n?: Vec3) { return this.col.collide(p, r, h, n); }

  districtAt(x: number, z: number): District | null {
    const b = this.bounds;
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return null;
    let best: District | null = null, bd = Infinity;
    for (const d of this.districts) {
      let q = Math.hypot(d.center.x - x, d.center.z - z) / d.radius;
      if (d.id === STARTER && q < 1) return d;
      if (q >= bd) continue;
      // bridge spans claim only the water beneath them
      if (SPANS.has(d.id) && !this.isWater(x, z)) q += 2;
      if (q < bd) { bd = q; best = d; }
    }
    return bd > 3 && this.isWater(x, z) ? null : best;
  }

  private road(i: number): RoadPath {
    let p = this.roadCache.get(i);
    if (p) return p;
    const r = this.data.r, br = r.f[i] & RF.BRIDGE, pts: Vec3[] = [];
    for (let k = r.vstart[i]; k < r.vstart[i + 1]; k++) {
      const x = r.v[k * 2], z = r.v[k * 2 + 1];
      if (!br && pts.length) { // densify so paths follow hills
        const a = pts[pts.length - 1], n = Math.floor(Math.hypot(x - a.x, z - a.z) / 16);
        for (let s = 1; s <= n; s++) { const t = s / (n + 1), mx = a.x + (x - a.x) * t, mz = a.z + (z - a.z) * t; pts.push(new THREE.Vector3(mx, this.col.surface(mx, mz), mz)); }
      }
      pts.push(new THREE.Vector3(x, br ? r.y[k] : this.col.surface(x, z), z));
    }
    p = { points: pts, width: r.w[i], kind: KINDS[r.kind[i]] };
    if (this.roadCache.size > 4000) this.roadCache.clear();
    this.roadCache.set(i, p);
    return p;
  }
  roadsNear(p: Vec3, r: number) { return this.col.roadsNear(p.x, p.z, r).map((i) => this.road(i)); }

  randomStreetPoint(p: Vec3, r: number): Vec3 {
    const rand = this.ctx.rand ? () => this.ctx.rand() : Math.random;
    const R = this.data.r;
    for (let rad = Math.max(r, 10), tries = 0; tries < 5; tries++, rad *= 2) {
      const list = this.col.roadsNear(p.x, p.z, rad).filter((i) => !(R.f[i] & RF.BRIDGE) && (R.kind[i] === RK.MAJOR || R.kind[i] === RK.STREET || R.kind[i] === RK.PATH || R.kind[i] === RK.SERVICE));
      for (let a = 0; a < 24 && list.length; a++) {
        const i = list[Math.floor(rand() * list.length)], k = R.vstart[i] + Math.floor(rand() * (R.n[i] - 1));
        const ax = R.v[k * 2], az = R.v[k * 2 + 1], dx = R.v[k * 2 + 2] - ax, dz = R.v[k * 2 + 3] - az, l = Math.hypot(dx, dz) || 1;
        const t = rand(), off = (rand() - 0.5) * R.w[i] * 0.7;
        const x = ax + dx * t - (dz / l) * off, z = az + dz * t + (dx / l) * off;
        if (Math.hypot(x - p.x, z - p.z) > rad || this.col.buildingAt(x, z) >= 0 || this.isWater(x, z)) continue;
        return new THREE.Vector3(x, Math.max(this.col.surface(x, z), this.col.pave.at(x, z)), z);
      }
    }
    for (let a = 0; a < 30; a++) {
      const ang = rand() * 6.283, d = Math.sqrt(rand()) * Math.max(r, 20), x = p.x + Math.cos(ang) * d, z = p.z + Math.sin(ang) * d;
      if (this.col.buildingAt(x, z) < 0 && !this.isWater(x, z)) return new THREE.Vector3(x, Math.max(this.col.surface(x, z), this.col.pave.at(x, z)), z);
    }
    return new THREE.Vector3(p.x, Math.max(0, this.floorHeight(p.x, p.z)), p.z);
  }

  getMapCanvas() {
    if (this.mapCanvas) return this.mapCanvas;
    const c = (this.mapCanvas = document.createElement('canvas')); c.width = c.height = 2048;
    const g = c.getContext('2d')!;
    g.fillStyle = '#263e54'; g.fillRect(0, 0, 2048, 2048);
    const draw = () => g.drawImage(this.mapImg, 0, 0, 2048, 2048);
    if (this.mapImg.complete && this.mapImg.naturalWidth) draw(); else this.mapImg.addEventListener('load', draw);
    return c;
  }
}

export async function createWorld(ctx: GameContext, onProgress?: (f: number, label: string) => void): Promise<WorldSystem & GameModule> {
  const progress = onProgress ?? (() => {});
  progress(0.02, 'Loading San Francisco');
  const w = new World(ctx, await loadWorld(progress));
  await w.init(progress);
  return w;
}
