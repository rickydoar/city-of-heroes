import * as THREE from 'three';
import { DAMAGE_TYPES, MAX_LEVEL, type DamageType, type MonsterInfo, type Objective } from '@/contracts';
import { SLOTS, SLOT_NAMES } from '@/game/bindings';
import { clamp } from '@/game/util';
import { $, cap, DMG_COLOR, dmgChip, esc, fmtDist, fmtNum, h, KIND_CSS, type Screen, type Settings, type UI } from './dom';
import { anyIcon, emblem, beastGlyph, icon } from './icons';
import { allMarkers, drawMarker, drawPlayer, mapImage } from './mapdraw';

const KIND_NAME: Record<string, string> = { main: 'Story', challenge: 'Challenge', event: 'World event', boss: 'Boss' };

// ------------------------------------------------------------------ Map
export class MapScreen implements Screen {
  el: HTMLElement; private cv: HTMLCanvasElement; private g: CanvasRenderingContext2D;
  private cx = 0; private cz = 0; private k = 0.3; private t = 0; private hover: Objective | null = null; private sel: Objective | null = null;
  private list: { o: Objective; active: boolean }[] = []; private showD = true;
  constructor(private ui: UI) {
    this.el = h('div', 'screen mapscr', `<canvas></canvas><aside class="m-side"></aside><div class="m-card hidden"></div>
      <div class="m-tools"><button data-a="in">${icon('plus')}</button><button data-a="out">${icon('minus')}</button><button data-a="me">${icon('locate')}</button></div>
      <div class="m-help"><span><kbd>Drag</kbd> Pan</span><span><kbd>Scroll</kbd> Zoom</span><span><kbd>Click</kbd> Set waypoint</span><span><kbd>Right click</kbd> Clear</span></div>`);
    this.cv = $(this.el, 'canvas'); this.g = this.cv.getContext('2d')!;
    let drag: { x: number; y: number; cx: number; cz: number; moved: boolean } | null = null;
    this.cv.addEventListener('pointerdown', (e) => { if (e.button === 0) { drag = { x: e.clientX, y: e.clientY, cx: this.cx, cz: this.cz, moved: false }; this.cv.setPointerCapture(e.pointerId); } });
    this.cv.addEventListener('pointermove', (e) => {
      if (drag) { const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.hypot(dx, dy) > 4) drag.moved = true; if (drag.moved) { this.cx = drag.cx - dx / this.k; this.cz = drag.cz - dy / this.k; this.clampC(); } }
      else { const r = this.cv.getBoundingClientRect(); this.hover = this.hit(e.clientX - r.left, e.clientY - r.top); this.cv.style.cursor = this.hover ? 'pointer' : 'crosshair'; this.card(); }
    });
    this.cv.addEventListener('pointerup', (e) => {
      const d = drag; drag = null; if (!d || d.moved) return;
      const r = this.cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, o = this.hit(x, y);
      if (o) { this.sel = o; this.ui.game.waypoint = o.position!.clone(); }
      else { this.sel = null; const [wx, wz] = this.toW(x, y); this.ui.game.waypoint = new THREE.Vector3(wx, Math.max(0, this.ui.ctx.world.groundHeight(wx, wz)), wz); }
      this.ui.sfx('ui.click'); this.ui.ctx.events.emitAny('waypoint:set', { position: this.ui.game.waypoint, objective: o }); this.card(); this.side();
    });
    this.cv.addEventListener('contextmenu', (e) => { e.preventDefault(); this.ui.game.waypoint = null; this.sel = null; this.card(); this.side(); });
    this.cv.addEventListener('wheel', (e) => { e.preventDefault(); const r = this.cv.getBoundingClientRect(); this.zoom(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    this.el.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-a],[data-o]'); if (!t) return;
      const W = this.cv.clientWidth / 2, H = this.cv.clientHeight / 2;
      if (t.dataset.a === 'in') this.zoom(1.4, W, H); else if (t.dataset.a === 'out') this.zoom(1 / 1.4, W, H);
      else if (t.dataset.a === 'me') this.center(); else if (t.dataset.a === 'clear') { ui.game.waypoint = null; this.sel = null; this.side(); this.card(); }
      else if (t.dataset.a === 'dist') { this.showD = !this.showD; this.side(); }
      else if (t.dataset.o) { const m = this.list.find((m) => m.o.id === t.dataset.o); if (m) { this.sel = m.o; this.cx = m.o.position!.x; this.cz = m.o.position!.z; this.k = Math.max(this.k, 0.5); ui.game.waypoint = m.o.position!.clone(); this.card(); this.side(); } }
    });
  }
  private minK() { const b = this.ui.ctx.world.bounds; return Math.min(this.cv.clientWidth / (b.maxX - b.minX), this.cv.clientHeight / (b.maxZ - b.minZ)) * 0.9 || 0.05; }
  private clampC() { const b = this.ui.ctx.world.bounds; this.cx = clamp(this.cx, b.minX, b.maxX); this.cz = clamp(this.cz, b.minZ, b.maxZ); }
  private center() { const p = this.ui.ctx.player.position; this.cx = p.x; this.cz = p.z; }
  private toS(x: number, z: number) { return [(x - this.cx) * this.k + this.cv.clientWidth / 2, (z - this.cz) * this.k + this.cv.clientHeight / 2]; }
  private toW(x: number, y: number) { return [(x - this.cv.clientWidth / 2) / this.k + this.cx, (y - this.cv.clientHeight / 2) / this.k + this.cz]; }
  private zoom(f: number, x: number, y: number) { const [ax, az] = this.toW(x, y); this.k = clamp(this.k * f, this.minK(), 4); const [bx, bz] = this.toW(x, y); this.cx += ax - bx; this.cz += az - bz; this.clampC(); }
  private hit(x: number, y: number) { let best: Objective | null = null, bd = 18; for (const m of this.list) { const [sx, sy] = this.toS(m.o.position!.x, m.o.position!.z); const d = Math.hypot(sx - x, sy - y); if (d < bd) { bd = d; best = m.o; } } return best; }
  show() {
    const g = this.ui.game; this.list = allMarkers(g.state.objectives ?? [], g.markers());
    this.sel = null; this.hover = null; this.center(); this.k = Math.max(this.minK(), Math.min(this.cv.clientWidth, 1400) / 3200);
    this.side(); this.card();
  }
  private side() {
    const { game, ctx } = this.ui, p = ctx.player.position, ch = Math.round(clamp(game.state.cityHealth, 0, 1) * 100);
    const d = ctx.world.districtAt(p.x, p.z);
    const row = (m: { o: Objective; active: boolean }) => `<button class="m-row ${this.sel?.id === m.o.id ? 'on' : ''}" data-o="${esc(m.o.id)}" style="--c:${KIND_CSS[m.o.kind]}"><i class="mk ${m.o.kind}"></i><div><b>${esc(m.o.title)}</b><span>${KIND_NAME[m.o.kind] ?? ''}${m.o.level ? ` · Level ${m.o.level}` : ''}</span></div><em>${fmtDist(Math.hypot(m.o.position!.x - p.x, m.o.position!.z - p.z))}</em></button>`;
    const act = this.list.filter((m) => m.active), rest = this.list.filter((m) => !m.active).sort((a, b) => a.o.position!.distanceTo(p) - b.o.position!.distanceTo(p));
    $(this.el, '.m-side').innerHTML = `<small>San Francisco</small><h2>${esc(d?.name ?? 'The Bay')}</h2>
      <div class="m-city"><label>City integrity</label><b>${ch}%</b><div class="meter"><i style="width:${ch}%"></i></div></div>
      <div class="m-list">${act.length ? '<h4>Active</h4>' + act.map(row).join('') : ''}${rest.length ? '<h4>Opportunities</h4>' + rest.slice(0, 30).map(row).join('') : ''}${!this.list.length ? '<div class="empty-note">No active leads.</div>' : ''}</div>
      <div class="m-legend">${['main', 'challenge', 'event', 'boss'].map((k) => `<span style="--c:${KIND_CSS[k]}"><i class="mk ${k}"></i>${KIND_NAME[k]}</span>`).join('')}</div>
      <div class="m-btns"><button class="btn sm" data-a="dist">${this.showD ? 'Hide' : 'Show'} districts</button>${game.waypoint ? '<button class="btn sm" data-a="clear">Clear waypoint</button>' : ''}</div>`;
  }
  private card() {
    const o = this.hover ?? this.sel, c = $(this.el, '.m-card'); c.classList.toggle('hidden', !o); if (!o) return;
    const p = this.ui.ctx.player.position;
    c.style.setProperty('--c', KIND_CSS[o.kind] ?? '#fff');
    c.innerHTML = `<small>${KIND_NAME[o.kind] ?? ''}${o.level ? ` · Level ${o.level}` : ''} · ${fmtDist(Math.hypot(o.position!.x - p.x, o.position!.z - p.z))}</small><h3>${esc(o.title)}</h3><p>${esc(o.description)}</p>`;
  }
  update(dt: number) {
    this.t += dt;
    const { ctx, game } = this.ui, cv = this.cv, g = this.g, W = cv.clientWidth, H = cv.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#0a1118'; g.fillRect(0, 0, W, H);
    const b = ctx.world.bounds, [x0, y0] = this.toS(b.minX, b.minZ);
    g.imageSmoothingQuality = 'high'; g.drawImage(mapImage(ctx), x0, y0, (b.maxX - b.minX) * this.k, (b.maxZ - b.minZ) * this.k);
    // survey grid
    g.strokeStyle = 'rgba(255,255,255,.04)'; g.lineWidth = 1; g.beginPath();
    const step = this.k > 1 ? 250 : 1000; for (let x = Math.ceil(b.minX / step) * step; x < b.maxX; x += step) { const [sx] = this.toS(x, 0); g.moveTo(sx, 0); g.lineTo(sx, H); } for (let z = Math.ceil(b.minZ / step) * step; z < b.maxZ; z += step) { const [, sy] = this.toS(0, z); g.moveTo(0, sy); g.lineTo(W, sy); } g.stroke();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    if (this.showD) {
      const placed: number[][] = [];
      const ds = (ctx.world.districts ?? []).slice().sort((a, c) => c.radius - a.radius);
      for (const d of ds) {
        const [x, y] = this.toS(d.center.x, d.center.z); if (x < -100 || y < -50 || x > W + 100 || y > H + 50) continue;
        const diff = d.minLevel - game.state.level, col = diff >= 8 ? '#ff5a6a' : diff >= 3 ? '#f0a050' : diff < -10 ? '#8a96a3' : '#dfe6ec';
        if (diff >= 3) { const r = d.radius * this.k, gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, diff >= 8 ? 'rgba(255,60,80,.16)' : 'rgba(255,160,60,.10)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); }
        g.font = '600 13px "GT Sans","Barlow",sans-serif'; (g as any).letterSpacing = '2px';
        const label = d.name.toUpperCase(), w = g.measureText(label).width / 2 + 8;
        if (placed.some((q) => Math.abs(q[0] - x) < q[2] + w && Math.abs(q[1] - y) < 30)) continue;
        placed.push([x, y, w]);
        g.shadowColor = '#000'; g.shadowBlur = 6; g.fillStyle = 'rgba(235,240,245,.82)'; g.fillText(label, x, y);
        (g as any).letterSpacing = '1px'; g.font = '600 11px "GT Sans","Barlow",sans-serif'; g.fillStyle = col; g.fillText(`${d.minLevel}–${d.maxLevel}`, x, y + 15); g.shadowBlur = 0;
      }
      (g as any).letterSpacing = '0px';
    }
    if (this.k > 0.6) for (const l of ctx.world.landmarks ?? []) { const [x, y] = this.toS(l.position.x, l.position.z); if (x < 0 || y < 0 || x > W || y > H) continue; g.fillStyle = 'rgba(255,255,255,.5)'; g.fillRect(x - 2, y - 2, 4, 4); g.font = '500 11px "GT Sans",sans-serif'; g.fillStyle = 'rgba(255,255,255,.55)'; g.fillText(l.name, x, y + 12); }
    const p = ctx.player.position, [px, py] = this.toS(p.x, p.z);
    for (const e of ctx.entities.all()) if (e.alive && e.team === 'monster') { const [x, y] = this.toS(e.position.x, e.position.z); g.fillStyle = '#ff4560'; g.beginPath(); g.arc(x, y, e.tags.has('boss') ? 6 : 3, 0, 7); g.fill(); }
    const route = game.waypoint ?? game.state.objectives?.find((o) => o.position)?.position;
    if (route) { const [x, y] = this.toS(route.x, route.z); g.setLineDash([6, 6]); g.lineDashOffset = -this.t * 20; g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(px, py); g.lineTo(x, y); g.stroke(); g.setLineDash([]); }
    for (const m of this.list) { const [x, y] = this.toS(m.o.position!.x, m.o.position!.z); const big = m.o === this.hover || m.o === this.sel; drawMarker(g, m.o.kind, x, y, (m.active ? 10 : 8) * (big ? 1.35 : 1), m.active || big, this.t); }
    if (game.waypoint) { const [x, y] = this.toS(game.waypoint.x, game.waypoint.z); g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath(); g.arc(x, y, 17, 0, 7); g.stroke(); if (!this.list.some((m) => m.o.position!.distanceTo(game.waypoint!) < 1)) drawMarker(g, 'waypoint', x, y, 8, true); }
    drawPlayer(g, px, py, -ctx.player.yaw, 10);
    // scale bar
    const meters = [100, 250, 500, 1000, 2000, 5000].find((m) => m * this.k > 80) ?? 5000;
    g.fillStyle = 'rgba(255,255,255,.7)'; g.fillRect(W - 40 - meters * this.k, H - 30, meters * this.k, 2); g.font = '500 11px "GT Sans",sans-serif'; g.fillText(fmtDist(meters), W - 40 - (meters * this.k) / 2, H - 42);
  }
}

// ------------------------------------------------------------------ Bestiary
const TAGS: Record<string, string> = { antiair: 'Counters flyers', 'anti-air': 'Counters flyers', antispeed: 'Counters speedsters', antitele: 'Resists telekinesis', antitelekinesis: 'Counters telekinesis', antitank: 'Breaks guards', antiranged: 'Closes on ranged heroes', antikite: 'Punishes kiting' };
const tagName = (t: string) => TAGS[t.toLowerCase()] ?? cap(t.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' '));

export class Bestiary implements Screen {
  el: HTMLElement; private sel = ''; private weak: DamageType | '' = ''; private tier = 0;
  constructor(private ui: UI) {
    this.el = h('div', 'screen bestiary', '<div class="b-left"><div class="b-tools"></div><div class="b-list"></div></div><div class="b-detail"></div>');
    this.el.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-k],[data-w],[data-t]'); if (!t) return;
      if (t.dataset.k !== undefined) { this.sel = t.dataset.k; ui.sfx('ui.hover'); }
      if (t.dataset.w !== undefined) this.weak = this.weak === t.dataset.w ? '' : (t.dataset.w as DamageType);
      if (t.dataset.t !== undefined) this.tier = Number(t.dataset.t);
      this.render();
    });
  }
  private cat(): MonsterInfo[] { const c = [...(this.ui.ctx.monsters?.catalog ?? [])]; for (const b of this.ui.ctx.bosses?.catalog ?? []) if (!c.some((m) => m.kind === b.kind)) c.push(b); return c; }
  private known(m: MonsterInfo) { return this.ui.game.debug || m.kind in this.ui.game.seen; }
  show() { this.render(); }
  private render() {
    const all = this.cat(), tiers = [...new Set(all.map((m) => m.tier))].sort((a, b) => a - b);
    const list = all.filter((m) => (!this.tier || m.tier === this.tier) && (!this.weak || (this.known(m) && m.weaknesses?.includes(this.weak)))).sort((a, b) => a.tier - b.tier || a.minLevel - b.minLevel);
    if (!list.some((m) => m.kind === this.sel)) this.sel = (list.find((m) => this.known(m)) ?? list[0])?.kind ?? '';
    const found = all.filter((m) => this.known(m)).length;
    $(this.el, '.b-tools').innerHTML = `<div class="b-count"><b>${found}</b> / ${all.length} catalogued</div>
      <div class="filters"><button data-t="0" class="${!this.tier ? 'on' : ''}">All</button>${tiers.map((t) => `<button data-t="${t}" class="${this.tier === t ? 'on' : ''}">Tier ${t}</button>`).join('')}</div>
      <div class="b-weak"><label>Weak to</label>${DAMAGE_TYPES.map((d) => `<button data-w="${d}" title="${cap(d)}" class="${this.weak === d ? 'on' : ''}" style="--c:${DMG_COLOR[d]}">${icon(d)}</button>`).join('')}</div>`;
    const L = $(this.el, '.b-list'), sc = L.scrollTop;
    L.innerHTML = list.map((m) => { const k = this.known(m), boss = m.tags?.includes('boss'); return `<button class="b-row ${m.kind === this.sel ? 'on' : ''} ${k ? '' : 'unk'} ${boss ? 'boss' : ''}" data-k="${esc(m.kind)}"><span class="b-g">${k ? this.portrait(m) : icon('question')}</span><div><b>${k ? esc(m.name) : 'Unidentified'}</b><span>${boss ? 'Apex · ' : ''}Tier ${m.tier} · Lv ${m.minLevel}–${m.maxLevel}</span></div>${k ? `<span class="b-w">${(m.weaknesses ?? []).slice(0, 3).map((w) => `<i style="color:${DMG_COLOR[w]}">${icon(w)}</i>`).join('')}</span>` : ''}</button>`; }).join('') || '<div class="empty-note">No specimens match.</div>';
    L.scrollTop = sc;
    const m = all.find((x) => x.kind === this.sel), D = $(this.el, '.b-detail');
    if (!m) { D.innerHTML = ''; return; }
    if (!this.known(m)) { D.innerHTML = `<div class="b-hero unk"><div class="b-art">${icon('question')}</div><div><small>Tier ${m.tier} · Levels ${m.minLevel}–${m.maxLevel}</small><h2>Unidentified specimen</h2><p>Encounter this creature in the city to record its traits.</p></div></div>`; return; }
    const mine = new Map<DamageType, string[]>(); for (const id of this.ui.pw.owned()) { const d = this.ui.pw.defs.get(id)!; mine.set(d.damageType, [...(mine.get(d.damageType) ?? []), d.name]); }
    const good = [...mine].filter(([t]) => m.weaknesses?.includes(t)).flatMap(([, n]) => n), bad = [...mine].filter(([t]) => m.resistances?.includes(t)).flatMap(([, n]) => n);
    const boss = m.tags?.includes('boss');
    D.className = 'b-detail' + (boss ? ' boss' : '');
    D.innerHTML = `<div class="b-hero"><div class="b-art">${this.portrait(m)}</div><div><small>${boss ? 'Apex threat' : 'Specimen'} · Tier ${m.tier}</small><h2>${esc(m.name)}</h2><div class="b-tags">${(m.tags ?? []).filter((t) => t !== 'boss').map((t) => `<span class="${/^anti/i.test(t) ? 'warn' : ''}">${esc(tagName(t))}</span>`).join('')}</div></div></div>
      <p class="b-desc">${esc(m.description)}</p>
      <div class="b-stats"><div><label>Levels</label><b>${m.minLevel}–${m.maxLevel}</b></div><div><label>Threat tier</label><b>${m.tier}</b></div><div><label>Defeated</label><b>${fmtNum(this.ui.game.seen[m.kind] ?? 0)}</b></div></div>
      <div class="b-cols"><div><h4>Weaknesses</h4><div class="chips">${(m.weaknesses ?? []).map((w) => dmgChip(w, 'weak')).join('') || '<span class="none">None known</span>'}</div></div><div><h4>Resistances</h4><div class="chips">${(m.resistances ?? []).map((w) => dmgChip(w, 'res')).join('') || '<span class="none">None known</span>'}</div></div></div>
      ${mine.size ? `<div class="b-match ${good.length ? 'good' : bad.length ? 'bad' : ''}"><label>Your matchup</label><p>${good.length ? `<b>${esc(good.join(', '))}</b> exploits its weakness.` : ''}${bad.length ? ` It resists <b>${esc(bad.join(', '))}</b>.` : ''}${!good.length && !bad.length ? 'Your powers deal standard damage.' : ''}</p></div>` : ''}`;
  }
  private portrait(m: MonsterInfo) { const x = m as any; const src = x.portrait ?? x.icon ?? x.image; return src ? anyIcon(src, 'm_default') : icon(beastGlyph(`${m.name} ${m.kind} ${(m.tags ?? []).join(' ')}`, !!m.tags?.includes('boss'), m.description ?? '')); }
}

// ------------------------------------------------------------------ Settings
type Opt = { k: keyof Settings; label: string; type: 'range' | 'toggle' | 'choice'; min?: number; max?: number; step?: number; choices?: [string | number, string][]; fmt?: (v: number) => string; hint?: string };
const pct = (v: number) => Math.round(v * 100) + '%';
const OPTS: [string, Opt[]][] = [
  ['Display', [
    { k: 'quality', label: 'Graphics quality', type: 'choice', choices: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']] },
    { k: 'fov', label: 'Field of view', type: 'range', min: 50, max: 90, step: 1, fmt: (v) => v + '°' },
    { k: 'uiScale', label: 'Interface scale', type: 'range', min: 0.75, max: 1.3, step: 0.05, fmt: pct },
    { k: 'shake', label: 'Camera shake', type: 'range', min: 0, max: 1, step: 0.1, fmt: pct },
    { k: 'showFps', label: 'Show frame rate', type: 'toggle' }]],
  ['Audio', (['master', 'music', 'sfx', 'ambience'] as const).map((k) => ({ k, label: { master: 'Master volume', music: 'Music', sfx: 'Effects', ambience: 'Ambience' }[k], type: 'range' as const, min: 0, max: 1, step: 0.05, fmt: pct }))],
  ['Gameplay', [
    { k: 'difficulty', label: 'Difficulty', type: 'choice', choices: [[0.6, 'Story'], [1, 'Hero'], [1.5, 'Veteran'], [2, 'Nightmare']], hint: 'Scales the damage you take.' },
    { k: 'sensitivity', label: 'Camera sensitivity', hint: 'Hold the right mouse button and drag to look around.', type: 'range', min: 0.2, max: 3, step: 0.05, fmt: (v) => v.toFixed(2) },
    { k: 'invertY', label: 'Invert vertical look', type: 'toggle' },
    { k: 'damageNumbers', label: 'Damage numbers', type: 'toggle' }, { k: 'enemyBars', label: 'Enemy health bars', type: 'toggle' },
    { k: 'minimapRotate', label: 'Rotate minimap', type: 'toggle' }, { k: 'subtitles', label: 'Subtitles', type: 'toggle' }]],
  ['Controls', []],
];
export class SettingsScreen implements Screen {
  el: HTMLElement; private tab = 0; private rec: string | null = null; private msg = '';
  constructor(private ui: UI) {
    this.el = h('div', 'screen settings', '<nav></nav><div class="s-body"></div>');
    this.el.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-tab],[data-k],[data-bind],[data-a]'); if (!t) return;
      const s = ui.settings as any;
      if (t.dataset.tab) { this.tab = Number(t.dataset.tab); this.rec = null; this.msg = ''; }
      else if (t.dataset.bind) { this.rec = t.dataset.bind; this.msg = ''; }
      else if (t.dataset.a === 'resetkeys') { ui.pw.bindings.reset(); ui.ctx.events.emit('loadout:changed', {}); }
      else if (t.dataset.k) { const o = this.opt(t.dataset.k); s[o.k] = o.type === 'toggle' ? !s[o.k] : o.choices![Number(t.dataset.i)][0]; ui.applySettings(); }
      ui.sfx('ui.click'); this.render();
    });
    this.el.addEventListener('input', (e) => {
      const i = e.target as HTMLInputElement, o = this.opt(i.dataset.r!); (ui.settings as any)[o.k] = Number(i.value);
      i.style.setProperty('--p', ((Number(i.value) - o.min!) / (o.max! - o.min!)) * 100 + '%'); (i.nextElementSibling as HTMLElement).textContent = o.fmt!(Number(i.value));
      if (o.k !== 'uiScale') ui.applySettings();
    });
    this.el.addEventListener('change', () => ui.applySettings());
  }
  private opt(k: string) { return OPTS.flatMap((o) => o[1]).find((o) => o.k === k)!; }
  show() { this.rec = null; this.msg = ''; this.render(); }
  hide() { this.rec = null; }
  key(e: KeyboardEvent) {
    if (!this.rec) return false; e.preventDefault();
    if (e.code !== 'Escape') { this.msg = this.ui.pw.bindings.bind(this.rec as any, e.code) ?? ''; this.ui.ctx.events.emit('loadout:changed', {}); this.ui.ctx.events.emitAny('bindings:changed', { ...this.ui.pw.bindings.map }); }
    this.rec = null; this.render(); return true;
  }
  private render() {
    const s = this.ui.settings as any;
    $(this.el, 'nav').innerHTML = OPTS.map(([n], i) => `<button data-tab="${i}" class="${i === this.tab ? 'on' : ''}">${n}</button>`).join('');
    const [name, opts] = OPTS[this.tab];
    let body = opts.map((o) => {
      const v = s[o.k];
      const c = o.type === 'range' ? `<input type="range" data-r="${o.k}" min="${o.min}" max="${o.max}" step="${o.step}" value="${v}" style="--p:${((v - o.min!) / (o.max! - o.min!)) * 100}%"><output>${o.fmt!(v)}</output>`
        : o.type === 'toggle' ? `<button class="tog ${v ? 'on' : ''}" data-k="${o.k}"><i></i></button>`
          : `<div class="seg">${o.choices!.map(([cv, l], i) => `<button data-k="${o.k}" data-i="${i}" class="${cv === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
      return `<div class="s-row"><div><b>${o.label}</b>${o.hint ? `<small>${o.hint}</small>` : ''}</div><div class="s-c">${c}</div></div>`;
    }).join('');
    if (name === 'Controls') {
      const fixed = [['Move', 'W A S D'], ['Look around', 'RMB drag'], ['Look while attacking', 'LMB drag'], ['Sprint', 'Shift'], ['Jump / ascend · double-tap to fly', 'Space'], ['Descend', 'C'], ['Dodge', 'Ctrl / Alt'], ['Interact', 'F'], ['Talents', 'T'], ['Ability bar', 'K'], ['Map', 'M'], ['Bestiary', 'B'], ['Journal', 'J'], ['Choose pending power', 'N'], ['Pause', 'Esc']];
      body = `<div class="s-cols"><div><h4>General</h4>${fixed.map(([a, k]) => `<div class="s-row tight"><b>${a}</b><kbd>${k}</kbd></div>`).join('')}</div><div><h4>Ability bar</h4>${SLOTS.map((sl) => `<div class="s-row tight"><b>${SLOT_NAMES[sl]}</b><button class="l-key ${this.rec === sl ? 'rec' : ''}" data-bind="${sl}">${this.rec === sl ? 'Press a key' : esc(this.ui.pw.bindings.label(sl))}</button></div>`).join('')}<p class="s-msg">${esc(this.msg)}</p><button class="btn sm" data-a="resetkeys">Restore defaults</button></div></div>`;
    }
    $(this.el, '.s-body').innerHTML = `<h2>${name}</h2>${body}`;
  }
}

// ------------------------------------------------------------------ Journal / hero overview
export function heroSummary(ui: UI) {
  const { game, pw } = ui, s = game.state;
  const xf = s.level >= MAX_LEVEL ? 1 : s.xp / s.xpToNext;
  return `<div class="hero-sum"><div class="hs-l"><b>${s.level}</b><span>Level</span></div><div class="hs-r"><div class="meter"><i style="width:${xf * 100}%"></i></div><small>${s.level >= MAX_LEVEL ? 'Maximum level' : `${fmtNum(s.xp)} / ${fmtNum(s.xpToNext)} XP`}</small>
    <div class="hs-p">${pw.owned().map((id) => { const d = pw.defs.get(id)!; return `<span style="--c:${d.color}">${emblem(d)}${esc(d.name)} <em>${pw.invested(id)}</em></span>`; }).join('')}</div></div></div>`;
}
export function statGrid(ui: UI) {
  const s = ui.game.state, st = s.stats, t = st.playTime ?? 0;
  const rows: [string, string][] = [['Time played', `${Math.floor(t / 3600)}h ${Math.floor((t % 3600) / 60)}m`], ['Monsters defeated', fmtNum(s.kills)], ['Elites defeated', fmtNum(st.elites ?? 0)], ['Titans felled', fmtNum(st.bosses ?? 0)], ['Missions completed', fmtNum(st.missions ?? 0)], ['Strongest hit', fmtNum(st.bestHit ?? 0)], ['Distance covered', fmtDist(st.distance ?? 0)], ['Times downed', fmtNum(st.deaths ?? 0)]];
  return `<div class="stats">${rows.map(([a, b]) => `<div><label>${a}</label><b>${b}</b></div>`).join('')}</div>`;
}
export class Journal implements Screen {
  el: HTMLElement;
  constructor(private ui: UI) {
    this.el = h('div', 'screen journal');
    this.el.addEventListener('click', (e) => { const t = (e.target as HTMLElement).closest<HTMLElement>('[data-o]'); if (!t) return; const o = ui.game.state.objectives.find((o) => o.id === t.dataset.o); if (o?.position) { ui.game.waypoint = o.position.clone(); ui.close(); } });
  }
  show() {
    const { game, ctx } = this.ui, m = ctx.missions as any;
    let log: any[] = [];
    try { const j = typeof m?.journal === 'function' ? m.journal() : m?.journal ?? m?.log; if (Array.isArray(j)) log = j; } catch { /* optional */ }
    const objs = game.state.objectives ?? [];
    this.el.innerHTML = `<div class="j-main"><h4>Current objectives</h4>${objs.map((o) => `<div class="j-o" style="--c:${KIND_CSS[o.kind]}"><small>${KIND_NAME[o.kind] ?? ''}${o.level ? ` · Level ${o.level}` : ''}</small><h3>${esc(o.title)}</h3><p>${esc(o.description)}</p>${o.total ? `<div class="meter"><i style="width:${clamp((o.progress ?? 0) / o.total, 0, 1) * 100}%"></i></div>` : ''}${o.position ? `<button class="btn sm" data-o="${esc(o.id)}">Track</button>` : ''}</div>`).join('') || '<div class="empty-note">The city is quiet for now.</div>'}
      ${log.length ? `<h4>Chronicle</h4>${log.map((l) => `<div class="j-log ${l.done || l.completed ? 'done' : ''}"><b>${esc(l.title ?? l.name ?? l)}</b>${l.description || l.text || l.summary ? `<p>${esc(l.description ?? l.text ?? l.summary)}</p>` : ''}</div>`).join('')}` : ''}</div>
      <aside><h4>Hero record</h4>${heroSummary(this.ui)}${statGrid(this.ui)}</aside>`;
  }
}
