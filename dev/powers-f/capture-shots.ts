// Scripted shots used for stills and the showcase video. Loaded by capture.mjs.
import * as THREE from 'three';
import { getFx } from '@/powers/f/vfx/fx';
import { loading } from '@/powers/f/vfx/assets';
import * as E from '@/powers/f/vfx/effects';

const g = (window as any).__game;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const fx = getFx(g.ctx);
type Ev = [number, () => void];
interface Shot { dur: number; cam: [number[], number[], number[]?]; fov?: number; setup: () => Ev[]; powers?: string[]; m?: number; title?: string; storm?: number; day?: boolean; skip?: number; play?: (t: number, dt: number) => void }

let foes: any[] = [];
function crowd(cx = 0, cz = -16, n = 7, spread = 6) {
  foes = [];
  for (let i = 0; i < n; i++) { const a = i * 2.4, d = i ? spread * (0.4 + 0.6 * ((i * 0.37) % 1)) : 0; foes.push(g.spawnMonster([cx + Math.cos(a) * d, 0, cz + Math.sin(a) * d], { immortal: true, health: 1e7 })); }
  g.spawnProp('car', [cx + 7, 0.75, cz - 7], { yaw: 0.4 }); g.spawnProp('car', [cx - 9, 0.75, cz - 4], { yaw: 1.9 });
  g.setAim(foes[0]);
  return foes;
}
const cast = (id: string, hold?: number, i = 0) => () => { if (foes[i]) g.setAim(foes[i]); g.cast(id, hold); };
const side: Shot['cam'] = [[11, 3, -1], [0, 1.5, -9]];

export const shots: Record<string, Shot> = {
  strike: { dur: 3, cam: [[14, 3, 14], [0, 7, -10]], setup: () => [[0.1, () => E.skyStrike(fx, V(0, 0, -10), 2.5)]] },
  boom: { dur: 4, cam: [[12, 3, 12], [0, 3, -10]], setup: () => [[0.1, () => E.explosion(fx, V(0, 0, -10), 6)]] },
  fire: { dur: 4, cam: [[12, 3, 12], [0, 3, -10]], setup: () => [[0.1, () => E.explosion(fx, V(0, 0, -10), 6, E.FIRE)]] },
  nuke: { dur: 8, cam: [[0, 6, 90], [0, 28, -20]], fov: 60, setup: () => [[0.1, () => E.mushroom(fx, V(0, 0, -20), 18)]] },
  zone: { dur: 4, cam: [[8, 4, 6], [0, 0.5, -10]], setup: () => [[0, () => { E.radZone(fx, V(0, 0, -10), 8, 10); }]] },
  field: { dur: 3, cam: [[8, 4, 6], [0, 0.5, -10]], setup: () => [[0, () => { E.shockField(fx, V(0, 0, -10), 8, 10); }]] },
  misc: { dur: 3, cam: [[0, 3, 8], [0, 1.5, -10]], setup: () => [[0, () => { E.orb(fx, V(-5, 2, -10), 0.8, E.VOLT, 'plasma'); E.orb(fx, V(0, 2, -10), 0.8); E.orb(fx, V(5, 2, -10), 1, E.VOLT, 'dark'); E.beamFx(fx, V(-8, 5, -14), V(8, 4, -14), 0.4); for (let i = 0; i < 5; i++) fx.crystal(V(-4 + i * 2, 0, -5), 0.8, 2.5); }]] },

  hero: { dur: 6, storm: 0.85, cam: [[10, 2.2, 22], [0, 13, -20]], fov: 62, setup: () => { const c = E.stormCloud(fx, V(0, 42, -25), 45, 20); g.spawnProp('car', [-9, 0.75, -12], { yaw: 0.6 }); 
    const hit = (x: number, z: number, s: number) => () => { c.flashAt(V(x, 0, z)); E.skyStrike(fx, V(x, 0, z), s, E.VOLT, 48); };
    return [[2, hit(-22, -45, 1.2)], [2.3, hit(2, -20, 2.6)], [2.36, hit(24, -50, 1.4)]]; } },
  play: { dur: 8, day: true, powers: ['lightning'], m: 0.55, cam: [[0, 0, 0], [0, 0, 0]],
    play: (t, dt) => {
      const i = g.stubs.input, cam = g.ctx.cam;
      i.move.x = t < 1.8 ? 0.35 : t > 2.6 && t < 3.5 ? -0.6 : 0; i.move.y = 0;
      const p = g.ctx.player.position, want = Math.atan2(p.x + 1.5, 16 + p.z);
      cam.yaw += (want - cam.yaw) * Math.min(1, dt * 4); cam.pitch = t > 5.8 ? -0.1 + Math.min(0.28, (t - 5.8) * 0.3) : -0.1;
      cam.distance = t > 5.8 ? 5 + Math.min(4, (t - 5.8) * 4) : 5;
    },
    setup: () => { crowd(2, -14, 8, 6); return [[0.4, cast('lightning.bolt', 0, 0)], [0.95, cast('lightning.bolt', 0, 3)], [1.5, cast('lightning.bolt', 0, 5)], [2.2, cast('lightning.ball')], [3.6, cast('lightning.lance', 1.1, 0)], [5.6, cast('lightning.storm')]]; } },
  bolt1: { title: 'Charged Bolts · level 1', dur: 2.2, powers: ['lightning'], m: 0, cam: side, setup: () => { crowd(); return [0.2, 0.8, 1.4].map((t, i) => [t, cast('lightning.bolt', 0, i)] as Ev); } },
  bolt: { title: 'Charged Bolts · full mastery', dur: 3, powers: ['lightning'], m: 1, cam: [[12, 3, 0], [0, 2, -10], [13, 3.5, -4]], setup: () => { crowd(); return [0.2, 0.7, 1.2, 1.7, 2.2].map((t, i) => [t, cast('lightning.bolt', 0, i)] as Ev); } },
  ball: { title: 'Ball Lightning', dur: 3.5, powers: ['lightning'], m: 0.6, cam: [[9, 2.5, -2], [0, 1.8, -12], [10, 3, -6]], setup: () => { crowd(0, -18); return [[0.1, cast('lightning.ball')]]; } },
  lance: { title: 'Voltaic Lance', dur: 3, powers: ['lightning'], m: 0.8, cam: [[10, 2.5, 3], [0, 1.6, -10]], setup: () => { crowd(); return [[0.1, cast('lightning.lance', 1.4)]]; } },
  coil: { title: 'Overcharge', dur: 3, powers: ['lightning'], m: 0.7, cam: [[16, 4, -8], [3, 1.5, -19]], setup: () => { crowd(); return [[0.1, () => { g.setAim([6, 0, -21]); g.cast('lightning.coil'); }]]; } },
  water: { title: 'Current through water', dur: 3, powers: ['lightning'], m: 0.7, cam: [[30, 5, 8], [50, 0, -10]], setup: () => { g.ctx.player.teleport(V(36, 0, 0)); crowd(52, -10); return [[0.2, cast('lightning.bolt')], [1.4, cast('lightning.bolt', 0, 2)]]; } },
  storm: { title: 'Thunderstorm', dur: 5, powers: ['lightning'], m: 0.9, cam: [[30, 5, 45], [0, 18, -25], [24, 6, 38]], fov: 65, storm: 0.8, setup: () => { crowd(0, -25, 10, 12); return [[0.1, cast('lightning.storm')]]; } },
};

export function auto(id: string, powers: string[], m = 0.8, wide = false, hold = 1.5, dur = 4): string {
  shots[id] = { dur, powers, m, cam: wide ? [[30, 8, 40], [0, 14, -30]] : side, fov: wide ? 65 : 55, title: g.stubs.findAbility(id)?.name, setup: () => { crowd(0, wide ? -35 : -16, wide ? 10 : 7, wide ? 12 : 6); return [[0.1, cast(id, hold)]]; } };
  return id;
}

const mid: Shot['cam'] = [[16, 5, 6], [0, 3, -16], [18, 6, 0]];
const far: Shot['cam'] = [[-15, 6, 30], [0, 24, -60], [-10, 8, 50]];
const one = (key: string, id: string, powers: string[], o: Partial<Shot> & { hold?: number; at?: number } = {}) => {
  shots[key] = { title: g.stubs.findAbility(id)?.name, dur: 3, powers, m: 0.7, cam: mid, ...o,
    setup: () => { const z = o.at ?? -16; crowd(0, z, z < -30 ? 10 : 7, z < -30 ? 10 : 6); return [[0.1, cast(id, o.hold)]]; } };
};
one('rbolt', 'radiation.neutrinoBolt', ['radiation'], { cam: side, dur: 2.5 });
shots.rbolt.setup = () => { crowd(); return [0.2, 0.7, 1.2, 1.7].map((t, i) => [t, cast('radiation.neutrinoBolt', 0, i)] as Ev); };
one('irr', 'radiation.irradiate', ['radiation']);
one('gbeam', 'radiation.gammaBeam', ['radiation'], { cam: side, hold: 2.4 });
one('atomic', 'radiation.atomicBlast', ['radiation'], { cam: far, fov: 62, at: -60, dur: 6, skip: 1.6, m: 1 });
one('fulg', 'syn.fulguriteField', ['lightning', 'earth'], { dur: 3.5, skip: 0.8, m: 0.6 });
one('well', 'syn.ballLightningWell', ['lightning', 'gravity'], { dur: 3.5, skip: 1.5, m: 0.6, cam: [[18, 6, 8], [0, 5, -16], [20, 7, 2]] });
one('melt', 'syn.meltdown', ['radiation', 'fire'], { dur: 4, skip: 2.5, m: 0.6, cam: [[14, 5, 22], [0, 10, -25], [10, 6, 18]], fov: 62, at: -25 });
shots.storm.skip = 1.2; shots.storm.dur = 4; shots.lance.skip = 0.6; shots.lance.dur = 2.2;


let cur: Shot, evs: Ev[], t = 0;
export async function ready() { await Promise.all(loading); }
export function begin(name: string) {
  cur = shots[name]; g.clear(); fx.clear(); g.ctx.render.setWeather({ storm: cur.storm ?? 0, overcast: 0, fog: 0 }, 0);
  g.stubs.config.freeCasts = true;
  g.loadout(cur.powers ?? [], cur.m ?? 0, cur.m ? 20 + Math.round(cur.m * 40) : 1);
  g.ctx.render.setTimeOfDay(cur.day ? 14 : 18);
  if (cur.play) { g.setCamera(null, [0, 0, 0], 60); g.ctx.cam.yaw = 0; g.ctx.cam.pitch = -0.08; g.ctx.cam.distance = 6; }
  else g.setCamera(cur.cam[0], cur.cam[1], cur.fov ?? 55);
  g.advance(0.2, 1 / 30, false);
  evs = cur.setup().sort((a, b) => a[0] - b[0]); t = 0;
  for (let i = 0; i < Math.round((cur.skip ?? 0) * 30); i++) frame(1 / 30, false);
  let el = document.getElementById('cap');
  if (!el) { el = document.createElement('div'); el.id = 'cap'; el.style.cssText = 'position:fixed;left:36px;bottom:28px;color:#eee;font:500 20px system-ui;letter-spacing:.04em;text-shadow:0 1px 6px #000;z-index:99'; document.body.appendChild(el); }
  el.textContent = cur.title ?? '';
  return cur.dur;
}
export function frame(dt: number, render = true, noData = false) {
  t += dt;
  while (evs.length && evs[0][0] <= t) evs.shift()![1]();
  cur.play?.(t, dt);
  const [a, b, c] = cur.cam;
  if (c) { const k = Math.max(0, t - (cur.skip ?? 0)) / cur.dur; g.setCamera(a.map((v, i) => v + (c[i] - v) * k), b); }
  g.step(dt, render);
  if (render && !noData) return g.arena.renderer.domElement.toDataURL('image/jpeg', 0.92);
}
export function errors() { return g.stubs.errors.map((e: any) => `${e.where}: ${e.error?.stack ?? e.error}`); }
(window as any).__cap = { shots, auto, ready, begin, frame, errors, fx, E };
