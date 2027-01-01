import * as THREE from 'three';
import type { District, Vec3, WorldSystem } from '@/contracts';

const KX = 111320 * Math.cos((37.788 * Math.PI) / 180);
const geo = (lat: number, lon: number) => new THREE.Vector3((lon + 122.4075) * KX, 0, -(lat - 37.788) * 110574);
// Crude SF coastline in lon/lat.
const COAST: [number, number][] = [[37.81, -122.477], [37.806, -122.465], [37.805, -122.44], [37.807, -122.42], [37.808, -122.41], [37.8, -122.398], [37.795, -122.392], [37.788, -122.388], [37.775, -122.387], [37.76, -122.383], [37.75, -122.38], [37.73, -122.37], [37.71, -122.39], [37.70, -122.39], [37.70, -122.505], [37.78, -122.513], [37.788, -122.5]];
const poly = COAST.map(([a, b]) => geo(a, b));
function onLand(x: number, z: number) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if (a.z > z !== b.z > z && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) c = !c; }
  return c;
}
const D: [string, number, number, number, number][] = [['Embarcadero', 37.7955, -122.395, 1, 6], ['Financial District', 37.7946, -122.4005, 1, 10], ['Rincon Hill', 37.787, -122.392, 3, 10], ['South Beach', 37.782, -122.393, 5, 10], ['SoMa', 37.778, -122.405, 8, 15], ['Union Square', 37.788, -122.4075, 8, 15], ['Chinatown', 37.7941, -122.4078, 10, 18], ['North Beach', 37.8003, -122.4102, 10, 18], ["Fisherman's Wharf", 37.806, -122.417, 12, 20], ['Nob Hill', 37.793, -122.416, 18, 25], ['Russian Hill', 37.801, -122.419, 18, 25], ['Civic Center', 37.7793, -122.418, 20, 28], ['Mission Bay', 37.7706, -122.391, 20, 28], ['Mission', 37.7599, -122.4148, 22, 30], ['Marina', 37.802, -122.437, 28, 36], ['Pacific Heights', 37.7925, -122.438, 28, 36], ['Castro', 37.7609, -122.435, 30, 38], ['Haight', 37.7692, -122.448, 32, 40], ['Potrero Hill', 37.7605, -122.4, 30, 40], ['Presidio', 37.7989, -122.466, 38, 48], ['Golden Gate Park', 37.7694, -122.486, 40, 50], ['Richmond', 37.78, -122.48, 40, 50], ['Sunset', 37.753, -122.49, 40, 50], ['Twin Peaks', 37.7544, -122.4477, 40, 50], ['Bayview', 37.73, -122.39, 50, 60]];

export function stubWorld(): WorldSystem & { update(dt: number): void } {
  const bounds = { minX: -9500, maxX: 4500, minZ: -4500, maxZ: 10000 };
  const start = geo(37.7952, -122.3932); start.x -= 25;
  const ground = (x: number, z: number) => (onLand(x, z) ? 3 : -6);
  const districts: District[] = D.map(([name, la, lo, a, b]) => ({ id: name.toLowerCase().replace(/\W/g, ''), name, center: geo(la, lo).setY(3), radius: 650, minLevel: a, maxLevel: b }));


  let map: HTMLCanvasElement | null = null;
  const street = (p: Vec3, rad: number) => { for (let i = 0; i < 30; i++) { const x = p.x + (Math.random() - 0.5) * 2 * rad, z = p.z + (Math.random() - 0.5) * 2 * rad; if (onLand(x, z)) return new THREE.Vector3(x, 3, z); } return new THREE.Vector3(p.x, 3, p.z); };
  return {
    bounds, seaLevel: 0, startPoint: start.setY(3),
    geoToWorld: geo, worldToGeo: (p) => ({ lat: 37.788 - p.z / 110574, lon: p.x / KX - 122.4075 }),
    groundHeight: ground, floorHeight: (x, z) => Math.max(ground(x, z), 0),
    isWater: (x, z) => !onLand(x, z), surfaceAt: (x, z) => (onLand(x, z) ? 'concrete' : 'water'),
    raycast(o, d, max) { if (d.y >= -1e-3) return null; const t = (3 - o.y) / d.y; return t > 0 && t < max ? { point: o.clone().addScaledVector(d, t), normal: new THREE.Vector3(0, 1, 0), dist: t, surface: 'concrete' } : null; },
    collide: () => false,
    landmarks: [{ id: 'ferry', name: 'Ferry Building', position: geo(37.7955, -122.3937), radius: 40 }, { id: 'coit', name: 'Coit Tower', position: geo(37.8024, -122.4058), radius: 20 }, { id: 'gg', name: 'Golden Gate Bridge', position: geo(37.8199, -122.4783), radius: 100 }],
    districts,
    districtAt(x, z) { let best: District | null = null, bd = 1400; for (const d of districts) { const q = Math.hypot(d.center.x - x, d.center.z - z); if (q < bd) { bd = q; best = d; } } return best; },
    roadsNear: () => [], randomStreetPoint: street,
    getMapCanvas() {
      if (map) return map;
      map = document.createElement('canvas'); map.width = 2048; map.height = 2120; const c = map.getContext('2d')!;
      const sx = 2048 / (bounds.maxX - bounds.minX), X = (x: number) => (x - bounds.minX) * sx, Z = (z: number) => (z - bounds.minZ) * sx;
      c.fillStyle = '#16303f'; c.fillRect(0, 0, 2048, 2120);
      c.beginPath(); poly.forEach((p, i) => (i ? c.lineTo(X(p.x), Z(p.z)) : c.moveTo(X(p.x), Z(p.z)))); c.closePath(); c.fillStyle = '#3a3d40'; c.fill(); c.save(); c.clip();
      c.fillStyle = '#34503a'; const gp = geo(37.769, -122.51); c.fillRect(X(gp.x), Z(gp.z) - 60, 5000 * sx, 800 * sx); const pr = geo(37.799, -122.466); c.beginPath(); c.arc(X(pr.x), Z(pr.z), 1300 * sx, 0, 7); c.fill();
      c.strokeStyle = '#55595e'; c.lineWidth = 1.5; for (let x = bounds.minX; x < bounds.maxX; x += 160) { c.beginPath(); c.moveTo(X(x), 0); c.lineTo(X(x), 2120); c.stroke(); } for (let z = bounds.minZ; z < bounds.maxZ; z += 160) { c.beginPath(); c.moveTo(0, Z(z)); c.lineTo(2048, Z(z)); c.stroke(); }
      c.strokeStyle = '#c9a45c'; c.lineWidth = 5; c.beginPath(); const a = geo(37.795, -122.394), b = geo(37.763, -122.435); c.moveTo(X(a.x), Z(a.z)); c.lineTo(X(b.x), Z(b.z)); c.stroke(); c.restore();
      c.strokeStyle = '#c9a45c'; c.beginPath(); const g1 = geo(37.81, -122.477), g2 = geo(37.83, -122.479); c.moveTo(X(g1.x), Z(g1.z)); c.lineTo(X(g2.x), Z(g2.z)); c.stroke();
      return map;
    },
    update() {},
  };
}
