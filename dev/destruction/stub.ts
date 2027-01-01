import * as THREE from 'three';
import type { BuildingAccess, BuildingInfo, RayHit, SurfaceKind, Vec3 } from '@/contracts';
import geo from './geo.json';

type Ring = [number, number][];
const ringOf = (f: number[]): Ring => {
  const r: Ring = [];
  for (let i = 0; i < f.length; i += 2) r.push([f[i], f[i + 1]]);
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return a > 0 ? r.reverse() : r;
};
const inside = (r: Ring, x: number, z: number) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > z !== r[j][1] > z && x < ((r[j][0] - r[i][0]) * (z - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  return c;
};

interface B { info: BuildingInfo & { gridStart: number; windowWidth: number; windowHeight: number; windowSill: number }; mesh: THREE.Mesh; hidden: boolean; box: number[]; kind: number }

/** Minimal stand-in city over real footprints, used when src/world is absent. */
export function createStubWorld(scene: THREE.Scene) {
  const tl = new THREE.TextureLoader();
  const tex = (n: string, srgb = true) => { const t = tl.load(`${import.meta.env.BASE_URL}destruction/tex/${n}.jpg`); t.wrapS = t.wrapT = THREE.RepeatWrapping; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  const cuts = { value: Array.from({ length: 24 }, () => new THREE.Vector4()) }, cutN = { value: 0 };

  const groundMat = (name: string, tint: number) => {
    const m = new THREE.MeshStandardMaterial({ map: tex(name + '_c'), normalMap: tex(name + '_n', false), color: tint, roughness: 0.9 });
    m.onBeforeCompile = (s) => {
      s.uniforms.uCuts = cuts; s.uniforms.uCutN = cutN;
      s.vertexShader = 'varying vec3 vG;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvG=(modelMatrix*vec4(position,1.)).xyz;');
      s.fragmentShader = 'varying vec3 vG; uniform vec4 uCuts[24]; uniform int uCutN;\n' + s.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
for(int i=0;i<24;i++){ if(i>=uCutN) break; vec4 c=uCuts[i]; float d=length(vG.xz-c.xy)/c.z; if(c.w>0.&&d<.92) discard; diffuseColor.rgb*=1.-.85*abs(c.w)*(1.-smoothstep(.6,1.7,d)); }`);
    };
    return m;
  };
  const uvXZ = (g: THREE.BufferGeometry, s: number) => { const p = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / s, p.getZ(i) / s); return g; };
  const road = new THREE.Mesh(uvXZ(new THREE.PlaneGeometry(3000, 3000).rotateX(-Math.PI / 2), 5), groundMat('asphalt', 0xbbbbbb));
  road.receiveShadow = true; scene.add(road);
  const walk = groundMat('concrete', 0x9a9a9a);
  for (const k of geo.blocks) {
    const sh = new THREE.Shape(ringOf(k).map(([x, z]) => new THREE.Vector2(x, -z)));
    const m = new THREE.Mesh(uvXZ(new THREE.ShapeGeometry(sh).rotateX(-Math.PI / 2).translate(0, 0.03, 0), 4), walk);
    m.receiveShadow = true; scene.add(m);
  }

  const facade = (name: string) => {
    const m = new THREE.MeshStandardMaterial({ map: tex(name + '_c'), vertexColors: true, roughness: 0.85 });
    m.customProgramCacheKey = () => 'stub-facade';
    m.onBeforeCompile = (s) => {
      s.vertexShader = 'attribute vec4 aWin; varying vec4 vWin; varying vec3 vWN;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvWin=aWin; vWN=normal;');
      s.fragmentShader = 'varying vec4 vWin; varying vec3 vWN;\n' + s.fragmentShader
        .replace('#include <color_fragment>', `#include <color_fragment>
float win=0.; vec3 wE=vec3(0.);
if(vWin.x>0.){ vec2 g=vMapUv*3./vWin.xy; g.y=(vMapUv.y*3.-4.4)/vWin.y; vec2 c=fract(g)-.5, id=floor(g);
  float h=fract(sin(dot(id,vec2(12.9,78.2)))*43758.5);
  win=step(abs(c.x),vWin.z*.5)*step(abs(c.y),vWin.w*.5)*step(0.,g.y);
  if(vMapUv.y*3.<3.3&&vMapUv.y*3.>.6) win=step(.08,fract(vMapUv.x*3./7.5));
  float fr=step(abs(c.x)*vWin.x,.04);
  win*=1.-fr;
  wE=mix(vec3(.05,.05,.05),vec3(.25,.2,.15),h*.6)*(.6+.4*c.y);
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.02),win); }`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(.85,.08,win);')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=win*.5;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance=wE*win;');
    };
    return m;
  };
  const mats = [facade('brick'), facade('plaster'), facade('concrete')];
  const styles: [string, SurfaceKind, number[], number, number, number][] = [
    ['brick', 'brick', [0xffffff, 0xd8c0b0, 0xc0a898], 3.2, 0.5, 0.55],
    ['stucco', 'concrete', [0xd8ccb8, 0xc8c0b0, 0xb8a890], 3.4, 0.5, 0.55],
    ['glass', 'glass', [0x70767c, 0x8a8c8e, 0x5c6066], 1.8, 0.92, 0.8],
  ];

  const list: B[] = geo.buildings.map((g, id) => {
    const ring = ringOf(g.r);
    const kind = g.h > 45 ? 2 : g.y && g.y < 1930 ? id % 2 : (id % 3 === 0 ? 2 : 1);
    const [style, surface, pal, bay, ww, wh] = styles[kind];
    const fh = kind === 2 ? 3.9 : 3.6;
    const top = Math.max(fh + 4.4, 4.4 + Math.round((g.h - 4.4) / fh) * fh);
    const colr = new THREE.Color(pal[id % 3]);
    const P: number[] = [], N: number[] = [], U: number[] = [], C: number[] = [], W: number[] = [];
    const v = (x: number, y: number, z: number, n: number[], u: number, w: number, win: number[]) => { P.push(x, y, z); N.push(...n); U.push(u / 3, w / 3); C.push(colr.r, colr.g, colr.b); W.push(...win); };
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 0.01) continue;
      const n = [-(b[1] - a[1]) / len, 0, (b[0] - a[0]) / len];
      const bw = len / Math.max(1, Math.floor(len / bay + 0.5));
      const win = len > 2.2 ? [bw, fh, ww, wh] : [0, 1, 0, 0];
      const q = [[a, 0, 0], [b, 0, len], [b, top, len], [a, 0, 0], [b, top, len], [a, top, 0]] as [number[], number, number][];
      for (const [p, y, u] of q) v(p[0], y, p[1], n, u, y, win);
    }
    for (const t of THREE.ShapeUtils.triangulateShape(ring.map((p) => new THREE.Vector2(p[0], p[1])), [])) {
      const [a, b, c] = t.map((i) => ring[i]);
      const cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
      for (const p of cr > 0 ? [a, c, b] : [a, b, c]) v(p[0], top, p[1], [0, 1, 0], p[0], p[1], [0, 1, 0, 0]);
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); bg.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    bg.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); bg.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); bg.setAttribute('aWin', new THREE.Float32BufferAttribute(W, 4));
    const mesh = new THREE.Mesh(bg, mats[kind]); mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh);
    const xs = ring.map((p) => p[0]), zs = ring.map((p) => p[1]);
    return { kind, mesh, hidden: false, box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)],
      info: { id, footprint: ring, baseY: 0, topY: top, surface, style, color: kind === 0 ? 0x8a5040 : pal[id % 3], floorHeight: fh, groundFloorHeight: 4.4, bayWidth: bay,
        edges: ring.map(() => 'shop' as const), gridStart: 4.4, windowWidth: ww, windowHeight: wh, windowSill: (1 - wh) / 2 } };
  });

  const buildings: BuildingAccess = {
    near: (p, r) => list.filter(({ box: b }) => Math.hypot(Math.max(b[0] - p.x, 0, p.x - b[2]), Math.max(b[1] - p.z, 0, p.z - b[3])) <= r).map((b) => b.info),
    at: (x, z) => list.find((b) => inside(b.info.footprint, x, z))?.info ?? null,
    setHidden(id, h) { list[id].hidden = h; list[id].mesh.visible = !h; },
    extract(id) { const m = new THREE.Mesh(list[id].mesh.geometry.clone(), list[id].mesh.material); m.castShadow = m.receiveShadow = true; return m; },
  };
  const raycast = (o: Vec3, d: Vec3, max: number): RayHit | null => {
    let best = max, hit: RayHit | null = null;
    if (d.y < 0) { const t = -o.y / d.y; if (t < best && t >= 0) { best = t; hit = { point: o.clone().addScaledVector(d, t), normal: new THREE.Vector3(0, 1, 0), dist: t, surface: 'asphalt' }; } }
    for (const b of list) {
      if (b.hidden) continue;
      const r = b.info.footprint, top = b.info.topY;
      if (d.y < 0 && o.y > top) { const t = (top - o.y) / d.y; if (t < best && inside(r, o.x + d.x * t, o.z + d.z * t)) { best = t; hit = { point: o.clone().addScaledVector(d, t), normal: new THREE.Vector3(0, 1, 0), dist: t, surface: 'concrete', object: { type: 'building', id: b.info.id } }; } }
      for (let i = 0; i < r.length; i++) {
        const a = r[i], c = r[(i + 1) % r.length], ex = c[0] - a[0], ez = c[1] - a[1], den = d.x * ez - d.z * ex;
        if (Math.abs(den) < 1e-9) continue;
        const rx = a[0] - o.x, rz = a[1] - o.z, t = (rx * ez - rz * ex) / den, u = (rx * d.z - rz * d.x) / den;
        if (t < 0 || t >= best || u < 0 || u > 1) continue;
        const y = o.y + d.y * t; if (y < 0 || y > top) continue;
        best = t; hit = { point: o.clone().addScaledVector(d, t), normal: new THREE.Vector3(-ez, 0, ex).normalize(), dist: t, surface: b.info.surface, object: { type: 'building', id: b.info.id } };
      }
    }
    return hit;
  };
  const r0 = geo.roads[0]?.p ?? [0, 0];
  return {
    bounds: { minX: -1500, maxX: 1500, minZ: -1500, maxZ: 1500 }, seaLevel: -10, buildings, landmarks: [], districts: [],
    startPoint: new THREE.Vector3(r0[0], 0, r0[1]),
    groundHeight: () => 0,
    floorHeight: (x: number, z: number, y = 1e5) => { const b = list.find((q) => !q.hidden && q.info.topY <= y && inside(q.info.footprint, x, z)); return b ? b.info.topY : 0; },
    isWater: () => false, surfaceAt: () => 'asphalt' as SurfaceKind, raycast, collide: () => false,
    setGroundCuts(l: { x: number; z: number; r: number; cut?: boolean; scorch?: number }[]) {
      l.slice(0, 24).forEach((c, i) => cuts.value[i].set(c.x, c.z, c.r, (c.cut === false ? -1 : 1) * Math.max(0.01, c.scorch ?? 1)));
      cutN.value = Math.min(24, l.length);
    },
    update() {},
  };
}
