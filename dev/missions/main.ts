import * as THREE from 'three';
import type { Quality } from '@/contracts';
import { createStage } from './stage';
import { makeStubs } from './stubs';
import { preload } from '@/missions/assets';
import { Fx } from '@/missions/fx';
import { Overlay } from '@/missions/overlay';
import { OriginSite, findSite } from '@/missions/origin/site';
import { OriginSequence } from '@/missions/origin/sequence';

const params = new URLSearchParams(location.search);
const quality = (params.get('q') ?? 'high') as Quality;
const capture = params.has('capture');
if (capture) document.body.classList.add('clean');
const stage = await createStage(quality, capture);
const S = makeStubs({ scene: stage.scene, camera: stage.camera, render: stage.render, quality, params, uiRoot: document.getElementById('ui')! });
const ctx = S.ctx;
await preload();
const fx = new Fx(ctx), ui = new Overlay(ctx);
const site = new OriginSite(ctx, fx, findSite(ctx));
let seq: OriginSequence | null = null;
const step = (raw: number) => {
  const dt = raw * stage.timeScale(); ctx.dt = dt; ctx.time += dt;
  S.update(dt); seq?.update(dt); site.update(dt); fx.update(dt); ui.update(dt); S.camera(dt);
  stage.update(dt, raw, ctx.player.position);
};
const draw = () => stage.draw();
(window as any).__game = { ctx, S, fx, ui, site, step, draw, THREE, start() { seq = new OriginSequence(ctx, fx, ui, site); (window as any).__game.seq = seq; return seq; },
  view(p: number[], l: number[], fov = 50) { ctx.cam.setCinematic((_d, c) => { c.position.copy(site.toWorld(p[0], p[2], p[1])); c.lookAt(site.toWorld(l[0], l[2], l[1])); c.fov = fov; c.updateProjectionMatrix(); }); } };
if (!capture) { let last = performance.now(); const f = (n: number) => { step(Math.min(0.05, (n - last) / 1000)); last = n; draw(); requestAnimationFrame(f); }; requestAnimationFrame(f); }
import { NestView } from '@/missions/nests';
import { FAMILIES } from '@/missions/families';
(window as any).__game.nest = (id: any, x: number, z: number) => { const n = new NestView(ctx, fx, (FAMILIES as any)[id], new THREE.Vector3(x, 2.2, z)); n.grow = 1; n.body.scale.setScalar(1); fx.tasks.push((dt) => { n.update(dt, true); return true; }); return n; };
