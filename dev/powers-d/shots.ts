import * as THREE from 'three';
import type { PowerId } from '@/contracts';
import { pack } from '@/powers/d';

interface Shot { name: string; dur: number; setup(): void; frame(t: number): void }

/** Scripted showcase shots used for capture. */
export function createShots(g: any) {
  const { stubs, ctx } = g; const p = ctx.player;
  const once = new Set<string>();
  const at = (t: number, when: number, key: string, fn: () => void) => { if (t >= when && !once.has(key)) { once.add(key); fn(); } };
  const load = (ids: PowerId[], m: number, skip: string[] = []) => {
    const r = stubs.autoRanks(ids, Math.round(m * 40));
    for (const d of pack.powers) if (ids.includes(d.id)) for (const t of d.talents) if (t.grants) r[t.id] = 1;
    for (const s of ['earth.colossus', 'earth.sandstorm', 'earth.orbit', 'earth.antlion', 'speed.perimeter', ...skip]) delete r[s];
    stubs.setLoadout(ids, r, 40); stubs.config.freeCasts = true;
  };
  const foes = (n: number, z: number, spread = 8, depth = 12, o = {}) => Array.from({ length: n }, (_, i) => stubs.spawnMonster([Math.sin(i * 2.4) * spread * ((i % 3) + 1) / 3, 0, -z - ((i * 0.618) % 1) * depth], { radius: 1.2, height: 1.5, immortal: true, ...o }));
  const cam = (x: number, y: number, z: number, tx: number, ty: number, tz: number) => {
    const sh = shake * 0.3; g.setCamera([x + (Math.random() - 0.5) * sh, y + (Math.random() - 0.5) * sh, z], [tx, ty, tz], 55);
  };
  let shake = 0; const raw = ctx.cam.shake; ctx.cam.shake = (i: number, d?: number) => { shake = Math.max(shake, Math.min(1, i)); raw(i, d); };
  const cast = (id: string, z: number, hold?: number) => { g.setAim([0, 0, -z]); g.cast(id, hold); };
  const props = (z: number) => { g.spawnProp('car', [-7, 0, -z], { yaw: 0.4 }); g.spawnProp('car', [8, 0, -z - 6], { yaw: 2.8 }); for (let i = 0; i < 5; i++) g.spawnProp(['crate', 'bin', 'barrier'][i % 3], [Math.cos(i * 2) * 6, 0, -z + 3 - i * 2]); };
  const L = THREE.MathUtils.lerp;

  const shots: Shot[] = [
    { name: 'fissureLow', dur: 2.5, setup() { load(['earth'], 0.1); foes(3, 8, 2, 8); }, frame(t) { at(t, 0.3, 'a', () => cast('earth.fissure', 16)); cam(L(4, 3, t / 2.5), 2.6, 6 - t * 0.6, 0, 1, -9); } },
    { name: 'fissure', dur: 5, setup() { load(['earth'], 1, ['earth.fork']); foes(6, 14, 4, 40); props(20); }, frame(t) { at(t, 0.3, 'a', () => cast('earth.fissure', 60)); cam(L(-3, -8, t / 5), L(3, 14, t / 5), L(7, 14, t / 5), 0, L(2, 6, t / 5), -40); } },
    { name: 'sprint', dur: 4, setup() { load(['speed'], 0.9, ['speed.ram']); for (let i = 0; i < 10; i++) stubs.spawnMonster([-2 - (i % 3), 0, -60 - i * 18], { radius: 1.2, height: 1.5 }); },
      frame(t) { at(t, 0.1, 'a', () => { stubs.input.set('forward', true); stubs.input.set('sprint', true); }); const q = p.position; cam(q.x + L(5, 3.5, t / 4), q.y + 1.6, q.z + L(-3, 4, t / 4), q.x, q.y + 1.1, q.z - 1); } },
    { name: 'barrage', dur: 2.5, setup() { load(['speed'], 0.8, ['speed.airBarrage']); foes(3, 3, 1.5, 1); }, frame(t) { at(t, 0.2, 'a', () => cast('speed.barrage', 5)); cam(4.5 - t * 0.5, 1.8, 1.5, 0, 1.1, -2.5); } },
    { name: 'cyclone', dur: 4, setup() { load(['speed'], 0.8, ['speed.supercell', 'speed.steer', 'speed.twins']); foes(6, 20, 6, 10); props(24); }, frame(t) { at(t, 0.2, 'a', () => cast('speed.cyclone', 25)); cam(L(10, 4, t / 4), 4, 12, 0, 11, -25); } },
    { name: 'rush', dur: 4.5, setup() { load(['speed'], 0.8); foes(8, 8, 12, 20); }, frame(t) { at(t, 0.2, 'a', () => cast('speed.flashRush', 15)); cam(L(-8, -4, t / 4.5), 7, 10, 0, 1, -16); } },
    { name: 'rampart', dur: 3.5, setup() { load(['earth'], 0.8, ['earth.bulwarkRing']); foes(5, 18, 7, 8); }, frame(t) { at(t, 0.2, 'a', () => cast('earth.rampart', 10)); cam(L(9, 7, t / 3.5), 4, 6, 0, 2.5, -14); } },
    { name: 'sinkhole', dur: 3, setup() { load(['earth'], 0.8); foes(6, 12, 7, 10); props(16); }, frame(t) { at(t, 0.2, 'a', () => cast('earth.sinkhole', 17)); cam(L(-10, -6, t / 3), 11, 2, 0, 0, -17); } },
    { name: 'upheaval', dur: 6, setup() { load(['earth'], 1); foes(10, 15, 20, 35); props(25); }, frame(t) { at(t, 0.2, 'a', () => cast('earth.upheaval', 40)); cam(L(10, 20, t / 6), L(8, 22, t / 6), L(18, 30, t / 6), 0, 10, -30); } },
    { name: 'lightning', dur: 4, setup() { load(['speed', 'lightning'], 0.6); foes(8, 8, 12, 20); }, frame(t) { at(t, 0.2, 'a', () => cast('syn.livingLightning', 15, 3)); cam(L(8, 3, t / 4), 6, 10, 0, 4, -16); } },
    { name: 'fireTornado', dur: 4, setup() { load(['speed', 'fire'], 0.6); foes(6, 24, 6, 10); props(28); }, frame(t) { at(t, 0.2, 'a', () => cast('syn.fireTornado', 30)); cam(L(-12, -6, t / 4), 5, 22, 0, 16, -30); } },
    { name: 'phantom', dur: 3, setup() { load(['speed', 'shadow'], 0.6); foes(7, 8, 9, 14); }, frame(t) { at(t, 0.2, 'a', () => cast('syn.phantomRush', 15)); cam(L(6, 3, t / 3), 5, 8, 0, 1, -14); } },
    { name: 'volcano', dur: 5, setup() { load(['earth', 'fire'], 0.7); foes(8, 18, 16, 10); }, frame(t) { at(t, 0.2, 'a', () => cast('syn.volcano', 45)); cam(L(10, 4, t / 5), 6, 8, 0, 12, -45); } },
    { name: 'tectonic', dur: 5, setup() { load(['earth', 'gravity'], 0.7); foes(7, 28, 9, 12); props(32); }, frame(t) { at(t, 0.2, 'a', () => cast('syn.tectonicUpheaval', 35)); cam(L(-10, -5, t / 5), 12, 14, 0, 12, -35); } },
  ];
  let cur: Shot | null = null, t = 0;
  return {
    list: shots.map((s) => ({ name: s.name, dur: s.dur })),
    start(name: string) { g.clear(); stubs.dispose(); g.clear(); once.clear(); shake = 0; t = 0; cur = shots.find((s) => s.name === name)!; cur.setup(); g.advance(0.3, 1 / 30, false); cur.frame(0); return cur.dur; },
    next(dt = 1 / 30, draw = true) { t += dt; shake = Math.max(0, shake - dt * 2); cur!.frame(t); g.step(dt, draw); },
  };
}
