import * as THREE from 'three';
import type { PowerDef, PowerId, Vec3 } from '@/contracts';
import { ENHANCE_INFO, freePerk, nodeEnhancement } from '@/game/enhance';
import { synergyReq } from '@/game/powers';
import { clamp, safe, smooth, v3 } from '@/game/util';
import { $, $$, dmgChip, esc, h, retrigger, type UI } from './dom';
import { emblem, icon } from './icons';
import { abilityIcon } from './talents';

/** Full-screen power choice. The live 3D preview plays in the world behind a transparent stage. */
export class PowerSelect {
  el: HTMLElement;
  private opts: PowerDef[] = [];
  private i = 0;
  private cleanup: (() => void) | null = null;
  private at = v3(); private t = 0; private swing = 0; private ang = 0; private open = false; private locking = false;
  private fallbackT = 0; private usingFallback = false; private prevFov = 60; private dist = 17; private lift = 3;
  private savedYaw = 0; private token = 0;

  constructor(private ui: UI) {
    this.el = h('div', 'select hidden', '', ui.root);
    this.el.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('[data-i],[data-a]'); if (!t || this.locking) return;
      if (t.dataset.i !== undefined) this.focus(Number(t.dataset.i));
      else if (t.dataset.a === 'choose') this.choose();
      else if (t.dataset.a === 'later') { this.hide(); ui.game.deferPick(); }
    });
  }

  show(ids: PowerId[]) {
    const { ctx, pw } = this.ui;
    this.opts = ids.map((id) => pw.defs.get(id)!).filter(Boolean);
    if (!this.opts.length) return;
    this.open = true; this.locking = false; this.i = -1; this.t = 0;
    const n = pw.owned().length;
    this.el.className = 'select';
    this.el.innerHTML = `
      <div class="sel-bg"></div><canvas class="sel-motes"></canvas><div class="sel-frame"></div>
      <header class="sel-head"><small>${['The awakening', 'Second awakening', 'Final awakening'][n] ?? 'Awakening'}</small>
        <h1>${n === 0 ? 'Choose your power' : n === 1 ? 'Choose a second power' : 'Choose your final power'}</h1>
        <p>Four possibilities rose out of the exposure. Only one can take hold.</p></header>
      <div class="sel-stage"><div class="sel-sigil"></div></div>
      <aside class="sel-info"><div class="si-body"></div><button class="cta" data-a="choose"><span></span></button></aside>
      <nav class="sel-cards">${this.opts.map((d, i) => {
        const syn = this.synWithOwned(d);
        return `<button class="card" data-i="${i}" style="--c:${d.color};--c2:${d.color2 || d.color};--d:${0.25 + i * 0.12}s">
          <div class="card-in"><div class="card-glow"></div><span class="card-n">0${i + 1}</span>${syn.length ? `<span class="card-syn">${icon('synergy')}${syn.length} synerg${syn.length > 1 ? 'ies' : 'y'}</span>` : ''}
          <div class="card-ic">${emblem(d)}</div><div class="card-t"><b>${esc(d.name)}</b><span>${esc(d.tagline)}</span></div>
          <div class="card-f">${dmgChip(d.damageType)}</div></div></button>`;
      }).join('')}</nav>
      <footer class="sel-foot"><span><kbd>A</kbd><kbd>D</kbd> Browse</span><span><kbd>Enter</kbd> Awaken</span>${n > 0 ? '<button class="ghost" data-a="later">Decide later <kbd>Esc</kbd></button>' : ''}</footer>
      <div class="sel-flash"></div>`;
    this.stage();
    this.focus(0, true);
    this.ui.sfx('ui.powerOffered');
  }

  private synWithOwned(d: PowerDef) {
    const owned = this.ui.pw.owned();
    return this.ui.pw.synergies.filter((s) => s.powers.includes(d.id) && s.powers.every((p) => p === d.id || owned.includes(p)));
  }

  private stage() {
    const { ctx } = this.ui, p = ctx.player, w = ctx.world;
    this.prevFov = ctx.camera.fov; this.savedYaw = p.yaw;
    // Find the most open direction around the player for the camera.
    const base = p.position.clone();
    const floor = safe('floor', () => w.floorHeight(base.x, base.z, base.y + 2)) ?? base.y;
    if (Number.isFinite(floor) && base.y - floor < 200) base.y = Math.max(floor, w.isWater(base.x, base.z) ? w.seaLevel : floor);
    // Previews tend to be authored facing +Z, so prefer that view when it is clear.
    let best = 0, score = -1;
    const trees: { x: number; z: number; r: number }[] = safe('trees', () => (w as any).treesNear?.(base, 40)) ?? [];
    for (let i = 0; i < 16; i++) {
      const a = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 8);
      const dir = v3(Math.sin(a), 0.15, Math.cos(a)).normalize(), o = base.clone().setY(base.y + 3);
      const hit = safe('ray', () => w.raycast(o, dir, 30));
      const back = safe('ray', () => w.raycast(o, dir.clone().negate().setY(0.1), 40));
      let sc = (hit ? hit.dist : 30) + (back ? back.dist : 40) * 0.5 - i * 1.5;
      // Keep canopies out of the line between the stage and the camera.
      const sx = Math.sin(a), sz = Math.cos(a);
      for (const t of trees) {
        const dx = t.x - base.x, dz = t.z - base.z, along = dx * sx + dz * sz;
        if (along < -12 || along > 20) continue;
        const side = Math.abs(dx * sz - dz * sx) - Math.max(0, along + 7) * 0.35;
        if (side < t.r + 1) sc -= 15;
      }
      if (sc > score) { score = sc; best = a; }
    }
    this.ang = best;
    // Stage the preview a few meters ahead of the hero so both read in frame.
    const fwd = v3(-Math.sin(best), 0, -Math.cos(best));
    this.at = base.clone().addScaledVector(fwd, 7);
    const f2 = safe('floor', () => w.floorHeight(this.at.x, this.at.z, base.y + 4));
    const blocked = safe('ray', () => w.raycast(base.clone().setY(base.y + 2), fwd, 10));
    if (blocked || f2 === undefined || Math.abs(f2 - base.y) > 4) this.at.copy(base); else this.at.y = Math.max(f2, w.isWater(this.at.x, this.at.z) ? w.seaLevel : f2);
    this.heroHidden = !(this.opts.some((o) => (o as any).previewWithHero)) || this.at.distanceTo(base) < 2;
    p.avatar.setVisible(!this.heroHidden);
    if (!this.heroHidden) { if (p.onGround) p.position.y = base.y; p.yaw = Math.atan2(-(this.at.x - base.x), -(this.at.z - base.z)); }
    safe('clear', () => ctx.city.clear?.(this.at, 25));
    ctx.events.emitAny('preview:start', { at: this.at.clone() });
    ctx.cam.setCinematic((dt, cam) => this.camera(dt, cam));
    this.camera(0, ctx.camera);
  }
  private heroHidden = false;

  private camera(dt: number, cam: THREE.PerspectiveCamera) {
    this.swing *= Math.exp(-dt * 3);
    const a = this.ang + Math.sin(this.t * 0.15) * 0.35 + this.swing;
    const intro = 1 - smooth(this.t / 2.2);
    const d = this.dist + intro * 10 - (this.locking ? 5 : 0);
    cam.position.set(this.at.x + Math.sin(a) * d, this.at.y + this.lift + 1.5 + intro * 6, this.at.z + Math.cos(a) * d);
    const g = this.ui.ctx.world.groundHeight(cam.position.x, cam.position.z) + 1.5; if (cam.position.y < g) cam.position.y = g;
    cam.lookAt(this.at.x, this.at.y + this.lift, this.at.z);
    cam.fov = 55;
    // Shift the projection so the subject sits in the open area left of the info panel.
    const W = innerWidth, H = innerHeight;
    cam.setViewOffset(W, H, W * 0.13, H * 0.04, W, H);
    cam.updateMatrixWorld();
  }

  private clearPreview() { const c = this.cleanup; this.cleanup = null; if (c) safe('preview cleanup', c); }

  focus(i: number, instant = false) {
    const n = this.opts.length; i = (i + n) % n; if (i === this.i) return;
    const dir = i > this.i ? 1 : -1; this.i = i;
    const d = this.opts[i], { ctx, pw } = this.ui;
    this.el.style.setProperty('--c', d.color); this.el.style.setProperty('--c2', d.color2 || d.color);
    $$(this.el, '.card').forEach((c, k) => c.classList.toggle('on', k === i));
    this.clearPreview();
    const x = d as any; this.dist = clamp(x.previewDistance ?? 16, 5, 80); this.lift = x.previewHeight ?? 3.6;
    this.cleanup = d.preview ? safe('preview ' + d.id, () => d.preview!(ctx, this.at.clone())) ?? null : null;
    this.usingFallback = !this.cleanup; this.fallbackT = 0;
    this.el.classList.toggle('nopreview', this.usingFallback);
    $(this.el, '.sel-sigil').innerHTML = emblem(d);
    if (!instant) { this.swing = dir * 0.5; this.ui.sfx('ui.hover'); retrigger(this.el, 'swap'); }

    const perk = freePerk(d);
    const acts = d.abilities.filter((a) => a.id !== d.baseAbility);
    const syn0 = this.synWithOwned(d).length;
    const early = d.talents.filter((t) => !t.grants && !(t.requires?.length)).slice(0, syn0 || d.description.length > 140 ? 2 : 3);
    const caps = d.talents.filter((t) => t.capstone).slice(0, 3);
    const syn = this.synWithOwned(d);
    const allSyn = pw.synergies.filter((s) => s.powers.includes(d.id));
    const info = $(this.el, '.si-body');
    info.innerHTML = `
      <div class="si-kicker">${emblem(d)}<span>Power ${this.i + 1} of ${n}</span>${dmgChip(d.damageType)}</div>
      <h2>${esc(d.name)}</h2><div class="si-tag">${esc(d.tagline)}</div>
      <p class="si-desc">${esc(d.description)}</p>
      <div class="si-sec"><label>Awakens now</label>
        <div class="perk"><div class="perk-ic">${perk.ability && perk.kind === 'active' ? abilityIcon(perk.ability) : icon(perk.kind)}</div><div><b>${esc(perk.name)}</b><em>${perk.kind === 'active' ? 'New ability' : ENHANCE_INFO[perk.kind].label}</em><p>${esc(perk.description)}</p></div></div></div>
      ${syn.length ? `<div class="si-sec syn"><label>Synergy with your powers</label>${syn.map((s) => `<div class="synrow">${icon('synergy')}<div><b>${esc(s.name)}</b><span>${esc(s.description)} <em>${synergyReq(s)} pts in each</em></span></div></div>`).join('')}</div>` : ''}
      ${early.length ? `<div class="si-sec"><label>Early talents</label><ul class="early">${early.map((t) => { const e = nodeEnhancement(d, t); return `<li>${icon(e.kind)}<div><b>${esc(t.name)}</b> <em>${ENHANCE_INFO[e.kind].short}</em><span>${esc(t.description)}</span></div></li>`; }).join('')}</ul></div>` : ''}
      ${acts.length ? `<div class="si-sec"><label>Abilities to unlock</label><div class="acts">${acts.slice(0, 6).map((a) => `<span title="${esc(a.description)}">${abilityIcon(a)}${esc(a.name)}</span>`).join('')}</div></div>` : ''}
      ${caps.length ? `<div class="si-sec"><label>Mastery</label><div class="caps">${caps.map((c) => `<span>${icon('active')}${esc(c.name)}</span>`).join('')}</div></div>` : ''}
      ${!syn.length && allSyn.length ? `<div class="si-sec"><label>Resonates with</label><div class="reson">${[...new Set(allSyn.flatMap((s) => s.powers))].filter((p) => p !== d.id && pw.defs.has(p)).slice(0, 8).map((p) => { const o = pw.defs.get(p)!; return `<span style="--c:${o.color}" title="${esc(o.name)}">${emblem(o)}</span>`; }).join('')}</div></div>` : ''}
      `;
    info.scrollTop = 0;
    $(this.el, '.sel-info .cta span').textContent = `Awaken ${d.name}`;
    retrigger(info, 'in');
  }

  choose() {
    if (this.locking || !this.open) return;
    const d = this.opts[this.i]; this.locking = true;
    this.el.classList.add('chosen'); this.ui.sfx('ui.confirm');
    this.ui.game.fx.celebrate(this.at, d.color, true, d.color2 || d.color);
    const tok = ++this.token;
    setTimeout(() => { if (tok !== this.token) return; this.hide(); this.ui.game.choosePower(d.id); }, 1100);
  }

  hide() {
    if (!this.open) return;
    this.open = false; this.token++; this.locking = false;
    this.clearPreview();
    const { ctx } = this.ui;
    ctx.camera.clearViewOffset(); ctx.camera.fov = this.prevFov; ctx.camera.updateProjectionMatrix();
    ctx.cam.setCinematic(null); ctx.player.avatar.setVisible(true);
    ctx.events.emitAny('preview:end', {});
    this.el.className = 'select hidden'; this.el.innerHTML = '';
  }
  get isOpen() { return this.open; }

  key(e: KeyboardEvent) {
    if (this.locking) return;
    if (e.code === 'KeyA' || e.code === 'ArrowLeft') this.focus(this.i - 1);
    else if (e.code === 'KeyD' || e.code === 'ArrowRight') this.focus(this.i + 1);
    else if (/^Digit[1-4]$/.test(e.code) && Number(e.code[5]) <= this.opts.length) this.focus(Number(e.code[5]) - 1);
    else if ((e.code === 'Enter' || e.code === 'Space') && this.t > 0.8) this.choose();
    else if (e.code === 'Escape' && this.ui.pw.owned().length) { this.hide(); this.ui.game.deferPick(); }
  }

  update(dt: number) {
    if (!this.open) return;
    this.t += dt;
    const d = this.opts[this.i], fx = this.ui.game.fx;
    if (this.usingFallback) {
      for (let i = 0; i < 3; i++) { const a = this.t * 2 + i * 2.1 + Math.random(), r = 1.5 + Math.random() * 2; fx.mote(this.at.clone().add(v3(Math.cos(a) * r, Math.random() * 1.5, Math.sin(a) * r)), v3(-Math.sin(a) * 3 - Math.cos(a), 3 + Math.random() * 4, Math.cos(a) * 3 - Math.sin(a)), i % 2 ? d.color : d.color2 || d.color, 0.05, 1.4); }
      const m: Vec3 = this.at.clone().setY(this.at.y + 2.5);
      if (Math.random() < dt * 14) fx.puff(m, 1, 3, d.color, 1.8, { speed: 1.5, up: 1.5, alpha: 0.3 });
      if ((this.fallbackT -= dt) <= 0) { this.fallbackT = 2.4; fx.burst(m, 90, 10, d.color2 || d.color, 0.05, 1.3); fx.groundDust(this.at, 6, 18); }
    }
    this.motes(dt, d);
  }
  private ms: { x: number; y: number; v: number; s: number; a: number }[] = [];
  private motes(dt: number, d: PowerDef) {
    const c = $<HTMLCanvasElement>(this.el, '.sel-motes'); if (!c) return;
    const W = (c.width = c.width === 300 ? Math.round(innerWidth / 2) : c.width), H = c.height === 150 ? (c.height = Math.round(innerHeight / 2)) : c.height;
    const g = c.getContext('2d')!; g.clearRect(0, 0, W, H); g.globalCompositeOperation = 'lighter';
    while (this.ms.length < 36) this.ms.push({ x: Math.random(), y: Math.random(), v: 0.02 + Math.random() * 0.08, s: 0.4 + Math.random() * 1.1, a: Math.random() * 6 });
    for (const m of this.ms) {
      m.y -= m.v * dt; m.a += dt; if (m.y < -0.05) { m.y = 1.05; m.x = Math.random(); }
      g.globalAlpha = 0.25 + 0.5 * Math.abs(Math.sin(m.a)); g.fillStyle = m.s > 1.8 ? d.color2 || d.color : d.color;
      g.beginPath(); g.arc((m.x + Math.sin(m.a) * 0.01) * W, m.y * H, m.s, 0, 7); g.fill();
    }
  }
}
