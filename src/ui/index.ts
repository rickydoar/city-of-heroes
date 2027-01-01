import type { GameContext, GameModule, GamePhase } from '@/contracts';
import { TAGLINE, TITLE, type Game } from '@/game/game';
import type { Powers } from '@/game/powers';
import { isPowerId } from '@/game/progression';
import { safe } from '@/game/util';
import { $, $$, esc, h, isCustom, loadSettings, saveSettings, type Screen, type ScreenId, type UI } from './dom';
import { Credits } from './credits';
import { Hud } from './hud';
import { emblem } from './icons';
import { Loadout } from './loadout';
import { Bestiary, heroSummary, Journal, MapScreen, SettingsScreen, statGrid } from './screens';
import { PowerSelect } from './select';
import { Talents } from './talents';
import './style.css';

const NAV: [ScreenId, string, string][] = [['talents', 'Talents', 'T'], ['loadout', 'Abilities', 'K'], ['map', 'Map', 'M'], ['journal', 'Journal', 'J'], ['bestiary', 'Bestiary', 'B'], ['settings', 'Settings', ''], ['credits', 'Credits', '']];
const HOTKEYS: Record<string, ScreenId> = { KeyT: 'talents', KeyK: 'loadout', KeyM: 'map', KeyB: 'bestiary', KeyJ: 'journal' };

function loadFonts() {
  if (document.getElementById('gt-fonts')) return;
  const base = import.meta.env.BASE_URL + 'ui/fonts/';
  const f = (fam: string, file: string, w: number) => `@font-face{font-family:'${fam}';src:url('${base}${file}-latin-${w}-normal.woff2') format('woff2');font-weight:${w};font-display:swap}`;
  const s = document.createElement('style'); s.id = 'gt-fonts';
  s.textContent = [300, 400, 500, 600].map((w) => f('GT Display', 'barlow-condensed', w)).join('') + [400, 500, 600].map((w) => f('GT Sans', 'barlow', w)).join('');
  document.head.appendChild(s);
}

export function createUI(ctx: GameContext): GameModule {
  loadFonts();
  const game = ctx.game as Game, pw = ctx.powers as Powers;
  const root = h('div', 'gt', '', ctx.uiRoot);
  const settings = loadSettings(ctx);
  let fixedDt = 0;
  let screen: ScreenId = 'none', last = performance.now(), lockLostAt = 0, hadLock = false, openedAt = 0;

  const tipEl = h('div', 'tip');
  const ui: UI = {
    ctx, game, pw, root, settings,
    open: (s, a) => open(s, a), close: () => close(),
    sfx: (n) => { safe('sfx', () => ctx.audio?.play(n, { volume: 0.6 })); },
    applySettings: () => apply(),
    tip: (html, x = 0, y = 0) => { tipEl.style.display = html ? 'block' : 'none'; if (html) { tipEl.innerHTML = html; tipEl.style.left = x + 'px'; tipEl.style.top = y + 'px'; } },
    confirm: (title, body, ok, fn) => {
      const m = h('div', 'modal', `<div class="m-box"><h3>${esc(title)}</h3><p>${esc(body)}</p><div><button class="btn" data-r="0">Cancel</button><button class="cta" data-r="1"><span>${esc(ok)}</span></button></div></div>`, root);
      m.addEventListener('click', (e) => { const r = (e.target as HTMLElement).closest<HTMLElement>('[data-r]'); if (!r) return; m.remove(); if (r.dataset.r === '1') fn(); });
    },
  };

  const baseShake = ctx.cam?.shake?.bind(ctx.cam);
  let shakeWrapped = false;
  function apply() {
    saveSettings(settings);
    for (const b of ['master', 'music', 'sfx', 'ambience'] as const) safe('vol', () => ctx.audio.setVolume(b, settings[b]));
    game.difficulty = settings.difficulty;
    const cam = ctx.cam as any, r = ctx.render as any;
    safe('cam settings', () => { if ('sensitivity' in cam && isCustom('sensitivity')) cam.sensitivity = settings.sensitivity; if ('invertY' in cam && isCustom('invertY')) cam.invertY = settings.invertY; if (!isCustom('fov')) return; if ('baseFov' in cam) cam.baseFov = settings.fov; else if ('fov' in cam) cam.fov = settings.fov; });
    if (baseShake && !shakeWrapped && !('shakeScale' in cam)) { shakeWrapped = true; safe('shake', () => { ctx.cam.shake = (i, d) => { if (settings.shake > 0) baseShake(i * settings.shake, d); }; }); }
    if ('shakeScale' in cam) cam.shakeScale = settings.shake;
    if (ctx.quality !== settings.quality) { ctx.quality = settings.quality; safe('quality', () => r.setQuality?.(settings.quality)); }
    scale();
    ctx.events.emitAny('settings:changed', { ...settings });
  }
  function scale() { const k = Math.max(0.62, Math.min(1.6, Math.min(innerWidth / 1600, innerHeight / 900))) * settings.uiScale; root.style.setProperty('--k', String(k)); root.style.fontSize = 16 * k + 'px'; }
  addEventListener('resize', scale);

  // ---------- layers ----------
  const hud = new Hud(ui);
  const cine = h('div', 'cine-layer', '<div class="lb top"></div><div class="lb bot"></div><div class="cine-title"></div><div class="cine-fade"></div><button class="skip hidden">Hold <kbd>Enter</kbd> to skip</button>', root);
  root.appendChild($(hud.el, '.subs')); // subtitles sit above letterboxing
  const select = new PowerSelect(ui);
  const menu = h('div', 'menu hidden', '', root);
  const shell = h('div', 'shell hidden', `<header class="sh-top"><nav>${NAV.map(([id, n]) => `<button data-nav="${id}">${n}</button>`).join('')}</nav><div class="sh-r"><span class="sh-lv"></span><button class="sh-x" data-nav="close"><kbd>Esc</kbd></button></div></header><div class="sh-body"></div>`, root);
  const overlay = h('div', 'overlay hidden', '', root);
  root.appendChild(tipEl);
  const screens: Partial<Record<ScreenId, Screen>> = { talents: new Talents(ui), loadout: new Loadout(ui), map: new MapScreen(ui), bestiary: new Bestiary(ui), settings: new SettingsScreen(ui), journal: new Journal(ui), credits: new Credits(ui) };
  for (const s of Object.values(screens)) { s!.el.classList.add('hidden'); $(shell, '.sh-body').appendChild(s!.el); }
  shell.addEventListener('click', (e) => { const t = (e.target as HTMLElement).closest<HTMLElement>('[data-nav]'); if (!t) return; ui.sfx('ui.click'); if (t.dataset.nav === 'close') back(); else open(t.dataset.nav as ScreenId); });

  // ---------- navigation ----------
  let returnTo: ScreenId = 'none';
  const lock = () => { if (ctx.params.has('nolock')) return; const c = ctx.render?.renderer?.domElement; try { const p: any = c?.requestPointerLock?.(); p?.catch?.(() => {}); } catch { /* needs a gesture */ } };
  const unlock = () => { hadLock = false; if (document.pointerLockElement) document.exitPointerLock(); };
  function hideScreens() { for (const s of Object.values(screens)) if (!s!.el.classList.contains('hidden')) { s!.hide?.(); s!.el.classList.add('hidden'); } shell.classList.add('hidden'); }
  function open(s: ScreenId, arg?: any) {
    const ph = game.state.phase;
    if (ph === 'playing') { openedAt = performance.now(); returnTo = 'none'; game.setPhase('paused'); }
    else if (ph !== 'paused' && ph !== 'menu') return;
    if (screen === 'pause' && s !== 'pause') returnTo = 'pause';
    hideScreens(); screen = s; unlock();
    if (s === 'pause') { returnTo = 'none'; showPause(); return; }
    overlay.classList.add('hidden'); menu.classList.add('hidden');
    const sc = screens[s]!; shell.classList.remove('hidden'); shell.dataset.s = s; shell.classList.toggle('solo', ph === 'menu');
    $$(shell, '.sh-top nav button').forEach((b) => b.classList.toggle('on', b.dataset.nav === s));
    $(shell, '.sh-lv').innerHTML = ph === 'menu' ? '' : `Level <b>${game.state.level}</b>${game.state.talentPoints ? `<em>${game.state.talentPoints} pts</em>` : ''}`;
    sc.el.classList.remove('hidden'); sc.show(arg);
  }
  function close() {
    hideScreens(); overlay.classList.add('hidden'); screen = 'none'; returnTo = 'none';
    if (game.state.phase === 'menu') { showMenu(); return; }
    if (game.state.phase === 'paused') { game.save(); game.setPhase('playing'); lock(); }
  }
  function back() { if (returnTo === 'pause' && screen !== 'pause') open('pause'); else close(); }

  // ---------- title ----------
  const logo = `<div class="logo"><span>${esc(TITLE)}</span></div>`;
  function showMenu() {
    const sv = game.hasSave();
    menu.classList.remove('hidden');
    menu.innerHTML = `<div class="menu-bg"></div><div class="menu-in"><div class="eyebrow">San Francisco</div>${logo}<p class="tagline">${esc(TAGLINE)}</p>
      <nav class="mnav">${sv ? `<button data-a="continue" class="primary"><b>Continue</b><small>Level ${sv.level} · ${sv.powers.owned.map((p) => esc(pw.defs.get(p)?.name ?? p)).join(', ')}</small></button>` : ''}
      <button data-a="new" class="${sv ? '' : 'primary'}"><b>New game</b></button><button data-a="quick"><b>Free roam</b><small>Jump in at any level with any powers</small></button><button data-a="settings"><b>Settings</b></button><button data-a="credits"><b>Credits</b></button></nav></div>
      <div class="quick hidden"></div><footer>Progress saves automatically in this browser. · Map data © OpenStreetMap contributors · Icons by Lorc, Delapouite and contributors, game-icons.net, CC BY 3.0</footer>`;
  }
  const quick = { level: 40, powers: [] as string[] };
  function showQuick() {
    const q = $(menu, '.quick'); q.classList.remove('hidden');
    const max = quick.level >= 40 ? 3 : quick.level >= 20 ? 2 : 1; quick.powers = quick.powers.slice(0, max);
    q.innerHTML = `<h3>Free roam</h3><p>Sessions started here are not saved.</p><label>Level <b>${quick.level}</b></label><input type="range" min="1" max="60" value="${quick.level}" style="--p:${((quick.level - 1) / 59) * 100}%">
      <label>Powers <b>${quick.powers.length}/${max}</b></label><div class="qgrid">${[...pw.defs.values()].map((d) => `<button data-p="${d.id}" class="${quick.powers.includes(d.id) ? 'on' : ''}" style="--c:${d.color}">${emblem(d)}<span>${esc(d.name)}</span></button>`).join('')}</div>
      <button class="cta" data-a="go"><span>Deploy</span></button>`;
    const r = $<HTMLInputElement>(q, 'input');
    r.addEventListener('input', () => { quick.level = Number(r.value); $(q, 'label b').textContent = r.value; r.style.setProperty('--p', ((quick.level - 1) / 59) * 100 + '%'); });
    r.addEventListener('change', showQuick);
  }
  menu.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-a],[data-p]'); if (!t) return; ui.sfx('ui.click');
    if (t.dataset.p) { const i = quick.powers.indexOf(t.dataset.p), max = quick.level >= 40 ? 3 : quick.level >= 20 ? 2 : 1; if (i >= 0) quick.powers.splice(i, 1); else { if (quick.powers.length >= max) quick.powers.shift(); quick.powers.push(t.dataset.p); } showQuick(); return; }
    switch (t.dataset.a) {
      case 'continue': game.load(); lock(); break;
      case 'new': if (game.hasSave()) ui.confirm('Start a new game?', 'Your saved hero will be replaced once you choose a new power.', 'Start over', () => { game.debug = false; game.newGame(); lock(); }); else { game.debug = false; game.newGame(); lock(); } break;
      case 'quick': showQuick(); break;
      case 'go': { const ids = quick.powers.filter(isPowerId); const n = quick.level >= 40 ? 3 : quick.level >= 20 ? 2 : 1; const rest = [...pw.defs.keys()].filter((p) => !ids.includes(p)).sort(() => Math.random() - 0.5); game.startDebug({ level: quick.level, powers: [...ids, ...rest].slice(0, ids.length || n) }); lock(); break; }
      case 'settings': open('settings'); break;
      case 'credits': open('credits'); break;
    }
  });

  // ---------- pause / death / victory ----------
  function showPause() {
    overlay.className = 'overlay pause';
    overlay.innerHTML = `<div class="p-left"><div class="eyebrow">Paused</div><nav class="mnav"><button data-a="resume" class="primary"><b>Resume</b></button>
      ${game.state.pendingPicks ? '<button data-a="pick" class="gold"><b>Choose new power</b></button>' : ''}
      ${NAV.map(([id, n, k]) => `<button data-a="${id}"><b>${n}</b>${k ? `<kbd>${k}</kbd>` : ''}</button>`).join('')}
      <button data-a="quit"><b>${game.debug ? 'End session' : 'Save and quit'}</b></button></nav></div><div class="p-right">${heroSummary(ui)}${statGrid(ui)}</div>`;
  }
  function showDeath() {
    overlay.className = 'overlay death';
    overlay.innerHTML = `<div class="center"><div class="eyebrow">${game.lastHurtBy ? 'Brought down by ' + esc(game.lastHurtBy) : 'The city holds its breath'}</div><h1>Defeated</h1><button class="cta" data-a="respawn"><span>Rise again</span></button></div>`;
  }
  function showVictory() {
    overlay.className = 'overlay victory';
    overlay.innerHTML = `<div class="center"><div class="eyebrow">San Francisco stands</div><h1>The city is safe</h1>${heroSummary(ui)}${statGrid(ui)}<div class="row"><button class="cta" data-a="cont"><span>Keep protecting the city</span></button><button class="btn" data-a="quit">Main menu</button></div></div>`;
  }
  overlay.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a; if (!a) return; ui.sfx('ui.click');
    if (a === 'resume') close(); else if (a === 'respawn') { if (game.canRespawn) { game.respawn(); lock(); } }
    else if (a === 'cont') { game.continueAfterVictory(); lock(); }
    else if (a === 'pick') { close(); game.openPowerSelect(); }
    else if (a === 'quit') { game.save(); screen = 'none'; game.toMenu(); }
    else open(a as ScreenId);
  });

  // ---------- cinematics ----------
  let skipHold = 0, skipDown = false;
  const setCine = (e: any) => {
    if (!e) return;
    if (e.on !== undefined || e.letterbox !== undefined) cine.classList.toggle('on', !!(e.on ?? e.letterbox));
    if (e.title) { const t = $(cine, '.cine-title'); t.innerHTML = `<h2>${esc(e.title)}</h2><p>${esc(e.sub ?? e.subtitle ?? '')}</p>`; t.classList.remove('show'); void t.offsetWidth; t.classList.add('show'); }
    if (e.fade !== undefined) { const f = $(cine, '.cine-fade'); f.style.background = e.fadeColor ?? e.color ?? '#000'; f.style.transitionDuration = (e.duration ?? 0.8) + 's'; f.style.opacity = String(e.fade); }
    if (e.skip !== undefined) $(cine, '.skip').classList.toggle('hidden', !e.skip);
  };
  for (const k of ['cinematic', 'ui:cinematic', 'cinematic:start', 'cutscene']) ctx.events.onAny(k, (e) => setCine(k === 'cinematic:start' ? { on: true, ...(e ?? {}) } : typeof e === 'boolean' ? { on: e } : e));
  ctx.events.onAny('cinematic:end', () => setCine({ on: false, fade: 0 }));
  ctx.events.onAny('ui:fade', (e) => setCine(typeof e === 'number' ? { fade: e } : { fade: e?.alpha ?? e?.amount ?? e?.fade ?? 0, fadeColor: e?.color, duration: e?.duration }));
  ctx.events.onAny('ui:title', (e) => setCine(e));
  for (const k of ['ui:hide', 'hud:hide']) ctx.events.onAny(k, (e) => root.classList.toggle('nohud', e !== false && e?.hide !== false));
  ctx.events.onAny('ui:show', () => root.classList.remove('nohud'));
  ctx.events.onAny('ui:open', (e) => open((e?.screen ?? e) as ScreenId, e?.arg));

  // ---------- phases ----------
  function onPhase(p: GamePhase) {
    root.dataset.phase = p;
    hud.setMode(p);
    if (p !== 'menu') menu.classList.add('hidden');
    if (p !== 'powerSelect') select.hide();
    if (p !== 'paused') { hideScreens(); if (screen !== 'none') screen = 'none'; }
    if (p !== 'dead' && p !== 'victory' && p !== 'paused') overlay.classList.add('hidden');
    $(cine, '.skip').classList.toggle('hidden', !((p === 'intro' || p === 'origin') && game.canSkipIntro));
    cine.classList.toggle('on', p === 'origin');
    if (p !== 'origin' && p !== 'intro') $(cine, '.cine-fade').style.opacity = '0';
    subsHome(p);
    switch (p) {
      case 'menu': unlock(); hud.reset(); showMenu(); break;
      case 'powerSelect': unlock(); select.show(game.offerPowers()); break;
      case 'dead': unlock(); showDeath(); break;
      case 'victory': unlock(); showVictory(); break;
      case 'paused': unlock(); break;
    }
  }
  const subs = $(root, '.subs');
  function subsHome(p: GamePhase) { subs.classList.toggle('hidden', !(p === 'playing' || p === 'intro' || p === 'origin')); }
  ctx.events.on('game:phase', (e) => onPhase(e.phase));

  // ---------- input ----------
  const typing = (e: KeyboardEvent) => { const t = e.target as HTMLInputElement; return t?.tagName === 'INPUT' && t.type !== 'range'; };
  const onKey = (e: KeyboardEvent) => {
    const ph = game.state.phase;
    const modal = $(root, '.modal'); if (modal) { if (e.code === 'Escape') modal.remove(); return; }
    if (e.code === 'Enter' && (ph === 'intro' || ph === 'origin')) { skipDown = true; return; }
    if (e.repeat) return;
    if (ph === 'powerSelect') { e.stopPropagation(); if (e.code === 'Space' || e.code === 'Enter') e.preventDefault(); select.key(e); return; }
    if (ph === 'dead') { if ((e.code === 'Enter' || e.code === 'Space') && game.canRespawn) { game.respawn(); lock(); } return; }
    if (screen !== 'none') {
      if (screens[screen]?.key?.(e)) { e.stopPropagation(); return; }
      if (typing(e)) { e.stopPropagation(); return; }
      if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); back(); }
      else if (HOTKEYS[e.code] && ph === 'paused') { e.stopPropagation(); if (HOTKEYS[e.code] === screen) close(); else open(HOTKEYS[e.code]); }
      return;
    }
    if (ph !== 'playing') return;
    if (e.code === 'Escape' || e.code === 'KeyP') { e.stopPropagation(); open('pause'); }
    else if (HOTKEYS[e.code]) { e.preventDefault(); e.stopPropagation(); open(HOTKEYS[e.code]); }
    else if (e.code === 'KeyN' && game.state.pendingPicks > 0) game.openPowerSelect();
  };
  const onUp = (e: KeyboardEvent) => { if (e.code === 'Enter') skipDown = false; };
  addEventListener('keydown', onKey, true); addEventListener('keyup', onUp, true);
  // Browsers swallow Esc while the pointer is locked; losing the lock mid-play means the player pressed it.
  const onLock = () => {
    if (document.pointerLockElement) { hadLock = true; return; }
    if (hadLock && game.state.phase === 'playing' && performance.now() - lockLostAt > 300) { hadLock = false; lockLostAt = performance.now(); open('pause'); }
    hadLock = false;
  };
  document.addEventListener('pointerlockchange', onLock);
  $(cine, '.skip').addEventListener('click', () => game.skipIntro());

  apply();
  let pending = ctx.params.get('screen');
  if (game.state.phase !== 'boot') onPhase(game.state.phase);

  function frame(dt: number) {
    const now = performance.now(), rdt = fixedDt || Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now;
    const ph = game.state.phase;
    if (pending && ph === 'playing') { const [s, a] = pending.split(':'); pending = null; if (s === 'pause' || screens[s as ScreenId]) open(s as ScreenId, a); }
    if (ph === 'playing') {
      // Gamepad or engine-routed actions that never produced a DOM key event.
      if (ctx.input.pressed('pause')) open('pause'); else if (ctx.input.pressed('talents')) open('talents'); else if (ctx.input.pressed('map')) open('map');
    } else if (ph === 'paused' && screen === 'none' && now - openedAt > 100) open('pause');
    if (skipDown && (ph === 'intro' || ph === 'origin')) { skipHold += rdt; if (skipHold > 0.8) { skipHold = 0; skipDown = false; game.skipIntro(); } } else skipHold = 0;
    hud.update(dt, rdt);
    select.update(rdt);
    if (screen !== 'none') screens[screen]?.update?.(rdt);
    if (ph === 'paused' && screen !== 'none' && screen !== 'pause') { const em = $(shell, '.sh-lv em'); const n = game.state.talentPoints; if (em) { if (n) em.textContent = `${n} pts`; else em.remove(); } }
  }
  // Keep menus alive even if the engine stops ticking while paused.
  let extTick = 0, raf = 0;
  const loop = () => { raf = requestAnimationFrame(loop); if (performance.now() - extTick > 250  && !fixedDt) frame(0); };
  raf = requestAnimationFrame(loop);

  return Object.assign({
    update(dt: number) { extTick = performance.now(); frame(dt); },
    dispose() { cancelAnimationFrame(raf); removeEventListener('keydown', onKey, true); removeEventListener('keyup', onUp, true); removeEventListener('resize', scale); document.removeEventListener('pointerlockchange', onLock); select.hide(); root.remove(); },
  }, { ui, hud, select, open, close, setFixedDt: (d: number) => { fixedDt = d; } });
}
