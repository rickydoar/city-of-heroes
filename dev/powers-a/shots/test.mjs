// Exercises every ability, talent and synergy. Usage: node dev/powers-a/capture.mjs dev/powers-a/shots/test.mjs 320 200 'manual&q=low'
export default async ({ ev, logs }) => {
  const res = await ev(`(async () => {
    const g = __game, s = g.sim, V = g.V, P = s.player;
    
    s.loadout({ strength: 0 }); const sh = s.rts.get('strength').state.powersA.sh, fails = [], run = (t) => g.run(t, 1 / 20);
    const tap = (a, t = 0.05) => { s.press(a); run(t); s.release(a); run(0.05); };
    const kit = (id) => s.rts.get(id).state.powersA;
    const hurt = (src, amt, tags) => s.ctx.combat.damage(P, { amount: amt * P.maxHealth, type: 'physical', source: src, tags });
    const foe = (x, y, z, o) => s.spawnDummy(V(x, y, z), { hp: 1e6, ...o });
    const fresh = (spec) => { s.resetWorld(); s.clearDummies(); s.loadout(spec, 40); run(0.1); };
    const fly = (h = 6) => { kit('flight').s.flight.takeoff(); run(0.5); P.position.y = h; P.velocity.set(0, 0, 0); };
    const boost = (t, h = 5) => { fly(h); s.camState.pitch = 0; s.press('forward'); s.press('sprint'); run(t); };
    const stop = () => { s.release('forward'); s.release('sprint'); run(0.2); };
    const near = () => foe(P.position.x, P.position.y, P.position.z - 2);
    const kill = () => { const e = foe(P.position.x + 3, 0, P.position.z); s.ctx.combat.damage(e, { amount: 1e9, type: 'physical', source: P }); run(0.1); };
    const leap = (hold = 0.1) => { tap('jump', hold); run(4); };
    const toss = () => { s.grabOrThrow(); run(0.1); s.camState.aimAt = V(0, 1, -15); s.grabOrThrow(); run(2); };

    // ---- scenarios per talent ----
    const S = {
      melee: (m = 'punch', n = 1) => { for (let i = 0; i < n; i++) { s.clearDummies(); near(); s.melee(m); run(0.3); } run(1); },
      cast: (id, t = 3) => { foe(0, 0, -6); foe(2, 0, -10); s.camState.aimAt = V(0, 1, -6); s.cast(id, true); run(t); },
    };
    const sc = {
      'strength.haymaker': () => S.melee('finisher'), 'strength.uppercut': () => S.melee('kick'), 'strength.airJuggle': () => S.melee('airAttack'),
      'strength.lunge': () => { foe(0, 0, -12); s.camState.aimAt = V(0, 1, -12); s.melee('punch'); run(1); },
      'strength.comboQuake': () => S.melee('finisher'), 'strength.concussion': () => S.cast('strength.clap'), 'strength.bodySlam': () => S.melee('punch', 6),
      'strength.onePunch': () => S.melee('finisher'),
      'strength.ripSlab': () => { toss(); if (!s.stats.launched) fails.push('no slab thrown'); },
      'strength.bowling': () => { foe(0, 0, -15); toss(); }, 'strength.shatter': () => toss(),
      'strength.catch': () => { hurt(foe(0, 0, -20), 0.05, ['projectile']); run(1); },
      'strength.punt': () => { P.position.set(-5, 0, -3); s.melee('punch'); run(1); },
      'strength.clubSwing': () => { s.grabOrThrow(); run(0.1); foe(0, 0, -4); s.camState.aimAt = V(0, 1, -15); s.grabOrThrow(); run(1); },
      'strength.blockToss': () => { s.grabOrThrow(); run(1); s.camState.aimAt = V(0, 0, -30); s.grabOrThrow(); run(3); if (s.stats.maxPower < 100) fails.push('block did not land'); },
      'strength.leap': () => leap(), 'strength.craterMaker': () => leap(), 'strength.launchpad': () => leap(), 'strength.plunge': () => { s.camState.aimAt = V(0, 0, -40); leap(0.8); },
      'strength.wallKick': () => { P.position.set(0, 0, -78); s.press('forward'); tap('jump', 0.2); run(0.3); s.press('jump'); run(0.6); s.release('jump'); s.release('forward'); run(3); },
      'strength.doubleHammer': () => S.cast('strength.slam'), 'strength.faultline': () => S.cast('strength.slam'), 'strength.shrapnel': () => S.cast('strength.slam'), 'strength.blockBreaker': () => S.cast('strength.slam', 4),
      'strength.ironSkin': () => { hurt(near(), 0.05, ['melee']); run(0.2); },
      'strength.lastStand': () => { hurt(near(), 0.8, ['melee']); run(0.2); },
      'strength.bulldozer': () => S.cast('strength.charge'), 'strength.plow': () => S.cast('strength.charge'), 'strength.unstoppable': () => S.cast('strength.charge'),
      'strength.pressOn': () => { kill(); foe(0, 0, -15); s.melee('punch'); run(1); },
      'strength.shoulderCheck': () => { tap('dodge'); run(0.5); },
      'strength.grounder': () => { hurt(foe(0, 15, -20, { fly: true }), 0.05, ['projectile']); run(1); },

      'flight.ram': () => { foe(0, 4, -40, { fly: true }); boost(1.5); stop(); }, 'flight.burstStart': () => { boost(0.5); stop(); },
      'flight.barrelRoll': () => { fly(); tap('dodge'); run(0.5); }, 'flight.supersonic': () => { boost(2.5, 20); stop(); },
      'flight.wake': () => { boost(1); stop(); }, 'flight.lowPass': () => { boost(1.2, 3); stop(); },
      'flight.drill': () => { P.position.set(0, 0, -40); boost(1.5, 5); stop(); }, 'flight.airBrake': () => { boost(1.5); stop(); },
      'flight.boomCarpet': () => { boost(3, 20); stop(); },
      'flight.chainStrike': () => { fly(); near(); foe(8, 6, -8); s.melee('punch'); run(1); },
      'flight.clothesline': () => S.cast('flight.flyby'), 'flight.returnPass': () => S.cast('flight.flyby'), 'flight.dragAlong': () => S.cast('flight.flyby'), 'flight.multiPass': () => S.cast('flight.flyby', 4),
      'flight.risingTackle': () => { near(); fly(); run(1); },
      'flight.wideSpiral': () => S.cast('flight.cyclone', 6), 'flight.hurricane': () => S.cast('flight.cyclone', 7),
      'flight.skim': () => S.cast('flight.dive'), 'flight.rebound': () => S.cast('flight.dive'), 'flight.skipDive': () => S.cast('flight.dive'), 'flight.terminal': () => S.cast('flight.dive', 4),
      'flight.abduct': () => { fly(); near(); s.melee('punch'); run(2); },
      'flight.crashLand': () => { fly(40); s.camState.pitch = -1.3; s.press('forward'); s.press('sprint'); run(2); stop(); },
      'flight.nextTarget': () => { fly(); kill(); near(); s.melee('punch'); run(1); },
      'flight.evasion': () => { fly(); hurt(near(), 0.05, ['melee']); },
      'flight.interceptor': () => { foe(0, 0, -25); s.camState.aimAt = V(0, 1, -25); tap('dodge'); run(1); },
      'flight.tailwind': () => kill(),
      'flight.groundFliers': () => { s.ctx.combat.damage(foe(0, 10, -10, { fly: true }), { amount: 5, type: 'kinetic', source: P }); run(0.2); },
      'flight.hardTarget': () => { boost(1); const e = foe(0, 0, 0); hurt(e, 0.05, ['projectile']); hurt(e, 0.05, ['projectile']); stop(); },
      'flight.wingover': () => { fly(); near(); s.melee('punch'); run(1); },
      'flight.secondBreath': () => { hurt(near(), 0.8, ['melee']); run(1); },
      'flight.nearMiss': () => { foe(4, 4, -30, { fly: true }); boost(1.5); stop(); },
      'flight.spinKick': () => { fly(); near(); foe(2, 6, 0); s.melee('punch'); run(0.5); },
      'flight.skyMaster': () => { fly(); run(3); near(); foe(8, 0, -10); s.melee('punch'); run(2); },
    };
    const extra = { 'strength.bowling': ['ripSlab'], 'strength.shatter': ['ripSlab'], 'strength.clubSwing': ['ripSlab'], 'strength.concussion': ['clap'] };

    let count = 0;
    for (const def of g.pack.powers) {
      const cost = def.talents.reduce((a, t) => a + t.maxRank, 0);
      for (const t of def.talents) if (!t.grants && t.enhances === 'passive' && t.id !== 'flight.tailwind') fails.push(t.id + ' has no enhances');
      if (cost !== 40) fails.push(def.id + ' costs ' + cost);
      if (def.abilities.length < 3 || def.abilities.length > 5) fails.push(def.id + ' ability count');
      s.loadout({ [def.id]: 40 }, 60); if (s.ctx.powers.invested(def.id) !== 40) fails.push(def.id + ' tree cannot be completed');
      for (const t of def.talents) {
        const chain = new Set(); const add = (id) => { if (chain.has(id)) return; chain.add(id); def.talents.find((x) => x.id === id).requires.forEach(add); };
        add(t.id); (extra[t.id] ?? []).forEach((x) => add(def.id + '.' + x));
        try {
          sh.fired.clear(); fresh({ [def.id]: [...chain] }); s.stats.launched = 0; s.stats.maxPower = 0; s.stats.damage = 0;
          if (t.grants) { S.cast(t.grants, 6); if (!sh.fired.has(t.grants)) fails.push(t.grants + ' not cast'); if (s.stats.damage <= 0) fails.push(t.grants + ' no damage'); }
          else { sc[t.id]?.(); if (!sh.fired.has(t.id)) fails.push(t.id + ' never triggered'); }
          if (sh.moveLock) fails.push(t.id + ' left moveLock');
        } catch (e) { fails.push(t.id + ': ' + e.stack); }
        count++;
      }
    }
    for (const y of g.pack.synergies) {
      try {
        fresh(Object.fromEntries(y.powers.map((p) => [p, 12]))); s.stats.damage = 0;
        foe(0, 0, -8); foe(5, 0, -20); s.camState.aimAt = V(0, 1, -8);
        if (!s.cast(y.ability.id, true)) fails.push(y.id + ' refused');
        run(3); s.camState.aimAt = null; near(); s.melee('punch'); run(12);
        if (s.stats.damage <= 0) fails.push(y.id + ' no damage');
        if (sh.moveLock) fails.push(y.id + ' left moveLock');
      } catch (e) { fails.push(y.id + ': ' + e.stack); }
      count++;
    }
    // everything at once, then tear down mid-action
    try {
      fresh({ strength: 40, flight: 40, fire: 20 }); s.cfg.ai = true; s.arena(10, { hp: 3000 });
      for (const a of s.unlocked()) { s.cast(a.id, true); run(1.5); s.melee(); tap('dodge'); }
      s.cast('flight.cyclone', true); run(1); s.cast('syn.meteorDive', true); run(0.3);
      s.loadout({}, 1); s.cfg.ai = false; run(0.5);
      if (s.overrides.length || s.kmods.length || s.mods.size || sh.moveLock || sh.carried.size || P.flying) fails.push('leak after dispose ' + [s.overrides.length, s.kmods.length, s.mods.size, sh.moveLock, sh.carried.size, P.flying]);
      if (P.object.scale.x !== 1) fails.push('scale not reset');
    } catch (e) { fails.push('soak: ' + e.stack); }
    for (const def of g.pack.powers) { const off = def.preview(s.ctx, V(0, 0, 0)); await new Promise((r) => setTimeout(r, 500)); off(); }
    return { count, fails: [...fails, ...s.stats.errors] };
  })()`);
  console.log(`${res.count} talents and synergies exercised`);
  if (res.fails.length || logs.length) { console.log(res.fails.join('\n')); throw new Error(`${res.fails.length} failures`); }
  console.log('PASS');
};
