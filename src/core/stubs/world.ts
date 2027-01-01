import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { BuildingAccess, BuildingInfo, District, GameContext, GameModule, RayHit, RoadPath, SurfaceKind, Vec3, WorldSystem } from '@/contracts';
import { makeNoiseTexture } from '@/render/noise';
import { clamp, makeRng, smoothstep } from '@/core/util';
import { loadDecal, loadModel, loadPBR, loadTex } from './assets';

interface Box { off?: boolean; x0: number; x1: number; z0: number; z1: number; y0: number; y1: number; surface: SurfaceKind }

const G = 3; // street level
const SHORE = -110;
const ground = (x: number, z: number) => (z < SHORE ? -10 : G);
const surfaceAt = (x: number, z: number): SurfaceKind => (z < SHORE ? 'water' : Math.abs(x) < 7 && z > -80 ? 'asphalt' : 'concrete');

/** Box with UVs in meters / tile. */
function box(w: number, h: number, d: number, x: number, y: number, z: number, tile = 4, tileY = tile) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv, n = g.attributes.normal, p = g.attributes.position;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i));
    const px = p.getX(i) + x, py = p.getY(i) + y, pz = p.getZ(i) + z;
    if (ny > 0.5) uv.setXY(i, px / tile, pz / tile);
    else uv.setXY(i, (nx > 0.5 ? pz : px) / tile, py / tileY);
  }
  return g.translate(x, y, z);
}

/** Break up tiling with macro variation and add optional puddles. */
function weather(m: THREE.MeshStandardMaterial, noise: THREE.Texture, puddles: number, grime = 0) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.tN = { value: noise };
    sh.vertexShader = 'varying vec3 vWP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP = (modelMatrix * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = 'varying vec3 vWP; uniform sampler2D tN; float puddle;\n' + sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec2 mq = vWP.xz + vWP.y * 0.7;
        float macro = texture2D(tN, mq / 37.0).r, mid = texture2D(tN, mq / 9.0).g;
        diffuseColor.rgb *= 0.72 + 0.5 * macro + 0.2 * (mid - 0.5);
        diffuseColor.rgb *= mix(1.0, 0.55 + 0.45 * smoothstep(${G.toFixed(1)}, ${(G + 2.5).toFixed(1)}, vWP.y + mid), ${grime.toFixed(2)});
        float pn = texture2D(tN, vWP.xz / 31.0).r * 0.7 + mid * 0.25 + texture2D(tN, vWP.xz / 2.3).b * 0.12 + (0.5 - diffuseColor.g * 3.0) * 0.08;
        puddle = smoothstep(0.71, 0.735, pn) * ${puddles.toFixed(2)};
        float damp = smoothstep(0.62, 0.72, pn) * ${puddles.toFixed(2)};
        diffuseColor.rgb *= 1.0 - 0.4 * damp;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(clamp(roughnessFactor * (1.0 + 0.25 * mid), 0.7, 1.0), 0.4, damp); roughnessFactor = mix(roughnessFactor, 0.05, puddle);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(mix(normal, nonPerturbedNormal, puddle));');
  };
  m.customProgramCacheKey = () => `w${puddles}_${grime}`;
  return m;
}

export async function createStubWorld(ctx: GameContext): Promise<WorldSystem & GameModule & { startYaw: number; sunBearing: number }> {
  const rng = makeRng(11);
  const root = new THREE.Group();
  root.name = 'stubWorld';
  ctx.scene.add(root);
  const boxes: Box[] = [];
  const solid = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, surface: SurfaceKind = 'concrete') => {
    const b: Box = { x0: Math.min(x0, x1), x1: Math.max(x0, x1), y0, y1, z0: Math.min(z0, z1), z1: Math.max(z0, z1), surface };
    boxes.push(b);
    return b;
  };
  const noise = makeNoiseTexture();

  const names = ['facade', 'barrier', 'car', 'lamp', 'hydrant', 'utility', 'trash', 'barrel', 'crate'];
  const [asphalt, floor, wall, brick, hills, rust, waterN, ...loaded] = await Promise.all([
    loadPBR('asphalt'), loadPBR('floor'), loadPBR('wall'), loadPBR('brick'), loadPBR('hills'), loadPBR('rust'),
    loadTex('water_n'), ...names.map(loadModel),
  ]);
  const tower = new THREE.MeshStandardMaterial();
  const M = Object.fromEntries(names.map((n, i) => [n, loaded[i] as THREE.Group]));
  weather(asphalt, noise, 0.0);
  asphalt.color.setScalar(0.55); asphalt.normalScale.setScalar(0.6);
  weather(floor, noise, 0);
  floor.color.setScalar(0.55);
  weather(wall, noise, 0, 1);
  weather(brick, noise, 0, 1);
  brick.color.setRGB(0.85, 0.8, 0.78);

  const batches = new Map<THREE.Material, THREE.BufferGeometry[]>();
  // Per-building bookkeeping so destruction and detail modules can address single buildings.
  interface Part { m: THREE.Material; g: THREE.BufferGeometry; mat?: THREE.Matrix4; tint?: THREE.Color; mesh?: THREE.Mesh; start: number; count: number; saved?: Float32Array }
  interface Bld { info: BuildingInfo; box: Box; parts: Part[] }
  const blds: Bld[] = [];
  let cur: Bld | null = null;
  const owner = new Map<THREE.BufferGeometry, Part>();
  const add = (m: THREE.Material, g: THREE.BufferGeometry) => {
    (batches.get(m) ?? batches.set(m, []).get(m)!).push(g);
    if (cur) { const part = { m, g, start: 0, count: 0 }; cur.parts.push(part); owner.set(g, part); }
  };

  // ---- Ground ----
  add(asphalt, new THREE.PlaneGeometry(14, 200).rotateX(-Math.PI / 2).translate(0, G, 20));
  const fix = (g: THREE.BufferGeometry, t: number) => { const p = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / t, p.getZ(i) / t); return g; };
  fix(batches.get(asphalt)![0], 4);
  for (const s of [-1, 1]) {
    add(floor, box(4.2, 0.3, 200, s * 9.1, G, 20, 3));
    add(wall, box(0.25, 0.32, 200, s * 7.1, G + 0.005, 20, 1.5));
    solid(s * 7, s * 11.2, G - 1, G + 0.15, -80, 120);
  }
  add(floor, box(400, 14, 30, 0, G - 7, -95, 4));
  add(wall, box(400, 0.5, 0.6, 0, G + 0.25, SHORE + 0.3, 2));
  solid(-200, 200, G, G + 0.5, SHORE, SHORE + 0.6);
  const under = new THREE.Mesh(fix(new THREE.PlaneGeometry(3000, 3000).rotateX(-Math.PI / 2).translate(0, G - 0.05, 1500 + SHORE + 30), 5), asphalt);
  under.receiveShadow = true;
  root.add(under);

  // Worn lane markings.
  const paint = new THREE.MeshStandardMaterial({ color: 0xb8a070, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  paint.onBeforeCompile = (sh) => {
    sh.uniforms.tN = { value: noise };
    sh.vertexShader = 'varying vec3 vWP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP = position;');
    sh.fragmentShader = 'varying vec3 vWP; uniform sampler2D tN;\n' + sh.fragmentShader.replace('#include <map_fragment>', 'float wn = texture2D(tN, vWP.xz / 3.0).b * 0.6 + texture2D(tN, vWP.xz * 1.7).a * 0.5; if (wn < 0.47) discard; diffuseColor.rgb *= 0.45 + wn * 0.35;');
  };
  for (const x of [-0.15, 0.15]) add(paint, new THREE.PlaneGeometry(0.12, 190).rotateX(-Math.PI / 2).translate(x, G + 0.005, 22));
  const white = paint.clone(); white.color.set(0xb0b0a8); white.onBeforeCompile = paint.onBeforeCompile;
  for (let i = -5; i <= 5; i++) add(white, new THREE.PlaneGeometry(0.55, 3).rotateX(-Math.PI / 2).translate(i * 1.15, G + 0.005, -76));

  const [manhole, patch] = await Promise.all([loadDecal('manhole', 0.45), loadDecal('patch', 0.2)]);
  const decal = (m: THREE.Material, size: number, x: number, z: number, y = 0.008) =>
    add(m, new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2).rotateY(rng() * 6.28).translate(x, G + y, z));
  for (let z = -62; z < 100; z += 27) decal(manhole, 0.95, (z % 2 ? 2.4 : -2.6) + rng(), z + rng() * 6, 0.012);
  for (let i = 0; i < 9; i++) decal(patch, 1.4 + rng() * 1.2, (i % 2 ? 1 : -1) * (2 + rng() * 2.5), -70 + i * 20 + rng() * 8);

  // ---- Facade kit buildings ----
  const kit = new Map<string, { g: THREE.BufferGeometry; m: THREE.Material }[]>();
  const glass = new THREE.MeshStandardMaterial({ color: 0x0b0e12, roughness: 0.06, metalness: 0.6 });
  const litGlass = new THREE.MeshStandardMaterial({ color: 0x15120e, roughness: 0.08, metalness: 0.5, emissive: 0xffb46a, emissiveIntensity: 0 });
  litGlass.onBeforeCompile = (sh) => {
    sh.vertexShader = 'varying vec3 vWP; varying vec3 vI;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP = position; vI = instanceMatrix[3].xyz;');
    sh.fragmentShader = 'varying vec3 vWP; varying vec3 vI;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', `
      float hh = fract(sin(dot(vI, vec3(12.9, 78.2, 37.7))) * 43758.5);
      vec2 w = vec2(vWP.x + 1.5, vWP.y - 1.4);
      float room = exp(-dot(w - vec2(hh - 0.5, 0.2), w - vec2(hh - 0.5, 0.2)) * 1.2);
      float curtain = smoothstep(0.45, 0.6, abs(w.x) + hh * 0.2) * 0.7 + step(0.55 - hh * 0.5, w.y) * 0.5;
      totalEmissiveRadiance *= mix(vec3(1.0), vec3(0.8, 1.0, 1.5), step(0.8, hh)) * (0.15 + room) * (1.0 - min(curtain, 0.85)) * (0.3 + hh);`);
  };
  M.facade.updateMatrixWorld(true);
  for (const node of M.facade.children) {
    const parts: { g: THREE.BufferGeometry; m: THREE.Material }[] = [];
    node.traverse((o: any) => {
      if (!o.isMesh) return;
      const g = new THREE.BufferGeometry();
      for (const k of ['position', 'normal', 'uv']) g.setAttribute(k, o.geometry.attributes[k]);
      g.setIndex(o.geometry.index);
      const isGlass = /glass/.test(o.material.name);
      if (!isGlass && !o.material.userData.tuned) {
        const m: THREE.MeshStandardMaterial = o.material;
        m.userData.tuned = true;
        m.side = THREE.FrontSide;
        const isBrick = /brick/.test(m.name);
        m.normalScale.multiplyScalar(isBrick ? 0.3 : 0.8);
        if (isBrick) m.onBeforeCompile = (sh) => {
          sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = max(roughnessFactor, 0.85);');
        };
      }
      parts.push({ g, m: isGlass ? glass : o.material });
    });
    kit.set(node.name, parts);
  }
  const inst = new Map<string, { g: THREE.BufferGeometry; m: THREE.Material; list: THREE.Matrix4[]; tint: THREE.Color[]; parts: (Part | null)[] }>();
  const place = (name: string, mat: THREE.Matrix4, tint: THREE.Color, lit = false) => {
    kit.get(name)?.forEach((p, i) => {
      const m = p.m === glass && lit ? litGlass : p.m;
      const k = `${name}:${i}:${m.id}`;
      let e = inst.get(k);
      if (!e) inst.set(k, (e = { g: p.g, m, list: [], tint: [], parts: [] }));
      const t = m === p.m && m !== glass ? tint : new THREE.Color(1, 1, 1);
      const part: Part | null = cur ? { m, g: p.g, mat, tint: t, start: e.list.length, count: 1 } : null;
      if (part) cur!.parts.push(part);
      e.list.push(mat); e.tint.push(t); e.parts.push(part);
    });
  };
  const interior = new THREE.MeshStandardMaterial({ color: 0x0c0b0a, roughness: 1 });
  const tints = [0xffffff, 0xd8cfc4, 0xb9b2aa, 0xe6d2bc, 0xa8a29c, 0xcfc6b8].map((c) => new THREE.Color(c));
  const styles = ['window_centered_large_01', 'window_centered_medium_01', 'window_centered_double_01', 'window_centered_large_02'];

  /** One facade run. Origin is the right end of the run seen from outside; pieces extend toward local -X. */
  const run = (ox: number, oz: number, rot: number, bays: number, floors: number, style: string, tint: THREE.Color) => {
    const frame = new THREE.Matrix4().makeRotationY(rot).setPosition(ox, G + 0.15, oz);
    const at = (b: number, y: number) => frame.clone().multiply(new THREE.Matrix4().makeTranslation(-b * 3, y, 0));
    const door = Math.floor(rng() * bays), garage = bays > 3 ? (door + 2) % (bays - 1) : -9;
    for (let b = 0; b < bays; b++) {
      let ground = style;
      if (b === garage) { ground = 'door_garage_door_01'; }
      else if (b === garage + 1) ground = '';
      else if (b === door) ground = rng() < 0.5 ? 'door_recessed_large_01' : 'door_centered_small_01';
      if (ground) { place('wall_' + ground, at(b, 0), tint); place(ground, at(b, 0), tint); }
      if (ground === style) place('base_standard_standard_01', at(b, 0), tint);
      for (let f = 1; f < floors; f++) {
        place('wall_' + style, at(b, f * 3), tint);
        place(style, at(b, f * 3), tint, rng() < 0.3);
      }
      place('cornice01_standard_standard_01', at(b, 3), tint);
      place('cornice02_standard_standard_01', at(b, floors * 3 - 0.1), tint);
      place('crown_standard_standard_01', at(b, floors * 3), tint);
    }
    for (let f = 0; f < floors; f++) place('wall_pier_standard_01', at(0, f * 3), tint);
  };
  const building = (side: number, z0: number, bays: number, floors: number, corner: boolean, back = false) => {
    const len = bays * 3, depth = 15, x = side * 11.2, h = floors * 3;
    const style = styles[Math.floor(rng() * styles.length)], tint = tints[Math.floor(rng() * tints.length)];
    const bx = solid(x, x + side * depth, G, G + h + 0.25, z0, z0 + len, 'brick');
    // Counter-clockwise seen from above (north up): south-west, south-east, north-east, north-west.
    const E: ('street' | 'side' | 'party')[] = [back ? 'street' : 'party', side < 0 ? 'street' : 'side', corner ? 'street' : 'party', side > 0 ? 'street' : 'side'];
    cur = { box: bx, parts: [], info: { id: blds.length, footprint: [[bx.x0, bx.z1], [bx.x1, bx.z1], [bx.x1, bx.z0], [bx.x0, bx.z0]], baseY: G, topY: G + h, surface: 'brick', style: 'industrial', color: new THREE.Color(0x8a5a44).multiply(tint).getHex(), floorHeight: 3, groundFloorHeight: 3, bayWidth: 3, edges: E } };
    blds.push(cur);
    // Facing the street: west side faces +X (rot +90deg, local -X -> +Z).
    if (side < 0) run(x, z0, Math.PI / 2, bays, floors, style, tint);
    else run(x, z0 + len, -Math.PI / 2, bays, floors, style, tint);
    if (corner) {
      if (side < 0) run(x - depth, z0, Math.PI, 5, floors, style, tint);
      else run(x, z0, Math.PI, 5, floors, style, tint);
    }
    const cx = x + side * depth / 2, cz = z0 + len / 2;
    add(interior, box(depth - 1.2, h, len - 1.2, cx, G + h / 2, cz));
    add(brick, box(0.3, h, len, x + side * depth, G + h / 2, cz, 2.5));
    if (back) run(side < 0 ? x : x + depth, z0 + len, 0, 5, floors, style, tint);
    else add(brick, box(depth, h, 0.3, cx, G + h / 2, z0 + len - 0.15, 2.5));
    if (!corner) add(brick, box(depth, h, 0.3, cx, G + h / 2, z0 + 0.15, 2.5));
    add(wall, box(depth, 0.4, len, cx, G + h - 0.1, cz, 4));
    for (let i = 0; i < 2; i++) add(rust, box(1.5 + rng(), 1 + rng(), 1.5 + rng(), cx + (rng() - 0.5) * 6, G + h + 0.6, cz + (rng() - 0.5) * len * 0.5, 2));
    cur = null;
  };
  for (const side of [-1, 1]) {
    let z = -80, first = true, n = 0;
    while (z < 100) {
      const bays = 4 + Math.floor(rng() * 3);
      const gap = side < 0 && n % 2 === 1;
      building(side, z, bays, side < 0 ? 2 + Math.floor(rng() * 3) : 4 + Math.floor(rng() * 3), first, gap);
      first = gap; n++;
      z += bays * 3 + (gap ? 14 : 0);
    }
  }
  // Close the south end.
  run(-12, 118, Math.PI, 8, 5, styles[0], tints[1]);
  add(interior, box(23.6, 15, 10, 0, G + 7.5, 123.6));
  add(brick, box(0.3, 15, 11, -12, G + 7.5, 123.5, 2.5)); add(brick, box(0.3, 15, 11, 12, G + 7.5, 123.5, 2.5)); add(wall, box(24, 0.4, 11, 0, G + 14.9, 123.5));
  solid(-12, 12, G, G + 15, 118, 130, 'brick');

  for (const e of inst.values()) {
    const im = new THREE.InstancedMesh(e.g, e.m, e.list.length);
    e.list.forEach((m, i) => { im.setMatrixAt(i, m); im.setColorAt(i, e.tint[i]); const pt = e.parts[i]; if (pt) pt.mesh = im; });
    im.castShadow = e.m !== glass && e.m !== litGlass;
    im.receiveShadow = true;
    im.computeBoundingSphere();
    root.add(im);
  }

  // ---- Backdrop towers ----
  const curtain = (m: THREE.MeshStandardMaterial, tint: number, frame: number, glassy: number) => {
    m.color.set(tint); m.emissive.set(0xffffff); m.emissiveIntensity = 0;
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uFrame = { value: new THREE.Color(frame) };
      sh.vertexShader = 'varying vec3 vWP;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP = position;');
      sh.fragmentShader = 'varying vec3 vWP; uniform vec3 uFrame; float gl; float hs;\nfloat h21(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }\n' + sh.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
          vec2 cell = vec2(vWP.x + vWP.z, vWP.y) / vec2(3.0, 4.0); vec2 f = fract(cell); vec2 id = floor(cell);
          hs = h21(id); float fw = fwidth(cell.x);
          float edge = ${glassy.toFixed(2)};
          gl = step(edge, f.x) * step(edge * 1.6 + 0.08, f.y);
          gl = mix(gl, (1.0 - edge) * (0.92 - edge * 1.6), smoothstep(0.3, 1.0, fw));
          float blind = step(1.0 - hs * 0.6, f.y) * step(0.6, h21(id + 3.1));
          vec3 glassC = diffuse * (0.05 + 0.05 * hs) + blind * 0.08;
          diffuseColor.rgb = mix(uFrame * (0.8 + 0.3 * h21(floor(id / 4.0))), glassC, gl);`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.7, 0.06 + hs * 0.12, gl);')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = gl * 0.85; diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * 0.45 * (0.7 + 0.5 * hs), gl * 0.8);')
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(mix(nonPerturbedNormal, normal, 0.3) + (vec3(hs, h21(id + 1.0), 0.5) - 0.5) * 0.04 * gl);')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance *= gl * step(0.86, h21(id * 1.7)) * step(0.4, h21(vec2(id.y, 7.0))) * mix(vec3(1.0, 0.7, 0.4), vec3(0.8, 0.9, 1.0), step(0.8, hs)) * (0.3 + hs);');
    };
    return m;
  };
  const tower2 = tower.clone(), tower3 = tower.clone();
  curtain(tower, 0x7c868e, 0x45484c, 0.08);
  curtain(tower2, 0x7a7a78, 0x5e5a55, 0.3);
  curtain(tower3, 0x66727a, 0x2c2e30, 0.12);
  for (let i = 0; i < 46; i++) {
    const a = (rng() - 0.5) * 3.6 + Math.PI; // mostly south and to the sides, some across the view north-west
    const d = 450 + rng() * 900;
    let x = Math.sin(a) * d, z = -Math.cos(a) * d;
    if (i < 16) { x = 250 + rng() * 900; z = -700 - rng() * 700; }
    else if (z < SHORE - 20) z = -z * 0.5;
    const w = 24 + rng() * 26, h = 50 + rng() * rng() * 220, m = [tower, tower2, tower3][i % 3];
    add(m, box(w, h + 20, w, x, h / 2 - 15, z, 48, 40));
    add(wall, box(w + 0.8, 2, w + 0.8, x, h - 5, z, 6));
    if (rng() < 0.6) add(m, box(w * 0.65, h * 0.18, w * 0.65, x, h - 5 + h * 0.09, z, 48, 40));
  }
  for (let i = 0; i < 60; i++) {
    const s = i % 2 ? 1 : -1, x = s * (s < 0 ? 140 : 45) + s * rng() * 200, z = -70 + rng() * 400, w = 18 + rng() * 16, h = 8 + rng() * (s < 0 ? 10 : 25);
    add(i % 3 ? brick : wall, box(w, h, w, x, G + h / 2, z, 3));
  }

  // ---- Hills across the bay ----
  const hg = new THREE.PlaneGeometry(16000, 5000, 220, 70).rotateX(-Math.PI / 2).translate(0, 0, -5200);
  const hp = hg.attributes.position, huv = hg.attributes.uv;
  const fbm = (x: number, z: number) => { let s = 0, a = 1, f = 0.0006; for (let o = 0; o < 6; o++) { s += a * (1 - Math.abs(Math.sin(x * f + Math.sin(z * f * 1.3 + o) * 1.7 + o * 3.1) * Math.cos(z * f * 0.9 - x * f * 0.4 + o))); a *= 0.5; f *= 2.1; } return s; };
  for (let i = 0; i < hp.count; i++) {
    const x = hp.getX(i), z = hp.getZ(i);
    const rise = smoothstep(-2800, -4800, z + Math.sin(x * 0.0007) * 500);
    hp.setY(i, -30 + rise * (120 + fbm(x, z) * 420));
    huv.setXY(i, x / 400, z / 400);
  }
  hg.computeVertexNormals();
  hills.color.setRGB(0.6, 0.55, 0.48);
  root.add(new THREE.Mesh(hg, hills));

  // ---- Water ----
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x0a1c22, roughness: 0.08, metalness: 0 });
  waterMat.onBeforeCompile = (sh) => {
    sh.uniforms.uT = ctx.render.uniforms.time; sh.uniforms.tW = { value: waterN };
    sh.vertexShader = 'varying vec3 vW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = 'varying vec3 vW; uniform float uT; uniform sampler2D tW;\n' + sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      vec2 q = vW.xz; float dist = length(vW - cameraPosition);
      vec3 n = (texture2D(tW, q / 23.0 + uT * vec2(0.02, 0.013)).xzy - 0.5) + (texture2D(tW, q / 61.0 - uT * vec2(0.011, 0.017)).xzy - 0.5) + (texture2D(tW, q / 7.0 + uT * vec2(-0.03, 0.02)).xzy - 0.5) * 0.6;
      n.xz *= mix(0.35, 0.08, smoothstep(50.0, 2000.0, dist));
      normal = normalize((viewMatrix * vec4(normalize(n), 0.0)).xyz);`);
  };
  root.add(new THREE.Mesh(new THREE.PlaneGeometry(30000, 30000).rotateX(-Math.PI / 2), waterMat));

  // ---- Street furniture ----
  const bulb = new THREE.MeshStandardMaterial({ color: 0x332a20, emissive: 0xffc080, emissiveIntensity: 0 });
  const put = (name: string, x: number, y: number, z: number, rot = 0, collide = true) => {
    const o = M[name].clone();
    o.position.set(x, y, z); o.rotation.y = rot;
    root.add(o);
    if (name === 'lamp') o.traverse((c: any) => { if (c.isMesh && /bulb/.test(c.material.name)) c.material = bulb; if (c.isMesh && /glass/.test(c.material.name)) { c.material = bulb; } });
    if (collide) {
      const b = new THREE.Box3().setFromObject(o);
      solid(b.min.x, b.max.x, b.min.y, b.max.y, b.min.z, b.max.z, name === 'car' ? 'metal' : 'concrete');
    }
    return o;
  };
  const lamps: THREE.Vector3[] = [];
  for (let z = -70; z < 110; z += 24) for (const s of [-1, 1]) {
    const lz = z + (s > 0 ? 12 : 0);
    put('lamp', s * 7.7, G + 0.15, lz, 0, false);
    solid(s * 7.7 - 0.15, s * 7.7 + 0.15, G, G + 4, lz - 0.15, lz + 0.15, 'metal');
    lamps.push(new THREE.Vector3(s * 7.7, G + 3.7, lz));
  }
  for (const [x, z, r] of [[-5.6, -12, 0.02], [-5.6, -40, 3.1], [5.6, -26, 3.14], [5.6, 4, 3.1], [-5.5, 40, 0], [5.6, 62, 3.2]]) put('car', x, G, z, r);
  for (let i = 0; i < 6; i++) if (i !== 2 && i !== 3) put('barrier', -4.2 + i * 1.65, G, -84, (rng() - 0.5) * 0.08);
  for (let i = 0; i < 4; i++) put('barrier', 3.2, G, 30 + i * 1.65, Math.PI / 2);
  put('hydrant', 7.6, G + 0.15, -4, -Math.PI / 2, false);
  put('hydrant', -7.6, G + 0.15, -52, Math.PI / 2, false);
  for (const [x, z] of [[10.8, -8], [-10.8, -30], [10.8, 26], [-10.8, 12]]) put('utility', x, G + 0.15, z, x > 0 ? -Math.PI / 2 : Math.PI / 2);
  for (let i = 0; i < 26; i++) {
    const s = rng() < 0.5 ? -1 : 1, z = -75 + Math.floor(rng() * 9) * 19 + rng() * 1.5;
    put('trash', s * (10.6 - rng() * 0.6), G + 0.15, z, rng() * 6, false);
  }
  // Loading dock for mantling.
  add(wall, box(5, 1.3, 8, 30, G + 0.65, -96, 2.5)); solid(27.5, 32.5, G, G + 1.3, -100, -92);
  add(wall, box(6, 3.2, 8, 35.5, G + 1.6, -96, 2.5)); solid(32.5, 38.5, G, G + 3.2, -100, -92);
  add(brick, box(8, 5.6, 10, 42.5, G + 2.8, -96, 2.5)); solid(38.5, 46.5, G, G + 5.6, -101, -91, 'brick');

  for (const [m, list] of batches) {
    const flat = list.map((g) => (g.index ? g.toNonIndexed() : g));
    const mesh = new THREE.Mesh(mergeGeometries(flat), m);
    let off = 0;
    list.forEach((g, i) => { const n = flat[i].attributes.position.count, pt = owner.get(g); if (pt) { pt.mesh = mesh; pt.start = off; pt.count = n; } off += n; });
    mesh.castShadow = m !== paint && m !== white && m !== asphalt && m !== manhole && m !== patch;
    mesh.receiveShadow = true;
    root.add(mesh);
  }

  // ---- Spatial index ----
  const grid = new Map<string, Box[]>();
  const C = 35;
  for (const b of boxes) for (let i = Math.floor(b.x0 / C); i <= Math.floor(b.x1 / C); i++) for (let j = Math.floor(b.z0 / C); j <= Math.floor(b.z1 / C); j++) {
    const k = `${i},${j}`;
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(b);
  }
  const at = (x: number, z: number) => grid.get(`${Math.floor(x / C)},${Math.floor(z / C)}`) ?? [];

  const floorHeight = (x: number, z: number, y = Infinity) => {
    let f = ground(x, z);
    for (const b of at(x, z)) if (!b.off && x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && b.y1 <= y + 0.01 && b.y1 > f) f = b.y1;
    return f;
  };

  const raycast = (o: Vec3, d: Vec3, maxDist: number): RayHit | null => {
    let best = maxDist, hit: RayHit | null = null;
    const seen = new Set<Box>();
    const lim = Math.min(maxDist, 1500);
    for (let t = 0; t <= lim + C / 2; t += C / 2) {
      const px = o.x + d.x * Math.min(t, lim), pz = o.z + d.z * Math.min(t, lim);
      for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) {
        if (t > 100 && (a || c)) continue;
        for (const b of at(px + a * C * 0.5, pz + c * C * 0.5)) {
          if (b.off || seen.has(b)) continue;
          seen.add(b);
          let t0 = -Infinity, t1 = Infinity, ax = 0;
          const lo = [b.x0, b.y0, b.z0], hi = [b.x1, b.y1, b.z1], oo = [o.x, o.y, o.z], dd = [d.x, d.y, d.z];
          for (let k = 0; k < 3; k++) {
            if (Math.abs(dd[k]) < 1e-9) { if (oo[k] < lo[k] || oo[k] > hi[k]) { t1 = -1; break; } continue; }
            let ta = (lo[k] - oo[k]) / dd[k], tb = (hi[k] - oo[k]) / dd[k];
            if (ta > tb) [ta, tb] = [tb, ta];
            if (ta > t0) { t0 = ta; ax = k; }
            t1 = Math.min(t1, tb);
          }
          if (t0 <= t1 && t0 >= 0 && t0 < best) {
            best = t0;
            const n = new THREE.Vector3().setComponent(ax, -Math.sign(dd[ax]));
            hit = { point: o.clone().addScaledVector(d, t0), normal: n, dist: t0, surface: b.surface };
          }
        }
      }
      if (hit && t > best + C) break;
    }
    // Ground / water.
    let step = 0.5, prev = 0;
    for (let t = 0; t <= best; t += step) {
      const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
      const g = Math.max(ground(x, z), 0);
      if (y < g) {
        let lo = prev, hi = t;
        for (let i = 0; i < 10; i++) { const m = (lo + hi) / 2; if (o.y + d.y * m < Math.max(ground(o.x + d.x * m, o.z + d.z * m), 0)) hi = m; else lo = m; }
        const p = o.clone().addScaledVector(d, lo);
        return { point: p, normal: new THREE.Vector3(0, 1, 0), dist: lo, surface: surfaceAt(p.x, p.z) };
      }
      prev = t;
      step = clamp((y - g) * 0.5, 0.25, 40);
      if (d.y >= 0 && y > 500) break;
    }
    return hit;
  };

  const collide = (pos: Vec3, r: number, h: number, out?: Vec3) => {
    let any = false;
    const seen = new Set<Box>();
    for (const [a, c] of [[-r, -r], [r, -r], [-r, r], [r, r]]) for (const b of at(pos.x + a, pos.z + c)) {
      if (b.off || seen.has(b)) continue;
      seen.add(b);
      if (pos.y >= b.y1 - 0.01 || pos.y + h <= b.y0) continue;
      const cx = clamp(pos.x, b.x0, b.x1), cz = clamp(pos.z, b.z0, b.z1);
      let dx = pos.x - cx, dz = pos.z - cz;
      const d = Math.hypot(dx, dz);
      if (d >= r) continue;
      if (d > 1e-5) { dx /= d; dz /= d; pos.x = cx + dx * r; pos.z = cz + dz * r; }
      else {
        const opts = [[pos.x - b.x0, -1, 0], [b.x1 - pos.x, 1, 0], [pos.z - b.z0, 0, -1], [b.z1 - pos.z, 0, 1]].sort((m, n) => m[0] - n[0])[0];
        dx = opts[1]; dz = opts[2];
        pos.x += dx * (opts[0] + r); pos.z += dz * (opts[0] + r);
      }
      out?.set(dx, 0, dz);
      any = true;
    }
    return any;
  };

  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const buildings: BuildingAccess = {
    near: (p, r) => blds.filter(({ box: b }) => Math.hypot(Math.max(b.x0 - p.x, 0, p.x - b.x1), Math.max(b.z0 - p.z, 0, p.z - b.z1)) <= r).map((b) => b.info),
    at: (x, z) => blds.find(({ box: b }) => x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1)?.info ?? null,
    setHidden(id, hidden) {
      const b = blds[id];
      if (!b || !!b.box.off === hidden) return;
      b.box.off = hidden;
      for (const pt of b.parts) {
        if (pt.mat) {
          const im = pt.mesh as THREE.InstancedMesh;
          im.setMatrixAt(pt.start, hidden ? zero : pt.mat);
          im.instanceMatrix.needsUpdate = true;
        } else {
          const a = pt.mesh!.geometry.attributes.position as THREE.BufferAttribute, arr = a.array as Float32Array, o = pt.start * 3, n = pt.count * 3;
          if (hidden) { pt.saved = arr.slice(o, o + n); arr.fill(0, o, o + n); } else if (pt.saved) arr.set(pt.saved, o);
          a.needsUpdate = true;
        }
      }
    },
    extract(id) {
      const b = blds[id];
      if (!b) return null;
      const by = new Map<THREE.Material, THREE.BufferGeometry[]>();
      for (const pt of b.parts) {
        const g = pt.g.index ? pt.g.toNonIndexed() : pt.g.clone();
        if (pt.mat) g.applyMatrix4(pt.mat);
        (by.get(pt.m) ?? by.set(pt.m, []).get(pt.m)!).push(g);
      }
      const out = new THREE.Group();
      for (const [m, list] of by) {
        const src = m as THREE.MeshStandardMaterial;
        let mat: THREE.Material = src === litGlass ? glass : src;
        const tint = b.parts.find((q) => q.m === m)?.tint;
        if (tint && src !== glass) { const c = src.clone(); c.color.multiply(tint); c.onBeforeCompile = src.onBeforeCompile; mat = c; }
        const mesh = new THREE.Mesh(mergeGeometries(list), mat);
        mesh.castShadow = mesh.receiveShadow = true;
        out.add(mesh);
      }
      return out;
    },
  };

  const dropFallback = ctx.destruction.register({
    impact(i) {
      if (i.power < 3) return;
      ctx.destruction.debris(i.point, surfaceAt(i.point.x, i.point.z), Math.min(30, i.power), 4 + i.power * 0.3, i.dir);
    },
  });

  const districts: District[] = [{ id: 'test', name: 'Test Street', center: new THREE.Vector3(0, G, 0), radius: 400, minLevel: 1, maxLevel: 60 }];
  const roads: RoadPath[] = [{ points: [new THREE.Vector3(0, G, -80), new THREE.Vector3(0, G, 115)], width: 14, kind: 'street' }];
  const bounds = { minX: -200, maxX: 200, minZ: -400, maxZ: 300 };
  let map: HTMLCanvasElement | null = null;
  const r = ctx.render as any;
  if (r.fogLayout) Object.assign(r.fogLayout, { frontX: -3500, coverX: 2500, top: 220, topFull: 290, tongueZ: -4200, tongueWidth: 900, tongueReach: 3000 });

  let lights: { release(): void }[] = [];
  let lightT = 0;
  return {
    ...{ dropFallback, propSpots: Array.from({ length: 12 }, (_, i) => new THREE.Vector3((i % 2 ? 1 : -1) * (i % 4 === 0 ? 6.3 : 10.3), G, 2 - Math.floor(i / 2) * 13 - (i % 3))) },
    bounds, seaLevel: 0, startYaw: 0.1, sunBearing: 352,
    startPoint: new THREE.Vector3(1.5, G, 6),
    geoToWorld: (lat, lon) => new THREE.Vector3((lon + 122.4075) * 87987, 0, -(lat - 37.788) * 110574),
    worldToGeo: (p) => ({ lat: 37.788 - p.z / 110574, lon: -122.4075 + p.x / 87987 }),
    groundHeight: ground, floorHeight, isWater: (_x, z) => z < SHORE, surfaceAt, raycast, collide,
    landmarks: [], districts, buildings,
    districtAt: () => districts[0],
    roadsNear: () => roads,
    randomStreetPoint: (p, rad) => {
      const z = clamp(p.z + (ctx.rand() - 0.5) * 2 * rad, -105, 110);
      const x = z < -82 ? clamp(p.x + (ctx.rand() - 0.5) * 2 * rad, -60, 25) : (ctx.rand() - 0.5) * 7;
      return new THREE.Vector3(x, G, z);
    },
    getMapCanvas: () => {
      if (map) return map;
      map = document.createElement('canvas'); map.width = 256; map.height = 448;
      const g = map.getContext('2d')!, sx = (v: number) => ((v + 200) / 400) * 256, sz = (v: number) => ((v + 400) / 700) * 448;
      g.fillStyle = '#234'; g.fillRect(0, 0, 256, 448);
      g.fillStyle = '#555'; g.fillRect(0, sz(SHORE), 256, 448);
      g.fillStyle = '#aaa';
      for (const b of boxes) g.fillRect(sx(b.x0), sz(b.z0), Math.max(1, sx(b.x1) - sx(b.x0)), Math.max(1, sz(b.z1) - sz(b.z0)));
      return map;
    },
    update(dt) {
      const n = ctx.render.uniforms.night.value;
      for (const t of [tower, tower2, tower3]) t.emissiveIntensity = n * 0.5;
      litGlass.emissiveIntensity = n * 0.9;
      bulb.emissiveIntensity = n * 3;
      if ((lightT -= dt) > 0) return;
      lightT = 0.5;
      lights.forEach((l) => l.release());
      lights = [];
      if (n > 0.3) {
        const c = ctx.camera.position;
        lights = [...lamps].sort((a, b) => a.distanceToSquared(c) - b.distanceToSquared(c)).slice(0, 6).map((l) => ctx.render.light(l.clone().setX(l.x * 0.92).setY(l.y - 0.6), 0xffc890, 4 * n, 16, Infinity));
      }
    },
  };
}
