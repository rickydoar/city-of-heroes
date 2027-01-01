import data from './osm.json';
import { project, relYaw, yawFor, type Site } from './geo';
import type { V2 } from './kit';

export interface Footprint { name: string; osm: number; lat: number; lon: number; len: number; wid: number; brg: number; h: number; lv: number; poly: number[][]; color?: string; roof?: string }
/** OpenStreetMap footprints (© OpenStreetMap contributors, ODbL). `poly` is in world [x,z]; `brg` is the compass bearing of the long axis. */
export const FP = data.fp as unknown as Record<keyof typeof data.fp, Footprint>;

/** World [x,z] -> site-local [x,z]. */
export function w2l(s: Site, p: ArrayLike<number>): V2 {
  const [cx, cz] = project(s.lat, s.lon), a = yawFor(s.face), c = Math.cos(a), n = Math.sin(a), dx = p[0] - cx, dz = p[1] - cz;
  return [dx * c - dz * n, dx * n + dz * c];
}
export const polyIn = (s: Site, f: Footprint): V2[] => f.poly.map(p => w2l(s, p));
/** Oriented box of a footprint in a site frame: use `b.at(o.x, 0, o.z, o.rot, ...)` with size w (along x) by d (along z). */
export function boxIn(s: Site, f: Footprint) {
  const [x, z] = w2l(s, project(f.lat, f.lon));
  return { x, z, w: f.len, d: f.wid, rot: relYaw(s, f.brg + 90) };
}
/** Site centered on a footprint. */
export const siteOf = (f: Footprint, face: number): Site => ({ lat: f.lat, lon: f.lon, face });
