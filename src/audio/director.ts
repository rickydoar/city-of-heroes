// Plays sounds for game events and drives music, keeping out of the way of explicit play() calls.
import type { GameContext, GameEvents, Entity, GamePhase, DamageInfo } from '@/contracts';
import { powerScale } from '@/contracts';
import { Engine, Voice, P3, PlayOpts } from './engine';
import { Cat, SoundDef } from './def';
import { getDef } from './library';
import { resolve } from './match';
import { MusicState } from './music';
import { Ambience } from './ambience';
import { TYPE_FAMILY, POWER_IDS } from './ids';
import { clamp } from './dsp';

/** Sounds in the same group are treated as covering the same moment. */
type Group = 'hit' | 'boom' | 'cast' | 'move' | 'land' | 'voice' | 'step' | 'swing' | string;
function groupOf(d: SoundDef): Group {
  const c: Cat = d.cat;
  if (d.name === 'melee.crit' || d.name === 'melee.resist' || d.name === 'player.hurt') return d.name;
  if (c === 'impact' || c === 'melee') return 'hit';
  if (c === 'ultimate') return 'ult';
  if (c === 'explosion' || c === 'destruction') return 'boom';
  if (c === 'cast' || c === 'charge' || c === 'loop') return 'cast';
  if (c === 'whoosh') return 'swing';
  if (c === 'ui' || c === 'stinger' || c === 'world') return d.name;
  return c;
}
/** Which explicit groups suppress an auto sound of a group. */
const COVERS: Record<string, Group[]> = {
  hit: ['hit', 'boom', 'ult'], boom: ['boom', 'hit', 'ult'], bigboom: ['boom', 'ult'], cast: ['cast', 'boom', 'move', 'swing', 'ult'], move: ['move', 'swing', 'cast'],
  ult: ['ult'], land: ['land', 'boom', 'hit', 'ult'], swing: ['swing', 'hit', 'move'], swingmove: ['swing', 'move', 'cast'], grab: ['hit', 'move', 'cast', 'swing'],
  status: ['cast', 'boom', 'ult'], glass: [], debris: [], voice: ['voice'], step: ['step'],
};

interface Rec { t: number; g: Group; name: string; pos: P3 | null; v: Voice | null; asked?: string }
interface Pending { at: number; name: string; g: Group; o: PlayOpts; win: number; radius: number; born: number }

const dist = (a: P3, b: P3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const copy = (p: P3 | undefined | null): P3 | undefined => (p ? { x: p.x, y: p.y, z: p.z } : undefined);

export function familyOf(info: { powerId?: string; type?: string }): string {
  if (info.powerId && (POWER_IDS as readonly string[]).includes(info.powerId)) return info.powerId;
  return TYPE_FAMILY[info.type ?? 'physical'] ?? 'physical';
}
export function beastOf(e: Entity): string {
  const tags = e.tags;
  if (tags?.has?.('boss')) return 'boss';
  const h = e.height || 2;
  if (tags?.has?.('huge') || h > 4.5 || (e.mass || 0) > 1500) return 'monster.large';
  if (tags?.has?.('flying')) return 'monster.flyer';
  if (h < 1.3) return 'monster.small';
  return 'monster.medium';
}

export class Director {
  auto = true;
  autoMusic = true;
  autoSteps = true;
  private clock = 0;
  private explicit: Rec[] = [];
  private recentAuto: Rec[] = [];
  private pending: Pending[] = [];
  private cool = new Map<string, number>();
  private offs: (() => void)[] = [];
  heat = 0;
  private sinceCombat = 99;
  private boss: Entity | null = null;
  private bossUntilClear = 0;
  phase: GamePhase | '' = '';
  private manualMusic: MusicState | null = null;
  private manualAt = -99;
  private manualIntensity: number | null = null;
  private stride = 0;
  private lastStepExplicit = -99;
  private air: Voice | null = null;
  private wasFlying = false;
  private scanT = 0; private nearCount = 0;
  private beatT = 0; private idleT = 4;
  private kitHooked = false;
  private lastKill = 0;
  onAuto?: (name: string, played: boolean) => void;

  constructor(private e: Engine, private ctx: GameContext, private amb: Ambience) {
    const on = <K extends keyof GameEvents>(k: K, fn: (ev: GameEvents[K]) => void) => {
      try { const off = ctx.events?.on(k, (ev) => { try { fn(ev ?? ({} as GameEvents[K])); } catch (err) { console.warn('[audio]', k, err); } }); if (off) this.offs.push(off); } catch { /* no bus */ }
    };
    on('level:up', () => this.cue('ui.levelup'));
    on('power:offered', () => this.cue('ui.poweroffer'));
    on('power:chosen', (ev) => { this.cue('ui.powerup'); this.warm(ev.powerId); });
    on('talent:changed', (ev) => { if (ev.rank > 0 && this.gate('talent', 0.15)) this.cue('ui.talent'); });
    on('loadout:changed', () => this.warmOwned());
    on('xp:gained', (ev) => { if (ev.amount > 0 && this.gate('xp', 0.25)) this.cue('ui.xp'); });
    on('challenge:started', () => this.cue('ui.quest.start'));
    on('challenge:completed', () => this.cue('ui.quest.complete'));
    on('challenge:failed', () => this.cue('ui.quest.fail'));
    on('player:died', () => { this.cue('player.death'); this.heat = 0; });
    on('player:respawned', () => this.cue('player.respawn'));
    on('notify', (ev) => {
      const n = ev.kind === 'boss' ? 'boss.warning' : ev.kind === 'warning' ? 'ui.warning' : ev.kind === 'reward' ? 'ui.reward' : 'ui.notify';
      if (this.gate(n, 1)) this.cue(n, n === 'ui.reward' || n === 'ui.notify' ? 0.25 : 0.1);
    });
    on('player:landed', (ev) => this.landed(ev.speed, ev.point));
    on('world:destroyed', (ev) => this.destroyed(ev));
    on('world:impact', (ev) => this.impact(ev));
    on('entity:damaged', (ev) => this.damaged(ev));
    on('entity:killed', (ev) => this.killed(ev.target, ev.info));
    on('entity:spawned', (ev) => {
      const t = ev.entity;
      if (t?.team === 'monster' && this.near(t.position, 70) && this.gate('spawn', 2.5)) this.queue(`${beastOf(t)}.${beastOf(t) === 'boss' ? 'roar' : 'growl'}`, { at: t.position }, 'voice');
    });
    on('status:applied', (ev) => this.status(ev));
    on('ability:cast', (ev) => this.cast(ev));
    on('boss:spawned', (ev) => {
      this.boss = ev.entity ?? null; this.bossUntilClear = this.clock + 5;
      this.e.bank.preload(['boss.roar', 'boss.attack', 'boss.hurt', 'boss.death', 'boss.slam', 'step.giant']);
      this.queue('boss.roar', { at: ev.entity?.position }, 'voice', 0.3, 3, 1e9);
    });
    on('game:phase', (ev) => this.setPhase(ev.phase));
  }

  // ---------- dedup ----------
  /** Called for every explicit play(). Cancels a just-started auto sound covering the same moment. */
  noteExplicit(def: SoundDef, at: P3 | undefined, v: Voice | null, asked = def.name) {
    const g = groupOf(def);
    const pos = copy(at) ?? null;
    this.explicit.push({ t: this.clock, g, name: def.name, pos, v, asked });
    if (this.explicit.length > 64) this.explicit.shift();
    if (g === 'step') this.lastStepExplicit = this.clock;
    if (!v) return;
    for (const r of this.recentAuto) {
      if (r.v && !r.v.dead && this.clock - r.t < 0.12 && this.covers(r.g, g, r.name, def.name) && this.close(r.pos, pos, 25)) { r.v.stop(0.04); r.v = null; }
    }
  }
  private covers(autoG: Group, exG: Group, autoName: string, exName: string) {
    if (autoName === exName) return true;
    const c = COVERS[autoG];
    if (c) return c.includes(exG);
    // any stinger covers minor notifications; related stingers cover each other
    if (autoG.startsWith('ui.') && (autoName === 'ui.notify' || autoName === 'ui.reward' || autoName === 'ui.xp')) return getDef(exName)?.cat === 'stinger';
    return false;
  }
  private close(a: P3 | null, b: P3 | null, r: number) { return !a || !b || dist(a, b) <= r; }

  private queue(name: string, o: PlayOpts, g: Group, delay = 0.06, win = 0.3, radius = 25) {
    if (!this.auto) return;
    if (this.pending.length > 24) return;
    this.pending.push({ at: this.clock + delay, born: this.clock, name, g, o: { ...o, at: copy(o.at) }, win, radius });
  }
  private cue(name: string, delay = 0.08) { this.queue(name, {}, name, delay, 1.0, 1e9); }
  private gate(k: string, s: number) {
    const t = this.cool.get(k);
    if (t !== undefined && this.clock - t < s) return false;
    this.cool.set(k, this.clock); return true;
  }
  private near(p: P3 | undefined, r: number) { return !!p && dist(p, this.e.listener) < r; }

  private flush() {
    if (this.explicit.length && this.clock - this.explicit[0].t > 4) this.explicit = this.explicit.filter((r) => this.clock - r.t < 4);
    if (this.recentAuto.length) this.recentAuto = this.recentAuto.filter((r) => this.clock - r.t < 1.5);
    if (!this.pending.length) return;
    const due = this.pending.filter((p) => p.at <= this.clock);
    if (!due.length) return;
    this.pending = this.pending.filter((p) => p.at > this.clock);
    for (const p of due) {
      const pos = p.o.at ?? null;
      let covered = this.explicit.some((r) => r.t >= p.born - p.win && this.covers(p.g, r.g, p.name, r.name) && this.close(r.pos, pos, p.radius));
      // don't pile minor notifications on top of our own stingers
      if (!covered && (p.name === 'ui.notify' || p.name === 'ui.reward' || p.name === 'ui.xp')) covered = this.recentAuto.some((r) => r.v && getDef(r.name)?.cat === 'stinger') || this.pending.some((q) => getDef(q.name)?.cat === 'stinger');
      if (!covered && p.g === 'hit') covered = this.recentAuto.some((r) => r.v && (r.g === 'boom' || r.g === 'bigboom') && this.clock - r.t < 0.15 && this.close(r.pos, pos, 15));
      if (!covered && p.g === 'bigboom' && !p.name.includes('collapse')) covered = this.recentAuto.some((r) => r.v && r.g === 'bigboom' && this.clock - r.t < 0.2 && this.close(r.pos, pos, 20));
      const def = getDef(p.name);
      if (covered || !def) { this.onAuto?.(p.name, false); continue; }
      const v = this.e.play(def, p.o, true);
      this.recentAuto.push({ t: this.clock, g: p.g, name: p.name, pos, v });
      this.onAuto?.(p.name, !!v);
    }
  }

  // ---------- handlers ----------
  private landed(speed: number, at: P3) {
    const s = Math.abs(speed || 0);
    if (s < 4) return;
    const p = at ?? this.ctx.player?.position;
    if (p && this.isWater(p)) { this.queue('world.splash', { at: p, volume: clamp(s / 20, 0.4, 1) }, 'land'); return; }
    if (s > 38) this.queue('move.land.hero', { at: p }, 'land', 0.05, 0.3);
    else if (s > 16) this.queue('move.land.heavy', { at: p, volume: clamp(0.6 + (s - 16) / 40, 0.6, 1.1) }, 'land', 0.05, 0.3);
    else this.queue('move.land', { at: p, volume: clamp(s / 12, 0.4, 1.1) }, 'land', 0.05, 0.3);
  }
  private isWater(p: P3) { try { const w = this.ctx.world; return !!w?.isWater?.(p.x, p.z) && p.y < (w.seaLevel ?? 0) + 1.5; } catch { return false; } }

  private destroyed(ev: GameEvents['world:destroyed']) {
    const at = ev.point, size = ev.size || 1;
    if (!at) return;
    this.heat = Math.min(1.5, this.heat + 0.05);
    switch (ev.kind) {
      case 'building':
        if (this.gate('collapse', 0.8)) this.queue(size < 8 ? 'destruction.collapse.small' : 'destruction.collapse', { at }, 'bigboom', 0.08, 0.6, 60);
        break;
      case 'buildingPart':
        if (!this.gate('part', 0.18)) return;
        this.queue(size > 12 ? 'destruction.collapse.small' : 'destruction.crumble', { at, volume: clamp(0.5 + size / 15, 0.5, 1.1) }, 'bigboom', 0.08, 0.25, 30);
        if (Math.random() < 0.45 && this.gate('glass', 0.7)) this.queue(size > 10 ? 'destruction.glass.large' : 'destruction.glass', { at, volume: 0.7 }, 'glass', 0.12);
        break;
      case 'vehicle':
        if (this.gate('vehicle', 0.25)) this.queue('destruction.vehicle', { at }, 'bigboom', 0.08, 0.3, 15);
        break;
      case 'tree': if (this.gate('tree', 0.4)) this.queue('destruction.tree', { at }, 'bigboom'); break;
      case 'ground': if (this.gate('ground', 0.4)) this.queue('destruction.ground', { at }, 'boom', 0.08, 0.3); break;
      default: if (this.gate('prop', 0.12)) this.queue(size > 3 ? 'destruction.metal' : 'destruction.prop', { at, volume: 0.8 }, 'boom', 0.08, 0.2, 10);
    }
  }

  private impact(ev: GameEvents['world:impact']) {
    const pw = ev.power || 0;
    if (pw < 3 || !ev.point) return;
    if (!this.gate(pw >= 30 ? 'impBig' : 'imp', pw >= 30 ? 0.25 : 0.1)) return;
    const fam = familyOf(ev);
    const elem = fam !== 'physical' && fam !== 'kinetic';
    const at = ev.point;
    if (pw >= 80) this.queue(elem ? `${fam}.burst` : 'explosion.huge', { at }, 'bigboom', 0.07, 0.35, 60);
    else if (pw >= 40) this.queue(elem ? `${fam}.burst` : 'explosion.large', { at }, 'bigboom', 0.07, 0.35, 40);
    else if (pw >= 15) this.queue(elem ? `${fam}.burst` : 'impact.heavy', { at, volume: elem ? 0.7 : 1 }, 'boom', 0.07, 0.3, 25);
    else this.queue(elem ? `${fam}.impact` : 'impact.concrete', { at, volume: 0.7 }, 'hit', 0.07, 0.25, 20);
    if (pw >= 15 && pw < 80 && this.gate('deb', 0.5)) this.queue('destruction.debris', { at, volume: 0.6, delay: 0.25 }, 'debris', 0.07);
  }

  private isPlayer(e?: Entity) { return !!e && (e === this.ctx.player || e.team === 'player'); }

  private damaged(ev: GameEvents['entity:damaged']) {
    const { target, info } = ev;
    if (!target || !info) return;
    const tags = info.tags ?? [];
    const dot = tags.includes('dot');
    const byPlayer = this.isPlayer(info.source), onPlayer = this.isPlayer(target);
    if (byPlayer || onPlayer) { this.sinceCombat = 0; this.heat = Math.min(1.5, this.heat + (dot ? 0.01 : onPlayer ? 0.15 : 0.08)); }
    if (dot) return;
    const at = info.point ?? target.position;
    if (onPlayer) {
      if (ev.dealt > 0 && this.gate('hurt', 0.25)) this.queue('player.hurt', { volume: clamp(0.5 + (ev.dealt / (target.maxHealth || 100)) * 5, 0.5, 1.2) }, 'player.hurt', 0.05, 0.3);
      return;
    }
    if (!this.near(at, 120)) return;
    const base = (info.amount || 0) / powerScale(info.source?.level || 1);
    const fam = familyOf(info);
    if (this.gate(tags.includes('aoe') ? 'hitAoe' : 'hit', tags.includes('aoe') ? 0.15 : 0.05)) {
      let name = `${fam}.impact`;
      if (tags.includes('melee') && (fam === 'physical' || info.powerId === 'strength')) name = base > 25 ? 'melee.punch.heavy' : /kick/i.test(info.abilityId ?? '') ? 'melee.kick' : 'melee.punch';
      else if (tags.includes('ultimate') && base > 60) name = `${fam}.burst`;
      this.queue(name, { at, volume: clamp(0.55 + base / 50, 0.55, 1.1) * (byPlayer ? 1 : 0.7) }, 'hit', 0.05, 0.2, 20);
    }
    if (byPlayer && ev.effectiveness > 1.2 && this.gate('crit', 0.4)) this.queue('melee.crit', { at }, 'melee.crit');
    else if (byPlayer && ev.effectiveness > 0 && ev.effectiveness < 0.7 && this.gate('crit', 0.5)) this.queue('melee.resist', { at }, 'melee.resist');
    if (target.team === 'monster' && target.alive !== false && Math.random() < 0.3) {
      const b = beastOf(target);
      if (this.gate(b === 'boss' ? 'bossHurt' : 'monHurt', b === 'boss' ? 6 : 0.9)) this.queue(`${b}.hurt`, { at: target.position }, 'voice', 0.1, 0.5);
    }
  }

  private killed(t: Entity, info: DamageInfo) {
    if (!t || t.team !== 'monster') return;
    const b = beastOf(t);
    if (b === 'boss' || t === this.boss) {
      this.boss = null; this.heat = 0.2;
      this.queue('boss.death', { at: t.position }, 'voice', 0.1, 1, 1e9);
      this.victoryUntil = this.clock + 14;
      return;
    }
    if (this.isPlayer(info?.source)) this.heat = Math.min(1.5, this.heat + 0.1);
    if (this.clock - this.lastKill > 0.25 && this.near(t.position, 100)) { this.lastKill = this.clock; this.queue(`${b}.death`, { at: t.position }, 'voice', 0.08, 0.4); }
  }
  private victoryUntil = 0;

  private status(ev: GameEvents['status:applied']) {
    const id = ev.status?.id, t = ev.target;
    if (!t || !id) return;
    const map: Record<string, string> = { freeze: 'ice.freeze', shock: 'lightning.shock', burn: 'fire.ignite', frozen: 'ice.freeze', stun: 'impact.light', fear: 'shadow.fear' };
    if (this.isPlayer(t)) {
      const self: Record<string, string> = { shield: 'player.shield', invulnerable: 'player.shield', regen: 'player.heal', empower: 'player.buff', haste: 'player.buff' };
      if (self[id] && this.gate('self' + id, 3)) this.queue(self[id], { volume: 0.7 }, 'cast', 0.1, 0.5);
      return;
    }
    if (map[id] && id !== 'stun' && this.near(t.position, 60) && this.gate('st' + id, 0.6)) this.queue(map[id], { at: t.position, volume: 0.5 }, 'status', 0.1);
  }

  private cast(ev: GameEvents['ability:cast']) {
    const id = ev.abilityId ?? '';
    const at = this.ctx.player?.position ?? ev.point;
    if (ev.powerId === 'base') {
      if (!this.kitHooked) this.queue(/throw|grab/i.test(id) ? 'melee.throw' : 'melee.swing', { at }, 'swing', 0.05, 0.25);
      return;
    }
    if (this.nearCount > 0) this.sinceCombat = Math.min(this.sinceCombat, 4);
    let def: { cooldown?: number; kind?: string } | undefined;
    let fam: string = ev.powerId;
    try {
      if (ev.powerId === 'synergy') {
        const syn = this.ctx.powers?.synergies?.find((s) => s.id === id || s.ability?.id === id);
        if (syn?.powers?.length) { this.lastCast = { fam: syn.powers[0], t: this.clock }; this.reflavor(syn.powers[0]); this.queue(`synergy.${syn.powers.slice(0, 3).join('+')}`, { at, volume: 0.85 }, 'ult', 0.08, 0.6, 1e9); return; }
        const m = resolve(id.startsWith('syn') ? id : `syn.${id}`);
        this.queue(m.name, { at, volume: 0.85 }, 'ult', 0.08, 0.6, 1e9); return;
      }
      def = this.ctx.powers?.defs?.get(ev.powerId)?.abilities?.find((a) => a.id === id);
    } catch { /* powers unavailable */ }
    if (!(POWER_IDS as readonly string[]).includes(fam)) fam = 'energy';
    this.lastCast = { fam, t: this.clock };
    this.reflavor(fam);
    const cd = def?.cooldown ?? 0;
    let name: string;
    if (cd >= 30) name = `${fam}.ultimate`;
    else {
      const m = resolve(id.toLowerCase().startsWith(fam) ? id : `${fam}.${id}`);
      const d = getDef(m.name);
      name = m.name;
      if (!d || d.loop || d.family !== fam) name = `${fam}.cast`;
      if (def?.kind === 'charge') name = `${fam}.charge`;
    }
    if (cd < 1.5) this.heat = Math.min(1.5, this.heat + 0.02); else this.heat = Math.min(1.5, this.heat + 0.1);
    if (cd >= 30) this.queue(name, { at, volume: 0.8 }, 'ult', 0.06, 0.5, 1e9);
    else this.queue(name, { at, volume: 0.85 }, 'cast', 0.06, 0.25, 1e9);
  }

  private lastCast = { fam: '', t: -99 };
  /** The cast event may arrive just after the ability already played a generic sound. */
  private reflavor(fam: string) {
    if (!this.auto) return;
    for (const r of this.explicit) {
      if (this.clock - r.t > 0.05 || !r.v) continue;
      const kind = r.asked === 'power.beam' ? 'loop' : r.asked === 'power.charge' ? 'charge' : '';
      if (!kind) continue;
      const alt = fam === 'energy' ? r.asked! : `${fam}.${kind}`;
      const d = alt !== r.name && getDef(alt);
      if (d) { this.e.replace(r.v, d); r.name = alt; r.v = null; }
    }
  }
  /** Power modules often call generic names. Tint those with the power being used. */
  flavor(def: SoundDef, at?: P3): { def: SoundDef; layer?: SoundDef } {
    const generic = def.name === 'energy.ultimate' || def.name === 'energy.cast';
    if (!this.auto || (def.family && !generic)) return { def };
    const pl = this.ctx.player?.position;
    if (at && pl && dist(at, pl) > 150) return { def };
    let fam = this.clock - this.lastCast.t < 4 ? this.lastCast.fam : '';
    if (def.name === 'power.charge' || def.name === 'power.beam') {
      if (this.clock - this.lastCast.t > 0.5) {
        try {
          const act = this.ctx.powers?.slots?.().find((s) => s.active && s.ability && (POWER_IDS as readonly string[]).includes(s.ability.powerId));
          if (act) fam = act.ability!.powerId;
          else if (!fam) { const owned = this.ctx.powers?.owned?.() ?? []; if (owned.length === 1) fam = owned[0]; }
        } catch { /* ignore */ }
      }
      const alt = fam && fam !== 'energy' ? getDef(`${fam}.${def.name === 'power.beam' ? 'loop' : 'charge'}`) : undefined;
      return { def: alt ?? def };
    }
    if (generic && fam && this.clock - this.lastCast.t < 1) return { def: getDef(def.name.replace('energy', fam)) ?? def };
    if (fam && def.name.startsWith('explosion.') && def.name !== 'explosion.distant' && this.gate('flavor', 0.3)) {
      const big = def.name !== 'explosion.small';
      return { def, layer: getDef(`${fam}.${big ? 'burst' : 'impact'}`) };
    }
    return { def };
  }

  warmOwned() {
    try {
      for (const id of this.ctx.powers?.owned?.() ?? []) this.warm(id);
      for (const s of this.ctx.powers?.activeSynergies?.() ?? []) if (s.powers?.length) this.e.bank.preload([`synergy.${s.powers.slice(0, 3).join('+')}`]);
    } catch { /* not ready */ }
  }

  warm(power: string) {
    if (!(POWER_IDS as readonly string[]).includes(power)) return;
    const names: string[] = [];
    for (const s of ['cast', 'impact', 'loop', 'burst', 'charge', 'ultimate']) names.push(`${power}.${s}`);
    this.e.bank.preload(names);
  }

  // ---------- per frame ----------
  setPhase(p: GamePhase) {
    if (!p || p === this.phase) return;
    const prev = this.phase;
    this.phase = p;
    if (p === 'paused') this.cue('ui.pause', 0.03);
    // a manual choice made just before the phase change belongs to the new phase
    if (p !== 'paused' && prev !== 'paused' && this.clock - this.manualAt > 1.5) this.manualMusic = null;
    if (p === 'playing' && prev !== 'paused') this.warmOwned();
    if (p === 'menu' || p === 'dead') this.stopAir();
  }
  setManualMusic(s: MusicState) { this.manualMusic = s; this.manualAt = this.clock; this.e.music.set(s); }
  releaseMusic() { this.manualMusic = null; this.manualIntensity = null; }
  setManualIntensity(v: number) { this.manualIntensity = clamp(v); this.e.music.target = this.manualIntensity; }

  private hookKit() {
    const kit = this.ctx.kit;
    if (this.kitHooked || !kit?.addModifier) return;
    this.kitHooked = true;
    try {
      const off = kit.addModifier({
        id: 'audio.auto', priority: -1000,
        after: (e) => {
          try {
            if (!this.auto || e.cancelled) return;
            const at = e.origin ?? this.ctx.player?.position;
            const heavy = (kit.stats?.meleeDamage ?? 1) > 1.8 || (e.damage?.amount ?? 0) / powerScale(this.ctx.player?.level || 1) > 25;
            const mass = e.prop?.mass ?? 0;
            switch (e.move) {
              case 'punch': this.queue(heavy ? 'melee.swing.heavy' : 'melee.swing', { at }, 'swingmove', 0.03, 0.15); break;
              case 'kick': case 'airAttack': case 'sprintAttack': this.queue('melee.swing.heavy', { at }, 'swingmove', 0.03, 0.15); break;
              case 'finisher':
                this.queue('melee.swing.heavy', { at }, 'swingmove', 0.03, 0.15);
                if (e.targets?.length) this.queue('melee.finisher', { at: e.targets[0].position }, 'hit', 0.02, 0.2);
                break;
              case 'grab': this.queue((kit.stats?.grabRange ?? 0) > 8 ? 'telekinesis.grab' : mass > 300 ? 'strength.lift' : 'melee.grab', { at: e.prop?.position ?? at }, 'grab', 0.05, 0.3); break;
              case 'throw': this.queue(mass > 300 ? 'melee.throw.heavy' : 'melee.throw', { at }, 'swingmove', 0.04, 0.25); break;
              case 'jump': this.queue((this.ctx.player?.velocity?.y ?? 0) > 25 ? 'strength.leap' : 'move.jump', { at }, 'move', 0.04, 0.25); break;
              case 'dodge': this.queue('move.dodge', { at }, 'move', 0.04, 0.25); break;
            }
          } catch { /* never break the kit */ }
        },
      });
      if (off) this.offs.push(off);
    } catch { this.kitHooked = false; }
  }

  private stopAir() { this.air?.stop(0.4); this.air = null; }

  update(dt: number) {
    this.clock += dt;
    const st = this.ctx.game?.state;
    if (st?.phase && st.phase !== this.phase) this.setPhase(st.phase);
    this.hookKit();
    this.flush();
    const live = this.phase === 'playing' || this.phase === 'intro' || this.phase === 'origin' || this.phase === '';
    const pl = this.ctx.player;

    // combat tracking
    this.sinceCombat += dt;
    this.heat = Math.max(0, this.heat - dt * (this.sinceCombat > 5 ? 0.25 : 0.06));
    this.scanT -= dt;
    if (this.scanT <= 0 && pl?.position) {
      this.scanT = 0.5;
      try {
        const near = this.ctx.entities?.hostiles?.('player', pl.position, 60) ?? [];
        this.nearCount = near.length;
        if (this.boss && (this.boss.alive === false) && this.clock > this.bossUntilClear) this.boss = null;
        if (!this.boss) { const b = this.ctx.bosses?.alive?.()?.[0] ?? near.find((n) => n.tags?.has?.('boss')); if (b && b.alive !== false) this.boss = b; }
        this.nearby = near;
      } catch { this.nearCount = 0; }
    }

    if (live && pl?.position && this.auto) this.movement(dt, pl);
    else this.stopAir();

    // music
    if (this.manualIntensity === null) {
      const s = this.e.music.wanted;
      this.e.music.target = s === 'combat' || s === 'boss' ? clamp(0.35 + this.heat * 0.5 + this.nearCount * 0.04 + (s === 'boss' ? 0.3 : 0)) : clamp(0.2 + this.nearCount * 0.1 + this.heat * 0.3);
    }
    if (this.manualMusic === null) { if (this.autoMusic) this.e.music.set(this.pickMusic()); }
    else if (this.autoMusic && (this.manualMusic === 'explore' || this.manualMusic === 'calm') && (this.phase === 'playing' || this.phase === '')) {
      // A resting track chosen by hand is the baseline; fights still take over.
      const auto = this.pickMusic();
      this.e.music.set(auto === 'combat' || auto === 'boss' ? auto : this.manualMusic);
    }

    this.amb.combat = this.sinceCombat < 8 ? 1 : 0;
    this.amb.dread = this.phase === 'origin' ? 1 : 0;
    this.amb.level = this.phase === 'menu' || this.phase === 'boot' ? 0.35 : this.phase === 'powerSelect' ? 0.4 : 1;
    this.e.setMuffle(this.phase === 'paused' ? 0.8 : this.phase === 'dead' ? 0.6 : 0);
  }
  private nearby: readonly Entity[] = [];

  private pickMusic(): MusicState {
    switch (this.phase) {
      case 'menu': return 'menu';
      case 'boot': return 'none';
      case 'intro': return 'calm';
      case 'origin': return 'tension';
      case 'powerSelect': return 'calm';
      case 'dead': return 'none';
      case 'victory': return 'victory';
      case 'paused': return this.e.music.wanted;
    }
    const pl = this.ctx.player;
    if (this.boss && (!pl?.position || !this.boss.position || dist(this.boss.position, pl.position) < 400)) return 'boss';
    if (this.clock < this.victoryUntil) return 'victory';
    const cur = this.e.music.wanted;
    if (this.sinceCombat < 6 && (this.heat > 0.25 || cur === 'combat')) return 'combat';
    if (cur === 'combat' && this.sinceCombat < 9) return 'combat';
    if (this.nearCount >= 3 || (cur === 'tension' && this.nearCount > 0)) return 'tension';
    return 'explore';
  }

  private movement(dt: number, pl: GameContext['player']) {
    const v = pl.velocity;
    if (!v) return;
    const hs = Math.hypot(v.x, v.z), sp = Math.hypot(v.x, v.y, v.z);
    // footsteps
    if (this.autoSteps && pl.onGround && !pl.flying && hs > 1 && hs < 30 && this.clock - this.lastStepExplicit > 5) {
      this.stride += hs * dt;
      const len = clamp(1.1 + hs * 0.17, 1.2, 3.2);
      if (this.stride > len) {
        this.stride = 0;
        let s = 'concrete';
        try {
          const w = this.ctx.world;
          const surf = w?.surfaceAt?.(pl.position.x, pl.position.z);
          const onRoof = w?.groundHeight && pl.position.y - w.groundHeight(pl.position.x, pl.position.z) > 2;
          if (!onRoof) s = surf === 'grass' || surf === 'foliage' ? 'grass' : surf === 'dirt' ? 'dirt' : surf === 'metal' ? 'metal' : surf === 'wood' ? 'wood' : surf === 'water' ? 'water' : 'concrete';
        } catch { /* ignore */ }
        this.e.play(getDef(`step.${s}`)!, { volume: clamp(0.5 + hs / 12, 0.5, 1.2) }, true);
      }
    }
    // rushing air when flying or moving very fast
    if (pl.flying && !this.wasFlying && this.gate('takeoff', 2)) this.queue('flight.takeoff', { volume: 0.7 }, 'move', 0.08, 0.5, 1e9);
    this.wasFlying = !!pl.flying;
    const want = pl.flying ? 0.12 + clamp((sp - 8) / 70) : !pl.onGround || hs > 30 ? clamp((sp - 22) / 60) : 0;
    const explicitLoop = this.e.voices.some((x) => x.loop && !x.auto && !x.stopped && (x.def.family === 'flight' || x.def.family === 'speed'));
    if (want > 0.03 && !explicitLoop) {
      if (!this.air || this.air.dead) this.air = this.e.play(getDef('flight.loop')!, { loop: true, volume: 0.01 }, true);
      this.air?.setVolume(want * 1.1);
      this.air?.setPitch(0.7 + clamp(sp / 80) * 0.7);
    } else if (this.air) this.stopAir();

    // low health heartbeat
    if (pl.maxHealth > 0 && pl.alive !== false && pl.health > 0 && pl.health / pl.maxHealth < 0.25) {
      this.beatT -= dt;
      if (this.beatT <= 0) { this.beatT = 0.9; this.e.play(getDef('player.heartbeat')!, { volume: 0.8 }, true); }
    }
    // idle monster vocalisations
    this.idleT -= dt;
    if (this.idleT <= 0) {
      this.idleT = 2.5 + Math.random() * 4;
      const n = this.nearby[Math.floor(Math.random() * this.nearby.length)];
      if (n && n.alive !== false && n.team === 'monster') this.queue(`${beastOf(n)}.growl`, { at: n.position }, 'voice', 0, 1.5, 60);
    }
  }

  dispose() { for (const o of this.offs) { try { o(); } catch { /* ignore */ } } this.offs = []; this.stopAir(); }
}
