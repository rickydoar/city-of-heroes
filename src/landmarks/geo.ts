import * as THREE from 'three';
import type { V2 } from './kit';

const KX = 111320 * Math.cos((37.788 * Math.PI) / 180), KZ = 110574;
/** Shared project projection: x east, z south. */
export const project = (lat: number, lon: number): V2 => [(lon + 122.4075) * KX, -(lat - 37.788) * KZ];
/** rotation.y that points local +Z toward a compass bearing (degrees clockwise from north). */
export const yawFor = (bearing: number) => Math.PI - (bearing * Math.PI) / 180;

export interface Site {
  /** Footprint center. */
  lat: number; lon: number;
  /** Compass bearing that local +Z (the front) faces. Local +X is then 90 degrees counterclockwise of it seen from above (bearing - 90). */
  face: number;
}

export function siteFrame(s: Site, y = 0) {
  const [x, z] = project(s.lat, s.lon);
  return new THREE.Matrix4().makeRotationY(yawFor(s.face)).setPosition(x, y, z);
}
/** Convert a lat/lon to [x,z] in a site's local frame. */
export function toLocal(s: Site, lat: number, lon: number): V2 {
  const [cx, cz] = project(s.lat, s.lon), [x, z] = project(lat, lon), a = yawFor(s.face), c = Math.cos(a), n = Math.sin(a);
  const dx = x - cx, dz = z - cz;
  return [dx * c - dz * n, dx * n + dz * c];
}
/** Local rotation.y for an object whose own +Z should face `bearing`. */
export const relYaw = (s: Site, bearing: number) => yawFor(bearing) - yawFor(s.face);
