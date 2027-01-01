import * as THREE from 'three';
import type { SurfaceKind, WorldSystem } from '@/contracts';
import type { NatureModule } from '../../src/nature/index';
import { fetchGz, mulberry32, noise2, smooth } from '../../src/nature/util';

/** Test worlds: a staged waterfront grove, a species lineup, or real San Francisco terrain. */
export async function buildWorld(scene: THREE.Scene, params: URLSearchParams, base = './data/') {
const mode = params.get('mode') ?? 'grove';
const url = (f: string) => base + f;
const start = new THREE.Vector3();
// ---- ground ----
const tl = new THREE.TextureLoader();
const T = async (f: string, srgb = false) => { const t = await tl.loadAsync(url(f)); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
const [gc, gn, pc, pn, ac, an, dc, fc] = await Promise.all([T('grass_c.jpg', true), T('grass_n.jpg'), T('pave_c.jpg', true), T('pave_n.jpg'), T('asph_c.jpg', true), T('asph_n.jpg'), T('dry_c.jpg', true), T('dirt_c.jpg', true)]);

const KX = 111320 * Math.cos((37.788 * Math.PI) / 180);
const geoToWorld = (lat: number, lon: number) => new THREE.Vector3((lon + 122.4075) * KX, 0, -(lat - 37.788) * 110574);
let groundHeight: (x: number, z: number) => number, surfaceAt: (x: number, z: number) => SurfaceKind, isWater: (x: number, z: number) => boolean;

function groundMat(mask: THREE.Texture, rect: THREE.Vector4) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { tM: { value: mask }, uRect: { value: rect }, tG: { value: gc }, tGN: { value: gn }, tP: { value: pc }, tPN: { value: pn }, tA: { value: ac }, tAN: { value: an }, tD: { value: dc }, tF: { value: fc } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(position,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vW; uniform sampler2D tM,tG,tGN,tP,tPN,tA,tAN,tD,tF; uniform vec4 uRect;
      float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}`)
      .replace('#include <map_fragment>', `
      vec2 p = vW.xz; vec4 mk = texture2D(tM, (p - uRect.xy) / uRect.zw);
      float nz = n(p*0.05)*0.6+n(p*0.4)*0.4;
      vec3 g = mix(texture2D(tG,p/3.0).rgb, texture2D(tG,p/11.0).rgb, 0.4) * vec3(0.7,0.66,0.62) * (0.75+0.5*nz);
      g = mix(g, texture2D(tD,p/4.0).rgb*0.55, mk.a);
      g = mix(g, texture2D(tF,p/3.0).rgb*0.8, mk.b);
      float pv = smoothstep(0.4,0.6,mk.r), av = smoothstep(0.4,0.6,mk.g);
      vec3 col = mix(g, texture2D(tP,p/3.0).rgb*1.5, pv); col = mix(col, texture2D(tA,p/5.0).rgb*0.8, av);
      diffuseColor.rgb = col;`)
      .replace('#include <normal_fragment_maps>', `
      vec3 tn = mix(mix(texture2D(tGN,p/3.0).xyz, texture2D(tPN,p/3.0).xyz, pv), texture2D(tAN,p/5.0).xyz, av)*2.-1.;
      normal = normalize(normal + (viewMatrix*vec4(tn.x,0.,-tn.y,0.)).xyz*0.8);`);
  };
  return m;
}

type Add = (x: number, z: number, sp: number, h: number) => void;
let layout: [number, number, number, number][] | null = null;

if (mode === 'city') {
  const buf = await fetchGz(url('terrain.bin'));
  const W = 925, H = 1025, X0 = -10000, Z0 = -6400;
  const hs = new Int16Array(buf, 0, W * H), cl = new Uint8Array(buf, W * H * 2);
  const at = (i: number, j: number) => hs[Math.min(H - 1, Math.max(0, j)) * W + Math.min(W - 1, Math.max(0, i))] / 10;
  groundHeight = (x, z) => { const fx = (x - X0) / 16 - 0.5, fz = (z - Z0) / 16 - 0.5, i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j; return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v; };
  const c = (x: number, z: number) => cl[Math.min(H - 1, Math.max(0, Math.floor((z - Z0) / 16))) * W + Math.min(W - 1, Math.max(0, Math.floor((x - X0) / 16)))];
  isWater = (x, z) => c(x, z) === 11;
  surfaceAt = (x, z) => { const k = c(x, z); return k === 11 ? 'water' : k === 10 ? 'asphalt' : k === 0 || k === 8 ? 'concrete' : k === 4 ? 'dirt' : 'grass'; };
  const md = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) { const k = cl[i]; md[i * 4] = k === 0 || k === 8 ? 255 : 0; md[i * 4 + 1] = k === 10 ? 255 : 0; md[i * 4 + 2] = k === 4 ? 255 : k === 2 ? 120 : 0; md[i * 4 + 3] = k === 3 || k === 5 ? 160 : 0; }
  const mt = new THREE.DataTexture(md, W, H); mt.magFilter = mt.minFilter = THREE.LinearFilter; mt.needsUpdate = true;
  const [lat, lon] = (params.get('at') ?? '37.7700,-122.4700').split(',').map(Number);
  const ctr = geoToWorld(lat, lon);
  const S = 6000, seg = 500;
  const g = new THREE.PlaneGeometry(S, S, seg, seg).rotateX(-Math.PI / 2).translate(ctr.x, 0, ctr.z);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, groundHeight(p.getX(i), p.getZ(i)));
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, groundMat(mt, new THREE.Vector4(X0, Z0, W * 16, H * 16)));
  mesh.receiveShadow = true; scene.add(mesh);
  const water = new THREE.Mesh(new THREE.PlaneGeometry(30000, 30000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1c2a2c, roughness: 0.15 }));
  scene.add(water);
  start.set(ctr.x, groundHeight(ctr.x, ctr.z) + Number(params.get('alt') ?? 3), ctr.z);
} else {
  // A waterfront park: promenade with palms along x = 0..10, road beyond, lawn and groves to the west.
  const path = (z: number) => -45 + Math.sin(z / 40) * 14;
  const kind = (x: number, z: number) => (x > 22 ? 4 : x > 12 ? 2 : x > 2 ? 1 : Math.abs(x - path(z)) < 1.6 ? 1 : 0);
  groundHeight = (x, z) => { const k = smooth(-5, -80, x); return 2 + k * (noise2(x / 90, z / 90, 3) * 10 + noise2(x / 30, z / 30, 4) * 1.5) + smooth(-250, -900, x) * noise2(x / 300, z / 300, 8) * 160; };
  isWater = (x) => x > 22;
  surfaceAt = (x, z) => (['grass', 'concrete', 'asphalt', 'dirt', 'water'] as SurfaceKind[])[kind(x, z)];
  const N = 1024, S = 512, md = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = (i / N) * S - S / 2 - 200, z = (j / N) * S - S / 2, k = kind(x, z), o = (j * N + i) * 4;
    md[o] = k === 1 ? 255 : 0; md[o + 1] = k === 2 ? 255 : 0; md[o + 2] = x > -1 && x < 2 ? 200 : 0; md[o + 3] = smooth(-120, -220, x) * 150;
  }
  const mt = new THREE.DataTexture(md, N, N); mt.magFilter = mt.minFilter = THREE.LinearFilter; mt.needsUpdate = true;
  const g = new THREE.PlaneGeometry(1400, 2400, 280, 240).rotateX(-Math.PI / 2).translate(22 - 700, 0, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, groundHeight(p.getX(i), p.getZ(i)));
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, groundMat(mt, new THREE.Vector4(-S / 2 - 200, -S / 2, S, S)));
  mesh.receiveShadow = true; scene.add(mesh);
  const water = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1c2a2c, roughness: 0.12 }));
  water.position.y = 0; scene.add(water);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(1, 3, 2400), new THREE.MeshStandardMaterial({ color: 0x777068, roughness: 0.9 }));
  wall.position.set(21.6, 0.4, 0); scene.add(wall);

  layout = [];
  const r = mulberry32(4);
  if (mode === 'lineup') {
    const hs = [11, 9, 13, 14, 24, 9, 17, 16, 1.6, 1.3];
    let x = -150;
    hs.forEach((h, i) => { layout!.push([x, 0, i, h]); x += i >= 7 ? 8 : i === 2 || i === 3 ? 20 : 15; });
    start.set(-95, 12, 75);
  } else {
    for (let z = -240; z < 240; z += 11) { layout.push([0.5, z, 2, 12 + r() * 2]); }
    for (let z = -200; z < 200; z += 9) if (Math.abs(z) > 14) layout.push([path(z) + 4, z, (Math.floor(z / 60) & 1) ? 0 : 1, 8 + r() * 3]);
    layout.push([-14, -16, 0, 12], [-20, 6, 1, 9], [-70, -30, 3, 15], [-82, -12, 3, 13], [-95, 20, 4, 26], [-104, 32, 4, 28], [-90, 38, 4, 22], [-24, -40, 5, 9], [-75, 50, 6, 18], [-16, 28, 5, 8]);
    for (let i = 0; i < 2600; i++) {
      const x = -60 - r() * 900, z = (r() - 0.5) * 1600;
      if (x > -130 && Math.abs(z) < 80) continue;
      const n = noise2(x / 120, z / 120, 9);
      if (n < 0.45) continue;
      const s = noise2(x / 200, z / 200, 2);
      const sp = s < 0.4 ? 4 : s < 0.55 ? 3 : s < 0.65 ? 6 : r() < 0.5 ? 0 : 5;
      layout.push([x, z, sp, [12, 9, 12, 14, 26, 10, 18][sp] * (0.8 + r() * 0.4)]);
    }
    for (let i = 0; i < 500; i++) {
      const x = -4 - r() * 150, z = (r() - 0.5) * 300;
      if (noise2(x / 15, z / 15, 5) < 0.68 || Math.abs(x - path(z)) < 3 || (x > -30 && Math.abs(z + 2) < 10)) continue;
      layout.push([x, z, r() < 0.7 ? 8 : 9, 1 + r() * 1.2]);
    }
    start.set(8, 1.8, 30);
  }
}

const world = {
  bounds: { minX: -12000, maxX: 8000, minZ: -8000, maxZ: 12000 }, seaLevel: 0, geoToWorld,
  worldToGeo: (p: THREE.Vector3) => ({ lat: 37.788 - p.z / 110574, lon: -122.4075 + p.x / KX }),
  groundHeight, floorHeight: (x: number, z: number) => groundHeight(x, z), isWater, surfaceAt,
  raycast: (o: THREE.Vector3, d: THREE.Vector3, max: number) => { const p = o.clone(); for (let t = 0; t < Math.min(max, 300); t += 0.5) { p.copy(o).addScaledVector(d, t); if (p.y < groundHeight(p.x, p.z)) return { point: p, normal: new THREE.Vector3(0, 1, 0), dist: t, surface: surfaceAt(p.x, p.z) }; } return null; }, collide: () => false, landmarks: [], districts: [], districtAt: () => null, roadsNear: () => [],
  randomStreetPoint: (p: THREE.Vector3) => p.clone().setY(groundHeight(p.x, p.z)), getMapCanvas: () => document.createElement('canvas'), startPoint: start.clone().setY(groundHeight(start.x, start.z)),
} as unknown as WorldSystem;


function install(nature: NatureModule) {
  if (!layout) return;
  const pl = nature.debug.placement, L = layout;
  pl.cells.clear();
  pl.coverAt = (x) => (x < -160 ? 3 : 1);
  pl.custom = (cx, cz, add: Add) => { for (const [x, z, s, h] of L) if (Math.floor(x / 128) === cx && Math.floor(z / 128) === cz) add(x, z, s, h); };
}
return { world, start, install, groundHeight };
}
