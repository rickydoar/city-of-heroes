import * as THREE from 'three';
import { POWER_IDS, TREE_COST, type AbilityDef, type Action, type GameContext, type PowerDef, type PowerId, type PowerPack, type Quality, type SlotId, type SynergyDef } from '@/contracts';
import { createStubs, toVec, type VecLike } from './stubs';
import { actorView, createArena } from './scene';

type PackModule = { pack?: PowerPack; updateFx?: (ctx: GameContext, dt: number) => void; [k: string]: any };
const indexMods = import.meta.glob<PackModule>('/src/powers/g/index.ts');
const sideMods = import.meta.glob<PackModule>('/src/powers/g/*.ts');
const fxMods = import.meta.glob<PackModule>('/src/powers/g/vfx/fx.ts');

const $ = (id: string) => document.getElementById(id)!;
const params = new URLSearchParams(location.search);
const flag = (k: string) => params.has(k) && params.get(k) !== '0' && params.get(k) !== 'false';
const showError = (msg: string) => { const e = $('err'); e.style.display = 'block'; e.textContent = msg.slice(0, 600); };
addEventListener('error', (e) => showError(String(e.message)));

async function loadPack(): Promise<{ pack: PowerPack; updateFx?: PackModule['updateFx'] }> {
  const pack: PowerPack = { powers: [], synergies: [] };
  try {
    const load = Object.values(indexMods)[0];
    if (load) { const m = await load(); return { pack: m.pack ?? m.default ?? pack, updateFx: m.updateFx }; }
    // index.ts not written yet: pick up any exported power and synergy definitions
    for (const l of Object.values(sideMods)) {
      const m = await l().catch((e) => { showError(String(e)); return {} as PackModule; });
      for (const v of Object.values(m).flat()) {
        if (v?.talents && v.install && !pack.powers.includes(v)) pack.powers.push(v as PowerDef);
        else if (v?.id && Array.isArray(v.powers) && !pack.synergies.includes(v)) pack.synergies.push(v as SynergyDef);
      }
    }
    const fx = await Object.values(fxMods)[0]?.();
    return { pack, updateFx: fx?.getFx ? (ctx, dt) => fx.getFx(ctx).sync?.(dt) : undefined };
  } catch (e) { console.error(e); showError(`Failed to load @/powers/g: ${e}`); return { pack }; }
}

const quality = (params.get('quality') ?? 'high') as Quality;
const manual = flag('manual');
const setClean = (on: boolean) => document.body.classList.toggle('clean', on);
setClean(flag('clean'));
// ?actors=0 hides all characters, ?actors=hero hides targets only
const actors = params.get('actors');
if (actors === '0' || actors === 'none') actorView.hero = actorView.targets = false;
if (actors === 'hero') actorView.targets = false;

const [{ pack, updateFx }, arena] = await Promise.all([loadPack(), createArena($('app'), quality)]);
const stubs = createStubs({ scene: arena.scene, camera: arena.camera, renderer: arena.renderer, quality, render: arena.render, visuals: arena.visuals, pack, updateFx, params, uiRoot: $('ui') });
stubs.config.catchErrors = true;
stubs.config.freeCasts = flag('free');
arena.attach(stubs);
const { ctx } = stubs;

const level = Number(params.get('level') ?? 40);
const mastery = params.has('mastery') ? Number(params.get('mastery')) : 0.5;
const ids = (params.get('powers')?.split(',').filter(Boolean) as PowerId[] | undefined) ?? pack.powers.map((p) => p.id);
const loadout = (p: PowerId[] = ids, m = mastery, lv = level) => stubs.setLoadout(p, stubs.autoRanks(p, Math.round(m * TREE_COST)), lv);
loadout();
if (params.get('spawn') !== '0') arena.populate();
if (params.has('time')) ctx.render.setTimeOfDay(Number(params.get('time')));
if (params.has('storm')) ctx.render.setWeather({ storm: Number(params.get('storm')) }, 0);

// ---------------------------------------------------------------- HUD
const KEY: Record<SlotId, string> = { primary: 'LMB', secondary: 'RMB', slot1: '1', slot2: '2', slot3: '3', slot4: '4', slot5: '5', slot6: '6', synergy1: 'Q', synergy2: 'E', utility: 'R' };
const esc = (s: string) => String(s ?? '').replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const iconHtml = (a: { icon?: string; name: string }) => !a.icon ? esc(a.name.slice(0, 2)) : a.icon.trim().startsWith('<') ? a.icon : `<img src="${esc(a.icon)}">`;
const colorOf = (a: AbilityDef) => ctx.powers.defs.get(a.powerId as PowerId)?.color ?? (a.powerId === 'synergy' ? '#e0b050' : '#bbb');
let slotEls: { el: HTMLElement; cd: HTMLElement; t: HTMLElement }[] = [];
function buildBar() {
  $('bar').innerHTML = '';
  slotEls = ctx.powers.slots().map((s) => {
    const el = document.createElement('div'); el.className = 'slot' + (s.ability ? '' : ' empty');
    el.innerHTML = `<b>${KEY[s.slot]}</b>${s.ability ? iconHtml(s.ability) : ''}<div class="cd"></div><span class="cdt"></span>`;
    if (s.ability) { el.style.color = colorOf(s.ability); el.title = s.ability.name; }
    $('bar').appendChild(el);
    return { el, cd: el.querySelector('.cd')!, t: el.querySelector('.cdt')! };
  });
  $('stats').textContent = `Lv ${ctx.game.state.level} · ` + (ctx.powers.owned().map((p) => `${ctx.powers.defs.get(p)?.name ?? p} ${ctx.powers.invested(p)}`).join(' · ') || 'no powers') + (stubs.config.freeCasts ? ' · free' : '');
}
function updateHud() {
  if (document.body.classList.contains('clean')) return;
  const p = ctx.player;
  $('hp').style.width = `${(100 * p.health) / p.maxHealth}%`; $('en').style.width = `${(100 * p.energy) / p.maxEnergy}%`;
  ctx.powers.slots().forEach((s, i) => {
    const e = slotEls[i]; if (!e || !s.ability) return;
    e.cd.style.height = s.cooldownMax && !stubs.config.freeCasts ? `${(100 * s.cooldown) / s.cooldownMax}%` : '0';
    e.t.textContent = s.cooldown > 0.95 && !stubs.config.freeCasts ? s.cooldown.toFixed(0) : '';
    e.el.classList.toggle('on', s.active); e.el.classList.toggle('off', !s.usable && s.cooldown <= 0);
  });
  const err = stubs.errors[stubs.errors.length - 1]; if (err) showError(`${err.where}: ${err.error?.stack ?? err.error}`);
}
let tipT = 0;
const tip = (t: string) => { $('tip').textContent = t; clearTimeout(tipT); tipT = window.setTimeout(() => ($('tip').textContent = ''), 1800); };
ctx.events.on('ability:cast', (e) => { if (e.powerId !== 'base') tip(stubs.findAbility(e.abilityId)?.name ?? e.abilityId); });
ctx.events.on('notify', (e) => tip(e.text));

const panel = $('talents');
const reapply = (p = ctx.powers.owned(), r = stubs.ranks(), lv = ctx.game.state.level) => stubs.setLoadout(p, r, lv);
function buildPanel() {
  const owned = ctx.powers.owned(), ranks = stubs.ranks();
  const all = [...new Set<PowerId>([...ctx.powers.defs.keys(), ...POWER_IDS])];
  let h = `<div class="row"><b>Powers</b>${all.map((p) => `<button data-p="${p}" class="${owned.includes(p) ? 'sel' : ''}" style="${ctx.powers.defs.has(p) ? '' : 'opacity:.55'}">${esc(ctx.powers.defs.get(p)?.name ?? p)}</button>`).join('')}</div>
  <div class="row">Level <input id="lv" type="number" min="1" max="60" value="${ctx.game.state.level}"> Mastery
  ${[0, 0.25, 0.5, 0.75, 1].map((m) => `<button data-m="${m}">${m * 100}%</button>`).join('')}
  <button data-x="free" class="${stubs.config.freeCasts ? 'sel' : ''}">Free casts</button><button data-x="reset">Reset arena</button>
  <button data-x="storm">Storm</button><button data-x="clear">Clear sky</button><button data-x="close">Close (T)</button></div>`;
  const syn = ctx.powers.activeSynergies();
  if (syn.length) h += `<div class="row"><b>Synergies</b> ${syn.map((s) => `<span title="${esc(s.description)}">${esc(s.name)}</span>`).join(' · ')}</div>`;
  for (const p of owned) {
    const d = ctx.powers.defs.get(p); if (!d) continue;
    h += `<h3 style="color:${esc(d.color)}">${esc(d.name)} — ${ctx.powers.invested(p)}/${TREE_COST}</h3><div class="cols">`;
    for (const b of d.branches) {
      h += `<div><b>${esc(b.name)}</b>`;
      for (const t of d.talents.filter((t) => t.branch === b.id).sort((a, c) => a.tier - c.tier || a.col - c.col)) {
        const r = ranks[t.id] ?? 0;
        h += `<button class="node ${r ? 'sel' : ''} ${t.capstone ? 'cap' : ''}" data-n="${esc(t.id)}" data-max="${t.maxRank || 1}"><b>${esc(t.name)}</b>${t.maxRank > 1 ? ` ${r}/${t.maxRank}` : ''}${t.grants ? ' ★' : ''}<small>${esc(t.description)}</small></button>`;
      }
      h += '</div>';
    }
    h += '</div>';
  }
  const top = panel.scrollTop; panel.innerHTML = h; panel.scrollTop = top;
}
panel.addEventListener('click', (ev) => {
  const b = (ev.target as HTMLElement).closest('button'); if (!b) return;
  const { p, m, n, max, x } = b.dataset; const owned = ctx.powers.owned();
  if (p) { const id = p as PowerId; reapply(owned.includes(id) ? owned.filter((o) => o !== id) : [...owned, id], { ...stubs.ranks(), ...(owned.includes(id) ? {} : stubs.autoRanks([id], 10)) }); }
  if (m) loadout(owned, Number(m), ctx.game.state.level);
  if (n) stubs.setRank(n, ((ctx.powers.rank(n) + 1) % (Number(max) + 1)));
  if (x === 'free') { stubs.config.freeCasts = !stubs.config.freeCasts; buildBar(); buildPanel(); }
  if (x === 'reset') reset();
  if (x === 'storm') ctx.render.setWeather({ storm: 1, overcast: 0.5 });
  if (x === 'clear') ctx.render.setWeather({});
  if (x === 'close') togglePanel(false);
});
panel.addEventListener('change', (ev) => { const t = ev.target as HTMLInputElement; if (t.id === 'lv') reapply(undefined, undefined, Number(t.value) || 1); });
function togglePanel(on = !panel.classList.contains('open')) { panel.classList.toggle('open', on); stubs.input.clear(); if (on) buildPanel(); }
ctx.events.on('loadout:changed', () => { buildBar(); if (panel.classList.contains('open')) buildPanel(); });
buildBar();

// ---------------------------------------------------------------- input
const KEYS: Record<string, Action> = {
  KeyW: 'forward', KeyS: 'back', KeyA: 'left', KeyD: 'right', ArrowUp: 'forward', ArrowDown: 'back', ArrowLeft: 'left', ArrowRight: 'right',
  ShiftLeft: 'sprint', ShiftRight: 'sprint', Space: 'jump', KeyC: 'descend', ControlLeft: 'dodge', ControlRight: 'dodge', AltLeft: 'dodge',
  Digit1: 'slot1', Digit2: 'slot2', Digit3: 'slot3', Digit4: 'slot4', Digit5: 'slot5', Digit6: 'slot6', KeyQ: 'synergy1', KeyE: 'synergy2', KeyR: 'utility', KeyF: 'interact',
};
function reset() { const cam = fixedCam; stubs.clear(); arena.populate(); if (cam) setCamera(cam.pos, cam.target); }
addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement).tagName === 'INPUT') return;
  if (e.code === 'KeyT' && !e.repeat) return togglePanel();
  if (e.code === 'Escape') return togglePanel(false);
  if (panel.classList.contains('open')) return;
  if (e.code === 'KeyG' && !e.repeat) ctx.kit.perform('melee');
  if (e.code === 'KeyN' && !e.repeat) reset();
  if (e.code === 'KeyH' && !e.repeat) setClean(!document.body.classList.contains('clean'));
  if (e.code === 'KeyK' && !e.repeat) { stubs.config.freeCasts = !stubs.config.freeCasts; buildBar(); }
  const a = KEYS[e.code]; if (a || e.ctrlKey) e.preventDefault();
  if (a && !e.repeat) stubs.input.set(a, true);
});
addEventListener('keyup', (e) => { const a = KEYS[e.code]; if (a) stubs.input.set(a, false); });
addEventListener('blur', () => stubs.input.clear());

// Click or hold still to cast; drag to look.
const cv = arena.renderer.domElement;
type Drag = { a: Action | null; x: number; y: number; moved: boolean; fired: boolean; timer: number };
let drag: Drag | null = null;
cv.addEventListener('contextmenu', (e) => e.preventDefault());
cv.addEventListener('mousedown', (e) => {
  const a: Action | null = e.button === 0 ? 'primary' : e.button === 2 ? 'secondary' : null;
  const d: Drag = (drag = { a, x: e.clientX, y: e.clientY, moved: false, fired: false, timer: 0 });
  d.timer = window.setTimeout(() => { if (drag === d && !d.moved && a) { d.fired = true; stubs.input.set(a, true); } }, 160);
});
addEventListener('mousemove', (e) => {
  if (!drag) return;
  if (!drag.moved && !drag.fired && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 5) drag.moved = true;
  if (drag.moved || drag.fired) { ctx.cam.yaw -= e.movementX * 0.004; ctx.cam.pitch = THREE.MathUtils.clamp(ctx.cam.pitch - e.movementY * 0.004, -1.3, 1.2); }
});
addEventListener('mouseup', () => {
  if (!drag) return; clearTimeout(drag.timer);
  if (drag.a && !drag.moved) { if (drag.fired) stubs.input.set(drag.a, false); else stubs.input.tap(drag.a); }
  drag = null;
});
cv.addEventListener('wheel', (e) => { ctx.cam.distance = THREE.MathUtils.clamp(ctx.cam.distance + e.deltaY * 0.005, 2, 40); }, { passive: true });
addEventListener('resize', () => arena.resize(innerWidth, innerHeight));

// ---------------------------------------------------------------- loop & debug handle
let fixedCam: { pos: THREE.Vector3; target: THREE.Vector3 } | null = null;
/** Pin the camera for capture. setCamera(null) returns to the follow camera. */
function setCamera(pos: VecLike | null, target: VecLike = [0, 1, 0], fov?: number) {
  if (fov) { arena.camera.fov = fov; arena.camera.updateProjectionMatrix(); stubs.setBaseFov(fov); }
  if (!pos) { fixedCam = null; ctx.cam.setCinematic(null); }
  else {
    const c = (fixedCam = { pos: toVec(pos), target: toVec(target) });
    ctx.cam.setCinematic((_dt, cam) => { cam.position.copy(c.pos); cam.lookAt(c.target); });
  }
  stubs.updateCamera();
}
const draw = () => { arena.draw(); updateHud(); };
function tick(dt: number, real = dt) { stubs.step(dt); arena.update(real); }
function step(dt = 1 / 60, render = true) { tick(dt); if (render) draw(); }
function advance(sec: number, dt = 1 / 30, render = true) { const n = Math.max(1, Math.round(sec / dt)); for (let i = 0; i < n; i++) tick(dt); if (render) draw(); }

let paused = manual, speed = 1, last = performance.now();
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
  if (paused) return;
  tick(arena.timeScale(dt) * speed, dt * speed); draw();
}

const game = {
  ctx, stubs, arena, THREE, ready: true, manual,
  step, advance, render: draw, reset, setCamera, setClean, loadout,
  cast: stubs.cast, press: stubs.press, release: stubs.release, move: stubs.move, setAim: stubs.setAim,
  setLoadout: stubs.setLoadout, spawnMonster: stubs.spawnMonster, spawnProp: stubs.spawnProp, clear: stubs.clear,
  stats: stubs.stats,
  setActors(hero: boolean, targets = hero) { actorView.hero = hero; actorView.targets = targets; tick(0); },
  pause(p = true) { paused = p; },
  setSpeed(s: number) { speed = s; },
  togglePanel,
};
(window as any).__game = game;
step(1 / 60);
if (!manual) requestAnimationFrame((t) => { last = t; frame(t); });
