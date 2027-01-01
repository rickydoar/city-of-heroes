import * as THREE from 'three';
import type { GameContext, GameModule, ImpactInfo } from '@/contracts';
import { TreeDestruction } from './destruction';
import { Field } from './field';
import { NatureFx } from './fx';
import { Grass } from './grass';
import { createImpostors } from './impostors';
import { createSharedUniforms, createTreeMaterials } from './materials';
import { Placement, loadGeo } from './placement';
import { buildModels } from './species';
import { loadTextures } from './textures';
import { LOD_MID, QUALITY, UPDATE_STEP } from './util';

export interface NatureModule extends GameModule {
  group: THREE.Group;
  /** 0 calm .. 1 default breeze .. 3 storm. */
  setWind(k: number): void;
  /** Pushes trunks out of a moving capsule. Returns true on contact. */
  collide(pos: THREE.Vector3, radius: number): boolean;
  impact(i: ImpactInfo): void;
  reset(): void;
  /** Builds and shows everything around the camera immediately (after teleports). */
  settle(radius?: number): void;
  stats(): Record<string, number>;
  debug: { field: Field; placement: Placement; destruction: TreeDestruction; models: ReturnType<typeof buildModels>['models'] };
}

export async function createNature(ctx: GameContext): Promise<NatureModule> {
  const q = QUALITY[ctx.quality] ?? QUALITY.high;
  const [tex, geo] = await Promise.all([loadTextures(ctx.quality === 'low'), loadGeo()]);
  const { models, species } = buildModels(tex.tiles);
  const u = createSharedUniforms();
  u.uLodScale.value = q.lodScale;
  u.uCutoff.value.set(q.farLow, q.shrubRadius);
  for (const s of species) for (const m of s.models) {
    u.uModel.value[m].set(models[m].height, models[m].wind, s.translucency, s.gloss);
    if (s.shrub) u.uModelLod.value[m] = q.shrubRadius / ((LOD_MID - UPDATE_STEP) * q.lodScale);
  }
  const renderer = ctx.render.renderer;
  const mats = createTreeMaterials(tex, u, false), dyn = createTreeMaterials(tex, u, true);
  const treeModels = models.filter((_, i) => !species.some((s) => s.shrub && s.models.includes(i)));
  const imp = createImpostors(renderer, treeModels, tex, u, q);
  const placement = new Placement(ctx.world, models, species, geo, q.density);
  const field = new Field(models, placement, mats, imp, u, q);
  const grass = new Grass(ctx.world, placement, tex, u, q);
  const fx = new NatureFx(tex, q.particles);
  const destruction = new TreeDestruction(ctx, field, models, species, dyn, fx, grass, u, q);
  const group = new THREE.Group();
  group.name = 'Nature';
  group.add(field.group, grass.mesh, destruction.group, fx.group);
  ctx.scene.add(group);

  const cam = new THREE.Vector3();
  const start = ctx.world.startPoint ?? ctx.camera.position;
  field.warm(start, 350);

  const offs: (() => void)[] = [];
  let registered = false;
  const register = () => {
    if (registered || !ctx.destruction?.register) return;
    registered = true;
    const off = ctx.destruction.register({ impact: (i) => destruction.impact(i) });
    if (off) offs.push(off);
  };
  register();
  const on = (k: string, fn: (e: any) => void) => { const off = ctx.events?.onAny?.(k, fn); if (off) offs.push(off); };
  on('nature:wind', (e) => { if (typeof e?.strength === 'number') wind = e.strength; });
  on('nature:reset', () => destruction.reset());
  on('nature:gust', (e) => { if (e?.point) destruction.blast(e.point, e.radius ?? 20, e.strength ?? 1); });
  on('nature:ignite-at', (e) => {
    if (!e?.point) return;
    for (const t of field.query(e.point, e.radius ?? 5)) if (Math.hypot(t.x - e.point.x, t.z - e.point.z) < (e.radius ?? 5)) destruction.ignite(t, !!e.byPlayer);
  });

  let time = 0, wind = 1;
  const tmpC = new THREE.Color();
  const ground = () => { const g = ctx.world.groundHeight(cam.x, cam.z); return Number.isFinite(g) ? Math.max(g, ctx.world.seaLevel ?? 0) : 0; };
  const api: NatureModule = {
    group,
    setWind(k) { wind = u.uWind.value = k; },
    collide(pos, radius) {
      let hit = false;
      for (const t of field.query(pos, radius)) {
        if (t.state || t.shrub) continue;
        const M = models[t.model];
        if (pos.y > t.y + M.crown.y * t.sy || pos.y < t.y - 2) continue;
        const r = M.trunkR * t.sx + radius, dx = pos.x - t.x, dz = pos.z - t.z, d = Math.hypot(dx, dz);
        if (d < r && d > 1e-4) { pos.x = t.x + (dx / d) * r; pos.z = t.z + (dz / d) * r; hit = true; }
      }
      return hit;
    },
    impact: (i) => destruction.impact(i),
    reset: () => destruction.reset(),
    settle(radius = q.far) {
      ctx.camera.updateMatrixWorld();
      ctx.camera.getWorldPosition(cam);
      field.warm(cam, radius); field.forceShrubs = true;
      field.update(0, ctx.camera, ground(), 0);
      grass.update(cam, ground(), ctx.player?.position ?? null, true);
    },
    stats: () => ({ ...field.stats, inventory: placement.inventory, dynamic: destruction.list.length }),
    debug: { field, placement, destruction, models },
    update(dt) {
      register();
      time += dt;
      u.uTime.value = time;
      ctx.camera.getWorldPosition(cam);
      const g = ground();
      field.update(dt, ctx.camera, g);
      grass.update(cam, g, ctx.player?.position ?? null);
      destruction.update(dt);
      const ru = ctx.render.uniforms as (GameContext['render']['uniforms'] & { skyFill?: { value: THREE.Color } }) | undefined;
      const L = fx.uniforms.uLight.value;
      if (ru?.skyFill && ru.sunColor) L.copy(ru.sunColor.value).multiplyScalar(0.22).add(tmpC.copy(ru.skyFill.value).multiplyScalar(0.6));
      else L.setRGB(1.25, 1.15, 1.05).multiplyScalar(1 - (ru?.night?.value ?? 0) * 0.9);
      const storm = ctx.render.weather?.storm ?? 0;
      u.uWind.value += (wind + storm * 2.5 - u.uWind.value) * Math.min(1, dt);
      fx.update(dt, time);
    },
    dispose() {
      offs.forEach((f) => f());
      ctx.scene.remove(group);
      destruction.dispose(); field.dispose(); grass.dispose(); fx.dispose(); imp.dispose();
      for (const m of [mats.mat, mats.depth, dyn.mat, dyn.depth]) m.dispose();
      for (const m of models) m.lods.forEach((g) => g.dispose());
      for (const t of [tex.leaves, tex.leafNormals, tex.bark, tex.barkNormals]) t.dispose();
    },
  };
  return api;
}
