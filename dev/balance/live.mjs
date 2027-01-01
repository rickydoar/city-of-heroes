// Plays scripted checks in the full game (real city, HUD and missions) and prints what happened.
// Usage: node dev/balance/live.mjs [freeze|opening|pack|unlocks|synergy|all] [--powers a,b] [--seeds 1] [--root dir] [--shot file.png] (for unlocks and synergy, --shot is a path prefix)
import { cpSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launch, ROOT, serve } from './browser.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const which = args[0] && !args[0].startsWith('--') ? args[0] : 'all';
const root = resolve(opt('root', ROOT));
if (root !== ROOT) cpSync(join(ROOT, 'dev/balance'), join(root, 'dev/balance'), { recursive: true, filter: (s) => !s.includes('/out') });
const shot = opt('shot');
const server = await serve(root);
const b = await launch(shot ? { width: 1280, height: 720 } : {});
const say = (s) => console.log(s);
try {
  await b.open(`${server.url}/?manual&fixedres&freeze&nolock&ambient=0&events=0&quality=low&seed=7&skipintro&offer=ice`);
  await b.ev(`import('/dev/balance/live.ts').then((m) => { window.__live = m; })`);
  if (which === 'unlocks') {
    say('Leveling a hero who starts with one power');
    await b.ev('__live.unlockStart()');
    for (const level of [9, 10, 19, 20]) {
      const r = await b.ev(`__live.levelTo(${level})`);
      say(r.line);
      if (!r.offered) continue;
      if (shot) { await b.ev('__game.draw()'); await new Promise((ok) => setTimeout(ok, 1500)); await b.ev('__game.draw()'); const s = await b.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${shot}-${r.level}.png`, Buffer.from(s.result.data, 'base64')); }
      await b.ev(`document.querySelector('.select [data-a=choose]').click()`);
      say(await b.ev('__live.unlockChosen()'));
    }
  }
  if (which === 'synergy') {
    const key = async (code, k, vk) => { for (const type of ['keyDown', 'keyUp']) await b.send('Input.dispatchKeyEvent', { type, code, key: k, windowsVirtualKeyCode: vk }); await b.ev('__game.step(3, 1 / 30, false)'); };
    const snap = async (n) => { if (!shot) return; await b.ev('__game.draw()'); await new Promise((ok) => setTimeout(ok, 1500)); await b.ev('__game.draw()'); const s = await b.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(`${shot}-${n}.png`, Buffer.from(s.result.data, 'base64')); };
    const state = async () => { for (const l of await b.ev('__live.synState()')) say(l); };
    say('Fire Control hero levels up and takes Ice Control');
    say(await b.ev('__live.synStart()'));
    await snap('select');
    await b.ev(`document.querySelector('.select [data-a=choose]').click()`);
    say(await b.ev('__live.unlockChosen()'));
    say(await b.ev('__live.synNotice()'));
    await snap('notice');
    await state();
    say(await b.ev('__live.synInvest()'));
    await state();
    await key('KeyT', 't', 84);
    const board = await b.ev('__live.synBoard()');
    say(board.line);
    await snap('board');
    if (board.buy) {
      await b.ev(`document.querySelector('.t-syn [data-a=buysyn]').click()`);
      say('Spent a talent point on the synergy');
      await key('KeyT', 't', 84);
      await state();
    }
  }
  if (which === 'freeze' || which === 'all') {
    for (const l of await b.ev('__live.freeze()')) say(l);
    if (shot) { await b.ev('__game.draw()'); const r = await b.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(shot, Buffer.from(r.result.data, 'base64')); }
  }
  if (which === 'pack' || which === 'all') {
    say('Electrical Blast: Charged Bolts needed to clear a pack of four Spineback Hounds on a city street');
    const cases = [[1, []], [1, ['chain']], [1, ['relay']], [3, ['chain', 'fork', 'static']], [6, ['chain', 'fork', 'static', 'relay', 'ball', 'feedback']]];
    for (const [level, talents] of cases) for (let s = 1; s <= Number(opt('seeds', 1)); s++) {
      const r = await b.ev(`__live.pack(${level}, ${JSON.stringify(talents)}, ${s})`);
      say(`  Level ${level}, ${r.names.join(' + ') || 'no talents'}: first hound down after ${r.first} bolt${r.first === 1 ? '' : 's'}, whole pack after ${r.shots} (hound health ${r.hp})`);
    }
  }
  if (which === 'opening' || which === 'all') {
    const powers = opt('powers', 'strength,flight,speed,earth,telekinesis,gravity,shadow,energy,fire,ice,lightning,radiation').split(',');
    const seeds = Number(opt('seeds', 1));
    let sum = 0, n = 0;
    say('Opening fight "First Response", level 1, played by the scripted bot');
    for (const p of powers) for (let s = 1; s <= seeds; s++) {
      const r = await b.ev(`__live.opening('${p}', ${s})`);
      say(`  ${p.padEnd(12)} ${r.won ? 'won ' : r.dead ? 'died' : 'timeout'} in ${r.time.toFixed(1).padStart(5)} s   lowest health ${String(r.low).padStart(3)}/100   damage taken ${String(r.taken).padStart(3)}   (${r.foes} enemies)`);
      sum += r.taken; n++;
    }
    say(`Average damage taken in the opening fight: ${(sum / n).toFixed(1)}`);
  }
} catch (e) { console.error(e, b.logs.join('\n')); process.exitCode = 1; }
b.close(); await server.close();
process.exit(process.exitCode ?? 0);
