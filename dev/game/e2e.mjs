// End-to-end smoke test for the harness. Needs playwright-core and a running dev server:
//   npm i --no-save playwright-core && node dev/game/e2e.mjs ['&fallback']
import { chromium } from 'playwright-core';
const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
p.on('pageerror', (e) => errs.push(e.message));
const E = (f, a) => p.evaluate(f, a);
const adv = (s) => E((s) => { for (let t = 0; t < s; t += 1 / 30) window.__game.step(1 / 30); }, s);
const ph = () => E(() => window.__game.game.state.phase);
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const url = (process.env.BASE || 'http://localhost:5173') + '/dev/game/index.html?manual&nolock&q=low&passive&offer=strength,fire,ice,flight' + (process.argv[2] || '');
await p.goto(url); await p.waitForFunction(() => window.__game); await adv(0.1);
ok(await ph() === 'menu', 'menu');
await p.click('[data-a=new]'); ok(await ph() === 'intro', 'intro');
await adv(10); await p.waitForTimeout(100); await adv(0.1);
ok(await ph() === 'powerSelect', 'power select after origin');
await adv(1); await p.keyboard.press('KeyD'); await p.keyboard.press('KeyA');
await p.click('.sel-info .cta'); await p.waitForTimeout(1400); await adv(0.2);
ok(await ph() === 'playing', 'playing after pick');
ok(await E(() => window.__game.powers.owned()[0] === 'strength' && window.__game.ctx.kit.stats.meleeDamage === 2.5), 'strength perk applied');
ok(await E(() => { const s = window.__game.powers.slots(); return s[0].ability.id === 'base.melee' && s[1].ability.id === 'base.throw'; }), 'base defaults');
// kill for xp
await E(() => { const c = window.__game.ctx; for (let i = 0; i < 8; i++) { const e = c.monsters.spawn('crawler', c.player.position.clone(), { level: 1 }); c.combat.damage(e, { amount: 1e6, type: 'fire', source: c.player }); } });
ok(await E(() => window.__game.game.state.level >= 2), 'level up from kills');
await p.keyboard.press('KeyT'); ok(await ph() === 'paused', 'T opens talents');
await p.click('.node.avail >> nth=0'); await p.click('[data-a=learn]');
ok(await E(() => window.__game.powers.totalInvested() === 1 && window.__game.powers.slots()[2].ability?.name === 'Ground Slam'), 'learn + auto equip');
await p.fill('.search input', 'toss'); ok(await E(() => document.querySelectorAll('.node.match').length > 0), 'search');
await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); ok(await ph() === 'playing', 'esc closes');
// cast with key
await p.keyboard.down('Digit1'); await adv(0.05); await p.keyboard.up('Digit1'); await adv(0.05);
ok(await E(() => window.__game.powers.slots()[2].cooldown > 0), 'cast starts cooldown');
// loadout drag
await p.keyboard.press('KeyK');
const a = await p.locator('[data-slot=slot1]').boundingBox(), c = await p.locator('[data-slot=slot4]').boundingBox();
await p.mouse.move(a.x + 10, a.y + 10); await p.mouse.down(); await p.mouse.move(c.x + 10, c.y + 10, { steps: 5 }); await p.mouse.up();
ok(await E(() => window.__game.powers.slots()[5].ability?.name === 'Ground Slam' && window.__game.powers.slots()[5].cooldown > 0), 'drag moves ability, keeps cooldown');
await p.click('[data-bind=slot4]'); await p.keyboard.press('KeyG');
ok(await E(() => window.__game.powers.bindings.map.slot4 === 'KeyG'), 'rebind');
await p.keyboard.press('KeyK');
await E(() => window.__game.powers.resetCooldowns());
await p.keyboard.down('KeyG'); await adv(0.05); await p.keyboard.up('KeyG'); await adv(0.05);
ok(await E(() => window.__game.powers.slots()[5].cooldown > 0), 'rebound key casts');
// map
await p.keyboard.press('KeyM'); await adv(0.1); await p.mouse.click(900, 300); ok(await E(() => !!window.__game.game.waypoint), 'waypoint'); await p.keyboard.press('KeyM');
// level 10
await E(() => { const g = window.__game.game; while (g.state.level < 10) g.addXp(g.state.xpToNext, 't'); });
await adv(30); ok(await ph() === 'powerSelect', 'second pick at 10');
ok(await E(() => !window.__game.game.offer.includes('strength') && window.__game.game.offer.length === 4), 'offer excludes owned');
await adv(1); await p.keyboard.press('Escape'); ok(await ph() === 'playing', 'defer pick');
await p.keyboard.press('KeyN'); await adv(1); await p.keyboard.press('Enter'); await p.waitForTimeout(1400);
ok(await E(() => window.__game.powers.owned().length === 2), 'second power');
// death
await E(() => { const c = window.__game.ctx; c.combat.damage(c.player, { amount: 1e9, type: 'fire' }); });
ok(await ph() === 'dead', 'dead'); await adv(2.5); await p.keyboard.press('Enter'); ok(await ph() === 'playing' && await E(() => window.__game.ctx.player.alive), 'respawn');
// save/load
await p.keyboard.press('Escape'); await p.click('[data-a=quit]'); ok(await ph() === 'menu', 'quit to menu');
await p.reload(); await p.waitForFunction(() => window.__game); await adv(0.1);
await p.click('[data-a=continue]'); await adv(0.2);
ok(await E(() => { const G = window.__game; return G.game.state.level === 10 && G.powers.owned().length === 2 && G.powers.totalInvested() === 1 && G.game.state.talentPoints === 9 && G.powers.slots()[5].ability?.name === 'Ground Slam'; }), 'save restored');
// synergies are bought with talent points
await E(() => { const G = window.__game, k = 'superhuman.save.v1'; G.game.save(); const d = JSON.parse(localStorage.getItem(k)); d.powers.owned[1] = G.powers.synergies.find((s) => s.powers.length === 2 && s.powers.includes('strength') && s.ability).powers.find((x) => x !== 'strength'); localStorage.setItem(k, JSON.stringify(d)); G.game.load(); });
await adv(0.2);
const syn = await E(() => window.__game.powers.availableSynergies()[0]?.id);
ok(!!syn && await E(() => window.__game.powers.activeSynergies().length === 0), 'synergy available but inactive');
ok((await p.textContent('.callout')).includes('synergy available'), 'callout mentions synergy');
await p.keyboard.press('KeyT'); await adv(0.1);
ok(await p.locator('.t-tab.syn.on.avail').count() === 1, 'talents open on new synergy');
await p.click(`[data-a=buysyn][data-s="${syn}"]`);
ok(await E((id) => { const G = window.__game; return G.powers.activeSynergies()[0]?.id === id && G.game.state.talentPoints === 8 && G.powers.totalInvested() === 2; }, syn), 'buy synergy for one point');
ok(await p.locator('.syncard.on').count() === 1, 'bought synergy shown active');
await p.keyboard.press('Escape'); await adv(0.1);
ok(await E((id) => { const G = window.__game; G.game.save(); G.game.load(); return G.powers.activeSynergies()[0]?.id === id && G.game.state.talentPoints === 8; }, syn), 'bought synergy survives reload');
ok(await E(() => { const G = window.__game, P = G.powers, keep = P.serialize(); P.respec(); const back = G.game.state.talentPoints === 10 && !P.activeSynergies().length;
  const ranks = {}; for (const id of keep.owned) for (const n of P.defs.get(id).talents.slice(0, 3)) ranks[n.id] = 1;
  P.restore({ owned: keep.owned, ranks }, 10); const kept = P.activeSynergies().length === 1 && G.game.state.talentPoints === 4;
  P.restore(P.serialize(), 10); const still = P.activeSynergies().length === 1 && G.game.state.talentPoints === 4;
  P.respec(); const reset = G.game.state.talentPoints === 10 && !P.activeSynergies().length;
  P.autoSpend(); const auto = P.activeSynergies().length === 1 && G.game.state.talentPoints === 0;
  P.restore(keep, 10); return back && kept && still && reset && auto; }), 'respec, old saves and auto-assign handle synergies');
// a save from before the picks moved earlier owes both
await E(() => { const g = window.__game.game; g.save(); const k = 'superhuman.save.v1', d = JSON.parse(localStorage.getItem(k)); d.level = 25; d.powers = { owned: [d.powers.owned[0]], ranks: {} }; localStorage.setItem(k, JSON.stringify(d)); });
await p.reload(); await p.waitForFunction(() => window.__game); await adv(0.1);
await p.click('[data-a=continue]'); await adv(0.2);
ok(await E(() => window.__game.game.state.pendingPicks === 2), 'old save owes two picks');
await adv(30); await adv(1); await p.keyboard.press('Enter'); await p.waitForTimeout(1400); await adv(30);
ok(await ph() === 'powerSelect' && await E(() => window.__game.powers.owned().length === 2), 'second owed pick follows');
await adv(1); await p.keyboard.press('Enter'); await p.waitForTimeout(1400);
ok(await E(() => window.__game.powers.owned().length === 3), 'third power');
// kinds
const r = await E(() => { const G = window.__game, P = G.powers; P.bindings.reset(); P.restore({ owned: ['fire'], ranks: {} }, 60); G.game.state.level = 60; P.autoSpend(); const out = {};
  for (const s of P.slots()) { if (!s.ability || s.ability.powerId === 'base') continue; G.ctx.player.energy = 100; const k = s.ability.kind, sl = s.slot; G.press(sl); G.step(0.03); G.step(0.03); const act = P.slots().find(x => x.slot === sl).active; G.rel(sl); G.step(0.03); const st = P.slots().find(x => x.slot === sl); out[k] = [act, st.active, st.cooldown > 0]; }
  P.respec(); out.respec = G.game.state.talentPoints; out.left = P.unlockedAbilities().length; return out; });
console.log(JSON.stringify(r));
ok(r.hold?.[0] && !r.hold[1] && r.hold[2] && r.toggle?.[1] && r.charge?.[0] && !r.charge[1] && r.respec === 60 && r.left === 3, 'hold/toggle/charge/respec');
await E(() => { const g = window.__game.game; g.state.level = 59; g.state.xpToNext = 10; g.addXp(1e9, 'x'); });
ok(await E(() => window.__game.game.state.level === 60), 'cap 60');
console.log('errors', errs); console.log('fails', fails);
await b.close();
process.exit(fails || errs.length ? 1 : 0);
