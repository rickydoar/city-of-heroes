import * as THREE from 'three';
import type { CitySystem, Entity, GameContext, GameEvents, GameModule, ImpactInfo, PropSystem, SurfaceKind, Vec3 } from '@/contracts';
import { Ambient } from './ambient';
import { loadPacks } from './assets';
import { BodyCollider, plow, plowing, solid } from './collide';
import { Crowd, type Ped } from './crowd';
import { CrowdRenderer } from './crowdRender';
import { Fx, type Emitter } from './fx';
import { loadFxAtlas } from './fx/particles';
import { GroundFx } from './ground';
import { loadReflections, setMaterialQuality } from './material';
import { buildBoats } from './models/boats';
import { buildProps } from './models/props';
import { buildVehicles } from './models/vehicles';
import { PropSys, Thing, propModel, vehicleModel } from './props';
import { RoadNet, mkSample, sample } from './roads';
import { Street } from './street';
import { Survey, findDecks } from './survey';
import { Traffic } from './traffic';
import { BUDGETS, R, U, clamp, smooth, tickSound } from './util';

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _m = new THREE.Matrix4();
const vec = (p: any): THREE.Vector3 | null => (p && Number.isFinite(p.x) && Number.isFinite(p.z) ? new THREE.Vector3(p.x, p.y ?? 0, p.z) : null);

export async function createCity(ctx: GameContext): Promise<{ city: CitySystem & { collide(pos: Vec3, radius: number): boolean }; props: PropSystem } & GameModule> {
  const q = BUDGETS[ctx.quality] ? ctx.quality : 'high';
  const B = { ...BUDGETS[q] };
  const root = new THREE.Group();
  root.name = 'city';
  ctx.scene.add(root);
  setMaterialQuality(q === 'high' || q === 'ultra');

  const [packs, crowdR, survey] = await Promise.all([
    loadPacks(['vehicles', 'props'], q === 'low').catch((e) => { console.warn('[city] assets failed', e); return {} as Awaited<ReturnType<typeof loadPacks>>; }),
    CrowdRenderer.load(root, Math.ceil(B.peds / 4) + 24, B.shadows).catch((e) => { console.warn('[city] crowd unavailable', e); return null; }),
    Survey.load(), loadFxAtlas(), loadReflections(),
  ]);

  const fx = new Fx(ctx, root, B);
  const props = new PropSys(ctx, root, fx, B);
  const ground = new GroundFx(root, 700);
  const vehicles = buildVehicles(packs), boats = buildBoats(), list = Object.values(vehicles);
  for (const v of [...list, ...Object.values(boats)]) props.addModel(vehicleModel(v));

  const net = new RoadNet(ctx.world, B.trafficR + 40);
  net.survey = survey; fx.lift = net.facts.roadLift * 1.5;
  const street = new Street(ctx, net, props, list, B);
  for (const p of Object.values(buildProps(packs))) { props.addModel(propModel(p)); if (p.colors) street.colors[p.id] = p.colors; }
  const traffic = new Traffic(ctx, net, props, vehicles, list, B);
  const crowd = crowdR ? new Crowd(ctx, root, crowdR, net, B) : null;
  const ambient = new Ambient(ctx, root, props, boats, ['plane', 'plane2'].filter((k) => packs[k]).map((k) => packs[k].lo), fx, B);

  const focus = new THREE.Vector3(), last = new THREE.Vector3();
  let started = false, density = 1, scanT = 0, netT = 5, cheerT = -10, lastAlarm = -10;
  const dark: { p: THREE.Vector3; r: number; until: number }[] = [];
  const offs: (() => void)[] = [];

  // ---------- wiring ----------
  net.onRebuild = (map) => {
    const empty = !traffic.cars.length && !(crowd?.peds.length);
    street.remap(map); traffic.remap(map); crowd?.remap(map);
    if (empty && started) populate();
  };
  if (crowd) crowd.seats = () => street.seats;
  const sm = mkSample();
  ambient.groundAt = (x, z, r) => {
    const edges = net.near(x, z, r).filter((e) => e.walk[0] || e.walk[1]);
    for (let i = 0; i < 6 && edges.length; i++) {
      const e = R.pick(edges), side = e.walk[0] && (!e.walk[1] || R.chance(0.5)) ? 0 : 1;
      sample(e, R.range(e.trimA, Math.max(e.trimA, e.len - e.trimB)), sm);
      const o = (side ? -1 : 1) * (e.walk[side] + Math.min(2.5, e.walkW[side] * 0.6));
      const px = sm.x - sm.dz * o, pz = sm.z + sm.dx * o;
      if (Math.hypot(px - x, pz - z) > r) continue;
      const y = net.open(px, sm.y, pz, 1);
      if (!Number.isNaN(y)) return new THREE.Vector3(px, y, pz);
    }
    return null;
  };

  const inPath = (x: number, y: number, z: number, fx_: number, fz: number, look: number, o: THREE.Vector3, rad: number) => {
    const rx = o.x - x, rz = o.z - z;
    if (Math.abs(rx) > look + rad || Math.abs(rz) > look + rad || Math.abs(o.y - y) > 3.5 + rad) return Infinity;
    const al = rx * fx_ + rz * fz;
    return al > 0 && al < look + rad && Math.abs(rx * fz - rz * fx_) < 1.3 + rad ? al - rad : Infinity;
  };
  let monsters: Entity[] = [];
  traffic.obstacle = (c, dx, dz, look) => {
    let best = crowd ? crowd.obstacle(c.x, c.y, c.z, dx, dz, look) : Infinity;
    const pl = ctx.player;
    if (pl?.position) best = Math.min(best, inPath(c.x, c.y, c.z, dx, dz, look, pl.position, 0.5));
    for (const m of monsters) if (m.alive) best = Math.min(best, inPath(c.x, c.y, c.z, dx, dz, look, m.position, m.radius || 1));
    for (const t of props.active) {
      if (t.held || t.radius < 0.5 || t.position.y - c.y > 4) continue;
      best = Math.min(best, inPath(c.x, c.y, c.z, dx, dz, look, t.position, Math.min(t.half.x, t.half.z) + 0.3));
    }
    return best;
  };

  let quiet: { p: THREE.Vector3; r: number } | null = null, stage: { p: THREE.Vector3; r: number } | null = null;
  const alarm = (p: Vec3, r: number, level = 1) => {
    if (!p || !(r > 0)) return;
    r = Math.min(r, 300);
    crowd?.alarm(p, r, level);
    if (r >= 15) traffic.alarm(p, r);
    ambient.startle(p, r);
  };
  props.hooks = {
    alarm: (p, r) => alarm(p, r, 0.7),
    detached: (t) => {
      const s = t.sitter as Ped | null;
      if (s && crowd) crowd.scare(s, t.position, 1, true);
      if (t.lastHitByPlayer && t.mass > 300) alarm(t.position, 18, 0.5);
    },
    exploded: (_t, p, power) => { crowd?.blast(p, 9, power); alarm(p, 70); },
  };
  const isDark = (p: THREE.Vector3) => { for (const d of dark) if (d.p.distanceToSquared(p) < d.r * d.r) return true; return false; };
  street.dark = isDark;

  // ---------- destruction ----------
  const onImpact = (i: ImpactInfo) => {
    if (!i?.point || !(i.power > 0)) return;
    const self = props.isSelf(i);
    props.impact(i);
    if (self) return;
    const now = U.uTime.value;
    if (i.power >= 12) crowd?.blast(i.point, Math.min(30, i.radius + 1), i.power);
    if (i.power >= 3 && (now - lastAlarm > 0.3 || i.power > 30)) { lastAlarm = now; alarm(i.point, clamp(15 + i.power * 2 + i.radius, 15, 160), clamp(i.power / 20, 0.4, 1)); }
  };
  const register = () => {
    if (!ctx.destruction) return false;
    const off = ctx.destruction.register?.({ impact: onImpact });
    if (off) offs.push(off);
    else if (!ctx.destruction.register) offs.push(ctx.events.on('world:impact', onImpact));
    ctx.destruction.setDebrisProvider?.((p, kind, amount, speed, dir) => fx.burst(p, kind, amount, speed, dir));
    return true;
  };
  let registered = register();

  // Building collapse and rubble belong to the destruction module. Without it (no world.buildings) fill in.
  const ownsCollapse = () => !ctx.world.buildings;
  const rubble = (p: THREE.Vector3, r: number, n: number, size: number) => {
    for (let i = 0; i < n; i++) {
      const a = R.range(0, 6.28), d = r * R.range(0.6, 1.2), x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
      const y = fx.floorAt(x, p.y + 2, z);
      if (Number.isNaN(net.open(x, y, z, 0.5))) continue;
      const t = props.spawn(R.chance(0.15) ? 'girder' : 'rubble', _v.set(x, y + R.range(1, 5), z), size * R.range(0.5, 1.5)) as Thing;
      t.velocity.set(Math.cos(a) * 4, 3, Math.sin(a) * 4);
    }
  };
  const collapse = (p: THREE.Vector3, radius: number, height?: number, kind?: SurfaceKind) => {
    fx.collapse(p, radius, height ?? radius * 3, kind);
    alarm(p, radius * 5 + 40);
    if (ownsCollapse()) fx.after(1.5, () => rubble(p, radius, Math.round(clamp(radius * 0.5, 3, 10) * B.fx), clamp(radius * 0.12, 0.6, 3)));
  };
  const onDestroyed = (e: GameEvents['world:destroyed']) => {
    const p = vec(e?.point); if (!p) return;
    const size = e.size > 0 ? e.size : 10, now = U.uTime.value;
    const fill = ownsCollapse() && !fx.recent.some((r) => now - r.t < 3 && Math.hypot(r.x - p.x, r.z - p.z) < Math.max(25, size));
    switch (e.kind) {
      case 'building':
        if (fill) collapse(p, clamp(size * 0.5, 5, 50), size * 1.5); else alarm(p, clamp(size * 4 + 40, 40, 200));
        break;
      case 'buildingPart':
        if (fill) fx.burst(p, 'concrete', clamp(size * 8, 15, 200), 10);
        alarm(p, clamp(30 + size * 3, 30, 120), 0.8);
        break;
      case 'ground': break;
      case 'tree': alarm(p, 15, 0.4); break;
      case 'vehicle': case 'prop': break;
      default: { const never: never = e.kind; void never; }
    }
  };

  // ---------- events ----------
  const on = <K extends keyof GameEvents>(k: K, fn: (e: GameEvents[K]) => void) => { const off = ctx.events?.on?.(k, fn); if (off) offs.push(off); };
  const any = (k: string, fn: (e: any) => void) => { const off = ctx.events?.onAny?.(k, (e) => { try { fn(e ?? {}); } catch (err) { console.warn('[city]', k, err); } }); if (off) offs.push(off); };
  const cheer = (p?: Vec3, r = 45) => {
    const c = p ?? ctx.player?.position; if (!c || !crowd) return;
    if (U.uTime.value - cheerT < 8) return;
    cheerT = U.uTime.value; traffic.hazards.length = 0; crowd.cheer(c, r);
  };
  on('world:destroyed', onDestroyed);
  on('ability:cast', (e) => {
    if (e.powerId === 'base' || !e.point) return;
    const now = U.uTime.value;
    if (now - lastAlarm < 1) return;
    lastAlarm = now; crowd?.alarm(e.point, 14, 0.4); ambient.startle(e.point, 20);
  });
  on('player:landed', (e) => {
    if (e.speed < 18) return;
    ambient.startle(e.point, 25);
    if (e.speed > 30) alarm(e.point, 20, 0.5);
  });
  on('entity:killed', (e) => {
    const t = e.target;
    if (t?.team !== 'monster' || !ctx.player) return;
    const boss = t.tags?.has('boss');
    const at = ctx.player.position.clone();
    fx.after(1.2, () => {
      const left = ctx.entities?.hostiles('player', at, 60).filter((m) => m.alive).length ?? 0;
      if (boss || !left) cheer(at, boss ? 120 : 50);
    });
  });
  on('level:up', () => cheer());
  on('challenge:completed', () => cheer(undefined, 60));
  on('boss:spawned', (e) => { if (e.entity) alarm(e.entity.position, 150); });

  any('powers:blackout', (e) => {
    const p = vec(e.point); if (!p) return;
    const r = e.radius ?? 60;
    dark.push({ p, r, until: U.uTime.value + (e.duration ?? 10) });
    for (const t of props.near(p, r, [])) if (t.mode === 'static' && !t.model.vehicle) { t.look.state = -1; if (t.model.light && R.chance(0.3)) fx.sparks(t.position.x, t.groundY + t.model.light[1], t.position.z, 10, 5); }
  });
  any('building:damaged', (e) => {
    if (!e.collapsed && !e.heavy) return;
    const b = ctx.world.buildings?.near(focus, 400).find((q) => q.id === e.id);
    if (!b?.footprint.length) return;
    const c = new THREE.Vector3(0, b.baseY, 0);
    for (const [x, z] of b.footprint) { c.x += x / b.footprint.length; c.z += z / b.footprint.length; }
    alarm(c, clamp(60 + (b.topY - b.baseY), 60, 200));
  });
  any('preview:start', (e) => { const p = vec(e.at); if (p) quiet = { p, r: 30 }; });
  any('preview:end', () => { quiet = null; });
  any('stage:quiet', (e) => { const p = vec(e.point); stage = p ? { p, r: e.radius ?? 50 } : null; });
  any('stage:clear', (e) => street.setClearing(String(e.id), Array.isArray(e.areas) ? e.areas : []));
  any('bridge:collapse', (e) => {
    const p = vec(e.point); if (!p) return;
    const r = clamp((e.length ?? 40) / 2, 8, 150);
    traffic.gaps.push({ x: p.x, y: p.y, z: p.z, r, until: U.uTime.value + 20 });
    for (const c of [...traffic.cars]) if (Math.abs(c.y - p.y) < 15 && Math.hypot(c.x - p.x, c.z - p.z) < r) { props.detach(c.t); c.t.spin.set(R.sym(1), 0, R.sym(1)); }
    alarm(p, r + 100);
  });
  any('bridge:repair', () => { traffic.gaps.length = 0; });
  any('city:cheer', (e) => { cheerT = -10; cheer(vec(e.point) ?? undefined, e.radius ?? 50); });
  any('city:alarm', (e) => { const p = vec(e.point); if (p) alarm(p, e.radius ?? 40); });
  any('city:fx', (e) => {
    const p = vec(e.point); if (!p) return;
    const size = e.size ?? e.radius ?? 1;
    if (e.kind === 'explosion') fx.explosion(p, size);
    else if (e.kind === 'collapse') collapse(p, e.radius ?? size, e.height, e.surface);
    else if (e.kind === 'splash') fx.splash(p.x, p.y, p.z, size);
    else if (['fire', 'smoke', 'geyser', 'sparks', 'steam'].includes(e.kind)) fx.emitter(e.kind as Emitter['kind'], p, size, e.duration ?? 15);
  });

  // ---------- per frame ----------
  const syncLight = () => {
    const r = ctx.render, u = r?.uniforms;
    const sun = u?.sunDir?.value ?? r?.sunDirection;
    if (sun && sun.lengthSq() > 0) U.uSunDir.value.copy(sun).normalize();
    let night = u?.night?.value;
    if (night === undefined) { const h = r?.timeOfDay ?? 17; night = h < 12 ? 1 - smooth(5, 7.5, h) : smooth(18, 20.5, h); }
    U.uNight.value = clamp(night, 0, 1);
    const sc = u?.sunColor?.value, fill = (u as any)?.skyFill?.value as THREE.Color | undefined;
    if (sc && fill) {
      // engine units: sun irradiance ~5, hemisphere fill ~1.5
      U.uSunCol.value.copy(sc).multiplyScalar(0.22);
      U.uAmb.value.copy(fill).multiplyScalar(0.6);
      return;
    }
    if (sc) { const mx = Math.max(sc.r, sc.g, sc.b); U.uSunCol.value.copy(sc); if (mx > 1.5) U.uSunCol.value.multiplyScalar(1.5 / mx); }
    else U.uSunCol.value.setRGB(1, 0.9, 0.8).multiplyScalar(1 - night * 0.95);
    const fog = u?.fogColor?.value;
    if (fog) U.uAmb.value.copy(fog).lerp(_c.setRGB(0.5, 0.55, 0.65), 0.5).multiplyScalar(1 - night * 0.8);
    else U.uAmb.value.setRGB(0.5, 0.55, 0.65).multiplyScalar(1 - night * 0.85);
  };
  const _c = new THREE.Color();

  const populate = () => {
    street.update(0, focus, true);
    traffic.populate(focus, true);
    crowd?.populate(focus, true);
  };
  const pickFocus = () => {
    const cam = ctx.camera.position, pl = ctx.player?.position;
    focus.copy(pl && pl.distanceToSquared(cam) < 150 * 150 ? pl : cam);
  };

  /** Bodies in motion: fast players and big monsters plow through props; flying props bowl people over. */
  const body = new BodyCollider(ctx, props);
  const contacts = () => {
    const pl = ctx.player;
    if (pl?.position && pl.velocity) {
      const sp = pl.velocity.length(), smashing = plowing(ctx, pl);
      if (sp > 24 || smashing) {
        _v.copy(pl.position); _v.y += 1;
        for (const t of props.near(_v, 0.6 + sp * 0.03, [])) {
          if (t.held || t.armed > 0) continue;
          // powers that move the player themselves never call city.collide
          if (smashing && solid(t)) { plow(ctx, props, pl, t); continue; }
          if (sp <= 24) continue;
          const heavy = t.mass > 400;
          if (heavy && sp < 45 && pl.mass < 400) continue;
          t.lastHitByPlayer = true; t.by = pl;
          const dir = _w.copy(pl.velocity).normalize().clone();
          const power = clamp(sp * 0.4, 6, 40);
          props.applyHit(t, t.position.clone(), power, power * 4, 'kinetic', dir, Math.min(sp * 0.6, 40), true);
        }
      }
    }
    for (const m of monsters) {
      if (!m.alive || !((m.mass ?? 0) > 1500 || (m.height ?? 0) > 5)) continue;
      const sp = m.velocity?.length() ?? 0;
      if (sp < 1.5) continue;
      _v.copy(m.position); _v.y += 1;
      const r = Math.min(m.radius || 2, 12);
      for (const t of props.near(_v, r, [])) {
        if (t.mode !== 'static' && t.mode !== 'driven') continue;
        t.lastHitByPlayer = false; t.by = m;
        const dir = _w.copy(t.position).sub(m.position).setY(0).normalize().clone();
        props.applyHit(t, t.position.clone(), clamp(r * 5, 10, 60), 40, 'physical', dir, clamp(sp + 6, 6, 20), false);
      }
    }
    if (crowd) for (const t of props.active) {
      if (t.asleep || t.held || t.mass < 100) continue;
      const sp = t.velocity.length();
      if (sp < 7) continue;
      for (const p of crowd.peds) {
        if (p.state === 'air' || Math.abs(p.position.x - t.position.x) > t.radius + 1 || Math.abs(p.position.z - t.position.z) > t.radius + 1) continue;
        _v.copy(p.position); _v.y += 0.9;
        if (t.distTo(_v) < 0.6) crowd.launch(p, _w.copy(t.velocity).multiplyScalar(0.5).setY(5));
      }
    }
  };

  const dress = (t: Thing, d: number) => {
    const m = t.model, night = U.uNight.value, E = t.look.m.elements;
    if (m.vehicle) {
      if (m.mat !== 'vehicle' || d > 140) return;
      if (E[5] > 0.85 && (t.mode !== 'physics' || t.grounded)) {
        ground.box(t.look.m, t.half.x, t.half.z, 0.75 - night * 0.3, 0.55);
        if (night > 0.15 && t.mode === 'driven' && d < 110) {
          ground.beam(t.look.m, -t.half.z, 0.32 * night);
          _v.set(0, 0, t.half.z + 0.8).applyMatrix4(t.look.m);
          ground.pool(_v.x, _v.y, _v.z, 2.6, 1, 0.05, 0.02, (t.look.state > 1.5 ? 0.3 : 0.12) * night);
        }
      } else if (t.mode === 'held' || !t.grounded) {
        const f = ctx.world.floorHeight(t.position.x, t.position.z, t.position.y) + net.facts.roadLift, h = t.position.y - f;
        if (h < 15) ground.blob(t.position.x, f, t.position.z, t.radius * 1.1 + h * 0.1, 0.5 * (1 - h / 15));
      }
      return;
    }
    if (m.light && night > 0.15 && t.mode === 'static' && t.look.state > -0.5 && d < 200) {
      _v.set(m.light[0], 0, m.light[2]).applyMatrix4(t.look.m);
      ground.pool(_v.x, _v.y, _v.z, m.light[1] * 1.5 + 2, 1, 0.72, 0.45, (net.facts.litGround ? 0.12 : 0.28) * night);
    }
    if (d < 60 && !m.light && m.id !== 'signal') {
      const hw = Math.min(t.half.x, t.half.z);
      if (t.mode === 'static') {
        if (hw < 0.25 && t.half.y > 1) { ground.blob(E[12], E[13], E[14], 0.35, 0.4); return; }
        if (m.center.y - m.half.y > 0.2) return;
        _m.makeTranslation(m.center.x, m.center.y - m.half.y, m.center.z).premultiply(t.look.m);
        ground.box(_m, m.half.x * 0.9, m.half.z * 0.9, 0.5, clamp(hw * 0.6, 0.12, 0.4));
      } else if (t.radius > 0.3) {
        const h = t.position.y - t.groundY;
        if (h < 8 && h > -1) ground.blob(t.position.x, t.groundY + net.facts.roadLift, t.position.z, t.radius * 1.2, 0.45 * (1 - Math.max(0, h) / 8));
      }
    }
  };
  const pedShadow = (x: number, y: number, z: number, r: number) => ground.blob(x, y, z, r, 0.5);

  const city = {
    alarm: (p: Vec3, r: number) => alarm(p, r),
    civiliansNear: (p: Vec3, r: number) => crowd?.near(p, r) ?? [],
    get density() { return density; },
    set density(v: number) {
      density = clamp(Number.isFinite(v) ? v : 1, 0, 2);
      traffic.density = street.density = density;
      if (crowd) crowd.density = density;
      if (density === 0) { traffic.reset(); crowd?.reset(); }
    },
    clear: (p: Vec3, r: number) => {
      traffic.clear(p, r); crowd?.clear(p, r); street.clear(p, r); fx.clearEmitters(p, r);
      for (const t of [...props.active]) if (!t.held && t.position.distanceTo(p) < r) props.destroy(t);
    },
    // extras beyond the contract
    collide: (p: Vec3, r: number) => body.collide(p, r),
    cheer: (p: Vec3, r = 50) => { cheerT = -10; cheer(p, r); },
    fx,
    debug: { net, street, traffic, crowd, ambient, props, fx, root },
  };

  return {
    city, props,
    update(dt: number) {
      if (!registered) registered = register();
      if (!(dt > 0)) return;
      dt = Math.min(dt, 0.1);
      U.uTime.value += dt;
      tickSound(dt);
      syncLight();
      pickFocus();
      if (!started) {
        const w = ctx.world as any, c = ctx as any;
        const ex = w.exclusions ?? c.landmarks?.exclusions;
        if (Array.isArray(ex)) street.exclusions = ex;
        else street.exclusions = (ctx.world.landmarks ?? []).filter((l) => l.position && l.radius > 0).map((l) => ({ x: l.position.x, z: l.position.z, radius: Math.min(l.radius * 0.5, 40) }));
        net.extra = findDecks(ctx);
        net.update(focus, true);
        populate();
        started = true; last.copy(focus);
      } else if (focus.distanceToSquared(last) > 250 * 250) {
        // teleport
        traffic.reset(); crowd?.reset(); street.reset(); ambient.reset();
        net.update(focus, true); populate();
      }
      last.copy(focus);
      if (!net.extra.length && U.uTime.value < 3) { net.extra = findDecks(ctx); if (net.extra.length) net.update(focus, true); }
      if ((netT -= dt) <= 0 && !net.facts.known) { netT = net.edges.length ? 8 : 2; net.update(focus, true); } else net.update(focus);
      if ((scanT -= dt) <= 0) {
        scanT = 0.5;
        try { monsters = ctx.entities?.hostiles('player', focus, 200) ?? []; } catch { monsters = []; }
        for (let i = dark.length - 1; i >= 0; i--) if (dark[i].until < U.uTime.value) {
          const d = dark.splice(i, 1)[0];
          for (const t of props.near(d.p, d.r, [])) if (t.mode === 'static' && t.look.state < 0 && !isDark(t.position)) t.look.state = 0;
        }
      }
      props.checkWatched();
      street.update(dt, focus);
      if (quiet && ctx.game?.state?.phase !== 'playing') { traffic.clear(quiet.p, quiet.r); crowd?.clear(quiet.p, quiet.r); }
      if (stage) { traffic.clear(stage.p, stage.r); crowd?.clear(stage.p, stage.r); }
      traffic.update(dt, focus);
      crowd?.update(dt, focus);
      contacts();
      props.update(dt);
      ambient.update(dt, focus);
      fx.update(dt);
      props.draw(dress);
      crowd?.draw(pedShadow);
      ground.flush();
    },
    dispose() {
      for (const o of offs) o();
      crowd?.reset(); fx.dispose();
      root.removeFromParent();
    },
  };
}
