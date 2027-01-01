import * as THREE from 'three';
import { powerScale, TREE_COST, type Entity, type PowerDef, type PowerId } from '@/contracts';
import { pack, procs } from '../../src/powers/b/index';
import type { Sim } from './sim';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export function installTests(sim: Sim, g: any) {
  const { ctx, player } = sim;
  const adv = (s: number) => { for (let i = 0; i < Math.ceil(s * 20); i++) sim.step(0.05); };
  const mobs = (n = 6, at = V(0, 0, 0), hp = 30, spread = 3) => Array.from({ length: n }, (_, i) => sim.spawn('grunt', at.clone().add(V(Math.cos(i * 2.4) * spread * (0.4 + (i % 3) * 0.3), 0, Math.sin(i * 2.4) * spread * (0.4 + (i % 3) * 0.3))), { hp }));
  const home = () => { player.teleport(V(0, 0, 10)); player.onGround = true; player.statuses.clear(); player.health = player.maxHealth; };
  const aim = (p: THREE.Vector3) => { sim.camState.aim = p.clone(); };
  const hurt = (src: Entity, frac: number, tags = ['melee']) => { player.statuses.delete('shield'); ctx.combat.damage(player, { amount: player.maxHealth * frac, type: 'physical', source: src, tags }); player.health = player.maxHealth; };
  const fresh = () => { sim.clearMobs(); home(); sim.populate(); adv(0.1); };
  const kitOf = (id: PowerId) => ctx.powers.runtime(id)!.state['powersB.kit'];

  function validate(d: PowerDef) {
    const err: string[] = [];
    const cost = d.talents.reduce((s, t) => s + t.maxRank, 0);
    if (cost !== TREE_COST) err.push(`cost ${cost}`);
    if (d.talents.length < 30) err.push('too few nodes');
    if (d.abilities.length < 3 || d.abilities.length > 5) err.push(`actives ${d.abilities.length}`);
    const ids = new Set(d.talents.map((t) => t.id)); if (ids.size !== d.talents.length) err.push('duplicate ids');
    // Every node must be learnable in some order.
    const got = new Set<string>(); let moved = true;
    while (moved) { moved = false; for (const t of d.talents) if (!got.has(t.id) && (t.requires ?? []).every((r) => got.has(r)) && got.size >= (t.requiresPoints ?? 0)) { got.add(t.id); moved = true; } }
    if (got.size !== ids.size) err.push('unreachable nodes');
    for (const t of d.talents) if (t.grants && !d.abilities.some((a) => a.id === t.grants)) err.push('bad grant ' + t.id);
    if (!d.baseAbility && !d.perk) err.push('no perk');
    const kinds = ['melee', 'throw', 'jump', 'dodge', 'sprint', 'defense', 'passive', ...d.abilities.map((a) => a.id)];
    for (const t of d.talents) if (!t.grants && !kinds.includes(t.enhances ?? '')) err.push('bad enhances ' + t.id);
    return err;
  }

  function melee(n: number) { for (let i = 0; i < n; i++) { ctx.kit.perform('melee'); adv(0.25); } }
  function grabThrow(target: THREE.Vector3, hold = 0.8, at?: THREE.Vector3) {
    aim(target); ctx.kit.perform('grabOrThrow'); adv(hold);
    if (at) aim(at); ctx.kit.perform('grabOrThrow'); adv(2.5);
  }

  function gauntlet(d: PowerDef) {
    const k = kitOf(d.id);
    const clearCd = () => (k as any).cds.clear();
    // melee strings
    fresh(); let m = mobs(6, V(0, 0, 7.5), 200, 2); aim(V(0, 1, 7));
    for (let r = 0; r < 4; r++) { m.forEach((e, i) => e.position.set((i % 3 - 1) * 1.2, 0, 8.5 - Math.floor(i / 3))); clearCd(); melee(4); adv(1.5); home(); m.forEach((e, i) => { if (!e.held) e.position.set((i % 3 - 1) * 1.2, 0, 8.5); }); }
    // sprint attack on a far target
    fresh(); clearCd(); m = mobs(3, V(0, 0, -12), 100); aim(V(0, 1, -12));
    sim.press('sprint'); ctx.input.move.y = 1; adv(0.4); ctx.kit.perform('melee'); adv(0.2); sim.release('sprint'); adv(1.5); ctx.input.move.y = 0;
    // sprint
    sim.press('sprint'); ctx.input.move.y = 1; adv(1.2); sim.release('sprint'); ctx.input.move.y = 0;
    // fliers
    fresh(); clearCd(); const f = sim.spawn('flyer', V(0, 12, -5), { hp: 50 }); aim(f.position); melee(1); adv(1);
    // jump, hover, air attack, dive
    fresh(); clearCd(); m = mobs(4, V(0, 0, 6), 100); aim(V(0, 1, 6));
    sim.press('jump'); adv(0.1); sim.release('jump'); adv(0.1); sim.press('jump'); adv(1.5);
    ctx.kit.perform('melee'); adv(1); sim.release('jump'); adv(0.5);
    home(); player.teleport(V(0, 15, 10)); player.onGround = false; adv(0.4); sim.press('jump'); adv(0.5); sim.release('jump'); sim.press('descend'); adv(1.5); sim.release('descend'); adv(1);
    // dodge
    fresh(); clearCd(); m = mobs(5, V(0, 0, 6), 100); aim(V(0, 1, 6)); ctx.kit.perform('dodge'); adv(2.5);
    // defence
    fresh(); clearCd(); m = mobs(1, V(0, 0, -10), 100, 0.1); adv(1.6);
    hurt(m[0], 0.03, ['projectile']); adv(0.6); hurt(m[0], 0.03, ['projectile']); adv(0.6);
    const near = sim.spawn('grunt', V(1, 0, 9), { hp: 100 }); hurt(near, 0.06); adv(0.5); hurt(near, 0.1); adv(0.5); hurt(near, 0.1); adv(6);
    mobs(3, V(0, 0, 9), 50, 1.5); adv(1.5);
    // grab and throw props, then enemies
    fresh(); clearCd(); m = mobs(6, V(0, 0, -8), 200);
    const prop = sim.props.find((p) => p.kind === 'car' && p.position.z < 5)!;
    aim(prop.position); ctx.kit.perform('grabOrThrow'); adv(1);
    hurt(m[0], 0.02); clearCd(); aim(V(0, 1, -8)); ctx.kit.perform('melee'); adv(0.8);
    ctx.kit.perform('grabOrThrow'); adv(3);
    fresh(); clearCd();
    for (const p of [...sim.props]) ctx.props.remove(p);
    m = mobs(4, V(0, 0, 0), 300);
    aim(m[0].position.clone().add(V(0, 1, 0))); ctx.kit.perform('grabOrThrow'); adv(1.2);
    aim(m[2].position.clone().add(V(0, 1, 0))); ctx.kit.perform('grabOrThrow'); adv(4);
    // empty grab
    fresh(); clearCd(); for (const p of [...sim.props]) ctx.props.remove(p);
    grabThrow(V(0, 0, 0), 0.8, V(0, 0, -10));
    // actives
    const results: Record<string, any> = {};
    for (const a of d.abilities) {
      for (let r = 0; r < (a.id.endsWith('repulse') ? 3 : 1); r++) {
        fresh(); clearCd(); m = mobs(8, V(0, 0, a.id.endsWith('inversion') || a.id.endsWith('storm') ? 4 : -6), 400, 4);
        mobs(2, V(7, 0, -4), 400, 1);
        const weak = sim.spawn('grunt', V(0.5, 0, -6), { hp: 400 }); weak.health = weak.maxHealth * 0.1;
        sim.spawn('flyer', V(1, 15, -6), { hp: 100 });
        aim(V(0, 0, a.cooldown >= 60 ? -20 : -6)); if (a.cooldown >= 60) mobs(6, V(0, 0, -20), 400, 6);
        const d0 = sim.stats.damage, i0 = sim.stats.impacts;
        const ok = sim.cast(a.id); adv(1);
        hurt(m[0], 0.03, ['projectile']);
        if (a.id.endsWith('storm')) { ctx.kit.perform('melee'); }
        adv(a.cooldown >= 60 ? 10 : 7);
        results[a.id] = { ok, dmg: Math.round((sim.stats.damage - d0) / powerScale(player.level)), impacts: sim.stats.impacts - i0 };
      }
    }
    return results;
  }

  g.testAll = (only?: string) => {
    const out: any = {};
    for (const d of pack.powers) {
      if (only && only !== d.id) continue;
      procs.clear(); sim.reset(); sim.loadout([d.id], 40, 50);
      let res: any, error = '';
      try { res = gauntlet(d); } catch (e: any) { error = e.stack; }
      let missing = d.talents.filter((t) => !procs.has(t.grants ?? t.id)).map((t) => t.id);
      // Talents superseded by a deeper one in the same slot are exercised on their own.
      for (const id of missing) { sim.reset(); sim.loadout([d.id], [id], 30); try { gauntlet({ ...d, abilities: [] }); } catch (e: any) { error += e.stack; } }
      missing = missing.filter((id) => !procs.has(id));
      // low mastery pass
      try { sim.reset(); sim.loadout([d.id], 0, 1); mobs(3, V(0, 0, 8)); aim(V(0, 1, 8)); melee(4); for (const t of d.talents.filter((t) => t.grants)) { sim.loadout([d.id], [t.id], 10); fresh(); mobs(4, V(0, 0, 0)); aim(V(0, 0, 0)); sim.cast(t.grants!); adv(9); } } catch (e: any) { error += e.stack; }
      sim.loadout([], 0); adv(20);
      const stuck = sim.ents.filter((e) => e.held).length + sim.props.filter((p) => p.held).length;
      out[d.id] = { invalid: validate(d), error, missing, res, stuck, leak: sim.fx.stats };
    }
    if (!only || only === 'syn') {
      out.syn = {};
      for (const s of pack.synergies) {
        procs.clear(); sim.reset();
        const mine = s.powers.filter((p) => ctx.powers.defs.has(p));
        sim.loadout(mine, 12, 40, s.powers.filter((p) => !mine.includes(p)));
        const m = mobs(8, V(0, 0, -8), 500, 5); mobs(4, V(0, 0, 4), 500, 3); mobs(4, V(0, 0, -20), 500, 5);
        aim(m[0].position); const d0 = sim.stats.damage; let ok: any = true, error = '';
        try {
          if (s.ability) { ok = sim.cast(s.ability.id); adv(11); }
          else { const p = sim.props.find((q) => q.kind === 'bin')!; grabThrow(p.position, 0.6, m[0].position); ok = [...procs.keys()].some((x) => x.includes('syn_')); }
        } catch (e: any) { error = e.stack; }
        out.syn[s.id] = { ok, error, dmg: Math.round((sim.stats.damage - d0) / powerScale(40)) };
      }
      sim.reset(); sim.loadout([], 0);
      for (const d of pack.powers) { const stop = d.preview!(ctx, V()); adv(4); stop(); adv(8); out['preview.' + d.id] = sim.fx.stats; }
    }
    return out;
  };
}
