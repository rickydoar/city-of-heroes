import * as THREE from 'three';
import type { GameContext, PowerId, Quality } from '../../../src/contracts';
import { createCamera, createInput, createMonsters, createPlayer, type Auto } from './actors';
import { createCity } from './city';
import { createCombat, createEntities, createEvents } from './combat';
import { createRender } from './render';
import { rng } from './util';

export interface Harness {
  ctx: GameContext;
  /** Advance stubs (player, adds, debris, destruction, lights, camera shake) by dt. Does not render. */
  update(dt: number): void;
  render(): void;
  /** Place the camera manually; pass null to return to the chase camera. */
  setCamera(pos: THREE.Vector3 | null, look?: THREE.Vector3): void;
  /** Scale of the arena: open ground of radius r around the origin. */
  setArena(radius: number, bossHeight: number): void;
  resetArena(): void;
  showPlayer(v: boolean): void;
  /** Player damage is still logged, but health never drops below 1. */
  godMode: boolean;
  /** move: world-space direction (length <= 1). fly: target altitude in meters. */
  auto: Auto;
  log: { events: Record<string, number>; damageTaken: number; impacts: number; addsSpawned: number };
  /** Resolves once the HDRI and ground textures are loaded. */
  ready: Promise<void>;
}

const noop = () => {};
const unsub = () => noop;

export function createHarness(opts: { quality: Quality; width?: number; height?: number; container?: HTMLElement }): Harness {
  const container = opts.container ?? document.body;
  const w = opts.width ?? (container.clientWidth || innerWidth), h = opts.height ?? (container.clientHeight || innerHeight);
  const params = new URLSearchParams(location.search);
  const camera = new THREE.PerspectiveCamera(55, w / h, 0.1, 5000);
  const log: Harness['log'] = { events: {}, damageTaken: 0, impacts: 0, addsSpawned: 0 };
  const auto: Auto = { move: null, fly: null, attack: false };

  const inp = createInput();
  const cam = createCamera(camera, inp);
  const ren = createRender(opts.quality, w, h, container, camera, cam.rig.shake);
  inp.bind(ren.sys.renderer.domElement);
  const uiRoot = document.createElement('div');
  uiRoot.style.cssText = 'position:fixed;inset:0;pointer-events:none;overflow:hidden;';
  container.appendChild(uiRoot);

  const ctx = { THREE, scene: ren.sys.scene, camera, quality: opts.quality, time: 0, dt: 0, params, uiRoot, events: createEvents(log.events), input: inp.input, render: ren.sys, cam: cam.rig, entities: createEntities(), rand: rng(Number(params.get('seed')) || 1) } as unknown as GameContext;
  ctx.combat = createCombat(ctx);
  const city = createCity(ctx, () => log.impacts++, ren.groundU);
  Object.assign(ctx, { world: city.world, destruction: city.destruction, props: city.props });
  const pl = createPlayer(ctx, inp, auto, (n) => (log.damageTaken += n), cam.snap, () => harness.godMode);
  ctx.player = pl.player;
  ctx.entities.add(pl.player);
  const mons = createMonsters(ctx, () => log.addsSpawned++);
  ctx.monsters = mons.sys;

  const owned: PowerId[] = [];
  Object.assign(ctx, {
    audio: { play: () => null, setMusic: noop, setIntensity: noop, setVolume: noop },
    city: { alarm: noop, civiliansNear: () => [], density: 0, clear: noop },
    kit: {
      stats: { meleeDamage: 1, meleeRange: 2.2, meleeArc: 1, meleeKnockback: 1, meleeSpeed: 1, meleeType: 'physical', meleeDestruction: 0, comboLength: 3, maxLiftMass: 60, grabRange: 2.5, throwSpeed: 1, throwDamage: 1, canGrabEnemies: false, maxGrabEnemyMass: 0 },
      abilities: [], addModifier: unsub, held: () => null, perform: noop,
    },
    powers: {
      defs: new Map(), synergies: [], owned: () => owned, grant: (id) => { if (!owned.includes(id)) owned.push(id); },
      rank: () => 0, invested: () => 0, canLearn: () => false, learn: () => false, respec: noop,
      unlockedAbilities: () => [], activeSynergies: () => [], slots: () => [], equip: noop, runtime: () => null,
    },
    game: {
      state: { phase: 'playing', level: pl.player.level, xp: 0, xpToNext: 100, talentPoints: 0, pendingPicks: 0, cityHealth: 1, kills: 0, objectives: [], stats: {} },
      addXp: (n) => { ctx.game.state.xp += n; },
      setPhase: (ph) => { ctx.game.state.phase = ph; ctx.events.emit('game:phase', { phase: ph }); },
      offerPowers: () => [], choosePower: noop, save: noop, load: () => false,
    },
  } satisfies Partial<GameContext>);
  ctx.events.on('entity:killed', (e) => { if (e.target.team === 'monster') ctx.game.state.kills++; });

  if (!opts.width && !opts.height) addEventListener('resize', () => {
    const nw = container.clientWidth || innerWidth, nh = container.clientHeight || innerHeight;
    ren.resize(nw, nh); camera.aspect = nw / nh; camera.updateProjectionMatrix();
  });

  const setArena = (radius: number, bossHeight: number) => {
    city.build(radius, bossHeight); ren.fit(radius, bossHeight); cam.fit(bossHeight); pl.fit(bossHeight);
    camera.far = Math.max(3000, radius * 30, bossHeight * 30); camera.updateProjectionMatrix();
    cam.update(0, pl.player);
  };
  setArena(60, 20);

  const harness: Harness = {
    ctx, auto, log, setArena, godMode: params.has('god'),
    ready: Promise.all([ren.ready, city.ready]).then(noop),
    update(dt) {
      if (!(dt > 0)) return;
      ctx.dt = dt; ctx.time += dt;
      inp.begin();
      pl.update(dt); mons.update(dt); city.update(dt); ren.update(dt); cam.update(dt, pl.player);
      inp.end();
    },
    render: ren.render,
    setCamera: cam.set,
    showPlayer: (v) => pl.player.avatar.setVisible(v),
    resetArena() { city.reset(); mons.sys.despawn(); ren.clear(); pl.reset(); cam.update(0, pl.player); },
  };
  return harness;
}
