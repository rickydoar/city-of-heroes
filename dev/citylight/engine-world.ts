// Lets the engine boot with the harness city as its world, for testing citylight in the real renderer.
// In a scratch checkout of the engine, create src/world/index.ts containing:
//   export { createWorld } from '../../dev/citylight/engine-world';
import * as THREE from 'three';
import type { GameContext } from '@/contracts';
import { loadCity } from './city';

export async function createWorld(ctx: GameContext) {
  const city = await loadCity(ctx.render.renderer);
  ctx.scene.add(city.group);
  const start = new THREE.Vector3(760, city.groundHeight(760, -590), -590);
  const district = { id: 'fidi', name: 'Financial District', center: start.clone(), radius: 2000, minLevel: 1, maxLevel: 60 };
  const floorHeight = (x: number, z: number, y = Infinity) => {
    const f = city.floorHeight(x, z);
    return f <= y + 0.5 ? f : city.groundHeight(x, z);
  };
  return {
    bounds: city.bounds, seaLevel: 0, startPoint: start, startYaw: Math.atan2(340, -53), sunBearing: 261,
    geoToWorld: (lat: number, lon: number) => new THREE.Vector3((lon + 122.4075) * 87987, 0, -(lat - 37.788) * 110574),
    worldToGeo: (p: THREE.Vector3) => ({ lat: 37.788 - p.z / 110574, lon: -122.4075 + p.x / 87987 }),
    groundHeight: city.groundHeight, floorHeight, isWater: city.isWater,
    surfaceAt: () => 'concrete',
    raycast: (o: THREE.Vector3, d: THREE.Vector3, max: number) => {
      const p = new THREE.Vector3();
      for (let t = 0.5; t < Math.min(max, 2000); t += Math.max(0.5, t * 0.02)) {
        p.copy(o).addScaledVector(d, t);
        if (p.y < city.floorHeight(p.x, p.z)) return { point: p, normal: new THREE.Vector3(0, 1, 0), dist: t, surface: 'concrete' };
      }
      return null;
    },
    collide: () => false,
    landmarks: [], districts: [district], districtAt: () => district, roadsNear: () => [],
    randomStreetPoint: (p: THREE.Vector3) => p.clone(),
    getMapCanvas: () => document.createElement('canvas'),
  };
}
