// Stand-in downtown San Francisco for the test harness, built from real footprints and terrain.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

const url = (f: string) => new URL(`./assets/${f}`, import.meta.url).href;

const FOCUS = [560, -520];
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

class Geo {
  p: number[] = []; n: number[] = []; uv: number[] = []; c: number[] = [];
  col = [1, 1, 1];
  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, w: number, k = 1) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(u, w); this.c.push(this.col[0] * k, this.col[1] * k, this.col[2] * k);
  }
  /** Quad a-b bottom, d-c top, counter-clockwise seen from outside. */
  quad(a: number[], b: number[], c: number[], d: number[], u0: number, u1: number, v0: number, v1: number, k0 = 1, k1 = 1) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    let nx = e1[1] * e2[2] - e1[2] * e2[1], ny = e1[2] * e2[0] - e1[0] * e2[2], nz = e1[0] * e2[1] - e1[1] * e2[0];
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    this.v(a[0], a[1], a[2], nx, ny, nz, u0, v0, k0); this.v(b[0], b[1], b[2], nx, ny, nz, u1, v0, k0); this.v(c[0], c[1], c[2], nx, ny, nz, u1, v1, k1);
    this.v(a[0], a[1], a[2], nx, ny, nz, u0, v0, k0); this.v(c[0], c[1], c[2], nx, ny, nz, u1, v1, k1); this.v(d[0], d[1], d[2], nx, ny, nz, u0, v1, k1);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere();
    return g;
  }
}

type Ring = [number, number][];
function toRing(a: number[], o = 0): Ring {
  const r: Ring = [];
  for (let i = o; i + 1 < a.length; i += 2) r.push([a[i], a[i + 1]]);
  if (r.length > 2 && Math.hypot(r[0][0] - r[r.length - 1][0], r[0][1] - r[r.length - 1][1]) < 0.05) r.pop();
  if (area(r) > 0) r.reverse(); // clockwise in x/z so that a->b faces outward
  return r;
}
function area(r: Ring) { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; }
function centroid(r: Ring): [number, number] { let x = 0, z = 0; for (const p of r) { x += p[0]; z += p[1]; } return [x / r.length, z / r.length]; }
const scaled = (r: Ring, c: [number, number], s: number): Ring => r.map(([x, z]) => [c[0] + (x - c[0]) * s, c[1] + (z - c[1]) * s]);
function offset(r: Ring, d: number): Ring {
  return r.map((p, i) => {
    const a = r[(i + r.length - 1) % r.length], b = r[(i + 1) % r.length];
    const n = (u: number[], v: number[]) => { const dx = v[0] - u[0], dz = v[1] - u[1], l = Math.hypot(dx, dz) || 1; return [-dz / l, dx / l]; };
    const n1 = n(a, p), n2 = n(p, b);
    const k = d / Math.max(0.4, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
    return [p[0] + (n1[0] + n2[0]) * k, p[1] + (n1[1] + n2[1]) * k];
  });
}

function walls(g: Geo, r: Ring, y0: number, y1: number, tile: number, top: Ring = r, v0 = 0, k0 = 1, snap = true) {
  for (let i = 0; i < r.length; i++) {
    const j = (i + 1) % r.length, a = r[i], b = r[j], c = top[j], d = top[i];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.05) continue;
    const u = snap ? Math.max(0.25, Math.round((len / tile) * 4) / 4) : len / tile;
    const h = snap ? Math.max(0.25, Math.round(((y1 - y0) / tile) * 4) / 4) : (y1 - y0) / tile;
    g.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [c[0], y1, c[1]], [d[0], y1, d[1]], 0, u, v0, v0 + h, k0, 1);
  }
}
function cap(g: Geo, r: Ring, y: number, tile = 8, down = false) {
  const tris = THREE.ShapeUtils.triangulateShape(r.map(([x, z]) => new THREE.Vector2(x, z)), []);
  for (const t of tris) {
    let [a, b, c] = t.map((i) => r[i]);
    const cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if ((cr > 0) !== down) [b, c] = [c, b];
    for (const p of [a, b, c]) g.v(p[0], y, p[1], 0, down ? -1 : 1, 0, p[0] / tile, p[1] / tile);
  }
}
function box(g: Geo, x: number, y: number, z: number, w: number, h: number, d: number, rot: number) {
  const cs = Math.cos(rot), sn = Math.sin(rot);
  const r = toRing([[-1, -1], [1, -1], [1, 1], [-1, 1]].flatMap(([i, j]) => [x + (i * w / 2) * cs - (j * d / 2) * sn, z + (i * w / 2) * sn + (j * d / 2) * cs]));
  walls(g, r, y, y + h, 4, r, 0, 0.7, false);
  cap(g, r, y + h, 4);
}

// name, metres per tile
const GLASS: [string, number][] = [['f001', 30], ['f005', 40], ['f006', 22]];
const OFFICE: [string, number][] = [['f019A', 16], ['f021A', 28], ['f022A', 28], ['f024A', 24]];
const MASONRY: [string, number][] = [['f018A', 16], ['f020A', 18], ['f022A', 28]];

export interface City {
  group: THREE.Group;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  groundHeight(x: number, z: number): number;
  floorHeight(x: number, z: number): number;
  isWater(x: number, z: number): boolean;
  flatten(x: number, z: number, r: number): void;
  roads: any[][];
}

export async function loadCity(renderer: THREE.WebGLRenderer): Promise<City> {
  const loader = new THREE.TextureLoader();
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const tex = async (f: string, srgb = false) => {
    const t = await loader.loadAsync(url(f));
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const names = [...new Set([...GLASS, ...OFFICE, ...MASONRY].map((f) => f[0])), 'asphalt', 'pave', 'roof', 'conc', 'grass', 'stone', 'stucco', 'brick'];
  const gl = new GLTFLoader();
  const [horizon, horizonTex, models] = await Promise.all([fetch(url('horizon.bin')).then((r) => r.arrayBuffer()).then((b) => new Int16Array(b)), tex('horizon.jpg'), Promise.all(['street_lamp_01', 'ped-male-suit', 'ped-female-tee'].map((m) => gl.loadAsync(url(m + '.glb'))))]);
  const [data, terrain, mask, sets] = await Promise.all([
    fetch(url('city.json')).then((r) => r.json()),
    fetch(url('terrain.bin')).then((r) => r.arrayBuffer()).then((b) => new Uint16Array(b)),
    tex('mask.jpg'),
    Promise.all(names.map(async (n) => [n, { map: await tex(n + '_c.jpg', true), normalMap: await tex(n + '_n.jpg'), arm: await tex(n + '_a.jpg') }] as const)),
  ]);
  const T = Object.fromEntries(sets);
  const { x0, z0, sx, sz, n } = data.meta;
  const groundHeight = (x: number, z: number) => {
    const fx = Math.min(n - 1.001, Math.max(0, ((x - x0) / sx) * (n - 1))), fz = Math.min(n - 1.001, Math.max(0, ((z - z0) / sz) * (n - 1)));
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * n + i;
    const a = terrain[k] + (terrain[k + 1] - terrain[k]) * u, b = terrain[k + n] + (terrain[k + n + 1] - terrain[k + n]) * u;
    return (a + (b - a) * v) / 100;
  };

  // Collision raster standing in for the world module's floorHeight.
  const R = 1536, tops = new Float32Array(R * R);
  const raster = (r: Ring, h: number) => {
    let za = Infinity, zb = -Infinity;
    for (const p of r) { za = Math.min(za, p[1]); zb = Math.max(zb, p[1]); }
    const cs = sx / R, cz = sz / R;
    for (let j = Math.max(0, Math.floor((za - z0) / cz)); j <= Math.min(R - 1, Math.floor((zb - z0) / cz)); j++) {
      const z = z0 + (j + 0.5) * cz, xs: number[] = [];
      for (let i = 0; i < r.length; i++) {
        const a = r[i], b = r[(i + 1) % r.length];
        if ((a[1] > z) !== (b[1] > z)) xs.push(a[0] + ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]));
      }
      xs.sort((p, q) => p - q);
      for (let i = 0; i + 1 < xs.length; i += 2)
        for (let c = Math.max(0, Math.ceil((xs[i] - x0) / cs - 0.5)); c <= Math.min(R - 1, Math.floor((xs[i + 1] - x0) / cs - 0.5)); c++)
          if (tops[j * R + c] < h) tops[j * R + c] = h;
    }
  };

  const geos = new Map<string, Geo>();
  const G = (k: string) => { let g = geos.get(k); if (!g) geos.set(k, (g = new Geo())); return g; };
  const roof = G('roof'), trim = G('conc'), shop = G('shop'), stone = G('stone'), brick = G('brick');
  const prism = (g: Geo, r: Ring, y0: number, y1: number, tile: number, k0 = 1) => { walls(g, r, y0, y1, tile, r, 0, k0); cap(roof, r, y1); raster(r, y1); };
  const ledge = (r: Ring, y: number, out: number, h: number) => {
    const o = offset(r, out);
    walls(trim, o, y, y + h, 4, o, 0, 0.8, false);
    walls(trim, r, y - 0.01, y, 4, o, 0, 0.5, false);
    walls(trim, o, y + h, y + h + 0.01, 4, r, 0, 1, false);
  };

  for (const b of data.b as number[][]) {
    const [base, top, type, era, facade, podium, theta] = b;
    const r = toRing(b, 7);
    if (r.length < 3) continue;
    const A = Math.abs(area(r)), h = top - base;
    if (A < 12) continue;
    const c = centroid(r);
    const pick = <X,>(a: X[]) => a[Math.floor(rnd() * a.length)];
    let f: [string, number];
    if (facade === 1 || facade === 4 || (h > 60 && era >= 3 && rnd() < 0.75) || (h > 120 && rnd() < 0.5)) f = pick(GLASS);
    else if (h > 35) f = pick(OFFICE);
    else f = pick(type === 7 ? OFFICE : MASONRY);
    const g = G(f[0]);
    const t = 0.8 + rnd() * 0.35, warm = (rnd() - 0.5) * 0.16;
    g.col = [t * (1 + warm), t, t * (1 - warm)];
    const rt = 1.0 + rnd() * 1.3;
    roof.col = [rt, rt, rt * 1.02];
    trim.col = [1.1 * t, 1.1 * t, 1.15 * t];
    const y0 = base - 2;
    let yb = y0;
    if (h > 9 && A > 80) {
      const nearFocus = Math.hypot(c[0] - FOCUS[0], c[1] - FOCUS[1]) < 650;
      const pier = h > 50 || rnd() < 0.6 ? stone : brick;
      pier.col = [t, t, t];
      shop.col = [0.7 + rnd() * 0.5, 0.7 + rnd() * 0.4, 0.8];
      const top0 = Math.max(base, groundHeight(c[0], c[1])) + 4.6;
      walls(shop, r, y0, top0, 6, r, (y0 - top0) / 6, 1, false);
      yb = top0;
      if (r.length < 16) ledge(r, yb - 0.3, 0.4, 0.7);
      if (nearFocus) for (let i = 0; i < r.length; i++) {
        const a = r[i], e = r[(i + 1) % r.length], L = Math.hypot(e[0] - a[0], e[1] - a[1]);
        if (L < 4) continue;
        const k = Math.max(1, Math.round(L / 6)), ang = Math.atan2(e[1] - a[1], e[0] - a[0]);
        for (let q = 0; q <= k; q++) box(pier, a[0] + ((e[0] - a[0]) * q) / k, y0, a[1] + ((e[1] - a[1]) * q) / k, 0.9, top0 - y0, 0.9, ang);
      }
    }
    let crown = r;
    if (h > 70 && A > 500 && (podium > 0 && podium < 0.85 || rnd() < 0.4)) {
      const ph = base + 14 + rnd() * 16;
      prism(g, r, yb, ph, f[1]);
      crown = scaled(r, c, 0.82);
      yb = ph;
    }
    if (h > 90 && rnd() < 0.6) {
      const sh = top - h * 0.12;
      prism(g, crown, yb, sh, f[1]);
      crown = scaled(crown, c, 0.8);
      yb = sh;
    }
    prism(g, crown, yb, top, f[1], yb === y0 ? 0.8 : 1);
    // Vertical fins give nearby towers real relief.
    if (h > 25 && crown.length < 12 && Math.hypot(c[0] - FOCUS[0], c[1] - FOCUS[1]) < 650 && rnd() < 0.6) {
      for (let i = 0; i < crown.length; i++) {
        const a = crown[i], e = crown[(i + 1) % crown.length], L = Math.hypot(e[0] - a[0], e[1] - a[1]);
        if (L < 8) continue;
        const m = Math.round(L / (f[1] / 8)), ang = Math.atan2(e[1] - a[1], e[0] - a[0]);
        for (let q = 0; q <= m; q++) box(trim, a[0] + ((e[0] - a[0]) * q) / m, yb, a[1] + ((e[1] - a[1]) * q) / m, 0.3, top - yb, 0.6, ang);
      }
    }
    if (crown.length < 20 && h > 8) ledge(crown, top - 0.8, h > 40 ? 0.3 : 0.5, 1.3);
    if (A > 150) {
      const k = h > 40 ? 0.16 : 0.1, s = Math.sqrt(A);
      trim.col = [0.9, 0.92, 0.95];
      box(trim, c[0], top, c[1], s * k * 2, h > 60 ? 5 : 2.6, s * k * 1.4, -theta);
      if (A > 400) for (let i = 0; i < 3; i++) box(trim, c[0] + (rnd() - 0.5) * s * 0.45, top, c[1] + (rnd() - 0.5) * s * 0.45, 2 + rnd() * 3, 1.2 + rnd(), 2 + rnd() * 2, -theta);
    }
  }

  for (const l of data.l) {
    const c = l.c as [number, number], r = toRing(l.ring), y = l.base;
    if (l.name.startsWith('Transamerica')) {
      const g = G('stone'); g.col = [1.5, 1.5, 1.55];
      const w = G('f021A'); w.col = [1.7, 1.7, 1.75];
      const steps = 12;
      for (let i = 0; i < steps; i++) {
        const a = i / steps, b = (i + 1) / steps, s = (q: number) => 1 - q * 0.97;
        const ra = scaled(r, c, s(a)), rb = scaled(r, c, s(b));
        walls(i < 9 ? w : g, ra, y + a * 260, y + b * 260, 28, rb, (a * 260) / 28, 1, false);
        raster(rb, y + b * 260);
      }
    } else if (l.name.startsWith('Salesforce')) {
      const g = G('f006'); g.col = [1.3, 1.4, 1.5];
      const cc = centroid(r);
      let prev = r, py = y;
      for (let i = 1; i <= 14; i++) {
        const q = i / 14, s = 1 - 0.42 * Math.pow(q, 2.2), rr = scaled(r, cc, s), yy = y + q * 326;
        walls(g, prev, py, yy, 22, rr, (py - y) / 22, 1, false);
        raster(rr, yy); prev = rr; py = yy;
      }
      cap(roof, prev, py);
    } else {
      const g = G('stone'); g.col = [1.2, 1.2, 1.2];
      for (const p of l.parts) { const pr = toRing(p.ring); if (pr.length > 2 && Math.abs(area(pr)) > 4) prism(g, pr, y - 1 + p.min, y + p.h, 6); }
    }
  }

  const group = new THREE.Group();
  group.name = 'harness-city';
  const mat = (k: string) => {
    if (k === 'shop') return shopMaterial();
    const s = T[k];
    const glass = k === 'f001' || k === 'f005' || k === 'f006';
    const m = new THREE.MeshStandardMaterial({ map: s.map, normalMap: s.normalMap, roughnessMap: s.arm, metalnessMap: s.arm, aoMap: s.arm, roughness: 1, metalness: glass ? 0.9 : 0.5, vertexColors: true });
    m.name = k;
    if (glass) m.color.setScalar(k === 'f006' ? 0.9 : 2.0);
    // Exercises cooperative chaining: the harness adds its own macro variation first.
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vH;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvH = position;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vH;')
        .replace('#include <color_fragment>', `#include <color_fragment>
        float hv = sin(vH.x*0.11+sin(vH.z*0.07)*2.0)*sin(vH.y*0.09+vH.z*0.13);
        diffuseColor.rgb *= 0.93 + 0.1*hv;`);
    };
    m.customProgramCacheKey = () => 'harness-facade';
    return m;
  };
  for (const [k, g] of geos) {
    const m = new THREE.Mesh(g.build(), mat(k));
    m.castShadow = m.receiveShadow = true;
    m.name = k;
    group.add(m);
  }

  // Terrain
  const tg = new THREE.PlaneGeometry(sx, sz, n - 1, n - 1).rotateX(-Math.PI / 2);
  const pos = tg.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const h = terrain[i] / 100;
    pos.setXYZ(i, pos.getX(i) + x0 + sx / 2, h < 0.3 ? -3 : h, pos.getZ(i) + z0 + sz / 2);
  }
  tg.computeVertexNormals();
  mask.flipY = true;
  const gm = new THREE.MeshStandardMaterial({ map: T.asphalt.map, normalMap: T.asphalt.normalMap, roughnessMap: T.asphalt.arm, roughness: 0.9 });
  gm.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { hMask: { value: mask }, hPave: { value: T.pave.map }, hGrass: { value: T.grass.map } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vH;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvH = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vH; uniform sampler2D hMask, hPave, hGrass;')
      .replace('#include <map_fragment>', `
      vec3 mk = texture2D(hMask, vMapUv).rgb;
      vec2 w = vH.xz;
      vec3 asp = texture2D(map, w/4.0).rgb * (0.85 + 0.3*smoothstep(0.06,0.14,texture2D(map, w/53.0, 3.0).r));
      vec3 pv = texture2D(hPave, w/4.0).rgb;
      vec3 gr = texture2D(hGrass, w/6.0).rgb*vec3(0.75,0.62,0.6);
      diffuseColor.rgb = mix(mix(asp*0.75, pv*0.8, mk.r), gr, mk.g);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = 0.88;')
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('vNormalMapUv', '(vH.xz/5.0)'));
  };
  gm.customProgramCacheKey = () => 'harness-ground';
  const ground = new THREE.Mesh(tg, gm);
  ground.receiveShadow = true;
  group.add(ground);

  // Lane markings
  const paint = new Geo();
  for (const r of data.r as any[][]) {
    const [w, lanes, dir] = r;
    if (w < 9) continue;
    for (let i = 4; i + 3 < r.length; i += 2) {
      const ax = r[i], az = r[i + 1], bx = r[i + 2], bz = r[i + 3], L = Math.hypot(bx - ax, bz - az);
      if (L < 20) continue;
      const dx = (bx - ax) / L, dz = (bz - az) / L;
      const strip = (o: number, s0: number, s1: number, wd: number) => {
        const P = (s: number, q: number) => { const x = ax + dx * s - dz * q, z = az + dz * s + dx * q; return [x, groundHeight(x, z) + 0.06, z]; };
        paint.quad(P(s0, o - wd), P(s0, o + wd), P(s1, o + wd), P(s1, o - wd), 0, 1, 0, 1);
      };
      const nl = Math.max(2, Math.min(5, lanes || 2)), lw = Math.min(3.4, (w - 3) / nl);
      for (let k = 1; k < nl; k++) {
        const o = (k - nl / 2) * lw;
        const mid = dir === 0 && k === Math.floor(nl / 2);
        paint.col = mid ? [0.55, 0.38, 0.08] : [0.6, 0.6, 0.58];
        for (let s = 10; s < L - 12; s += mid ? 6 : 9) strip(o, s, s + (mid ? 6 : 3), 0.07);
      }
      paint.col = [0.55, 0.55, 0.53];
      for (let o = -w / 2 + 1; o < w / 2 - 1; o += 1.3) { strip(o, 5, 8, 0.3); strip(o, L - 8, L - 5, 0.3); }
    }
  }
  const pm = new THREE.Mesh(paint.build(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
  pm.receiveShadow = true;
  group.add(pm);

  // Curbs
  const curb = new Geo();
  for (const cr of data.c as number[][]) {
    const r = toRing(cr);
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const segs = Math.max(1, Math.ceil(L / 8));
      for (let q = 0; q < segs; q++) {
        const P = (f: number, dy: number, inset = 0) => {
          const x = a[0] + (b[0] - a[0]) * f, z = a[1] + (b[1] - a[1]) * f;
          const nx = -(b[1] - a[1]) / (L || 1), nz = (b[0] - a[0]) / (L || 1);
          return [x - nx * inset, groundHeight(x, z) + dy, z - nz * inset];
        };
        const f0 = q / segs, f1 = (q + 1) / segs, u = (L / segs) / 3;
        curb.quad(P(f0, -0.3), P(f1, -0.3), P(f1, 0.16), P(f0, 0.16), 0, u, 0, 0.15, 0.6, 1);
        curb.quad(P(f0, 0.16), P(f1, 0.16), P(f1, 0.16, 0.3), P(f0, 0.16, 0.3), 0, u, 0, 0.1);
      }
    }
  }
  const cm = new THREE.Mesh(curb.build(), new THREE.MeshStandardMaterial({ map: T.conc.map, vertexColors: true, roughness: 0.85, color: new THREE.Color(0.9, 0.9, 0.95) }));
  cm.receiveShadow = true;
  group.add(cm);

  const wn = T.roof.normalMap.clone(); wn.repeat.set(900, 900); wn.needsUpdate = true;
  const water = new THREE.Mesh(new THREE.PlaneGeometry(60000, 60000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x0e1a1c, roughness: 0.08, metalness: 0, normalMap: wn, normalScale: new THREE.Vector2(0.25, 0.25) }));
  water.name = 'water';
  group.add(water);
  const HN = 321;
  const hg = new THREE.PlaneGeometry(36000, 36000, HN - 1, HN - 1).rotateX(-Math.PI / 2);
  const fp = hg.attributes.position;
  for (let i = 0; i < fp.count; i++) {
    const x = fp.getX(i), z = fp.getZ(i);
    const inside = x > x0 + 60 && x < x0 + sx - 60 && z > z0 + 60 && z < z0 + sz - 60;
    fp.setY(i, inside || horizon[i] < 1 ? -15 : horizon[i] - 2);
  }
  hg.computeVertexNormals();
  const far = new THREE.Mesh(hg, new THREE.MeshStandardMaterial({ map: horizonTex, roughness: 1 }));
  far.userData.noCityLight = true;
  group.add(far);
  dressStreets(group, data.r, models, groundHeight);

  // Street trees: clustered leaf cards.
  addTrees(group, data.t, groundHeight);

  const idx = (x: number, z: number) => {
    const i = Math.floor(((x - x0) / sx) * R), j = Math.floor(((z - z0) / sz) * R);
    return i < 0 || j < 0 || i >= R || j >= R ? -1 : j * R + i;
  };
  return {
    group, roads: data.r, bounds: { minX: x0, maxX: x0 + sx, minZ: z0, maxZ: z0 + sz },
    groundHeight,
    floorHeight: (x, z) => { const k = idx(x, z); return Math.max(groundHeight(x, z), k < 0 ? 0 : tops[k]); },
    isWater: (x, z) => groundHeight(x, z) < 0.3,
    flatten: (x, z, r) => { for (let a = -r; a <= r; a += 2) for (let b = -r; b <= r; b += 2) { const k = idx(x + a, z + b); if (k >= 0) tops[k] = 0; } },
  };
}

function addTrees(group: THREE.Group, t: number[], gh: (x: number, z: number) => number) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const c = cv.getContext('2d')!;
  for (let i = 0; i < 1400; i++) {
    const a = rnd() * 6.283, r = Math.pow(rnd(), 0.7) * 118 * (0.75 + 0.25 * Math.sin(a * 5)), l = 14 + rnd() * 24;
    c.fillStyle = `hsl(${70 + rnd() * 30},${22 + rnd() * 18}%,${l}%)`;
    c.beginPath(); c.ellipse(128 + Math.cos(a) * r, 128 + Math.sin(a) * r, 4.5, 2.2, rnd() * 3, 0, 6.283); c.fill();
  }
  const map = new THREE.CanvasTexture(cv); map.colorSpace = THREE.SRGBColorSpace;
  const g = new Geo();
  for (let i = 0; i < 40; i++) {
    const d = new THREE.Vector3(rnd() - 0.5, rnd() - 0.4, rnd() - 0.5).normalize();
    const ctr = d.clone().multiplyScalar(0.3 + rnd() * 0.65);
    const u = new THREE.Vector3().crossVectors(d, new THREE.Vector3(rnd() - 0.5, 1, rnd() - 0.5)).normalize().multiplyScalar(0.3);
    const v = new THREE.Vector3().crossVectors(d, u);
    const P = (a: number, b: number) => ctr.clone().addScaledVector(u, a).addScaledVector(v, b);
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
      const p = P(a, b), nn = p.clone().normalize(); nn.y += 0.4; nn.normalize();
      g.v(p.x, p.y, p.z, nn.x, nn.y, nn.z, a * 0.5 + 0.5, b * 0.5 + 0.5, 0.9 + 0.8 * (p.y * 0.5 + 0.5));
    }
  }
  const list: number[][] = [];
  for (let i = 0; i < t.length; i += 4) if (Math.hypot(t[i] - FOCUS[0], t[i + 1] - FOCUS[1]) < 650) list.push([t[i], t[i + 1], Math.min(14, Math.max(5, t[i + 3]))]);
  const leaves = new THREE.InstancedMesh(g.build(), new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide, vertexColors: true, roughness: 0.8 }), list.length);
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.12, 0.2, 1, 5).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0x3b3028, roughness: 1 }), list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
  list.forEach(([x, z, h], i) => {
    const y = gh(x, z), s = h * 0.26;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6);
    leaves.setMatrixAt(i, m.compose(new THREE.Vector3(x, y + h * 0.68, z), q, new THREE.Vector3(s, s * 1.25, s)));
    leaves.setColorAt(i, col.setHSL(0.15 + rnd() * 0.1, 0.2, 0.7 + rnd() * 0.2));
    trunks.setMatrixAt(i, m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, h * 0.6, 1)));
  });
  for (const o of [leaves, trunks]) { o.castShadow = o.receiveShadow = true; o.computeBoundingSphere(); group.add(o); }
}

/** Ground-floor glazing with a cheap interior-mapped room behind each pane. */
function shopMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.08, metalness: 0.5, vertexColors: true });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vH; varying vec3 vHN; varying vec2 vHU;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvH = position; vHN = normal; vHU = uv;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vH; varying vec3 vHN; varying vec2 vHU;\nfloat hh(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}')
      .replace('#include <emissivemap_fragment>', `
      vec2 q = vHU; vec2 id = floor(q) + floor(vH.xz/40.0); vec2 f = fract(q);
      vec3 V = normalize(vH - cameraPosition); vec3 Tg = vec3(-vHN.z, 0.0, vHN.x);
      vec3 rd = vec3(dot(V, Tg), V.y, max(dot(V, -vHN), 0.05));
      vec3 ro = vec3(f*2.0-1.0, 1.0); rd.z = -rd.z;
      vec3 tt = (sign(rd) - ro) / (rd + 1e-4); float tm = min(min(tt.x, tt.y), tt.z);
      vec3 hp = ro + rd*tm; float r1 = hh(id);
      vec3 room = mix(vec3(0.5,0.42,0.33), vec3(0.35,0.38,0.4), r1) * (tm==tt.y ? (rd.y>0.0?1.6:0.5) : tm==tt.x?0.7:0.9);
      float depthK = 1.0 - 0.35*(1.0-hp.z);
      vec2 cellq = floor(hp.xy*vec2(5.0,4.0)+hp.z*2.0);
      float shelf = tm==tt.y ? 1.0 : mix(0.35, 1.0, hh(cellq+id)) ;
      shelf = mix(shelf, 0.8, smoothstep(0.1,0.4,hp.y));
      float lamp = (tm==tt.y && rd.y>0.0) ? 0.4+3.0*step(0.8,fract(hp.x*2.5))*step(0.6,fract(hp.z*2.0)) : 1.0;
      room *= depthK*shelf*lamp*(0.55+0.45*(hp.y*0.5+0.5));
      float frame = step(0.05, fract(f.x*3.0)) * step(0.3, f.y) * step(0.012, abs(f.y-0.8)) * step(f.y, 0.93);
      totalEmissiveRadiance += room * vColor.rgb * (0.04 + 0.22*step(0.5, r1)) * frame * vec3(1.0,0.85,0.65);
      roughnessFactor = mix(0.5, 0.06, frame);`);
  };
  m.customProgramCacheKey = () => 'harness-shop';
  return m;
}

function dressStreets(group: THREE.Group, roads: any[][], models: any[], gh: (x: number, z: number) => number) {
  let lamps = 0, peds = 0;
  const prep = (o: THREE.Object3D) => o.traverse((c: any) => { if (c.isMesh) { c.castShadow = c.receiveShadow = true; } });
  for (const r of roads) {
    const [w, , , , ax, az] = r, bx = r[r.length - 2], bz = r[r.length - 1];
    if (w < 9 || Math.hypot(ax - FOCUS[0], az - FOCUS[1]) > 420) continue;
    const L = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / L, dz = (bz - az) / L;
    for (let s = 14; s < L - 10; s += 32) for (const side of [-1, 1]) {
      const o = (w / 2 + 0.8) * side, x = ax + dx * s - dz * o, z = az + dz * s + dx * o;
      if (lamps++ < 90) { const l = models[0].scene.clone(); l.position.set(x, gh(x, z), z); l.scale.setScalar(1.5); prep(l); group.add(l); }
      if (rnd() < 0.5 && peds++ < 70) {
        const src = models[1 + (peds % 2)], p = cloneSkinned(src.scene);
        const o2 = (w / 2 + 1.6 + rnd() * 1.5) * side, px = ax + dx * (s + 8) - dz * o2, pz = az + dz * (s + 8) + dx * o2;
        p.position.set(px, gh(px, pz), pz); p.rotation.y = Math.atan2(dx, dz) + (rnd() < 0.5 ? 0 : Math.PI);
        const mx = new THREE.AnimationMixer(p); const clip = src.animations.find((a: any) => a.name === 'walk');
        if (clip) { mx.clipAction(clip).play(); mx.update(rnd() * clip.duration); }
        prep(p); group.add(p);
      }
    }
  }
}
