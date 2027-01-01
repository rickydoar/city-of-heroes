import type { RoadPath, WorldSystem } from '@/contracts';
import { fetchBin } from './assets';
import { Grid } from './util';

/** Extra road facts beyond the contract. */
export interface RoadInfo {
  oneway: boolean; lanes: number; bridge: boolean; walk: boolean;
  /** Painted layout: shoulder on each side and total lane count. */
  shoulder: number;
  service: boolean; steps: boolean; heavyRail: boolean; transit: boolean; bike: boolean;
  walkW: number; cut0: number; cut1: number; deck?: boolean;
}

/** Reads optional fields on RoadPath, or the San Francisco world's own road table when present. */
export class RoadFacts {
  private table: any = null; private col: any = null;
  /** Height of drawn road and sidewalk above the collision floor. */
  roadLift = 0; walkLift = 0;
  /** The world already paints street light pools. */
  litGround = false;
  constructor(world: WorldSystem) {
    const w = world as any, r = w.data?.r;
    if (r?.f && r.lanes && r.kind && r.w && typeof w.col?.roadsNear === 'function') {
      this.table = r; this.col = w.col; this.roadLift = 0.07; this.walkLift = 0.16; this.litGround = true;
    }
  }
  get known() { return !!this.table; }
  lookup(x: number, z: number, rad: number, list: RoadPath[]): (RoadInfo | null)[] {
    let ids: number[] | null = null;
    if (this.table) { try { ids = this.col.roadsNear(x, z, rad); if (ids!.length !== list.length) ids = null; } catch { ids = null; } }
    return list.map((rp, i) => {
      const o = rp as any;
      if (ids && Math.abs(this.table.w[ids[i]] - rp.width) < 0.01) {
        const k = ids[i], f = this.table.f[k], kind = this.table.kind[k], ln = this.table.lanes[k];
        return make(rp, kind, !!(f & 2), ln & 15, !!(f & 1), !!(f & 8), f, ln >> 4);
      }
      if (o.oneway !== undefined || o.lanes !== undefined) {
        const kind = ['highway', 'major', 'street', 'path', 'cablecar', 'rail'].indexOf(rp.kind);
        const r = make(rp, kind, !!o.oneway, o.lanes ?? 0, !!o.bridge, o.sidewalk ?? true, 0, 3);
        r.deck = !!o.deck;
        if (r.deck) r.shoulder = Math.max(0, (rp.width - r.lanes * (o.laneW ?? 3.5)) / 2);
        return r;
      }
      return null;
    });
  }
}
function make(rp: RoadPath, kind: number, oneway: boolean, lanes: number, bridge: boolean, walk: boolean, f: number, jn: number): RoadInfo {
  const hw = rp.width / 2;
  return {
    oneway, lanes, bridge, walk, shoulder: kind === 0 ? 1 : hw < 4 ? 0.4 : oneway ? 1.2 : 2.3,
    service: kind === 6, steps: kind === 7, heavyRail: kind === 5 && !!(f & 16), transit: !!(f & 32), bike: !!(f & 128),
    walkW: kind === 1 ? 3.6 : 3.0, cut0: jn & 1 ? 8 : 0, cut1: jn & 2 ? 8 : 0,
  };
}

export interface Spot { k: string; x: number; z: number }

/** Surveyed positions of signals and street furniture. */
export class Survey {
  private grid = new Grid<Spot>(32);
  private ctl = new Grid<Spot>(32);
  static async load(): Promise<Survey | null> {
    try {
      const { meta, body } = await fetchBin('geo.bin');
      const q = new Int16Array(body.buffer, body.byteOffset, body.byteLength >> 1), s = new Survey();
      for (const k in meta.layers) {
        const [o, n] = meta.layers[k], g = k === 'signal' || k === 'sigcross' || k === 'stop' ? s.ctl : s.grid;
        for (let i = o; i < o + n; i++) { const x = q[i * 2] * meta.scale, z = q[i * 2 + 1] * meta.scale; g.insert(x, z, { k, x, z }); }
      }
      return s;
    } catch (e) { console.warn('[city] survey unavailable', e); return null; }
  }
  near(x: number, z: number, r: number, out: Spot[] = []) {
    out.length = 0;
    this.grid.each(x, z, r, (s) => { if (Math.abs(s.x - x) <= r && Math.abs(s.z - z) <= r) out.push(s); });
    return out;
  }
  /** Junction control from survey data: 2 signal, 1 stop, 0 none. */
  control(x: number, z: number, r: number) {
    let c = 0;
    this.ctl.each(x, z, r, (s) => {
      const d = Math.hypot(s.x - x, s.z - z);
      if (s.k === 'signal' ? d < r * 0.8 : s.k === 'sigcross' && d < r) c = 2;
      else if (s.k === 'stop' && d < r && c < 1) c = 1;
    });
    return c;
  }
  any(x: number, z: number, r: number) { let n = 0; this.ctl.each(x, z, r, () => { n++; }); return n; }
}

/** Bridge decks published by the landmarks module, wherever the host exposes them. */
export const isDeck = (d: any) => d?.points?.length > 1 && (d.deck === true || (typeof d.bridge === 'string' && typeof d.id === 'string'));
export function findDecks(ctx: any): RoadPath[] {
  const src: any[] = [];
  const take = (o: any) => { if (Array.isArray(o)) for (const d of o) if (d?.points?.length > 1) src.push(d); };
  take(ctx.world?.decks); take(ctx.decks);
  for (const l of [ctx.landmarks, (globalThis as any).__game?.landmarks]) {
    if (Array.isArray(l)) for (const s of l) take(s?.decks); else take(l?.decks);
  }
  return [...new Set(src)].map(toDeck);
}
export function toDeck(d: any): RoadPath {
  if (d.deck === true) return d;
  const one = d.oneway === true ? 1 : Number(d.oneway) || 0;
  const width = d.width > 0 ? d.width : 18;
  // matches the lane paint of the Golden Gate (3+3) and Bay Bridge (5) decks
  let lanes = Math.max(1, Math.min(5, Math.round(width / 3.5)));
  if (!one) lanes = Math.max(2, Math.min(6, Math.round(width / 6.3) * 2));
  const laneW = Math.min(width / lanes, one ? 3.66 : 3.15);
  return { points: one < 0 ? [...d.points].reverse() : d.points, width, kind: d.kind ?? 'highway', oneway: !!one, lanes, laneW, bridge: true, sidewalk: false, deck: true } as RoadPath;
}
