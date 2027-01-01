import * as THREE from 'three';
import type { GameContext, GameModule, PowerPack } from '@/contracts';
import { Bus } from '@/core/events';
import { Input } from '@/core/input';
import { Registry } from '@/core/entities';
import { Combat } from '@/core/combat';
import { Destruction } from '@/core/destruction';
import { DILATED, TimeDilation } from '@/core/dilation';
import { Sparks } from '@/core/sparks';
import { mergeBosses, mergeCollision, mergeLandmarks, mergePacks } from '@/core/compose';
import { errorCounts, makeRng, reportError, smoothstep } from '@/core/util';
import { createStubWorld } from '@/core/stubs/world';
import { createStubHero } from '@/core/stubs/hero';
import { createStubAudio, createStubCity, createStubGame, createStubMonsters, createStubPowers, createStubUI } from '@/core/stubs/systems';
import { Renderer } from '@/render';
import { detectQuality, isQuality } from '@/render/quality';
import { gridSunBearing } from '@/render/aim';
import { bearingOf } from '@/render/lighting';
import { Rig } from '@/player/camera';
import { PlayerController } from '@/player/player';
import { Kit } from '@/player/kit';

const modules = import.meta.glob<Record<string, any>>(['./audio/index.ts', './world/index.ts', './landmarks*/index.ts', './nature/index.ts', './citylight/index.ts', './city/index.ts', './destruction/index.ts', './detail/index.ts', './hero/index.ts', './monsters/index.ts', './bosses/index.ts', './game/index.ts', './missions/index.ts', './ui/index.ts']);
const packLoaders = import.meta.glob<Record<string, any>>('./powers/*/index.ts');

const params = new URLSearchParams(location.search);
const skip = new Set((params.get('stub') ?? '').split(',').filter(Boolean));
const loaded: Record<string, 'module' | 'stub' | 'missing' | 'failed'> = {};

const boot = document.getElementById('boot')!;
const progress = (f: number, label: string) => {
  (boot.querySelector('.fill') as HTMLElement).style.width = `${Math.round(f * 100)}%`;
  boot.querySelector('.label')!.textContent = label;
};
const frame = () => new Promise((r) => setTimeout(r, 0));

async function load<T>(name: string, fn: string, args: unknown[], fallback?: () => T | Promise<T>): Promise<T | undefined> {
  const loader = modules[`./${name}/index.ts`];
  const key = name === 'game' ? fn : name;
  if (loader && !skip.has(name) && !skip.has('all')) {
    try {
      const mod = await loader();
      if (typeof mod[fn] !== 'function') throw new Error(`${name}/index.ts has no export ${fn}`);
      const out = await mod[fn](...args);
      loaded[key] = 'module';
      return out as T;
    } catch (err) {
      console.error(`[boot] ${fn} failed, using fallback`, err);
      loaded[key] = 'failed';
      return fallback?.();
    }
  }
  loaded[key] = fallback ? 'stub' : 'missing';
  return fallback?.();
}

async function start() {
  const { quality, gpu, software } = detectQuality(params);
  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.3, 45000);
  progress(0.05, 'Lighting the sky');
  await frame();
  const render = new Renderer(document.getElementById('app')!, camera, quality);
  if (software || params.has('fixedres')) render.autoResolution = false;
  const events = new Bus();
  const input = new Input(render.renderer.domElement);
  if (params.has('nolock')) input.capturePointer = false;
  const entities = new Registry(events);
  const rig = new Rig(camera);
  const sparks = new Sparks(render.scene, quality === 'low' ? 0.5 : 1, { tDepth: render.pipeline.common.tDepth, uNearFar: render.pipeline.common.uNearFar });
  const destruction = new Destruction(events, sparks.debris);

  const ctx = {
    THREE, scene: render.scene, camera, quality, time: 0, dt: 0, params,
    uiRoot: document.getElementById('ui')!, events, input, render, cam: rig, entities, destruction,
    rand: makeRng(Number(params.get('seed')) || (Date.now() & 0xffffff)),
  } as unknown as GameContext;
  const combat = (ctx.combat = new Combat(ctx)) as Combat;
  rig.ctx = ctx;

  const sim: [string, GameModule][] = [];
  const always: [string, GameModule][] = [];
  const track = (list: [string, GameModule][], name: string, m: unknown) => { if (m && typeof (m as GameModule).update === 'function') list.push([name, m as GameModule]); };

  const packClocks: [string, GameModule][] = [];
  // Packs download while the world builds.
  const packsP = Promise.all(Object.keys(packLoaders).sort().filter((k) => !skip.has('powers') && !skip.has('all')).map(async (k) => {
    try {
      const m = await packLoaders[k](); loaded[k] = 'module';
      if (typeof m.updateFx === 'function') packClocks.push([k, { update: (dt) => m.updateFx(ctx, dt) }]);
      return (m.pack ?? m.default) as PowerPack; }
    catch (err) { console.error(`[boot] ${k} failed`, err); loaded[k] = 'failed'; return null; }
  }));

  ctx.audio = (await load('audio', 'createAudio', [ctx], createStubAudio))!;
  track(always, 'audio', ctx.audio);

  progress(0.1, 'Building San Francisco');
  await frame();
  ctx.world = (await load('world', 'createWorld', [ctx, (f: number, l: string) => progress(0.1 + f * 0.5, l)], () => createStubWorld(ctx)))!;
  track(sim, 'world', ctx.world);
  progress(0.6, 'Raising landmarks');
  const landmarks: any[] = [];
  for (const k of Object.keys(modules).filter((k) => k.startsWith('./landmarks')).sort()) {
    const name = k.split('/')[1];
    const lm = await load<any>(name, 'createLandmarks', [ctx]);
    if (lm) { mergeLandmarks(ctx.world, lm); track(sim, name, lm); landmarks.push(lm); }
  }
  const citylight = await load<GameModule>('citylight', 'createCityLight', [ctx]);
  track(sim, 'citylight', citylight);
  progress(0.65, 'Growing parks');
  const nature = await load<any>('nature', 'createNature', [ctx]);
  track(sim, 'nature', nature);
  const grove = nature?.debug;
  if (grove?.field?.query && grove.models) {
    // Trees are absent from world.raycast, so expose them for camera placement.
    (ctx.world as any).treesNear = (p: THREE.Vector3, r: number) => grove.field.query(p, r)
      .filter((t: any) => !t.state && !t.shrub)
      .map((t: any) => { const m = grove.models[t.model]; return { x: t.x, z: t.z, r: Math.max(m.crownR.x, m.crownR.z) * t.sx }; });
  }
  sparks.floor = (x, z, y) => ctx.world.floorHeight(x, z, y);

  progress(0.7, 'Waking the city');
  const city = (await load<any>('city', 'createCity', [ctx], () => createStubCity(ctx)))!;
  ctx.city = city.city; ctx.props = city.props;
  track(sim, 'city', city);
  const wreck = await load<any>('destruction', 'createDestruction', [ctx]);
  if (wreck) { (ctx.world as any).dropFallback?.(); mergeCollision(ctx.world, wreck, true); track(sim, 'destruction', wreck); }
  const detail = await load<GameModule>('detail', 'createDetail', [ctx]);
  track(sim, 'detail', detail);

  progress(0.78, 'Suiting up');
  const avatar = (await load('hero', 'createHero', [ctx], createStubHero))!;
  const player = new PlayerController(ctx, avatar, rig);
  ctx.player = player;
  const blockers = [nature, city.city].filter((m) => typeof m?.collide === 'function');
  if (blockers.length) player.extraCollide = (p, r) => { let hit = false; for (const m of blockers) if (m.collide(p, r)) hit = true; return hit; };
  render.tracked = player;
  const sp = ctx.world.startPoint.clone();
  const fy = ctx.world.floorHeight(sp.x, sp.z, sp.y + 2);
  if (Number.isFinite(fy)) sp.y = fy;
  player.teleport(sp);
  const w = ctx.world as any;
  rig.yaw = player.yaw = w.startYaw ?? w.spawnYaw ?? (Math.hypot(sp.x, sp.z) > 50 ? Math.atan2(sp.x, sp.z) : 0);
  entities.add(player);
  const kit = new Kit(ctx, player, sparks);
  ctx.kit = kit;

  progress(0.84, 'Charging powers');
  const packs = mergePacks((await packsP).filter((p): p is PowerPack => !!p));
  ctx.powers = (await load('game', 'createPowerSystem', [ctx, packs], () => createStubPowers(ctx, packs)))!;
  track(sim, 'powers', ctx.powers);
  sim.push(...packClocks);
  // The power system fires base.melee and base.throw from the ability bar, including hold-to-repeat.
  kit.holdRepeat = loaded.createPowerSystem !== 'module';

  progress(0.9, 'Releasing monsters');
  ctx.monsters = (await load('monsters', 'createMonsters', [ctx], () => createStubMonsters(ctx)))!;
  track(sim, 'monsters', ctx.monsters);
  const bosses = await load<any>('bosses', 'createBosses', [ctx]);
  if (bosses) { ctx.bosses = bosses; mergeBosses(ctx.monsters, bosses); track(sim, 'bosses', bosses); }

  ctx.game = (await load('game', 'createGame', [ctx], () => createStubGame(ctx)))!;
  track(always, 'game', ctx.game);
  const managed = loaded.createGame === 'module';
  if (managed) { player.managed = true; player.autoRespawn = 0; }
  const missions = await load<any>('missions', 'createMissions', [ctx]);
  if (missions) { ctx.missions = missions; track(sim, 'missions', missions); }
  // The real UI drives the real game module, so it only loads alongside it.
  const ui = managed ? await load<GameModule>('ui', 'createUI', [ctx], () => createStubUI(ctx)) : ((loaded.ui = 'stub'), createStubUI(ctx));
  track(always, 'ui', ui);
  if (params.has('nohud')) ctx.uiRoot.style.display = 'none';

  // ---- Engine-level wiring ----
  const bearing = w.sunBearing ?? gridSunBearing(ctx.world, bearingOf(render.sunDirection));
  if (bearing !== null) render.aimSun(bearing);
  if (params.has('sunbearing')) render.aimSun(Number(params.get('sunbearing')));
  const tp = params.get('time');
  if (tp) { if (Number.isFinite(Number(tp))) render.setTimeOfDay(Number(tp)); else render.setPreset(tp); }
  if (params.has('scale')) { render.renderScale = Number(params.get('scale')) || 1; render.resize(); }
  if (params.has('freeze')) render.daySpeed = 0;
  const wx: Record<string, number> = {};
  for (const k of ['fog', 'overcast', 'storm']) if (params.has(k)) wx[k] = Number(params.get(k));
  const audioWeather = (t: { storm: number }) => events.emitAny('audio:weather', { rain: smoothstep(0.2, 0.9, t.storm), storm: t.storm });
  render.onWeather = audioWeather;
  if (Object.keys(wx).length) render.setBaseWeather(wx);

  render.onThunder = (s) => setTimeout(() => ctx.audio.play('thunder', { volume: 0.5 + s * 0.5 }), 400 + Math.random() * 1500);
  if (!managed) events.on('level:up', ({ level }) => {
    // The game module normally owns player stats; cover for it if it doesn't.
    queueMicrotask(() => { if (player.level !== level) player.setLevel(level); });
  });
  // Removals (r = 0) still pass so nothing is left behind.
  events.blocked = (k, e) => destruction.muted && k === 'ground:cut' && Number(e?.r ?? e?.radius) > 0;
  events.onAny('preview:start', () => { destruction.muted = true; });
  events.onAny('preview:end', () => { destruction.muted = false; });
  events.onAny('player:respawn', (e) => player.respawn(e?.point));
  events.onAny('settings:quality', (e) => {
    const q = e?.quality ?? e;
    if (!isQuality(q)) return;
    try { localStorage.setItem('coh.quality', q); } catch { /* ignore */ }
    if (e?.reload) location.reload();
  });
  events.onAny('settings:input', (e) => {
    if (e?.sensitivity !== undefined) rig.sensitivity = e.sensitivity;
    if (e?.invertY !== undefined) rig.invertY = !!e.invertY;
    if (e?.fov !== undefined) rig.baseFov = e.fov;
    if (e?.shake !== undefined) rig.shakeScale = e.shake;
  });
  events.onAny('render:daySpeed', (e) => { render.daySpeed = Number(e?.speed ?? e) || 0; });
  addEventListener('keydown', (e) => { if (e.code === 'KeyU' && input.enabled && !e.repeat) player.unstuck = true; });

  const dilation = new TimeDilation(events);
  const run = (list: [string, GameModule][], dt: number, slow = 1) => {
    for (const [name, m] of list) {
      try { m.update!(slow < 1 && DILATED.has(name) ? dt * slow : dt); } catch (err) { reportError(name, err); }
    }
  };
  const guard = (name: string, fn: () => void) => { try { fn(); } catch (err) { reportError(name, err); } };

  let weatherT = 1;
  const step = (realDt: number) => {
    input.update(realDt);
    const paused = ctx.game.state?.phase === 'paused';
    const dt = paused ? 0 : render.fx.step(realDt);
    ctx.dt = dt;
    ctx.time += dt;
    // Audio drops weather sent before its first unlock, so keep it informed.
    if ((weatherT -= realDt) <= 0) { weatherT = 2; audioWeather(render.weather); }
    entities.invalidate();
    if (!paused) {
      guard('kit', () => kit.update(dt));
      guard('player', () => player.update(dt));
      const slow = dilation.step(dt, player.position);
      run(sim, dt, slow);
      guard('combat', () => combat.update(dt));
      render.fx.autoSpeed = smoothstep(22, 80, player.velocity.length()) * 0.8;
      render.update(dt);
      sparks.setLighting(render.uniforms.sunDir.value, render.uniforms.sunColor.value, render.uniforms.fogColor.value);
      sparks.update(dt);
    }
    run(always, paused ? realDt : dt);
    if (!paused) guard('camera', () => rig.update(dt, realDt));
    render.groundLevel = Math.max(ctx.world.seaLevel, ctx.world.groundHeight(camera.position.x, camera.position.z));
    render.underwater = camera.position.y < ctx.world.seaLevel - 0.05 && ctx.world.isWater(camera.position.x, camera.position.z);
  };

  let undrawn = 0;
  const handle = {
    ctx, render, player, kit, rig, input, loaded, gpu, landmarks, citylight, nature, destruction: wreck, detail, dilation,
    manual: params.has('manual'),
    fps: 0,
    errors: errorCounts,
    /** Advance the simulation without waiting for rAF (testing and capture). */
    step(n = 1, dt = 1 / 60, draw = true) {
      for (let i = 0; i < n; i++) step(dt);
      undrawn += dt * n;
      if (draw) handle.draw(dt);
    },
    draw(dt = 1 / 60) { render.render(undrawn, dt); undrawn = 0; },
  };
  (window as any).__game = handle;

  progress(1, 'Ready');
  step(1 / 60);
  render.render(1 / 60, 1 / 60);
  boot.classList.add('done');
  setTimeout(() => boot.remove(), 900);
  events.emitAny('engine:ready', { loaded });

  let last = performance.now();
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    const raw = Math.max(0, (now - last) / 1000);
    last = now;
    if (handle.manual) return;
    handle.fps += (1 / Math.max(raw, 1e-3) - handle.fps) * 0.05;
    const dt = Math.min(raw, 0.05);
    step(dt);
    guard('render', () => render.render(ctx.dt, raw));
  };
  requestAnimationFrame(loop);
}

start().catch((err) => {
  console.error(err);
  progress(1, `Failed to start: ${err?.message ?? err}`);
});
