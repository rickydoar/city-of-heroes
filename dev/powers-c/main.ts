import * as THREE from 'three';
import type { PowerId, Quality, SlotId, Action } from '@/contracts';
import { pack, procLog, stepPackC } from '@/powers/c';
import { hub } from '@/powers/c/core/world';
import { createSim } from './sim';
import { loadAssets } from './scene';
import { assetsReady } from '@/powers/c/fx/assets';
import { runSuite } from './suite';
import { scenes } from './showcase';

const q = new URLSearchParams(location.search);
const capture = q.has('capture');
const W = +(q.get('w') ?? innerWidth), H = +(q.get('h') ?? innerHeight);
const sim = createSim(pack, (q.get('q') as Quality) ?? 'high', W, H, await loadAssets());
const { ctx } = sim;
const ui = ctx.uiRoot;
const errors: string[] = [];
const oe = console.error; console.error = (...a: any[]) => { errors.push(a.map((x) => (x instanceof Error ? x.stack : String(x))).join(' ')); oe(...a); };
addEventListener('error', (e) => errors.push(String(e.message)));

const ids = (q.get('powers')?.split(',') ?? [pack.powers[0].id]) as PowerId[];
sim.loadout(ids, q.has('points') ? +q.get('points')! : 'all', q.has('level') ? +q.get('level')! : undefined);
sim.defaultDummies();
hub(ctx).manual = capture;
await assetsReady();

const el = (tag: string, props: any = {}, ...kids: (Node | string)[]) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const cap = el('div', { id: 'cap' }); ui.append(cap);
const left = el('div', { id: 'left', className: 'panel' }), bar = el('div', { id: 'bar', className: 'panel' }), logEl = el('div', { id: 'log', className: 'panel' });
ui.append(left, bar, logEl, el('div', { id: 'x' }));
if (capture || q.has('clean')) ui.classList.add('clean');

let previewOff: (() => void) | null = null;
function buildUi() {
  left.replaceChildren(el('b', {}, 'Power pack C'), el('div', { style: 'opacity:.7' }, 'Click canvas to look. WASD, Shift, Space, Ctrl, LMB/RMB, 1-6, Q/E, F. H hides UI.'));
  const row = el('div');
  for (const p of pack.powers) row.append(el('button', { textContent: p.name, className: sim.owned.length === 1 && sim.owned[0] === p.id ? 'on' : '', onclick: () => { sim.loadout([p.id], 12); buildUi(); } }));
  left.append(row);
  const r2 = el('div');
  for (const n of [0, 10, 20, 40]) r2.append(el('button', { textContent: n + ' pts', onclick: () => { sim.loadout([...sim.owned], n); buildUi(); } }));
  r2.append(el('button', { textContent: 'AI', className: sim.cfg.ai ? 'on' : '', onclick: () => { sim.cfg.ai = !sim.cfg.ai; buildUi(); } }),
    el('button', { textContent: 'Reset', onclick: () => { sim.resetWorld(); hub(ctx).reset(); sim.defaultDummies(); } }),
    el('button', { textContent: 'Preview', onclick: () => { if (previewOff) { previewOff(); previewOff = null; } else previewOff = pack.powers.find((p) => p.id === sim.owned[0])?.preview?.(ctx, new THREE.Vector3(0, 0, -5)) ?? null; } }));
  left.append(r2);
  const sel = el('select', { onchange: (e: any) => { const s = pack.synergies.find((s) => s.id === e.target.value); if (s) { sim.loadout(s.powers, 20); buildUi(); } } }, el('option', { textContent: 'Synergies…' }), ...pack.synergies.map((s) => el('option', { value: s.id, textContent: `${s.name} (${s.powers.join('+')})` })));
  left.append(sel);
  for (const id of sim.owned) {
    const d = ctx.powers.defs.get(id); if (!d) continue;
    for (const b of d.branches) {
      left.append(el('h4', { textContent: `${d.name}: ${b.name}` }));
      for (const t of d.talents.filter((t) => t.branch === b.id)) left.append(el('button', { className: 'node' + (sim.ranks.has(t.id) ? ' on' : ''), title: t.description, textContent: `${t.capstone ? '★ ' : t.grants ? '◆ ' : ''}${t.name}`, onclick: () => { if (sim.ranks.has(t.id)) sim.ranks.delete(t.id); else sim.ranks.set(t.id, 1); sim.reinstall(); buildUi(); } }));
    }
  }
}
const KEYS: Record<string, Action> = { KeyW: 'forward', KeyS: 'back', KeyA: 'left', KeyD: 'right', ShiftLeft: 'sprint', Space: 'jump', ControlLeft: 'dodge', AltLeft: 'dodge', KeyC: 'descend', KeyF: 'interact', Digit1: 'slot1', Digit2: 'slot2', Digit3: 'slot3', Digit4: 'slot4', Digit5: 'slot5', Digit6: 'slot6', KeyQ: 'synergy1', KeyE: 'synergy2', KeyR: 'utility' };
const LABEL: Partial<Record<SlotId, string>> = { primary: 'LMB', secondary: 'RMB', synergy1: 'Q', synergy2: 'E', utility: 'R' };
const press = (a: Action, down: boolean) => { if (down && !sim.keys.has(a)) { sim.keys.add(a); sim.pressed.add(a); } if (!down && sim.keys.has(a)) { sim.keys.delete(a); sim.released.add(a); } const k = sim.keys; ctx.input.move.x = +k.has('right') - +k.has('left'); ctx.input.move.y = +k.has('forward') - +k.has('back'); };
addEventListener('keydown', (e) => { if (e.code === 'KeyH') ui.classList.toggle('clean'); const a = KEYS[e.code]; if (a) { e.preventDefault(); press(a, true); } });
addEventListener('keyup', (e) => { const a = KEYS[e.code]; if (a) press(a, false); });
const cv = sim.R.renderer.domElement;
cv.addEventListener('mousedown', (e) => { if (document.pointerLockElement !== cv) { cv.requestPointerLock?.(); return; } press(e.button === 2 ? 'secondary' : 'primary', true); });
addEventListener('mouseup', (e) => press(e.button === 2 ? 'secondary' : 'primary', false));
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('mousemove', (e) => { if (document.pointerLockElement !== cv) return; ctx.cam.yaw -= e.movementX * 0.0025; ctx.cam.pitch = Math.max(-1.3, Math.min(1.2, ctx.cam.pitch - e.movementY * 0.0025)); });

function drawUi() {
  bar.replaceChildren(...ctx.powers.slots().filter((s) => s.ability).map((s) => el('div', { className: 'slot', title: s.ability!.description, innerHTML: `<i style="height:${s.cooldownMax ? (s.cooldown / s.cooldownMax) * 100 : 0}%"></i>${s.ability!.icon}<div>${LABEL[s.slot] ?? s.slot.slice(-1)} ${s.ability!.name}</div>`, onclick: () => { sim.cast(s.ability!); setTimeout(() => sim.release(s.ability!), 1500); } })));
  const p = sim.player;
  logEl.textContent = `Lv ${p.level}  HP ${p.health.toFixed(0)}/${p.maxHealth.toFixed(0)}  EN ${p.energy.toFixed(0)}\nimpacts ${sim.stats.impacts} max ${sim.stats.maxPower.toFixed(0)} destroyed ${sim.stats.destroyed}\ncells ${hub(ctx).cells.size}\n` + sim.log.join('\n');
}

let sceneTick: ((dt: number, t: number) => void) | null = null, sceneT = 0;
const advance = (dt: number) => { sceneT += dt; sceneTick?.(dt, sceneT); sim.frame(dt); stepPackC(ctx, dt); };
(window as any).__game = {
  sim, ctx, pack, procLog, errors, hub: hub(ctx), press, advance,
  draw: () => sim.R.draw(),
  suite: (filter?: string) => runSuite(sim, pack, errors, filter),
  scenes: Object.keys(scenes),
  scene(name: string) { previewOff?.(); previewOff = null; sim.keys.clear(); press('forward', false); sim.resetWorld(); sim.loadout([], 0); hub(ctx).reset(); sim.clearDummies(); sim.aim.e = sim.aim.p = null; sim.setCam(null); sceneT = 0; const sc = scenes[name]; cap.innerHTML = sc.title ? `${sc.title}<small>${sc.sub ?? ''}</small>` : ''; const r = sc.setup(sim); sceneTick = r ?? null; sim.frame(0.001); return sc.dur; },
  shot(type = 'image/png') { sim.R.draw(); return cv.toDataURL(type, 0.92); },
};

if (!capture) {
  buildUi();
  let last = performance.now(), uiT = 0;
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000)); last = now;
    sceneT += dt; sceneTick?.(dt, sceneT); sim.frame(dt); sim.R.draw();
    if ((uiT += dt) > 0.2) { uiT = 0; drawUi(); }
  };
  requestAnimationFrame(loop);
}
