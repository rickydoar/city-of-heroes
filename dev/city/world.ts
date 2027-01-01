import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { RoadPath, RayHit, SurfaceKind, WorldSystem } from '@/contracts';
import { Rng } from '@/city/util';
import { asset } from './env';

/** Stub city: a flat grid of blocks beside a bay. */
const G = 3, CURB = 0.15, WALK = 4.6, SHORE = 128, LIM = 400;
interface Road { axis: 'x' | 'z'; at: number; w: number; kind: RoadPath['kind'] }
const ROADS: Road[] = [
  ...[-300, -200, -100, 0, 100].map((at): Road => ({ axis: 'z', at, w: at === 0 ? 18.6 : at === 100 ? 20 : 11.6, kind: at >= 0 ? 'major' : 'street' })),
  ...[-300, -200, -100, 0, 100, 200, 300].map((at): Road => ({ axis: 'x', at, w: at === -200 ? 18.6 : 11.6, kind: at === -200 ? 'major' : 'street' })),
];
interface Bld { x0: number; x1: number; z0: number; z1: number; h: number; mesh?: THREE.Object3D; surf: SurfaceKind; hp: number; falling: number }

const loader = new THREE.TextureLoader();
async function tex(f: string, srgb = false) {
  const t = await loader.loadAsync(asset(f));
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
async function pbr(n: string, color = 0xffffff, normal = true) {
  const [map, arm, nor] = await Promise.all([tex(n + '_diff.jpg', true), tex(n + '_arm.jpg'), normal ? tex(n + '_nor.jpg') : null]);
  return new THREE.MeshStandardMaterial({ map, aoMap: arm, roughnessMap: arm, metalnessMap: arm, normalMap: nor, roughness: 1, metalness: 1, color });
}
/** Breaks up tiling with large-scale variation. */
function macro(m: THREE.MeshStandardMaterial, amt = 0.3) {
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=(modelMatrix*vec4(position,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vW;
float hh(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hh(i),hh(i+vec2(1,0)),f.x),mix(hh(i+vec2(0,1)),hh(i+1.),f.x),f.y);}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
float mv=vn(vW.xz*0.08)*0.6+vn(vW.xz*0.45)*0.4; diffuseColor.rgb*=1.0+(mv-0.5)*${amt.toFixed(2)}*2.0;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=clamp(0.55+roughnessFactor*0.5+(mv-0.5)*0.2,0.6,1.0);');
  };
  return m;
}
function quad(x0: number, z0: number, x1: number, z1: number, y: number, s: number) {
  const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, y, (z0 + z1) / 2);
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / s, -p.getZ(i) / s);
  return g;
}
function box(w: number, h: number, d: number, x: number, y: number, z: number, s: number, sy = s) {
  const g = new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    if (Math.abs(n.getY(i)) > 0.5) uv.setXY(i, p.getX(i) / s, p.getZ(i) / s);
    else uv.setXY(i, (Math.abs(n.getX(i)) > 0.5 ? p.getZ(i) : p.getX(i)) / s, p.getY(i) / sy);
  }
  return g;
}
function merge(list: THREE.BufferGeometry[], m: THREE.Material, parent: THREE.Object3D, cast = true) {
  if (!list.length) return null;
  const mesh = new THREE.Mesh(mergeGeometries(list), m);
  mesh.castShadow = cast; mesh.receiveShadow = true; parent.add(mesh);
  return mesh;
}
function flat(g: THREE.BufferGeometry, m: THREE.Matrix4) {
  const o = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv']) {
    const a = g.attributes[k] as THREE.BufferAttribute; if (!a) continue;
    const arr = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let j = 0; j < a.itemSize; j++) arr[i * a.itemSize + j] = a.getComponent(i, j);
    o.setAttribute(k, new THREE.BufferAttribute(arr, a.itemSize));
  }
  if (!o.attributes.uv) o.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  o.setIndex(g.index ? Array.from(g.index.array) : Array.from({ length: g.attributes.position.count }, (_, i) => i));
  return o.applyMatrix4(m);
}

export async function createStubWorld(scene: THREE.Scene, detail: boolean) {
  const rng = new Rng(77);
  const root = new THREE.Group(); scene.add(root);
  const [asph, pave, curb, brick, rub, f1, f2, f3, manhole, crack, cracks, grime] = await Promise.all([
    pbr('asphalt', 0xa4a6aa), pbr('pave', 0xc8c4bc), pbr('curb', 0xb0aca4), pbr('brick', 0xb0a8a0), pbr('rubble'),
    pbr('fac1', 0xffffff, false), pbr('fac2', 0xffffff, false), pbr('fac3', 0xffffff, false),
    tex('manhole.webp', true), tex('crack.webp', true), tex('cracks.webp', true), tex('grime.webp', true),
  ]);
  macro(asph, 0.28); macro(pave, 0.18);

  const onRoad = (x: number, z: number, pad = 0) => ROADS.some((r) => Math.abs((r.axis === 'z' ? x : z) - r.at) < r.w / 2 + pad && (r.axis === 'z' ? Math.abs(z) < 306 : x < 110));
  merge([quad(-700, -700, SHORE, 700, G, 5)], asph, root, false);

  // blocks between roads
  const xs = ROADS.filter((r) => r.axis === 'z'), zs = ROADS.filter((r) => r.axis === 'x');
  const spans = (rs: Road[], lo: number, hi: number) => {
    const out: [number, number][] = []; let a = lo;
    for (const r of rs) { out.push([a, r.at - r.w / 2]); a = r.at + r.w / 2; }
    out.push([a, hi]); return out;
  };
  const blocks: [number, number, number, number][] = [];
  for (const [x0, x1] of spans(xs, -LIM - 300, SHORE)) {
    if (x0 > 100) { blocks.push([x0, -700, x1, 700]); continue; }
    for (const [z0, z1] of spans(zs, -700, 700)) blocks.push([x0, z0, x1, z1]);
  }
  merge(blocks.map(([a, b, c, d]) => quad(a + 0.2, b + 0.2, c - 0.2, d - 0.2, G + CURB, 3.2)), pave, root, false);
  const curbs: THREE.BufferGeometry[] = [];
  for (const [a, b, c, d] of blocks) {
    curbs.push(box(c - a, CURB, 0.2, (a + c) / 2, G, b + 0.1, 2), box(c - a, CURB, 0.2, (a + c) / 2, G, d - 0.1, 2), box(0.2, CURB, d - b - 0.4, a + 0.1, G, (b + d) / 2, 2), box(0.2, CURB, d - b - 0.4, c - 0.1, G, (b + d) / 2, 2));
  }
  merge(curbs, curb, root, false);
  merge([box(1, G + 2, 1400, SHORE - 0.5, -2, 0, 3)], curb, root, false);

  // markings
  const white: THREE.BufferGeometry[] = [], yellow: THREE.BufferGeometry[] = [], rails: THREE.BufferGeometry[] = [], mh: THREE.BufferGeometry[] = [], cr: THREE.BufferGeometry[] = [], cr2: THREE.BufferGeometry[] = [];
  const Y = G + 0.012;
  for (const r of ROADS) {
    const cross = r.axis === 'z' ? zs : xs, half = r.w / 2;
    const q = (l: THREE.BufferGeometry[], o0: number, s0: number, o1: number, s1: number) => l.push(r.axis === 'z' ? quad(r.at + o0, s0, r.at + o1, s1, Y, 1) : quad(s0, r.at + o0, s1, r.at + o1, Y, 1));
    for (let i = 0; i < cross.length - 1; i++) {
      const s0 = cross[i].at + cross[i].w / 2, s1 = cross[i + 1].at - cross[i + 1].w / 2;
      for (const [s, sg] of [[s0, 1], [s1, -1]]) {
        for (let o = -half + 0.8; o < half - 0.8; o += 1.2) q(white, o, Math.min(s + sg * 1, s + sg * 4), o + 0.6, Math.max(s + sg * 1, s + sg * 4));
        const st = s + sg * 5.5, dir = (r.axis === 'z' ? sg : -sg);
        q(white, dir > 0 ? 0.3 : -half + 2.3, st, dir > 0 ? half - 2.3 : -0.3, st + 0.4);
      }
      const a = s0 + 6.5, b = s1 - 6.5;
      if (r.at !== 100 || r.axis !== 'z') { q(yellow, -0.2, a, -0.08, b); q(yellow, 0.08, a, 0.2, b); }
      if (r.kind === 'major') for (const sg of [-1, 1]) for (let s = a; s < b - 3; s += 9) q(white, sg * 3.5 - 0.06, s, sg * 3.5 + 0.06, s + 3);
      for (const sg of [-1, 1]) q(white, sg * (half - 2.3) - 0.05, a, sg * (half - 2.3) + 0.05, b);
      const P = (o: number, s: number) => (r.axis === 'z' ? [r.at + o, s] : [s, r.at + o]);
      for (let k = 0; k < 2; k++) { const [x, z] = P(rng.sym(half - 2), rng.range(a, b)); mh.push(new THREE.PlaneGeometry(0.9, 0.9).rotateX(-Math.PI / 2).translate(x, Y + 0.005, z)); }
      for (let k = 0; k < 4; k++) { const [x, z] = P(rng.sym(half - 3), rng.range(a, b)); const s = rng.range(2.5, 6); (k % 2 ? cr : cr2).push(new THREE.PlaneGeometry(s, s).rotateX(-Math.PI / 2).rotateY(rng.range(0, 6)).translate(x, Y - 0.004, z)); }
    }
  }
  for (const o of [-1.7, 1.7]) for (const g of [-0.55, 0.55]) rails.push(quad(-400, o + g - 0.06, 90, o + g + 0.06, Y + 0.01, 1));
  for (const o of [-1.8, 1.8]) for (const g of [-0.72, 0.72]) rails.push(quad(100 + o + g - 0.06, -400, 100 + o + g + 0.06, 400, Y + 0.01, 1));
  const paint = (c: number) => {
    const m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    m.onBeforeCompile = (s) => {
      s.uniforms.uN = { value: asph.map };
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=position;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; uniform sampler2D uN;').replace('#include <map_fragment>', 'float w=texture2D(uN,vW.xz/3.).r*9.; float w2=texture2D(uN,vW.xz/17.).r*9.; diffuseColor.rgb*=clamp(0.45+w*0.5,0.5,1.1); if(w2*0.6+w*0.6<0.62) discard;');
    };
    return m;
  };
  merge(white, paint(0xb8b6ae), root, false); merge(yellow, paint(0xa8843a), root, false);
  merge(rails, new THREE.MeshStandardMaterial({ color: 0x77736e, metalness: 0.9, roughness: 0.35 }), root, false);
  const dec = (t: THREE.Texture, o = 1) => new THREE.MeshStandardMaterial({ map: t, transparent: true, depthWrite: false, roughness: 0.8, opacity: o });
  merge(mh, dec(manhole), root, false); merge(cr, dec(crack, 0.8), root, false); merge(cr2, dec(cracks, 0.8), root, false);

  // water
  const wn = (() => {
    const S = 256, d = new Uint8Array(S * S * 4), h = new Float32Array(S * S);
    const waves = Array.from({ length: 24 }, () => [rng.int(14) - 7, rng.int(14) - 7, rng.range(0, 6)]);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let v = 0; for (const [a, b, p] of waves) v += Math.sin(((a * x + b * y) / S) * 6.2832 + p) / (1 + Math.hypot(a, b)); h[y * S + x] = v; }
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const dx = h[y * S + ((x + 1) % S)] - h[y * S + ((x + S - 1) % S)], dy = h[((y + 1) % S) * S + x] - h[((y + S - 1) % S) * S + x], i = (y * S + x) * 4;
      d[i] = 128 + dx * 900; d[i + 1] = 128 + dy * 900; d[i + 2] = 255; d[i + 3] = 255;
    }
    const t = new THREE.DataTexture(d, S, S); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
  })();
  const water = new THREE.Mesh(quad(SHORE, -4000, 5000, 4000, 0, 40), new THREE.MeshStandardMaterial({ color: 0x1c3038, roughness: 0.12, metalness: 0.6, normalMap: wn, normalScale: new THREE.Vector2(0.15, 0.15) }));
  root.add(water);

  // modular facades
  const mods: Record<string, { g: THREE.BufferGeometry; m: THREE.Material }[]> = {};
  let plaster: THREE.MeshStandardMaterial | null = null;
  if (detail) {
    const gl = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(asset('facade.glb'));
    gl.scene.updateMatrixWorld(true);
    for (const n of gl.scene.children) {
      const list: { g: THREE.BufferGeometry; m: THREE.Material }[] = (mods[n.name] = []);
      n.traverse((o) => {
        const me = o as THREE.Mesh; if (!me.isMesh) return;
        const m = me.material as THREE.MeshStandardMaterial;
        if (/plaster/.test(m.name)) plaster = m;
        list.push({ g: flat(me.geometry, me.matrixWorld), m });
      });
    }
  }
  const tints = [0xffffff, 0xd8c8b0, 0xb8c0c4, 0xc8b0a0, 0xe0d8c8, 0xa8a8a0, 0xc0c4b4].map((c) => { const m = plaster ? (plaster as THREE.MeshStandardMaterial).clone() : new THREE.MeshStandardMaterial(); m.color.setHex(c); return m; });
  const inst = new Map<string, { g: THREE.BufferGeometry; m: THREE.Material; ms: THREE.Matrix4[] }>();
  const put = (name: string, mat: THREE.Matrix4, tint: number) => {
    for (const [i, p] of (mods[name] ?? []).entries()) {
      const m = p.m === plaster ? tints[tint] : p.m, k = name + i + (p.m === plaster ? ':' + tint : '');
      let e = inst.get(k); if (!e) inst.set(k, (e = { g: p.g, m, ms: [] })); e.ms.push(mat);
    }
  };
  const blds: Bld[] = [];
  const cores: THREE.BufferGeometry[] = [], grimes: THREE.BufferGeometry[] = [], far: THREE.BufferGeometry[][] = [[], [], [], []];
  const coreM = new THREE.MeshStandardMaterial({ color: 0x2a2826, roughness: 0.9 });
  const styles = [['window_centered_large_01', 'window_centered_double_01'], ['window_centered_double_02', 'window_centered_large_02'], ['window_centered_double_03', 'window_centered_large_03'], ['window_centered_small_01', 'window_centered_large_01']];
  const facade = (ox: number, oz: number, yaw: number, len: number, floors: number, st: string[], tint: number, base: string) => {
    const n = Math.max(1, Math.round(len / 3.4)), sx = len / n / 3, sy = 1.15;
    const F = new THREE.Matrix4().makeRotationY(yaw).setPosition(ox, G + CURB, oz);
    for (let i = 0; i < n; i++) {
      const at = (y: number) => new THREE.Matrix4().makeScale(sx, sy, 1.1).setPosition((i + 1) * len / n, y, 0).premultiply(F);
      const m0 = at(0), g0 = i % 5 === 2 ? 'door_centered_large_01' : base;
      put('wall_' + g0, m0, tint); put(g0, m0, tint);
      for (let f = 1; f < floors; f++) { const m = at(f * 3 * sy), w = st[i % 3 === 1 ? 1 : 0]; put('wall_' + w, m, tint); put(w, m, tint); }
      put('cornice_standard_standard_01', at(3 * sy - 0.1), tint);
      put('crown_standard_standard_01', at(floors * 3 * sy), tint);
      put('wall_pier_standard_01', m0, tint);
    }
    grimes.push(new THREE.PlaneGeometry(len, 1.6).translate(len / 2, 0.8, 0.03).applyMatrix4(F));
  };
  const addB = (x0: number, z0: number, x1: number, z1: number, faces: number[]) => {
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, d = Math.hypot(cx, cz - 20);
    const tower = d > 150 ? rng.chance(0.4) : false;
    const w = x1 - x0, l = z1 - z0;
    if (detail && !tower && d < 120) {
      const floors = 3 + rng.int(4), h = floors * 3.45, st = rng.pick(styles), tint = rng.int(tints.length), base = rng.pick(['door_window_small_01', 'door_window_small_02', 'door_window_small_03', 'door_window_small_04']);
      cores.push(box(w - 0.6, h, l - 0.6, cx, G + CURB, cz, 4));
      if (faces.includes(0)) facade(x0, z1, 0, w, floors, st, tint, base);
      if (faces.includes(1)) facade(x1, z1, Math.PI / 2, l, floors, st, tint, base);
      if (faces.includes(2)) facade(x1, z0, Math.PI, w, floors, st, tint, base);
      if (faces.includes(3)) facade(x0, z0, -Math.PI / 2, l, floors, st, tint, base);
      blds.push({ x0, x1, z0, z1, h: G + h, surf: 'concrete', hp: 1e9, falling: -1 });
      return;
    }
    const h = tower ? rng.range(40, 130) : rng.range(12, 28), k = tower ? rng.int(3) : 3;
    const g = box(w, h, l, cx, G, cz, k === 3 ? 4 : 16);
    const b: Bld = { x0, x1, z0, z1, h: G + h, surf: k === 3 ? 'brick' : 'glass', hp: 60, falling: -1 };
    if (d < 200) b.mesh = merge([g], [f1, f2, f3, brick][k], root)!; else far[k].push(g);
    blds.push(b);
  };
  for (const [a, b, c, d] of blocks) {
    if (a > 100) continue;
    const x0 = a + WALK, x1 = c - WALK, z0 = b + WALK, z1 = d - WALK;
    if (x1 - x0 > 150 || z1 - z0 > 150) { // outskirts
      for (let i = 0; i < 6; i++) { const x = rng.range(Math.max(x0, -480), Math.min(x1, 60) - 30), z = rng.range(Math.max(z0, -480), Math.min(z1, 480) - 30); if (x > x0 - 1 && z > z0 - 1) addB(x, z, x + 28, z + 28, []); }
      continue;
    }
    const D = 16;
    // rows along each side
    const split = (s0: number, s1: number) => { const o: [number, number][] = []; let s = s0; while (s < s1 - 1) { let e = s + rng.range(14, 26); if (s1 - e < 12) e = s1; o.push([s, e]); s = e; } return o; };
    for (const [p, q] of split(z0, z1)) {
      const f = [...(p === z0 ? [2] : []), ...(q === z1 ? [0] : [])];
      addB(x0, p, x0 + D, q, [3, ...f]); addB(x1 - D, p, x1, q, [1, ...f]);
    }
    for (const [p, q] of split(x0 + D, x1 - D)) { addB(p, z0, q, z0 + D, [2]); addB(p, z1 - D, q, z1, [0]); }
  }
  for (const e of inst.values()) {
    const im = new THREE.InstancedMesh(e.g, e.m, e.ms.length);
    e.ms.forEach((m, i) => im.setMatrixAt(i, m));
    im.castShadow = true; im.receiveShadow = true; im.computeBoundingSphere(); root.add(im);
  }
  merge(cores, coreM, root);
  grime.repeat.set(4, 1);
  merge(grimes, dec(grime, 0.7), root, false);
  far.forEach((l, i) => merge(l, [f1, f2, f3, brick][i], root));

  // roads for the city module
  const V = (x: number, z: number) => new THREE.Vector3(x, G, z);
  const roads: RoadPath[] = ROADS.map((r) => ({ kind: r.kind, width: r.w, points: r.axis === 'z' ? [V(r.at, -300), V(r.at, 300)] : [V(-300, r.at), V(100, r.at)] }));
  roads.push({ kind: 'cablecar', width: 6.8, points: [V(-300, 0), V(90, 0)] });
  roads.push({ kind: 'rail', width: 7.2, points: [V(100, -300), V(100, 300)] });
  roads.push({ kind: 'path', width: 6, points: [V(121, -300), V(121, 300)] });

  const grid = new Map<number, Bld[]>();
  const key = (x: number, z: number) => Math.floor(x / 50) * 1000 + Math.floor(z / 50);
  for (const b of blds) for (let x = Math.floor(b.x0 / 50); x <= Math.floor(b.x1 / 50); x++) for (let z = Math.floor(b.z0 / 50); z <= Math.floor(b.z1 / 50); z++) { const k = x * 1000 + z; (grid.get(k) ?? grid.set(k, []).get(k)!).push(b); }
  const none: Bld[] = [];
  const near = (x: number, z: number) => grid.get(key(x, z)) ?? none;
  const ground = (x: number, z: number) => (x > SHORE ? -15 : z > -700 && !onRoad(x, z) && Math.abs(z) < 700 ? G + CURB : G);
  const ray = new THREE.Ray(), bx = new THREE.Box3(), hit = new THREE.Vector3();
  const district = { id: 'financial', name: 'Financial District', center: V(0, 0), radius: 600, minLevel: 1, maxLevel: 10 };

  const world: WorldSystem = {
    bounds: { minX: -700, maxX: 1500, minZ: -700, maxZ: 700 }, seaLevel: 0,
    geoToWorld: (lat, lon) => V((lon + 122.4075) * 88000, -(lat - 37.788) * 110574),
    worldToGeo: (p) => ({ lat: 37.788 - p.z / 110574, lon: -122.4075 + p.x / 88000 }),
    groundHeight: (x) => (x > SHORE ? -15 : G),
    floorHeight: (x, z, y = 1e9) => {
      for (const b of near(x, z)) if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1 && b.h <= y) return b.h;
      return ground(x, z);
    },
    isWater: (x) => x > SHORE,
    surfaceAt: (x, z) => (x > SHORE ? 'water' : onRoad(x, z) ? 'asphalt' : 'concrete'),
    raycast: (o, d, max) => {
      ray.set(o, d); let best: RayHit | null = null, bd = max;
      const seen = new Set<Bld>();
      for (let s = 0; s <= max + 25; s += 25) {
        const t = Math.min(s, max);
        for (const b of near(o.x + d.x * t, o.z + d.z * t)) {
          if (seen.has(b)) continue; seen.add(b);
          bx.min.set(b.x0, G, b.z0); bx.max.set(b.x1, b.h, b.z1);
          if (bx.containsPoint(o) || !ray.intersectBox(bx, hit)) continue;
          const dist = hit.distanceTo(o); if (dist >= bd) continue; bd = dist;
          const e = 1e-3, n = new THREE.Vector3(Math.abs(hit.x - b.x0) < e ? -1 : Math.abs(hit.x - b.x1) < e ? 1 : 0, Math.abs(hit.y - b.h) < e ? 1 : 0, Math.abs(hit.z - b.z0) < e ? -1 : Math.abs(hit.z - b.z1) < e ? 1 : 0);
          best = { point: hit.clone(), normal: n, dist, surface: b.surf, object: b };
        }
      }
      if (d.y < 0) { const t = (G - o.y) / d.y; if (t > 0 && t < bd) { const p = o.clone().addScaledVector(d, t); best = { point: p, normal: new THREE.Vector3(0, 1, 0), dist: t, surface: world.surfaceAt(p.x, p.z) }; } }
      return best;
    },
    collide: (p, r, _h, out) => {
      let any = false;
      for (const b of near(p.x, p.z)) {
        if (p.y > b.h) continue;
        const cx = Math.min(b.x1, Math.max(b.x0, p.x)), cz = Math.min(b.z1, Math.max(b.z0, p.z));
        let dx = p.x - cx, dz = p.z - cz; const d = Math.hypot(dx, dz);
        if (d >= r) continue;
        if (d < 1e-5) {
          const o = [p.x - b.x0, b.x1 - p.x, p.z - b.z0, b.z1 - p.z], m = Math.min(...o), i = o.indexOf(m);
          dx = i === 0 ? -1 : i === 1 ? 1 : 0; dz = i === 2 ? -1 : i === 3 ? 1 : 0; p.x += dx * (m + r); p.z += dz * (m + r);
        } else { dx /= d; dz /= d; p.x = cx + dx * r; p.z = cz + dz * r; }
        out?.set(dx, 0, dz); any = true;
      }
      return any;
    },
    landmarks: [], districts: [district], districtAt: () => district,
    roadsNear: () => roads,
    randomStreetPoint: (p) => p.clone().setY(G),
    getMapCanvas: () => document.createElement('canvas'),
    startPoint: V(11, 40),
  };
  return {
    world, blds,
    /** Lets heavy hits bring down the plain stub towers. */
    damage(p: THREE.Vector3, r: number, power: number) {
      for (const b of near(p.x, p.z)) {
        if (!b.mesh || b.falling >= 0) continue;
        bx.min.set(b.x0, G, b.z0); bx.max.set(b.x1, b.h, b.z1);
        if (bx.distanceToPoint(p) > r) continue;
        b.hp -= power;
        if (b.hp <= 0) { b.falling = 0; return b; }
      }
      return null;
    },
    update(dt: number, t: number) {
      wn.offset.set(t * 0.01, t * 0.006);
      for (const b of blds) if (b.falling >= 0 && b.mesh?.visible) {
        b.falling += dt; b.mesh.position.y -= dt * (2 + b.falling * 6);
        if (b.mesh.position.y < -(b.h - G)) {
          b.mesh.visible = false; b.h = -100;
          merge([box(b.x1 - b.x0, 1.5, b.z1 - b.z0, (b.x0 + b.x1) / 2, G, (b.z0 + b.z1) / 2, 4)], rub, root);
        }
      }
    },
  };
}
