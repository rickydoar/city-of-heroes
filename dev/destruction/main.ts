import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { DAMAGE_TYPES, type DamageType, type DestructionHandler, type GameContext, type Quality } from '@/contracts';
import { createDestruction } from '@/destruction';
import { createStubWorld } from './stub';

// Uses the real renderer and world when they are checked out beside this module.
const engine = import.meta.glob<any>('../../src/render/index.ts');
const worlds = import.meta.glob<any>('../../src/world/index.ts');

const params = new URLSearchParams(location.search);
const hud = document.getElementById('hud')!, app = document.getElementById('app')!;
const manual = params.has('manual');
if (params.has('nohud')) { hud.style.display = 'none'; document.getElementById('x')!.style.display = 'none'; }
const quality = (params.get('quality') ?? params.get('q') ?? 'high') as Quality;
const camera = new THREE.PerspectiveCamera(+(params.get('fov') ?? 60), innerWidth / innerHeight, 0.3, 20000);
const hour = params.get('time') ?? 'golden', bearing = +(params.get('sun') ?? 250);

let render: any, draw: (dt: number) => void;
const eng = Object.values(engine)[0];
if (eng && !params.has('plain')) {
  const { Renderer } = await eng();
  render = new Renderer(app, camera, quality, true);
  render.autoResolution = false; render.daySpeed = 0;
  if (Number.isFinite(+hour)) render.setTimeOfDay(+hour); else render.setPreset(hour); render.aimSun(bearing);
  if (params.has('scale')) { render.renderScale = +params.get('scale')!; render.resize(); }
  draw = (dt) => { render.fx.step?.(dt); render.update(dt); render.render(dt, dt); };
} else {
  const r = new THREE.WebGLRenderer({ antialias: false });
  r.setSize(innerWidth, innerHeight); r.toneMapping = THREE.AgXToneMapping; r.shadowMap.enabled = true;
  app.appendChild(r.domElement);
  const scene = new THREE.Scene();
  const el = THREE.MathUtils.degToRad(22), br = THREE.MathUtils.degToRad(bearing);
  const dir = new THREE.Vector3(Math.sin(br) * Math.cos(el), Math.sin(el), -Math.cos(br) * Math.cos(el));
  const sky = new Sky(); sky.scale.setScalar(9000); sky.material.uniforms.sunPosition.value.copy(dir);
  sky.material.fragmentShader = sky.material.fragmentShader.replace('gl_FragColor = vec4( texColor, 1.0 );', 'gl_FragColor = vec4( min( texColor * 0.5, vec3( 3.0 ) ), 1.0 );');
  const es = new THREE.Scene(); es.add(sky); sky.material.uniforms.showSunDisc.value = 0;
  scene.environment = new THREE.PMREMGenerator(r).fromScene(es, 0.02, 0.1, 10000).texture; scene.environmentIntensity = 0.7;
  sky.material.uniforms.showSunDisc.value = 1; scene.add(sky);
  const sun = new SunLight(0xffd2a0, 4.5); sun.position.copy(dir); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.camera.far = 400; sun.shadow.normalBias = 0.05; scene.add(sun);
  scene.fog = new THREE.FogExp2(0xc9b8a8, 0.0004);
  const comp = new EffectComposer(r, new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 }));
  comp.addPass(new RenderPass(scene, camera)); comp.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.25, 0.4, 2.5)); comp.addPass(new OutputPass());
  const lights = Array.from({ length: 4 }, () => { const l = new THREE.PointLight(0xffffff, 0, 10, 1.4); scene.add(l); return { l, h: null as any }; });
  render = {
    renderer: r, scene, sunDirection: dir, timeOfDay: 17.5, fx: new Proxy({}, { get: () => () => {} }), setTimeOfDay() {}, setWeather() {},
    uniforms: { time: { value: 0 }, night: { value: 0 }, fogColor: { value: new THREE.Color(0.55, 0.5, 0.46) }, sunDir: { value: dir }, sunColor: { value: new THREE.Color(0xffd2a0).multiplyScalar(4.5) } },
    light(p: THREE.Vector3, c: THREE.ColorRepresentation, i: number, range: number, dur: number) {
      const s = lights.find((q) => !q.h) ?? lights[0];
      const h = { position: p.clone(), intensity: i, range, t: dur, release() { h.t = 0; } };
      s.h = h; s.l.color.set(c); s.l.distance = range; return h;
    },
  };
  draw = (dt) => {
    render.uniforms.time.value += dt; sky.position.copy(camera.position);
    for (const s of lights) {
      if (s.h) { s.h.t -= dt; if (s.h.t <= 0) s.h = null; }
      s.l.intensity = s.h ? Math.min(s.h.intensity, 6) * Math.pow(s.h.range * 0.3, 1.4) * 0.8 : 0;
      if (s.h) s.l.position.copy(s.h.position);
    }
    comp.render(dt);
  };
}

const L = new Map<string, Set<(e: any) => void>>();
const log: any[] = [];
const events = {
  on(k: string, f: any) { if (!L.has(k)) L.set(k, new Set()); L.get(k)!.add(f); return () => L.get(k)!.delete(f); },
  emit(k: string, e: any) { if (k !== 'world:impact') log.push({ k, ...e, point: e?.point?.toArray?.().map(Math.round) }); L.get(k)?.forEach((f) => f(e)); },
  onAny(k: string, f: any) { return events.on(k, f); }, emitAny(k: string, e: any) { events.emit(k, e); },
};
const handlers = new Set<DestructionHandler>();
let shake = 0;
const player = { position: new THREE.Vector3(), level: 10, team: 'player' };
const ctx = {
  THREE, scene: render.scene, camera, quality, time: 0, dt: 0.016, params, uiRoot: document.body, events, rand: Math.random, render, player,
  cam: { camera, shake(i: number) { shake = Math.max(shake, i); } },
  audio: { play: () => null }, city: { alarm() {} }, combat: { damageArea: () => [] },
  destruction: { impact(i: any) { handlers.forEach((h) => h.impact(i)); events.emit('world:impact', i); }, register(h: DestructionHandler) { handlers.add(h); return () => handlers.delete(h); }, debris() {}, setDebrisProvider() {} },
} as any as GameContext;

const wl = Object.values(worlds)[0];
const real = !!wl && !params.has('stub');
const world: any = real ? await (await wl()).createWorld(ctx, (f: number, l: string) => (hud.textContent = `${l} ${(f * 100) | 0}%`)) : createStubWorld(render.scene);
ctx.world = world;
// Shorter draw distance speeds up software-rendered captures.
if (params.has('range') && world.gfx?.q) { const k = +params.get('range')!; world.gfx.q = { ...world.gfx.q }; Object.assign(world.gfx.q, { mid: world.gfx.q.mid * k, far: world.gfx.q.far * k }); }
const access = world.buildings;
if (params.has('noaccess')) { world.buildings = undefined; world.setGroundCuts = undefined; }

// ?fxq= sets the destruction budget independently of the render quality.
if (params.has('fxq')) (ctx as any).quality = params.get('fxq');
const D: any = await createDestruction(ctx);
// Same layering the engine applies.
const ray0 = world.raycast.bind(world), col0 = world.collide.bind(world), fl0 = world.floorHeight.bind(world);
world.raycast = (o: any, d: any, m: number) => {
  const a = ray0(o, d, m);
  const s = a && a.point.y <= world.groundHeight(a.point.x, a.point.z) + 0.05 ? D.floorHeight(a.point.x, a.point.z, a.point.y + 0.5) : null;
  const open = s !== null && s < a.point.y - 0.05;
  const b = D.raycast(o, d, a && !open ? a.dist : m);
  return b && (!a || open || b.dist <= a.dist) ? b : a;
};
world.collide = (p: any, r: number, h: number, n: any) => { const a = col0(p, r, h, n); return D.collide(p, r, h, n) || a; };
world.floorHeight = (x: number, z: number, y?: number) => {
  const a = fl0(x, z, y), b = D.floorHeight(x, z, y ?? 1e5);
  if (b === null) return a; if (!(a > b)) return b;
  const g = world.groundHeight(x, z); return b < g - 0.01 && a <= g + 0.05 ? b : a;
};

// ---- scripted helpers
const V = (a: number[]) => new THREE.Vector3(a[0], a[1], a[2]);
let yaw = 0, pitch = 0;
const base = new THREE.Vector3();
function look(p: number[], t: number[]) {
  base.copy(V(p)); camera.position.copy(base); camera.lookAt(V(t)); camera.updateMatrixWorld();
  const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ'); yaw = e.y; pitch = e.x;
  player.position.copy(base);
}
function go(p: number[], t: number[]) { look(p, t); world.settle?.(camera.position); render.pipeline?.cut?.(); }
function hit(p: number[], power: number, type: DamageType = 'physical', o: any = {}) {
  ctx.destruction.impact({ point: V(p), radius: o.radius ?? 2 + power * 0.15, power, type, dir: o.dir ? V(o.dir) : undefined, byPlayer: true, ...o.extra } as any);
}
function shoot(from: number[], to: number[], power: number, type: DamageType = 'physical', o: any = {}) {
  const a = V(from), d = V(to).sub(a).normalize();
  const h = world.raycast(a, d, 3000);
  if (h) hit(h.point.toArray(), power, type, { dir: d.toArray(), ...o });
  return h ? { p: h.point.toArray(), n: h.normal.toArray(), id: h.object?.id } : null;
}
/** Describe buildings near a point. */
function find(x: number, z: number, r = 200) {
  return (access?.near(new THREE.Vector3(x, 0, z), r) ?? []).map((b: any) => {
    const n = b.footprint.length; let cx = 0, cz = 0, a = 0;
    b.footprint.forEach((p: number[], i: number) => { cx += p[0] / n; cz += p[1] / n; const q = b.footprint[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; });
    const fronts = b.footprint.map((p: number[], i: number) => { const q = b.footprint[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1]); return { k: b.edges?.[i], l: +l.toFixed(1), m: [+((p[0] + q[0]) / 2).toFixed(1), +((p[1] + q[1]) / 2).toFixed(1)], n: [+(-(q[1] - p[1]) / l).toFixed(2), +((q[0] - p[0]) / l).toFixed(2)] }; })
      .filter((e: any) => e.l > 8 && e.k !== 'party').sort((u: any, v: any) => v.l - u.l).slice(0, 3);
    return { id: b.id, c: [Math.round(cx), Math.round(cz)], y: +b.baseY.toFixed(1), h: Math.round(b.topY - b.baseY), a: Math.round(-a / 2), style: b.style, surf: b.surface, tiers: b.tiers?.length ?? 0, fronts };
  });
}

const timeline: { t: number; f: () => void }[] = [];
let director: ((t: number) => void) | null = null;
function step(dt: number) {
  ctx.time += dt; ctx.dt = dt;
  for (let i = timeline.length - 1; i >= 0; i--) if (timeline[i].t <= ctx.time) timeline.splice(i, 1)[0].f();
  director?.(ctx.time);
  camera.position.copy(base);
  if (shake > 0.01 && !params.has('noshake')) { const s = shake * 0.12; camera.position.x += Math.sin(ctx.time * 61) * s; camera.position.y += Math.sin(ctx.time * 47 + 1) * s; }
  shake *= Math.exp(-dt * 3);
  camera.updateMatrixWorld();
  world.update?.(dt); D.update(dt);
}
function advance(sec: number, dt = 1 / 30) { for (let t = 0; t < sec - 1e-6; t += dt) { step(dt); render.lights?.update(dt, camera.position, 1.6); } }
function frame(n = 1, dt = 1 / 30) { for (let i = 0; i < n; i++) { step(dt); draw(dt); } }
function still(n = 6) { for (let i = 0; i < n; i++) draw(1 / 60); }

(window as any).__game = { ctx, world, access, D, camera, render, THREE, log, look, go, hit, shoot, find, step, advance, frame, still, draw,
  at: (t: number, f: () => void) => timeline.push({ t: ctx.time + t, f }), direct: (f: any) => (director = f),
  aim: (b: number) => render.aimSun?.(b),
  capture: (q = 0.92) => render.renderer.domElement.toDataURL('image/jpeg', q) };

const sp = world.startPoint;
go([sp.x, sp.y + 30, sp.z], real ? [700, 60, -450] : [0, 10, 0]);
if (params.has('cam')) { const c = params.get('cam')!.split(',').map(Number); go(c.slice(0, 3), c.slice(3)); }

// ---- interactive
let power = 20, type = 0;
const keys = new Set<string>();
addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.code.startsWith('Digit')) type = (+e.code[5] + 9) % 10 % DAMAGE_TYPES.length;
  if (e.code === 'KeyR') D.reset();
  if (e.code === 'KeyB') D.rebuild();
  if (e.code === 'KeyX') { const h = world.raycast(camera.position, camera.getWorldDirection(new THREE.Vector3()), 2000); if (h?.object?.id !== undefined) D.collapse(h.object.id, undefined, DAMAGE_TYPES[type]); }
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('wheel', (e) => { power = THREE.MathUtils.clamp(power + (e.deltaY < 0 ? 5 : -5), 5, 100); });
render.renderer.domElement.addEventListener('mousedown', () => {
  if (!document.pointerLockElement) { render.renderer.domElement.requestPointerLock(); return; }
  const d = camera.getWorldDirection(new THREE.Vector3());
  shoot(base.toArray(), base.clone().add(d).toArray(), power, DAMAGE_TYPES[type]);
});
addEventListener('mousemove', (e) => { if (document.pointerLockElement) { yaw -= e.movementX * 0.002; pitch = THREE.MathUtils.clamp(pitch - e.movementY * 0.002, -1.5, 1.5); } });
if (!manual) {
  let last = performance.now();
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000)); last = now;
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    const s = (keys.has('ShiftLeft') ? 120 : 20) * dt, f = camera.getWorldDirection(new THREE.Vector3()), r = new THREE.Vector3().crossVectors(f, camera.up).normalize();
    if (keys.has('KeyW')) base.addScaledVector(f, s); if (keys.has('KeyS')) base.addScaledVector(f, -s);
    if (keys.has('KeyD')) base.addScaledVector(r, s); if (keys.has('KeyA')) base.addScaledVector(r, -s);
    if (keys.has('Space')) base.y += s; if (keys.has('KeyC')) base.y -= s;
    player.position.copy(base);
    frame(1, dt);
    hud.textContent = `power ${power} (wheel)  type ${DAMAGE_TYPES[type]} (1-9)\nclick fire, WASD/Space/C fly, X collapse (with ?collapse), B rebuild, R reset\n${JSON.stringify(D.stats())}`;
  };
  requestAnimationFrame(loop);
}
