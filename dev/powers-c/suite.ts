import * as THREE from 'three';
import type { AbilityDef, BaseMove, DamageType, PowerDef, PowerPack, TalentNode } from '@/contracts';
import { kitOf, procLog, type K } from '@/powers/c/core/kit';
import { hub } from '@/powers/c/core/world';
import { stepPackC } from '@/powers/c';
import type { Dummy, Sim } from './sim';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/** Exercises every ability, talent and synergy against the stub runtime. */
export function runSuite(s: Sim, pack: PowerPack, errors: string[], filter?: string) {
  const { ctx, player } = s, h = hub(ctx);
  const fails: string[] = [], passed: string[] = [];
  const check = (ok: unknown, msg: string) => { if (!ok) fails.push(msg); };
  const run = (t: number) => { for (let i = 0; i < Math.ceil(t * 20); i++) s.step(0.05); };
  const want = (id: string) => !filter || id.includes(filter);
  s.cfg.ai = false; s.cfg.respawn = false; s.cfg.god = false;

  const reset = (at = V(0, 0, 10)) => {
    s.keys.clear(); ctx.input.move.x = ctx.input.move.y = 0; ctx.cam.yaw = 0;
    s.loadout([], 0); s.resetWorld(); h.reset(); s.clearDummies();
    player.teleport(at); player.yaw = 0; s.aim.e = s.aim.p = null; s.step(0.05);
  };
  const ab = (id: string) => s.unlocked().find((a) => a.id === id)!;
  const cast = (a: AbilityDef | string, hold = 1.5) => {
    const d = typeof a === 'string' ? ab(a) : a;
    if (!d) { fails.push(`missing ability ${a}`); return false; }
    const ok = s.cast(d, true);
    if (d.kind !== 'instant') { run(hold); s.release(d); }
    return ok;
  };
  const move = (m: BaseMove, targets: Dummy[] = []) => s.doMove(m, { targets, dir: V(0, 0, -1) }, 8);
  const hurt = (frac: number, src?: Dummy, type: DamageType = 'physical', tags = ['melee']) => ctx.combat.damage(player, { amount: player.maxHealth * frac, type, source: src, tags });
  const kill = (e: Dummy) => ctx.combat.damage(e, { amount: e.maxHealth * 10, type: 'fire', source: player, powerId: 'fire', abilityId: 'fire.bolt' });
  const hit = (e: Dummy, type: DamageType) => ctx.combat.damage(e, { amount: 1, type, source: player });

  // ----- structure -----
  for (const d of pack.powers) {
    const ids = new Set(d.talents.map((t) => t.id)), abs = new Set(d.abilities.map((a) => a.id));
    check(ids.size === d.talents.length && ids.size >= 30, `${d.id}: node count`);
    check(d.talents.reduce((n, t) => n + t.maxRank, 0) === 40, `${d.id}: tree cost`);
    check(d.abilities.length >= 3 && d.abilities.length <= 5, `${d.id}: active count`);
    check(d.baseAbility ? abs.has(d.baseAbility) : !!d.perk, `${d.id}: base ability or perk`);
    for (const a of d.abilities) {
      check(a.id === d.baseAbility || d.talents.some((t) => t.grants === a.id), `${a.id}: unreachable`);
      if (a.kind === 'hold' || a.kind === 'charge') check(a.maxDuration, `${a.id}: maxDuration`);
    }
    for (const t of d.talents) {
      for (const r of t.requires ?? []) check(ids.has(r), `${t.id}: bad prereq`);
      check(t.grants ? abs.has(t.grants) : t.enhances && (abs.has(t.enhances) || /^(melee|throw|jump|dodge|sprint|defense|passive)$/.test(t.enhances)), `${t.id}: enhances`);
    }
  }
  for (const y of pack.synergies) check(pack.powers.some((p) => p.id === y.powers[0]), `${y.id}: not owned`);

  // ----- abilities -----
  const dmgOf: Record<string, number> = {};
  for (const d of pack.powers) for (const a of d.abilities) {
    if (!want(a.id)) continue;
    reset(); s.loadout([d.id], d.talents.filter((t) => t.grants).map((t) => t.id), 10);
    const e = s.spawnDummy(0, 0, { hp: 100 }); s.spawnDummy(2, -1, { hp: 100 }); s.aim.e = e;
    const d0 = s.stats.damage, i0 = s.stats.impacts;
    check(cast(a, 2), `${a.id}: cast refused`); run(6);
    dmgOf[a.id] = Math.round(s.stats.damage - d0);
    check(dmgOf[a.id] > 0, `${a.id}: no damage`); check(s.stats.impacts > i0, `${a.id}: no destruction`);
    if (a.kind === 'hold') { s.cast(a, true); run((a.maxDuration ?? 20) + 0.2); check(!s.active.has(a.id), `${a.id}: hold never ended`); }
    passed.push(a.id);
  }

  // ----- talents, each in isolation with its prerequisites -----
  const chain = (d: PowerDef, t: TalentNode): string[] => [t.id, ...(t.requires ?? []).flatMap((r) => chain(d, d.talents.find((x) => x.id === r)!))];
  const scenario = (k: K) => {
    const e = s.spawnDummy(0, 8, { hp: 500 }), f = s.spawnDummy(3, -2, { hp: 500 }); s.spawnDummy(-6, -6, { hp: 500 }); s.spawnDummy(8, -12, { hp: 500 });
    s.aim.e = f;
    for (let i = 0; i < 8; i++) { cast('fire.bolt'); run(0.5); }
    for (const a of s.unlocked()) if (a.powerId === 'fire' && a.id !== 'fire.bolt') { cast(a, 2); run(1); }
    s.aim.e = e;
    for (const m of ['punch', 'punch', 'kick', 'finisher', 'sprintAttack'] as BaseMove[]) { move(m, [e]); run(0.4); }
    for (let i = 0; i < 8; i++) { move('punch', [e]); run(0.1); }
    s.addProp('crate', 1, 10, 1, undefined, 0.4);
    ctx.kit.perform('grabOrThrow'); run(0.6); s.aim.e = f; ctx.kit.perform('grabOrThrow'); run(1.5);
    s.pressed.add('jump'); run(0.3); s.pressed.add('jump'); s.keys.add('jump'); player.position.y += 6; run(1.2);
    move('airAttack'); run(1); s.keys.delete('jump'); run(1);
    ctx.kit.perform('dodge'); run(0.6);
    s.keys.add('sprint'); ctx.input.move.y = 1; run(1); s.keys.delete('sprint'); ctx.input.move.y = 0;
    player.teleport(V(0, 0, 10)); run(0.2);
    h.ignite(V(0, 0, 10), 3, 5); run(1);
    f.addStatus({ id: 'chill', duration: 5, magnitude: 0.3 }); k.dmg(f, 5, { proc: false, ab: 'fire.bolt' });
    h.freeze(V(-10, 0, 10), 3, 5); h.ignite(V(-10, 0, 10), 3, 5);
    for (let i = 0; i < 12; i++) h.ignite(V(-30 + (i % 4) * 3, 0, -10 + ((i / 4) | 0) * 3), 1, 8);
    const car = s.props.find((p) => p.kind === 'car')!; const c = s.spawnDummy(car.position.x + 3, car.position.z, { hp: 500 });
    k.dmg(c, 5, { proc: false, ab: 'fire.bolt' });
    for (let i = 0; i < 6; i++) { hurt(0.03, e); run(0.1); }
    hurt(0.05, e, 'fire');
    const v = s.spawnDummy(5, 5, { hp: 1 }); k.afflict(v); kill(v); run(0.5);
    player.health = player.maxHealth * 0.4; hurt(0.1, e); run(0.5);
    hurt(2, e); run(8);
  };
  for (const d of pack.powers) for (const t of d.talents) {
    if (t.grants || !want(t.id)) continue;
    reset(); delete procLog[t.id];
    s.loadout([d.id], [...chain(d, t), ...d.talents.filter((x) => x.grants).map((x) => x.id)], 20);
    const n0 = errors.length;
    scenario(kitOf(ctx, d.id)!);
    check(procLog[t.id] > 0, `${t.id}: never fired`); check(errors.length === n0, `${t.id}: ${errors[n0]}`);
    if (procLog[t.id] > 0) passed.push(t.id);
  }

  // ----- synergies -----
  for (const y of pack.synergies) {
    if (!want(y.id)) continue;
    reset(V(0, 0, 20)); delete procLog[y.id];
    s.loadout(y.powers, 12, 30);
    const foes = [[0, 5], [4, 0], [-4, -5], [0, -15], [3, -25]].map(([x, z]) => s.spawnDummy(x, z, { hp: 500 }));
    s.aim.e = foes[1];
    const d0 = s.stats.damage, i0 = s.stats.impacts;
    check(cast(y.ability!), `${y.id}: cast refused`); run(0.8); hurt(0.05, foes[0], 'energy', ['projectile']); run(12);
    dmgOf[y.id] = Math.round(s.stats.damage - d0);
    check(dmgOf[y.id] > 0 && s.stats.impacts > i0, `${y.id}: no effect`);
    delete procLog[y.id];
    player.teleport(V(0, 0, 20)); run(0.2);
    const e = s.spawnDummy(0, 12, { hp: 500 });
    for (const t of ['cold', 'fire', 'electric'] as DamageType[]) { hit(e, t); run(0.1); }
    s.addProp('crate', 1, 20, 1, undefined, 0.4); s.aim.e = e; ctx.kit.perform('grabOrThrow'); run(0.4); ctx.kit.perform('grabOrThrow'); run(1.5);
    player.flying = true; player.position.y = 10; player.onGround = false;
    const off = player.addOverride({ id: 't', priority: 100, update: (dt, p) => { p.velocity.set(0, 0, -30); p.moveAndCollide(dt); return true; } });
    run(1.2); off(); player.flying = false; run(2);
    check(procLog[y.id] > 0, `${y.id}: passive never fired`);
    passed.push(y.id);
  }

  // ----- everything at once, then teardown -----
  if (!filter) {
    reset(); s.cfg.ai = true; s.cfg.god = true;
    s.loadout(['fire', 'ice', 'lightning'], 'all', 60); s.defaultDummies();
    for (const a of s.unlocked()) { cast(a, 1); run(0.5); }
    run(12);
    s.cfg.ai = false; s.cfg.god = false;
    const before = h.fx.root.children.length;
    s.loadout([], 0); run(1);
    check(h.drivers.length === 0 && h.fx.drawers.size === 0, 'teardown leaked');
    check(!h.mods.carBombs && !h.mods.burnAny && !h.mods.noQuench, 'world mods leaked');
    check(h.fx.root.children.length <= before, 'objects leaked');
    for (const d of pack.powers) { const off = d.preview!(ctx, V(0, 0, 0)); for (let i = 0; i < 200; i++) stepPackC(ctx, 0.05); off(); }
  }
  for (const k of Object.keys(procLog)) if (k.startsWith('!error')) fails.push(k);
  reset(); s.cfg.respawn = true;
  return { passed: passed.length, fails, damage: dmgOf, refunds: s.stats.refunds, world: h.stats };
}
