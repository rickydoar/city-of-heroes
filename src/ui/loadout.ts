import type { AbilityDef, SlotId } from '@/contracts';
import { ENHANCE_INFO, type EnhanceKind } from '@/game/enhance';
import { keyLabel, SLOT_NAMES } from '@/game/bindings';
import type { EnhanceEntry } from '@/game/powers';
import { $, $$, esc, h, type Screen, type UI } from './dom';
import { emblem, icon } from './icons';
import { abilityIcon, abilityMeta } from './talents';

const GROUPS: [string, SlotId[]][] = [['Mouse', ['primary', 'secondary']], ['Abilities', ['slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6']], ['Synergy', ['synergy1', 'synergy2']], ['Utility', ['utility']]];

/** Ability bar editor: drag to assign, swap or clear; click a key cap to rebind. */
export class Loadout implements Screen {
  el: HTMLElement;
  private picked: string | null = null;
  private inspect: string | null = null;
  private binding: SlotId | null = null;
  private msg = '';
  private drag: { id: string; from: SlotId | null; x: number; y: number; ghost: HTMLElement | null } | null = null;

  constructor(private ui: UI) {
    this.el = h('div', 'screen loadout', `<div class="l-body"><div class="l-lib"></div><aside class="l-side"></aside></div><div class="l-dock"><div class="l-help"></div><div class="l-bar"></div></div>`);
    this.el.addEventListener('pointerdown', (e) => this.down(e));
    addEventListener('pointermove', (e) => this.move(e));
    addEventListener('pointerup', (e) => this.up(e));
    addEventListener('mousedown', (e) => { if (this.binding && this.el.isConnected && this.armed) { e.preventDefault(); e.stopPropagation(); this.bind('Mouse' + e.button); } }, true);
    this.el.addEventListener('contextmenu', (e) => { e.preventDefault(); const s = (e.target as HTMLElement).closest<HTMLElement>('[data-slot]'); if (s && !this.justBound()) { ui.pw.equip(s.dataset.slot as SlotId, null); this.render(); } });
    this.el.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-bind],[data-a]'); if (!t || this.justBound()) return;
      if (t.dataset.bind) { this.binding = t.dataset.bind as SlotId; this.msg = ''; this.armed = false; setTimeout(() => (this.armed = true), 50); this.render(); }
      else if (t.dataset.a === 'resetbar') { ui.pw.resetBar(); this.render(); }
      else if (t.dataset.a === 'resetkeys') { ui.pw.bindings.reset(); this.changed(); this.render(); }
      else if (t.dataset.a === 'unequip' && this.inspect) { const s = ui.pw.slotOf(this.inspect); if (s) ui.pw.equip(s, null); this.render(); }
    });
    this.el.addEventListener('mouseover', (e) => { if (this.drag || this.picked) return; const t = (e.target as HTMLElement).closest<HTMLElement>('[data-ab]'); if (t?.dataset.ab && t.dataset.ab !== this.inspect) { this.inspect = t.dataset.ab; this.side(); } });
  }
  private armed = false; private boundAt = 0;
  private justBound() { return performance.now() - this.boundAt < 250; }
  private changed() { this.ui.ctx.events.emit('loadout:changed', {}); this.ui.ctx.events.emitAny('bindings:changed', { ...this.ui.pw.bindings.map }); }

  show() { this.picked = null; this.binding = null; this.msg = ''; this.inspect ??= this.ui.pw.unlockedAbilities()[0]?.id ?? null; this.render(); }
  hide() { this.binding = null; this.endDrag(); }
  key(e: KeyboardEvent) {
    if (this.binding) { e.preventDefault(); if (e.code === 'Escape') { this.binding = null; this.render(); } else this.bind(e.code); return true; }
    if (this.picked) {
      const s = (Object.keys(this.ui.pw.bindings.map) as SlotId[]).find((s) => this.ui.pw.bindings.map[s] === e.code);
      if (s) { this.assign(s, this.picked); return true; }
      if (e.code === 'Escape') { this.picked = null; this.render(); return true; }
    }
    return false;
  }
  private bind(code: string) {
    const s = this.binding!; this.binding = null; this.armed = false; this.boundAt = performance.now();
    const err = this.ui.pw.bindings.bind(s, code);
    this.msg = err ?? `${SLOT_NAMES[s]} bound to ${keyLabel(code)}`;
    this.ui.sfx(err ? 'ui.error' : 'ui.click'); if (!err) this.changed();
    this.render();
  }
  private assign(s: SlotId, id: string | null) { this.ui.pw.equip(s, id); this.picked = null; this.ui.sfx('ui.equip'); this.render(); }

  private down(e: PointerEvent) {
    if (e.button !== 0 || this.binding) return;
    const t = e.target as HTMLElement; if (t.closest('[data-bind],[data-a]')) return;
    const src = t.closest<HTMLElement>('[data-ab],[data-slot]'); if (!src) return;
    this.drag = { id: src.dataset.ab ?? '', from: (src.dataset.slot as SlotId) ?? null, x: e.clientX, y: e.clientY, ghost: null };
  }
  private move(e: PointerEvent) {
    const d = this.drag; if (!d || !d.id) return;
    if (!d.ghost) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
      const a = this.ui.pw.ability(d.id)!;
      d.ghost = h('div', 'ghost-ic', abilityIcon(a), this.ui.root); d.ghost.style.setProperty('--c', this.ui.pw.colorOf(a));
      this.el.classList.add('dragging');
    }
    d.ghost.style.transform = `translate(${e.clientX - 28}px,${e.clientY - 28}px)`;
    const over = this.slotAt(e);
    for (const s of $$(this.el, '[data-slot]')) s.classList.toggle('over', s.dataset.slot === over);
  }
  private slotAt(e: PointerEvent) { return ((document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-slot]')?.dataset.slot as SlotId) ?? null; }
  private endDrag() { this.drag?.ghost?.remove(); this.drag = null; this.el.classList.remove('dragging'); }
  private up(e: PointerEvent) {
    const d = this.drag; if (!d) return;
    const dragged = !!d.ghost; this.endDrag();
    if (dragged) { const s = this.slotAt(e); if (s) this.assign(s, d.id); else if (d.from) this.assign(d.from, null); return; }
    if (d.from && this.picked) return this.assign(d.from, this.picked);
    if (d.id) { this.picked = this.picked === d.id ? null : d.id; this.inspect = d.id; this.ui.sfx('ui.click'); this.render(); }
  }

  private render() {
    const { pw } = this.ui, all = pw.unlockedAbilities();
    const item = (a: AbilityDef) => {
      const s = pw.slotOf(a.id), n = pw.enhancementsFor(a).length;
      return `<div class="ab ${this.picked === a.id ? 'picked' : ''} ${s ? 'eq' : ''}" data-ab="${esc(a.id)}" style="--c:${pw.colorOf(a)}"><div class="ab-ic">${abilityIcon(a)}</div><div class="ab-t"><b>${esc(a.name)}</b><span>${n ? `<em>${n} enhancement${n > 1 ? 's' : ''}</em>` : esc(a.description)}</span></div>${s ? `<kbd>${esc(pw.bindings.label(s))}</kbd>` : ''}</div>`;
    };
    const sec = (title: string, list: AbilityDef[], head = '') => (list.length ? `<section><h4>${head}${esc(title)}</h4><div class="abgrid">${list.map(item).join('')}</div></section>` : '');
    const total = pw.totalMeasured();
    const moves = (['jump', 'dodge', 'sprint', 'defense', 'passive'] as EnhanceKind[]).map((k) => ({ k, list: pw.enhancements(k), m: total?.byKind[k] ?? [] }));
    const lib = $(this.el, '.l-lib'), sc = lib.scrollTop;
    lib.innerHTML = sec('Core actions', all.filter((a) => a.powerId === 'base'))
      + pw.owned().map((id) => { const d = pw.defs.get(id)!; return sec(d.name, all.filter((a) => a.powerId === id), `<span style="color:${d.color}">${emblem(d)}</span>`); }).join('')
      + sec('Synergies', all.filter((a) => a.powerId === 'synergy'))
      + (all.every((a) => a.powerId === 'base') ? '<div class="empty-note">New abilities unlock as you learn talents. Until then your power flows through your core actions.</div>' : '')
      + `<section><h4>Always active</h4><div class="moves">${moves.filter((m) => m.list.length || m.m.length || ['jump', 'dodge', 'sprint'].includes(m.k)).map((m) => `<div class="move"><header>${icon(m.k)}<b>${m.k === 'passive' ? 'Passives' : ENHANCE_INFO[m.k].short}</b>${ENHANCE_INFO[m.k].key ? `<kbd>${ENHANCE_INFO[m.k].key}</kbd>` : ''}</header>${m.m.map((x) => `<div class="m-stat">${esc(x)}</div>`).join('')}${this.entries(m.list) || (m.m.length ? '' : '<p class="none">Unmodified</p>')}</div>`).join('')}</div></section>`;
    lib.scrollTop = sc;
    const slots = new Map(pw.slots().map((s) => [s.slot, s]));
    $(this.el, '.l-bar').innerHTML = GROUPS.map(([g, ids]) => `<div class="l-group"><label>${g}</label><div>${ids.map((id) => { const a = slots.get(id)!.ability; return `<div class="l-cell"><div class="l-slot ${a ? '' : 'empty'} ${a && this.picked === a.id ? 'picked' : ''}" data-slot="${id}" ${a ? `data-ab="${esc(a.id)}"` : ''} style="--c:${pw.colorOf(a)}">${a ? abilityIcon(a) : ''}</div><button class="l-key ${this.binding === id ? 'rec' : ''}" data-bind="${id}" title="Rebind">${this.binding === id ? '···' : esc(pw.bindings.label(id))}</button></div>`; }).join('')}</div></div>`).join('');
    this.el.classList.toggle('picking', !!this.picked);
    $(this.el, '.l-help').innerHTML = `<span class="${this.msg ? 'msg' : ''}">${this.binding ? `Press a key or mouse button for ${SLOT_NAMES[this.binding]} · Esc cancels` : this.picked ? 'Choose a slot, or press its key' : esc(this.msg) || 'Drag abilities onto the bar · Drag off or right-click to clear · Click a key to rebind'}</span><button class="btn sm" data-a="resetbar">Reset bar</button><button class="btn sm" data-a="resetkeys">Reset keys</button>`;
    this.side();
  }
  private entries(l: EnhanceEntry[]) { return l.map((e) => `<div class="entry" style="--c:${e.color}"><b>${esc(e.name)}</b><p>${esc(e.description)}</p></div>`).join(''); }
  private side() {
    const { pw } = this.ui, a = this.inspect ? pw.unlockedAbilities().find((x) => x.id === this.inspect) : null, side = $(this.el, '.l-side');
    if (!a) { side.innerHTML = ''; return; }
    const src = a.powerId === 'base' ? 'Core action' : a.powerId === 'synergy' ? 'Synergy' : pw.defs.get(a.powerId)?.name ?? '';
    const enh = pw.enhancementsFor(a), s = pw.slotOf(a.id);
    const k: EnhanceKind | null = a.id === 'base.melee' ? 'melee' : a.id === 'base.throw' ? 'throw' : null;
    const meas = k ? pw.totalMeasured()?.byKind[k] ?? [] : [];
    side.style.setProperty('--c', pw.colorOf(a));
    side.innerHTML = `<div class="d-head"><div class="d-ic">${abilityIcon(a)}</div><div><small>${esc(src)}</small><h3>${esc(a.name)}</h3></div></div><div class="meta">${abilityMeta(a)}</div><p class="d-desc">${esc(a.description)}</p>
      <div class="d-slot">${s ? `Bound to <kbd>${esc(pw.bindings.label(s))}</kbd>` : 'Not on your bar'}</div>
      ${meas.length || enh.length ? `<label class="sec">Enhancements</label>${meas.length ? `<ul class="meas">${meas.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}${this.entries(enh)}` : `<p class="d-note">Talents that modify this ${a.powerId === 'base' ? 'action' : 'ability'} will appear here.</p>`}`;
  }
}
