import * as THREE from 'three';
import type { WorldSystem } from '@/contracts';

/**
 * A low sun only reaches downtown streets when it runs along them. Pick the street-grid
 * axis near the start that lies closest to the natural bearing, nudged off-axis so one
 * row of facades catches the light.
 */
export function gridSunBearing(world: WorldSystem, natural: number): number | null {
  const bins = new Float32Array(90);
  let total = 0;
  for (const r of world.roadsNear(world.startPoint, 900)) {
    if (r.kind !== 'street' && r.kind !== 'major') continue;
    const a = r.points[0], b = r.points[r.points.length - 1];
    if (!a || !b) continue;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (len < 40) continue;
    const deg = (THREE.MathUtils.radToDeg(Math.atan2(b.x - a.x, -(b.z - a.z))) + 360) % 90;
    bins[Math.round(deg) % 90] += len;
    total += len;
  }
  let best = 0, bw = 0;
  for (let i = 0; i < 90; i++) {
    const w = bins[(i + 89) % 90] + bins[i] + bins[(i + 1) % 90];
    if (w > bw) { bw = w; best = i; }
  }
  if (total < 1000 || bw < total * 0.15) return null;
  const diff = ((((best - natural) % 90) + 135) % 90) - 45;
  return (natural + diff + (diff > 0 ? -9 : 9) + 360) % 360;
}

