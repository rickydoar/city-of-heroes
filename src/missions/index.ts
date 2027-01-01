import * as THREE from 'three';
import type { Entity, GameContext, GameModule, MissionSystem, Objective, Vec3 } from '@/contracts';
import { preload } from './assets';
import { storyPay } from '@/game/progression';
import { ACT_KINDS, ACT_XP, createActivity, pace, raceStyle, type ActKind, type Activity, type Env } from './activities';
import { chooseFamily, type Family, type FamilyId } from './families';
import { Fx } from './fx';
import { Overlay, type Mark } from './overlay';
import { OriginSite, findSite } from './origin/site';
import { OriginSequence } from './origin/sequence';
import { CHAPTERS, lines, type BossDef, type Place, type Say, type Step } from './story';
import { Dressing, Npc, reward } from './world';
import { V, clamp, dist2, geo, isOpen, openPoint, overLevel, pick, rand, ringPoint, safe, safeZone, sfx, setWeather } from './util';

interface Offer { id: string; kind: ActKind; title: string; blurb: string; at: THREE.Vector3; level: number; family: FamilyId; set?: Dressing; obj: Objective }
interface WorldEvent { id: string; kind: ActKind; title: string; at: THREE.Vector3; level: number; family: FamilyId; ttl: number; act: Activity | null; obj: Objective; set: Dressing }
interface Save { v: 1; ch: number; step: number; won: boolean; done: Record<string, number>; best: Record<string, number>; log: string[] }

const EVENT_KINDS: ActKind[] = ['defend', 'rampage', 'nests', 'rescue', 'clear', 'purge', 'recover'];
const CHALLENGE_KINDS: ActKind[] = ['race', 'holdout', 'hunt', 'purge', 'nests', 'recover', 'rampage', 'rescue', 'defend'];

function titleFor(kind: ActKind, f: Family, where: string, ctx: GameContext): [string, string] {
  const C = (s: string) => s[0].toUpperCase() + s.slice(1);
  switch (kind) {
    case 'clear': return [`Outbreak in ${where}`, `Drive the ${f.brood} out of ${where}.`];
    case 'defend': return [`Civilians Trapped in ${where}`, `Hold off the ${f.brood} until evacuation arrives.`];
    case 'rampage': return [`Rampage in ${where}`, 'A hulking mutant is tearing through the streets. Stop it.'];
    case 'nests': return [`${C(f.nests)} in ${where}`, f.blurb];
    case 'holdout': return [`Last Stand: ${where}`, 'Defend a field relay through waves of attackers.'];
    case 'hunt': return [`Apex Hunt: ${where}`, `Track an alpha of the ${f.brood} and bring it down.`];
    case 'race': { const s = raceStyle(ctx); return [s.name, `${s.verb} the checkpoint course. Beat par for gold.`]; }
    case 'rescue': return [`Search and Rescue: ${where}`, 'Free survivors pinned under rubble.'];
    case 'recover': return [`Lost Samples: ${where}`, 'Recover scattered research canisters against the clock.'];
    case 'purge': return [`Cull the ${C(f.brood)}`, `Thin their numbers in ${where} before time runs out.`];
    default: { const never: never = kind; return never; }
  }
}

class Missions implements MissionSystem, Env {
  fx: Fx; ui: Overlay; marks: Mark[] = [];
  site: OriginSite | null = null; origin: OriginSequence | null = null;
  private originRun = 0; private originPending: (() => void) | null = null; private skipQueued = false;
  running = false; loaded = false;
  save: Save = this.fresh();
  // story
  main: Activity | null = null; mainObj: Objective | null = null; mainAt: THREE.Vector3 | null = null; mainSet: Dressing | null = null;
  private mainDelay = 0; private briefed = ''; private gated = false;
  boss: Entity | null = null; private bossHalf = false; private bossAway = 0; private victoryT = 0;
  // side content
  offers: Offer[] = []; side: { offer: Offer; act: Activity } | null = null;
  event: WorldEvent | null = null; private eventT = 50; private offerT = 0; private seq = 0; private recent: ActKind[] = [];
  private linger: Npc[] = [];
  private off: (() => void)[] = [];
  private weatherT = 0; private fastT = 0;
  // interaction arbitration
  private cand: { at: Vec3; text: string; sub: string; hold: number; d: number } | null = null;
  private active: string | null = null; private holdT = 0; private fired: string | null = null;
  private meterSet = false; private lastHealthWarn = 0;

  constructor(public ctx: GameContext) {
    this.fx = new Fx(ctx); this.ui = new Overlay(ctx);
    preload().then(() => (this.loaded = true));
    const ev = ctx.events;
    this.off.push(
      ev.on('entity:killed', ({ target, info }) => this.onKilled(target, info?.source)),
      ev.on('world:destroyed', (e) => { if (this.running && ctx.game.state.phase === 'playing') this.city(e.kind === 'building' ? (e.byPlayer ? -0.0015 : -0.003) : e.kind === 'vehicle' || e.kind === 'buildingPart' ? -0.0002 : 0); }),
      // A heavily damaged building that stays standing costs the city what a collapse would.
      ev.onAny('building:damaged', (e) => { if (e?.heavy && this.running && ctx.game.state.phase === 'playing') this.city(e.byPlayer ? -0.0015 : -0.003); }),
      ev.on('player:died', () => this.onDeath()),
      ev.on('entity:damaged', ({ target, info }) => { if (info?.source === ctx.player) for (const a of this.debug.activities()) a.onHurt(target); }),
      ev.on('level:up', () => { if (this.running && this.gated) this.planMain(); }),
      ev.on('power:chosen', () => { if (this.running) this.refreshOffers(true); }),
      ev.onAny('boss:defeated', (e) => { if (this.boss && (e?.entity === this.boss || (!e?.entity && e?.kind === this.boss.kind))) this.bossDown(); }),
      ev.onAny('boss:reset', (e) => { if (this.boss && e?.entity === this.boss) this.bossHalf = false; }),
      ev.onAny('game:reset', () => { if (this.running || this.origin || this.site) this.reset(); }),
      // F both interacts and grabs; an offered interaction takes precedence
      safe(() => ctx.kit.addModifier({ id: 'missions.interact', priority: 1000, before: (e) => { if (e.move === 'grab' && (this.active || this.grabLock > 0)) e.cancelled = true; } }), () => {}),
    );
  }
  private grabLock = 0;
  private fresh(): Save { return { v: 1, ch: 0, step: 0, won: false, done: {}, best: {}, log: [] }; }

  // ================================================================ contract
  playOrigin(): Promise<void> {
    this.reset();
    this.ui.detectHost();
    const run = ++this.originRun;
   
    this.ui.fade(1);
    return new Promise<void>((resolve) => {
      this.originPending = resolve;
      const timeout = new Promise((r) => setTimeout(r, 15000));
      Promise.race([preload(), timeout]).then(() => {
        if (run !== this.originRun) return;
        try {
          this.ui.detectHost();
          this.site = new OriginSite(this.ctx, this.fx, findSite(this.ctx));
          this.origin = new OriginSequence(this.ctx, this.fx, this.ui, this.site);
          this.origin.onEnd = () => { if (run === this.originRun) { this.origin = null; this.originPending = null; resolve(); } };
        } catch (e) {
          console.error('[missions] origin failed', e);
          this.dropOrigin(); this.ui.reset(); this.ctx.player.controlEnabled = true; this.ctx.cam.setCinematic(null);
          resolve();
        }
      });
    });
  }
  skip() {
    if (this.origin) this.origin.skip();
    else if (this.originPending) {
      // skipped while assets were still loading: hand over at once, the wreck appears on start()
      this.originRun++; this.ui.fade(0);
      const r = this.originPending; this.originPending = null; r();
    }
  }
  private dropOrigin() {
    this.originRun++;
    this.origin?.abort(); this.origin = null;
    const r = this.originPending; this.originPending = null; r?.();
    this.site?.dispose(); this.site = null;
  }

  start(resumed: boolean) {
    this.ui.detectHost();
    this.clearWorld();
    this.running = true;
    const q = this.ctx.params, L = this.ctx.game.state.level;
    if (!resumed) {
      this.save = this.fresh();
      const ch = Number(q.get('chapter'));
      if (ch >= 1) { this.save.ch = clamp(Math.floor(ch), 1, CHAPTERS.length) - 1; this.save.step = clamp(Number(q.get('step')) || 0, 0, 4); if (q.has('boss')) this.save.step = 4; }
      else if (L > 10) this.save.ch = clamp(Math.ceil(L / 10) - 1, 0, CHAPTERS.length - 1); // debug start mid-campaign
      if (L >= 10 && !q.has('step') && L % 10 === 0 && this.save.ch === L / 10 - 1 && (q.has('level') || q.has('showcase'))) this.save.step = 4;
    }
    if (!this.site && !q.has('nosite')) {
      const run = this.originRun;
      preload().then(() => {
        if (run !== this.originRun || this.site || !this.running) return;
        safe(() => { this.site = new OriginSite(this.ctx, this.fx, findSite(this.ctx)); this.site.setWrecked(); this.site.beam = 0; }, undefined);
      });
    }
    if (this.site) this.weatherT = 40;
    this.mainDelay = resumed ? 1.5 : 3.5; this.briefed = ''; this.eventT = resumed ? 40 : 75; this.offerT = 0;
    if (!resumed && this.save.ch === 0 && this.save.step === 0 && this.ctx.game.state.stats?.['origin.rescuedTech'])
      this.ui.say(lines([['okafor', "My technician made it out because of you. I won't forget that."]]));
  }

  reset() {
    this.running = false;
    this.clearWorld(); this.dropOrigin();
    this.save = this.fresh(); this.victoryT = 0; pace.top = 0;
    if (this.weatherT > 0) { this.weatherT = 0; setWeather(this.ctx, null, 1); }
    this.fx.clear(); this.fx.tasks = [];
    for (const b of this.fx.books.values()) b.list = [];
    this.ui.reset();
    if (this.ctx.game?.state) this.ctx.game.state.objectives = [];
  }
  serialize(): Save { return JSON.parse(JSON.stringify(this.save)); }
  restore(data: unknown) {
    const d = data as Partial<Save> | null;
    this.save = this.fresh();
    if (!d || typeof d !== 'object') return;
    this.save.ch = clamp(Math.floor(Number(d.ch) || 0), 0, CHAPTERS.length);
    this.save.step = clamp(Math.floor(Number(d.step) || 0), 0, 4);
    this.save.won = !!d.won || this.save.ch >= CHAPTERS.length;
    if (this.save.won) this.save.ch = CHAPTERS.length;
    this.save.done = { ...(d.done ?? {}) }; this.save.best = { ...(d.best ?? {}) };
    this.save.log = Array.isArray(d.log) ? d.log.filter((s) => typeof s === 'string').slice(-30) : [];
  }
  markers(): Objective[] {
    const out: Objective[] = [];
    if (this.mainObj) out.push(this.mainObj);
    if (this.side) out.push(this.side.offer.obj);
    else for (const o of this.offers) out.push(o.obj);
    if (this.event) out.push(this.event.obj);
    return out;
  }
  /** Read by the UI journal. */
  journal() {
    const out: { title: string; description: string; done: boolean }[] = [];
    CHAPTERS.forEach((c, i) => {
      if (i > this.save.ch) return;
      const done = i < this.save.ch;
      out.push({ title: `Chapter ${i + 1}: ${c.title}`, description: c.summary + (done ? ` ${this.bossName(c.boss)} was defeated.` : ''), done });
      c.steps.forEach((s, j) => { if (done || j < this.save.step) out.push({ title: s.title, description: s.text + '.', done: true }); });
    });
    for (const l of this.save.log.slice(-8)) out.push({ title: l, description: '', done: true });
    return out.reverse();
  }
  get prompt() { return this.ui.promptState; }

  // ================================================================ Env
  notify(text: string, kind: 'info' | 'warning' | 'reward' | 'boss' = 'info') { this.ctx.events.emit('notify', { text, kind }); }
  city(d: number) {
    if (!d) return;
    const s = this.ctx.game.state, before = s.cityHealth ?? 0.8;
    s.cityHealth = clamp(before + d, 0.05, 1);
    if (before >= 0.3 && s.cityHealth < 0.3 && this.ctx.time - this.lastHealthWarn > 60) { this.lastHealthWarn = this.ctx.time; this.notify('The city is on the brink. Answer emergency calls!', 'warning'); }
  }
  meter(label: string, frac: number, right = '', color?: string) { if (this.meterSet) return; this.meterSet = true; this.ui.setMeter(label, frac, right, color); }
  interact(at: Vec3, range: number, text: string, sub = '', hold = 0): boolean {
    const p = this.ctx.player.position, d = dist2(p, at);
    if (d > range || Math.abs(p.y - at.y) > 6) return false;
    if (!this.cand || d < this.cand.d) this.cand = { at, text, sub, hold, d };
    if (this.fired === text) { this.fired = null; return true; }
    return false;
  }
  private resolveInteract(dt: number) {
    const c = this.cand, inp = this.ctx.input; this.cand = null; this.fired = null; this.grabLock -= dt;
    if (!c) { this.active = null; this.holdT = 0; this.ui.setPrompt(); return; }
    if (this.active !== c.text) { this.active = c.text; this.holdT = 0; }
    let go = false;
    if (c.hold > 0) { this.holdT = inp.down('interact') ? this.holdT + dt / c.hold : Math.max(0, this.holdT - dt * 2); go = this.holdT >= 1; }
    else go = inp.pressed('interact');
    if (go) { this.fired = c.text; this.holdT = 0; this.grabLock = 0.5; }
    this.ui.setPrompt(c.text, c.sub, c.hold > 0 ? this.holdT : undefined);
  }

  // ================================================================ helpers
  private get L() { return this.ctx.game.state.level || 1; }
  private where(p: Vec3) { return safe(() => this.ctx.world.districtAt(p.x, p.z)?.name, undefined) ?? 'the city'; }
  private bossName(b: BossDef) { return (this.ctx.bosses?.catalog ?? this.ctx.monsters?.catalog ?? []).find((m) => m.kind === b.kind)?.name || b.name; }
  private say(s: Say[], b?: BossDef, interrupt = false) {
    const n = b ? this.bossName(b) : '';
    this.ui.say(lines(s).map((l) => ({ ...l, text: l.text.replace('{boss}', n) })), interrupt);
  }
  private place(pl: Place, level: number, clear = 3): THREE.Vector3 {
    const w = this.ctx.world;
    let p = safe(() => w.geoToWorld(pl.lat, pl.lon), null as Vec3 | null) ?? geo(pl.lat, pl.lon);
    p = V(p.x, 0, p.z);
    const b = w.bounds, inside = !b || (p.x > b.minX && p.x < b.maxX && p.z > b.minZ && p.z < b.maxZ);
    let q = inside ? openPoint(this.ctx, p, 60, clear) : null;
    if (!q || !isOpen(this.ctx, q, 1) || dist2(q, p) > 400) {
      const ds = w.districts ?? [], re = pl.district ? new RegExp(pl.district, 'i') : null;
      const d = (re && ds.find((d) => re.test(d.name) || re.test(d.id))) || ds.filter((d) => level >= d.minLevel && level <= d.maxLevel)[0];
      const c = d?.center ?? (inside ? p : w.startPoint);
      q = openPoint(this.ctx, c, Math.min(200, d?.radius ?? 100), clear);
    }
    return q;
  }
  private pay(level: number, frac: number, id: string, title: string) {
    // a healthy city pays a little better
    const h = this.ctx.game.state.cityHealth ?? 0.8;
    const xp = reward(this.ctx, level, frac * (h > 0.75 ? 1.1 : 1));
    this.ctx.events.emit('challenge:completed', { id, title, xp });
    this.ctx.game.addXp(xp, title);
    return xp;
  }
  private end(a: Activity) { if (a.state === 'won') a.celebrate(); a.dispose((n) => this.linger.push(n)); }
  private stat(k: string) { const s = this.ctx.game.state.stats; if (s) s[k] = (s[k] ?? 0) + 1; }

  private quiet = false; private quietT = 0;
  /** Bridge districts can spill onto low-level shoreline. While the player is at the wreck or an early story
   *  site beside such a spill, hold back ambient spawns, which would arrive dozens of levels too high. */
  private guardAmbient(dt: number) {
    if ((this.quietT -= dt) > 0 || !this.ctx.monsters) return;
    this.quietT = 1;
    const p = this.ctx.player.position;
    const here = (this.site && dist2(p, this.site.coreWorld) < 250) || (this.mainAt && dist2(p, this.mainAt) < 250) || !!this.main || !!this.boss;
    const want = !!here && this.L < 40 && !safeZone(this.ctx, p, this.L, 150, 15);
    if (want && this.ctx.monsters.ambientSpawning) { this.ctx.monsters.ambientSpawning = false; this.quiet = true; }
    else if (!want) this.unquiet();
  }
  private unquiet() {
    if (!this.quiet) return;
    this.quiet = false;
    if (this.ctx.monsters && this.ctx.game.state.phase === 'playing') this.ctx.monsters.ambientSpawning = true;
  }

  private clearWorld() {
    this.unquiet();
    this.clearMain();
    if (this.side) { this.side.act.dispose(); this.side = null; }
    for (const o of this.offers) o.set?.dispose();
    this.offers = [];
    this.dropEvent();
    for (const n of this.linger) n.dispose();
    this.linger = []; this.marks = []; this.cand = null; this.active = null; this.fired = null;
  }

  // ================================================================ story
  private get chapter() { return CHAPTERS[this.save.ch]; }
  private get stepDef(): Step | null { return this.chapter?.steps[this.save.step] ?? null; }
  private clearMain() {
    this.main?.dispose(); this.main = null; this.mainSet?.dispose(); this.mainSet = null;
    this.mainObj = null; this.mainAt = null; this.despawnBoss(); this.gated = false;
  }
  private despawnBoss() {
    if (!this.boss) return;
    const b = this.boss; this.boss = null;
    if (b.alive) {
      if (this.ctx.bosses) safe(() => this.ctx.bosses!.despawn(), undefined);
      else { safe(() => this.ctx.monsters.despawn((b as any).group ?? 'story-boss'), undefined); if (b.alive && this.ctx.entities.all().includes(b)) { b.alive = false; safe(() => this.ctx.entities.remove(b), undefined); b.object?.removeFromParent(); } }
    }
  }

  private planMain() {
    this.clearMain();
    const c = this.chapter;
    if (!c) return;
    const s = this.stepDef, def = s ?? c.boss, id = s ? s.id : c.boss.kind;
    const need = s ? s.level - 1 : c.boss.level - 2;
    if (this.L < need && !this.ctx.params.has('nogate')) {
      this.gated = true;
      this.mainObj = { id: 'story.gate', title: s ? s.title : `Confront ${this.bossName(c.boss)}`, description: `Grow stronger: reach level ${need}. Take on challenges and city emergencies.`, kind: 'main', level: need, progress: this.L, total: need };
      return;
    }
    // the opening fight happens right where the player woke up
    const first = id === '1a' && dist2(this.ctx.player.position, this.ctx.world.startPoint) < 500;
    const pp = this.ctx.player.position, yaw = this.ctx.cam.yaw ?? 0;
    this.mainAt = first ? ringPoint(this.ctx, pp, 45, Math.atan2(-Math.cos(yaw), -Math.sin(yaw)), 3) : this.place(def.at, def.level, s ? 3 : 8);
    this.mainObj = s
      ? { id: 'story.' + s.id, title: s.title, description: first ? 'Help the people on the promenade' : `Go to ${s.at.name}`, position: this.mainAt.clone(), kind: 'main', level: s.level }
      : { id: 'story.' + c.boss.kind, title: this.bossName(c.boss), description: `Confront it at ${c.boss.at.name}`, position: this.mainAt.clone(), kind: 'boss', level: c.boss.level };
    this.mainSet = new Dressing(this.ctx, this.fx);
    this.mainSet.beacon(this.mainAt, s ? 0xffc070 : 0xff4030, s ? 60 : 160, s ? 1.6 : 5);
    if (!s) { this.mainSet.smoke(this.mainAt, 0x2e2a28, 8, 1.5); safe(() => (this.ctx.bosses as any)?.preload?.(c.boss.kind), undefined); }
    if (this.briefed !== id) {
      this.briefed = id;
      if (this.save.step === 0) this.ui.banner(`Chapter ${this.save.ch + 1}`, c.title, c.summary);
      this.say(def.brief, c.boss);
    }
  }

  private tickMain(dt: number) {
    if (this.victoryT > 0) {
      if ((this.victoryT -= dt) <= 0) { this.victoryT = 0; safe(() => this.ctx.audio.setMusic('victory'), undefined); this.ctx.game.setPhase('victory'); }
      return;
    }
    if (this.mainDelay > 0) { if ((this.mainDelay -= dt) <= 0) this.planMain(); return; }
    const c = this.chapter, o = this.mainObj;
    if (!c || !o || this.gated || !this.mainAt) return;
    this.mainSet?.update(dt);
    const d = dist2(this.ctx.player.position, this.mainAt), s = this.stepDef;

    if (s) {
      if (!this.main) {
        if (d > 60) return;
        this.mainSet?.dispose(); this.mainSet = null;
        if (this.side) this.failSide('Abandoned for the main story.');
        // story fights track the player's level upward a little so they never turn trivial
        const level = clamp(this.L, s.level, s.level + 3);
        this.main = createActivity(this, { kind: s.kind, at: this.mainAt, level, family: s.family, count: s.count, scale: s.scale, limit: s.limit, text: s.text, gentle: s.level < 5 });
        this.ctx.events.emit('challenge:started', { id: o.id, title: s.title });
      }
      const a = this.main; a.update(dt); this.sync(o, a);
      if (a.state === 'won') {
        this.main = null; this.end(a);
        this.save.step++; this.city(0.03);
        this.mainObj = null; this.mainAt = null; this.mainDelay = 5;
        // Story pay tracks the intended curve: more when behind, less when ahead,
        // leaving room for side content in each chapter.
        const next = c.steps[this.save.step]?.level ?? c.boss.level - 1;
        const behind = next - (this.L + this.ctx.game.state.xp / Math.max(1, this.ctx.game.state.xpToNext));
        this.pay(this.L, storyPay(behind), o.id, s.title);
        this.say(s.done);
      } else if (a.state === 'lost') this.retryMain(a.reason);
      return;
    }

    // boss
    const B = c.boss;
    if (!this.boss) {
      if (d > B.radius) return;
      if (this.side) this.failSide('Abandoned for the main story.');
      this.dropEvent();
      const e = safe(() => this.ctx.monsters.spawnBoss(this.mainAt!.clone(), B.level, B.kind), null as Entity | null)
        ?? safe(() => this.ctx.monsters.spawnBoss(this.mainAt!.clone(), B.level), null as Entity | null);
      if (!e) { console.warn('[missions] spawnBoss returned nothing for', B.kind); this.mainDelay = 10; this.clearMain(); return; }
      this.boss = e; this.bossHalf = false; this.bossAway = 0;
      this.mainSet?.dispose(); this.mainSet = null;
      o.title = (e as any).title ?? e.name ?? o.title; o.description = `Defeat ${o.title}`;
      this.ctx.events.emit('challenge:started', { id: o.id, title: o.title });
      this.say(B.engage, B, true);
      this.fx.dust(e.position, Math.max(8, e.radius * 2), 24);
      return;
    }
    const e = this.boss;
    if (!e.alive || e.health <= 0) {
      // give a kill event the same frame to land; a boss removed without dying is retried
      if (e.health <= 0) return this.bossDown();
      return this.retryMain('The threat slipped away.');
    }
    o.position!.copy(e.position);
    if (!this.bossHalf && e.health < e.maxHealth * 0.5) { this.bossHalf = true; this.say(B.half, B, true); }
    if (dist2(e.position, this.ctx.player.position) > B.radius + 350) { if ((this.bossAway += dt) > 15) this.retryMain('You abandoned the fight.'); } else this.bossAway = 0;
  }

  private retryMain(reason: string) {
    if (this.mainObj) this.ctx.events.emit('challenge:failed', { id: this.mainObj.id, title: this.mainObj.title });
    if (reason) this.notify(`${reason} Regroup and try again.`, 'warning');
    this.clearMain(); this.mainDelay = 6;
  }

  private bossDown() {
    const c = this.chapter, o = this.mainObj; if (!c || !this.boss) return;
    const B = c.boss, title = o?.title ?? this.bossName(B);
    this.boss = null; this.mainObj = null; this.mainAt = null;
    this.save.ch++; this.save.step = 0; this.city(0.1);
    const final = this.save.ch >= CHAPTERS.length;
    if (final) { this.save.won = true; this.victoryT = 14; this.dropEvent(); } else this.mainDelay = 9;
    this.pay(Math.max(B.level, Math.min(this.L, B.level + 3)), this.L > B.level + 1 ? 0.5 : 1.2, 'story.' + B.kind, title);
    this.say(B.done, B, true);
    this.ctx.events.emitAny('missions:bossDefeated', { kind: B.kind, chapter: this.save.ch });
    if (final) { this.ui.banner(`${title} has fallen`, 'San Francisco stands', 'The outbreak is over.'); setWeather(this.ctx, null, 4); }
    safe(() => this.ctx.game.save(), undefined);
  }

  private sync(o: Objective, a: Activity) {
    o.description = a.desc; o.progress = a.progress; o.total = a.total;
    o.timeLeft = a.timeLeft === undefined ? undefined : Math.max(0, a.timeLeft);
    (o.position ??= V()).copy(a.focus);
  }

  // ================================================================ challenges
  private levelAt(p: Vec3) {
    const d = safe(() => this.ctx.world.districtAt(p.x, p.z), null);
    return Math.round(clamp(d ? clamp(this.L, d.minLevel, Math.max(d.minLevel, d.maxLevel)) : this.L, Math.max(1, this.L - 3), Math.min(60, this.L + 2)));
  }
  private pickKind(pool: ActKind[], avoid: ActKind[] = []): ActKind {
    let c = pool.filter((k) => !avoid.includes(k) && !this.recent.includes(k));
    if (!c.length) c = pool.filter((k) => !avoid.includes(k));
    const k = pick(c.length ? c : pool);
    this.recent.push(k); if (this.recent.length > 3) this.recent.shift();
    return k;
  }
  private spotNear(min: number, max: number): THREE.Vector3 | null {
    const p = this.ctx.player.position, reach = 1 + this.L / 30;
    for (let i = 0; i < 8; i++) {
      const q = ringPoint(this.ctx, p, rand(min, max) * reach, rand(0, 6.28), 3);
      if (!isOpen(this.ctx, q, 1.5)) continue;
      // don't lure players into districts far above the one they stand in
      if (overLevel(this.ctx, q.x, q.z, Math.max(this.L, this.L + overLevel(this.ctx, p.x, p.z, this.L))) > 8) continue;
      if (this.mainAt && dist2(q, this.mainAt) < 120) continue;
      if (this.offers.some((o) => dist2(o.at, q) < 100)) continue;
      return q;
    }
    return null;
  }
  private makeOffer(kind: ActKind, at: THREE.Vector3): Offer {
    const level = this.levelAt(at), { family } = chooseFamily(this.ctx, level);
    const [title, blurb] = titleFor(kind, family, this.where(at), this.ctx);
    const id = `ch.${kind}.${++this.seq}`;
    return { id, kind, title, blurb, at, level, family: family.id, obj: { id, title, description: blurb, position: at.clone(), kind: 'challenge', level } };
  }
  private refreshOffers(force = false) {
    const p = this.ctx.player.position, keepR = 900 * (1 + this.L / 30);
    this.offers = this.offers.filter((o) => { const ok = !force && dist2(o.at, p) < keepR && Math.abs(o.level - this.L) < 5; if (!ok) o.set?.dispose(); return ok; });
    for (let i = this.offers.length; i < 4; i++) {
      const at = this.spotNear(i === 0 ? 90 : 160, 480); if (!at) break;
      const kind = this.offers.some((o) => o.kind === 'race') ? this.pickKind(CHALLENGE_KINDS, ['race', ...this.offers.map((o) => o.kind)]) : 'race';
      this.offers.push(this.makeOffer(kind, at));
    }
  }
  startChallenge(o: Offer) {
    o.set?.dispose(); o.set = undefined;
    this.offers = this.offers.filter((x) => x !== o);
    const act = createActivity(this, { kind: o.kind, at: o.at, level: o.level, family: o.family });
    this.side = { offer: o, act };
    for (const x of this.offers) { x.set?.dispose(); x.set = undefined; }
    this.ctx.events.emit('challenge:started', { id: o.id, title: o.title });
  }
  private failSide(reason: string) {
    if (!this.side) return;
    const { offer, act } = this.side; this.side = null; act.dispose();
    this.ctx.events.emit('challenge:failed', { id: offer.id, title: offer.title });
    if (reason) this.notify(reason, 'warning');
  }
  private tickSide(dt: number) {
    if (this.side) {
      const { offer, act } = this.side; act.update(dt); this.sync(offer.obj, act);
      if (act.state === 'won') {
        this.side = null; this.end(act);
        const n = (this.save.done[offer.kind] = (this.save.done[offer.kind] ?? 0) + 1);
        // the first clear of each type pays extra
        this.pay(act.level, ACT_XP[offer.kind] * act.bonus * (n === 1 ? 1.25 : 1), offer.id, act.reason ? `${offer.title} (${act.reason})` : offer.title);
        this.save.best[offer.kind] = Math.max(this.save.best[offer.kind] ?? 0, act.bonus);
        this.city(offer.kind === 'race' ? 0.005 : 0.025); this.stat('challenges');
        this.logLine(`Challenge: ${offer.title}`);
      } else if (act.state === 'lost') this.failSide(act.reason);
      return;
    }
    if ((this.offerT -= dt) <= 0) { this.offerT = 8; this.refreshOffers(); }
    if (this.main || this.boss) return;
    for (const o of this.offers) {
      const d = dist2(o.at, this.ctx.player.position);
      if (d < 350 && !o.set) {
        o.set = new Dressing(this.ctx, this.fx);
        const col = o.kind === 'race' ? raceStyle(this.ctx).color : 0x70b8ff;
        o.set.beacon(o.at, col, 28, 1.1);
        if (o.kind === 'race') { const dr = o.set.model('drone', o.at.clone().setY(o.at.y + 3), 0.9, 0, col); let t = 0; o.set.tickers.push((dt) => { t += dt; dr.position.y = o.at.y + 3 + Math.sin(t * 2) * 0.25; dr.rotation.y += dt * 0.8; }); }
        else { o.set.model('pylon', o.at, 0.6, 0, col); o.set.flare(o.at.clone().add(V(1.5, 0, 0)), 0x4aa0ff); }
      } else if (d > 450 && o.set) { o.set.dispose(); o.set = undefined; }
      o.set?.update(dt);
      if (d < 200 && d > 12) this.marks.push({ pos: V(o.at.x, o.at.y + 5, o.at.z), label: o.title, color: '#8cc8ff' });
      if (this.interact(o.at, 6, `Start: ${o.title}`, `Lv ${o.level}`)) { this.startChallenge(o); return; }
    }
  }
  private logLine(s: string) { this.save.log.push(s); if (this.save.log.length > 30) this.save.log.shift(); }

  // ================================================================ world events
  spawnEvent(kind?: ActKind, at?: THREE.Vector3) {
    this.dropEvent();
    const p = at ?? this.spotNear(140, 320); if (!p) return null;
    const k = kind ?? this.pickKind(EVENT_KINDS), level = this.levelAt(p);
    const coastal = [0, 2, 4].some((i) => this.ctx.world.isWater(p.x + Math.cos(i) * 150, p.z + Math.sin(i) * 150));
    const { family } = chooseFamily(this.ctx, level, undefined, coastal);
    const [title, blurb] = titleFor(k, family, this.where(p), this.ctx);
    const id = `ev.${k}.${++this.seq}`, set = new Dressing(this.ctx, this.fx);
    set.smoke(p, 0x35312e, 5, 1.6); set.fire(p, 2); set.beacon(p, 0xff6040, 70, 1.8);
    this.event = { id, kind: k, title, at: p, level, family: family.id, ttl: 150, act: null, set, obj: { id, title, description: blurb, position: p.clone(), kind: 'event', level, timeLeft: 150 } };
    this.notify(`Emergency: ${title}`, 'warning');
    sfx(this.ctx, 'amb.siren', { at: p, volume: 0.8 });
    safe(() => this.ctx.city.alarm(p, 80), undefined);
    return this.event;
  }
  private dropEvent() { if (!this.event) return; this.event.act?.dispose(); this.event.set.dispose(); this.event = null; }
  private tickEvent(dt: number) {
    const e = this.event;
    if (!e) {
      if (this.boss || this.victoryT > 0 || this.ctx.params.get('events') === '0') return;
      // emergencies come faster while the story waits on the player's level, and when the city is hurting
      const h = this.ctx.game.state.cityHealth ?? 0.8;
      this.eventT -= dt * (this.main ? 0.35 : 1) * (this.gated ? 1.8 : 1) * (h < 0.4 ? 1.4 : 1);
      if (this.eventT <= 0) { this.eventT = rand(70, 120); this.spawnEvent(); }
      return;
    }
    e.set.update(dt);
    if (!e.act) {
      e.ttl -= dt; e.obj.timeLeft = Math.max(0, e.ttl);
      this.city(-0.0002 * dt);
      if (dist2(e.at, this.ctx.player.position) < 65 && !this.main) {
        e.set.dispose(); e.set = new Dressing(this.ctx, this.fx);
        e.act = createActivity(this, { kind: e.kind, at: e.at, level: e.level, family: e.family, gentle: this.L < 4 });
        this.ctx.events.emit('challenge:started', { id: e.id, title: e.title });
      } else if (e.ttl <= 0) {
        this.city(-0.04); this.notify(`${e.title}: no one came. The city suffers.`, 'warning'); this.dropEvent();
      }
      return;
    }
    const a = e.act; a.update(dt); this.sync(e.obj, a);
    if (a.state === 'won') {
      e.act = null; this.end(a); this.dropEvent();
      this.pay(a.level, ACT_XP[e.kind] * a.bonus * 1.1, e.id, e.title);
      this.city(0.05); this.stat('events'); this.logLine(`Answered: ${e.title}`);
    } else if (a.state === 'lost') {
      this.ctx.events.emit('challenge:failed', { id: e.id, title: e.title });
      this.notify(a.reason, 'warning'); this.city(-0.05); this.dropEvent();
    }
  }

  // ================================================================ events
  private onKilled(t: Entity, src?: Entity) {
    if (!this.running || !t) return;
    if (t === this.boss) return this.bossDown();
    this.main?.onKill(t); this.side?.act.onKill(t); this.event?.act?.onKill(t);
    if (t.team === 'civilian') this.city(-0.003);
    else if (t.team === 'monster' && !t.tags?.has('structure') && !t.tags?.has('summon') && !t.tags?.has('summoned') && src?.team !== 'monster') this.city(t.tags?.has('elite') ? 0.002 : 0.0003);
  }
  private onDeath() {
    if (!this.running) return;
    if (this.main) this.retryMain('');
    else if (this.boss) this.retryMain('');
    this.failSide('');
    if (this.event?.act) { this.ctx.events.emit('challenge:failed', { id: this.event.id, title: this.event.title }); this.city(-0.04); this.dropEvent(); }
    this.ui.setMeter(); this.ui.setPrompt(); this.ui.drawMarks([]);
  }

  // ================================================================ frame
  update(dt: number) {
    const phase = this.ctx.game?.state.phase;
    if (phase === 'paused') { this.ui.root.style.display = 'none'; return; }
    this.ui.root.style.display = '';
    if (dt <= 0) return;
    this.origin?.update(dt);
    if (this.site) {
      const far = dist2(this.site.coreWorld, this.ctx.camera.position);
      this.site.root.visible = far < 2500;
      if (this.running && this.site.beam > 0) this.site.beam = Math.max(0, this.site.beam - dt * 0.02);
      if (far < 2500 || this.origin) this.site.update(dt);
    }
    this.fx.update(dt);
    this.ui.update(dt);
    if (!this.running) return;
    if (phase !== 'playing') { if (phase !== 'dead') { this.ui.drawMarks([]); this.ui.setMeter(); this.ui.setPrompt(); } return; }
    if (!this.loaded) return;

    if (this.weatherT > 0 && (this.weatherT -= dt) <= 0) setWeather(this.ctx, null, 20);
    this.marks = []; this.meterSet = false;
    const v = this.ctx.player.velocity, hs = Math.hypot(v.x, v.z);
    this.fastT = hs > pace.top && hs < 120 ? this.fastT + dt : 0;
    if (this.fastT > 1.5) pace.top = hs;
    // slow recovery toward a floor that rises with story progress; neglect above it decays slowly
    const h = this.ctx.game.state.cityHealth ?? 0.8, rest = 0.45 + this.save.ch * 0.07;
    if (h < rest) this.city(0.0006 * dt); else if (!this.save.won && h > rest + 0.1) this.city(-0.0004 * dt);

    this.tickMain(dt);
    this.guardAmbient(dt);
    this.tickSide(dt);
    this.tickEvent(dt);
    this.resolveInteract(dt);
    if (!this.meterSet) this.ui.setMeter();
    for (const n of this.linger) n.update(dt);
    if (this.linger.length) this.linger = this.linger.filter((n) => !n.gone);

    const list: Objective[] = [];
    const lead = this.side?.offer.obj ?? (this.event?.act ? this.event.obj : null);
    if (lead) list.push(lead);
    if (this.mainObj) list.push(this.mainObj);
    if (this.event && this.event.obj !== lead) list.push(this.event.obj);
    // when the story is gated, point at the nearest way to earn XP
    if (this.gated && !lead && !this.event && this.offers[0]) {
      const p = this.ctx.player.position;
      list.push(this.offers.reduce((a, b) => (dist2(a.at, p) < dist2(b.at, p) ? a : b)).obj);
    }
    this.ctx.game.state.objectives = list;
    if (!this.ui.hosted) for (const o of list) if (o.position) this.marks.push({ pos: V(o.position.x, o.position.y + 4, o.position.z), label: o.title, edge: true, hideNear: 6, color: o.kind === 'boss' || o.kind === 'event' ? '#ff6a50' : o.kind === 'challenge' ? '#8cc8ff' : '#e9b872' });
    this.ui.drawMarks(this.marks);
  }

  // ================================================================ debug
  debug = {
    kinds: ACT_KINDS,
    challenge: (kind: ActKind, d = 30) => { this.failSide(''); const at = ringPoint(this.ctx, this.ctx.player.position, d, undefined, 3); this.startChallenge(this.makeOffer(kind, at)); return this.side!.act; },
    event: (kind?: ActKind, d = 100) => this.spawnEvent(kind, ringPoint(this.ctx, this.ctx.player.position, d)),
    goto: (ch: number, step = 0) => { this.clearMain(); this.save.ch = ch; this.save.step = step; this.save.won = false; this.briefed = ''; this.mainDelay = 0; this.planMain(); },
    complete: () => { const a = this.main ?? this.side?.act ?? this.event?.act; a?.win(); },
    activities: () => [this.main, this.side?.act, this.event?.act].filter(Boolean) as Activity[],
  };

  dispose() { this.reset(); for (const o of this.off) o(); this.fx.dispose(); this.ui.dispose(); }
}

export function createMissions(ctx: GameContext): MissionSystem & GameModule {
  return new Missions(ctx);
}
export type { Missions };
