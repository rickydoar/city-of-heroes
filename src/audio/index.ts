// Public entry: createAudio(ctx). See dev/audio/NOTES.md.
import type { AudioSystem, GameContext, GameModule, SoundHandle, Vec3 } from '@/contracts';
import { Engine, Bus, P3, Voice } from './engine';
import { Ambience } from './ambience';
import { Director } from './director';
import { DEFS } from './library';
import { resolve, resolveDef } from './match';
import { MusicState, MUSIC_STATES, songSamples } from './music';

export { resolve as resolveSound };

type Opts = { at?: Vec3; volume?: number; pitch?: number; loop?: boolean; duration?: number };

export interface GameAudio extends AudioSystem, GameModule {
  /** Which library sound a name maps to. */
  resolve(name: string): string;
  list(): string[];
  unlock(): void;
  readonly engine: Engine | null;
  readonly director: Director | null;
  readonly ambience: Ambience | null;
}

const CORE = ['ui.', 'melee.', 'step.concrete', 'move.', 'whoosh.', 'impact.', 'player.hurt', 'physical.impact', 'ui.levelup'];
const LATER = ['explosion.small', 'explosion.medium', 'explosion.large', 'destruction.', 'monster.medium.', 'monster.small.', 'flight.loop', 'flight.takeoff', 'player.heartbeat', 'amb.gull', 'amb.horn', 'amb.carpass', 'ui.quest', 'ui.powerup', 'ui.poweroffer'];

/** Handle for a loop requested before audio unlocked. */
class Deferred implements SoundHandle {
  real: Voice | null = null; dead = false;
  constructor(public name: string, public o: Opts) {}
  stop(f?: number) { this.dead = true; this.real?.stop(f); }
  setPosition(p: Vec3) { this.o.at = p; this.real?.setPosition(p); }
  setVolume(v: number) { this.o.volume = v; this.real?.setVolume(v); }
  setPitch(p: number) { this.o.pitch = p; this.real?.setPitch(p); }
}

export function createAudio(ctx: GameContext): GameAudio {
  let ac: AudioContext | null = null;
  let eng: Engine | null = null;
  let dir: Director | null = null;
  let amb: Ambience | null = null;
  const vols: Partial<Record<Bus, number>> = {};
  let music: MusicState | null = null;
  let intensity: number | null = null;
  let deferred: Deferred[] = [];
  const unknown = new Set<string>();
  const offs: (() => void)[] = [];
  let lastTick = performance.now();
  let disposed = false;
  const params = ctx?.params ?? new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
  const muted = params.get('mute') === '1' || params.get('audio') === '0';
  const debug = params.get('audiodebug') === '1';

  const AC: typeof AudioContext | undefined = typeof window !== 'undefined' ? window.AudioContext ?? (window as any).webkitAudioContext : undefined;

  function boot() {
    if (eng || !AC || disposed || muted) return;
    try { ac = new AC({ latencyHint: 'interactive' }); } catch (err) { console.warn('[audio] unavailable', err); return; }
    eng = new Engine(ac);
    const q = ctx?.quality ?? 'high';
    eng.maxVoices = q === 'low' ? 20 : q === 'medium' ? 32 : q === 'ultra' ? 56 : 44;
    eng.reverbOn = q !== 'low';
    for (const [b, v] of Object.entries(vols)) eng.setVolume(b as Bus, v!);
    amb = new Ambience(eng, ctx);
    dir = new Director(eng, ctx, amb);
    if (params.get('autoaudio') === '0') dir.auto = false;
    if (debug) dir.onAuto = (n, ok) => console.log(`[audio] auto ${n}${ok ? '' : ' (suppressed)'}`);
    const names = [...DEFS.keys()];
    const pick = (pre: string[]) => pre.flatMap((p) => names.filter((n) => n.startsWith(p)));
    void eng.bank.loadSamples();
    eng.bank.preload(pick(CORE));
    eng.bank.preload(songSamples(music ?? 'menu'));
    eng.bank.preload(['amb.city', 'amb.bay', 'amb.wind']);
    if (music) dir.setManualMusic(music);
    if (intensity !== null) dir.setManualIntensity(intensity);
    dir.warmOwned();
    eng.bank.preload([...songSamples('explore'), ...songSamples('combat'), 'mus.swell']);
    eng.bank.preload(pick(LATER));
    if (q !== 'low') eng.bank.preload(pick(['melee.', 'step.concrete', 'impact.']), true);
    updateListener();
    for (const d of deferred) if (!d.dead) d.real = start(d.name, d.o);
    deferred = [];
  }

  const GESTURES = ['pointerdown', 'pointerup', 'keydown', 'touchend', 'click'];
  function unlock() {
    boot();
    if (ac && ac.state !== 'running' && ac.state !== 'closed') ac.resume().then(() => { if (ac?.state === 'running') unlisten(); }).catch(() => {});
    else if (ac?.state === 'running') unlisten();
  }
  function unlisten() { for (const g of GESTURES) window.removeEventListener(g, unlock, true); }
  if (AC && !muted) {
    for (const g of GESTURES) window.addEventListener(g, unlock, true);
  }

  function start(name: string, o: Opts = {}): Voice | null {
    if (!eng || !dir) return null;
    const res = resolveDef(name, o.loop === true);
    const match = res.match;
    const { def, layer }: ReturnType<Director['flavor']> = res.match.how === 'exact' && res.def.family ? { def: res.def } : dir.flavor(res.def, o.at);
    if (match.how === 'fallback' && !unknown.has(name)) { unknown.add(name); if (unknown.size < 50) console.info(`[audio] unknown sound "${name}", using ${def.name}`); }
    if (debug) console.log(`[audio] ${name} -> ${def.name} (${match.how})`);
    let { volume, pitch } = o;
    // Scale the player's own power sounds gently with mastery.
    if (def.family && (def.cat === 'cast' || def.cat === 'impact') && volume === undefined) {
      try { const m = ctx.powers?.runtime?.(def.family as any)?.mastery; if (typeof m === 'number') { volume = 0.85 + 0.3 * m; if (pitch === undefined) pitch = 1.04 - 0.1 * m; } } catch { /* ignore */ }
    }
    const v = eng.play(def, { at: o.at, volume, pitch, loop: o.loop, duration: o.duration });
    if (v && layer) eng.play(layer, { at: o.at, volume: (volume ?? 1) * 0.55, pitch });
    dir.noteExplicit(def, o.at, v, res.def.name);
    return v;
  }

  const lp: P3 = { x: 0, y: 0, z: 0 }, fw: P3 = { x: 0, y: 0, z: -1 }, rt: P3 = { x: 1, y: 0, z: 0 };
  function updateListener() {
    const cam = ctx?.camera ?? ctx?.cam?.camera;
    if (!eng || !cam) return;
    const m = cam.matrixWorld?.elements;
    if (m) { rt.x = m[0]; rt.y = m[1]; rt.z = m[2]; fw.x = -m[8]; fw.y = -m[9]; fw.z = -m[10]; lp.x = m[12]; lp.y = m[13]; lp.z = m[14]; }
    else { lp.x = cam.position.x; lp.y = cam.position.y; lp.z = cam.position.z; }
    // Pull the listener toward the player so a distant chase camera doesn't quieten nearby action.
    const p = ctx.player?.position;
    if (p) {
      const dx = p.x - lp.x, dy = p.y + 1.5 - lp.y, dz = p.z - lp.z;
      if (dx * dx + dy * dy + dz * dz < 60 * 60) { lp.x += dx * 0.7; lp.y += dy * 0.7; lp.z += dz * 0.7; }
    }
    eng.setListener(lp, fw, rt);
  }

  function tick(dt: number) {
    if (!eng || !dir || !amb) return;
    lastTick = performance.now();
    try { updateListener(); dir.update(dt); amb.update(dt); eng.update(dt); } catch (err) { if (!tickFailed) { tickFailed = true; console.warn('[audio] update failed', err); } }
  }
  let tickFailed = false;
  // Keeps music and menus alive if the host stops calling update (loading, pause).
  const timer = setInterval(() => { const el = performance.now() - lastTick; if (el > 250) tick(Math.min(0.25, el / 1000)); }, 100);

  const onAny = (k: string, fn: (e: any) => void) => { try { const off = ctx.events?.onAny?.(k, (e: any) => { try { fn(e ?? {}); } catch (err) { console.warn('[audio]', k, err); } }); if (off) offs.push(off); } catch { /* ignore */ } };

  const api: GameAudio = {
    play(name, opts) {
      try {
        if (!name || muted) return null;
        if (!eng) {
          if (opts?.loop && AC && deferred.length < 16) { const d = new Deferred(name, { ...opts }); deferred.push(d); return d; }
          return null;
        }
        // Don't pile up one-shots while the context is suspended.
        if (ac && ac.state !== 'running' && !opts?.loop) return null;
        return start(name, opts ?? {});
      } catch (err) { console.warn('[audio] play failed', name, err); return null; }
    },
    setMusic(state) {
      const s = (MUSIC_STATES.includes(state) ? state : guessMusic(String(state)));
      if (s === null) { music = null; dir?.releaseMusic(); return; }
      music = s; dir?.setManualMusic(s);
    },
    setIntensity(v) { if (!Number.isFinite(v)) return; intensity = v; dir?.setManualIntensity(v); },
    setVolume(bus, v) { vols[bus] = v; eng?.setVolume(bus, v); },
    update() { tick(Math.min(0.1, Math.max(0, (performance.now() - lastTick) / 1000))); },
    dispose() {
      disposed = true; clearInterval(timer);
      if (typeof window !== 'undefined') unlisten();
      offs.forEach((f) => f()); dir?.dispose(); eng?.stopAll(0.05); eng?.bank.dispose();
      ac?.close().catch(() => {}); eng = null; dir = null; amb = null; ac = null;
    },
    resolve: (n) => resolve(n).name,
    list: () => [...DEFS.values()].filter((d) => d.cat !== 'music').map((d) => d.name),
    unlock,
    get engine() { return eng; },
    get director() { return dir; },
    get ambience() { return amb; },
  };

  onAny('audio:play', (e) => (typeof e === 'string' ? api.play(e) : api.play(e.name, e)));
  onAny('audio:music', (e) => api.setMusic(typeof e === 'string' ? e as MusicState : e.state));
  onAny('audio:auto', (e) => { if (!dir) return; if (e.music !== undefined) { dir.autoMusic = !!e.music; if (e.music) dir.releaseMusic(); } if (e.sfx !== undefined) dir.auto = !!e.sfx; if (e.steps !== undefined) dir.autoSteps = !!e.steps; if (e.music === undefined && e.sfx === undefined && e.steps === undefined) dir.releaseMusic(); });
  onAny('audio:intensity', (e) => api.setIntensity(typeof e === 'number' ? e : e.value));
  onAny('audio:volume', (e) => api.setVolume(e.bus ?? 'master', e.value ?? e.volume));
  onAny('audio:weather', (e) => { if (amb) amb.rain = Math.max(0, Math.min(1, e.rain ?? e.storm ?? 0)); });
  onAny('audio:ambience', (e) => { if (!amb) return; if (!e || e.auto || e === 'auto') amb.override = null; else { const src = typeof e === 'string' ? { [e]: 1 } : e; amb.override = {}; for (const [k, v] of Object.entries(src)) amb.override[resolve(k.startsWith('amb') ? k : `amb.${k}`).name] = Number(v); } });
  onAny('audio:stopAll', (e) => eng?.stopAll(e.fade ?? 0.3, (v) => v.def.cat !== 'ambience'));
  onAny('audio:preload', (e) => { const list: string[] = Array.isArray(e) ? e : e.names ?? []; eng?.bank.preload(list.map((n) => resolve(n).name)); });

  // Already had a gesture (e.g. module loaded after a click): start right away. Must follow every declaration boot() touches.
  if (AC && !muted && (navigator as any).userActivation?.hasBeenActive) unlock();

  return api;
}

function guessMusic(s: string): MusicState | null {
  s = s.toLowerCase();
  if (/auto|resume|release|default/.test(s)) return null;
  if (/boss|kaiju/.test(s)) return 'boss';
  if (/combat|battle|fight|action|chase/.test(s)) return 'combat';
  if (/tens|danger|stealth|origin|suspense|alert/.test(s)) return 'tension';
  if (/victor|win|triumph|success/.test(s)) return 'victory';
  if (/calm|peace|ambient|intro|safe/.test(s)) return 'calm';
  if (/menu|title|theme/.test(s)) return 'menu';
  if (/none|stop|off|silence|quiet/.test(s)) return 'none';
  return 'explore';
}
