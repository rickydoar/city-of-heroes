import * as THREE from 'three';
import type { GameContext, GameModule, Landmark, LandmarkSystem, RoadPath } from '@/contracts';
import { Collision } from './collision';
import { Damage } from './damage';
import { buildBayEast } from './bayEast';
import { GAP, buildBayWest } from './bayWest';
import { Roads } from './roads';
import { planTunnel, tunnelPassage } from './tunnel';
import { buildGoldenGate } from './goldenGate';
import { Segment, Site } from './kit';
import { createLamps } from './lights';
import { createMaterials } from './materials';
import type { Path } from './path';

const KX = 111320 * Math.cos((37.788 * Math.PI) / 180);
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

export interface BridgeSystem extends LandmarkSystem, GameModule {
  /** Deck centrelines for traffic and navigation. */
  decks: (RoadPath & { id: string; bridge: string; oneway: -1 | 0 | 1 })[];
  repairAll(): void;
}

export async function createLandmarks(ctx: GameContext): Promise<BridgeSystem> {
  const M = await createMaterials(ctx);
  const col = new Collision();
  const segs: Segment[] = [];
  const sea = ctx.world.seaLevel ?? 0;
  const ground = (x: number, z: number) => { const h = ctx.world.groundHeight(x, z); return Number.isFinite(h) ? h : sea; };
  const q = { low: 0, medium: 1, high: 2, ultra: 3 }[ctx.quality] ?? 2;
  const lodK = [0.5, 0.75, 1, 1.4][q];
  const root = new THREE.Group(); root.name = 'landmarks2';
  const sites: Site[] = [];
  const roads = new Roads(ctx.world, ground);
  const decks: BridgeSystem['decks'] = [];
  const addDeck = (bridge: string, id: string, P: Path, width: number, oneway: -1 | 0 | 1) => {
    const points: THREE.Vector3[] = [];
    const st = Math.max(1, Math.round(20 / P.step));
    for (let i = 0; i < P.n; i += st) points.push(new THREE.Vector3(P.px[i], P.py[i], P.pz[i]));
    const e = P.n - 1; if (e % st) points.push(new THREE.Vector3(P.px[e], P.py[e], P.pz[e]));
    decks.push({ bridge, id, points, width, kind: 'highway', oneway });
  };
  const make = (id: string, glow: number) => { const s = new Site(id, col, ground, sea, segs, glow, q); s.roads = roads; sites.push(s); return s; };
  const done = (s: Site) => { s.finish(M, q > 0); s.group.add(createLamps(s.lamps, M.S, M.atmos)); root.add(s.group); };

  const gg = make('goldenGate', 5);
  const ggPath = buildGoldenGate(gg);
  addDeck('goldenGate', 'goldenGate', ggPath, 19, 0);
  done(gg);
  await tick();
  const tunnel = planTunnel(ground, GAP), pass = tunnelPassage(ctx, tunnel);
  const bw = make('bayBridgeWest', 2), w = buildBayWest(bw, tunnel);
  addDeck('bayBridge', 'bayBridgeWestUpper', w.up, 17.7, -1); addDeck('bayBridge', 'bayBridgeWestLower', w.lo, 17.7, 1);
  done(bw);
  await tick();
  const be = make('bayBridgeEast', 2), e = buildBayEast(be, tunnel);
  addDeck('bayBridge', 'bayBridgeEastbound', e.eb, 24, 1); addDeck('bayBridge', 'bayBridgeWestbound', e.wb, 24, -1);
  done(be);

  const dmg = new Damage(ctx, M, col, segs);
  root.add(dmg.group);
  ctx.scene.add(root);

  let unreg: (() => void) | undefined;
  const register = () => { if (!unreg && ctx.destruction?.register) unreg = ctx.destruction.register({ impact: (i) => dmg.impact(i) }) ?? (() => {}); };
  register();
  const offRepair = ctx.events?.onAny?.('bridge:repair', () => dmg.repairAll());

  // Landmark positions sit on the deck, at the point nearest the shared map coordinate.
  const lm = (id: string, name: string, lat: number, lon: number, radius: number, P: Path): Landmark =>
    ({ id, name, position: new THREE.Vector3(...P.at(P.nearest((lon + 122.4075) * KX, -(lat - 37.788) * 110574), 0)), radius });
  const landmarks = [lm('goldenGate', 'Golden Gate Bridge', 37.8199, -122.4783, 1400, ggPath), lm('bayBridge', 'Bay Bridge', 37.7983, -122.3778, 1800, w.up)];

  // Bridges carry exclusion radius 0 in the shared landmark list; the world omits its own bridge geometry.
  const exclusions: LandmarkSystem['exclusions'] = [];

  const size = new THREE.Vector2();
  const update = (dt: number) => {
    if (!unreg) register();
    const cam = ctx.camera;
    const h = (ctx.render as any)?.pipeline?.height || ctx.render?.renderer?.getDrawingBufferSize(size).y || 1080;
    M.S.uPx.value = (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)) / h / (cam.zoom || 1);
    for (const s of sites) s.lod(cam.position, lodK);
    dmg.update(dt);
    pass(dt);
  };
  update(0);

  const sys: BridgeSystem & { _debug: unknown } = {
    landmarks, exclusions, decks,
    raycast: (o, d, m) => col.raycast(o, d, m),
    collide: (p, r, h, n) => col.collide(p, r, h, n),
    floorHeight: (x, z, y) => col.floor(x, z, y ?? Infinity),
    repairAll: () => dmg.repairAll(),
    update,
    dispose() {
      unreg?.(); offRepair?.();
      ctx.scene.remove(root);
      root.traverse((o) => { const m = o as THREE.Mesh; if (m.geometry) m.geometry.dispose(); });
      M.dispose();
    },
    _debug: { col, segs, dmg, sites, M, tunnel },
  };
  return sys;
}
