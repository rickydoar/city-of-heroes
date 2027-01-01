import { POWER_PICK_LEVELS, SYNERGY_COST, TREE_COST, type AbilityDef, type PowerDef, type PowerId, type SynergyDef, type TalentNode } from '@/contracts';
import { ENHANCE_INFO, freePerk, nodeEnhancement, type EnhanceKind } from '@/game/enhance';
import { clamp } from '@/game/util';
import { $, $$, cap, dmgChip, esc, h, retrigger, type Screen, type UI } from './dom';
import { anyIcon, emblem, glyphFor, icon } from './icons';

export const abilityIcon = (a: AbilityDef) => anyIcon(a.icon, a.id === 'base.melee' ? 'melee' : a.id === 'base.throw' ? 'throw' : a.powerId === 'synergy' ? 'synergy' : glyphFor(a.name, a.description, a.powerId));
const shared = new WeakMap<PowerDef, Set<string>>();
function sharedIcons(d: PowerDef) {
  let s = shared.get(d);
  if (!s) { const seen = new Set<string>(); s = new Set(); for (const t of d.talents) if (t.icon) { if (seen.has(t.icon)) s.add(t.icon); seen.add(t.icon); } shared.set(d, s); }
  return s;
}
export function nodeIcon(d: PowerDef, n: TalentNode) {
  const e = nodeEnhancement(d, n);
  // Trees that reuse one icon per branch get distinct glyphs so nodes stay tellable apart.
  if (n.icon && !sharedIcons(d).has(n.icon)) return anyIcon(n.icon, d.id);
  if (e.kind === 'active' && e.ability) return abilityIcon(e.ability);
  return icon(glyphFor(n.name, n.description, d.id, e.kind));
}
export const kindLabel = (k: AbilityDef['kind']) => ({ instant: 'Instant', hold: 'Channeled', toggle: 'Toggle', charge: 'Charged' }[k] ?? 'Instant');
export const abilityMeta = (a: AbilityDef) => `<span>${kindLabel(a.kind)}</span>${a.cooldown ? `<span>${a.cooldown}s cooldown</span>` : ''}<span>${a.energy ? a.energy + ' energy' : 'No cost'}</span>${a.range ? `<span>${Math.round(a.range)} m</span>` : ''}`;

const FILTERS: (EnhanceKind | 'all')[] = ['all', 'active', 'melee', 'throw', 'jump', 'dodge', 'sprint', 'defense', 'ability', 'passive'];
const GAP = 16, TOP = 50, GUTTER = 14, CHANNEL = 12, ENTRY = 39, LABEL_TOP = 31, LINE = 20, FONT = 19;

interface Cell { x: number; y: number; r: number; hw: number; bottom: number; label: string }
const labelBottom = (lines: number) => LABEL_TOP + lines * LINE + 4;

let mctx: CanvasRenderingContext2D | null = null;
const measured = new Map<string, number>();
function measure(s: string) {
  let w = measured.get(s);
  if (w === undefined) {
    mctx ??= document.createElement('canvas').getContext('2d')!;
    mctx.font = `500 ${FONT}px 'GT Display','Barlow Condensed','Arial Narrow',sans-serif`;
    measured.set(s, (w = Math.ceil(mctx.measureText(s).width + s.length * 0.4) + 2));
  }
  return w;
}
/** Splits a label into at most two balanced lines, so layout and rendering always agree. */
function wrap(name: string, max: number) {
  const full = measure(name), words = name.trim().split(/\s+/);
  if (full <= max || words.length < 2) return { w: Math.min(max, full), lines: [name] };
  let best: string[] = [], bw = Infinity;
  for (let i = 1; i < words.length; i++) {
    const l = [words.slice(0, i).join(' '), words.slice(i).join(' ')], w = Math.max(measure(l[0]), measure(l[1]));
    if (w < bw) { bw = w; best = l; }
  }
  return { w: Math.min(max, bw), lines: best };
}
/** Polyline with softened corners. */
function poly(pts: [number, number][]) {
  const p = pts.filter((q, i) => !i || Math.abs(q[0] - pts[i - 1][0]) + Math.abs(q[1] - pts[i - 1][1]) > 0.5);
  let d = `M${p[0][0]},${p[0][1]}`;
  for (let i = 1; i < p.length; i++) {
    const [x, y] = p[i];
    if (i === p.length - 1) { d += `L${x},${y}`; break; }
    const [px, py] = p[i - 1], [nx, ny] = p[i + 1];
    const l1 = Math.hypot(x - px, y - py), l2 = Math.hypot(nx - x, ny - y), r = Math.min(6, l1 / 2, l2 / 2);
    d += `L${x - ((x - px) / l1) * r},${y - ((y - py) / l1) * r}Q${x},${y} ${x + ((nx - x) / l2) * r},${y + ((ny - y) / l2) * r}`;
  }
  return d;
}

export class Talents implements Screen {
  el: HTMLElement;
  private cur: PowerId | 'synergy' | null = null;
  private sel: string | null = null;
  private filter: EnhanceKind | 'all' = 'all';
  private query = '';
  private view = { x: 0, y: 0, k: 1 };
  private size = { w: 100, h: 100 };
  private pos = new Map<string, Cell>();
  private fitted = ''; private packed = false; private cw = 140; private rowY: number[] = [];

  constructor(private ui: UI) {
    this.el = h('div', 'screen talents', `
      <div class="t-tabs"></div>
      <div class="t-body">
        <div class="t-main">
          <div class="t-tools"><label class="search">${icon('search')}<input placeholder="Search talents" spellcheck="false"></label><div class="filters"></div><div class="t-zoom"><button data-z="-1" title="Zoom out">${icon('minus')}</button><button data-z="0" title="Fit tree">${icon('locate')}</button><button data-z="1" title="Zoom in">${icon('plus')}</button></div></div>
          <div class="t-synbar hidden"></div>
          <div class="t-canvas"><div class="t-world"></div></div>
          <div class="t-syn hidden"></div>
        </div>
        <aside class="t-side"></aside>
      </div>`);
    const inp = $<HTMLInputElement>(this.el, 'input');
    inp.addEventListener('input', () => { this.query = inp.value.trim().toLowerCase(); this.applyFilter(); });
    this.el.addEventListener('click', (e) => this.click(e));
    this.el.addEventListener('dblclick', (e) => { const n = (e.target as HTMLElement).closest<HTMLElement>('.node'); if (n) this.learn(n.dataset.id!); });
    this.el.addEventListener('mouseover', (e) => { const n = (e.target as HTMLElement).closest<HTMLElement>('.node'); this.trace(n?.dataset.id ?? this.sel); });
    const cv = $(this.el, '.t-canvas');
    cv.addEventListener('wheel', (e) => { e.preventDefault(); const r = cv.getBoundingClientRect(); this.zoom(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    let drag: { x: number; y: number; vx: number; vy: number; moved: boolean } | null = null;
    cv.addEventListener('pointerdown', (e) => { if ((e.target as HTMLElement).closest('button')) return; drag = { x: e.clientX, y: e.clientY, vx: this.view.x, vy: this.view.y, moved: false }; });
    addEventListener('pointermove', (e) => {
      if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.hypot(dx, dy) > 5) drag.moved = true;
      if (drag.moved) { this.view.x = drag.vx + dx; this.view.y = drag.vy + dy; this.apply(); cv.classList.add('panning'); }
    });
    addEventListener('pointerup', () => { if (drag?.moved) this.panned = performance.now(); drag = null; cv.classList.remove('panning'); });
  }
  private panned = 0;
  private seenSyn = new Set<string>();

  show(arg?: any) {
    const owned = this.ui.pw.owned();
    // Open on the synergy board the first time a newly available synergy can be bought.
    const fresh = this.ui.pw.availableSynergies().filter((s) => !this.seenSyn.has(s.id) && this.ui.pw.canLearn(s.id));
    if (!arg && fresh.length) { this.cur = 'synergy'; this.sel = null; }
    if (arg && (arg === 'synergy' || owned.includes(arg))) this.cur = arg;
    if (!this.cur || (this.cur !== 'synergy' && !owned.includes(this.cur))) { this.cur = owned[0] ?? null; this.sel = null; }
    this.fitted = '';
    this.render();
    const font = `500 ${FONT}px 'GT Display'`;
    if (document.fonts && !document.fonts.check(font)) document.fonts.load(font).then(() => { measured.clear(); if (this.el.isConnected) { this.fitted = ''; this.render(); } }, () => {});
  }
  key(e: KeyboardEvent) {
    if ((e.target as HTMLElement)?.tagName === 'INPUT') { if (e.code === 'Escape') { (e.target as HTMLElement).blur(); return true; } return false; }
    if (e.code === 'Enter' && this.sel) { this.learn(this.sel); return true; }
    return false;
  }

  private click(e: MouseEvent) {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-tab],[data-id],[data-f],[data-a],[data-z]'); if (!t) return;
    const d = t.dataset, { pw, game, ui } = { ...this.ui, ui: this.ui };
    if (d.tab) { this.cur = d.tab as any; this.sel = null; this.filter = 'all'; this.fitted = ''; ui.sfx('ui.click'); this.render(); }
    else if (d.f) { this.filter = d.f as any; this.renderFilters(); this.applyFilter(); }
    else if (d.z) { const cv = $(this.el, '.t-canvas'); if (d.z === '0') this.fit(); else this.zoom(d.z === '1' ? 1.2 : 1 / 1.2, cv.clientWidth / 2, cv.clientHeight / 2); }
    else if (d.id) {
      if (performance.now() - this.panned < 100) return;
      if (this.sel === d.id && pw.canLearn(d.id)) this.learn(d.id);
      else { this.sel = d.id; ui.sfx('ui.hover'); this.markSel(); this.side(); }
    } else if (d.a === 'learn' && this.sel) this.learn(this.sel);
    else if (d.a === 'buysyn' && d.s) this.learn(d.s);
    else if (d.a === 'respec') ui.confirm('Reset all talents?', `${pw.totalInvested()} points return to you. Your powers stay; learned synergies and abilities reset.`, 'Reset talents', () => { pw.respec(); ui.sfx('ui.respec'); this.render(); });
    else if (d.a === 'auto') { pw.autoSpend(pw.owned().map((p) => (p === this.cur ? 3 : 1))); ui.sfx('ui.learn'); this.render(); }
    else if (d.a === 'pick') { ui.close(); game.openPowerSelect(); }
    else if (d.a === 'loadout') ui.open('loadout');
  }

  private learn(id: string) {
    const ui = this.ui, pw = ui.pw;
    if (!pw.learn(id)) { const n = this.nodeEl(id); if (n) retrigger(n, 'deny'); ui.sfx('ui.error'); return; }
    ui.sfx('ui.learn');
    const syn = pw.synergy(id);
    if (!syn) this.sel = id;
    this.render();
    const n = this.nodeEl(id); if (n) retrigger(n, 'learned-now');
    if (syn) {
      const pop = h('div', 'syn-pop', `<small>Synergy learned</small><h3>${esc(syn.name)}</h3><p>${esc(syn.description)}</p>`, this.el);
      setTimeout(() => pop.remove(), 4200);
    }
  }
  private nodeEl(id: string) { return $$(this.el, '.node').find((n) => n.dataset.id === id); }

  private render() {
    const { pw, game } = this.ui, owned = pw.owned(), pts = game.state.talentPoints;
    const def = this.cur && this.cur !== 'synergy' ? pw.defs.get(this.cur)! : null;
    this.el.style.setProperty('--c', def?.color ?? '#d8b878');
    const tabs = POWER_PICK_LEVELS.map((lv, i) => {
      const id = owned[i];
      if (id) { const d = pw.defs.get(id)!, inv = pw.invested(id); return `<button class="t-tab ${this.cur === id ? 'on' : ''}" data-tab="${id}" style="--c:${d.color}">${emblem(d)}<div><b>${esc(d.name)}</b><span><i style="width:${(inv / TREE_COST) * 100}%"></i></span></div><em>${inv}<small>/${TREE_COST}</small></em></button>`; }
      return game.state.level >= lv && game.state.pendingPicks > 0 ? `<button class="t-tab pickable" data-a="pick">${icon('plus')}<div><b>Choose power</b></div></button>` : `<div class="t-tab locked">${icon('lock')}<div><b>Level ${lv}</b><small>New power</small></div></div>`;
    }).join('');
    const rel = this.relevant(), avail = pw.availableSynergies(), active = pw.activeSynergies().length;
    if (this.cur === 'synergy') for (const s of avail) if (pw.canLearn(s.id)) this.seenSyn.add(s.id);
    $(this.el, '.t-tabs').innerHTML = `${tabs}<button class="t-tab syn ${this.cur === 'synergy' ? 'on' : ''} ${avail.length ? 'avail' : ''}" data-tab="synergy" style="--c:#d8b878">${icon('synergy')}<div><b>Synergies</b><small>${avail.length ? `${avail.length} available · ${active} active` : `${active} active · ${rel.length} possible`}</small></div>${avail.length ? `<em class="t-badge">${avail.length}</em>` : ''}</button>
      <div class="t-pts ${pts ? 'has' : ''}"><b>${pts}</b><span>Talent point${pts === 1 ? '' : 's'}<br>available</span></div>
      <div class="t-actions">${pts >= 3 ? '<button class="btn sm" data-a="auto">Auto-assign</button>' : ''}<button class="btn sm" data-a="respec" ${pw.totalInvested() ? '' : 'disabled'}>${icon('reset')} Reset</button></div>`;
    const isSyn = this.cur === 'synergy';
    $(this.el, '.t-tools').classList.toggle('hidden', !def); $(this.el, '.t-canvas').classList.toggle('hidden', !def); $(this.el, '.t-syn').classList.toggle('hidden', !isSyn);
    const bar = $(this.el, '.t-synbar');
    bar.classList.toggle('hidden', !def || !avail.length);
    bar.innerHTML = def && avail.length ? `<label>${icon('synergy')} Synerg${avail.length > 1 ? 'ies' : 'y'} available</label>${avail.map((s) => `<div class="sb-item" title="${esc(s.description)}"><button class="sb-name" data-tab="synergy">${esc(s.name)}</button><button class="sb-buy" data-a="buysyn" data-s="${esc(s.id)}" ${pw.canLearn(s.id) ? '' : 'disabled'}>Learn · ${SYNERGY_COST} pt</button></div>`).join('')}` : '';
    if (def) { this.renderFilters(); this.tree(def); this.applyFilter(); if (this.fitted !== def.id) { this.fitted = def.id; this.fit(); } }
    else if (isSyn) this.synBoard();
    this.side();
  }

  private renderFilters() {
    const def = this.ui.pw.defs.get(this.cur as PowerId); if (!def) return;
    const count = new Map<string, number>(); for (const n of def.talents) { const k = nodeEnhancement(def, n).kind; count.set(k, (count.get(k) ?? 0) + 1); }
    $(this.el, '.filters').innerHTML = FILTERS.filter((f) => f === 'all' || count.has(f)).map((f) => `<button data-f="${f}" class="${this.filter === f ? 'on' : ''}">${f === 'all' ? 'All' : icon(f) + ENHANCE_INFO[f].short}<i>${f === 'all' ? def.talents.length : count.get(f)}</i></button>`).join('');
  }
  private applyFilter() {
    const def = this.ui.pw.defs.get(this.cur as PowerId); if (!def) return;
    const on = this.filter !== 'all' || !!this.query;
    for (const el of $$(this.el, '.node')) {
      const n = this.ui.pw.node(el.dataset.id!)!.node;
      const ok = (this.filter === 'all' || nodeEnhancement(def, n).kind === this.filter) && (!this.query || (n.name + ' ' + n.description).toLowerCase().includes(this.query));
      el.classList.toggle('dim', on && !ok); el.classList.toggle('match', on && ok);
    }
  }

  private layout(def: PowerDef) {
    this.pos.clear();
    const branches = def.branches.filter((b) => def.talents.some((t) => t.branch === b.id)).map((b) => ({ ...b }));
    for (const t of def.talents) if (!branches.some((b) => b.id === t.branch)) branches.push({ id: t.branch, name: t.branch || 'General', description: '' });
    const tiers = [...new Set(def.talents.map((t) => t.tier))].sort((a, b) => a - b);
    // Branches that skip tiers are packed independently so no empty bands appear; otherwise rows stay aligned.
    const own = (id: string) => [...new Set(def.talents.filter((t) => t.branch === id).map((t) => t.tier))].sort((a, b) => a - b);
    const packed = branches.reduce((n, b) => n + tiers.length - own(b.id).length, 0) >= 2;
    const grid = branches.map((b) => {
      const ns = def.talents.filter((t) => t.branch === b.id);
      const bt = packed ? own(b.id) : tiers;
      const cs = [...new Set(ns.map((t) => t.col))].sort((a, c) => a - c);
      const perRow = new Map<number, TalentNode[]>(); for (const t of ns) (perRow.get(t.tier) ?? perRow.set(t.tier, []).get(t.tier)!).push(t);
      // Diamond layouts (0,1,2 with never more than two per row) can overlap columns.
      let step = cs.length;
      for (const row of perRow.values()) {
        const ix = row.map((t) => cs.indexOf(t.col)).sort((a, b) => a - b);
        for (let i = 1; i < ix.length; i++) step = Math.min(step, ix[i] - ix[i - 1]);
      }
      const squeeze = step > 1 && cs.length > 1 ? 1 / Math.min(step, 2) : 1;
      const ncol = Math.max((cs.length - 1) * squeeze + 1, ...[...perRow.values()].map((r) => r.length));
      const cells: { t: TalentNode; c: number; r: number }[] = [];
      for (const [tier, row] of perRow) {
        row.sort((a, c) => a.col - c.col);
        const dup = new Set(row.map((r) => r.col)).size < row.length;
        const lone = row.length === 1 && ncol === 2 && packed;
        row.forEach((t, i) => {
          const ci = lone ? 0.5 : dup ? i + (ncol - row.length) / 2 : cs.indexOf(t.col) * squeeze + (ncol - 1 - (cs.length - 1) * squeeze) / 2;
          cells.push({ t, c: ci - (ncol - 1) / 2, r: bt.indexOf(tier) });
        });
      }
      return { b, ncol, cells, rows: bt.length };
    });
    const rows = Math.max(1, ...grid.map((g) => g.rows));
    const totalCols = grid.reduce((n, g) => n + Math.max(g.ncol, 1.6), 0);
    const padX = packed ? 36 : 64;
    const cv = $(this.el, '.t-canvas'), W = cv.clientWidth || 1200, H = cv.clientHeight || 700;

    // Try several column widths and keep the one that lets labels render largest.
    const plan = (cw: number) => {
      const maxW = cw - GUTTER - 8;
      const lab = new Map<string, { w: number; lines: string[] }>();
      const rowLines = new Array<number>(rows).fill(1);
      for (const g of grid) for (const { t, r } of g.cells) {
        const l = wrap(t.name, maxW - 12);
        lab.set(t.id, { w: l.w + 12, lines: l.lines });
        rowLines[r] = Math.max(rowLines[r], l.lines.length);
      }
      const ys: number[] = []; let y = TOP + 34;
      for (let r = 0; r < rows; r++) { ys.push(y); y += labelBottom(rowLines[r]) + CHANNEL + ENTRY; }
      const w = padX + totalCols * cw + GAP * Math.max(0, grid.length - 1) + 36;
      const hgt = ys[rows - 1] + labelBottom(rowLines[rows - 1]) + 12;
      return { cw, lab, ys, w, h: hgt, k: Math.min(W / w, H / hgt) };
    };
    let best = plan(120);
    for (let cw = 128; cw <= 216; cw += 8) { const p = plan(cw); if (p.k > best.k + 0.004) best = p; }
    const { cw, lab, ys } = best;
    const cols: { b: typeof branches[0]; x: number; w: number }[] = [];
    let x = padX;
    for (const g of grid) {
      const w = Math.max(g.ncol, 1.6) * cw;
      for (const { t, c, r } of g.cells) {
        const l = lab.get(t.id)!;
        this.pos.set(t.id, { x: x + w / 2 + c * cw, y: ys[r], r, hw: Math.max(30, l.w / 2), bottom: ys[r] + labelBottom(l.lines.length), label: l.lines.map(esc).join('<br>') });
      }
      cols.push({ b: g.b, x, w }); x += w + GAP;
    }
    this.size = { w: best.w, h: best.h };
    this.cw = cw; this.rowY = ys; this.packed = packed;
    return { cols, tiers };
  }

  /** Orthogonal route between two nodes that stays out of every label. */
  private route(a: Cell, b: Cell): string {
    const all = [...this.pos.values()];
    if (a.r === b.r) {
      const lo = Math.min(a.x, b.x), hi = Math.max(a.x, b.x);
      if (!all.some((q) => q.r === a.r && q.x > lo && q.x < hi)) return `M${a.x},${a.y}H${b.x}`;
      return poly([[a.x, a.y], [a.x, a.y - ENTRY], [b.x, b.y - ENTRY], [b.x, b.y]]);
    }
    if (b.r < a.r) [a, b] = [b, a];
    const y0 = a.bottom, y1 = b.y - 24, my = b.y - ENTRY;
    if (b.r - a.r === 1) return poly([[a.x, y0], [a.x, my], [b.x, my], [b.x, y1]]);
    const mid = all.filter((q) => q.r > a.r && q.r < b.r);
    const clear = (x: number) => mid.every((q) => Math.abs(q.x - x) >= q.hw + 5);
    let gx = clear(b.x) ? b.x : clear(a.x) ? a.x : NaN;
    if (isNaN(gx)) {
      const cands = mid.flatMap((q) => [q.x + this.cw / 2, q.x - this.cw / 2, q.x + q.hw + 8, q.x - q.hw - 8]);
      let cost = Infinity;
      for (const c of cands) {
        if (c < 4 || c > this.size.w - 4 || !clear(c)) continue;
        const d = Math.abs(c - a.x) + Math.abs(c - b.x) * 1.1;
        if (d < cost) { cost = d; gx = c; }
      }
      if (isNaN(gx)) gx = this.size.w - 6;
    }
    const ya = this.rowY[a.r + 1] - ENTRY;
    return poly([[a.x, y0], [a.x, ya], [gx, ya], [gx, my], [b.x, my], [b.x, y1]]);
  }

  private tree(def: PowerDef) {
    const { pw } = this.ui, { cols, tiers } = this.layout(def), inv = pw.invested(def.id);
    const edges: [number, string][] = [];
    for (const n of def.talents) for (const r of n.requires ?? []) {
      const a = this.pos.get(r), b = this.pos.get(n.id); if (!a || !b) continue;
      const st = pw.rank(n.id) && pw.rank(r) ? 'on' : pw.rank(r) ? 'open' : '';
      edges.push([st === 'on' ? 2 : st ? 1 : 0, `<path class="${st}${Math.abs(b.r - a.r) > 1 ? ' far' : ''}" data-from="${esc(r)}" data-to="${esc(n.id)}" d="${this.route(a, b)}"/>`]);
    }
    const gates = this.packed ? '' : tiers.map((t, i) => {
      const req = Math.min(...def.talents.filter((n) => n.tier === t).map((n) => n.requiresPoints ?? 0));
      const prev = i ? Math.min(...def.talents.filter((n) => n.tier === tiers[i - 1]).map((n) => n.requiresPoints ?? 0)) : 0;
      return req > prev ? `<div class="gate ${inv >= req ? 'met' : ''}" style="top:${this.rowY[i] - 52}px"><span>${inv >= req ? '' : icon('lock')}${req}</span></div>` : '';
    }).join('');
    const nodes = def.talents.map((n) => {
      const p = this.pos.get(n.id)!, r = pw.rank(n.id), max = Math.max(1, n.maxRank || 1), e = nodeEnhancement(def, n);
      const why = pw.lockReason(n.id);
      const st = r >= max ? 'maxed' : why === null ? 'avail' : why === 'No talent points' ? 'reach' : 'locked';
      return `<div class="node ${st} ${r ? 'has' : ''} k-${e.kind} ${n.capstone ? 'capstone' : ''} ${this.sel === n.id ? 'sel' : ''}" data-id="${esc(n.id)}" style="left:${p.x}px;top:${p.y}px">
        <div class="n-box">${nodeIcon(def, n)}</div>${max > 1 ? `<em class="n-rank">${r}/${max}</em>` : this.packed && st === 'locked' && (n.requiresPoints ?? 0) > inv && (n.requires ?? []).every((q) => pw.rank(q) > 0) ? `<em class="n-rank">${icon('lock')}${n.requiresPoints}</em>` : ''}<span class="n-name">${p.label}</span></div>`;
    }).join('');
    const w = $(this.el, '.t-world');
    w.style.setProperty('--lw', this.cw - GUTTER - 8 + 'px');
    w.style.width = this.size.w + 'px'; w.style.height = this.size.h + 'px';
    w.innerHTML = cols.map((c) => { const sp = def.talents.filter((t) => t.branch === c.b.id).reduce((a, t) => a + pw.rank(t.id), 0); return `<div class="branch" style="left:${c.x - 4}px;width:${c.w + 8}px"><header><b>${esc(c.b.name)}</b><span>${sp}</span></header></div>`; }).join('')
      + gates + `<svg class="edges" width="${this.size.w}" height="${this.size.h}">${edges.sort((a, b) => a[0] - b[0]).map((e) => e[1]).join('')}</svg>` + nodes;
    this.trace(this.sel);
  }
  private markSel() { for (const n of $$(this.el, '.node')) n.classList.toggle('sel', n.dataset.id === this.sel); this.trace(this.sel); }
  private trace(id: string | null) {
    const path = new Set<string>(); const walk = (i: string) => { if (path.has(i)) return; path.add(i); for (const r of this.ui.pw.node(i)?.node.requires ?? []) walk(r); };
    if (id) walk(id);
    for (const e of this.el.querySelectorAll<SVGPathElement>('.edges path')) e.classList.toggle('trace', path.has(e.dataset.to!) && path.has(e.dataset.from!));
  }
  private fit() {
    const cv = $(this.el, '.t-canvas'), W = cv.clientWidth || 900, H = cv.clientHeight || 600;
    const ui = parseFloat(this.ui.root.style.fontSize) / 16 || 1;
    // Very tall trees open at a readable size and scroll; ordinary ones fit whole.
    const k = clamp(Math.min(W / this.size.w, H / this.size.h), Math.min(0.72 * ui, W / this.size.w), 1.3 * ui);
    this.view = { k, x: (W - this.size.w * k) / 2, y: Math.max(0, (H - this.size.h * k) / 2) }; this.apply();
  }
  private zoom(f: number, cx: number, cy: number) {
    const k = clamp(this.view.k * f, 0.4, 2.5), r = k / this.view.k;
    this.view = { k, x: cx - (cx - this.view.x) * r, y: cy - (cy - this.view.y) * r }; this.apply();
  }
  private apply() { $(this.el, '.t-world').style.transform = `translate(${this.view.x}px,${this.view.y}px) scale(${this.view.k})`; }

  // ---------- side panel ----------
  private side() {
    const { pw } = this.ui, side = $(this.el, '.t-side');
    const ent = this.sel ? pw.node(this.sel) : null;
    if (ent && ent.def.id === this.cur) {
      const { def, node: n } = ent, r = pw.rank(n.id), max = Math.max(1, n.maxRank || 1), e = nodeEnhancement(def, n), why = pw.lockReason(n.id);
      const br = def.branches.find((b) => b.id === n.branch)?.name ?? n.branch;
      const slot = e.ability ? pw.slotOf(e.ability.id) : e.kind === 'melee' ? pw.slotOf('base.melee') : e.kind === 'throw' ? pw.slotOf('base.throw') : null;
      const key = slot ? pw.bindings.label(slot) : ['jump', 'dodge', 'sprint'].includes(e.kind) ? ENHANCE_INFO[e.kind].key : '';
      const reqs = (n.requires ?? []).map((q) => pw.node(q)?.node).filter(Boolean) as TalentNode[];
      side.innerHTML = `<div class="d-head ${n.capstone ? 'capstone' : ''}"><div class="d-ic">${nodeIcon(def, n)}</div><div><small>${esc(br)}${n.capstone ? ' · Capstone' : ''}</small><h3>${esc(n.name)}</h3></div></div>
        <div class="d-kind k-${e.kind}">${icon(e.kind)}<span>${esc(e.label)}</span>${key ? `<kbd>${esc(key)}</kbd>` : ''}</div>
        ${max > 1 && n.rankDescriptions?.length ? n.rankDescriptions.map((t, i) => `<div class="d-rank ${i < r ? 'got' : ''}"><label>Rank ${i + 1}</label><p>${esc(t)}</p></div>`).join('') : `<p class="d-desc">${esc(n.description)}</p>`}
        ${e.kind === 'active' && e.ability ? `<div class="meta">${abilityMeta(e.ability)}</div>${e.ability.description !== n.description ? `<p class="d-desc sub">${esc(e.ability.description)}</p>` : ''}` : ''}
        ${e.kind !== 'active' ? `<p class="d-note">Always active. Takes no slot on your ability bar.</p>` : ''}
        ${reqs.length || n.requiresPoints ? `<div class="d-req"><label>Requires</label>${reqs.map((q) => `<div class="${pw.rank(q.id) ? 'ok' : ''}" data-id="${esc(q.id)}">${icon(pw.rank(q.id) ? 'check' : 'lock')}${esc(q.name)}</div>`).join('')}${n.requiresPoints ? `<div class="${pw.invested(def.id) >= n.requiresPoints ? 'ok' : ''}">${icon(pw.invested(def.id) >= n.requiresPoints ? 'check' : 'lock')}${n.requiresPoints} points in ${esc(def.name)} <em>${pw.invested(def.id)}/${n.requiresPoints}</em></div>` : ''}</div>` : ''}
        <button class="cta" data-a="learn" ${why ? 'disabled' : ''}><span>${why === null ? (r ? 'Learn next rank' : 'Learn talent') : why === 'Mastered' ? 'Learned' : why === 'No talent points' ? 'No points available' : 'Locked'}</span>${why === null ? '<small>1 point</small>' : ''}</button>
        <div class="d-foot"><span>Click again or <kbd>Enter</kbd> to learn</span></div>`;
      return;
    }
    if (this.cur === 'synergy' || !this.cur) {
      side.innerHTML = `<div class="d-over"><small>Combined power</small><h3>Synergies</h3><p class="d-desc">Certain powers react with each other. Once you hold every power of a pairing, spend ${SYNERGY_COST} talent point to learn an ability or transformation neither has alone.</p>
      <p class="d-desc sub">Synergies grow stronger as you invest in their powers. Resetting talents refunds them.</p>
      <p class="d-desc sub">Pairings with powers you don't hold remain hidden until that power is offered to you.</p></div>`; return;
    }
    const def = pw.defs.get(this.cur)!, perk = freePerk(def, pw.measuredFor(def.id)), inv = pw.invested(def.id);
    const meas = pw.measuredFor(def.id)?.lines ?? [];
    const syn = pw.synergies.filter((s) => s.powers.includes(def.id) && s.powers.every((p) => pw.owned().includes(p)));
    side.innerHTML = `<div class="d-head"><div class="d-ic">${emblem(def)}</div><div><small>${inv} of ${TREE_COST} invested</small><h3>${esc(def.name)}</h3></div></div>
      <div class="meter"><i style="width:${(inv / TREE_COST) * 100}%"></i></div>
      <div class="d-chips">${dmgChip(def.damageType)}</div>
      <p class="d-desc sub">${esc(def.description)}</p>
      <label class="sec">Innate</label>
      <div class="perk"><div class="perk-ic">${perk.kind === 'active' && perk.ability ? abilityIcon(perk.ability) : icon(perk.kind)}</div><div><b>${esc(perk.name)}</b><em>${perk.kind === 'active' ? 'Ability' : ENHANCE_INFO[perk.kind].label}</em><p>${esc(perk.description)}</p></div></div>
      ${meas.length ? `<label class="sec">Current enhancements</label><ul class="meas">${meas.slice(0, 7).map((m) => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}
      ${syn.length ? `<label class="sec">Synergies</label>${syn.map((s) => this.synMini(s)).join('')}` : ''}
      <div class="legend"><span><i class="lg-a"></i>New ability</span><span><i class="lg-e"></i>Enhancement</span><span><i class="lg-c"></i>Capstone</span></div>
      <div class="d-foot"><span>Select a talent to inspect it. Drag to pan, scroll to zoom.</span></div>`;
  }
  private synMini(s: SynergyDef) {
    const on = this.ui.pw.activeSynergies().includes(s);
    return `<div class="synmini ${on ? 'on' : 'avail'}" data-tab="synergy">${anyIcon(s.icon, 'synergy')}<div><b>${esc(s.name)}</b><span>${on ? 'Active' : `Available · ${SYNERGY_COST} talent point`}</span></div></div>`;
  }

  // ---------- synergy board ----------
  private relevant() { const o = this.ui.pw.owned(); return this.ui.pw.synergies.filter((s) => s.powers.some((p) => o.includes(p)) && s.powers.every((p) => this.ui.pw.defs.has(p))); }
  private synBoard() {
    const { pw, game } = this.ui, owned = pw.owned(), act = pw.activeSynergies();
    const rel = this.relevant();
    const live = rel.filter((s) => s.powers.every((p) => owned.includes(p)));
    const room = 3 - owned.length;
    const future = rel.filter((s) => !live.includes(s) && s.powers.filter((p) => !owned.includes(p)).length <= room);
    const pair = (s: SynergyDef, hide: boolean) => s.powers.map((p) => { const d = pw.defs.get(p)!; return hide && !owned.includes(p) ? `<span class="pp unk">${icon('question')}</span>` : `<span class="pp" style="--c:${d.color}">${emblem(d)}</span>`; }).join('<i>+</i>');
    const card = (s: SynergyDef) => {
      const on = act.includes(s), can = pw.canLearn(s.id), c1 = pw.defs.get(s.powers[0])!.color, c2 = pw.defs.get(s.powers[1] ?? s.powers[0])!.color;
      const slot = s.ability ? pw.slotOf(s.ability.id) : null;
      return `<div class="syncard ${on ? 'on' : 'avail'}" data-syn="${esc(s.id)}" style="--c:${c1};--c2:${c2}"><div class="sc-top"><div class="pair">${pair(s, false)}</div><span class="state">${on ? 'Active' : 'Available'}</span></div>
        <h3>${esc(s.name)}</h3><div class="sc-kind">${s.ability ? 'Synergy ability' : 'Passive transformation'}${slot ? ` <kbd>${esc(pw.bindings.label(slot))}</kbd>` : ''}</div><p>${esc(s.description)}</p>
        <div class="sc-from">${s.powers.map((p) => esc(pw.defs.get(p)!.name)).join(' + ')}</div>
        ${s.ability ? `<div class="meta">${abilityMeta(s.ability)}</div>` : ''}
        <button class="cta" data-a="buysyn" data-s="${esc(s.id)}" ${can ? '' : 'disabled'}><span>${on ? 'Learned' : can ? 'Learn synergy' : 'No points available'}</span>${on ? '' : `<small>${SYNERGY_COST} point</small>`}</button></div>`;
    };
    const section = (title: string, list: SynergyDef[]) => (list.length ? `<section><h4>${title} <span>${list.length}</span></h4><div class="syngrid">${list.map(card).join('')}</div></section>` : '');
    const next = game.nextPick();
    $(this.el, '.t-syn').innerHTML = `
      ${section('Available to learn', live.filter((s) => !act.includes(s)))}${section('Active', act)}
      ${live.length ? '' : `<section><h4>Your combinations</h4><div class="empty-note">${owned.length < 2 ? `Synergies become available to buy once you hold two compatible powers.${next ? ` Your next power arrives at level ${next}.` : ''}` : 'Your current powers share no known synergy.'}</div></section>`}
      ${future.length ? `<section><h4>Undiscovered resonances <span>${future.length}</span></h4><div class="syngrid small">${future.map((s) => { const hidden = s.powers.filter((p) => !owned.includes(p)).map((p) => pw.defs.get(p)!); return `<div class="syncard unk"><div class="sc-top"><div class="pair">${pair(s, true)}</div><span class="state">${s.powers.length > 2 ? 'Triad' : 'Unknown'}</span></div><h3>${esc(s.name.replace(/[a-z]/g, (c, i) => (i % 3 === 1 ? c : '·')))}</h3><p>Resonates with ${hidden.map((d) => `${cap(d.damageType).toLowerCase()}`).join(' and ')} energy.</p></div>`; }).join('')}</div></section>` : ''}`;
  }
}
