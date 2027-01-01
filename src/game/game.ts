import { MAX_LEVEL, POWER_PICK_LEVELS, type Entity, type GameContext, type GameEvents, type GameModule, type GamePhase, type GameState, type GameSystem, type MissionSystem, type Objective, type PowerId, type Vec3 } from '@/contracts';
import { FallbackMissions } from './fallback';
import { Fx } from './fx';
import { MAX_POWERS, type Powers, type PowerSave } from './powers';
import { isPowerId, killReward, nextPickLevel, picksEarned, rollOffer, xpToNext } from './progression';
import { clamp, dist2, safe, store, streetPoint, v3 } from './util';

export const TITLE = 'ASCENDANT';
export const TAGLINE = 'You were nobody this morning. By nightfall, the city is counting on you.';

const SAVE_KEY = 'superhuman.save.v1';
export interface SaveData {
  v: 1; at: number; level: number; xp: number; kills: number; cityHealth: number; stats: Record<string, number>;
  powers: PowerSave; offer: PowerId[] | null; missions: unknown; pos: [number, number, number]; seen: Record<string, number>; tod: number; won: boolean;
}

export class Game implements GameSystem, GameModule {
  state: GameState = { phase: 'boot', level: 1, xp: 0, xpToNext: xpToNext(1), talentPoints: 1, pendingPicks: 0, cityHealth: 0.8, kills: 0, objectives: [], stats: {} };
  title = TITLE;
  fx!: Fx;
  missions!: MissionSystem;
  fallback: FallbackMissions | null = null;
  waypoint: Vec3 | null = null;
  boss: Entity | null = null;
  private run = 0;
  private started = false;
  offer: PowerId[] | null = null;
  /** kind -> kills; presence means discovered. */
  seen: Record<string, number> = {};
  debug = false;
  won = false;
  godMode = false;
  inCombat = 0;
  lastHurtBy = '';
  /** Multiplier on damage the hero takes, read by combat. */
  difficulty = 1;
  private booted = false;
  private saveT = 30;
  private deadT = 0;
  private musicT = 0;
  private music = '';
  private off: (() => void)[] = [];
  private tierMedian = new Map<number, number>();
  private credited = new WeakSet<Entity>();
  private pickDelay = 0;
  private lastSafe = v3();

  constructor(private ctx: GameContext) {}
  get pw() { return this.ctx.powers as Powers; }

  // ---------- boot ----------
  private boot() {
    if (this.booted) return;
    this.booted = true;
    const ctx = this.ctx, ev = ctx.events;
    this.fx = new Fx(ctx);
    if (ctx.missions) this.missions = ctx.missions; else this.missions = this.fallback = new FallbackMissions(ctx);
    const on = <K extends keyof GameEvents>(k: K, f: (e: GameEvents[K]) => void) => this.off.push(ev.on(k, f));
    on('entity:killed', (e) => this.onKilled(e));
    on('entity:damaged', (e) => this.onDamaged(e));
    on('world:destroyed', (e) => {
      if (this.state.phase !== 'playing') return;
      if (e.byPlayer) this.stat('destroyed');
      if (this.fallback) this.cityDelta(-(e.kind === 'building' ? 0.004 : 0.0003));
    });
    this.off.push(ev.onAny('building:damaged', (e) => { if (e?.heavy && this.fallback && this.state.phase === 'playing') this.cityDelta(-0.004); }));
    on('challenge:completed', () => { this.stat('missions'); this.saveT = Math.min(this.saveT, 2); });
    on('boss:spawned', (e) => { this.boss = e.entity; });
    for (const k of ['game:victory', 'story:completed', 'story:complete', 'missions:victory', 'missions:complete', 'campaign:completed'])
      this.off.push(ev.onAny(k, () => this.victory()));
    on('player:died', () => this.die());
    on('talent:changed', () => { this.saveT = Math.min(this.saveT, 3); });
    for (const k of ['origin:complete', 'origin:completed', 'origin:done', 'intro:complete', 'intro:done']) this.off.push(ev.onAny(k, () => this.afterOrigin(this.run)));
    this.off.push(ev.onAny('game:addXp', (e) => this.addXp(Number(e?.amount) || 0, e?.reason ?? 'Bonus')));
    this.off.push(ev.onAny('settings:changed', (s) => { if (s?.difficulty) this.difficulty = s.difficulty; }));

    const byTier = new Map<number, number[]>();
    for (const m of ctx.monsters?.catalog ?? []) { if (!byTier.has(m.tier)) byTier.set(m.tier, []); byTier.get(m.tier)!.push(m.xp || 1); }
    for (const [t, l] of byTier) { l.sort((a, b) => a - b); this.tierMedian.set(t, l[Math.floor(l.length / 2)] || 1); }

    const q = ctx.params;
    if (['level', 'powers', 'showcase', 'play', 'chapter', 'screen', 'skipintro'].some((k) => q.has(k))) this.startDebug();
    else if (q.has('intro')) { this.debug = true; this.newGame(); }
    else this.toMenu();
  }

  // ---------- flow ----------
  setPhase(p: GamePhase) {
    if (!this.booted && p !== 'boot') { this.boot(); return; }
    const prev = this.state.phase;
    if (prev === p) return;
    // Missions may end the origin by switching phase themselves; the first pick always comes before play.
    if ((prev === 'intro' || prev === 'origin') && (p === 'playing' || p === 'powerSelect') && !this.pw.owned().length && !this.routing) { this.afterOrigin(this.run); return; }
    if (p === 'victory') { this.won = true; this.save(); }
    this.state.phase = p;
    const ctx = this.ctx, live = p === 'playing' || p === 'intro';
    if (p === 'origin' && !this.fallback) { /* the missions module directs the player here */ }
    else { ctx.player.controlEnabled = live; if (ctx.input) ctx.input.enabled = live; }
    if (p === 'intro' && !this.fallback) ctx.player.invulnerable = true;
    if (!live) this.pw.releaseHeld?.();
    if (ctx.monsters) ctx.monsters.ambientSpawning = this.started && (p === 'playing' || p === 'paused' || p === 'powerSelect') && ctx.params.get('ambient') !== '0';
    ctx.events.emit('game:phase', { phase: p });
  }
  private routing = false;
  private route(p: GamePhase) { this.routing = true; try { this.setPhase(p); } finally { this.routing = false; } }

  private resetRun() {
    const ctx = this.ctx;
    this.run++;
    if (this.started || this.state.phase === 'intro' || this.state.phase === 'origin') {
      safe('missions.reset', () => ((this.missions as any).reset ?? (this.missions as any).stop)?.call(this.missions));
      ctx.events.emitAny('game:reset', {});
    }
    this.started = false; this.resumed = false; this.waypoint = null; this.boss = null; this.victoryT = 0;
    safe('despawn', () => ctx.monsters.despawn());
    ctx.cam.setCinematic(null);
    Object.assign(this.state, { level: 1, xp: 0, xpToNext: xpToNext(1), talentPoints: 1, pendingPicks: 0, cityHealth: 0.8, kills: 0, stats: {} });
    this.state.objectives = [];
    this.offer = null; this.seen = {}; this.won = false; this.inCombat = 0; this.pickDelay = 0;
    this.revive();
    this.pw.restore(null, 1);
    this.state.talentPoints = 1;
  }
  private revive() {
    const p = this.ctx.player;
    if (!p.alive) safe('revive', () => ((p as any).revive ?? (p as any).respawn)?.call(p));
    p.alive = true; p.health = p.maxHealth; p.energy = p.maxEnergy; p.invulnerable = this.godMode;
    for (const id of [...p.statuses.keys()]) safe('status', () => p.removeStatus(id));
    p.velocity.set(0, 0, 0);
    safe('avatar', () => { p.avatar.stop(); p.avatar.setVisible(true); p.avatar.setOpacity(1); });
  }

  toMenu() {
    this.resetRun();
    const ctx = this.ctx, s = ctx.world.startPoint;
    ctx.player.teleport(s.clone());
    ctx.player.avatar.setForm('civilian'); ctx.player.avatar.setVisible(false); ctx.player.invulnerable = true;
    let t = 0; const base = ctx.cam.yaw || 0;
    // Slow aerial drift around the waterfront.
    ctx.cam.setCinematic((dt, cam) => {
      t += dt; const a = base + Math.sin(t * 0.03) * 0.6 + t * 0.01;
      cam.position.set(s.x + Math.sin(a) * 260, Math.max(s.y, ctx.world.groundHeight(s.x + Math.sin(a) * 260, s.z + Math.cos(a) * 260)) + 110 + Math.sin(t * 0.1) * 8, s.z + Math.cos(a) * 260);
      cam.lookAt(s.x - Math.sin(a) * 300, s.y + 50, s.z - Math.cos(a) * 300);
    });
    this.setMusic('menu');
    this.setPhase('menu');
  }

  newGame() {
    this.resetRun();
    const ctx = this.ctx, run = this.run;
    ctx.cam.setCinematic(null);
    this.music = '';
    ctx.player.avatar.setForm('civilian');
    ctx.player.invulnerable = true;
    this.setPhase('intro');
    let pr: Promise<void>;
    try { pr = Promise.resolve(this.missions.playOrigin()); } catch (e) { pr = Promise.reject(e); }
    pr.catch((e) => console.error('[game] playOrigin failed', e)).then(() => this.afterOrigin(run));
  }
  /** Ask the missions module to skip; only offered when it exposes a way. */
  get canSkipIntro() { const m = this.missions as any; return !!(m && (m.skip || m.skipOrigin || m.skipIntro)); }
  skipIntro() { const m = this.missions as any; safe('skip', () => (m.skipOrigin ?? m.skipIntro ?? m.skip)?.call(m)); }
  private afterOrigin(run: number) {
    if (run !== this.run || (this.state.phase !== 'intro' && this.state.phase !== 'origin')) return;
    this.state.pendingPicks = 1;
    this.ctx.player.invulnerable = true;
    this.openPowerSelect();
  }

  /** Enter the selection phase if a pick is owed. */
  openPowerSelect(): boolean {
    if (this.state.pendingPicks <= 0) return false;
    const opts = this.offerPowers();
    if (!opts.length) { this.state.pendingPicks = 0; if (this.state.phase !== 'playing') this.enterPlay(); return false; }
    this.route('powerSelect');
    this.setMusic('tension');
    this.ctx.events.emit('power:offered', { options: opts });
    return true;
  }
  /** Postpone a later pick. The first pick is mandatory. */
  deferPick() { if (this.state.phase === 'powerSelect' && this.pw.owned().length > 0) { this.pickDelay = Infinity; this.enterPlay(); } }

  offerPowers(): PowerId[] {
    const owned = this.pw.owned();
    if (owned.length >= MAX_POWERS) return [];
    if (this.offer?.length && this.offer.every((p) => this.pw.defs.has(p) && !owned.includes(p))) return this.offer.slice();
    const forced = (this.ctx.params.get('offer') ?? '').split(',').filter(isPowerId).filter((p) => this.pw.defs.has(p) && !owned.includes(p));
    this.offer = forced.length && !this.forcedUsed ? forced.slice(0, 4) : rollOffer([...this.pw.defs.keys()], owned, this.ctx.rand);
    this.forcedUsed = true;
    return this.offer.slice();
  }
  private forcedUsed = false;

  choosePower(id: PowerId) {
    if (this.state.pendingPicks <= 0 || !this.pw.defs.has(id) || this.pw.owned().includes(id)) return;
    if (this.offer && !this.offer.includes(id)) return;
    const first = this.pw.owned().length === 0;
    this.pw.grant(id);
    this.offer = null; this.pickDelay = 0;
    this.syncPicks();
    this.ctx.events.emit('power:chosen', { powerId: id });
    const p = this.ctx.player, d = this.pw.defs.get(id)!;
    if (first) p.avatar.setForm('hero', 1.5);
    this.enterPlay();
    this.pw.updateAura();
    p.avatar.play('powerUp', { duration: 1.6 });
    const c = p.position.clone();
    this.fx.celebrate(c, d.color, true, d.color2 || d.color);
    this.ctx.render.fx.flash(d.color, 0.35, 0.8); this.ctx.render.fx.shockwave(c, 0.6, 0.8, 25); this.ctx.cam.shake(0.4, 0.6);
    safe('snd', () => this.ctx.audio.play('ui.powerChosen'));
    safe('impact', () => this.ctx.destruction.impact({ point: c, radius: 8, power: 12, type: d.damageType, byPlayer: true }));
    if (this.state.pendingPicks > 0) this.pickDelay = 2.5;
    this.save();
  }
  private syncPicks() {
    const owned = this.pw.owned().length;
    const avail = [...this.pw.defs.keys()].length - owned;
    this.state.pendingPicks = Math.max(0, Math.min(picksEarned(this.state.level) - owned, MAX_POWERS - owned, avail));
  }
  private enterPlay() {
    const ctx = this.ctx;
    ctx.cam.setCinematic(null);
    ctx.player.avatar.setVisible(true);
    ctx.player.invulnerable = this.godMode;
    const begin = !this.started;
    this.started = true;
    this.route('playing');
    this.setMusic('explore');
    if (begin) safe('missions.start', () => this.missions.start(this.resumed));
  }
  private resumed = false;
  markers(): Objective[] { return (this.started && safe('markers', () => this.missions.markers())) || []; }

  // ---------- debug ----------
  startDebug(o?: { level?: number; powers?: PowerId[] }) {
    const q = this.ctx.params, ctx = this.ctx;
    this.debug = true;
    this.resetRun();
    const ids = [...this.pw.defs.keys()];
    let powers = o?.powers ?? (q.get('powers') ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(isPowerId).filter((p) => this.pw.defs.has(p));
    powers = [...new Set(powers)].slice(0, MAX_POWERS);
    const minL = POWER_PICK_LEVELS[Math.max(0, powers.length - 1)];
    const level = clamp(Math.round(o?.level ?? (Number(q.get('level')) || (q.has('showcase') ? 60 : minL))), 1, MAX_LEVEL);
    const screen = q.get('screen');
    if (!powers.length && !q.has('skipintro') && screen !== 'select' && !o) powers = rollOffer(ids, [], ctx.rand, picksEarned(level));
    this.godMode = q.has('god') && q.get('god') !== '0';
    this.state.level = level; this.state.xpToNext = xpToNext(level); this.state.xp = Math.round(this.state.xpToNext * (Number(q.get('xp')) || 0));
    this.state.talentPoints = level;
    ctx.player.teleport(ctx.world.startPoint.clone());
    this.pw.silently(() => {
      this.pw.restore({ owned: powers, ranks: {}, slots: undefined as any, synergies: [] }, level);
      for (const t of (q.get('talents') ?? '').split(',').filter(Boolean)) this.pw.learn(t);
      const spend = q.get('spend');
      if (!q.has('talents') && spend !== '0' && spend !== 'none' && (powers.length && (level > 1 || spend))) {
        const n = spend && !isNaN(Number(spend)) ? Math.min(level, Number(spend)) : level;
        this.state.talentPoints = n;
        this.pw.autoSpend(q.get('focus') ? [3, 1, 1] : undefined);
        this.state.talentPoints = level - this.pw.totalInvested();
      }
    });
    this.revive();
    this.syncPicks();
    if (q.has('tod')) ctx.render.setTimeOfDay(Number(q.get('tod')));
    if (powers.length) { ctx.player.avatar.setForm('hero', 0); this.pickDelay = Infinity; this.enterPlay(); }
    else { ctx.player.avatar.setForm('civilian'); this.openPowerSelect(); }
  }

  // ---------- progression ----------
  addXp(n: number, reason: string) {
    if (!(n > 0) || !Number.isFinite(n)) return;
    const s = this.state;
    n = Math.round(n);
    this.ctx.events.emit('xp:gained', { amount: n, reason });
    this.stat('xpTotal', n);
    if (s.level >= MAX_LEVEL) return;
    s.xp += n;
    let gained = 0;
    while (s.level < MAX_LEVEL && s.xp >= s.xpToNext) {
      s.xp -= s.xpToNext; s.level++; s.talentPoints++; gained++;
      s.xpToNext = xpToNext(s.level);
      this.ctx.events.emit('level:up', { level: s.level });
    }
    if (s.level >= MAX_LEVEL) s.xp = 0;
    if (!gained) return;
    const before = s.pendingPicks; this.syncPicks();
    if (s.pendingPicks > before) { this.pickDelay = 3; this.offer = null; this.offerPowers(); }
    const p = this.ctx.player;
    this.pw.syncLevel();
    if (p.alive) { p.health = p.maxHealth; p.energy = p.maxEnergy; }
    const c = p.position.clone();
    this.fx.celebrate(c, 0xffc98a);
    safe('snd', () => this.ctx.audio.play('ui.levelup'));
    this.save();
  }
  nextPick() { return nextPickLevel(this.state.level); }
  stat(k: string, n = 1) { this.state.stats[k] = (this.state.stats[k] ?? 0) + n; }
  cityDelta(d: number) {
    const before = this.state.cityHealth;
    this.state.cityHealth = clamp(before + d, 0, 1);
    if (before >= 0.3 && this.state.cityHealth < 0.3) this.ctx.events.emit('notify', { text: 'The city is on the brink. Answer emergency calls!', kind: 'warning' });
  }

  private weight(e: Entity) {
    const info = this.ctx.monsters.catalog?.find((m) => m.kind === e.kind);
    let w = info ? clamp((info.xp || 1) / (this.tierMedian.get(info.tier) ?? 1), 0.5, 3) : 1;
    if (e.tags.has('boss') || info?.tags?.includes('boss')) return 15;
    if (e.tags.has('elite')) w = Math.max(w, 1) * 3;
    return w;
  }
  private onKilled({ target: e, info }: GameEvents['entity:killed']) {
    if (e === this.ctx.player || e.team === 'player') { this.lastHurtBy = info?.source?.name ?? ''; this.die(); return; }
    if (e.team === 'civilian') { if (this.fallback && this.state.phase === 'playing') this.cityDelta(-0.004); return; }
    if (e.team !== 'monster' || this.credited.has(e)) return;
    this.credited.add(e);
    if (this.state.phase !== 'playing' && this.state.phase !== 'dead' && this.state.phase !== 'powerSelect') return;
    const src = info?.source;
    if (src && src.team === 'monster' && src !== e) return;
    if (['summon', 'summoned', 'noxp', 'noXp', 'structure'].some((t) => e.tags.has(t))) return;
    this.state.kills++;
    this.seen[e.kind] = (this.seen[e.kind] ?? 0) + 1;
    const w = this.weight(e);
    if (w >= 15) this.stat('bosses'); else if (e.tags.has('elite')) this.stat('elites');
    if (this.fallback) this.cityDelta(0.002 * w);
    this.addXp(killReward(this.state.level, e.level || this.state.level, w), e.name);
  }
  private onDamaged({ target, info, dealt }: GameEvents['entity:damaged']) {
    const p = this.ctx.player;
    if (target === p) { if (dealt > 0) { this.inCombat = 8; this.stat('damageTaken', dealt); if (info.source) this.lastHurtBy = info.source.name; } }
    else if (info.source === p || info.source?.team === 'player') {
      this.inCombat = 8; this.stat('damageDealt', dealt);
      if (dealt > (this.state.stats.bestHit ?? 0)) this.state.stats.bestHit = Math.round(dealt);
      if (target.team === 'monster') this.seen[target.kind] ??= 0;
    }
  }

  // ---------- death ----------
  private die() {
    if (this.state.phase !== 'playing') return;
    const p = this.ctx.player;
    this.deadT = 0; this.stat('deaths');
    this.setPhase('dead');
    this.pw.stopAll();
    p.health = 0;
    safe('avatar', () => p.avatar.play('dead', { hold: true }));
    this.ctx.render.fx.desaturate(0.85, 4); this.ctx.render.fx.slowMo(0.35, 1.2);
    this.setMusic('none');
    if (!this.emittingDeath) { this.emittingDeath = true; this.ctx.events.emit('player:died', {}); this.emittingDeath = false; }
  }
  private emittingDeath = false;
  get canRespawn() { return this.state.phase === 'dead' && this.deadT > 2; }
  respawn() {
    if (this.state.phase !== 'dead') return;
    const ctx = this.ctx, p = ctx.player;
    // Regroup a few blocks away, toward home.
    const home = ctx.world.startPoint, d = dist2(home, p.position);
    const dest = d < 250 ? home.clone() : streetPoint(ctx, p.position.clone().lerp(home, 220 / d), 60);
    this.revive();
    p.teleport(ctx.world.isWater(dest.x, dest.z) ? home.clone() : dest);
    this.pw.resetCooldowns(); this.pw.rebuild(); p.health = p.maxHealth;
    p.invulnerable = true; this.graceT = 3;
    this.inCombat = 0;
    this.enterPlay();
    ctx.events.emit('player:respawned', {});
    this.fx.ascend(p.position, 0xbfd8ff, 80);
  }
  private graceT = 0;

  victory() { if (this.won && this.victoryT <= 0 && this.state.phase === 'victory') return; this.won = true; this.victoryT = 4; this.save(); }
  private victoryT = 0;
  continueAfterVictory() { if (this.state.phase === 'victory') { this.ctx.player.avatar.stop(); this.enterPlay(); } }

  // ---------- persistence ----------
  hasSave(): SaveData | null { const s = store(SAVE_KEY) as SaveData | null; return s && s.v === 1 && s.powers?.owned?.length ? s : null; }
  deleteSave() { store(SAVE_KEY, null); }
  save() {
    if (this.debug || !this.pw.owned().length) return;
    const s = this.state, p = this.ctx.player.position;
    const data: SaveData = { v: 1, at: Date.now(), level: s.level, xp: s.xp, kills: s.kills, cityHealth: s.cityHealth, stats: s.stats, powers: this.pw.serialize(), offer: this.offer, missions: safe('missions.serialize', () => this.missions.serialize()) ?? null, pos: [p.x, p.y, p.z], seen: this.seen, tod: this.ctx.render.timeOfDay, won: this.won };
    store(SAVE_KEY, data); this.saveT = 30;
    this.ctx.events.emitAny('game:saved', {});
  }
  load(): boolean {
    if (!this.booted) this.boot();
    const d = this.hasSave(); if (!d) return false;
    this.debug = false; this.godMode = false;
    this.resetRun();
    const s = this.state;
    s.level = clamp(Math.floor(d.level) || 1, 1, MAX_LEVEL); s.xpToNext = xpToNext(s.level); s.xp = clamp(d.xp || 0, 0, Math.max(0, s.xpToNext - 1));
    s.kills = d.kills || 0; s.cityHealth = clamp(d.cityHealth ?? 0.8, 0, 1); s.stats = { ...(d.stats ?? {}) };
    this.seen = { ...(d.seen ?? {}) }; this.won = !!d.won;
    this.pw.restore(d.powers, s.level);
    this.offer = Array.isArray(d.offer) ? d.offer : null;
    this.syncPicks(); this.pickDelay = 4;
    this.resumed = true;
    if (d.missions != null) safe('missions.restore', () => this.missions.restore(d.missions));
    const pos = Array.isArray(d.pos) && d.pos.every(Number.isFinite) ? streetPoint(this.ctx, v3(d.pos[0], d.pos[1], d.pos[2]), 10) : this.ctx.world.startPoint.clone();
    this.ctx.player.teleport(pos);
    this.revive();
    this.ctx.player.avatar.setForm('hero', 0);
    if (Number.isFinite(d.tod)) safe('tod', () => this.ctx.render.setTimeOfDay(d.tod));
    this.enterPlay();
    if (!Array.isArray(d.powers.synergies) && this.pw.owned().length > 1) {
      const kept = this.pw.activeSynergies().length;
      this.ctx.events.emit('notify', { text: `Synergies now cost talent points.${kept ? ` You keep the ${kept === 1 ? 'one' : kept} you had until you reset talents.` : ''}`, kind: 'info' });
    }
    return true;
  }

  // ---------- frame ----------
  private setMusic(m: Parameters<GameContext['audio']['setMusic']>[0]) { if (m !== this.music) { this.music = m; safe('music', () => this.ctx.audio.setMusic(m)); } }

  update(dt: number) {
    if (!this.booted) this.boot();
    const ctx = this.ctx, s = this.state, p = ctx.player;
    if (s.phase === 'paused') return;
    this.fx.update(dt);
    this.fallback?.update(dt);
    switch (s.phase) {
      case 'dead':
        this.deadT += dt;
        if (this.deadT > 12) this.respawn();
        break;
      case 'playing': {
        if (!p.alive || p.health <= 0) { this.die(); break; }
        if (this.graceT > 0 && (this.graceT -= dt) <= 0) p.invulnerable = this.godMode;
        this.stat('playTime', dt);
        const moved = dist2(p.position, this.lastSafe); if (moved < 50) this.stat('distance', moved); this.lastSafe.copy(p.position);
        this.inCombat = Math.max(0, this.inCombat - dt);
        if (this.waypoint && dist2(this.waypoint, p.position) < 15) this.waypoint = null;
        if (this.boss && (!this.boss.alive || dist2(this.boss.position, p.position) > 600)) this.boss = null;
        if ((this.musicT -= dt) <= 0) {
          this.musicT = 1;
          const near = ctx.entities.hostiles('player', p.position, 45).length;
          this.setMusic(this.boss ? 'boss' : this.inCombat > 0 ? 'combat' : near > 2 ? 'tension' : 'explore');
          safe('music', () => ctx.audio.setIntensity(clamp(near / 8 + (this.inCombat > 0 ? 0.3 : 0), 0, 1)));
        }
        if (s.pendingPicks > 0 && this.pickDelay !== Infinity && (this.pickDelay -= dt) <= 0 && !this.boss) {
          if (this.inCombat <= 0 || this.pickDelay < -20) this.openPowerSelect();
        }
        if (this.victoryT > 0 && (this.victoryT -= dt) <= 0) { this.victoryT = 0; this.route('victory'); this.setMusic('victory'); }
        if ((this.saveT -= dt) <= 0) { this.saveT = 30; this.save(); }
        break;
      }
    }
  }

  dispose() { this.save(); for (const o of this.off) o(); this.fallback?.dispose(); this.fx?.dispose(); }
}
