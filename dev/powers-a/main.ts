import * as THREE from 'three';
import { pack } from '@/powers/a';
import { makeSim } from './sim';
import { play } from './play';
import { getFx } from '@/powers/a/fx/fx';
import { assetsReady } from '@/powers/a/fx/assets';

const q = new URLSearchParams(location.search);
const sim = await makeSim(pack, q.get('q') ?? 'high', !q.has('open'));
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const run = (sec: number, dt = 1 / 30) => { for (let t = 0; t < sec - 1e-6; t += dt) sim.step(dt); };
const fx = getFx(sim.ctx);
fx.phys.cracks(V(0,0,0), 1, 0.1); fx.phys.crater(V(0,0,0), 2); fx.clear();
await assetsReady(); await new Promise((r) => setTimeout(r, 300)); await assetsReady();
(window as any).__game = { sim, pack, V, run, fx, THREE, draw: () => sim.stage.draw() };
if (q.has('manual')) document.body.classList.add('clean'); else play(sim, q);
