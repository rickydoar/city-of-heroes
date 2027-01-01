import * as THREE from 'three';
import type { DamageInfo, DestructionHandler, DestructionSystem, Entity, GameContext, Prop, PropSystem, SurfaceKind, Vec3, WorldSystem } from '../../../src/contracts';
import { powerScale } from '../../../src/contracts';
import { isHostile } from './combat';
import { clamp, rng } from './util';
import diffUrl from './assets/asphalt_02_diff_1k.jpg?url';
import norUrl from './assets/asphalt_02_nor_gl_1k.jpg?url';
import roughUrl from './assets/asphalt_02_rough_1k.jpg?url';

interface LiveProp extends Prop { half: number; spin: THREE.Vector3; rest: boolean; by?: Entity; dmg?: DamageInfo; live: boolean; life: number; home?: THREE.Vector3; gone: boolean }
/** Invisible stand-in for a building, so impacts still produce world:destroyed. */
interface Block { c: THREE.Vector3; r: number; hp: number; max: number }

const SURF: Record<SurfaceKind, number> = { concrete: 0x5e5a55, glass: 0x6d7a80, brick: 0x5a4038, wood: 0x4f4034, metal: 0x4a4c4e, asphalt: 0x2e2d2c, dirt: 0x4e4438, grass: 0x44482f, foliage: 0x3a422c, water: 0x8a949a, flesh: 0x4a2a26 };
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

function rockGeometry() {
  const g = new THREE.IcosahedronGeometry(1, 3), p = g.attributes.position, v = new THREE.Vector3();
  const cuts = [new THREE.Vector3(1, 0.3, 0.2), new THREE.Vector3(-0.6, 0.8, 0.3), new THREE.Vector3(0.1, -0.2, 1), new THREE.Vector3(-0.3, 0.1, -1), new THREE.Vector3(0.2, 1, -0.4)].map(c => c.normalize());
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).multiplyScalar(1 + 0.12 * Math.sin(v.x * 5 + v.y * 3) * Math.sin(v.z * 6 + v.x * 2));
    for (const c of cuts) { const d = v.dot(c) - 0.72; if (d > 0) v.addScaledVector(c, -d); }
    p.setXYZ(i, v.x, v.y * 0.75, v.z);
  }
  g.computeVertexNormals();
  return g;
}

export function createCity(ctx: GameContext, onImpact: () => void, gu: { fade: { value: THREE.Vector2 }; tint: { value: THREE.Color } }) {
  const loader = new THREE.TextureLoader();
  const aniso = Math.min(8, ctx.render.renderer.capabilities.getMaxAnisotropy());
  const load = async (url: string, srgb = false) => {
    const t = await loader.loadAsync(url);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const groundMat = new THREE.MeshStandardMaterial({ roughness: 1, transparent: true, normalScale: new THREE.Vector2(0.6, 0.6) });
  groundMat.onBeforeCompile = (sh) => {
    sh.uniforms.uFade = gu.fade; sh.uniforms.uTint = gu.tint;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vG;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = (modelMatrix * vec4(position, 1.0)).xz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vG; uniform vec2 uFade; uniform vec3 uTint;
      float gH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float gN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(gH(i), gH(i+vec2(1,0)), f.x), mix(gH(i+vec2(0,1)), gH(i+vec2(1,1)), f.x), f.y); }`)
      .replace('#include <map_fragment>', `#ifdef USE_MAP
        float gM = gN(vG * 0.08) * 0.6 + gN(vG * 0.31) * 0.4;
        vec2 gUv2 = mat2(0.8, -0.6, 0.6, 0.8) * vMapUv * 0.31 + 0.37;
        float gB = 0.25 + 0.5 * smoothstep(0.3, 0.7, gN(vG * 0.07 + 7.0));
        float gAvg = max(dot(textureLod(map, vec2(0.5), 12.0).rgb, vec3(0.333)), 0.01);
        float gA = dot(mix(texture2D(map, vMapUv).rgb, texture2D(map, gUv2).rgb, gB), vec3(0.333)) / gAvg;
        diffuseColor.rgb *= uTint * mix(1.0, gA, 0.6) * (0.85 + 0.3 * gM);
        #endif
        vec3 gV = normalize(vec3(vG.x, 0.0, vG.y) - cameraPosition);
        diffuseColor.a = smoothstep(uFade.x, uFade.y, -gV.y);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = max(roughnessFactor, 0.75);`);
  };
  const ground = new THREE.Mesh(new THREE.CircleGeometry(1, 64).rotateX(-Math.PI / 2), groundMat);
  ground.receiveShadow = true; ground.renderOrder = -1;
  ctx.scene.add(ground);

  const rockGeo = rockGeometry();
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x9a9690, roughness: 1 });
  const debMat = new THREE.MeshStandardMaterial({ roughness: 0.95 });
  const ready = Promise.all([load(diffUrl, true), load(norUrl), load(roughUrl)]).then(([d, n, r]) => {
    Object.assign(groundMat, { map: d, normalMap: n, roughnessMap: r }); groundMat.needsUpdate = true;
    Object.assign(rockMat, { map: d, normalMap: n, roughnessMap: r }); rockMat.color.setScalar(1.3); rockMat.needsUpdate = true;
    Object.assign(debMat, { normalMap: n }); debMat.needsUpdate = true;
  });

  let R = 60, extent = 300;
  let blocks: Block[] = [];
  const props = new Set<LiveProp>();
  let propId = 1;

  // ---------- debris ----------
  const ND = 240, NP = 96;
  const debMesh = new THREE.InstancedMesh(rockGeo, debMat, ND);
  debMesh.castShadow = true; debMesh.frustumCulled = false; debMesh.visible = false;
  const deb = Array.from({ length: ND }, (_, i) => { debMesh.setMatrixAt(i, ZERO); debMesh.setColorAt(i, new THREE.Color(1, 1, 1)); return { p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), s: 1, t: 0, life: 0 }; });
  let debI = 0;
  ctx.scene.add(debMesh);

  const dustGeo = new THREE.BufferGeometry();
  const dPos = new Float32Array(NP * 3), dCol = new Float32Array(NP * 4), dSize = new Float32Array(NP);
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dPos, 3));
  dustGeo.setAttribute('aCol', new THREE.BufferAttribute(dCol, 4));
  dustGeo.setAttribute('aSize', new THREE.BufferAttribute(dSize, 1));
  const dustMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { scale: { value: 500 } },
    vertexShader: `attribute vec4 aCol; attribute float aSize; uniform float scale; varying vec4 vC; varying float vS;
      void main(){ vC = aCol; vS = float(gl_VertexID) * 1.37; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_Position = projectionMatrix * mv; gl_PointSize = min(aSize * scale / max(-mv.z, 0.1), 300.0); }`,
    fragmentShader: `varying vec4 vC; varying float vS;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      void main(){ vec2 q = gl_PointCoord * 2.0 - 1.0; float f = n(q*2.5+vS)*0.6 + n(q*6.0+vS)*0.4;
        float a = smoothstep(0.0, 0.7, (1.0 - length(q)) * (0.4 + f));
        gl_FragColor = vec4(vC.rgb * (1.0 - q.y * 0.35), vC.a * a); }`,
  });
  const dustPts = new THREE.Points(dustGeo, dustMat);
  dustPts.frustumCulled = false; dustPts.renderOrder = 5;
  ctx.scene.add(dustPts);
  const dust = Array.from({ length: NP }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), c: new THREE.Color(), s: 1, t: 0, life: 0 }));
  let dustI = 0;
  const tmpC = new THREE.Color(), dustC = new THREE.Color(0x8c847a);

  const defaultDebris: DestructionSystem['debris'] = (p, kind, amount, speed, dir) => {
    const n = clamp(Math.ceil(amount || 0), 0, 30), r = ctx.rand;
    if (!n) return;
    const sp = clamp(speed || 8, 1, 80), sz = clamp(sp * 0.015, 0.08, 0.8);
    const base = new THREE.Color(SURF[kind] ?? SURF.concrete);
    if (kind !== 'water') {
      for (let k = 0; k < n; k++) {
        const i = debI++ % ND, d = deb[i];
        d.p.copy(p); d.p.y = Math.max(d.p.y, 0.2);
        d.v.set(r() - 0.5, r() * 0.8 + 0.3, r() - 0.5).normalize().multiplyScalar(sp * (0.4 + r() * 0.8));
        if (dir) d.v.addScaledVector(dir, sp * 0.6);
        d.s = sz * (0.5 + r()); d.t = 0; d.life = 2 + r() * 1.5;
        debMesh.setColorAt(i, tmpC.copy(base).multiplyScalar(0.7 + r() * 0.5));
      }
      debMesh.instanceColor!.needsUpdate = true; debMesh.visible = true;
    }
    const size = clamp(sp * 0.3, 1.5, 14);
    for (let k = 0; k < clamp(Math.ceil(n / 4), 1, 6); k++) {
      const d = dust[dustI++ % NP];
      d.p.set(p.x + (r() - 0.5) * size, Math.max(size * 0.3, p.y + (r() - 0.5) * size * 0.5), p.z + (r() - 0.5) * size);
      d.v.set((r() - 0.5) * sp * 0.5, r() * sp * 0.2 + 0.5, (r() - 0.5) * sp * 0.5);
      d.c.copy(base).lerp(dustC, 0.7);
      d.s = size * (0.7 + r() * 0.6); d.t = 0; d.life = 1.5 + r() * 1.8;
    }
  };
  let debrisFn = defaultDebris;

  // ---------- props ----------
  function makeProp(kind: string, object: THREE.Object3D, radius: number, half: number, mass: number, surface: SurfaceKind): LiveProp {
    const p: LiveProp = {
      id: propId++, kind, object, position: object.position, velocity: new THREE.Vector3(), radius, mass, health: 50 + mass * 0.1, held: false, surface,
      half, spin: new THREE.Vector3(), rest: true, live: false, life: Infinity, gone: false,
      setHeld(h) { p.held = h; p.rest = false; p.live = false; if (h) p.velocity.set(0, 0, 0); },
      launch(v, by, damage) {
        p.held = false; p.rest = false; p.live = true; p.by = by; p.dmg = damage; p.velocity.copy(v);
        p.spin.set(ctx.rand() * 6 - 3, ctx.rand() * 4 - 2, ctx.rand() * 6 - 3);
      },
      damage(info) {
        p.health -= info.amount;
        if (p.health <= 0 && !p.gone) {
          debrisFn(p.position, p.surface, 10, 10);
          ctx.events.emit('world:destroyed', { kind: 'prop', point: p.position.clone(), size: p.radius * 2, byPlayer: info.source?.team === 'player' });
          removeProp(p);
        }
      },
    };
    props.add(p);
    return p;
  }
  function removeProp(prop: Prop) {
    const p = prop as LiveProp;
    if (!props.delete(p)) return;
    p.gone = true; p.object.removeFromParent();
  }
  function spawn(kind: string, pt: Vec3, size: number, object?: THREE.Object3D) {
    size = Math.max(0.2, size || 1);
    const slab = kind === 'slab';
    let o = object;
    if (!o) {
      const m = new THREE.Mesh(rockGeo, rockMat);
      if (slab) m.scale.set(size * 0.8, size * 0.35, size * 0.6); else m.scale.setScalar(size * 0.6);
      m.castShadow = m.receiveShadow = true; o = m;
    }
    o.position.copy(pt);
    if (!o.parent) ctx.scene.add(o);
    const p = makeProp(kind, o, size * 0.5, size * (slab ? 0.17 : 0.3), size ** 3 * 800, 'concrete');
    p.rest = false;
    return p;
  }
  const propSys: PropSystem = {
    query: (pt, r, maxMass = Infinity) => [...props].filter(p => p.mass <= maxMass && p.position.distanceTo(pt) <= r + p.radius)
      .sort((a, b) => a.position.distanceToSquared(pt) - b.position.distanceToSquared(pt)),
    spawn(kind, pt, size, object) {
      const p = spawn(kind, pt, size, object);
      p.life = 30;
      const temp = [...props].filter(q => !q.home);
      if (temp.length > 30) removeProp(temp[0]);
      return p;
    },
    remove: removeProp,
  };

  function propHit(p: LiveProp, target?: Entity) {
    if (!p.live) return;
    p.live = false;
    const sp = p.velocity.length(), byPlayer = p.by?.team === 'player' || p.by?.team === 'ally';
    const info: DamageInfo = p.dmg ?? { amount: 15 * powerScale(p.by?.level ?? 1), type: 'physical', source: p.by, tags: ['thrown'] };
    if (target) ctx.combat.damage(target, { ...info, source: info.source ?? p.by, point: p.position.clone(), knockback: info.knockback ?? p.velocity.clone().multiplyScalar(0.3) });
    destruction.impact({ point: p.position.clone(), radius: Math.max(2, p.radius * 1.5), power: clamp(sp * 0.5 + Math.log10(p.mass + 10) * 3, 5, 60), type: info.type, dir: p.velocity.clone().normalize(), byPlayer });
    debrisFn(p.position, p.surface, 8, 10);
  }

  const handler: DestructionHandler = {
    impact(i) {
      const rad = Math.max(0.5, i.radius);
      for (const b of blocks) {
        if (b.hp <= 0) continue;
        const d = Math.max(0, Math.hypot(b.c.x - i.point.x, b.c.z - i.point.z) - b.r);
        if (d > rad) continue;
        b.hp -= i.power >= 80 ? b.max : i.power * (1 - 0.6 * d / rad);
        if (i.power >= 15) ctx.events.emit('world:destroyed', { kind: b.hp <= 0 ? 'building' : 'buildingPart', point: i.point.clone(), size: b.r * 2, byPlayer: !!i.byPlayer });
      }
      if (i.power >= 10) for (const p of props) {
        if (p.held || p.position.distanceTo(i.point) > rad + p.radius) continue;
        p.velocity.set(p.position.x - i.point.x, 0, p.position.z - i.point.z).normalize().multiplyScalar(clamp(i.power * 0.25, 3, 20));
        p.velocity.y = 5; p.spin.set(2, 1, 3); p.rest = false;
      }
      if (i.power >= 15 && i.point.y < rad) debrisFn(new THREE.Vector3(i.point.x, 0.2, i.point.z), 'asphalt', Math.min(16, i.power * 0.4), 6 + i.power * 0.25);
    },
  };
  const handlers = new Set<DestructionHandler>([handler]);
  const destruction: DestructionSystem = {
    impact(i) { onImpact(); for (const h of handlers) h.impact(i); ctx.events.emit('world:impact', i); },
    register(h) { handlers.add(h); return () => { handlers.delete(h); }; },
    debris(p, kind, amount, speed, dir) { debrisFn(p, kind, amount, speed, dir); },
    setDebrisProvider(fn) { debrisFn = fn ?? defaultDebris; },
  };

  const world: WorldSystem = {
    bounds: { minX: -300, maxX: 300, minZ: -300, maxZ: 300 },
    seaLevel: 0,
    geoToWorld: (lat, lon) => new THREE.Vector3((lon + 122.4075) * 88000, 0, -(lat - 37.788) * 111000),
    worldToGeo: (p) => ({ lat: 37.788 - p.z / 111000, lon: -122.4075 + p.x / 88000 }),
    groundHeight: () => 0,
    floorHeight: () => 0,
    isWater: () => false,
    surfaceAt: () => 'asphalt',
    raycast(o, dir, maxDist) {
      const d = dir.clone().normalize();
      if (d.y > -1e-6) return null;
      const t = -o.y / d.y;
      return t >= 0 && t <= maxDist ? { point: o.clone().addScaledVector(d, t), normal: new THREE.Vector3(0, 1, 0), dist: t, surface: 'asphalt', object: ground } : null;
    },
    collide: () => false,
    landmarks: [],
    districts: [{ id: 'arena', name: 'Arena', center: new THREE.Vector3(), radius: 300, minLevel: 1, maxLevel: 60 }],
    districtAt: () => world.districts[0],
    roadsNear: () => [{ points: [new THREE.Vector3(0, 0, -extent), new THREE.Vector3(0, 0, extent)], width: 16, kind: 'major' }],
    randomStreetPoint(p, r) {
      const a = ctx.rand() * Math.PI * 2, d = Math.sqrt(ctx.rand()) * r;
      const out = new THREE.Vector3(p.x + Math.cos(a) * d, 0, p.z + Math.sin(a) * d);
      const l = out.length();
      if (l > R) out.multiplyScalar(R / l);
      return out;
    },
    getMapCanvas() {
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const g = c.getContext('2d')!; g.fillStyle = '#333'; g.fillRect(0, 0, 128, 128);
      return c;
    },
    startPoint: new THREE.Vector3(),
  };

  let BH = 20;
  function reset() {
    for (const p of [...props]) removeProp(p);
    const r = rng(99), br = clamp(BH * 0.5, 8, 30);
    blocks = Array.from({ length: 16 }, (_, i) => {
      const a = i / 16 * Math.PI * 2;
      return { c: new THREE.Vector3(Math.cos(a) * (R + br), 0, Math.sin(a) * (R + br)), r: br, hp: 80, max: 80 };
    });
    for (let i = 0; i < 10; i++) {
      const a = (i + r() * 0.6) / 10 * Math.PI * 2, d = R * (0.85 + r() * 0.15), s = 0.8 + r() * 1.2;
      const p = spawn('rubble', new THREE.Vector3(Math.cos(a) * d, 0, Math.sin(a) * d), s);
      p.position.y = p.half; p.object.rotation.y = r() * 6; p.rest = true; p.home = p.position.clone(); p.object.visible = false;
    }
    for (const d of deb) d.life = 0;
    for (const d of dust) d.life = 0;
    for (let i = 0; i < ND; i++) debMesh.setMatrixAt(i, ZERO);
    debMesh.instanceMatrix.needsUpdate = true; debMesh.visible = false;
    dSize.fill(0); dustGeo.attributes.aSize.needsUpdate = true;
  }
  function build(radius: number, bossHeight: number) {
    R = Math.max(5, radius); BH = Math.max(1, bossHeight);
    extent = R * 2 + 50;
    const outer = Math.max(R * 20, BH * 25, 1500);
    ground.scale.setScalar(outer);
    const uv = ground.geometry.attributes.uv, pos = ground.geometry.attributes.position;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, pos.getX(i) * outer / 4, -pos.getZ(i) * outer / 4);
    uv.needsUpdate = true;
    Object.assign(world.bounds, { minX: -extent, maxX: extent, minZ: -extent, maxZ: extent });
    world.startPoint.set(0, 0, R * 0.6);
    world.districts[0].radius = extent;
    reset();
  }

  function update(dt: number) {
    for (const p of props) {
      p.life -= dt;
      if (p.life <= 0 && !p.held) { removeProp(p); continue; }
      if (p.held || !p.rest) p.object.visible = true;
      if (p.held || p.rest) continue;
      p.velocity.y -= 22 * dt;
      p.position.addScaledVector(p.velocity, dt);
      p.object.rotation.x += p.spin.x * dt; p.object.rotation.y += p.spin.y * dt; p.object.rotation.z += p.spin.z * dt;
      if (p.live) {
        const t = ctx.entities.query(p.position, p.radius, e => e !== p.by && (!p.by || isHostile(p.by.team, e.team)))[0];
        if (t) { propHit(p, t); p.velocity.multiplyScalar(-0.2); }
      }
      if (p.position.y <= p.half) {
        p.position.y = p.half;
        if (p.velocity.length() > 6) propHit(p);
        p.live = false;
        p.velocity.y = Math.abs(p.velocity.y) > 4 ? -p.velocity.y * 0.3 : 0;
        p.velocity.x *= Math.exp(-5 * dt); p.velocity.z *= Math.exp(-5 * dt);
        p.spin.multiplyScalar(Math.exp(-6 * dt));
        if (p.velocity.lengthSq() < 0.3) { p.velocity.set(0, 0, 0); p.rest = true; }
      }
    }
    if (debMesh.visible) {
      let any = false;
      for (let i = 0; i < ND; i++) {
        const d = deb[i];
        if (!d.life) continue;
        any = true; d.t += dt;
        if (d.t >= d.life) { d.life = 0; debMesh.setMatrixAt(i, ZERO); continue; }
        d.v.y -= 20 * dt; d.p.addScaledVector(d.v, dt);
        if (d.p.y < d.s * 0.5) { d.p.y = d.s * 0.5; d.v.y *= -0.3; d.v.x *= 0.7; d.v.z *= 0.7; }
        else { d.r.x += dt * 6; d.r.z += dt * 4; }
        debMesh.setMatrixAt(i, M.compose(d.p, Q.setFromEuler(d.r), S.setScalar(d.s * Math.min(1, (d.life - d.t) * 2))));
      }
      debMesh.instanceMatrix.needsUpdate = true;
      debMesh.visible = any;
    }
    for (let i = 0; i < NP; i++) {
      const d = dust[i];
      if (!d.life) { dSize[i] = 0; continue; }
      d.t += dt;
      if (d.t >= d.life) { d.life = 0; dSize[i] = 0; continue; }
      const u = d.t / d.life;
      d.v.multiplyScalar(Math.exp(-1.5 * dt)); d.p.addScaledVector(d.v, dt);
      d.p.toArray(dPos, i * 3);
      dCol[i * 4] = d.c.r; dCol[i * 4 + 1] = d.c.g; dCol[i * 4 + 2] = d.c.b; dCol[i * 4 + 3] = 0.35 * Math.min(1, u * 8) * (1 - u);
      dSize[i] = d.s * (0.6 + u * 1.2);
    }
    for (const k of ['position', 'aCol', 'aSize']) dustGeo.attributes[k].needsUpdate = true;
    dustMat.uniforms.scale.value = ctx.render.renderer.domElement.height * 0.5 * ctx.camera.projectionMatrix.elements[5];
  }

  return { world, destruction, props: propSys, build, reset, update, ready };
}
