import * as THREE from 'three';
import type { PowerId } from '@/contracts';
import { hub } from '@/powers/c/core/world';
import { kitOf, type K } from '@/powers/c/core/kit';
import type { Sim } from './sim';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
type Tick = (dt: number, t: number) => void;
type Cam = (t: number) => [THREE.Vector3, THREE.Vector3];
interface Scene { title: string; sub?: string; dur: number; setup(s: Sim): Tick | void }

function tl(s: Sim, cam: Cam, events: [number, () => void][], each?: Tick): Tick {
  const ev = [...events].sort((a, b) => a[0] - b[0]); let T = 0;
  s.setCam((c) => { const [p, l] = cam(T); c.position.copy(p); c.lookAt(l); });
  return (dt, t) => { T = t; while (ev.length && ev[0][0] <= t) ev.shift()![1](); each?.(dt, t); };
}
const dolly = (a: THREE.Vector3, b: THREE.Vector3, look: THREE.Vector3, dur = 5): Cam => (t) => [a.clone().lerp(b, Math.min(1, t / dur)), look];
function stage(s: Sim, ids: PowerId[], pts: number | 'all' | string[], at = V(0, 0, 12)) {
  s.cfg.ai = false; s.cfg.respawn = false; s.cfg.god = true;
  s.ctx.render.setWeather({});
  s.loadout(ids, Array.isArray(pts) ? pts.map((n) => 'fire.' + n) : pts); s.player.teleport(at); s.player.yaw = 0; s.player.avatar.setVisible(true);
  return {
    k: kitOf(s.ctx, ids[0]) as K,
    foes: (list: [number, number][], hp = 40) => list.map(([x, z]) => s.spawnDummy(x, z, { hp, scale: 1.1 })),
    cast: (id: string) => s.cast(s.unlocked().find((a) => a.id === id)!, true),
    stop: (id: string) => s.release(s.unlocked().find((a) => a.id === id)!),
  };
}
const MID = ['spatter', 'flashover', 'jet', 'lance', 'charge', 'fists', 'waveKick', 'molotov', 'rocket', 'furnace', 'spotfire', 'ring', 'trailblaze', 'fuel', 'stoke', 'mantle', 'hearth', 'storm', 'firewall'];
const SYN = ['spatter', 'fists', 'spotfire', 'stoke', 'mantle', 'hearth', 'rocket', 'molotov', 'waveKick', 'trailblaze'];
const group = (x: number, z: number, n = 5, r = 4): [number, number][] => Array.from({ length: n }, (_, i) => [x + Math.cos(i * 2.4) * r * (0.4 + (i % 3) * 0.3), z + Math.sin(i * 2.4) * r * (0.4 + (i % 3) * 0.3)]);

export const scenes: Record<string, Scene> = {
  bolt: { title: 'Fire Bolt', sub: 'Level 1', dur: 3, setup(s) {
    const g = stage(s, ['fire'], 0, V(-3, 0, 0)); const f = g.foes([[3, -12], [5, -13]], 3); s.aim.e = f[0];
    return tl(s, dolly(V(2, 2, 7), V(2.5, 2.1, 6), V(0, 1.4, -6), 3), [0.3, 0.9, 1.5, 2.1].map((t) => [t, () => g.cast('fire.bolt')]));
  } },
  hero: { title: 'Flame Jet', sub: 'Mid mastery', dur: 4.5, setup(s) {
    const g = stage(s, ['fire'], MID, V(-5, 0, 2));
    const f = g.foes([[5, -14], [8, -12], [3, -17], [9, -17]]);
    s.aim.e = f[0];
    return tl(s, dolly(V(-3.5, 1.6, 10), V(-3, 1.8, 9), V(0.5, 3.4, -10)), [[0.3, () => { g.k.st.charge = 1; g.cast('fire.bolt'); }], [1.3, () => { s.aim.e = null; s.aim.p = V(6, 1.4, -12); g.cast('fire.jet'); }], [4.2, () => g.stop('fire.jet')]]);
  } },
  brawl: { title: 'Burning Fists', sub: 'Base melee, enhanced', dur: 3.5, setup(s) {
    const g = stage(s, ['fire'], MID, V(0, 0, 0)); const f = g.foes([[0, -2], [1.5, -8], [-1, -12]]); s.aim.e = f[0];
    const m = (mv: 'punch' | 'kick' | 'finisher', step: number) => () => { s.player.faceAim(); s.doMove(mv, { step, targets: [f[0]], dir: V(0, 0, -1) }, 8, undefined, mv === 'punch' ? (step ? 'punchAlt' : 'punch') : mv === 'kick' ? 'kick' : 'kickSpin'); };
    return tl(s, dolly(V(7, 2.2, 7), V(8, 2.6, 6), V(0, 1.6, -5), 3.5), [[0.3, m('punch', 0)], [0.7, m('punch', 1)], [1.2, m('kick', 2)], [2.2, m('finisher', 3)]]);
  } },
  ring: { title: 'Ring of Fire', dur: 3.5, setup(s) {
    const g = stage(s, ['fire'], MID, V(-4, 0, 8)); g.foes(group(0, -10)); s.aim.p = V(0, 0, -10);
    return tl(s, dolly(V(8, 7, 14), V(4, 7.5, 14), V(0, 1, -9), 3.5), [[0.2, () => g.cast('fire.ring')]]);
  } },
  whirl: { title: 'Conflagration', sub: 'Wildfire capstone', dur: 4, setup(s) {
    const g = stage(s, ['fire'], [...MID, 'conflagration', 'whirl'], V(0, 0, 30)); g.foes(group(0, -15, 6, 8)); s.aim.p = V(0, 0, -15);
    return tl(s, dolly(V(22, 9, 45), V(18, 11, 42), V(0, 13, -15), 4), [[0.1, () => g.cast('fire.ring')]]);
  } },
  storm: { title: 'Ground Zero', sub: 'Firestorm capstone', dur: 7.5, setup(s) {
    const g = stage(s, ['fire'], [...MID, 'groundZero', 'napalm'], V(0, 0, 30)); g.foes(group(-5, -35, 6, 10)); s.aim.p = V(-5, 0, -35);
    return tl(s, dolly(V(14, 6, 52), V(22, 12, 70), V(-5, 14, -35), 7.5), [[0.1, () => g.cast('fire.storm')]]);
  } },
  thermal: { title: 'Thermal Shock', sub: 'Fire + Ice', dur: 3.5, setup(s) {
    const g = stage(s, ['fire', 'ice'], SYN, V(-6, 0, 8)); g.foes(group(2, -12)); s.aim.p = V(2, 0, -12);
    return tl(s, dolly(V(-2, 3, 18), V(0, 3.5, 16), V(1, 3, -12), 3.5), [[0.2, () => g.cast('syn.thermalShock')]]);
  } },
  phoenix: { title: 'Phoenix Wings', sub: 'Fire + Flight', dur: 4, setup(s) {
    const g = stage(s, ['fire', 'flight'], SYN, V(0, 0, 40)); g.foes([[0, 10], [2, -10], [-2, -30], [0, -60], [3, -80]]); s.aim.p = V(0, 8, -120);
    const c = V(6, 4, 50), l = V(0, 2, 30);
    return tl(s, () => [c, l], [[0.1, () => g.cast('syn.phoenixWings')]], (dt, t) => { const p = s.player.position; const back = t > 2.8 ? 10 : 0; c.lerp(V(p.x + 7 + back * 0.6, p.y + 3.5 + back * 0.5, p.z + 6 + back * 1.4), Math.min(1, dt * 6)); l.lerp(V(p.x, p.y + 1, p.z - 6 - back * 0.4), Math.min(1, dt * 6)); });
  } },
  orbit: { title: 'Inferno Orbit', sub: 'Fire + Telekinesis', dur: 4, setup(s) {
    const g = stage(s, ['fire', 'telekinesis'], SYN, V(0, 0, 4)); const f = g.foes(group(0, -18, 5, 6)); s.aim.e = f[0];
    return tl(s, dolly(V(12, 5, 20), V(6, 5.5, 21), V(0, 2, -4), 4), [[0.1, () => g.cast('syn.infernoOrbit')]]);
  } },
  cataclysm: { title: 'Primal Cataclysm', sub: 'Fire + Ice + Lightning', dur: 8.5, setup(s) {
    const g = stage(s, ['fire', 'ice', 'lightning'], SYN, V(0, 0, 30)); g.foes(group(-5, -40, 8, 14)); s.aim.p = V(-5, 0, -40);
    return tl(s, dolly(V(20, 8, 50), V(12, 12, 55), V(-5, 16, -40), 8.5), [[0.1, () => g.cast('syn.primalCataclysm')]]);
  } },
  preview: { title: 'Power select preview', dur: 9, setup(s) {
    s.player.avatar.setVisible(false); s.player.teleport(V(0, 0, 60));
    const off = s.ctx.powers.defs.get('fire')!.preview!(s.ctx, V(0, 0, -10)); hub(s.ctx).fx.after(8.9, off);
    return tl(s, dolly(V(0, 5.5, 10), V(0, 5.5, 10), V(0, 4, -10)), []);
  } },
};
