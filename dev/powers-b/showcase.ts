import * as THREE from 'three';
import type { PowerId } from '@/contracts';
import type { Sim } from './sim';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
interface Shot { title: string; sub: string; powers: PowerId[]; pts: number; extra?: PowerId[]; aim: THREE.Vector3; cam: [THREE.Vector3, THREE.Vector3]; look: THREE.Vector3; len: number; still: number; mobs?: [number, number, number]; act: (s: Sim, at: (t: number, f: () => void) => void) => void }

const cast = (id: string, t = 0.3) => (s: Sim, at: (t: number, f: () => void) => void) => at(t, () => s.cast(id));

export const SHOTS: Record<string, Shot> = {
  grab: { title: 'Telekinesis', sub: 'First steps', powers: ['telekinesis'], pts: 0, aim: V(0, 1, 0), cam: [V(-2.2, 1.9, 14.5), V(-2.6, 2.1, 13.5)], look: V(0.5, 2, 2), len: 3, still: 1.1, mobs: [3, 0, 0],
    act: (s, at) => { at(0.2, () => s.ctx.kit.perform('grabOrThrow')); at(1.3, () => { s.camState.aim = V(0, 1, -6); s.ctx.kit.perform('grabOrThrow'); }); at(2.2, () => s.ctx.kit.perform('melee')); } },
  repulse: { title: 'Repulse', sub: 'Telekinesis', powers: ['telekinesis'], pts: 12, aim: V(0, 0, -4), cam: [V(4.5, 2.2, 15), V(4, 2.6, 13)], look: V(0, 1.5, -2), len: 2.4, still: 0.6, mobs: [7, 0, 0], act: cast('telekinesis.repulse') },
  suspend: { title: 'Suspension', sub: 'Telekinesis', powers: ['telekinesis'], pts: 20, aim: V(0, 0, -2), cam: [V(-3, 2, 16), V(-2.5, 2.6, 14)], look: V(0, 4.5, -2), len: 4.6, still: 2, mobs: [7, 0, -2], act: cast('telekinesis.suspend') },
  storm: { title: 'Debris Storm', sub: 'Telekinesis', powers: ['telekinesis'], pts: 28, aim: V(0, 0, -14), cam: [V(3, 5, 24), V(-2, 6, 23)], look: V(0, 2.5, 6), len: 6.4, still: 2.5, mobs: [6, 0, -14], act: cast('telekinesis.storm') },
  upheaval: { title: 'Upheaval', sub: 'Telekinesis · Mastery', powers: ['telekinesis'], pts: 40, aim: V(0, 0, -40), cam: [V(2.5, 2.5, 8), V(1.5, 6, 6)], look: V(0, 13, -40), len: 5.5, still: 2.2, mobs: [8, 0, -38], act: cast('telekinesis.upheaval') },
  well: { title: 'Gravity Well', sub: 'Gravity Control', powers: ['gravity'], pts: 8, aim: V(0, 0, -8), cam: [V(3, 2.2, 13), V(2.5, 3, 9)], look: V(0, 4, -8), len: 5, still: 2.2, mobs: [7, 0, -8], act: cast('gravity.well') },
  crush: { title: 'Crush', sub: 'Gravity Control', powers: ['gravity'], pts: 20, aim: V(0, 0, -8), cam: [V(-4, 3, 14), V(-3.5, 3.5, 12)], look: V(0, 2, -8), len: 3, still: 0.75, mobs: [7, 0, -8], act: cast('gravity.crush') },
  inversion: { title: 'Gravity Inversion', sub: 'Gravity Control', powers: ['gravity'], pts: 24, aim: V(0, 0, -10), cam: [V(4, 1.5, 20), V(2, 3, 22)], look: V(0, 6, 2), len: 4.4, still: 2.2, mobs: [7, 0, 2], act: cast('gravity.inversion') },
  singularity: { title: 'Singularity', sub: 'Gravity Control · Mastery', powers: ['gravity'], pts: 40, aim: V(0, 0, -32), cam: [V(2.2, 1.6, 16), V(1, 4, 12)], look: V(0, 12, -32), len: 10, still: 2.6, mobs: [8, 0, -22], act: cast('gravity.singularity') },
  lances: { title: 'Glacier Lance Volley', sub: 'Telekinesis + Ice', powers: ['telekinesis'], pts: 15, extra: ['ice'], aim: V(0, 0, -10), cam: [V(4, 3, 17), V(3, 3.2, 15)], look: V(0, 2.5, -6), len: 2.6, still: 0.85, mobs: [7, 0, -10], act: cast('syn.glacierLance') },
  tesla: { title: 'Tesla Puppets', sub: 'Telekinesis + Lightning', powers: ['telekinesis'], pts: 15, extra: ['lightning'], aim: V(0, 0, -8), cam: [V(-4, 2.5, 15), V(-3, 3, 13)], look: V(0, 4.5, -8), len: 4, still: 1.55, mobs: [7, 0, -8], act: cast('syn.teslaPuppets') },
  horizon: { title: 'Event Horizon', sub: 'Gravity + Energy', powers: ['gravity'], pts: 15, extra: ['energy'], aim: V(0, 0, -14), cam: [V(4, 2.5, 16), V(2, 4, 13)], look: V(0, 5, -14), len: 5.8, still: 2.45, mobs: [8, 0, -14], act: cast('syn.eventHorizon') },
  cosmic: { title: 'Cosmic Collapse', sub: 'Telekinesis + Gravity + Energy', powers: ['telekinesis', 'gravity'], pts: 20, extra: ['energy'], aim: V(0, 0, -35), cam: [V(3, 4, 24), V(0, 12, 20)], look: V(0, 18, -35), len: 9.5, still: 4, mobs: [8, 0, -30], act: cast('syn.cosmicCollapse') },
};

export function installShowcase(sim: Sim, g: any) {
  g.shots = Object.fromEntries(Object.entries(SHOTS).map(([k, s]) => [k, { len: s.len, still: s.still }]));
  g.scene = (name: string, caption = true) => {
    const s = SHOTS[name];
    sim.reset(); sim.loadout(s.powers, s.pts, s.pts > 20 ? 50 : s.pts ? 25 : 2, s.extra ?? []);
    if (s.mobs) {
      const [n, x, z] = s.mobs;
      for (let i = 0; i < n; i++) sim.spawn(i === n - 1 && n > 6 ? 'brute' : 'grunt', V(x + Math.cos(i * 2.4) * Math.min(5, 2 + i * 0.6), 0, z + Math.sin(i * 2.4) * (2.5 + i * 0.8)), { hp: 6 });
    }
    sim.camState.aim = s.aim.clone();
    let t = 0; const q: { t: number; f: () => void }[] = [];
    s.act(sim, (tt, f) => { q.push({ t: tt, f }); q.sort((a, b) => a.t - b.t); });
    sim.camState.cine = (dt, c) => {
      t += dt; const k = Math.min(1, t / s.len), e = k * k * (3 - 2 * k);
      c.position.lerpVectors(s.cam[0], s.cam[1], e); c.lookAt(s.look);
      while (q.length && q[0].t <= t) q.shift()!.f();
    };
    g.caption(caption ? s.title : '', s.sub);
    sim.step(0.016);
  };
}
