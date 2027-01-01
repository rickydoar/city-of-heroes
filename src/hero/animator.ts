import * as THREE from 'three';
import { evalClip, type Clip } from './anim';
import { CI, S, ARM, THIGH, newPose, mixPose, bend, bendTorso, bendLook, type Rig } from './rig';

const LOCO = new Set(['idle', 'walk', 'jog', 'run', 'sprint', 'jump', 'fall', 'fly', 'hover', 'flyFast', 'swim', 'crouch', 'dead', 'guard']);
const GROUND = new Set(['idle', 'walk', 'jog', 'run', 'sprint']);
const AIR = new Set(['jump', 'fall', 'fly', 'hover', 'flyFast', 'swim']);

const ALIAS: Record<string, string> = {
  stand: 'idle', standing: 'idle', breathe: 'idle', wait: 'idle', walking: 'walk', running: 'run', sprinting: 'sprint', superspeed: 'sprint',
  leap: 'jump', superjump: 'jump', jumping: 'jump', falling: 'fall', inair: 'fall', air: 'fall', airborne: 'fall', skydive: 'fall', glide: 'fly',
  landing: 'land', heroland: 'landHard', superheroland: 'landHard', hardland: 'landHard', heavyland: 'landHard', landheavy: 'landHard',
  flying: 'fly', flight: 'fly', float: 'hover', levitate: 'hover', flyidle: 'hover', flyfast: 'flyFast', boost: 'flyFast', supersonic: 'flyFast',
  roll: 'dodge', evade: 'dodge', sidestep: 'dodgeSide', hurt: 'hit', damage: 'hit', flinch: 'hit', stagger: 'hit', hitreact: 'hit', knockback: 'hit',
  die: 'dead', death: 'dead', knocked: 'dead', knockdown: 'dead', ko: 'dead', getup: 'getUp', revive: 'getUp', respawn: 'getUp',
  jab: 'punchAlt', cross: 'punch', punch1: 'punch', punch2: 'punchAlt', punchleft: 'punchAlt', punchl: 'punchAlt', punchright: 'punch', attack: 'punch', melee: 'punch', strike: 'punch',
  kick1: 'kick', kickalt: 'kick2', roundhouse: 'kickRound', spinkick: 'kickSpin', kickspin: 'kickSpin', finisher: 'kickSpin', airattack: 'kickAir', airkick: 'kickAir', sprintattack: 'kickFly', flyingkick: 'kickFly',
  groundslam: 'slam', groundpound: 'slam', smash: 'slam', pound: 'slam', thunderclap: 'clap', shockwave: 'clap',
  cast: 'castOne', shoot: 'castOne', fire: 'castOne', bolt: 'castOne', blast: 'castOne', cast1: 'castOne', cast2: 'castTwo', castboth: 'castTwo', push2: 'castForward',
  nova: 'roar', buff: 'powerUp', chargeup: 'powerUp', powerup: 'powerUp', shout: 'roar', taunt: 'roar', scream: 'roar',
  pickup: 'lift', pick: 'lift', hold: 'carry', holding: 'carry', carrying: 'carry', toss: 'throw', hurl: 'throwHeavy',
  use: 'interact', activate: 'interact', climb: 'mantle', vault: 'mantle', lunge: 'dash', rush: 'dash', blink: 'dash', teleport: 'dash',
  shield: 'block', defend: 'block', parry: 'block', sneak: 'crouch', combat: 'guard', fight: 'guard', stance: 'guard',
};
const RULES: [RegExp, string][] = [
  [/spin.*kick|kick.*spin|tornado|hurricane|finish/, 'kickSpin'], [/(fly|air|jump).*kick|kick.*(fly|air|jump)/, 'kickAir'], [/round/, 'kickRound'], [/kick|knee/, 'kick'],
  [/upper/, 'uppercut'], [/hook|haymaker/, 'hook'], [/punch|jab|fist|melee|attack|strike|combo|swing|slash|elbow/, 'punch'],
  [/land.*(hard|heavy|hero|super|ground)|(hard|heavy|hero|super).*land|crash|meteor|impact/, 'landHard'], [/land/, 'land'],
  [/slam|smash|pound|quake|hammer|crush/, 'slam'], [/stomp|stamp/, 'stomp'], [/clap/, 'clap'],
  [/beam|laser|ray|breath|stream|spray|flamethrower/, 'beam'], [/channel|sustain|loop|hold|aura|drain|focus|meditat|telekin|control|levitat/, 'channel'],
  [/dead|death|die|dying|ko$/, 'dead'], [/getup|rise|revive|respawn|recover/, 'getUp'], [/hit|hurt|damage|pain|flinch|stagger|stun|recoil|knock/, 'hit'],
  [/dodge|roll|evade|avoid|flip/, 'dodge'], [/dash|blink|teleport|lunge|rush|charge|zip|tackle|ram/, 'dash'],
  [/fly.*(fast|boost|super)|(fast|boost|super|mach).*fl/, 'flyFast'], [/hover|float/, 'hover'], [/fly|flight|glide|soar|dive/, 'fly'],
  [/swim|tread/, 'swim'], [/jump|leap|vault|hop/, 'jump'], [/fall|drop|air/, 'fall'], [/mantle|climb|ledge|pull.?up/, 'mantle'],
  [/throw|toss|hurl|lob|pitch/, 'throw'], [/carry|held/, 'carry'], [/lift|pick|heave|raise|rip|tear/, 'lift'], [/grab|catch|grapple|seize/, 'grab'],
  [/roar|shout|scream|yell|taunt|warcry|nova|burst|explo|erupt|release/, 'roar'], [/power|buff|transform|rage|empower|charg|ultimate|awaken|flex/, 'powerUp'],
  [/block|guard|shield|defend|parry|barrier|wall|brace/, 'block'],
  [/(cast|summon|call).*(up|sky|storm|rain)|(up|sky|storm|rain|summon)/, 'castUp'], [/ground|earth|spike|root|trap|quake|fissure|down/, 'castGround'],
  [/two|both|dual|wave|cone|push|repulse|gust/, 'castTwo'], [/forward|thrust/, 'castForward'], [/cast|shoot|fire|bolt|blast|orb|spell|magic|zap|proj|missile|launch/, 'castOne'],
  [/interact|use|open|press|touch|reach|button/, 'interact'], [/sprint|fast|speed/, 'sprint'], [/run|jog/, 'run'], [/walk|move|strafe/, 'walk'], [/crouch|sneak|stealth/, 'crouch'], [/idle|stand/, 'idle'],
];

export function resolveAnim(name: string, clips: Record<string, Clip>, fallback: string): string {
  if (clips[name]) return name;
  const k = String(name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const c in clips) if (c.toLowerCase() === k) return c;
  if (ALIAS[k] && clips[ALIAS[k]]) return ALIAS[k];
  for (const [re, c] of RULES) if (re.test(k) && clips[c]) return c;
  return fallback;
}

const VARIANTS: Record<string, string[]> = {
  punch: ['punch', 'hook', 'punch3', 'punch4'], kick: ['kickRound', 'kick', 'kickSide', 'kick2'], kickSpin: ['kickSpin', 'kickTornado'], hit: ['hit', 'hit2'], throw: ['throw', 'throw2'],
};

interface Action { clip: Clip; req: string; t: number; rate: number; pre?: number; hold: boolean; w: number; out: boolean; hitDone: boolean; lower: number; fromLoco?: boolean; endAt?: number; air?: boolean; airT?: number; age?: number }
export interface HeldInfo { pos: THREE.Vector3; radius: number; mass: number; entity?: boolean; far?: boolean }
const MELEE = /^(punch|hook|uppercut|kick|slam|stomp|clap|chop)/;

const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
const sstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Animator {
  loco = 'idle'; locoT = 0; speed = 0; targetSpeed = 0;
  hero = false;
  combat = 0;
  onHit?: (c: Clip) => void;
  onStep?: (side: number, speed: number) => void;
  held: HeldInfo | null = null;
  /** Model-space lean inputs. */
  turn = 0; climb = 0;
  /** Model-space horizontal velocity (x right, z back). */
  readonly vel = new THREE.Vector3();
  /** The controller is sprinting, when known. */
  sprinting: boolean | undefined;
  readonly out = newPose();
  private base = newPose(); private prev = newPose(); private tmp = newPose(); private tmp2 = newPose();
  private act = newPose(); private actPrev = newPose(); private actOut = newPose();
  private fade = 1; private fadeDur = 0.2;
  private jumpOver = false;
  /** Height of the water surface above the root while swimming. */
  swimDepth = 0.25;
  private phase = 0; private moveW = 0; private guardW = 0;
  private action: Action | null = null;
  private queued: Action | null = null;
  private xfade = 1; private prevLower = 1; private prevW = 0;
  private counts: Record<string, number> = {};
  private lastPlay: Record<string, number> = {};
  private time = 0;
  private carryW = 0; private carryHigh = false;
  private lean = 0; private pitch = 0;
  private cache = new Map<string, string>();
  private gaits: Clip[];

  constructor(readonly rig: Rig, readonly clips: Record<string, Clip>) {
    this.gaits = ['walk', 'jog', 'run', 'sprint'].map((n) => clips[n]);
    evalClip(clips.idle, 0, this.out); this.base.set(this.out);
  }

  resolve(name: string, fallback: string) {
    const key = fallback + '|' + name;
    let r = this.cache.get(key);
    if (!r) { r = resolveAnim(name, this.clips, fallback); this.cache.set(key, r); }
    return r;
  }

  get current() { return this.action && !this.action.out ? this.action.clip.name : null; }
  /** Seconds the current explicitly held action has run, or -1. */
  get heldFor() { const a = this.action; return a && a.hold && !a.out && !a.fromLoco && !a.clip.carry && a.clip.name !== 'dead' ? a.t / a.rate : -1; }
  get rate() { return this.action?.rate ?? 1; }
  /** Seconds until the current action's impact. */
  get hitIn() { const a = this.action; return a && a.clip.hit !== undefined ? Math.max(0, (a.clip.hit * a.clip.dur - a.t) / (a.pre ?? a.rate)) : 0; }
  get requested() { return this.action?.req ?? null; }
  get requestedDur() { return this.action ? this.action.clip.dur / this.action.rate : 0; }
  get airborne() { return AIR.has(this.loco); }

  setLocomotion(name: string, speed: number) {
    let n = this.resolve(name, speed > 0.5 ? 'run' : 'idle');
    this.targetSpeed = Math.max(0, speed || 0);
    if (!LOCO.has(n)) {
      // an action passed as locomotion: keep it running while requested
      if (this.action?.req !== name) this.play(name, { hold: true });
      if (this.action) this.action.fromLoco = true;
      return;
    }
    if (this.action?.fromLoco) this.stop();
    if (n === this.loco) return;
    if (!(GROUND.has(n) && GROUND.has(this.loco))) {
      this.prev.set(this.base); this.fade = 0;
      this.fadeDur = n === 'jump' ? 0.12 : AIR.has(n) && AIR.has(this.loco) ? 0.35 : n === 'dead' ? 0.15 : 0.2;
      if (this.loco === 'dead') this.play('getUp');
      this.locoT = 0;
    }
    this.loco = n; this.jumpOver = false;
  }

  play(name: string, o: { duration?: number; hold?: boolean; speed?: number } = {}) {
    let n = this.resolve(name, 'castOne');
    const heavy = !!this.held && (this.held.mass > 150 || this.held.radius > 0.9 || !!this.held.entity);
    if (n === 'lift' && this.isFar()) n = 'castOne';
    else if (n === 'lift' && heavy) n = 'liftHeavy';
    if (n === 'carry' && this.isHigh()) n = 'carryHigh';
    else if (n === 'carry' && this.isFar()) n = 'carryFar';
    const released = n === 'throw' && !this.held && this.wasHeld > this.time;
    if (released && this.wasFar) n = 'castOne';
    else if (n === 'throw' && (heavy || this.carryHigh || this.wasHeavy > this.time)) n = 'throwHeavy';
    if (n === 'kick' && this.airborne) n = 'kickAir';
    else if (n === 'kick' && (this.sprinting ?? this.loco === 'sprint') && this.targetSpeed > 7) n = 'kickFly';
    if (n === 'dodge' && this.airborne) n = 'dash';
    const cur = this.action && !this.action.out ? this.action : null;
    // flinches and landings never interrupt a held action or a strike in progress
    if (cur && (n === 'hit' || n === 'land') && (cur.hold || (cur.clip.limb && !cur.hitDone && cur.clip.hit !== undefined) || cur.clip.carry)) return;
    if (cur?.clip.name === 'dead' && n !== 'dead' && n !== 'getUp' && this.loco === 'dead') return;
    const vars = VARIANTS[n];
    if (vars && name === n) {
      const recent = this.time - (this.lastPlay[n] ?? -9) < 2.5;
      const i = recent || n === 'hit' ? ((this.counts[n] ?? 0) + 1) % vars.length : 0;
      this.counts[n] = i; this.lastPlay[n] = this.time; n = vars[i];
    }
    if (n === 'idle' || GROUND.has(n)) { this.stop(); return; }
    const clip = n === 'carryFar' ? this.carryClip('channel') : this.clips[n];
    const hold = o.hold ?? (!!clip.hold && !(o.duration && !clip.carry && n !== 'dead'));
    if (hold && cur && cur.clip === clip && cur.hold) return;
    let rate = o.speed ?? 1, t = 0, pre: number | undefined;
    const timed = !!o.duration && o.duration > 0 && !clip.loop && !hold;
    // an explicit duration already includes any speed scaling
    if (timed) rate = THREE.MathUtils.clamp(clip.dur / o.duration!, 0.6, 3 * Math.max(1, rate));
    if (clip.hit !== undefined && !hold && !clip.loop) {
      const hitT = clip.hit * clip.dur;
      if (released) t = Math.max(0, hitT - 0.06 * rate); // the object has already left the hands
      else if (timed && MELEE.test(n)) {
        // controllers resolve melee about a quarter of the way through the swing
        const want = o.duration! * 0.28, sp = Math.max(1, o.speed ?? 1);
        pre = THREE.MathUtils.clamp(hitT / want, rate, 5 * sp);
        t = Math.max(0, hitT - want * pre) * 0.8;
        // let the follow-through outlast very short swings so the pose reads; the next strike cuts it
        const tail = clip.strike ? Math.max(o.duration! - want, 0.36 / sp) : o.duration! - want;
        rate = THREE.MathUtils.clamp((clip.dur - hitT) / tail, 0.6, 3 * sp);
      } else if (/^cast(One|Two|Forward)/.test(n)) pre = Math.max(rate, hitT / 0.12); // projectiles spawn on activation
    }
    const a: Action = { clip, req: name, t, rate, pre, hold, w: 0, out: false, hitDone: false, lower: 1 };
    if (n === 'slam' && this.airborne && timed) a.air = true;
    if (!hold && clip.loop) a.endAt = o.duration ?? Math.max(clip.dur, 1);
    else if (!hold && clip.hold && o.duration) a.endAt = o.duration * rate;
    // let a pickup finish before settling into the carry loop
    if (clip.carry && hold && cur && cur.clip.carry && !cur.hold && cur.t < cur.clip.dur * 0.7) { this.queued = a; return; }
    // resume carrying after an interruption
    const resume = this.held && !clip.carry && !hold && n !== 'dead' && !n.startsWith('throw') ? (this.queued ?? (cur?.clip.carry && cur.hold ? cur : null)) : null;
    this.queued = resume ? { ...resume, w: 0, out: false } : null;
    this.start(a);
    if (clip.limb && clip.fist === 1) this.combat = 4;
  }
  private wasHeavy = 0; private wasHeld = 0; private wasFar = false;
  private isHigh() { const h = this.held; return !!h && (h.pos.y > 1.75 || h.mass > 150 || h.radius > 0.9 || !!h.entity) && !this.isFar(); }
  private farClip?: Clip;
  private carryClip(n: string) { return n === 'channel' ? (this.farClip ??= { ...this.clips.channel, name: 'carryFar', carry: true, mask: 'upper' }) : this.clips[n]; }
  private isFar() { const h = this.held; return !!h && (h.far ?? Math.hypot(h.pos.x, h.pos.z) - h.radius > 2.2); }

  private start(a: Action) {
    if (this.action) { this.actPrev.set(this.actOut); this.prevW = this.action.w; this.prevLower = this.action.lower; this.xfade = 0; a.w = this.action.w; }
    else { this.xfade = 1; this.prevW = 0; }
    a.lower = this.lowerFor(a.clip);
    this.action = a;
  }
  private lowerFor(c: Clip) {
    if (c.mask === 'upper') return 0;
    if (this.airborne) return c.name === 'dead' || c.name === 'kickAir' || c.name === 'slam' || c.name === 'dash' || c.name === 'mantle' ? 1 : 0;
    if (c.mask === 'full') return 1;
    if (c.strike && (this.action?.clip !== c || (this.action.age ?? 0) < 0.3)) return 1;
    return 1 - sstep(0.8, 2.5, this.speed);
  }

  stop(name?: string) {
    const match = (a: Action | null) => !!a && (!name || a.req === name || a.clip.name === name || a.clip.name === this.resolve(name, ''));
    if (match(this.queued)) this.queued = null;
    if (match(this.action)) this.action!.out = true;
    if (!name) this.queued = null;
  }

  private sampleLoco(dt: number) {
    const C = this.clips, p = this.base;
    this.speed = damp(this.speed, this.targetSpeed, 10, dt);
    if (GROUND.has(this.loco)) {
      let sp = this.speed;
      // trust the named gait if the controller reports no speed
      if (this.loco !== 'idle' && this.targetSpeed < 0.05) sp = C[this.loco].speed ?? 3;
      const moving = this.loco === 'idle' && this.targetSpeed < 1 ? 0 : sstep(0.1, 0.9, sp);
      this.moveW = damp(this.moveW, moving, 12, dt);
      this.guardW = damp(this.guardW, this.combat > 0 ? 1 : 0, this.combat > 0 ? 10 : 3, dt);
      evalClip(this.hero ? C.idleHero : C.idle, this.time, p);
      if (this.guardW > 0.01) mixPose(p, p, evalClip(C.guard, this.time, this.tmp), this.guardW);
      if (this.moveW > 0.005) {
        const G = this.gaits;
        // nominal speeds are stretched so game running speeds map onto believable gaits
        const nom = this.loco === 'sprint' ? [1.6, 3.2, 5.5, 8] : [1.6, 3.4, 6, 11];
        let i = 0; while (i < G.length - 2 && sp > nom[i + 1]) i++;
        const k = sstep(nom[i], nom[i + 1], sp);
        const A = G[i], B = G[i + 1];
        const stride = THREE.MathUtils.lerp(A.speed! * A.dur, B.speed! * B.dur, k);
        const nat = THREE.MathUtils.lerp(1 / A.dur, 1 / B.dur, k);
        const cad = THREE.MathUtils.clamp(sp / stride, nat * 0.7, nat * (sp > 12 ? 2.6 : 1.7));
        const before = this.phase;
        this.phase = (this.phase + cad * dt) % 1;
        if (this.moveW > 0.5) { if (this.phase < before) this.onStep?.(0, sp); else if (before < 0.5 && this.phase >= 0.5) this.onStep?.(1, sp); }
        evalClip(A, this.phase * A.dur, this.tmp);
        if (k > 0.01) mixPose(this.tmp, this.tmp, evalClip(B, this.phase * B.dur, this.tmp2), k);
        const over = sstep(9, 30, sp);
        if (over > 0) { bend(this.tmp, CI.hips, 14 * over); bendLook(this.tmp, -12 * over); }
        mixPose(p, p, this.tmp, this.moveW);
      }
    } else {
      this.moveW = 0;
      let c = C[this.loco];
      if (this.loco === 'jump' && this.locoT > c.dur + 0.25) {
        if (!this.jumpOver) { this.jumpOver = true; this.prev.set(this.base); this.fade = 0; this.fadeDur = 0.35; }
        c = C.fall;
      }
      if (this.loco === 'fly' || this.loco === 'hover' || this.loco === 'flyFast') {
        // continuous blend across flight speeds
        const sp = this.loco === 'flyFast' ? Math.max(this.speed, 45) : this.loco === 'hover' ? Math.min(this.speed, 4) : this.targetSpeed < 0.05 ? 15 : this.speed;
        const f = sstep(3, 14, sp), ff = sstep(28, 45, sp);
        evalClip(C.hover, this.time, p);
        if (f > 0) mixPose(p, p, evalClip(C.fly, this.time, this.tmp), f);
        if (ff > 0) mixPose(p, p, evalClip(C.flyFast, this.time, this.tmp), ff);
        this.pitch = damp(this.pitch, THREE.MathUtils.clamp(this.climb, -1, 1) * f, 4, dt);
        bend(p, CI.hips, -this.pitch * 50);
      } else evalClip(c, this.loco === 'swim' || this.loco === 'guard' || this.loco === 'crouch' ? this.time * (this.loco === 'swim' ? 0.6 + Math.min(this.speed, 4) * 0.3 : 1) : this.locoT, p);
      if (this.loco === 'swim') p[S.py] += this.swimDepth - 1.0;
    }
    this.lean = damp(this.lean, THREE.MathUtils.clamp(this.turn, -4, 4), 6, dt);
    const lk = this.airborne ? 9 : Math.min(this.speed, 12) * 0.35;
    if (this.loco !== 'dead') {
      if (this.airborne) bend(p, CI.hips, 0, 0, this.lean * lk);
      else { bendTorso(p, 0, this.lean * 3, this.lean * lk); bendLook(p, 0, this.lean * 5); }
    }
    if (this.fade < 1) {
      this.fade = Math.min(1, this.fade + dt / this.fadeDur);
      mixPose(p, this.prev, p, this.fade * this.fade * (3 - 2 * this.fade));
    }
  }

  update(dt: number) {
    this.time += dt; this.locoT += dt; this.combat -= dt;
    if (this.held) { this.wasHeld = this.time + 0.3; this.wasFar = this.isFar(); }
    if (this.held && this.isHigh()) this.wasHeavy = this.time + 0.5;
    if (!this.held && this.queued && this.action && !this.action.clip.carry) this.queued = null;
    this.sampleLoco(dt);
    const p = this.out; p.set(this.base);

    let carry = 0;
    const a = this.action;
    if (a) {
      if (a.clip.name === 'dodge' && a.t === 0 && this.vel.z > 3 && this.vel.z > Math.abs(this.vel.x)) a.clip = this.clips.dodgeSide;
      const c = a.clip;
      if (a.air && !this.airborne) a.air = false;
      a.t += dt * (a.pre && !a.hitDone ? a.pre : a.rate);
      a.age = (a.age ?? 0) + dt;
      if (a.air) { a.t = Math.min(a.t, 0.34 * c.dur); if ((a.airT = (a.airT ?? 0) + dt) > 3) a.air = false; }
      const stopAt = a.hold && !c.loop ? (c.holdAt ?? (c.hit !== undefined ? Math.min(1, c.hit + 0.2) : 1)) * c.dur : Infinity;
      const t = Math.min(a.t, stopAt);
      if (!a.hitDone && c.hit !== undefined && t >= c.hit * c.dur) { a.hitDone = true; this.onHit?.(c); }
      const fo = c.fadeOut ?? 0.2;
      if (!a.hold && !a.out) {
        const end = a.endAt ?? c.dur;
        if (this.queued) { if (t >= Math.min(end * (c.carry ? 0.8 : 0.9), end - fo * a.rate)) { const q = this.queued; this.queued = null; this.start(q); } }
        else if (t >= end - fo * a.rate) a.out = true;
      }
      if (a.out) a.w -= dt / fo; else a.w = Math.min(1, a.w + dt / (c.fadeIn ?? 0.12));
      a.lower = damp(a.lower, this.lowerFor(c), 10, dt);
      evalClip(c, c.loop ? t : Math.min(t, c.dur), this.act);
      if (this.xfade < 1) { this.xfade = Math.min(1, this.xfade + dt / (c.strike ? 0.06 : Math.max(0.08, c.fadeIn ?? 0.12))); mixPose(this.actOut, this.actPrev, this.act, sstep(0, 1, this.xfade)); }
      else this.actOut.set(this.act);
      if (a.w <= 0 && a.out) this.action = null;
      else {
        const w = sstep(0, 1, a.w);
        mixPose(p, p, this.actOut, w, a.lower);
        if (c.carry) carry = w * (c.hold ? 1 : sstep((c.hit ?? 0.3) - 0.15, (c.hit ?? 0.3) + 0.1, t / c.dur));
      }
    }
    // carrying: adapt to where the controller actually holds the object
    if (a && !a.out && a.clip.hold && a.clip.carry && this.held && this.action === a) {
      const high = this.isHigh();
      const want = this.isFar() ? 'channel' : high ? 'carryHigh' : 'carry';
      if ((want === 'channel' ? 'carryFar' : want) !== a.clip.name) this.start({ ...a, clip: this.carryClip(want), t: 0 });
      this.carryHigh = high;
    } else if (!this.held && this.wasHeavy < this.time) this.carryHigh = false;
    this.carryW = damp(this.carryW, this.held ? carry : 0, 14, dt);
    if (this.carryW > 0.01 && this.held) {
      const heavy = sstep(20, 400, this.held.mass);
      if (!this.carryHigh) bendTorso(p, -6 * heavy * this.carryW);
      else { p[S.py] -= 0.06 * this.carryW * (1 - this.moveW); }
    }
    this.rig.solve(p, this.carryW > 0.01 ? this.reach : this.ground);
  }

  private reach = (rig: Rig) => {
    const h = this.held ?? this.lastHeld; if (!h) return;
    this.lastHeld = h;
    const chest = rig.wp[CI.upper];
    _c.copy(h.pos);
    const far = _c.distanceTo(chest) - h.radius;
    if (far > 1.6 || h.far) return; // held at range (telekinesis): keep the authored pose
    const w = this.carryW * (1 - sstep(1.1, 1.6, far));
    const r = THREE.MathUtils.clamp(h.radius, 0.12, 0.6);
    for (let s = 0; s < 2; s++) {
      const sd = s ? 1 : -1;
      if (this.carryHigh) _g.set(chest.x + sd * Math.min(0.32, r), Math.max(_c.y - h.radius * 0.8, chest.y + 0.35), THREE.MathUtils.clamp(_c.z, chest.z - 0.3, chest.z + 0.1));
      else _g.set(_c.x + sd * Math.min(r, 0.4) * 0.95, _c.y - r * 0.2, _c.z + r * 0.2);
      _pole.set(sd, -1, 0.4);
      rig.ik(ARM[s], _g, _pole, w);
    }
  };
  private lastHeld: HeldInfo | null = null;

  /** Keep feet from sinking through the floor. */
  private ground = (rig: Rig) => {
    if (this.airborne || this.loco === 'dead') return;
    for (let s = 0; s < 2; s++) {
      const f = rig.wp[THIGH[s] + 2];
      if (f.y < rig.ankle * 0.8) {
        _q.copy(rig.wq[THIGH[s] + 2]);
        _g.set(f.x, rig.ankle * 0.8, f.z);
        rig.ik(THIGH[s], _g, null, 1); rig.orient(THIGH[s] + 2, _q);
      }
    }
  };
}
const _c = new THREE.Vector3(), _g = new THREE.Vector3(), _pole = new THREE.Vector3(), _q = new THREE.Quaternion();
