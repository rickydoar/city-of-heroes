import { powerScale, SYNERGY_COST, TREE_COST } from '@/contracts';
import type {
  AbilityDef, GameContext, GameModule, LocomotionParams, PowerDef, PowerId, PowerPack, PowerRuntime, PowerSystem,
  SlotId, SlotState, SynergyDef, TalentNode,
} from '@/contracts';
import { Bindings, NUMBER_SLOTS, SLOTS } from './bindings';
import { freePerk, measure, nodeEnhancement, type EnhanceKind, type Measured, type Snapshot } from './enhance';
import { clamp, safe } from './util';

export const MAX_POWERS = 3;
/** Points each tree needed back when synergies unlocked on their own. */
const legacyReq = (s: SynergyDef) => { const cap = s.powers.length > 2 ? 6 : 3; return Math.min(s.requiresPoints ?? cap, cap); };

interface Task { fn: (dt: number, t: number) => boolean | void; t: number; dead: boolean }
interface Runtime extends PowerRuntime { tasks: Task[]; cleanups: (() => void)[]; disposed: boolean; key: string }
interface Active { def: AbilityDef; slot: SlotId; t: number; rt: Runtime }
export interface PowerSave {
  owned: PowerId[]; ranks: Record<string, number>; slots: Partial<Record<SlotId, string>>;
  /** Synergies bought with talent points. Absent in saves from before synergies had a cost. */
  synergies?: string[];
  /** Synergies carried over from such a save at no charge until the next respec. */
  keptSynergies?: string[];
}
export interface EnhanceEntry { name: string; description: string; powerId: PowerId | 'synergy'; color: string; nodeId?: string }

export class Powers implements PowerSystem, GameModule {
  defs = new Map<PowerId, PowerDef>();
  synergies: SynergyDef[] = [];
  bindings = new Bindings();
  /** Set by the game when a respec should be refused. */
  allowInput = true;

  private nodes = new Map<string, { def: PowerDef; node: TalentNode }>();
  private abilities = new Map<string, AbilityDef>();
  private synByAbility = new Map<string, SynergyDef>();
  private ownedIds: PowerId[] = [];
  private ranks = new Map<string, number>();
  private inv = new Map<PowerId, number>();
  private rts = new Map<string, Runtime>();
  private equipMap = new Map<SlotId, string>();
  private known = new Set<string>();
  private knownSyn = new Set<string>();
  private cds = new Map<string, { left: number; max: number }>();
  private active = new Map<string, Active>();
  private buffer: { slot: SlotId; t: number } | null = null;
  private baseLoco: LocomotionParams | null = null;
  private baseEnergy = 100;
  private measured = new Map<PowerId, Measured>();
  private baseSnap: Snapshot | null = null;
  private slotCache: SlotState[] = SLOTS.map((slot) => ({ slot, ability: null, cooldown: 0, cooldownMax: 0, active: false, usable: false }));
  private unlocked: AbilityDef[] = [];
  private synActive: SynergyDef[] = [];
  /** Bought synergies and the points paid for each. */
  private bought = new Map<string, number>();
  private offeredSyn = new Set<string>();
  private baseRt: Runtime;
  private initialized = false;
  private castSeen = false;
  private quiet = false;
  private offCast: () => void;

  constructor(private ctx: GameContext, packs: PowerPack[]) {
    for (const p of packs) {
      for (const d of p.powers ?? []) {
        this.defs.set(d.id, d);
        for (const n of d.talents) this.nodes.set(n.id, { def: d, node: n });
        for (const a of d.abilities) this.abilities.set(a.id, a);
      }
      for (const s of p.synergies ?? []) {
        this.synergies.push(s);
        if (s.ability) { this.abilities.set(s.ability.id, s.ability); this.synByAbility.set(s.ability.id, s); }
      }
    }
    this.baseRt = this.makeRuntime('base', 'synergy');
    const offs = [ctx.events.on('ability:cast', () => { this.castSeen = true; }),
      ctx.events.onAny('ability:cooldown', (e) => this.reduceCooldown(e?.abilityId ?? e?.id ?? '*', e?.seconds ?? e?.amount ?? Infinity)),
      ctx.events.onAny('ability:end', (e) => this.stop(typeof e === 'string' ? e : e?.abilityId ?? e?.id))];
    this.offCast = () => offs.forEach((o) => o());
  }

  private init() {
    if (this.initialized) return;
    this.initialized = true;
    const p = this.ctx.player;
    this.baseLoco = { ...p.locomotion };
    this.baseEnergy = p.maxEnergy || 100;
    for (const a of this.kitAbilities()) this.abilities.set(a.id, a);
    this.defaultBar();
    this.refreshLists();
    this.baseSnap = this.snap();
  }
  private kitAbilities(): AbilityDef[] { return this.ctx.kit?.abilities ?? []; }
  private touched = new Set<SlotId>();
  private defaultBar() {
    this.equipMap.clear(); this.touched.clear();
    const kit = this.kitAbilities();
    const melee = kit.find((a) => a.id === 'base.melee') ?? kit[0];
    const thr = kit.find((a) => a.id === 'base.throw') ?? kit.find((a) => a !== melee);
    if (melee) this.equipMap.set('primary', melee.id);
    if (thr) this.equipMap.set('secondary', thr.id);
    for (const a of kit) if (a !== melee && a !== thr) this.autoEquip(a);
  }

  // ---------- queries ----------
  owned() { return this.ownedIds.slice(); }
  rank(id: string) { return this.ranks.get(id) ?? 0; }
  invested(id: PowerId) { return this.inv.get(id) ?? 0; }
  /** Points spent in trees and on synergies. */
  totalInvested() { let n = 0; for (const v of this.inv.values()) n += v; for (const v of this.bought.values()) n += v; return n; }
  node(id: string) { return this.nodes.get(id); }
  ability(id: string) { this.init(); return this.abilities.get(id); }
  synergyOf(abilityId: string) { return this.synByAbility.get(abilityId); }
  unlockedAbilities() { this.init(); return this.unlocked; }
  activeSynergies() { return this.synActive; }
  /** Synergies whose powers are all owned and that have yet to be bought. */
  availableSynergies() { return this.synergies.filter((s) => !this.bought.has(s.id) && this.holds(s)); }
  synergy(id: string) { return this.synergies.find((s) => s.id === id); }
  private holds(s: SynergyDef) { return s.powers.every((p) => this.ownedIds.includes(p)); }
  runtime(id: PowerId) { return this.rts.get(id) ?? null; }
  slotOf(abilityId: string): SlotId | null { for (const [s, a] of this.equipMap) if (a === abilityId) return s; return null; }
  colorOf(a: AbilityDef | null): string {
    if (!a) return '#8892a0';
    if (a.powerId === 'base') return this.enhancementsFor(a)[0]?.color ?? '#c9d2dc';
    if (a.powerId === 'synergy') { const s = this.synByAbility.get(a.id); return (s && this.defs.get(s.powers[0])?.color) || '#ffd27a'; }
    return this.defs.get(a.powerId)?.color ?? '#c9d2dc';
  }

  /** Why a node cannot be learned, or null if it can. */
  lockReason(id: string): string | null {
    const e = this.nodes.get(id);
    if (!e) {
      const s = this.synergy(id);
      if (!s) return 'Unknown talent';
      const lack = s.powers.filter((p) => !this.ownedIds.includes(p));
      if (lack.length) return 'Requires ' + lack.map((p) => this.defs.get(p)?.name ?? p).join(' + ');
      if (this.bought.has(id)) return 'Mastered';
      return (this.ctx.game?.state.talentPoints ?? 0) < SYNERGY_COST ? 'No talent points' : null;
    }
    const { def, node } = e;
    if (!this.ownedIds.includes(def.id)) return `Requires ${def.name}`;
    if (this.rank(id) >= Math.max(1, node.maxRank || 1)) return 'Mastered';
    const missing = (node.requires ?? []).filter((r) => this.nodes.has(r) && this.rank(r) < 1);
    if (missing.length) return 'Requires ' + missing.map((r) => this.nodes.get(r)!.node.name).join(' + ');
    const need = node.requiresPoints ?? 0;
    if (this.invested(def.id) < need) return `Requires ${need} points in ${def.name}`;
    if ((this.ctx.game?.state.talentPoints ?? 0) < 1) return 'No talent points';
    return null;
  }
  canLearn(id: string) { return this.lockReason(id) === null; }

  // ---------- mutations ----------
  grant(id: PowerId) {
    this.init();
    if (!this.defs.has(id) || this.ownedIds.includes(id) || this.ownedIds.length >= MAX_POWERS) return;
    this.ownedIds.push(id);
    this.inv.set(id, 0);
    this.rebuild();
  }
  learn(id: string) {
    this.init();
    if (!this.canLearn(id)) return false;
    const syn = this.nodes.has(id) ? undefined : this.synergy(id);
    if (syn) {
      this.buy(syn);
      this.rebuild();
      this.ctx.events.emit('talent:changed', { powerId: syn.powers[0], nodeId: id, rank: 1 });
      return true;
    }
    const { def } = this.nodes.get(id)!;
    this.addRank(id);
    this.ctx.game.state.talentPoints--;
    this.rebuild();
    this.ctx.events.emit('talent:changed', { powerId: def.id, nodeId: id, rank: this.rank(id) });
    return true;
  }
  private buy(s: SynergyDef) { this.bought.set(s.id, SYNERGY_COST); this.ctx.game.state.talentPoints -= SYNERGY_COST; }
  private addRank(id: string) {
    const { def } = this.nodes.get(id)!;
    this.ranks.set(id, this.rank(id) + 1);
    this.inv.set(def.id, this.invested(def.id) + 1);
  }
  respec() {
    this.init();
    const refund = this.totalInvested();
    this.ranks.clear(); this.bought.clear();
    for (const id of this.ownedIds) this.inv.set(id, 0);
    this.ctx.game.state.talentPoints += refund;
    this.rebuild();
    for (const id of this.ownedIds) this.ctx.events.emit('talent:changed', { powerId: id, nodeId: '', rank: 0 });
  }
  /** Buy every available synergy, then spend the rest breadth-first, favoring actives early. Used by debug loadouts. */
  autoSpend(weights?: number[]) {
    this.init();
    const st = this.ctx.game.state;
    const w = this.ownedIds.map((_, i) => weights?.[i] ?? 1);
    const sum = w.reduce((a, b) => a + b, 0) || 1;
    for (const s of this.availableSynergies()) if (this.canLearn(s.id)) this.buy(s);
    let total = st.talentPoints;
    for (const v of this.inv.values()) total += v;
    let guard = 200;
    while (st.talentPoints > 0 && guard-- > 0) {
      const order = this.ownedIds.map((id, i) => ({ id, gap: (w[i] / sum) * total - this.invested(id) })).sort((a, b) => b.gap - a.gap);
      let done = false;
      for (const { id } of order) {
        const opts = this.defs.get(id)!.talents.filter((n) => this.canLearn(n.id));
        if (!opts.length) continue;
        const sc = (n: TalentNode) => n.tier - (n.grants ? 3 : 0) - (n.capstone ? 1.5 : 0);
        opts.sort((a, b) => sc(a) - sc(b) || a.col - b.col);
        this.addRank(opts[0].id); st.talentPoints--; done = true; break;
      }
      if (!done) break;
    }
    this.rebuild();
    for (const id of this.ownedIds) this.ctx.events.emit('talent:changed', { powerId: id, nodeId: '', rank: 0 });
  }

  equip(slot: SlotId, abilityId: string | null) {
    this.init();
    if (!SLOTS.includes(slot)) return;
    const prev = this.equipMap.get(slot);
    this.touched.add(slot);
    if (abilityId === null) {
      if (prev) { this.stop(prev); this.equipMap.delete(slot); }
    } else {
      if (!this.unlocked.some((a) => a.id === abilityId) || prev === abilityId) return;
      const from = this.slotOf(abilityId);
      if (prev) this.stop(prev);
      this.stop(abilityId);
      if (from) { if (prev) this.equipMap.set(from, prev); else this.equipMap.delete(from); }
      this.equipMap.set(slot, abilityId);
    }
    this.emitLoadout();
  }
  resetBar() {
    this.init();
    this.stopAll();
    this.defaultBar();
    for (const a of this.unlocked) if (a.powerId !== 'base') this.autoEquip(a);
    this.emitLoadout();
  }
  private autoEquip(a: AbilityDef) {
    if (this.slotOf(a.id)) return;
    const free = (s: SlotId) => !this.equipMap.has(s);
    const order: SlotId[] = a.powerId === 'synergy' || this.synByAbility.has(a.id)
      ? ['synergy1', 'synergy2', ...NUMBER_SLOTS, 'utility']
      : [...NUMBER_SLOTS, 'utility', 'secondary', 'primary'];
    let pref = a.preferredSlot && SLOTS.includes(a.preferredSlot) && free(a.preferredSlot) ? a.preferredSlot : undefined;
    // A power's signature basic attack may claim the right mouse button; grab & throw (also on F) moves aside.
    if (!pref && a.preferredSlot === 'secondary' && this.equipMap.get('secondary') === 'base.throw' && !this.touched.has('secondary') && this.defs.get(a.powerId as PowerId)?.baseAbility === a.id) {
      const spare = [...NUMBER_SLOTS].reverse().find(free) ?? (free('utility') ? 'utility' as SlotId : undefined);
      if (spare) { this.equipMap.set(spare, 'base.throw'); pref = 'secondary'; }
    }
    const s = pref ?? order.find(free);
    if (s) this.equipMap.set(s, a.id);
  }

  serialize(): PowerSave {
    const ids = (paid: boolean) => [...this.bought].filter(([, c]) => (c > 0) === paid).map(([id]) => id);
    const kept = ids(false);
    return { owned: this.owned(), ranks: Object.fromEntries(this.ranks), slots: Object.fromEntries(this.equipMap), synergies: ids(true), ...(kept.length ? { keptSynergies: kept } : {}) };
  }
  restore(s: PowerSave | null, budget: number) {
    this.init();
    this.stopAll();
    this.disposeAll();
    this.ownedIds = []; this.ranks.clear(); this.inv.clear(); this.cds.clear(); this.known.clear(); this.knownSyn.clear(); this.bought.clear(); this.offeredSyn.clear();
    this.defaultBar();
    this.quiet = true;
    if (s) {
      for (const id of s.owned ?? []) if (this.defs.has(id) && !this.ownedIds.includes(id) && this.ownedIds.length < MAX_POWERS) { this.ownedIds.push(id); this.inv.set(id, 0); }
      let left = budget;
      const list = (v: unknown) => (Array.isArray(v) ? this.synergies.filter((y) => v.includes(y.id) && this.holds(y)) : []);
      for (const y of list(s.synergies)) if (left >= SYNERGY_COST) { this.bought.set(y.id, SYNERGY_COST); left -= SYNERGY_COST; }
      for (const y of list(s.keptSynergies)) if (!this.bought.has(y.id)) this.bought.set(y.id, 0);
      for (const [id, r] of Object.entries(s.ranks ?? {})) {
        const e = this.nodes.get(id);
        if (!e || !this.ownedIds.includes(e.def.id)) continue;
        const n = Math.min(Math.floor(Number(r) || 0), Math.max(1, e.node.maxRank || 1), left);
        for (let i = 0; i < n; i++) { this.addRank(id); left--; }
      }
      // Older saves keep what they had unlocked, so loading one never strips a build.
      if (!Array.isArray(s.synergies)) for (const y of this.synergies) if (this.holds(y) && y.powers.every((p) => this.invested(p) >= legacyReq(y))) this.bought.set(y.id, 0);
      this.ctx.game.state.talentPoints = left;
    }
    this.rebuild();
    if (s?.slots && typeof s.slots === 'object') {
      this.equipMap.clear();
      for (const sl of SLOTS) this.touched.add(sl);
      for (const sl of SLOTS) { const a = s.slots[sl]; if (a && this.unlocked.some((u) => u.id === a) && !this.slotOf(a)) this.equipMap.set(sl, a); }
      this.emitLoadout();
    }
    this.quiet = false;
  }
  silently(fn: () => void) { const q = this.quiet; this.quiet = true; try { fn(); } finally { this.quiet = q; } }

  // ---------- runtime lifecycle ----------
  private refreshLists() {
    const list: AbilityDef[] = [...this.kitAbilities()];
    for (const id of this.ownedIds) {
      const d = this.defs.get(id)!;
      const granted = new Set<string>(), gated = new Set<string>();
      if (d.baseAbility) granted.add(d.baseAbility);
      for (const n of d.talents) if (n.grants) { gated.add(n.grants); if (this.rank(n.id) > 0) granted.add(n.grants); }
      for (const a of d.abilities) if (granted.has(a.id) || !gated.has(a.id)) list.push(a);
    }
    this.synActive = this.synergies.filter((s) => this.bought.has(s.id) && this.holds(s));
    for (const s of this.synActive) if (s.ability) list.push(s.ability);
    this.unlocked = list;
  }
  private snap(): Snapshot {
    const p = this.ctx.player;
    return { kit: { ...(this.ctx.kit?.stats ?? {}) }, loco: { ...p.locomotion }, hp: p.maxHealth, en: p.maxEnergy };
  }
  private makeRuntime(key: string, powerId: PowerId | 'synergy'): Runtime {
    const ctx = this.ctx;
    const rt: Runtime = {
      key, ctx, player: ctx.player, powerId, invested: 0, mastery: 0, state: {}, tasks: [], cleanups: [], disposed: false,
      rank: (n) => this.rank(n), has: (n) => this.rank(n) > 0,
      dmg: (b) => b * powerScale(ctx.game?.state.level ?? ctx.player.level ?? 1),
      run: (fn) => { const t: Task = { fn, t: 0, dead: false }; if (!rt.disposed) rt.tasks.push(t); return () => { t.dead = true; }; },
      after: (sec, fn) => rt.run((_dt, t) => { if (t >= sec) { fn(); return false; } }),
      onDispose: (fn) => { if (rt.disposed) safe('onDispose ' + key, fn); else rt.cleanups.push(fn); },
    };
    return rt;
  }
  /** Hooks registered synchronously in install() are released with the runtime even if the author forgot. */
  private install(rt: Runtime, fn: (rt: PowerRuntime) => void) {
    const { kit, player, combat } = this.ctx;
    const undo: (() => void)[] = [];
    const wrap = (obj: any, name: string) => {
      if (!obj || typeof obj[name] !== 'function') return;
      const orig = obj[name], own = Object.prototype.hasOwnProperty.call(obj, name);
      obj[name] = (arg: any) => {
        const off = orig.call(obj, arg);
        let done = false;
        const once = () => { if (!done) { done = true; off?.(); } };
        rt.cleanups.push(once);
        return once;
      };
      undo.push(() => { if (own) obj[name] = orig; else delete obj[name]; });
    };
    safe('wrap', () => { wrap(kit, 'addModifier'); wrap(player, 'addOverride'); wrap(combat, 'addModifier'); });
    safe('install ' + rt.key, () => fn(rt));
    for (const u of undo) safe('unwrap', u);
  }
  private disposeRt(rt: Runtime) {
    rt.disposed = true;
    rt.tasks.length = 0;
    for (let i = rt.cleanups.length - 1; i >= 0; i--) safe('dispose ' + rt.key, rt.cleanups[i]);
    rt.cleanups.length = 0;
  }
  private disposeAll() { for (const rt of this.rts.values()) this.disposeRt(rt); this.rts.clear(); }

  /** Reinstall every power over base stats so locomotion and health modifiers never stack twice. */
  rebuild() {
    this.init();
    const p = this.ctx.player;
    const toggles = [...this.active.values()].filter((a) => a.def.kind === 'toggle').map((a) => a.slot + '|' + a.def.id);
    for (const a of [...this.active.values()]) this.stop(a.def.id, a.def.kind === 'toggle');
    this.disposeAll();
    const ratio = p.maxHealth > 0 ? clamp(p.health / p.maxHealth, 0, 1) : 1;
    const enRatio = p.maxEnergy > 0 ? clamp(p.energy / p.maxEnergy, 0, 1) : 1;
    if (this.baseLoco) Object.assign(p.locomotion, this.baseLoco);
    const level = this.ctx.game?.state.level ?? p.level ?? 1;
    p.level = level;
    p.maxHealth = this.baseHp = Math.round(100 * powerScale(level));
    p.maxEnergy = this.baseEnergy;
    this.baseSnap = this.snap();
    this.refreshLists();
    this.measured.clear();

    let before = this.baseSnap;
    for (const id of this.ownedIds) {
      const d = this.defs.get(id)!;
      const rt = this.makeRuntime(id, id);
      rt.invested = this.invested(id);
      rt.mastery = clamp(rt.invested / TREE_COST, 0, 1);
      this.rts.set(id, rt);
      this.install(rt, (r) => d.install(r));
      const after = this.snap();
      this.measured.set(id, measure(before, after));
      before = after;
    }
    for (const s of this.synActive) {
      const rt = this.makeRuntime(s.id, 'synergy');
      // Packs scale synergies from the investment they were authored for, so a fresh purchase starts there.
      const avg = Math.max(s.requiresPoints ?? 5, s.powers.reduce((a, id) => a + this.invested(id), 0) / s.powers.length);
      rt.invested = Math.round(avg);
      rt.mastery = clamp(avg / TREE_COST, 0, 1);
      this.rts.set(s.id, rt);
      if (s.install) this.install(rt, (r) => s.install!(r));
    }
    if (p.alive) p.health = Math.max(1, Math.min(p.maxHealth, ratio * p.maxHealth));
    p.energy = enRatio * p.maxEnergy;

    const ids = new Set(this.unlocked.map((a) => a.id));
    for (const [s, a] of this.equipMap) if (!ids.has(a)) this.equipMap.delete(s);
    for (const k of [...this.known]) if (!ids.has(k)) this.known.delete(k);
    const fresh: AbilityDef[] = [];
    for (const a of this.unlocked) if (!this.known.has(a.id)) { this.known.add(a.id); if (a.powerId !== 'base') { this.autoEquip(a); fresh.push(a); } }
    const synIds = new Set(this.synActive.map((s) => s.id));
    for (const k of [...this.knownSyn]) if (!synIds.has(k)) this.knownSyn.delete(k);
    const freshSyn = this.synActive.filter((s) => !this.knownSyn.has(s.id));
    for (const s of freshSyn) this.knownSyn.add(s.id);
    // Each synergy is announced once per run, so a respec stays quiet.
    const offered = this.availableSynergies().filter((s) => !this.offeredSyn.has(s.id));
    for (const s of [...offered, ...this.synActive]) this.offeredSyn.add(s.id);

    this.updateAura();
    for (const t of toggles) {
      const [slot, id] = t.split('|') as [SlotId, string];
      const def = this.abilities.get(id);
      if (def && this.equipMap.get(slot) === id) this.start(def, slot, true);
    }
    this.emitLoadout();
    if (!this.quiet) {
      if (offered.length) this.ctx.events.emitAny('synergy:available', { synergies: offered });
      for (const s of freshSyn) this.ctx.events.emitAny('synergy:unlocked', { synergy: s });
      for (const a of fresh) if (!this.synByAbility.has(a.id)) this.ctx.events.emitAny('ability:unlocked', { ability: a, slot: this.slotOf(a.id) });
    }
  }

  /** If a listener resets locomotion on loadout changes, put the installed modifiers back. */
  private emitLoadout() {
    const L = this.ctx.player.locomotion, keep = { ...L };
    this.ctx.events.emit('loadout:changed', {});
    if (this.ownedIds.length && (Object.keys(keep) as (keyof LocomotionParams)[]).some((k) => L[k] !== keep[k])) Object.assign(L, keep);
  }

  updateAura() {
    const av = this.ctx.player?.avatar;
    if (!av) return;
    if (!this.ownedIds.length) { safe('aura', () => av.setAura(null, '#ffffff', 0)); return; }
    const top = this.ownedIds.slice().sort((a, b) => this.invested(b) - this.invested(a))[0];
    const d = this.defs.get(top)!;
    const intensity = clamp(0.15 + 0.7 * (this.invested(top) / TREE_COST) + 0.15 * (this.totalInvested() / 60), 0, 1);
    safe('aura', () => av.setAura(top, d.color, intensity));
  }

  // ---------- enhancement reporting ----------
  measuredFor(id: PowerId) { return this.measured.get(id); }
  totalMeasured(): Measured | null { this.init(); return this.baseSnap ? measure(this.baseSnap, this.snap()) : null; }
  enhancements(kind: EnhanceKind, abilityId?: string): EnhanceEntry[] {
    const out: EnhanceEntry[] = [];
    for (const id of this.ownedIds) {
      const d = this.defs.get(id)!;
      const perk = freePerk(d, this.measured.get(id));
      if (perk.kind === kind && kind !== 'ability') out.push({ name: perk.name, description: perk.description, powerId: id, color: d.color });
      for (const n of d.talents) {
        const r = this.rank(n.id);
        if (!r) continue;
        const e = nodeEnhancement(d, n);
        if (e.kind === kind && (kind !== 'ability' || e.ability?.id === abilityId))
          out.push({ name: n.name, description: n.rankDescriptions?.[r - 1] ?? n.description, powerId: id, color: d.color, nodeId: n.id });
      }
    }
    return out;
  }
  enhancementsFor(a: AbilityDef): EnhanceEntry[] {
    if (a.id === 'base.melee') return this.enhancements('melee');
    if (a.id === 'base.throw') return this.enhancements('throw');
    return a.powerId === 'base' ? [] : this.enhancements('ability', a.id);
  }

  // ---------- activation ----------
  private rtFor(a: AbilityDef): Runtime | null {
    if (a.powerId === 'base') { this.baseRt.player = this.ctx.player; return this.baseRt; }
    const s = this.synByAbility.get(a.id);
    return this.rts.get(s ? s.id : a.powerId) ?? null;
  }
  private usable(a: AbilityDef) {
    const st = this.ctx.player.statuses;
    if (st && (st.has('stun') || st.has('freeze'))) return false;
    return !this.cds.has(a.id) && (!(a.energy > 0) || this.ctx.player.energy >= a.energy);
  }
  private cooldown(a: AbilityDef) {
    const cd = a.id === 'base.melee' ? a.cooldown / Math.max(0.1, this.ctx.kit?.stats?.meleeSpeed || 1) : a.cooldown;
    if (cd > 0) this.cds.set(a.id, { left: cd, max: cd });
  }
  /** Shorten one cooldown (or all with '*'). Omit seconds to clear it. */
  reduceCooldown(id: string, seconds = Infinity) {
    for (const [k, cd] of this.cds) if (id === '*' || k === id) { cd.left -= seconds; if (cd.left <= 0) this.cds.delete(k); }
  }
  /** End a running hold, charge or toggle from inside the ability. */
  endAbility(id: string) { this.stop(id); }

  /** Level-ups rescale health in place so running effects survive. */
  syncLevel() {
    this.init();
    const p = this.ctx.player, level = this.ctx.game.state.level, next = Math.round(100 * powerScale(level));
    p.level = level;
    if (this.baseHp > 0 && next !== this.baseHp) { p.maxHealth = Math.round(p.maxHealth * (next / this.baseHp)); if (this.baseSnap) this.baseSnap.hp = next; this.baseHp = next; }
  }
  private baseHp = 0;

  private start(a: AbilityDef, slot: SlotId, resume = false): boolean {
    const ctx = this.ctx, p = ctx.player, rt = this.rtFor(a);
    if (!rt) return false;
    if (!resume && !this.usable(a)) {
      if (!this.cds.has(a.id) && p.energy < a.energy) ctx.events.emitAny('ability:denied', { slot, reason: 'energy' });
      return false;
    }
    this.castSeen = false;
    const en0 = p.energy;
    let animated = false;
    const av = p.avatar as any, play = av?.play, own = av && Object.prototype.hasOwnProperty.call(av, 'play');
    const spy = !!a.anim && typeof play === 'function' && safe('spy', () => { av.play = (...args: any[]) => { animated = true; return play.apply(av, args); }; return true; });
    const ok = safe('activate ' + a.id, () => a.activate(ctx, rt) !== false, false);
    if (spy) { if (own) av.play = play; else delete av.play; }
    if (!ok) return false;
    // Some abilities charge themselves inside activate.
    if (!resume && a.energy > 0 && en0 - p.energy < a.energy * 0.5) p.spendEnergy(a.energy);
    if (a.anim && !resume && !animated) {
      const held = a.kind === 'hold' || a.kind === 'charge';
      safe('anim', () => p.avatar.play(a.anim!, held ? { hold: true } : undefined));
    }
    if (!resume && !this.castSeen) {
      const point = safe('aim', () => p.aimPoint(a.range ?? 60).point) ?? p.position.clone();
      ctx.events.emit('ability:cast', { abilityId: a.id, powerId: a.powerId, point });
    }
    if (a.kind === 'instant' || !a.kind) this.cooldown(a);
    else if (!rt.disposed) this.active.set(a.id, { def: a, slot, t: 0, rt });
    return true;
  }
  private stop(id: string, skipCooldown = false) {
    const act = this.active.get(id);
    if (!act) return;
    this.active.delete(id);
    if (act.def.anim && act.def.kind !== 'toggle') safe('anim', () => this.ctx.player.avatar.stop(act.def.anim));
    safe('release ' + id, () => act.def.release?.(this.ctx, act.rt, act.t));
    if (!skipCooldown) this.cooldown(act.def);
  }
  stopAll() { for (const id of [...this.active.keys()]) this.stop(id); this.buffer = null; }
  /** End held and charged abilities, e.g. when a menu opens. Toggles stay on. */
  releaseHeld() { for (const a of [...this.active.values()]) if (a.def.kind !== 'toggle') this.stop(a.def.id); this.buffer = null; }
  resetCooldowns() { this.cds.clear(); }

  slots(): SlotState[] {
    this.init();
    for (const s of this.slotCache) {
      const id = this.equipMap.get(s.slot);
      const a = id ? this.abilities.get(id) ?? null : null;
      const cd = id ? this.cds.get(id) : undefined;
      s.ability = a; s.cooldown = cd?.left ?? 0; s.cooldownMax = cd?.max ?? a?.cooldown ?? 0;
      s.active = !!id && this.active.has(id);
      s.usable = !!a && (s.active || this.usable(a));
      (s as any).heldFor = id ? this.active.get(id)?.t ?? 0 : 0;
    }
    return this.slotCache;
  }

  /** Programmatic press, used by tests and the harness. */
  trigger(slot: SlotId) { const id = this.equipMap.get(slot); const a = id && this.abilities.get(id); if (!a) return false; if (this.active.has(a.id)) { this.stop(a.id); return true; } return this.start(a, slot); }
  triggerRelease(slot: SlotId) { const id = this.equipMap.get(slot); if (id) this.stop(id); }

  private tick(rt: Runtime, dt: number) {
    if (!rt.tasks.length) return;
    const n = rt.tasks.length;
    for (let i = 0; i < n && !rt.disposed; i++) {
      const t = rt.tasks[i];
      if (t.dead) continue;
      t.t += dt;
      if (safe('task ' + rt.key, () => t.fn(dt, t.t), false) === false) t.dead = true;
    }
    if (!rt.disposed && rt.tasks.some((t) => t.dead)) rt.tasks = rt.tasks.filter((t) => !t.dead);
  }

  update(dt: number) {
    this.init();
    const ctx = this.ctx, phase = ctx.game?.state.phase ?? 'playing';
    if (phase === 'paused') { this.bindings.endFrame(); return; }
    for (const [id, cd] of this.cds) { cd.left -= dt; if (cd.left <= 0) this.cds.delete(id); }

    const canAct = this.allowInput && phase === 'playing' && ctx.player.alive && ctx.player.controlEnabled !== false && ctx.input.enabled !== false;
    if (canAct) this.handleInput(dt);
    else if (this.active.size && phase !== 'playing') this.releaseHeld();
    this.bindings.endFrame();

    for (const act of [...this.active.values()]) {
      act.t += dt;
      const x = act.def as AbilityDef & { energyPerSecond?: number; drain?: number; maxDuration?: number; maxCharge?: number };
      const drain = x.energyPerSecond ?? x.drain ?? 0;
      if (drain > 0 && !ctx.player.spendEnergy(drain * dt)) { this.stop(act.def.id); continue; }
      safe('sustain ' + act.def.id, () => act.def.sustain?.(ctx, act.rt, dt, act.t));
      const max = x.maxDuration ?? (act.def.kind === 'toggle' ? 0 : 20);
      if (max && act.t >= max && this.active.has(act.def.id)) this.stop(act.def.id);
    }
    for (const rt of [...this.rts.values()]) this.tick(rt, dt);
    this.tick(this.baseRt, dt);
  }

  private handleInput(dt: number) {
    const inp = this.ctx.input, b = this.bindings;
    if (this.buffer) {
      this.buffer.t -= dt;
      const id = this.equipMap.get(this.buffer.slot), a = id && this.abilities.get(id);
      if (!a || this.buffer.t <= 0) this.buffer = null;
      else if (!this.cds.has(a.id)) { const s = this.buffer.slot; this.buffer = null; this.start(a, s); }
    }
    for (const slot of SLOTS) {
      const id = this.equipMap.get(slot);
      if (!id) continue;
      const a = this.abilities.get(id);
      if (!a) continue;
      const custom = b.isCustom(slot);
      const pressed = custom ? b.pressed(slot) : inp.pressed(slot);
      const down = custom ? b.down(slot) : inp.down(slot);
      const act = this.active.get(id);
      if (act) {
        if (a.kind === 'toggle' ? pressed : !down) this.stop(id);
        continue;
      }
      if (pressed) {
        if (!this.start(a, slot) && a.kind === 'instant') {
          const cd = this.cds.get(id);
          if (cd && cd.left < 0.25) this.buffer = { slot, t: 0.3 };
          else if (cd && cd.max > 1.5) this.ctx.events.emitAny('ability:denied', { slot, reason: 'cooldown' });
        }
      } else if (down && a.kind === 'instant' && a.cooldown <= 1.2 && (slot === 'primary' || slot === 'secondary') && a.id !== 'base.throw' && this.usable(a)) {
        // Holding a mouse button keeps basic attacks flowing.
        this.repeatT -= dt;
        if (this.repeatT <= 0) { this.repeatT = 0.12; this.start(a, slot); }
      }
    }
  }
  private repeatT = 0;

  dispose() { this.stopAll(); this.disposeAll(); this.bindings.dispose(); this.offCast(); }
}
