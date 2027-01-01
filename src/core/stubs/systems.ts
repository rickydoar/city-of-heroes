import * as THREE from 'three';
import { MAX_LEVEL, POWER_PICK_LEVELS, powerScale, type AbilityDef, type AudioSystem, type CitySystem, type DamageInfo, type Entity, type GameContext, type GameModule, type GamePhase, type GameState, type GameSystem, type MonsterSystem, type PowerDef, type PowerId, type PowerPack, type PowerRuntime, type PowerSystem, type Prop, type PropSystem, type SlotId, type SlotState, type SpawnOpts, type Vec3 } from '@/contracts';
import { BaseEntity } from '../entities';
import { isDisabled, speedFactor } from '../combat';
import { loadModel, loadPBR } from './assets';
import { loadCharacters, Puppet } from './hero';

export const createStubAudio = (): AudioSystem => ({ play: () => null, setMusic() {}, setIntensity() {}, setVolume() {} });

// ---------- City & props ----------
export async function createStubCity(ctx: GameContext): Promise<{ city: CitySystem; props: PropSystem } & GameModule> {
  const props: (Prop & { half: number; live: boolean; by?: Entity; dmg?: DamageInfo; rest: number })[] = [];
  let id = 1;
  const [crate, barrel, trash, rockM] = await Promise.all([loadModel('crate'), loadModel('barrel'), loadModel('trash'), loadPBR('wall')]);
  const kinds: Record<string, { src: THREE.Object3D; mass: number; surface: Prop['surface'] }> = {
    crate: { src: crate, mass: 25, surface: 'wood' }, barrel: { src: barrel, mass: 40, surface: 'metal' }, trash: { src: trash, mass: 8, surface: 'dirt' },
  };
  const rock = new THREE.IcosahedronGeometry(0.5, 3);
  const rp = rock.attributes.position, rv = new THREE.Vector3();
  for (let i = 0; i < rp.count; i++) { rv.fromBufferAttribute(rp, i); const k = 1 + 0.18 * Math.sin(rv.x * 9 + rv.y * 5) * Math.cos(rv.z * 8 - rv.y * 3); rp.setXYZ(i, rv.x * k, rv.y * k * 0.8, rv.z * k); }
  rock.computeVertexNormals();
  const ice = new THREE.MeshStandardMaterial({ color: 0xa8c8d8, roughness: 0.15, normalMap: rockM.normalMap });
  const spawn: PropSystem['spawn'] = (kind, p, size, object) => {
    let obj = object;
    const def = kinds[kind];
    let half = size / 2;
    if (!obj) {
      const m = def ? def.src.clone() : new THREE.Mesh(rock, kind === 'ice' ? ice : rockM);
      if (!def) { m.scale.setScalar(size); m.castShadow = m.receiveShadow = true; }
      const bb = new THREE.Box3().setFromObject(m), c = bb.getCenter(new THREE.Vector3());
      m.position.sub(c);
      half = (bb.max.y - bb.min.y) / 2;
      size = Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z);
      obj = new THREE.Group().add(m);
    }
    obj.position.copy(p);
    ctx.scene.add(obj);
    const pr = {
      id: id++, kind, object: obj, position: obj.position, velocity: new THREE.Vector3(), radius: size * 0.6, half, mass: def ? def.mass : 400 * size ** 3,
      health: 50, held: false, surface: def?.surface ?? ('concrete' as Prop['surface']), live: true, rest: 0, by: undefined as Entity | undefined, dmg: undefined as DamageInfo | undefined,
      setHeld(h: boolean) { pr.held = h; pr.live = true; pr.velocity.set(0, 0, 0); },
      launch(v: Vec3, by?: Entity, dmg?: DamageInfo) { pr.held = false; pr.live = true; pr.velocity.copy(v); pr.by = by; pr.dmg = dmg; },
      damage(info: DamageInfo) {
        pr.health -= info.amount / powerScale(info.source?.level ?? 1) * 0.5;
        if (info.knockback && !pr.held && pr.mass <= 180) { pr.velocity.addScaledVector(info.knockback, 1.2); pr.velocity.y = Math.max(pr.velocity.y, 1.5); pr.live = true; }
        if (pr.health <= 0) { ctx.destruction.debris(pr.position, pr.surface, 14, 6); sys.remove(pr); }
      },
    };
    props.push(pr);
    return pr;
  };
  const sys: PropSystem = {
    query: (p, r, maxMass = Infinity) => props.filter((o) => o.mass <= maxMass && o.position.distanceTo(p) - o.radius <= r),
    spawn,
    remove(o) { const i = props.indexOf(o as any); if (i >= 0) props.splice(i, 1); o.object.removeFromParent(); },
  };
  const s = ctx.world.startPoint;
  const scatter = () => {
    const list = ['crate', 'barrel', 'trash'];
    const spots: Vec3[] | undefined = (ctx.world as any).propSpots;
    const at = spots ? s : ctx.player?.position ?? s;
    for (let i = 0; i < (spots ? 12 : 4); i++) {
      const q = spots?.[i] ?? ctx.world.randomStreetPoint(at, 30);
      if (ctx.world.isWater(q.x, q.z)) continue;
      const o = spawn(list[i % 3], q.clone().setY(ctx.world.floorHeight(q.x, q.z, q.y + 2) + 0.6), 0.8);
      o.object.rotation.y = i * 1.7;
    }
  };
  scatter();
  let refill = 0;
  return {
    city: { alarm() {}, civiliansNear: () => [], density: 0 },
    props: sys,
    update(dt) {
      if ((refill += dt) > 30) {
        refill = 0;
        for (const o of [...props]) if (!o.held && o.position.distanceTo(ctx.player.position) > 150) sys.remove(o);
        if (props.length < ((ctx.world as any).propSpots ? 6 : 2)) scatter();
      }
      for (const o of [...props]) {
        if (o.held || !o.live) continue;
        o.velocity.y -= 9.81 * dt * 1.3;
        const sp = o.velocity.length();
        o.position.addScaledVector(o.velocity, dt);
        const half = o.half;
        const f = ctx.world.floorHeight(o.position.x, o.position.z, o.position.y + 0.5);
        let impact = false;
        if (sp > 6) {
          o.object.rotation.x += dt * 6;
          const hit = ctx.entities.hostiles(o.by?.team ?? 'player', o.position, o.radius);
          const tmp = o.position.clone();
          const wall = ctx.world.collide(tmp, o.radius * 0.7, 0.5);
          if (hit.length || wall || o.position.y - half <= f) {
            impact = true;
            if (o.dmg) {
              for (const e of hit) ctx.combat.damage(e, { ...o.dmg, point: o.position.clone() });
              ctx.destruction.impact({ point: o.position.clone(), radius: 2, power: 3 + o.mass / 200, type: o.dmg.type, byPlayer: true });
              ctx.destruction.debris(o.position, o.surface, 16, 7);
              sys.remove(o);
              continue;
            }
          }
        }
        if (impact) o.velocity.multiplyScalar(0.3);
        if (o.position.y - half <= f) {
          o.position.y = f + half;
          o.velocity.y *= -0.25; o.velocity.x *= 0.8; o.velocity.z *= 0.8;
          if (o.velocity.length() < 1) { o.live = false; o.dmg = undefined; o.object.rotation.set(0, o.object.rotation.y, 0); }
        }
      }
    },
  };
}

// ---------- Monsters ----------
class Brute extends BaseEntity {
  group?: string;
  cd = 1 + Math.random();
  wind = 0;
  dead = 0;
  flashV = 0;
  constructor(kind: string, p: Vec3, level: number, size: number, hpMul: number, public puppet: Puppet) {
    const g = new THREE.Group().add(puppet.root);
    puppet.root.scale.set(size * 1.12, size, size * 1.12);
    puppet.fighter = true;
    super({ team: 'monster', name: kind === 'brute' ? 'Brawler' : 'Brute', kind, level, position: p, object: g, radius: 0.45 * size, height: 1.85 * size, mass: 110 * size ** 3, health: 40 * powerScale(level) * hpMul, tags: ['ground'] });
  }
  takeDamage(i: DamageInfo) { this.flashV = 1; this.wind = 0; this.puppet.play('hit', 0.35); return super.takeDamage(i); }
  applyImpulse(v: Vec3) { this.velocity.addScaledVector(v, Math.min(1.5, 120 / this.mass)); }
}

export async function createStubMonsters(ctx: GameContext): Promise<MonsterSystem & GameModule> {
  const [hero, foe] = await loadCharacters();
  const list: Brute[] = [];
  let timer = 3;
  const tmp = new THREE.Vector3();
  const sys: MonsterSystem & GameModule = {
    catalog: [{ kind: 'brute', name: 'Brawler', description: 'Placeholder brawler.', tier: 1, minLevel: 1, maxLevel: 60, weaknesses: [], resistances: [], tags: ['ground'], xp: 20 }],
    ambientSpawning: !ctx.params.has('nomonsters'),
    spawn(kind, p, o: SpawnOpts) {
      const b = new Brute(kind, p, o.level, kind === 'boss' ? 3 : o.elite ? 1.4 : 1, kind === 'boss' ? 20 : o.elite ? 3 : 1, new Puppet(foe, hero.animations));
      if (kind === 'boss') b.tags.add('boss');
      b.group = o.group;
      ctx.scene.add(b.object); ctx.entities.add(b); list.push(b);
      return b;
    },
    spawnGroup(p, level, budget, o = {}) {
      return Array.from({ length: Math.max(1, Math.round(budget)) }, (_, i) => {
        const q = p.clone().add(new THREE.Vector3(Math.cos(i * 2.4) * 3, 0, Math.sin(i * 2.4) * 3));
        q.y = ctx.world.floorHeight(q.x, q.z, p.y + 3);
        return sys.spawn('brute', q, { level, ...o });
      });
    },
    spawnBoss(p, level) { const b = sys.spawn('boss', p, { level }); ctx.events.emit('boss:spawned', { entity: b }); return b; },
    alive: (g) => list.filter((b) => b.alive && (!g || b.group === g)),
    despawn(g) { for (const b of [...list]) if (!g || b.group === g) kill(b); },
    update(dt) {
      const pl = ctx.player;
      if (sys.ambientSpawning && ctx.game.state.phase === 'playing' && (timer -= dt) <= 0) {
        timer = 12;
        if (sys.alive().length < 3) {
          const f = new THREE.Vector3(-Math.sin(ctx.cam.yaw), 0, -Math.cos(ctx.cam.yaw));
          sys.spawnGroup(ctx.world.randomStreetPoint(pl.position.clone().addScaledVector(f, 30), 10), pl.level, 3);
        }
      }
      let attackers = list.filter((b) => b.wind > 0).length;
      for (const b of [...list]) {
        b.flashV = Math.max(0, b.flashV - dt * 8);
        for (const m of b.puppet.mats) m.emissive.setRGB(b.flashV * 0.25, b.flashV * 0.2, b.flashV * 0.16);
        const hs = Math.hypot(b.velocity.x, b.velocity.z);
        b.puppet.speed = hs;
        b.puppet.loco = !b.alive ? 'dead' : b.held ? 'fall' : hs > 0.8 ? 'run' : 'idle';
                if (b.position.distanceToSquared(ctx.camera.position) < 6400) b.puppet.update(dt);
        if (!b.alive) {
          b.dead += dt;
          if (b.dead > 3) b.position.y -= dt;
          if (b.dead > 5) { kill(b); continue; }
        }
        if (b.held) continue;
        tmp.subVectors(pl.position, b.position); tmp.y = 0;
        const d = tmp.length();
        if (d > 250) { kill(b); continue; }
        const grounded = b.position.y <= ctx.world.floorHeight(b.position.x, b.position.z, b.position.y + 1) + 0.05;
        if (b.alive && !isDisabled(b) && grounded && pl.alive) {
          tmp.normalize();
          b.object.rotation.y = Math.atan2(-tmp.x, -tmp.z);
          const reach = b.radius + pl.radius + 1.2;
          const want = d > reach && b.wind <= 0 && !b.statuses.has('root') ? 4.5 * speedFactor(b) : 0;
          const k = 1 - Math.exp(-6 * dt);
          b.velocity.x += (tmp.x * want - b.velocity.x) * k; b.velocity.z += (tmp.z * want - b.velocity.z) * k;
          b.cd -= dt;
          if (b.wind > 0) {
            b.wind -= dt;
            if (b.wind <= 0) {
              b.cd = 1.5 + Math.random();
              b.puppet.play('punchAlt', 0.5);
              if (d < reach + 0.8 && Math.abs(pl.position.y - b.position.y) < 3) ctx.combat.damage(pl, { amount: 6 * powerScale(b.level), type: 'physical', source: b, knockback: tmp.clone().multiplyScalar(5), tags: ['melee'] });
            }
          } else if (d < reach + 0.3 && b.cd <= 0 && attackers < 2) { b.wind = 0.6; attackers++; }
        } else if (grounded) { b.velocity.x *= 0.9; b.velocity.z *= 0.9; }
        for (const o of list) if (o !== b && o.alive) {
          const dx = b.position.x - o.position.x, dz = b.position.z - o.position.z, dd = Math.hypot(dx, dz), m = b.radius + o.radius;
          if (dd < m && dd > 0.01) { b.position.x += (dx / dd) * (m - dd) * 0.5; b.position.z += (dz / dd) * (m - dd) * 0.5; }
        }
        b.velocity.y -= 22 * dt;
        b.position.addScaledVector(b.velocity, dt);
        ctx.world.collide(tmp.copy(b.position).setY(b.position.y + 0.5), b.radius, b.height - 0.5);
        b.position.x = tmp.x; b.position.z = tmp.z;
        const f = ctx.world.floorHeight(b.position.x, b.position.z, b.position.y + 1);
        if (b.position.y < f && b.dead < 3) { b.position.y = f; b.velocity.y = 0; }
      }
    },
  };
  const kill = (b: Brute) => { list.splice(list.indexOf(b), 1); ctx.entities.remove(b); b.object.removeFromParent(); };
  return sys;
}

// ---------- Powers ----------
const SLOTS: SlotId[] = ['primary', 'secondary', 'slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6', 'synergy1', 'synergy2', 'utility'];

export function createStubPowers(ctx: GameContext, packs: PowerPack[]): PowerSystem & GameModule {
  const defs = new Map<PowerId, PowerDef>(packs.flatMap((p) => p.powers).map((d) => [d.id, d]));
  const synergies = packs.flatMap((p) => p.synergies ?? []);
  const owned: PowerId[] = [];
  const ranks = new Map<string, number>();
  const rts = new Map<string, { rt: PowerRuntime; tasks: Set<{ fn: (dt: number, t: number) => boolean | void; t: number }>; clean: (() => void)[] }>();
  const slots: (SlotState & { heldFor: number })[] = SLOTS.map((slot) => ({ slot, ability: null, cooldown: 0, cooldownMax: 0, active: false, usable: true, heldFor: 0 }));
  const baseLoco = { ...ctx.player.locomotion };

  const makeRt = (key: string, powerId: PowerId | 'synergy', invested: number) => {
    const tasks = new Set<{ fn: (dt: number, t: number) => boolean | void; t: number }>();
    const clean: (() => void)[] = [];
    const rt: PowerRuntime = {
      ctx, player: ctx.player, powerId, invested, mastery: Math.min(1, invested / 40), state: {},
      rank: (n) => ranks.get(n) ?? 0, has: (n) => (ranks.get(n) ?? 0) > 0,
      dmg: (b) => b * powerScale(ctx.player.level),
      run(fn) { const t = { fn, t: 0 }; tasks.add(t); return () => tasks.delete(t); },
      after(sec, fn) { return rt.run((_d, t) => { if (t >= sec) { fn(); return false; } }); },
      onDispose(fn) { clean.push(fn); },
    };
    rts.set(key, { rt, tasks, clean });
    return rt;
  };
  makeRt('base', 'synergy', 0);
  const rtFor = (a: AbilityDef) => (rts.get(a.powerId === 'base' ? 'base' : a.powerId === 'synergy' ? a.id : a.powerId) ?? rts.get('base')!).rt;
  const node = (id: string) => { for (const d of defs.values()) { const n = d.talents.find((t) => t.id === id); if (n) return { d, n }; } return null; };

  const rebuild = () => {
    for (const [k, r] of rts) if (k !== 'base') { r.clean.forEach((f) => f()); rts.delete(k); }
    Object.assign(ctx.player.locomotion, baseLoco);
    for (const id of owned) defs.get(id)!.install(makeRt(id, id, sys.invested(id)));
    for (const s of sys.activeSynergies()) s.install?.(makeRt(s.ability?.id ?? s.id, 'synergy', 20));
    const av = sys.unlockedAbilities();
    for (const s of slots) if (s.ability && !av.includes(s.ability)) { s.ability = null; s.active = false; }
    for (const a of av) {
      if (slots.some((s) => s.ability === a)) continue;
      const pref = slots.find((s) => s.slot === a.preferredSlot && !s.ability);
      const free = pref ?? slots.find((s) => !s.ability && (a.powerId === 'synergy' ? s.slot.startsWith('synergy') : s.slot.startsWith('slot')));
      if (free) free.ability = a;
    }
    ctx.events.emit('loadout:changed', {});
  };

  const sys: PowerSystem & GameModule = {
    defs, synergies,
    owned: () => [...owned],
    grant(id) { if (defs.has(id) && !owned.includes(id)) { owned.push(id); rebuild(); } },
    rank: (n) => ranks.get(n) ?? 0,
    invested: (id) => (defs.get(id)?.talents ?? []).reduce((s, t) => s + (ranks.get(t.id) ?? 0), 0),
    canLearn(id) {
      const f = node(id); if (!f || !owned.includes(f.d.id)) return false;
      return sys.rank(id) < f.n.maxRank && (f.n.requires ?? []).every((r) => sys.rank(r) > 0) && sys.invested(f.d.id) >= (f.n.requiresPoints ?? 0);
    },
    learn(id) {
      if (!sys.canLearn(id)) return false;
      ranks.set(id, sys.rank(id) + 1); rebuild();
      ctx.events.emit('talent:changed', { powerId: node(id)!.d.id, nodeId: id, rank: sys.rank(id) });
      return true;
    },
    respec() { ranks.clear(); rebuild(); },
    unlockedAbilities() {
      const out = [...ctx.kit.abilities];
      for (const id of owned) {
        const d = defs.get(id)!;
        const ids = new Set([d.baseAbility, ...d.talents.filter((t) => sys.rank(t.id) > 0).map((t) => t.grants)]);
        out.push(...d.abilities.filter((a) => ids.has(a.id)));
      }
      for (const s of sys.activeSynergies()) if (s.ability) out.push(s.ability);
      return out;
    },
    activeSynergies: () => synergies.filter((s) => s.powers.every((p) => owned.includes(p) && sys.invested(p) >= (s.requiresPoints ?? 5))),
    slots: () => slots,
    equip(slot, id) { const s = slots.find((x) => x.slot === slot); if (s) { s.ability = sys.unlockedAbilities().find((a) => a.id === id) ?? null; s.active = false; } },
    runtime: (id) => rts.get(id)?.rt ?? null,
    update(dt) {
      for (const r of rts.values()) for (const t of [...r.tasks]) { t.t += dt; if (t.fn(dt, t.t) === false) r.tasks.delete(t); }
      const inp = ctx.input;
      for (const s of slots) {
        s.cooldown = Math.max(0, s.cooldown - dt);
        const a = s.ability;
        if (!a) continue;
        const rt = rtFor(a);
        s.usable = s.cooldown <= 0 && ctx.player.energy >= a.energy;
        const stop = () => { s.active = false; a.release?.(ctx, rt, s.heldFor); s.cooldown = s.cooldownMax = a.cooldown; };
        if (s.active) {
          s.heldFor += dt;
          a.sustain?.(ctx, rt, dt, s.heldFor);
          if (!ctx.player.alive || (a.kind === 'toggle' ? inp.pressed(s.slot) : !inp.down(s.slot))) stop();
        } else if (inp.pressed(s.slot) && s.usable && ctx.player.alive && ctx.player.controlEnabled) {
          if (a.activate(ctx, rt) === false) continue;
          ctx.player.spendEnergy(a.energy);
          if (a.anim) ctx.player.avatar.play(a.anim, { hold: a.kind === 'hold' });
          if (a.powerId !== 'base') ctx.events.emit('ability:cast', { abilityId: a.id, powerId: a.powerId, point: ctx.player.position.clone() });
          if (a.kind === 'instant') s.cooldown = s.cooldownMax = a.cooldown;
          else { s.active = true; s.heldFor = 0; }
        }
      }
    },
  };
  rebuild();
  return sys;
}

// ---------- Game ----------
export function createStubGame(ctx: GameContext): GameSystem & GameModule {
  const need = (l: number) => Math.round(100 * Math.pow(1.12, l - 1));
  const state: GameState = { phase: 'boot', level: 1, xp: 0, xpToNext: need(1), talentPoints: 1, pendingPicks: 0, cityHealth: 1, kills: 0, objectives: [], stats: {} };
  const setLevel = (l: number) => {
    state.level = Math.min(MAX_LEVEL, Math.max(1, l)); state.xpToNext = need(state.level);
    (ctx.player as any).setLevel?.(state.level);
  };
  let started = false, deadT = 0;
  const sys: GameSystem & GameModule = {
    state,
    addXp(n, reason) {
      state.xp += n; ctx.events.emit('xp:gained', { amount: n, reason });
      while (state.xp >= state.xpToNext && state.level < MAX_LEVEL) {
        state.xp -= state.xpToNext; setLevel(state.level + 1); state.talentPoints++;
        ctx.player.heal(ctx.player.maxHealth);
        ctx.events.emit('level:up', { level: state.level });
        if ((POWER_PICK_LEVELS as readonly number[]).includes(state.level)) autoPick();
      }
    },
    setPhase(p: GamePhase) { state.phase = p; ctx.events.emit('game:phase', { phase: p }); },
    offerPowers: () => [...ctx.powers.defs.keys()].filter((k) => !ctx.powers.owned().includes(k)).sort(() => ctx.rand() - 0.5).slice(0, 4),
    choosePower(id) { ctx.powers.grant(id); ctx.events.emit('power:chosen', { powerId: id }); },
    save() { try { localStorage.setItem('coh.stub', JSON.stringify({ level: state.level, xp: state.xp })); } catch { /* ignore */ } },
    load() { return false; },
    update(dt) {
      if (!started) {
        started = true;
        setLevel(Number(ctx.params.get('level')) || 1);
        state.talentPoints = state.level;
        sys.setPhase('playing');
        ctx.player.avatar.setForm('hero');
        const want = (ctx.params.get('powers') ?? '').split(',').filter((p) => ctx.powers.defs.has(p as PowerId)) as PowerId[];
        if (want.length) {
          want.slice(0, 3).forEach((p) => sys.choosePower(p));
          const per = Math.floor(state.level / want.length);
          for (const p of want) {
            const nodes = [...ctx.powers.defs.get(p)!.talents].sort((a, b) => a.tier - b.tier);
            for (let pass = 0; pass < 4; pass++) for (const n of nodes) if (ctx.powers.invested(p) < per) ctx.powers.learn(n.id);
          }
        } else autoPick();
      }
      if (ctx.input.pressed('pause')) sys.setPhase(state.phase === 'paused' ? 'playing' : 'paused');
      if (!ctx.player.alive && (deadT += dt) > 3) { deadT = 0; (ctx.player as any).respawn?.(); }
    },
  };
  const autoPick = () => { const o = sys.offerPowers(); if (o.length && ctx.powers.owned().length < 3) sys.choosePower(o[0]); };
  ctx.events.on('entity:killed', ({ target }) => { if (target.team === 'monster') { state.kills++; sys.addXp(Math.round(35 * Math.pow(1.1, target.level - 1)), 'kill'); } });
  return sys;
}

// ---------- UI ----------
export function createStubUI(ctx: GameContext): GameModule {
  const el = document.createElement('div');
  el.innerHTML = `<style>
  .sh{position:absolute;inset:0;pointer-events:none;font:600 13px system-ui,sans-serif;color:#fff;text-shadow:0 1px 3px #000}
  .sh .st{position:absolute;left:24px;bottom:24px;width:260px;padding:12px 14px;background:rgba(10,14,20,.6);border-radius:8px}
  .sh .bar{height:8px;background:rgba(255,255,255,.15);margin-top:6px;border-radius:4px;overflow:hidden}.sh .bar i{display:block;height:100%}
  .sh .x{position:absolute;left:50%;top:50%;width:6px;height:6px;margin:-3px;border-radius:50%;background:rgba(255,255,255,.8);box-shadow:0 0 0 2px rgba(0,0,0,.3)}
  .sh .hb{position:absolute;bottom:24px;left:50%;transform:translateX(-50%);display:flex;gap:6px}
  .sh .hb div{width:52px;height:52px;background:rgba(10,14,20,.6);border:1px solid rgba(255,255,255,.2);border-radius:8px;position:relative;display:grid;place-items:center}
  .sh .hb svg,.sh .hb img{width:28px;height:28px}.sh .hb b{position:absolute;top:2px;left:5px;font-size:10px;opacity:.7}
  .sh .hint{position:absolute;right:24px;bottom:24px;padding:10px 14px;background:rgba(10,14,20,.6);border-radius:8px;font-weight:500;line-height:1.6;opacity:.85}
  .sh .msg{position:absolute;top:18%;width:100%;text-align:center;font-size:26px;letter-spacing:.08em;transition:opacity .4s}
  </style><div class="sh"><div class="x"></div><div class="st"><span class="lv"></span><div class="bar"><i class="hp" style="background:#e5484d"></i></div><div class="bar"><i class="en" style="background:#3e9bff"></i></div><div class="bar" style="height:4px"><i class="xp" style="background:#f5c542"></i></div></div><div class="hb"></div><div class="msg"></div>
  <div class="hint">Click to play · WASD move · Shift sprint · Space jump<br>Ctrl/Alt/V dodge · LMB attack · RMB/F grab &amp; throw</div></div>`;
  ctx.uiRoot.appendChild(el);
  const $ = (s: string) => el.querySelector(s) as HTMLElement;
  let msgT = 0, sig = '', acc = 1;
  const say = (t: string) => { $('.msg').textContent = t; $('.msg').style.opacity = '1'; msgT = 2.5; };
  ctx.events.on('notify', (e) => say(e.text));
  ctx.events.on('level:up', (e) => say(`LEVEL ${e.level}`));
  ctx.events.on('player:died', () => say('DEFEATED'));
  const label: Record<string, string> = { primary: 'LMB', secondary: 'RMB', synergy1: 'Q', synergy2: 'E', utility: 'R' };
  return {
    update(dt) {
      if (msgT > 0 && (msgT -= dt) <= 0) $('.msg').style.opacity = '0';
      if ((acc += dt) < 0.1) return;
      acc = 0;
      const p = ctx.player, g = ctx.game.state;
      $('.lv').textContent = `Level ${g.level}  ·  ${Math.ceil(p.health)} / ${Math.round(p.maxHealth)}`;
      $('.hp').style.width = `${(p.health / p.maxHealth) * 100}%`;
      $('.en').style.width = `${(p.energy / p.maxEnergy) * 100}%`;
      $('.xp').style.width = `${(g.xp / g.xpToNext) * 100}%`;
      $('.hint').style.display = (ctx.input as any).locked || ctx.time > 40 ? 'none' : '';
      const sl = ctx.powers.slots().filter((s) => s.ability);
      const k = sl.map((s) => s.slot + s.ability!.id).join();
      if (k !== sig) {
        sig = k;
        $('.hb').innerHTML = sl.map((s) => `<div title=""><b>${label[s.slot] ?? s.slot.slice(-1)}</b>${s.ability!.icon.startsWith('data:') ? `<img src="${s.ability!.icon}">` : s.ability!.icon}</div>`).join('');
      }
    },
  };
}
