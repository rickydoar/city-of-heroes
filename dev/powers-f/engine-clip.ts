// Shots for the in-engine clip recorded by engine-run.mjs.
const f = (window as any).__f;
export const FPS = 24;
type Ev = [number, () => void];
interface Shot { preset: string; sun: number; dur: number; skip?: number; setup: () => Ev[]; tick?: (t: number) => void }

const fire = (id: string, i = 0, hold = 0.1): Ev => [0, () => { const e = f.foes()[i]; if (e) f.setAim(e); const s = f.cast(id); evs.push([t + hold, () => f.release(s)]); evs.sort((a, b) => a[0] - b[0]); }];
const on = (at: number, e: Ev): Ev => [at, e[1]];
const street = () => f.setOrigin(1, 3, 10, 0);
const glide = (a: number[], b: number[], look: number[], dur: number, fov = 60) => (t: number) => { const k = Math.min(1, t / dur); f.cam(a.map((v, i) => v + (b[i] - v) * k), look, fov); };

const shots: Record<string, Shot> = {
  bolts: { preset: 'midday', sun: 200, dur: 3, setup: () => { street(); f.reset(); f.loadout(['lightning'], 24, false); f.crowd(14, 6, 3.5); f.ctx.cam.pitch = -0.08; f.step(10); return [on(0.2, fire('lightning.bolt')), on(0.8, fire('lightning.bolt', 2)), on(1.4, fire('lightning.bolt', 3)), on(2.0, fire('lightning.ball'))]; } },
  beam: { preset: 'golden', sun: 250, dur: 3, setup: () => { street(); f.reset(); f.loadout(['radiation'], 24, false); f.crowd(14, 6, 3.5); f.step(10); return [on(0.1, fire('radiation.irradiate')), on(0.9, fire('radiation.gammaBeam', 1, 1.8))]; }, tick: glide([-4, 2.6, 5], [-5.5, 3, 3], [0, 1.5, -10], 3) },
  fulg: { preset: 'golden', sun: 230, dur: 3, skip: 0.5, setup: () => { f.quay(); f.reset(); f.loadout(['lightning', 'earth'], 20); f.crowd(18, 6, 5); f.step(5); return [on(0.05, fire('syn.fulguriteField'))]; }, tick: glide([-11, 6, 6], [-13, 7, 0], [0, 3, -18], 3.5) },
  storm: { preset: 'midnight', sun: 230, dur: 3, skip: 1.5, setup: () => { f.quay(); f.reset(); f.loadout(['lightning'], 30); f.crowd(30, 8, 8); f.step(5); return [on(0.05, fire('lightning.storm'))]; }, tick: glide([-6, 4, 14], [-3, 5, 8], [0, 14, -30], 4.5, 68) },
  nuke: { preset: 'golden', sun: 230, dur: 5, skip: 1.85, setup: () => { f.quay(); f.reset(); f.loadout(['radiation'], 28, false); f.crowd(70, 6, 6); f.step(5); return [on(0.05, fire('radiation.atomicBlast'))]; }, tick: glide([-4, 6, 10], [-6, 10, 28], [0, 24, -70], 6.85, 62) },
};
let cur: Shot, evs: Ev[] = [], t = 0;
function adv() { t += 1 / FPS; while (evs.length && evs[0][0] <= t) evs.shift()![1](); cur.tick?.(t); }
export function begin(name: string) {
  cur = shots[name]; f.g.render.setPreset(cur.preset); f.g.render.aimSun(cur.sun);
  t = 0; evs = cur.setup(); cur.tick?.(0);
  for (let i = 0; i < Math.round((cur.skip ?? 0) * FPS); i++) { adv(); f.g.step(1, 1 / FPS, false); }
  f.g.render.pipeline.cut(); f.grab(1 / FPS);
  return Math.round(cur.dur * FPS);
}
export function frame() { adv(); return f.grab(1 / FPS); }
/** Sample a few frames of a shot for framing checks. */
export function sample(name: string, times: number[]) {
  begin(name); const out: string[] = []; let i = 0;
  for (const s of times) { while (i < s * FPS) { adv(); f.g.step(1, 1 / FPS, false); i++; } adv(); out.push(f.grab()); i++; }
  return out;
}
