import * as THREE from 'three';
import type { GameContext, GameModule, ImpactInfo, Landmark, LandmarkSystem, RayHit, Vec3 } from '@/contracts';
import { collapseEnabled } from '@/destruction/config';
import { Builder, M, T, rng, type Collider, type LightPoint, type Section } from './kit';
import { CollisionWorld } from './collision';
import { createMaterial, createShared, MAX_HOLES, MAX_SECTIONS, type LandmarkMaterial, type Shared } from './material';
import { CollapseFx, NightLights } from './fx';
import { project, siteFrame, yawFor } from './geo';
import type { LandmarkDef } from './types';
import list from './landmarks.json';

export interface LandmarkRuntime extends LandmarkSystem, GameModule {
  group: THREE.Group;
  /** 0..1 structural integrity of a landmark. */
  integrity(id: string): number;
  /** Instantly repair one landmark, or all. */
  repair(id?: string): void;
  /** Debug/inspection. */
  debug: { id: string; frame: THREE.Matrix4; def: LandmarkDef; sections: Section[]; tris: number[]; setLod(l: number | null): void }[];
}

interface Chunk { meshes: (THREE.Mesh | null)[]; center: THREE.Vector3; radius: number; lod: number }
interface Inst {
  def: LandmarkDef; name: string; frame: THREE.Matrix4; inv: THREE.Matrix4; root: THREE.Group; lm: LandmarkMaterial;
  sections: Section[]; cols: Collider[]; chunks: Chunk[]; builders: (Builder | null)[]; geos: (THREE.BufferGeometry[] | null)[];
  boxes: THREE.Box3[]; bounds: THREE.Box3; holes: number; holeT: number[]; damaged: boolean; idle: number; rubble: Map<number, { mesh: THREE.Mesh; col: Collider }>;
  lightBase: number; lights: LightPoint[]; forced: number | null; anim: Map<number, { dur: number; axis: THREE.Vector2; pivot: THREE.Vector3; fall: number; byPlayer: boolean }>;
  radius: number; pos: THREE.Vector3; seed: number;
}

export async function buildLandmarks(ctx: GameContext, DEFS: LandmarkDef[]): Promise<LandmarkRuntime> {
  const sh: Shared = await createShared(ctx);
  const world = ctx.world;
  const sea = world?.seaLevel ?? 0;
  const terrain = (x: number, z: number) => { const h = world?.groundHeight?.(x, z); return Number.isFinite(h) ? h : 0; };
  // Pier decks over water count as ground. Bound now, before the engine layers our own floors on top.
  const worldFloor = world?.floorHeight?.bind(world);
  const ground = (x: number, z: number) => {
    const h = terrain(x, z);
    if (h > sea + 1 || !worldFloor) return h;
    const f = worldFloor(x, z, sea + 8);
    return Number.isFinite(f) && f > h ? f : h;
  };
  const group = new THREE.Group(); group.name = 'landmarks'; ctx.scene.add(group);
  const cw = new CollisionWorld();
  const qScale = { low: 0.5, medium: 0.75, high: 1, ultra: 1.4 }[ctx.quality] ?? 1;
  const fx = new CollapseFx(sh, { low: 80, medium: 160, high: 260, ultra: 360 }[ctx.quality] ?? 200, ground);
  group.add(fx.group);
  const only = ctx.params?.get?.('landmarks')?.split(',');
  const insts: Inst[] = []; const allLights: LightPoint[] = [];
  const exclusions: LandmarkSystem['exclusions'] = [];

  const run = (def: LandmarkDef, frame: THREE.Matrix4, lod: number, seed: number, scale: number, shared?: Section[]) => {
    const b = new Builder(lod, frame, ground, sh.sign, seed, shared);
    if (scale !== 1) b.setScale(scale);
    def.build(b);
    if (lod < 2 && ctx.quality !== 'low') b.bakeAO(def.ao ?? 5, (lod === 0 ? 0.6 : 0.45) * (def.aoStrength ?? 1));
    return b;
  };
  let seed = 11; const used = new Set<number>([T.rubble, T.rust]);
  const tick = () => new Promise(r => setTimeout(r, 0));
  for (const def of DEFS) {
    seed += 7;
    if (only && !only.includes(def.id)) continue;
    const meta = list.find(l => l.id === def.id)!;
    const f0 = siteFrame(def), v = new THREE.Vector3(), hs: number[] = [];
    let scale = 1;
    if (def.fitGap && world?.buildings) {
      const reach = (dir: number) => { let best = 30; for (const z of [-2, 0, 2]) for (let x = 1; x < best; x += 0.2) { v.set(dir * x, 0, z).applyMatrix4(f0); if (world.buildings!.at(v.x, v.z)) { best = x; break; } } return best; };
      const l = reach(-1), r = reach(1);
      if (l < def.fitGap + 1 || r < def.fitGap + 1) {
        const L = Math.min(l, def.fitGap + 2), R = Math.min(r, def.fitGap + 2);
        scale = THREE.MathUtils.clamp((L + R - 0.4) / (def.fitGap * 2), 0.8, 1);
        f0.multiply(new THREE.Matrix4().makeTranslation((R - L) / 2, 0, 0));
      }
    }
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) { v.set((i / 2) * def.extent[0], 0, (j / 2) * def.extent[1]).applyMatrix4(f0); hs.push(Math.max(sea, ground(v.x, v.z))); }
    hs.sort((a, b) => a - b); const y = hs[Math.round((def.seat ?? 0.6) * (hs.length - 1))];
    const frame = f0.clone().setPosition(f0.elements[12], y, f0.elements[14]);
    const root = new THREE.Group(); root.name = def.id; root.applyMatrix4(frame); root.updateMatrixWorld(true); group.add(root);
    const lm = createMaterial(sh, def); lm.u.uRot.value.setFromMatrix4(frame);
    const b0 = run(def, frame, 0, seed, scale); await tick();
    const b1 = run(def, frame, 1, seed, scale, b0.sections), b2 = run(def, frame, 2, seed, scale, b0.sections);
    for (const b of [b0, b1, b2]) b.usedLayers(used);
    const inst: Inst = { def, name: meta.name, frame, inv: frame.clone().invert(), root, lm, sections: b0.sections, cols: b0.colliders, chunks: [], builders: [b0, b1, b2], geos: [null, null, null], boxes: [], bounds: new THREE.Box3(), holes: 0, holeT: [], damaged: false, idle: 0, rubble: new Map(), lightBase: allLights.length, lights: b0.lights, forced: null, anim: new Map(), radius: meta.radius, pos: new THREE.Vector3(f0.elements[12], y, f0.elements[14]), seed };
    allLights.push(...b0.lights);
    const [mx, mz] = project(meta.lat, meta.lon);
    if (meta.radius > 0) exclusions.push({ id: def.id, x: mx, z: mz, radius: meta.radius });
    for (const [x, z, r] of def.clear ?? []) { v.set(x, 0, z).applyMatrix4(frame); exclusions.push({ id: def.id, x: v.x, z: v.z, radius: r }); }
    insts.push(inst);
    await tick();
  }
  const remap = await sh.loadLayers(used); sh.flushSigns();
  for (const inst of insts) {
    const ch: Chunk = { meshes: [null, null, null], center: new THREE.Vector3(), radius: 0, lod: -1 }; inst.chunks.push(ch);
    inst.boxes = inst.sections.map(() => new THREE.Box3());
    const v = new THREE.Vector3();
    for (let lod = 0; lod < 3; lod++) {
      const g = inst.builders[lod]!.build(remap); inst.builders[lod] = null; inst.geos[lod] = [g];
      const m = new THREE.Mesh(g, inst.lm.mat); m.castShadow = lod < 2; m.receiveShadow = true; m.visible = false; m.matrixAutoUpdate = false; m.name = `${inst.def.id}:lod${lod}`;
      inst.root.add(m); ch.meshes[lod] = m;
      if (lod === 0) {
        ch.center.copy(g.boundingSphere!.center).applyMatrix4(inst.frame); ch.radius = g.boundingSphere!.radius;
        inst.bounds.union(g.boundingBox!.clone().applyMatrix4(inst.frame));
        const P = g.attributes.position.array, C = g.attributes.aCell.array;
        for (let i = 0; i < P.length; i += 3) inst.boxes[C[i + 2]].expandByPoint(v.set(P[i], P[i + 1], P[i + 2]));
      }
    }
    for (const c of inst.cols) cw.add(c, { landmark: inst.def.id, name: inst.name, section: inst.sections[c.section].name });
  }
  const lights = new NightLights(allLights, sh); group.add(lights.points);

  // ---------- destruction ----------
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  const setDamaged = (I: Inst, on: boolean) => {
    I.damaged = on; I.lm.setDamaged(on);
    for (const c of I.chunks) for (const m of c.meshes) if (m) { m.customDepthMaterial = on ? I.lm.depth : undefined; m.frustumCulled = !on; }
  };
  const secRow = (I: Inst, id: number, row: number) => (row * MAX_SECTIONS + id) * 4;
  const setLights = (I: Inst, id: number, on: boolean) => I.lights.forEach((l, i) => { if (l.section === id) lights.set(I.lightBase + i, on); });

  const canCollapse = collapseEnabled(ctx.params);
  function addHole(I: Inst, p: THREE.Vector3, r: number, through: boolean, info: ImpactInfo) {
    const cap = canCollapse ? 40 : 12 * (I.def.hitScale ?? 1);
    r = Math.min(r, cap);
    const u = I.lm.u, lp = tmp.copy(p).applyMatrix4(I.inv);
    let slot = -1;
    for (let i = 0; i < u.uHoleN.value; i++) { const h = u.uHoles.value[i]; if (Math.hypot(h.x - lp.x, h.y - lp.y, h.z - lp.z) < Math.max(h.w, r) * 0.6) { slot = i; break; } }
    if (slot >= 0) { const h = u.uHoles.value[slot]; h.w = Math.min(Math.max(h.w, r) * 1.12, cap); }
    else { slot = I.holes++ % MAX_HOLES; u.uHoles.value[slot].set(lp.x, lp.y, lp.z, r); u.uHoleK.value[slot].set(0, 0, 0, 0); u.uHoleN.value = Math.min(MAX_HOLES, Math.max(u.uHoleN.value, slot + 1)); }
    const k = u.uHoleK.value[slot], t = info.type;
    const hot = t === 'fire' || t === 'energy' || t === 'electric' || t === 'radiation';
    k.set(through || k.x > 0 ? 1 : 0, t === 'cold' ? 0.1 : hot || t === 'shadow' ? 1 : 0.55, hot ? 1 : info.power > 30 ? 0.5 : 0, t === 'cold' ? 2 : t === 'radiation' ? 1 : 0);
    I.holeT[slot] = k.z;
  }

  function collapse(I: Inst, s: Section, info: ImpactInfo | null, delay = 0) {
    if (s.state !== 'intact' || s.mode === 'none') return;
    s.state = 'falling'; s.t = -delay; s.hp = 0;
    const box = I.boxes[s.id], c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    const wc = c.clone().applyMatrix4(I.frame);
    const lp = info ? info.point.clone().applyMatrix4(I.inv) : c.clone().add(new THREE.Vector3(1, 0, 0.3));
    let dx = c.x - lp.x, dz = c.z - lp.z; const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl; if (dl === 1 && dx === 0 && dz === 0) dx = 1;
    const axis = new THREE.Vector2(dz, -dx); // rotating about up x dir... axis = up × dir => (dz, -dx)
    const pivot = new THREE.Vector3(c.x + dx * size.x * 0.3, box.min.y, c.z + dz * size.z * 0.3);
    const g = Math.max(sea, ground(wc.x, wc.z)) - I.frame.elements[13];
    const fall = Math.max(0, box.min.y - g);
    const dur = s.mode === 'crumble' ? 1.5 + Math.min(4, size.y / 30) + Math.sqrt(fall / 10) : s.mode === 'topple' ? 2.5 + Math.min(3, size.y / 60) : 1 + Math.sqrt((2 * (fall + size.y)) / 15);
    I.anim.set(s.id, { dur, axis, pivot: s.mode === 'topple' ? pivot : new THREE.Vector3(c.x, box.min.y, c.z), fall, byPlayer: !!info?.byPlayer });
    for (const col of I.cols) if (col.section === s.id) col.enabled = false;
    setLights(I, s.id, false);
    for (const ch of s.children) collapse(I, I.sections[ch], info, delay + 0.25);
  }

  function finish(I: Inst, s: Section) {
    const a = I.anim.get(s.id)!; I.anim.delete(s.id); s.state = 'gone';
    const box = I.boxes[s.id], c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    if (s.mode === 'topple') { c.x += -a.axis.y * size.y * 0.5; c.z += a.axis.x * size.y * 0.5; }
    I.lm.sec[secRow(I, s.id, 2) + 3] = 2;
    const wc = c.clone().applyMatrix4(I.frame), g = ground(wc.x, wc.z);
    const rad = Math.min(60, Math.max(3, Math.max(size.x, size.z) * 0.55));
    wc.y = Math.max(g, sea);
    const hs = I.def.hitScale ?? 1;
    fx.puff(wc, Math.min(50, rad * 1.2 + 6 * hs), rad, 14, 4 * hs);
    fx.burst(tmp2.copy(wc).setY(wc.y + 4 * hs), Math.min(3, rad * 0.08 + 0.4) * hs, rad, 16, 14 * Math.max(0.5, hs));
    ctx.destruction?.debris?.(wc, s.surface, 40, 14);
    if (g > sea - 1 && (g > terrain(wc.x, wc.z) + 1 || !world?.isWater?.(wc.x, wc.z))) {
      const h = Math.min(14, Math.max(1.2 * hs, Math.cbrt(size.x * size.y * size.z) * 0.16));
      const b = new Builder(1, new THREE.Matrix4(), () => 0, sh.sign, s.id * 31 + 5); b.aoHeight = 0;
      const R = rng(s.id + 3), rx = Math.min(70, size.x * 0.6 + 2 * hs), rz = Math.min(70, size.z * 0.6 + 2 * hs);
      b.mat(s.surface === 'metal' ? 0x6a5a50 : 0x8a847a, M.plain, { tex: s.surface === 'metal' ? T.rust : T.rubble });
      const N = 14, rings = 5, H = (i: number, j: number) => h * Math.pow(1 - j / rings, 0.8) * (0.7 + 0.5 * Math.sin(i * 2.3 + j * 1.7 + s.id)) - (j === rings ? 2 : 0);
      const P = (i: number, j: number): [number, number, number] => { const an = ((i % N) / N) * Math.PI * 2, r = j / rings; return [Math.cos(an) * rx * r, j === 0 ? h : H(i % N, j), -Math.sin(an) * rz * r]; };
      for (let j = 0; j < rings; j++) for (let i = 0; i < N; i++) b.quad(P(i, j + 1), P(i + 1, j + 1), P(i + 1, j), P(i, j));
      for (let i = 0; i < 40; i++) {
        const an = R() * 6.28, r = R() * 0.9, sc = (0.5 + R() * 1.5) * Math.min(3, h * 0.3 + 0.5 * hs);
        b.pushM(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(R() * 3, R() * 3, R() * 3)).setPosition(Math.cos(an) * rx * r, h * (1 - r) * 0.9, Math.sin(an) * rz * r));
        if (i % 4 === 0) { b.mat(0x5a4034, M.plain, { tex: T.rust }); b.beam([-sc * 2, 0, 0], [sc * 2, sc, 0], 0.25 * hs); } else { b.mat(0x8f8a82, M.plain, { tex: T.broken }); b.box(0, -sc / 2, 0, sc * 1.6, sc * 0.5, sc, { bottom: true }); }
        b.pop();
      }
      const mesh = new THREE.Mesh(b.build(remap), I.lm.mat); mesh.position.set(c.x, g - I.frame.elements[13], c.z); mesh.castShadow = mesh.receiveShadow = true; I.root.add(mesh);
      const yaw = yawFor(I.def.face);
      const col: Collider = { x: wc.x, z: wc.z, hx: rx * 0.8, hz: rz * 0.8, cos: Math.cos(yaw), sin: Math.sin(yaw), y0: g - 3, y1: g + h * 0.7, slope: 0, taper: 0.4, round: false, solid: true, walk: true, surface: 'concrete', section: 0, enabled: true };
      cw.add(col, { landmark: I.def.id, name: I.name, section: 'rubble' });
      I.rubble.set(s.id, { mesh, col });
    }
    const left = I.sections.filter(q => q.mode !== 'none' && q.state === 'intact').length;
    ctx.events?.emit('world:destroyed', { kind: left === 0 ? 'building' : 'buildingPart', point: wc.clone(), size: Math.max(size.x, size.y, size.z), byPlayer: a.byPlayer });
    ctx.events?.emitAny?.('landmark:destroyed', { id: I.def.id, name: I.name, section: s.name, point: wc.clone(), integrity: integrity(I.def.id), byPlayer: a.byPlayer });
  }

  function impact(info: ImpactInfo) {
    if (!info || info.power <= 0) return;
    const reach = Math.max(1, info.radius);
    for (const I of insts) {
      if (I.bounds.distanceToPoint(info.point) > reach) continue;
      const near = cw.near(info.point.x, info.point.z, reach + 2);
      const best = new Map<number, number>();
      for (const e of near) {
        if ((e.owner as any).landmark !== I.def.id || e.c.section === 0) continue;
        const d = CollisionWorld.dist(e.c, info.point); if (d > reach) continue;
        if (d < (best.get(e.c.section) ?? Infinity)) best.set(e.c.section, d);
      }
      if (!best.size) continue;
      if (!I.damaged) setDamaged(I, true);
      I.idle = 0;
      const pw = info.power * (I.def.fragility ?? 1);
      const hs = I.def.hitScale ?? 1;
      const r = THREE.MathUtils.clamp(1.2 + pw * 0.22, 1.2, Math.max(2, Math.min(reach * 1.2 + 2, 26))) * hs;
      let primary = -1, pd = Infinity; for (const [id, d] of best) if (d < pd) { pd = d; primary = id; }
      const ps = I.sections[primary];
      addHole(I, info.point, r, pw >= 14, info);
      ctx.destruction?.debris?.(info.point, ps.surface, Math.min(40, 4 + pw * 0.6), 6 + pw * 0.25, info.dir);
      if (pw >= 8) { fx.burst(info.point, (0.25 + pw * 0.02) * hs, r, Math.min(14, 3 + (pw >> 2)), 8 + pw * 0.2); fx.puff(info.point, r * 1.6, r * 0.5, Math.min(6, 1 + (pw >> 3)), 1.5); }
      ctx.events?.emitAny?.('landmark:damaged', { id: I.def.id, section: ps.name, point: info.point, power: info.power });
      for (const [id, d] of best) {
        const s = I.sections[id]; if (s.mode === 'none' || s.state !== 'intact') continue;
        // chip damage barely accumulates; heavy hits break structure
        const f = id === primary ? 1 : 0.6 * (1 - d / (reach + 1e-3));
        // contract: 80+ topples a tower
        const dmg = info.power >= 80 && id === primary ? s.maxHp : pw * f * (pw < 12 ? 0.15 : pw < 30 ? 0.6 : 1.25);
        s.hp -= dmg;
        if (!canCollapse) s.hp = Math.max(s.hp, s.maxHp * 0.01);
        I.lm.sec[secRow(I, id, 2) + 2] = Math.min(0.6, (1 - s.hp / s.maxHp) * 0.6);
        if (s.hp <= 0) {
          if (I.anim.size === 0) { ctx.audio?.play?.('collapse', { at: info.point, volume: 1 }); }
          collapse(I, s, info);
          const dist = ctx.camera ? ctx.camera.position.distanceTo(info.point) : 1e9;
          if (dist < 600) ctx.cam?.shake?.(Math.min(1, 0.3 + (1 - dist / 600) * 0.6), 2);
        }
      }
      I.lm.u.uSec.value.needsUpdate = true;
    }
  }
  const unreg = ctx.destruction?.register?.({ impact });

  function integrity(id: string) {
    const I = insts.find(i => i.def.id === id); if (!I) return 1;
    let a = 0, b = 0; for (const s of I.sections) if (s.mode !== 'none') { a += Math.max(0, s.hp); b += s.maxHp; }
    return b ? a / b : 1;
  }
  function repairOne(I: Inst) {
    for (const s of I.sections) { s.hp = s.maxHp; s.state = 'intact'; s.t = 0; I.lm.sec.fill(0, secRow(I, s.id, 0), secRow(I, s.id, 0) + 3); I.lm.sec[secRow(I, s.id, 0) + 3] = 1; I.lm.sec[secRow(I, s.id, 1) + 3] = 0; I.lm.sec[secRow(I, s.id, 2) + 2] = 0; I.lm.sec[secRow(I, s.id, 2) + 3] = 0; }
    for (const c of I.cols) c.enabled = true;
    for (const r of I.rubble.values()) { r.col.enabled = false; I.root.remove(r.mesh); r.mesh.geometry.dispose(); }
    I.rubble.clear(); I.anim.clear(); I.lights.forEach((_, i) => lights.set(I.lightBase + i, true));
    I.lm.u.uHoleN.value = 0; I.holes = 0; I.lm.u.uSec.value.needsUpdate = true; setDamaged(I, false);
    ctx.events?.emitAny?.('landmark:repaired', { id: I.def.id });
  }
  const repair = (id?: string) => { insts.forEach(I => { if ((!id || I.def.id === id) && I.damaged) repairOne(I); }); if (!id) fx.clear(); };
  const offRepair = ctx.events?.onAny?.('landmarks:repair', (e: any) => repair(e?.id));

  const camPos = new THREE.Vector3();
  function update(dt: number) {
    if (!ctx.render?.uniforms?.time) sh.uniforms.uTime.value += dt;
    if (ctx.camera) ctx.camera.getWorldPosition(camPos);
    for (const I of insts) {
      const [d1, d2, d3] = I.def.lod ?? [500, 1800, 14000];
      for (const c of I.chunks) {
        const d = Math.max(0, camPos.distanceTo(c.center) - c.radius * 0.7) / qScale;
        let l = I.forced ?? (d < d1 ? 0 : d < d2 ? 1 : d < d3 ? 2 : 3);
        if (l !== c.lod) { c.lod = l; c.meshes.forEach((m, i) => { if (m) m.visible = i === l; }); }
      }
      if (!I.damaged) continue;
      for (let i = 0; i < I.lm.u.uHoleN.value; i++) { const k = I.lm.u.uHoleK.value[i]; if (k.z > 0) k.z = Math.max(0, k.z - dt * 0.08); }
      if (I.anim.size) {
        const A = I.lm.sec;
        for (const [id, a] of I.anim) {
          const s = I.sections[id]; s.t += dt; if (s.t < 0) continue;
          const k = Math.min(1, s.t / a.dur), box = I.boxes[id], H = box.max.y - box.min.y;
          const o0 = secRow(I, id, 0), o1 = secRow(I, id, 1), o2 = secRow(I, id, 2);
          A[o1] = a.pivot.x; A[o1 + 1] = a.pivot.y; A[o1 + 2] = a.pivot.z; A[o2] = a.axis.x; A[o2 + 1] = a.axis.y; A[o2 + 3] = 0.01 + k; A[o2 + 2] = 0.5;
          const shake = (1 - k) * 0.4;
          if (s.mode === 'crumble') { const e = k * k; A[o0] = (Math.random() - 0.5) * shake; A[o0 + 1] = -a.fall * e - H * 0.05 * e; A[o0 + 2] = (Math.random() - 0.5) * shake; A[o0 + 3] = 1 - 0.9 * Math.min(1, k * 1.1) * (0.4 + 0.6 * k); A[o1 + 3] = 0.12 * e; }
          else if (s.mode === 'topple') { A[o1 + 3] = 1.45 * k * k * k + 0.05 * k; A[o0 + 1] = -a.fall * k * k - (k > 0.85 ? (k - 0.85) * 20 : 0); A[o0 + 3] = 1; }
          else { A[o0 + 1] = -(a.fall + H + 5) * k * k; A[o1 + 3] = 0.5 * k * k; A[o0 + 3] = 1; }
          if (Math.random() < dt * 12) {
            box.getCenter(tmp); tmp.x += (Math.random() - 0.5) * (box.max.x - box.min.x); tmp.z += (Math.random() - 0.5) * (box.max.z - box.min.z); tmp.y = box.min.y + A[o0 + 1] + Math.random() * H * A[o0 + 3] * 0.6; tmp.applyMatrix4(I.frame);
            const sz = Math.min(40, 6 * (I.def.hitScale ?? 1) + Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 0.4);
            fx.puff(tmp, sz, sz * 0.4, 1, 3); if (Math.random() < 0.5) fx.burst(tmp, Math.min(2.5, sz * 0.06), 4 * (I.def.hitScale ?? 1), 2, 8);
          }
          if (k >= 1) finish(I, s);
        }
        I.lm.u.uSec.value.needsUpdate = true;
      } else {
        I.idle += dt;
        // rebuild once the player has been away for a while
        if (I.idle > 150 && I.bounds.distanceToPoint(ctx.player?.position ?? camPos) > 900) repairOne(I);
      }
    }
    fx.update(dt);
  }
  update(0);

  return {
    group, exclusions, integrity, repair, update,
    landmarks: insts.map((I): Landmark => ({ id: I.def.id, name: I.name, position: I.pos.clone(), radius: I.radius || 150 })),
    raycast: (o: Vec3, d: Vec3, m: number): RayHit | null => cw.raycast(o, d, m),
    collide: (p, r, h, n) => cw.collide(p, r, h, n),
    floorHeight: (x, z, y) => cw.floorHeight(x, z, y ?? Infinity),
    debug: insts.map(I => ({ id: I.def.id, frame: I.frame, def: I.def, sections: I.sections, tris: I.geos.map(g => g!.reduce((a, q) => a + q.attributes.position.count / 3, 0)), setLod: (l: number | null) => { I.forced = l; } })),
    dispose() {
      unreg?.(); offRepair?.(); ctx.scene.remove(group);
      for (const I of insts) { I.geos.forEach(g => g?.forEach(q => q.dispose())); I.lm.mat.dispose(); I.lm.depth.dispose(); I.lm.u.uSec.value.dispose(); }
      lights.dispose(); fx.dispose(); sh.dispose();
    },
  };
}
