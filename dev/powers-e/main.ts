import * as THREE from 'three';
import type { Action, PowerId, PowerPack, Quality, SlotId } from '@/contracts';
import { createStub, type TargetOpts } from './stub';
import { createScene } from './scene';
import { createShowcase } from './showcase';

const params = new URLSearchParams(location.search);
const num = (k: string, d: number) => (params.has(k) && !isNaN(+params.get(k)!) ? +params.get(k)! : d);
const quality = (params.get('quality') ?? 'medium') as Quality;
const capture = params.get('capture') === '1';
const $ = (id: string) => document.getElementById(id)!;
if (capture || params.get('hud') === '0') document.body.classList.add('nohud');

const mods = import.meta.glob<{ pack?: PowerPack; default?: PowerPack }>('../../src/powers/e/index.ts');
let pack: PowerPack = { powers: [], synergies: [] };
let loadError = '';
try {
  const load = Object.values(mods)[0];
  if (load) { const m = await load(); pack = m.pack ?? m.default ?? pack; } else loadError = 'src/powers/e/index.ts not found: running with the base kit only.';
} catch (e) { loadError = `Failed to load pack: ${e}`; console.error(e); }

const view = await createScene($('app'), quality, capture);
const stub = createStub({ pack, visuals: view.visuals, scene: view.scene, camera: view.camera, quality, params, level: num('level', 1), props: params.get('props') !== '0' });
const { ctx } = stub;
ctx.render.sunDirection.copy(view.sunDir);
ctx.render.uniforms.sunColor.value.copy(view.sunCol);
stub.sealScene();
if (params.get('colliders') === '1') view.showColliders(true);
stub.cfg.godMode = params.get('mortal') !== '1';

let power: PowerId | null = (params.get('power') as PowerId) || pack.powers[0]?.id || null;
if (power && !pack.powers.some((p) => p.id === power)) { loadError += ` Unknown power '${power}'.`; power = pack.powers[0]?.id ?? null; }
let points = num('points', 0);
let preview = params.get('preview') === '1';
const targetCount = num('targets', 5);
const spawnDefault = (n = targetCount, o: TargetOpts = {}) => stub.spawnTargets(n, { healthMult: 5, ...o });

function applyPreview() {
  stub.stopPreview();
  if (preview && power) {
    ctx.monsters.despawn();
    ctx.player.avatar.setVisible(false);
    stub.setCamera([7, 3.5, 4], [0, 1.5, -8]);
    if (!stub.startPreview(power)) loadError = `${power} has no preview().`;
  } else { ctx.player.avatar.setVisible(true); stub.clearCamera(); }
}
function init() {
  if (power) stub.preset(power, points, num('level', Math.max(1, points)));
  const syn = params.get('synergy'); if (syn) stub.forceSynergy(syn);
  if (preview) applyPreview(); else if (targetCount > 0) spawnDefault();
  if (params.get('ai') === '1') stub.setAI(true);
}
function reset() { stub.reset(); init(); buildPanel(); }

// ---------- loop ----------
let manual = false;
const renderFrame = () => view.render(ctx.player.position);
const api = {
  ...stub, ctx, stub, view, pack, showcase: createShowcase(stub),
  step(dt = 1 / 60, n = 1) { stub.step(dt, n); },
  setManual(b = true) { manual = b; },
  renderFrame, reset,
  spawnTargets: (n = 5, o: TargetOpts = {}) => stub.spawnTargets(n, o),
  hideHud(h = true) { document.body.classList.toggle('nohud', h); },
  showHud() { document.body.classList.remove('nohud'); },
  ready: true,
};
(window as any).__game = api;

// ---------- input ----------
const KEYS: Record<string, Action> = {
  KeyW: 'forward', KeyS: 'back', KeyA: 'left', KeyD: 'right', ArrowUp: 'forward', ArrowDown: 'back', ArrowLeft: 'left', ArrowRight: 'right',
  ShiftLeft: 'sprint', ShiftRight: 'sprint', Space: 'jump', ControlLeft: 'dodge', AltLeft: 'dodge', KeyX: 'dodge', KeyC: 'descend',
  Digit1: 'slot1', Digit2: 'slot2', Digit3: 'slot3', Digit4: 'slot4', Digit5: 'slot5', Digit6: 'slot6',
  KeyQ: 'synergy1', KeyE: 'synergy2', KeyR: 'utility', KeyF: 'interact',
};
addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).tagName === 'INPUT' && (e.target as HTMLInputElement).type === 'number') return;
  if (e.code === 'KeyT') $('panel').classList.toggle('closed');
  if (e.code === 'KeyH') document.body.classList.toggle('nohud');
  const a = KEYS[e.code]; if (!a) return;
  e.preventDefault(); if (!e.repeat) stub.press(a);
});
addEventListener('keyup', (e) => { const a = KEYS[e.code]; if (a) { e.preventDefault(); stub.release(a); } });
addEventListener('blur', () => stub.releaseAll());

// Click = attack. Dragging (or holding the middle button / pointer lock via L) looks around.
const cv = view.renderer.domElement;
type Drag = { x: number; y: number; a: Action | null; moved: boolean; fired: boolean; timer: number };
let drag: Drag | null = null;
cv.addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('keydown', (e) => { if (e.code === 'KeyL') cv.requestPointerLock(); });
cv.addEventListener('mousedown', (e) => {
  (document.activeElement as HTMLElement | null)?.blur?.();
  const a: Action | null = e.button === 0 ? 'primary' : e.button === 2 ? 'secondary' : null;
  if (document.pointerLockElement) { if (a) stub.press(a); return; }
  const d: Drag = (drag = { x: e.clientX, y: e.clientY, a, moved: false, fired: false, timer: 0 });
  // Holding still starts the press so hold/charge abilities work.
  if (a) d.timer = window.setTimeout(() => { if (!d.moved) { d.fired = true; stub.press(a); } }, 140);
});
addEventListener('mousemove', (e) => {
  let look = !!document.pointerLockElement;
  if (drag && !drag.fired) { if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5) drag.moved = true; look = drag.moved || !drag.a; }
  if (!look) return;
  ctx.cam.yaw -= e.movementX * 0.004;
  ctx.cam.pitch = THREE.MathUtils.clamp(ctx.cam.pitch - e.movementY * 0.004, -1.3, 1.2);
});
addEventListener('mouseup', (e) => {
  const a: Action | null = e.button === 0 ? 'primary' : e.button === 2 ? 'secondary' : null;
  if (drag) { clearTimeout(drag.timer); if (drag.a) { if (drag.fired) stub.release(drag.a); else if (!drag.moved) stub.tap(drag.a); } drag = null; }
  else if (a) stub.release(a);
});
cv.addEventListener('wheel', (e) => { ctx.cam.distance = THREE.MathUtils.clamp(ctx.cam.distance + e.deltaY * 0.005, 2, 30); }, { passive: true });

// ---------- HUD ----------
const LABEL: Record<SlotId, string> = { primary: 'LMB', secondary: 'RMB', slot1: '1', slot2: '2', slot3: '3', slot4: '4', slot5: '5', slot6: '6', synergy1: 'Q', synergy2: 'E', utility: 'R' };
const iconHtml = (i: string) => (!i ? '•' : i.startsWith('data:') || /\.(png|svg|webp)$/.test(i) ? `<img src="${i}">` : i.trim().startsWith('<svg') ? i : i.trim().startsWith('<') ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${i}</svg>` : i.slice(0, 2));
let slotEls: { el: HTMLElement; cd: HTMLElement }[] = [];
function buildBar() {
  const bar = $('hotbar'); bar.innerHTML = '';
  slotEls = ctx.powers.slots().map((s) => {
    const el = document.createElement('div'); el.className = 'slot';
    el.style.display = !s.ability && (s.slot.startsWith('synergy') || s.slot === 'utility') ? 'none' : '';
    el.title = s.ability ? `${s.ability.name}: ${s.ability.description}` : '';
    el.innerHTML = `<b>${LABEL[s.slot]}</b>${s.ability ? iconHtml(s.ability.icon) : ''}<div class="cd"></div>`;
    el.onmousedown = () => stub.press(s.slot); el.onmouseup = el.onmouseleave = () => stub.release(s.slot);
    bar.appendChild(el);
    return { el, cd: el.querySelector('.cd') as HTMLElement };
  });
}
function updateHud() {
  const p = ctx.player;
  $('hp').style.width = `${(100 * p.health) / p.maxHealth}%`; $('en').style.width = `${(100 * p.energy) / p.maxEnergy}%`;
  ctx.powers.slots().forEach((s, i) => {
    const o = slotEls[i]; if (!o) return;
    o.el.classList.toggle('off', !!s.ability && !s.usable && !s.active); o.el.classList.toggle('on', s.active);
    o.cd.style.display = s.cooldown > 0 ? '' : 'none';
    if (s.cooldown > 0) { o.cd.textContent = s.cooldown < 10 ? s.cooldown.toFixed(1) : s.cooldown.toFixed(0); o.cd.style.clipPath = `inset(${100 - (100 * s.cooldown) / Math.max(s.cooldownMax, 0.01)}% 0 0 0)`; }
  });
  const c = (k: string) => stub.count(k);
  $('info').textContent = `Lv ${p.level}  HP ${p.health.toFixed(0)}  EN ${p.energy.toFixed(0)}\ndmg ${stub.total('damage').toFixed(0)}  hits ${c('damage')}  status ${c('status')}  impacts ${c('impact')}  fx ${c('fx')}  kills ${ctx.game.state.kills}\nWASD move · drag look · L lock mouse · Shift sprint · Ctrl/X dodge · F grab · T panel · H hide`;
  const last = stub.errors.at(-1);
  $('err').textContent = [loadError, last ? `${stub.errors.length} error(s). ${last.where}: ${last.error?.message ?? last.error}` : ''].filter(Boolean).join('\n');
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, parent: HTMLElement, props: Record<string, any> = {}) { const e = Object.assign(document.createElement(tag), props); parent.appendChild(e); return e as HTMLElementTagNameMap[K]; }
const btn = (p: HTMLElement, t: string, f: () => void, sel = false) => el('button', p, { textContent: t, className: sel ? 'sel' : '', onclick: (e: Event) => { (e.currentTarget as HTMLElement).blur(); f(); } });
const check = (p: HTMLElement, t: string, on: boolean, f: (v: boolean) => void, title = '', note = '') => {
  const l = el('label', p, { className: 't', title }); const i = el('input', l, { type: 'checkbox', checked: on });
  i.onchange = () => { i.blur(); f(i.checked); }; el('span', l, { textContent: t }); if (note) el('small', l, { textContent: note });
};
function buildPanel() {
  const panel = $('panel'), scroll = panel.scrollTop; panel.innerHTML = '';
  const head = el('div', panel, { className: 'row' });
  el('b', head, { textContent: 'Powers E', style: 'flex:1' }); btn(head, '–', () => panel.classList.toggle('closed'));
  const body = el('div', panel, { className: 'body' });
  const row = () => el('div', body, { className: 'row' });
  const r1 = row();
  for (const d of pack.powers) btn(r1, d.name, () => { power = d.id; stub.preset(d.id, points, Math.max(ctx.player.level, points)); if (preview) applyPreview(); }, d.id === power);
  btn(r1, 'None', () => { power = null; stub.setLoadout(null); });
  const def = pack.powers.find((d) => d.id === power);
  if (def) {
    const inv = ctx.powers.invested(def.id), r2 = row();
    el('span', r2, { textContent: 'Mastery' });
    for (const n of [0, 10, 20, 40]) btn(r2, String(n), () => { points = n; stub.preset(def.id, n, Math.max(ctx.player.level, n)); }, inv === n);
    el('span', r2, { textContent: `${inv} pts` });
  }
  const r3 = row();
  el('span', r3, { textContent: 'Level' });
  const lv = el('input', r3, { type: 'number', min: '1', max: '60', value: String(ctx.player.level) });
  lv.onchange = () => { stub.setLevel(+lv.value || 1); ctx.monsters.despawn(); if (!preview) spawnDefault(); };
  btn(r3, 'Targets', () => { ctx.monsters.despawn(); spawnDefault(); });
  btn(r3, 'Reset', reset);
  const r4 = row();
  check(r4, 'AI', stub.cfg.ai, (v) => stub.setAI(v));
  check(r4, 'No CD', stub.cfg.noCooldowns, (v) => (stub.cfg.noCooldowns = v));
  check(r4, '∞ EN', stub.cfg.infiniteEnergy, (v) => (stub.cfg.infiniteEnergy = v));
  check(r4, 'God', stub.cfg.godMode, (v) => (stub.cfg.godMode = v));
  if (def?.preview) check(r4, 'Preview', preview, (v) => { preview = v; applyPreview(); if (!v) spawnDefault(); });
  const syns = pack.synergies.filter((s) => !power || s.powers.includes(power));
  if (syns.length) {
    el('h3', body, { textContent: 'Synergies' });
    const act = ctx.powers.activeSynergies();
    for (const s of syns) check(body, s.name, act.includes(s), (v) => stub.forceSynergy(s.id, v), s.description, s.powers.join('+'));
  }
  if (def) for (const b of [...def.branches, { id: '', name: 'Other', description: '' }]) {
    const nodes = def.talents.filter((t) => (b.id ? t.branch === b.id : !def.branches.some((x) => x.id === t.branch))).sort((x, y) => x.tier - y.tier || x.col - y.col);
    if (!nodes.length) continue;
    el('h3', body, { textContent: b.name, title: b.description });
    for (const t of nodes) check(body, t.name + (t.grants ? ' ★' : ''), ctx.powers.rank(t.id) > 0, (v) => stub.setRank(t.id, v ? t.maxRank : 0), t.description, `T${t.tier}`);
  }
  panel.scrollTop = scroll;
}
let dirty = true;
ctx.events.on('loadout:changed', () => (dirty = true));

init();
let last = performance.now(), hudT = 0;
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000)); last = now;
  if (dirty) { dirty = false; buildBar(); buildPanel(); }
  if (!manual) {
    stub.step(Math.max(1e-4, dt * stub.timeScale(dt)));
    renderFrame();
  }
  if ((hudT -= dt) <= 0 && !document.body.classList.contains('nohud')) { hudT = 0.1; updateHud(); }
}
const shotName = params.get('shot');
let shotT = 0, shotLen = 0;
if (shotName && api.showcase.names.includes(shotName)) { shotLen = api.showcase.start(shotName).len; manual = true;
  const play = () => { requestAnimationFrame(play); if ((shotT += 1 / 60) > shotLen + 1) { shotT = 0; api.showcase.start(shotName); } api.showcase.step(1 / 60); renderFrame(); };
  play(); }
stub.step(1 / 60, 2);
renderFrame();
requestAnimationFrame(frame);
