import * as THREE from 'three';
import { createStage } from './stage';
import { getFx, preloadFx, v3, PAL, rockMesh, type RockShape } from '@/powers/d/fx';
await preloadFx();
const S = await createStage('high', innerWidth, innerHeight);
const ctx: any = { scene: S.scene, camera: S.camera, quality: 'high', time: 0, render: S.render, world: { floorHeight: () => 0, groundHeight: () => 0, surfaceAt: () => 'asphalt' } };
const fx = getFx(ctx);
const step = (sec: number) => { for (let i = 0; i < Math.round(sec * 30); i++) { ctx.time += 1 / 30; S.update(1 / 30, v3()); fx.sync(); } };
const cam = (x: number, y: number, z: number, tx = 0, ty = 2, tz = 0) => { S.camera.position.set(x, y, z); S.camera.lookAt(tx, ty, tz); };
cam(0, 4, 18);
(window as any).__game = { S, fx, step, cam, v3, PAL, THREE, rockMesh, draw: () => S.draw(),
  lineup() { (['boulder', 'spike', 'pillar', 'slab', 'cliff', 'plate', 'block', 'chunk'] as RockShape[]).forEach((s, i) => { for (let j = 0; j < 3; j++) { const tall = s === 'spike' || s === 'pillar'; const m = rockMesh(s, tall ? 4 : 1.5, j); m.position.set(i * 4 - 14, tall ? 0 : 1, -j * 5); S.scene.add(m); } }); } };
S.draw();
import * as E from '@/powers/d/earth/vfx';
(window as any).__game.E = E;
