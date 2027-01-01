import * as THREE from 'three';
import { MAX_LEVEL, POWER_PICK_LEVELS, SYNERGY_COST, type DamageType, type Entity, type Objective, type SlotId, type SynergyDef, type Vec3 } from '@/contracts';
import { clamp } from '@/game/util';
import { cap, DMG_COLOR, dmgChip, esc, fmtDist, fmtNum, fmtTime, h, html, KIND_CSS, retrigger, text, $, type UI } from './dom';
import { icon } from './icons';
import { abilityIcon } from './talents';
import { allMarkers, drawMarker, drawPlayer, mapImage } from './mapdraw';

const _v = new THREE.Vector3();
interface SlotEl { el: HTMLElement; ico: HTMLElement; key: HTMLElement; cd: HTMLElement; cdt: HTMLElement; pips: HTMLElement; id: string | null; wasCd: boolean }
interface Bar { el: HTMLElement; fill: HTMLElement; lag: HTMLElement; lagV: number; seen: number; st: HTMLElement; y?: number }
interface Num { el: HTMLElement; p: Vec3; t: number; vx: number; target: Entity | null; total: number; life: number; lane: number }

export function weakRes(ctx: UI['ctx'], e: Entity): { weak: DamageType[]; res: DamageType[] } {
  const info = ctx.monsters?.catalog?.find((m) => m.kind === e.kind);
  const r = Object.entries(e.resist ?? {}) as [DamageType, number][];
  const weak = r.filter(([, v]) => v > 1.05).sort((a, b) => b[1] - a[1]).map(([k]) => k);
  const res = r.filter(([, v]) => v < 0.95).sort((a, b) => a[1] - b[1]).map(([k]) => k);
  return { weak: weak.length ? weak : info?.weaknesses ?? [], res: res.length ? res : info?.resistances ?? [] };
}

export class Hud {
  el: HTMLElement;
  private q: (s: string) => HTMLElement;
  private slots = new Map<SlotId, SlotEl>();
  private bars = new Map<Entity, Bar>();
  private nums: Num[] = [];
  private numPool: HTMLElement[] = [];
  private marks: HTMLElement[] = [];
  private mm: CanvasRenderingContext2D; private comp: CanvasRenderingContext2D;
  private hpLag = 1; private t = 0; private slowT = 0; private mapT = 0;
  private target: Entity | null = null; private targetT = 0;
  private banners: { html: string; cls: string; dur: number }[] = []; private bannerT = 0;
  private lines: any[] = []; private lineT = 0;
  private hurt = 0; private district = ''; private objKey = '';
  private extra: Objective[] = [];
  prompt: { text: string; key?: string; progress?: number } | null = null;
  private dmgDirs: { el: HTMLElement; src: Vec3; t: number }[] = [];
  private W = innerWidth; private H = innerHeight;
  private fpsN = 0; private fpsT = 0;

  constructor(private ui: UI) {
    const { ctx } = ui;
    this.el = h('div', 'hud hidden', `
      <div class="vignette"></div><div class="hurt"></div><div class="lowhp"></div>
      <div class="world-layer"><div class="bars"></div><div class="marks"></div><div class="nums"></div></div>
      <div class="dirs"></div>
      <div class="reticle"><i></i><b></b></div>
      <div class="compass"><canvas width="1040" height="64"></canvas><div class="needle"></div></div>
      <div class="loc"><div class="loc-name"></div><div class="loc-sub"></div></div>
      <div class="target"><div class="tg-top"><span class="tg-lv"></span><span class="tg-name"></span><span class="tg-hp"></span></div><div class="bar"><i class="lag"></i><i class="fill"></i></div><div class="tg-chips"></div></div>
      <div class="bossbar"><div class="bb-name"></div><div class="bar"><i class="lag"></i><i class="fill"></i><s></s></div><div class="tg-chips"></div></div>
      <div class="tl"><div class="minimap"><canvas width="440" height="440"></canvas><div class="mm-ring"></div></div>
        <div class="citymeter">${icon('city')}<div><label>City Integrity <b></b></label><div class="bar"><i class="fill"></i></div></div></div></div>
      <div class="tracker"></div>
      <div class="feed"></div>
      <div class="toasts"></div>
      <div class="banner"></div>
      <div class="prompt"></div>
      <div class="subs"></div>
      <div class="bl"><div class="callout"></div>
        <div class="vitals">
          <div class="lvl"><svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" class="bg"/><circle cx="32" cy="32" r="28" class="fg" pathLength="100"/></svg><b>1</b><small>LVL</small></div>
          <div class="vb">
            <div class="vrow top"><label>Health</label><span class="hp-t"></span></div><div class="vrow"><div class="bar hp"><i class="lag"></i><i class="fill"></i><i class="shield"></i></div></div>
            <div class="vrow"><div class="bar en"><i class="fill"></i></div><span class="en-t"></span></div>
            
          </div>
        </div>
</div>
      <div class="bottom"><div class="statuses"></div>
        <div class="hotbar"></div>
        <div class="xpline"><i></i></div>
      </div>
      <div class="hints"></div>
      <div class="fps"></div>`, ui.root);
    const cache = new Map<string, HTMLElement>();
    this.q = (s) => { let e = cache.get(s); if (!e) cache.set(s, (e = $(this.el, s))); return e; };
    this.q('.subs');
    this.mm = (this.q('.minimap canvas') as HTMLCanvasElement).getContext('2d')!;
    this.comp = (this.q('.compass canvas') as HTMLCanvasElement).getContext('2d')!;

    const bar = this.q('.hotbar');
    const groups: [string, SlotId[]][] = [['g-mouse', ['primary', 'secondary']], ['g-num', ['slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6']], ['g-syn', ['synergy1', 'synergy2']], ['g-util', ['utility']]];
    for (const [g, list] of groups) {
      const ge = h('div', 'hgroup ' + g, '', bar);
      for (const s of list) {
        const el = h('div', 'slot empty', '<div class="ico"></div><div class="cd"></div><div class="cdt"></div><div class="pips"></div><div class="key"></div>', ge);
        this.slots.set(s, { el, ico: $(el, '.ico'), key: $(el, '.key'), cd: $(el, '.cd'), cdt: $(el, '.cdt'), pips: $(el, '.pips'), id: null, wasCd: false });
      }
    }

    const ev = ctx.events;
    ev.on('entity:damaged', (e) => this.onDamage(e.target, e.dealt, e.effectiveness, e.info));
    ev.on('xp:gained', (e) => this.feed(`<b>+${fmtNum(e.amount)} XP</b> ${esc(e.reason)}`, 'xp'));
    ev.on('level:up', (e) => {
      const pickAt = e.level > 1 && (POWER_PICK_LEVELS as readonly number[]).includes(e.level);
      this.banner(`<small>Level up</small><h1>${e.level}</h1><p>+1 Talent Point${pickAt ? ' · A new power awakens' : ''}</p>`, 'levelup', 3.2, true);
    });
    ev.on('notify', (e) => { if (e.kind === 'boss') this.banner(`<h2>${esc(e.text)}</h2>`, 'bossn', 3); else this.toast(e.text, e.kind ?? 'info'); });
    ev.on('challenge:started', (e) => this.banner(`<small>Mission started</small><h2>${esc(e.title)}</h2>`, 'start', 2.6));
    ev.on('challenge:completed', (e) => { this.banner(`<small>Mission complete</small><h2>${esc(e.title)}</h2>${e.xp ? `<p>+${fmtNum(e.xp)} XP</p>` : ''}`, 'done', 3.4); ui.sfx('ui.success'); });
    ev.on('challenge:failed', (e) => this.banner(`<small>Mission failed</small><h2>${esc(e.title)}</h2>`, 'fail', 3));
    ev.on('boss:spawned', (e) => this.banner(`<small>Warning · Apex threat</small><h2>${esc((e.entity as any).title ?? e.entity.name)}</h2>`, 'bossn', 3.5));
    ev.on('loadout:changed', () => this.refreshSlots());
    ev.onAny('ability:unlocked', (e) => this.toast(`New ability: <b>${esc(e.ability.name)}</b>${e.slot ? ` <kbd>${esc(ui.pw.bindings.label(e.slot))}</kbd>` : ' · assign it in the ability bar'}`, 'reward', true));
    ev.onAny('synergy:available', (e) => {
      const list: SynergyDef[] = e.synergies, one = list.length === 1;
      const cost = `${SYNERGY_COST} talent point${one ? '' : ' each'}`;
      this.banner(`<small>${one ? 'Synergy available' : `${list.length} synergies available`}</small><h2>${list.map((s) => esc(s.name)).join(' · ')}</h2><p>Press <kbd>T</kbd> to learn ${one ? 'it' : 'them'} for ${cost}</p>`, 'syn', 5);
      ui.sfx('ui.synergy');
    });
    ev.onAny('synergy:unlocked', (e) => { this.banner(`<small>Synergy learned</small><h2>${esc(e.synergy.name)}</h2><p>${e.synergy.powers.map((p: any) => esc(ui.pw.defs.get(p)?.name ?? p)).join(' + ')}</p>`, 'syn', 3.6); ui.sfx('ui.synergy'); });
    ev.onAny('ability:denied', (e) => { const s = this.slots.get(e.slot); if (s) retrigger(s.el, 'deny'); if (e.reason === 'energy') retrigger(this.q('.bar.en'), 'deny'); });
    for (const k of ['story:line', 'dialogue', 'subtitle', 'ui:subtitle', 'missions:dialogue', 'dialog']) ev.onAny(k, (e) => this.say(e));
    for (const k of ['story:chapter', 'ui:banner', 'missions:chapter', 'chapter:started']) ev.onAny(k, (e) => e && this.banner(`<small>${esc(e.act ?? e.kicker ?? e.subtitle ?? e.sub ?? '')}</small><h2>${esc(e.title ?? e.text ?? '')}</h2>${e.brief ?? e.body ? `<p>${esc(e.brief ?? e.body)}</p>` : ''}`, 'chapter', 4.5));
    for (const k of ['ui:prompt', 'interact:prompt', 'interaction:prompt', 'prompt']) ev.onAny(k, (e) => { this.prompt = !e ? null : typeof e === 'string' ? { text: e } : e.text || e.label ? { text: e.text ?? e.label, key: e.key, progress: e.progress } : null; });
    ev.onAny('game:reset', () => this.reset());
    addEventListener('resize', () => { this.W = innerWidth; this.H = innerHeight; });
  }

  reset() {
    for (const b of this.bars.values()) b.el.remove(); this.bars.clear();
    for (const n of this.nums) n.el.remove(); this.nums = [];
    this.banners = []; this.bannerT = 0; this.lines = []; this.lineT = 0; this.prompt = null; this.target = null; this.district = '';
    for (const s of ['.feed', '.toasts', '.subs', '.banner']) this.q(s).innerHTML = '';
    this.q('.banner').className = 'banner';
  }

  // ---------- messages ----------
  toast(msg: string, kind = 'info', raw = false) {
    const box = this.q('.toasts');
    const t = h('div', 'toast ' + kind, `<i></i><span>${raw ? msg : esc(msg)}</span>`, box);
    while (box.children.length > 4) box.firstElementChild!.remove();
    setTimeout(() => t.classList.add('out'), 4200); setTimeout(() => t.remove(), 4700);
  }
  private feed(s: string, cls: string) {
    const box = this.q('.feed'); const f = h('div', 'fi ' + cls, s); box.prepend(f);
    while (box.children.length > 5) box.lastElementChild!.remove();
    setTimeout(() => f.remove(), 3500);
  }
  banner(s: string, cls: string, dur: number, replaceSame = false) {
    if (replaceSame) { this.banners = this.banners.filter((b) => b.cls !== cls); if (this.bannerT > 0 && this.q('.banner').classList.contains(cls)) this.bannerT = 0; }
    if (this.banners.length > 3) this.banners.shift();
    this.banners.push({ html: s, cls, dur });
  }
  say(e: any) {
    if (!e) { this.lines = []; this.lineT = 0; this.q('.subs').innerHTML = ''; return; }
    const l = typeof e === 'string' ? { text: e } : e;
    const tx = l.text ?? l.line ?? l.message; if (!tx) return;
    if (l.interrupt || l.clear) { this.lines = []; this.lineT = 0; }
    this.lines.push({ who: l.who ?? l.speaker ?? l.name ?? '', text: tx, dur: l.dur ?? l.duration ?? clamp(tx.length * 0.065, 2.5, 8), color: l.color });
    if (this.lines.length > 4) this.lines.shift();
  }

  // ---------- combat feedback ----------
  private onDamage(t: Entity, dealt: number, eff: number, info: any) {
    const { ctx, settings } = this.ui, p = ctx.player;
    if (dealt <= 0) return;
    if (t === p) {
      this.hurt = Math.min(1, this.hurt + 0.25 + (dealt / p.maxHealth) * 4);
      if (info.source && info.source !== p && this.dmgDirs.length < 6) this.dmgDirs.push({ el: h('i', '', '', this.q('.dirs')), src: info.source.position, t: 1 });
      return;
    }
    const mine = info.source === p || info.source?.team === 'player' || info.source?.team === 'ally';
    if (!mine) return;
    if (t.team === 'monster') { this.target = t; this.targetT = 5; const b = this.bar(t); b.seen = this.t; }
    if (!settings.damageNumbers) return;
    const dot = info.tags?.includes('dot');
    const recent = this.nums.find((n) => n.target === t && n.t < (dot ? 0.7 : 0.25));
    if (recent) { recent.total += dealt; recent.el.firstChild!.textContent = fmtNum(recent.total); return; }
    if (this.nums.length > 24) this.freeNum(0);
    const prev = this.nums.filter((n) => n.target === t).pop();
    const lane = prev ? (prev.lane + 1) % 3 : 0;
    const el = this.numPool.pop() ?? h('div', 'num', '<span></span><em></em>');
    const cls = eff > 1.05 ? 'weak' : eff < 0.95 ? 'res' : '';
    const big = dealt > t.maxHealth * 0.3 || info.tags?.includes('crit');
    el.className = `num ${cls} ${big ? 'big' : ''} ${dot ? 'dot' : ''}`;
    el.style.setProperty('--c', DMG_COLOR[info.type as DamageType] ?? '#fff');
    el.children[0].textContent = fmtNum(dealt); el.children[1].textContent = cls === 'weak' ? 'WEAK' : cls === 'res' ? 'RESIST' : '';
    this.q('.nums').appendChild(el);
    this.nums.push({ el, p: (info.point && !info.tags?.includes('aoe') ? info.point.clone() : t.position.clone().setY(t.position.y + t.height * 0.8)), t: 0, vx: (Math.random() - 0.5) * 40, target: t, total: dealt, life: big ? 1.3 : 1, lane });
    if (!dot) retrigger(this.q('.reticle'), t.alive ? 'hit' : 'kill');
  }
  private freeNum(i: number) { const n = this.nums[i]; n.el.remove(); this.numPool.push(n.el); this.nums.splice(i, 1); }

  private myTypes(): Set<DamageType> {
    const s = new Set<DamageType>(); for (const id of this.ui.pw.owned()) s.add(this.ui.pw.defs.get(id)!.damageType);
    const mt = this.ui.ctx.kit?.stats?.meleeType; if (mt) s.add(mt); return s;
  }
  private bar(e: Entity): Bar {
    let b = this.bars.get(e); if (b) return b;
    const { weak, res } = weakRes(this.ui.ctx, e), mine = this.myTypes();
    const elite = e.tags.has('elite'), diff = e.level - this.ui.game.state.level;
    const hint = [...weak.slice(0, 3).map((w) => `<span class="w ${mine.has(w) ? 'mine' : ''}" style="--c:${DMG_COLOR[w]}">${icon(w)}</span>`), ...res.filter((r) => mine.has(r)).slice(0, 2).map((r) => `<span class="r" style="--c:${DMG_COLOR[r]}">${icon(r)}</span>`)].join('');
    const el = h('div', `ebar ${elite ? 'elite' : ''}`, `<div class="eb-top"><span class="eb-lv ${diff >= 5 ? 'skull' : diff >= 3 ? 'hard' : ''}">${diff >= 8 ? icon('skull') : e.level}</span><span class="eb-n">${esc(e.name)}</span></div><div class="bar"><i class="lag"></i><i class="fill"></i></div><div class="eb-h">${hint}<span class="eb-s"></span></div>`, this.q('.bars'));
    b = { el, fill: $(el, '.fill'), lag: $(el, '.lag'), lagV: 1, seen: -99, st: $(el, '.eb-s') };
    this.bars.set(e, b); return b;
  }

  private proj(p: Vec3, up = 0): { x: number; y: number; vis: boolean } {
    _v.set(p.x, p.y + up, p.z).project(this.ui.ctx.camera);
    return { x: (_v.x * 0.5 + 0.5) * this.W, y: (-_v.y * 0.5 + 0.5) * this.H, vis: _v.z < 1 && _v.z > -1 };
  }

  refreshSlots() {
    const { pw } = this.ui;
    for (const s of pw.slots()) {
      const v = this.slots.get(s.slot)!; const a = s.ability;
      text(v.key, pw.bindings.label(s.slot));
      v.id = a?.id ?? null;
      v.el.classList.toggle('empty', !a);
      v.ico.innerHTML = a ? abilityIcon(a) : '';
      v.el.style.setProperty('--c', pw.colorOf(a));
      const enh = a ? pw.enhancementsFor(a) : [];
      v.el.classList.toggle('enh', enh.length > 0 && a?.powerId === 'base');
      v.el.classList.toggle('syn', a?.powerId === 'synergy');
      v.pips.innerHTML = enh.length ? `<em>+${enh.length}</em>` : '';
    }
    const any = (ids: SlotId[]) => ids.some((i) => this.slots.get(i)!.id);
    this.q('.g-syn').classList.toggle('hidden', !any(['synergy1', 'synergy2']));
    this.q('.g-util').classList.toggle('hidden', !any(['utility']));
  }

  setMode(phase: string) {
    this.el.classList.toggle('hidden', !(phase === 'playing' || phase === 'intro' || phase === 'origin'));
    this.el.classList.toggle('cine', phase === 'origin');
    this.el.classList.toggle('intro', phase === 'intro');
    if (phase === 'playing') this.refreshSlots();
  }

  // ---------- frame ----------
  update(dt: number, rdt: number) {
    if (this.el.classList.contains('hidden')) return;
    this.t += dt;
    const { ctx, game, settings } = this.ui, p = ctx.player, s = game.state;

    // subtitles & banners run in every visible mode
    if ((this.lineT -= rdt) <= 0) {
      const l = this.lines.shift(), box = this.q('.subs');
      if (l) { this.lineT = l.dur; box.innerHTML = settings.subtitles ? `<div class="sub">${l.who ? `<b style="${l.color ? 'color:' + esc(l.color) : ''}">${esc(l.who)}</b>` : ''}<span>${esc(l.text)}</span></div>` : ''; }
      else if (box.firstChild) box.innerHTML = '';
    }
    if ((this.bannerT -= rdt) <= 0) {
      const b = this.banners.shift(), el = this.q('.banner');
      if (b) { this.bannerT = this.banners.length ? b.dur * 0.7 : b.dur; el.className = 'banner'; el.innerHTML = `<div class="bn">${b.html}</div>`; el.style.setProperty('--d', this.bannerT + 's'); retrigger(el, 'show'); el.classList.add(b.cls); }
      else if (el.firstChild) { el.className = 'banner'; el.innerHTML = ''; }
    }
    if (s.phase === 'origin') return;

    this.slowT -= rdt; const slow = this.slowT <= 0; if (slow) { this.slowT = 0.2; this.extra = game.markers(); }

    // vitals
    const hp = clamp(p.health / Math.max(1, p.maxHealth), 0, 1), en = clamp(p.energy / Math.max(1, p.maxEnergy), 0, 1);
    this.hpLag = hp > this.hpLag ? hp : Math.max(hp, this.hpLag - rdt * 0.35);
    this.q('.hp .fill').style.transform = `scaleX(${hp})`; this.q('.hp .lag').style.transform = `scaleX(${this.hpLag})`;
    const sh = p.statuses.get('shield'); this.q('.hp .shield').style.transform = `scaleX(${sh ? clamp(sh.magnitude / p.maxHealth, 0, 1) : 0})`;
    this.q('.en .fill').style.transform = `scaleX(${en})`;
    text(this.q('.hp-t'), `${Math.ceil(p.health)} / ${Math.round(p.maxHealth)}`); text(this.q('.en-t'), `${Math.floor(p.energy)}`);
    this.q('.hp').classList.toggle('low', hp < 0.3);
    this.hurt = Math.max(0, this.hurt - rdt * 1.8);
    this.q('.hurt').style.opacity = String(this.hurt * 0.8);
    this.q('.lowhp').style.opacity = hp < 0.35 ? String((0.35 - hp) * 2.8 * (0.75 + Math.sin(this.t * 5) * 0.25)) : '0';

    // hotbar
    for (const st of this.ui.pw.slots()) {
      const v = this.slots.get(st.slot)!;
      if ((st.ability?.id ?? null) !== v.id) { this.refreshSlots(); break; }
      if (!st.ability) continue;
      const cd = st.cooldown > 0 && st.cooldownMax > 0.6;
      const f = cd ? st.cooldown / st.cooldownMax : 0;
      v.cd.style.setProperty('--f', f.toFixed(3));
      text(v.cdt, cd && st.cooldownMax > 1.5 ? (st.cooldown < 1 ? st.cooldown.toFixed(1) : String(Math.ceil(st.cooldown))) : '');
      if (v.wasCd && !cd && st.cooldownMax > 1.5) retrigger(v.el, 'ready');
      v.wasCd = cd;
      v.el.classList.toggle('oncd', cd); v.el.classList.toggle('active', st.active); v.el.classList.toggle('noen', !st.usable && !cd);
      if (st.active && st.ability.kind === 'charge') v.el.style.setProperty('--ch', String(clamp(((st as any).heldFor ?? 0) / ((st.ability as any).maxCharge ?? 2), 0, 1)));
    }

    if (slow) this.slow();
    this.drawWorld(rdt);
    this.drawCompass();
    if ((this.mapT -= rdt) <= 0) { this.mapT = 1 / 30; this.drawMinimap(); }
    for (let i = this.dmgDirs.length - 1; i >= 0; i--) {
      const d = this.dmgDirs[i]; d.t -= rdt;
      if (d.t <= 0) { d.el.remove(); this.dmgDirs.splice(i, 1); continue; }
      d.el.style.transform = `rotate(${this.bearing(d.src) - this.heading()}rad)`; d.el.style.opacity = String(d.t);
    }
    this.fpsN++; this.fpsT += rdt;
    if (this.fpsT > 0.5) { text(this.q('.fps'), settings.showFps ? `${Math.round(this.fpsN / this.fpsT)} FPS` : ''); this.fpsN = 0; this.fpsT = 0; }
  }

  /** Compass heading of the camera, radians clockwise from north. */
  heading() { this.ui.ctx.camera.getWorldDirection(_v); return Math.atan2(_v.x, -_v.z); }
  bearing(p: Vec3) { const o = this.ui.ctx.player.position; return Math.atan2(p.x - o.x, -(p.z - o.z)); }

  private slow() {
    const { ctx, game, pw } = this.ui, s = game.state, p = ctx.player;
    const xf = s.level >= MAX_LEVEL ? 1 : s.xp / Math.max(1, s.xpToNext);
    text(this.q('.lvl b'), String(s.level));
    (this.q('.lvl .fg') as any).style.strokeDasharray = `${xf * 100} 100`;
    this.q('.xpline i').style.transform = `scaleX(${xf})`;
    const ch = clamp(s.cityHealth ?? 1, 0, 1);
    text(this.q('.citymeter b'), Math.round(ch * 100) + '%');
    const cm = this.q('.citymeter'); (cm.querySelector('.fill') as HTMLElement).style.transform = `scaleX(${ch})`;
    cm.style.setProperty('--c', ch > 0.6 ? '#5fe0a0' : ch > 0.3 ? '#ffc04a' : '#ff4560');

    html(this.q('.statuses'), [...p.statuses.values()].slice(0, 8).map((st) => `<span class="st ${['burn', 'chill', 'freeze', 'shock', 'stun', 'root', 'slow', 'fear', 'irradiated', 'weaken', 'vulnerable', 'blind'].includes(st.id) ? 'bad' : ''}">${esc(cap(st.id))}${Number.isFinite(st.duration) && st.duration < 600 ? ` <i>${Math.ceil(st.duration)}</i>` : ''}</span>`).join(''));

    // district
    const d = ctx.world.districtAt(p.position.x, p.position.z);
    if (d && d.name !== this.district) {
      this.district = d.name; const loc = this.q('.loc');
      text(this.q('.loc-name'), d.name);
      const danger = d.minLevel - s.level;
      html(this.q('.loc-sub'), s.phase === 'intro' ? 'San Francisco' : `<span class="${danger >= 5 ? 'deadly' : danger > 1 ? 'hard' : ''}">Threat level ${d.minLevel}–${d.maxLevel}${danger >= 5 ? ' · Deadly' : danger > 1 ? ' · Dangerous' : ''}</span>`);
      retrigger(loc, 'show');
    }

    // tracker
    const objs = (s.objectives ?? []).slice(0, 4);
    const tr = objs.map((o) => {
      const dist = o.position ? fmtDist(Math.hypot(o.position.x - p.position.x, o.position.z - p.position.z)) : '';
      const hasP = o.total && o.total > 0 && o.progress !== undefined;
      return `<div class="obj ${o.kind}" style="--c:${KIND_CSS[o.kind] ?? '#fff'}"><div class="o-k"><i></i>${{ main: 'Story', challenge: 'Challenge', event: 'World event', boss: 'Boss' }[o.kind] ?? ''}${o.level ? ` · Lv ${o.level}` : ''}<span>${dist}</span></div>
        <div class="o-t">${esc(o.title)}</div><div class="o-d">${esc(o.description)}</div>
        ${hasP || o.timeLeft !== undefined ? `<div class="o-m">${hasP ? `<div class="bar"><i class="fill" style="transform:scaleX(${clamp(o.progress! / o.total!, 0, 1)})"></i></div><b>${Math.floor(o.progress!)}/${o.total}</b>` : '<span style="flex:1"></span>'}${o.timeLeft !== undefined && Number.isFinite(o.timeLeft) ? `<span class="time ${o.timeLeft < 10 ? 'urg' : ''}">${icon('clock')}${fmtTime(Math.ceil(o.timeLeft))}</span>` : ''}</div>` : ''}</div>`;
    }).join('');
    if (tr !== this.objKey) { this.objKey = tr; this.q('.tracker').innerHTML = tr; }

    // callouts & hints
    const synN = s.talentPoints >= SYNERGY_COST ? pw.availableSynergies().length : 0;
    html(this.q('.callout'), s.phase !== 'playing' ? '' : s.pendingPicks > 0 ? `<div class="co pick"><kbd>N</kbd> Choose your new power</div>` : s.talentPoints > 0 && pw.owned().length ? `<div class="co"><kbd>T</kbd> ${s.talentPoints} talent point${s.talentPoints > 1 ? 's' : ''}${synN ? ` · ${synN} synerg${synN > 1 ? 'ies' : 'y'} available` : ''}</div>` : '');
    html(this.q('.hints'), s.phase === 'intro' ? `<span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> Move</span><span><kbd>Shift</kbd> Run</span>` : `<span><kbd>T</kbd> Talents</span><span><kbd>K</kbd> Abilities</span><span><kbd>M</kbd> Map</span><span><kbd>B</kbd> Bestiary</span>`);
    const pr = this.prompt ?? (game as any).prompt ?? this.extPrompt();
    html(this.q('.prompt'), pr ? `<div class="pr"><kbd>${esc(pr.key ?? 'F')}</kbd><span>${esc(pr.text)}</span>${pr.progress !== undefined ? `<div class="bar"><i class="fill" style="transform:scaleX(${clamp(pr.progress, 0, 1)})"></i></div>` : ''}</div>` : '');

    // target & boss
    let boss = game.boss;
    if (!boss) for (const e of ctx.entities.all()) if (e.alive && e.team === 'monster' && e.tags.has('boss') && e.position.distanceTo(p.position) < 400) { boss = e; break; }
    this.bossE = boss;
    const bb = this.q('.bossbar'); bb.classList.toggle('show', !!boss); this.el.classList.toggle('hasboss', !!boss);
    if (boss) { text($(bb, '.bb-name'), (boss as any).title ?? boss.name); html($(bb, '.tg-chips'), this.chips(boss)); }
    if (!this.target || !this.target.alive || this.targetT <= 0) {
      this.target = null;
      try { const a = ctx.player.aimPoint(80).entity; if (a && a.team === 'monster' && a.alive) { this.target = a; this.targetT = 1; } } catch { /* no aim */ }
    }
    const tg = this.q('.target'), t = this.target && this.target !== boss && !this.target.tags.has('boss') ? this.target : null;
    tg.classList.toggle('show', !!t && !boss);
    if (t) { text($(tg, '.tg-lv'), String(t.level)); text($(tg, '.tg-name'), t.name); text($(tg, '.tg-hp'), `${fmtNum(Math.ceil(t.health))} / ${fmtNum(t.maxHealth)}`); html($(tg, '.tg-chips'), this.chips(t)); }
  }
  private bossE: Entity | null = null; private bossLag = 1; private tgLag = 1;
  private extPrompt() { const m = this.ui.ctx.missions as any; const v = m && (typeof m.prompt === 'function' ? m.prompt() : m.prompt ?? m.interaction); return !v ? null : typeof v === 'string' ? { text: v } : v.text ? v : null; }
  private chips(e: Entity) { const { weak, res } = weakRes(this.ui.ctx, e); return (weak.length ? `<label>Weak</label>${weak.slice(0, 3).map((w) => dmgChip(w, 'weak')).join('')}` : '') + (res.length ? `<label>Resists</label>${res.slice(0, 2).map((w) => dmgChip(w, 'res')).join('')}` : ''); }

  private drawWorld(dt: number) {
    const { ctx, game, settings } = this.ui, p = ctx.player;
    this.targetT -= dt;
    const setBar = (sel: string, f: number, lag: number) => { const b = this.q(sel); ($(b, '.fill')).style.transform = `scaleX(${f})`; ($(b, '.lag')).style.transform = `scaleX(${lag})`; };
    if (this.bossE) { const f = clamp(this.bossE.health / this.bossE.maxHealth, 0, 1); this.bossLag = f > this.bossLag ? f : Math.max(f, this.bossLag - dt * 0.15); setBar('.bossbar', f, this.bossLag); }
    if (this.target) { const f = clamp(this.target.health / this.target.maxHealth, 0, 1); this.tgLag = f > this.tgLag ? f : Math.max(f, this.tgLag - dt * 0.6); setBar('.target', f, this.tgLag); }

    if (settings.enemyBars && game.state.phase === 'playing') {
      const near = ctx.entities.hostiles('player', p.position, 55);
      if (near.length) { near.sort((a, b) => a.position.distanceToSquared(p.position) - b.position.distanceToSquared(p.position)); for (const e of near.slice(0, 10)) if (!e.tags.has('boss')) this.bar(e); }
    }
    const placed: { x: number; y: number }[] = [], K = parseFloat(this.ui.root.style.fontSize) / 16 || 1;
    for (const [e, b] of this.bars) {
      const d = e.position.distanceTo(p.position);
      if (!e.alive || e.team !== 'monster' || d > 90 || !settings.enemyBars || (d > 60 && this.t - b.seen > 6)) { b.el.remove(); this.bars.delete(e); continue; }
      const s = this.proj(e.position, e.height + 0.5);
      if (!s.vis) { b.el.style.display = 'none'; b.y = undefined; continue; }
      b.el.style.display = '';
      const f = clamp(e.health / e.maxHealth, 0, 1); b.lagV = Math.max(f, b.lagV - dt * 0.5);
      b.fill.style.transform = `scaleX(${f})`; b.lag.style.transform = `scaleX(${b.lagV})`;
      const sc = clamp(1.15 - d / 80, 0.7, 1.05);
      const bw = 150 * sc * K, bh = 52 * sc * K;
      for (let i = 0; i < 6; i++) { const o = placed.find((q) => Math.abs(q.x - s.x) < bw && Math.abs(q.y - s.y) < bh - 1); if (!o) break; s.y = o.y - bh; }
      placed.push(s); b.y = s.y;
      b.el.style.transform = `translate(${s.x.toFixed(1)}px,${s.y.toFixed(1)}px) translate(-50%,-100%) scale(${sc.toFixed(2)})`;
      b.el.classList.toggle('focus', e === this.target || this.t - b.seen < 4 || d < 25);
      if (Math.random() < 0.1) text(b.st, [...e.statuses.keys()].slice(0, 2).map(cap).join(' · '));
    }
    for (let i = this.nums.length - 1; i >= 0; i--) {
      const n = this.nums[i]; n.t += dt; if (n.t > n.life) { this.freeNum(i); continue; }
      const s = this.proj(n.p), k = n.t / n.life;
      n.el.style.display = s.vis ? '' : 'none';
      const pop = n.t < 0.12 ? 1.7 - (n.t / 0.12) * 0.7 : 1;
      let ny = s.y - 20 - 60 * (1 - (1 - k) ** 2);
      const by = n.target ? this.bars.get(n.target)?.y : undefined;
      if (by !== undefined) ny = Math.max(ny, by + 62 * K - 34 * K * (1 - (1 - k) ** 2)); // stay clear of the health bar
      const lx = [0, 52, -52][n.lane] * K; ny += (n.lane ? 30 : 0) * K;
      n.el.style.transform = `translate(${s.x + lx + n.vx * (0.4 + k)}px,${ny}px) translate(-50%,-50%) scale(${pop})`;
      n.el.style.opacity = String(k > 0.7 ? (1 - k) / 0.3 : 1);
    }
    // objective markers
    const list: { pos: Vec3; kind: string; label: string }[] = [];
    for (const o of game.state.objectives ?? []) if (o.position) list.push({ pos: o.position, kind: o.kind, label: o.title });
    if (game.waypoint) list.push({ pos: game.waypoint, kind: 'waypoint', label: 'Waypoint' });
    while (this.marks.length < list.length) this.marks.push(h('div', 'mark', '<i></i><b></b><span></span>', this.q('.marks')));
    this.marks.forEach((m, i) => {
      const o = list[i]; if (!o) { m.style.display = 'none'; return; }
      const d = Math.hypot(o.pos.x - p.position.x, o.pos.z - p.position.z);
      if (d < 6) { m.style.display = 'none'; return; }
      m.style.display = '';
      _v.set(o.pos.x, o.pos.y + 3, o.pos.z).applyMatrix4(ctx.camera.matrixWorldInverse);
      const behind = _v.z > 0; let x: number, y: number;
      const s = this.proj(o.pos, 3); x = s.x; y = s.y;
      const mx = this.W * 0.2, my = 150;
      const edge = behind || x < mx || x > this.W - mx || y < my || y > this.H - my * 1.6;
      if (edge) {
        _v.set(o.pos.x, o.pos.y + 3, o.pos.z).applyMatrix4(ctx.camera.matrixWorldInverse);
        let dx = _v.x, dy = -_v.y; if (behind) { dy = Math.max(dy, 0.3 * Math.abs(dx)) ; if (Math.abs(dx) < 1e-3) dx = 1; dx *= 4; }
        const k = Math.min((this.W / 2 - mx) / (Math.abs(dx) || 1e-6), (this.H / 2 - my * 1.4) / (Math.abs(dy) || 1e-6));
        x = this.W / 2 + dx * k; y = this.H / 2 + dy * k;
      }
      m.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`; m.style.setProperty('--c', KIND_CSS[o.kind] ?? '#fff');
      m.classList.toggle('edge', edge);
      text(m.children[1] as HTMLElement, fmtDist(d)); text(m.children[2] as HTMLElement, o.label);
    });
  }

  private drawCompass() {
    const g = this.comp, W = 1040, H = 64, hd = this.heading(), span = Math.PI * 0.75, k = W / span;
    g.clearRect(0, 0, W, H);
    const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2; let d = a - hd; d = Math.atan2(Math.sin(d), Math.cos(d));
      if (Math.abs(d) > span / 2) continue;
      const x = W / 2 + d * k; g.globalAlpha = 1 - Math.pow(Math.abs(d) / (span / 2), 3);
      if (i % 9 === 0) { const n = names[i / 9]; g.fillStyle = n === 'N' ? '#ffb347' : '#fff'; g.font = `500 ${n.length === 1 ? 34 : 24}px "GT Display","Barlow Condensed",sans-serif`; g.fillText(n, x, 30); }
      else { g.fillStyle = 'rgba(255,255,255,.8)'; const t = i % 3 === 0 ? 14 : 7; g.fillRect(x - 1, 30 - t / 2, 2, t); }
    }
    g.globalAlpha = 1;
    const put = (pos: Vec3, kind: string, act: boolean) => {
      let d = this.bearing(pos) - hd; d = Math.atan2(Math.sin(d), Math.cos(d));
      const lim = span / 2 - 0.05; if (!act && Math.abs(d) > lim) return;
      drawMarker(g, kind, W / 2 + clamp(d, -lim, lim) * k, 50, act ? 9 : 6, act, this.t);
    };
    for (const m of allMarkers(this.ui.game.state.objectives ?? [], this.extra)) put(m.o.position!, m.o.kind, m.active);
    if (this.ui.game.waypoint) put(this.ui.game.waypoint, 'waypoint', true);
  }

  private drawMinimap() {
    const { ctx, game, settings } = this.ui, g = this.mm, S = 440, C = S / 2, p = ctx.player.position, b = ctx.world.bounds;
    const speed = ctx.player.velocity.length(), alt = Math.max(0, p.y - ctx.world.groundHeight(p.x, p.z));
    const range = 170 + Math.min(250, speed * 5 + alt * 1.5);
    this.mmRange += (range - this.mmRange) * 0.05;
    const k = C / this.mmRange, rot = settings.minimapRotate ? -this.heading() : 0;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, S, S);
    g.save(); g.beginPath(); g.arc(C, C, C - 4, 0, 7); g.clip();
    g.fillStyle = '#0d1822'; g.fillRect(0, 0, S, S);
    g.translate(C, C); g.rotate(rot);
    const img = mapImage(ctx);
    g.globalAlpha = 0.95; g.drawImage(img, (b.minX - p.x) * k, (b.minZ - p.z) * k, (b.maxX - b.minX) * k, (b.maxZ - b.minZ) * k); g.globalAlpha = 1;
    const cs = Math.cos(rot), sn = Math.sin(rot);
    g.restore(); g.save(); g.beginPath(); g.arc(C, C, C - 4, 0, 7); g.clip();
    const tp = (x: number, z: number): [number, number] => { const dx = (x - p.x) * k, dz = (z - p.z) * k; return [dx * cs - dz * sn, dx * sn + dz * cs]; };
    const vg = g.createRadialGradient(C, C, C * 0.5, C, C, C); vg.addColorStop(0, 'rgba(5,10,16,0)'); vg.addColorStop(1, 'rgba(5,10,16,.7)'); g.fillStyle = vg; g.fillRect(0, 0, S, S);
    // view cone
    const va = this.heading() + rot - Math.PI / 2; const cg = g.createRadialGradient(C, C, 0, C, C, 150); cg.addColorStop(0, 'rgba(255,255,255,.28)'); cg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = cg; g.beginPath(); g.moveTo(C, C); g.arc(C, C, 150, va - 0.55, va + 0.55); g.fill();
    for (const e of ctx.entities.all()) {
      if (!e.alive || e === ctx.player || e.team === 'civilian') continue;
      const [x, y] = tp(e.position.x, e.position.z); if (x * x + y * y > C * C) continue;
      const big = e.tags.has('boss') ? 11 : e.tags.has('elite') ? 8 : 5.5;
      g.fillStyle = e.team === 'monster' ? '#ff4560' : '#5fe0a0'; g.strokeStyle = '#100'; g.lineWidth = 2; g.beginPath(); g.arc(C + x, C + y, big, 0, 7); g.fill(); g.stroke();
    }
    g.restore();
    const put = (pos: Vec3, kind: string, act: boolean) => {
      let [x, y] = tp(pos.x, pos.z); const d = Math.hypot(x, y), lim = C - 22;
      if (d > lim) { if (!act) return; x *= lim / d; y *= lim / d; }
      drawMarker(g, kind, C + x, C + y, act ? 13 : 10, act, this.t);
    };
    for (const m of allMarkers(game.state.objectives ?? [], this.extra)) put(m.o.position!, m.o.kind, m.active);
    if (game.waypoint) put(game.waypoint, 'waypoint', true);
    drawPlayer(g, C, C, -ctx.player.yaw + rot, 13);
    const na = rot - Math.PI / 2; g.fillStyle = '#0a0f16'; g.beginPath(); g.arc(C + Math.cos(na) * (C - 20), C + Math.sin(na) * (C - 20), 17, 0, 7); g.fill();
    g.fillStyle = '#ffb347'; g.font = '700 26px "GT Display","Barlow Condensed",sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('N', C + Math.cos(na) * (C - 20), C + Math.sin(na) * (C - 20) + 1);
  }
  private mmRange = 170;
}
