import * as THREE from 'three';
import type { GameContext, HeroAnim, SoundHandle, Vec3 } from '@/contracts';
import { Person, CIVILIANS } from '../assets';
import { Fx, randDir } from '../fx';
import type { Overlay, Line } from '../overlay';
import { V, clamp, lerp, smooth, ease, rand, pick, yawTo, angleLerp, dist2, sfx, safe, isOpen, damp, clearWalk,  groundAt, openPoint, setWeather } from '../util';
import { ARC, isDry, type OriginSite } from './site';
import { DAY_NIGHT } from '@/render/daytime';

const VOSS = { who: 'Dr. Mara Voss', color: '#8fd0e8' };
const OKAFOR = { who: 'Dr. Ife Okafor', color: '#e9b872' };
const PA = { who: 'Halcyon PA', color: '#ff8a70', radio: true };
const JUNE = { who: 'June (phone)', color: '#c8b6f0', radio: true };

interface Extra { p: Person; home: THREE.Vector3; flee: THREE.Vector3; state: 'watch' | 'work' | 'flee' | 'down' | 'stroll'; speed: number; delay: number; anim: string }
type Shot = (t: number, k: number, pos: THREE.Vector3, look: THREE.Vector3) => number | void;

interface Beat { name: string; dur: number; enter?: () => void; update?: (t: number, dt: number) => boolean | void; shot?: Shot; play?: boolean }

export class OriginSequence {
  private beats: Beat[] = [];
  private i = -1; private t = 0;
  private extras: Extra[] = [];
  private voss!: Extra; private tech!: Extra;
  private camPos = V(); private camLook = V(); private shakeAmt = 0; private fov0: number;
  onEnd: () => void = () => {};
  private release: (() => void) | null = null;
  private saved: { run: number; sprint: number; jump: number; air: number; inv: boolean; ambient: boolean };
  private skipHold = 0; private keySkip = false; private finished = false;
  private cues: { at: number; fn: () => void; fired?: boolean }[] = [];
  private loops: (SoundHandle | null)[] = [];
  private start: THREE.Vector3; private meet: THREE.Vector3; private techAt: THREE.Vector3; private landAt: THREE.Vector3;
  private side = 1;
  private heroPos = V(); private auraLight: ReturnType<Fx['light']> = null; private helped = false; private hold = 0; private idle = 0;
  private clock = 0; private charging = 0; private chargeTarget = 0.1;
  private onKey = (e: KeyboardEvent) => { if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Backspace') this.keySkip = e.type === 'keydown'; };
  private onSkipClick = () => this.skip();

  constructor(private ctx: GameContext, private fx: Fx, private ui: Overlay, private site: OriginSite) {
    const L = ctx.player.locomotion;
    this.saved = { run: L.runSpeed, sprint: L.sprintSpeed, jump: L.jumpSpeed, air: L.airJumps, inv: ctx.player.invulnerable, ambient: ctx.monsters?.ambientSpawning ?? true };
    this.fov0 = (ctx.cam as any).baseFov ?? 60;

    // choose a clear walking lane along the quay
    const depth = this.laneDepth();
    const hub = site.toWorld(0, -depth);
    const reachOf = (sd: number) => { let x = 0; while (x < 40 && clearWalk(ctx, site.toWorld(sd * x, -depth), site.toWorld(sd * (x + 4), -depth), 0.8)) x += 4; return x; };
    const ra = reachOf(1), rb = reachOf(-1);
    this.side = ra >= rb ? 1 : -1;
    const reach = Math.max(ra, rb);
    this.start = reach >= 16 ? site.toWorld(this.side * reach, -depth) : openPoint(ctx, site.toWorld(this.side * 20, -depth - 20), 15);
    this.meet = site.toWorld(this.side * Math.min(1.5, reach), -depth);
    this.techAt = site.toWorld(-this.side * 1.2, -4.5);
    this.landAt = hub.clone();
    for (const back of [6, 4, 2, 0]) { const q = site.toWorld(this.side * 1, -depth - back); if (isOpen(ctx, q, 1.5) && clearWalk(ctx, this.techAt, q)) { this.landAt = q; break; } }
    this.cast(depth);
    this.script();
    this.begin();
  }

  private laneDepth() {
    let best = 10, bn = -1;
    for (const d of [12, 11, 14, 10, 16, 9]) {
      if (!isDry(this.ctx, this.site.toWorld(0, -d), 1)) continue;
      let n = 0; for (let x = -40; x <= 40; x += 8) if (isDry(this.ctx, this.site.toWorld(x, -d), 1)) n++;
      if (n > bn) { bn = n; best = d; }
    }
    return best;
  }

  private W(x: number, y: number, z: number) { const p = this.site.toWorld(x * this.side, z, 0); p.y = this.site.frame.shore.y + y; return p; }

  private extra(key: string, at: THREE.Vector3, anim: string, state: Extra['state'] = 'watch'): Extra {
    const p = new Person(key, anim);
    p.object.position.copy(at);
    const c = this.site.coreWorld;
    p.object.rotation.y = yawTo(c.x - at.x, c.z - at.z) + rand(-0.3, 0.3);
    this.ctx.scene.add(p.object);
    const l = this.site.toLocal(at);
    const flee = this.site.toWorld(l.x * 2.5 + rand(-20, 20), l.z - rand(50, 90));
    this.clampRun(at, flee);
    const e = { p, home: at.clone(), flee, state, speed: rand(4.2, 6), delay: rand(0, 1.5), anim };
    this.extras.push(e); return e;
  }

  /** Shorten a run so extras stop before walls and water. */
  private clampRun(a: Vec3, b: THREE.Vector3) {
    const n = Math.ceil(dist2(a, b) / 4); let ok = 0;
    for (let i = 1; i <= n; i++) { if (!isDry(this.ctx, V(lerp(a.x, b.x, i / n), 0, lerp(a.z, b.z, i / n)), 0.3)) break; ok = i; }
    if (ok < n) b.lerpVectors(a, b, ok / n);
  }

  private cast(depth: number) {
    const s = this.site, n = Math.round(16 * clamp(this.fx.q, 0.5, 1.2));
    safe(() => this.ctx.city.clear?.(s.toWorld(0, -10), 45), undefined);
    this.ctx.events.emitAny('stage:quiet', { point: s.toWorld(0, -10), radius: 70 });
    for (let i = 0; i < n; i++) {
      const x = (i % 2 ? 1 : -1) * rand(5, 20), z = -rand(8.6, Math.max(10, depth - 1.5));
      const at = s.toWorld(x, z);
      if (!isDry(this.ctx, at, 0.4)) continue;
      this.extra(CIVILIANS[i % CIVILIANS.length], at, pick(['idle', 'look', 'photo', 'photo', 'talk', 'phone', 'idle']));
    }
    // strollers along the lane
    for (let i = 0; i < 5; i++) {
      const at = s.toWorld(this.side * rand(15, 60), -depth - rand(2, 6));
      if (!isDry(this.ctx, at, 0.4)) continue;
      const e = this.extra(pick(CIVILIANS), at, 'walk');
      e.state = 'stroll'; e.flee = s.toWorld(this.side * rand(-10, 10), -depth - rand(1, 4)); e.speed = 1.3; this.clampRun(at, e.flee);
    }
    this.voss = this.extra('scientist', s.toWorld(this.side * 1.8, -6.2), 'talk', 'work');
    this.voss.p.object.rotation.y += Math.PI;
    this.tech = this.extra('hazmat', this.techAt, 'work', 'work');
    for (const [k, x, z, an] of [['hazmat', 8, -5, 'work'], ['worker', -10.5, -5.2, 'idle'], ['worker', 13, -5.5, 'look']] as const) { const q = s.toWorld(this.side * x, z); if (isDry(this.ctx, q, 0.4)) this.extra(k, q, an, 'work'); }
  }

  // ---------------------------------------------------------------- control helpers
  private lock() {
    const pl = this.ctx.player;
    pl.controlEnabled = false;
    this.heroPos.copy(pl.position);
    this.release ??= pl.addOverride({ id: 'missions.origin', priority: 10000, update: (_dt, p) => { p.position.copy(this.heroPos); p.velocity.set(0, 0, 0); p.onGround = true; return true; } });
  }
  private unlock() {
    const pl = this.ctx.player;
    this.release?.(); this.release = null;
    pl.avatar.stop();
    pl.controlEnabled = true;
    this.ctx.cam.setCinematic(null);
    this.ctx.camera.fov = this.fov0; this.ctx.camera.updateProjectionMatrix();
  }
  private place(p: Vec3, face?: Vec3) {
    const pl = this.ctx.player;
    this.heroPos.copy(p); pl.teleport(p.clone()); pl.position.copy(p);
    if (face) this.face(face);
  }
  private face(t: Vec3) {
    const pl = this.ctx.player;
    pl.yaw = yawTo(t.x - pl.position.x, t.z - pl.position.z);
    pl.object.rotation.y = pl.yaw;
  }
  private anim(a: HeroAnim, hold = true, duration?: number) { this.ctx.player.avatar.play(a, { hold, duration }); }
  /** Use a richer clip when the hero module has one. */
  private alt(a: string, fallback: HeroAnim): HeroAnim { const l = safe(() => (this.ctx.player.avatar as any).animations?.() as string[] | undefined, undefined); return l?.includes(a) ? a : fallback; }
  private cue(at: number, fn: () => void) { this.cues.push({ at, fn }); }
  private line(at: number, l: Line) { this.cue(at, () => this.ui.say(l, true)); }
  private sound(name: string, volume = 1, at?: Vec3, pitch?: number) { return sfx(this.ctx, name, { volume, at, pitch }); }
  private loop(name: string, volume: number, at?: Vec3) { const h = sfx(this.ctx, name, { volume, at, loop: true }); this.loops.push(h); return h; }
  private stopLoops(f = 0.5) { for (const l of this.loops) l?.stop(f); this.loops = []; }
  private panic() {
    for (const e of this.extras) if (e !== this.tech && e.state !== 'down') {
      if (e.state === 'stroll') { const l = this.site.toLocal(e.p.object.position); e.flee = this.site.toWorld(l.x + this.side * 60, l.z - 60); e.speed = rand(4.5, 6); this.clampRun(e.p.object.position, e.flee); }
      e.state = 'flee';
    }
    safe(() => this.ctx.city.alarm(this.site.coreWorld, 250), undefined);
  }

  // ---------------------------------------------------------------- script
  private script() {
    const { ctx, fx, ui, site } = this;
    const pl = ctx.player, core = site.coreWorld, g = site.frame.gap;
    const B = this.beats;
    const day = !DAY_NIGHT;

    B.push({
      name: 'establish', dur: 7,
      enter: () => {
        ui.fade(1); safe(() => ctx.audio.setMusic('calm'), undefined);
        // With the day/night cycle on, keep the engine's golden hour; only move the clock if a session left it somewhere else.
        const r = ctx.render as GameContext['render'] & { setPreset?: (n: string) => void };
        if (!day && !ctx.params.has('time') && !(r.timeOfDay >= 15.5 && r.timeOfDay <= 21)) safe(() => (r.setPreset ? r.setPreset('golden') : r.setTimeOfDay(18.5)), undefined);
        const mins = Math.round((r.timeOfDay || 18.7) * 60) % 1440, hh = Math.floor(mins / 60);
        const clock = `${((hh + 11) % 12) + 1}:${String(mins % 60).padStart(2, '0')} ${hh < 12 ? 'AM' : 'PM'}`;
        this.place(this.start, this.meet);
        this.sound('amb.shiphorn', 0.5); this.loop('amb.crowd', 0.5, this.meet);
        this.cue(1.2, () => ui.card('San Francisco', 'The Embarcadero', `Tuesday, ${clock}`, 4.6));
        this.line(2.5, { ...JUNE, text: `Tell me you're at the waterfront. Halcyon's switching on that reactor ship ${day ? 'today' : 'tonight'}.` });
      },
      update: (t) => { ui.fade(1 - smooth(0, 1.8, t)); },
      shot: (_t, k, pos, look) => {
        const e = ease(k) * 0.6 + k * 0.4;
        pos.lerpVectors(this.W(62, 16, g + 40), this.W(40, 5, g + 26), e);
        look.lerpVectors(this.W(-8, 6, g - 4), this.W(-4, 7, g - 2), e);
        return 45;
      },
    });

    B.push({
      name: 'walk', dur: 40, play: true,
      enter: () => {
        ui.fade(0);
        this.goal(day ? 'An ordinary afternoon' : 'An ordinary evening', 'Head to the Halcyon demonstration', 'WASD to walk  ·  Shift to jog', this.meet);
        ui.say([{ ...JUNE, text: 'Free clean power for the whole city, apparently. Get close and send me a video.' }]);
        this.line(9, { ...PA, text: 'Ladies and gentlemen, the Lantern ignition begins in one minute. Please remain behind the barrier.' });
      },
      update: (t, dt) => {
        this.mark(this.meet.clone().setY(this.meet.y + 2.2), 'Demonstration');
        const moving = Math.hypot(ctx.input.move.x, ctx.input.move.y) > 0.1;
        this.idle = moving ? 0 : this.idle + dt;
        if (this.idle > 14 || t > 38) { this.place(this.meet, core); return true; }
        return dist2(pl.position, this.meet) < 6;
      },
    });

    B.push({
      name: 'countdown', dur: 11.5,
      enter: () => {
        this.place(this.meet, core);
        this.voss.p.play('talk');
        this.line(0.3, { ...VOSS, text: 'For forty years this city has bought its power from somewhere else.', dur: 3.6 });
        this.line(4, { ...VOSS, text: `${day ? 'Today' : 'Tonight'}, we make our own. Ignite Lantern.`, dur: 3 });
        this.cue(6.5, () => { this.chargeTarget = 0.35; this.sound('power.charge', 1, core, 0.6); this.loop('world.hum', 0.8, core); this.sound('civilian.cheer', 0.6, this.meet); for (const e of this.extras) if (e.state === 'watch' && Math.random() < 0.5) e.p.play('cheer'); });
        this.cue(9.3, () => { this.chargeTarget = 0.5; safe(() => ctx.audio.setMusic('tension'), undefined); this.shakeAmt = 0.3; this.sound('world.sparks', 1, core, 0.8); this.loop('origin.geiger', 0.6); });
        this.line(9.4, { ...OKAFOR, radio: true, text: 'Mara, the flux is climbing past the model. Way past.', dur: 2.4 });
      },
      shot: (t, _k, pos, look) => {
        if (t < 6.5) {
          const v = this.voss.p.object.position, a = t / 6.5;
          const l = site.toLocal(v);
          pos.copy(site.toWorld(l.x - this.side * lerp(1.6, 0.8, a), l.z - lerp(3.4, 2.6, a), v.y + 1.55));
          look.set(v.x, v.y + 1.4, v.z);
          return 40;
        }
        const a = ease((t - 6.5) / 5);
        pos.lerpVectors(this.W(3.5, 1.3, -18), this.W(3, 2.4, -15), a);
        look.lerpVectors(this.W(0, 4, 0), core, 0.5 + a * 0.5);
        return lerp(50, 40, a);
      },
    });

    B.push({
      name: 'failure', dur: 7,
      enter: () => {
        this.chargeTarget = 0.75;
        this.stopLoops(0.4); this.loop('world.alarm', 0.5, core); this.loop('origin.geiger', 0.8); this.sound('origin.meltdown', 0.9);
        setWeather(ctx, { overcast: 0.4, storm: 0.3 }, 6);
        this.line(0.2, { ...PA, text: 'Containment warning. Clear the pier immediately.', dur: 3 });
        this.cue(1.5, () => { site.blowPetal(2); site.blowPetal(5); this.blastFx(0.5); });
        this.cue(2.2, () => { this.panic(); this.sound('civilian.scream', 0.8, this.meet); });
        this.cue(3.6, () => { site.blowPetal(0); this.blastFx(0.6); this.tech.state = 'down'; this.tech.p.play('crouch', 0.2); fx.explosion(site.toWorld(-this.side * 9, -3.5).add(V(0, 1, 0)), 2.2, { floor: this.techAt.y, debris: 8 }); });
        this.line(3.8, { ...OKAFOR, radio: true, text: "My tech is still down there! Somebody get him out!", dur: 3 });
      },
      update: (t) => { this.shakeAmt = Math.max(this.shakeAmt, 0.15 + t * 0.03); },
      shot: (t, k, pos, look) => {
        if (t < 3.6) { const a = t / 3.6; pos.lerpVectors(this.W(-20, 4, g - 17), this.W(-14, 6, g - 15), a); look.copy(core); return 45; }
        const a = (t - 3.6) / 3.4;
        pos.lerpVectors(this.W(3, 1.0, -10.5), this.W(2, 1.2, -9.5), a);
        look.copy(this.techAt).y += 1.0 + k * 0.5;
        return 48;
      },
    });

    B.push({
      name: 'rescue', dur: 22, play: true,
      enter: () => {
        this.chargeTarget = 0.85; this.idle = 0;
        this.goal('Containment failure', 'Reach the trapped technician', 'Get to him before the core blows', this.techAt);
        this.line(6, { ...PA, text: 'Core breach imminent.', dur: 2.5 });
      },
      update: (t, dt) => {
        const left = 20 - t;
        ui.setMeter('Core stability', clamp(1 - t / 20) * 0.6 + 0.05, `${Math.max(0, Math.ceil(left))}s`, '#ff6a50');
        ui.vignette(0.35 + 0.25 * Math.sin(t * 6), 'rgba(120,10,0,.7)');
        this.mark(this.techAt.clone().setY(this.techAt.y + 1.6), 'Technician', '#ff8a70');
        if (Math.random() < dt * 0.8) { ctx.cam.shake(0.25, 0.4); }
        if (dist2(pl.position, this.techAt) < 3.2) {
          ui.setPrompt('Pull him to his feet', 'Hold', this.hold);
          if (ctx.input.down('interact')) this.hold += dt / 0.9; else this.hold = Math.max(0, this.hold - dt);
          if (this.hold >= 1) { this.helped = true; return true; }
        } else ui.setPrompt();
        if (left <= 0) return true;
      },
    });

    B.push({
      name: 'brink', dur: 4.2,
      enter: () => {
        ui.vignette(0);
        ctx.game.state.stats['origin.rescuedTech'] = this.helped ? 1 : 0;
        const spot = this.techAt.clone().addScaledVector(site.frame.along, this.side * 1.3);
        this.place(spot, core);
        if (this.helped) {
          this.anim('interact', false, 1);
          this.tech.state = 'flee'; this.tech.delay = 0.6; this.tech.speed = 5;
          this.tech.flee = site.toWorld(-this.side * 20, -70);
          this.line(0.2, { who: 'Technician', text: "Go! I'm right behind— look out!", dur: 2.4 });
        } else {
          this.tech.state = 'flee'; this.tech.delay = 0; this.tech.speed = 5;
          this.line(0.2, { ...OKAFOR, radio: true, text: "It's going critical. Everyone down!", dur: 2.4 });
        }
        this.chargeTarget = 1; this.sound('power.riser', 1);
        this.cue(1.4, () => this.anim(this.alt('block', 'castForward'), true));
        this.cue(3.5, () => { this.stopLoops(0.1); safe(() => ctx.audio.setMusic('none'), undefined); });
      },
      update: (t) => { this.shakeAmt = 0.2 + t * 0.12; if (t > 3.6) { site.charge = 0.2; } },
      shot: (t, k, pos, look) => {
        // low over-the-shoulder from behind the hero, pushing in
        const h = pl.position, back = V().subVectors(h, core).setY(0).normalize(), rt = V(-back.z, 0, back.x);
        pos.copy(h).addScaledVector(back, lerp(5, 3.4, ease(k))).addScaledVector(rt, 1.1 * this.side); pos.y = h.y + lerp(1.1, 1.6, k);
        look.lerpVectors(h, core, 0.75); look.y -= 1;
        return lerp(55, 46, t / 4.2);
      },
    });

    const from = V();
    B.push({
      name: 'blast', dur: 5.5,
      enter: () => {
        ui.hush();
        from.copy(pl.position);
        site.charge = 1; site.detonate(); site.beam = 0.2;
        this.cue(1.2, () => (site.beam = 1));
        this.charging = this.chargeTarget = 0;
        const fxs = ctx.render.fx;
        fxs.flash(0xd8ffe0, 0.6, 0.5); fxs.shockwave(core, 1, 1.6, 200); fxs.chromatic(0.8, 2); fxs.slowMo(0.4, 1.4);
        this.sound('origin.blast', 1); this.sound('explosion.huge', 0.8, core);
        safe(() => ctx.destruction.impact({ point: site.toWorld(0, -4), radius: 14, power: 20, type: 'radiation' }), undefined);
        safe(() => ctx.destruction.debris(site.toWorld(0, -3), 'concrete', 40, 25), undefined);
        this.shakeAmt = 1.4;
        pl.avatar.stop(); this.anim('hit', false, 0.6);
        this.cue(0.25, () => this.anim('fall', true));
        this.cue(1.95, () => { pl.avatar.stop(); this.anim('dead', true); fx.dust(this.landAt, 2.5, 10); });
        for (const e of this.extras) e.p.object.visible = false;
        ctx.events.emitAny('missions:originBlast', { point: core.clone() });
        site.blast.mesh.position.copy(core);
      },
      update: (t) => {
        const k = clamp(t / 1.2);
        site.blast.mesh.scale.setScalar(lerp(4, 22, 1 - (1 - k) ** 3));
        site.blast.u.uFill.value = 0.55; site.blast.u.uSpeed.value = 2.5;
        site.blast.intensity = 1.4 * (1 - k) ** 2;
        const f = clamp((t - 0.15) / 1.8);
        this.heroPos.lerpVectors(from, this.landAt, 1 - (1 - f) ** 2);
        this.heroPos.y += Math.sin(f * Math.PI) * 1.6;
        if (Math.random() < 0.3 && t < 1.6) fx.arcs.add(core, pl.avatar.socketWorld('chest'), ARC, 0.35, 0.1, 0.12, 2);
        if (t < 1.2 && Math.random() < 0.2) pl.avatar.flash(0x88ffaa, 0.4);
        ui.fade(smooth(4.3, 5.4, t));
      },
      shot: (t, _k, pos, look) => {
        if (t < 2.4) {
          const l = site.toLocal(this.landAt);
          pos.copy(site.toWorld(l.x + this.side * 6, l.z - 6, this.landAt.y + 1.6 + t * 0.3));
          look.lerpVectors(this.heroPos, core, 0.5); look.y += 3;
          return 62;
        }
        const a = (t - 2.4) / 3.1;
        pos.lerpVectors(this.W(80, 5, -22), this.W(90, 9, -26), a);
        look.copy(core); look.y += lerp(6, 26, ease(a));
        return 60;
      },
    });

    B.push({
      name: 'dark', dur: 4.5,
      enter: () => {
        ui.fade(1); site.blast.intensity = 0; site.beam = 0.55;
        this.place(this.landAt, core); pl.avatar.stop(); this.anim('dead', true);
        this.loop('player.heartbeat', 0.8);
        setWeather(ctx, { overcast: 0.45, storm: 0.25, fog: 0.1 }, 0.5);
        this.line(0.8, { ...PA, who: 'Emergency broadcast', text: '…multiple incidents reported across the city. Remain indoors…', dur: 3.4 });
        // pre-warm the smoke column
        fx.clear();
        for (let i = 0; i < 50; i++) { site.update(0.12); fx.update(0.12); }
      },
      shot: (_t, _k, pos, look) => { pos.copy(this.landAt).add(V(0, 3, 3)); look.copy(this.landAt); },
    });

    B.push({
      name: 'wake', dur: 8,
      enter: () => {
        ui.fade(0); ui.eyelids(0);
        ctx.render.fx.desaturate(0.5, 3.5);
        this.loop('fire.burn', 0.7, core); this.loop('world.siren', 0.25);
        safe(() => ctx.audio.setMusic('tension'), undefined);
        this.cue(5.2, () => { const up = this.alt('getUp', ''); pl.avatar.stop('dead'); if (up) this.anim(up, false, 2.6); else this.anim('landHard', false, 2.4); });
        this.line(5, { ...OKAFOR, radio: true, text: "Is anyone on this channel? You were at ground zero. You shouldn't be alive.", dur: 3.4 });
      },
      update: (t) => {
        const o = t < 1.2 ? smooth(0, 1.2, t) * 0.45 : t < 1.7 ? lerp(0.45, 0.05, smooth(1.2, 1.7, t)) : t < 4.5 ? lerp(0.05, 1, smooth(1.7, 3.6, t)) : 1;
        ui.eyelids(o);
        pl.avatar.setVisible(t > 4.5);
      },
      shot: (t, _k, pos, look) => {
        const h = this.landAt, to = V().subVectors(core, h).setY(0).normalize(), rt = V(-to.z, 0, to.x);
        if (t < 4.5) { // first person, lying on the ground
          pos.copy(h); pos.y += 0.35 + Math.sin(t * 1.3) * 0.02;
          look.copy(core).addScaledVector(rt, Math.sin(t * 0.7) * 3); look.y += lerp(-3, 6, smooth(0, 4.5, t));
          return 60;
        }
        const a = (t - 4.5) / 3.5;
        pos.copy(h).addScaledVector(to, lerp(-4.5, -3.6, a)).addScaledVector(rt, 1.6); pos.y = h.y + lerp(0.6, 1.0, a);
        look.lerpVectors(h, core, 0.15); look.y = h.y + 1.8;
        return 50;
      },
    });

    B.push({
      name: 'rise', dur: 8.5,
      enter: () => {
        ui.eyelids(1); pl.avatar.setVisible(true); this.stopLoops(1.5);
        pl.avatar.stop(); this.anim(this.alt('transform', 'powerUp'), false, 7);
        this.sound('origin.awaken', 1);
        pl.avatar.setAura(null, 0x7dffa0, 0.25);
        this.line(0.6, { ...OKAFOR, radio: true, text: 'Whatever was in that core got into the air. It is changing the strays, the things in the bay… and you.', dur: 4 });
        this.cue(3, () => { ctx.render.fx.shockwave(pl.position, 0.6, 1, 20); fx.dust(pl.position, 4, 18); this.sound('radiation.pulse', 0.8, pl.position); this.shakeAmt = 0.5; });
        this.line(4.8, { ...OKAFOR, radio: true, text: "Whatever is waking up inside you… this city is going to need it.", dur: 3.6 });
      },
      update: (t, dt) => {
        const k = smooth(0, 3, t), chest = pl.avatar.socketWorld('chest'), h0 = this.landAt;
        ctx.events.emitAny('hero:charge', { amount: k * 0.3, color: 0x7dffa0 });
        this.auraLight ??= fx.light(chest, 0x70ffa0, 0.3, 8, Infinity);
        this.auraLight?.position.copy(chest).add(V(0, 0.3, 0)).addScaledVector(V().subVectors(core, chest).setY(0).normalize(), 0.8);
        fx.emit(40 * k, dt, () => { const a = rand(0, 6.28), r = rand(0.3, 0.9); fx.sparks.add(V(h0.x + Math.cos(a) * r, h0.y + rand(0, 1.6), h0.z + Math.sin(a) * r), V(-Math.sin(a) * 1.5, rand(0.8, 2), Math.cos(a) * 1.5), new THREE.Color(0.8, 3, 1.3), rand(0.8, 1.6), 0.012, -0.5, 0.5, 0.08); });
        for (const s of ['handL', 'handR'] as const) {
          const hp = pl.avatar.socketWorld(s);
          fx.emit(30 * k, dt, () => fx.sparks.add(hp, randDir().multiplyScalar(1.2).add(V(0, 1, 0)), new THREE.Color(1.2, 4, 1.8), 0.8, 0.015, -1, 1, 0.06));
          if (Math.random() < dt * 8 * k) fx.arcs.add(hp, hp.clone().add(randDir().multiplyScalar(rand(0.4, 1.4))), ARC, 0.06, 0.1, 0.25, 1);
        }
        ui.fade(smooth(7.6, 8.5, t) * 0.85, '#e8fff0');
      },
      shot: (_t, k, pos, look) => {
        const h = this.landAt, base = Math.atan2(core.z - h.z, core.x - h.x);
        // slow orbit behind the hero, keeping the burning wreck in frame
        const a = base + Math.PI * lerp(0.88, 0.62, ease(k)), r = lerp(4.4, 3.0, k);
        pos.set(h.x + Math.cos(a) * r, h.y + lerp(0.8, 1.5, k), h.z + Math.sin(a) * r);
        look.set(h.x, h.y + 1.3, h.z);
        return 45;
      },
    });
  }

  private blastFx(s: number) {
    this.shakeAmt = s * 1.5;
    this.ctx.render.fx.flash(0xcfffdc, s * 0.3, 0.4); this.ctx.render.fx.chromatic(s, 0.6);
    this.sound('explosion.medium', s * 1.5, this.site.coreWorld);
  }

  // ---------------------------------------------------------------- run
  private begin() {
    const { ctx } = this, pl = ctx.player;
    if (ctx.monsters) ctx.monsters.ambientSpawning = false;
    pl.invulnerable = true;
    pl.avatar.setForm('civilian', 0); pl.avatar.setAura(null, 0xffffff, 0);
    const L = pl.locomotion;
    L.runSpeed = Math.min(L.runSpeed, 3.2); L.sprintSpeed = Math.min(L.sprintSpeed, 5.6); L.jumpSpeed = Math.min(L.jumpSpeed, 4.5); L.airJumps = 0;
    addEventListener('keydown', this.onKey); addEventListener('keyup', this.onKey);
    this.ui.skip.addEventListener('click', this.onSkipClick);
    this.charging = 0.1;
    ctx.events.emitAny('missions:origin', { state: 'start' });
    if (ctx.params.has('skipOrigin')) { queueMicrotask(() => this.skip()); return; }
    this.unhook = safe(() => ctx.kit.addModifier({ id: 'missions.origin', priority: 2000, before: (e) => { if (e.move !== 'jump' && e.move !== 'land' && e.move !== 'sprint') e.cancelled = true; } }), () => {});
    this.next();
  }

  private next() {
    this.i++; this.t = 0; this.cues = [];
    const b = this.beats[this.i];
    this.ui.setGoal(); this.ui.setPrompt(); this.ui.setMeter(); this.ui.drawMarks([]);
    if (!b) return this.finish(false);
    const st = this.ctx.game.state;
    if (this.ui.hosted) st.objectives = [];
    if (b.play) {
      this.ui.hideCard();
      this.phase('intro'); this.ctx.input.enabled = true;
      this.unlock(); this.ui.cinematic(false);
      const tgt = b.name === 'walk' ? this.meet : this.techAt, p = this.ctx.player.position;
      this.ctx.cam.yaw = yawTo(tgt.x - p.x, tgt.z - p.z);
    } else {
      this.phase('origin');
      this.lock(); this.ui.cinematic(true); this.ui.hideCard();
      this.ctx.player.avatar.setLocomotion('idle', 0);
      this.ctx.cam.setCinematic(this.camFn);
    }
    b.enter?.();
    this.ctx.events.emitAny('missions:origin', { state: 'beat', beat: b.name });
  }

  private camFn = (_dt: number, cam: THREE.PerspectiveCamera) => this.drive(cam);
  /** 'intro' while the player walks, 'origin' during directed shots. */
  private phase(p: 'intro' | 'origin') {
    const g = this.ctx.game;
    if (g.state.phase !== p && (g.state.phase === 'intro' || g.state.phase === 'origin')) g.setPhase(p);
    this.ctx.player.invulnerable = true;
    if (this.ctx.monsters) this.ctx.monsters.ambientSpawning = false;
  }
  private goal(k: string, h: string, s: string, at: Vec3) {
    if (this.ui.hosted) this.ctx.game.state.objectives = [{ id: 'origin', title: k, description: h, position: at.clone(), kind: 'main' }];
    else this.ui.setGoal(k, h, s);
  }
  private mark(pos: Vec3, label: string, color?: string) { if (!this.ui.hosted) this.ui.drawMarks([{ pos, label, color, edge: true }]); }

  get beat() { return this.beats[this.i]?.name ?? 'done'; }

  private drive(cam: THREE.PerspectiveCamera) {
    const b = this.beats[this.i];
    if (!b?.shot) return;
    const fov = b.shot(this.t, clamp(this.t / b.dur), this.camPos, this.camLook) || 50;
    const w = this.ctx.world;
    const gy = w.isWater(this.camPos.x, this.camPos.z) ? w.seaLevel : groundAt(this.ctx, this.camPos.x, this.camPos.z);
    if (this.camPos.y < gy + 0.3) this.camPos.y = gy + 0.3;
    // pull in front of any building between subject and lens
    const dir = V().subVectors(this.camPos, this.camLook), len = dir.length();
    if (len > 0.5) {
      const hit = safe(() => w.raycast(this.camLook, dir.divideScalar(len), len), null);
      if (hit && hit.dist > 1) this.camPos.copy(this.camLook).addScaledVector(dir, Math.max(1, hit.dist - 0.6));
    }
    cam.position.copy(this.camPos);
    cam.up.set(0, 1, 0);
    cam.lookAt(this.camLook);
    const s = this.shakeAmt * 0.03 + 0.0015, c = this.clock;
    cam.rotateX((Math.sin(c * 31) + Math.sin(c * 17.3) * 0.7 + Math.sin(c * 1.1)) * s * 0.5);
    cam.rotateY((Math.sin(c * 27.1) + Math.sin(c * 13.7) * 0.7 + Math.sin(c * 0.8)) * s * 0.5);
    cam.rotateZ(Math.sin(c * 21) * s * 0.4 + (b.name === 'wake' && this.t < 4.5 ? 0.35 * (1 - smooth(1, 4.5, this.t)) : 0));
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    cam.updateMatrixWorld();
  }

  update(dt: number) {
    if (this.finished || this.i < 0) return;
    this.clock += dt;
    this.skipHold = this.keySkip ? this.skipHold + dt / 0.8 : Math.max(0, this.skipHold - dt * 2);
    this.ui.setSkip(true, this.skipHold);
    if (this.skipHold >= 1) return this.skip();

    const b = this.beats[this.i];
    this.t += dt;
    for (const c of this.cues) if (!c.fired && this.t >= c.at) { c.fired = true; c.fn(); }
    this.shakeAmt = damp(this.shakeAmt, 0, 2.5, dt);
    if (!this.site.wrecked) { this.charging = damp(this.charging, this.chargeTarget, 1.5, dt); this.site.setCharge(this.charging); }
    if (!b.play) this.ctx.player.avatar.setLocomotion('idle', 0);
    this.updateExtras(dt);
    const r = b.update?.(this.t, dt);
    if (r === true || (!b.play && this.t >= b.dur)) this.next();
  }

  private updateExtras(dt: number) {
    for (const e of this.extras) {
      const o = e.p.object;
      if (!o.visible) continue;
      if (e.state === 'flee' || e.state === 'stroll') {
        if (e.state === 'flee' && e.delay > 0) { e.delay -= dt; e.p.play('panic', 0.15); }
        else {
          const d = V().subVectors(e.flee, o.position).setY(0), len = d.length();
          if (len < 1) { if (e.state === 'flee') o.visible = false; else { e.flee = e.home.clone(); e.home.copy(o.position); } }
          else {
            d.divideScalar(len);
            o.position.addScaledVector(d, e.speed * dt);
            o.position.y = damp(o.position.y, groundAt(this.ctx, o.position.x, o.position.z), 10, dt);
            o.rotation.y = angleLerp(o.rotation.y, yawTo(d.x, d.z), 1 - Math.exp(-8 * dt));
            e.p.move(e.speed);
          }
        }
      }
      if (o.position.distanceToSquared(this.ctx.camera.position) < 150 * 150) e.p.update(dt);
    }
  }

  /** Jump ahead to a named beat (debug / capture). */
  goto(name: string) {
    while (!this.finished && this.beat !== name) {
      for (const c of this.cues) if (!c.fired) { c.fired = true; c.fn(); }
      this.next();
    }
  }

  private unhook = () => {};
  skip() { if (!this.finished) this.finish(true); }
  /** Tear down without staging the aftermath (run reset). */
  abort() { if (!this.finished) this.finish(true, true); }

  private finish(skipped: boolean, aborted = false) {
    this.ctx.events.emitAny('stage:quiet', {});
    this.unhook();
    this.finished = true;
    const { ctx, ui, site } = this, pl = ctx.player;
    removeEventListener('keydown', this.onKey); removeEventListener('keyup', this.onKey);
    ui.skip.removeEventListener('click', this.onSkipClick);
    this.stopLoops(0.8);
    for (const e of this.extras) e.p.dispose();
    this.auraLight?.release();
    ctx.events.emitAny('hero:charge', 0);
    site.blast.intensity = 0;
    if (this.ui.hosted) ctx.game.state.objectives = [];
    if (skipped && !aborted) {
      site.setWrecked();
      setWeather(ctx, { overcast: 0.45, storm: 0.25, fog: 0.1 }, 1);
      ctx.game.state.stats['origin.rescuedTech'] ??= 0;
    }
    site.beam = 0.35;
    const L = pl.locomotion;
    L.runSpeed = this.saved.run; L.sprintSpeed = this.saved.sprint; L.jumpSpeed = this.saved.jump; L.airJumps = this.saved.air;
    this.place(this.landAt, site.coreWorld);
    this.unlock();
    pl.avatar.setVisible(true);
    pl.avatar.setAura(null, 0xffffff, 0);
    pl.invulnerable = this.saved.inv;
    ctx.cam.yaw = pl.yaw;
    if (ctx.monsters) ctx.monsters.ambientSpawning = this.saved.ambient;
    ui.reset();
    // brief fade back in, handed to the fx clock so it survives this object
    if (aborted) { setWeather(this.ctx, null, 0.5); this.onEnd(); return; }
    this.fx.run(1.2, (k) => ui.fade((1 - k) * 0.85, skipped ? '#000' : '#e8fff0'), () => ui.fade(0));
    ctx.events.emitAny('missions:origin', { state: 'end', skipped });
    this.onEnd();
  }
}
