import * as THREE from 'three';
import type { GameContext, SoundHandle } from '@/contracts';
import { createAudio, resolveSound } from '@/audio';
import { DEFS } from '@/audio/library';
import { MUSIC_STATES } from '@/audio/music';
import { renderCues, encodeWav, REELS, Cue } from './offline';

const $ = (id: string) => document.getElementById(id)!;
const btn = (parent: HTMLElement, text: string, fn: (b: HTMLButtonElement) => void, title = '') => {
  const b = document.createElement('button'); b.textContent = text; b.title = title; b.onclick = () => fn(b); parent.appendChild(b); return b;
};

// ---- stub game context ----
const handlers = new Map<string, Set<(e: any) => void>>();
const events = {
  on(k: string, fn: (e: any) => void) { if (!handlers.has(k)) handlers.set(k, new Set()); handlers.get(k)!.add(fn); return () => handlers.get(k)!.delete(fn); },
  emit(k: string, e?: any) { handlers.get(k)?.forEach((f) => f(e ?? {})); },
  onAny(k: string, fn: any) { return events.on(k, fn); }, emitAny(k: string, e?: any) { events.emit(k, e); },
};
const camera = new THREE.PerspectiveCamera(); camera.position.set(0, 2, 5); camera.updateMatrixWorld();
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const player: any = { id: 1, team: 'player', level: 10, position: V(), velocity: V(), onGround: true, flying: false, health: 100, maxHealth: 100, alive: true, tags: new Set() };
const env = { water: false, park: false };
const monsters: any[] = [];
const mon = (o: any = {}) => ({ id: 2, team: 'monster', level: 10, position: V(8, 0, -12), height: 2, mass: 100, alive: true, health: 50, maxHealth: 50, tags: new Set(), ...o });
const ctx = {
  THREE, camera, quality: 'high', params: new URLSearchParams(location.search), events, player,
  render: { timeOfDay: 17 },
  world: { seaLevel: 0, groundHeight: () => 0, isWater: (x: number) => env.water && x > -20 + player.position.x, surfaceAt: () => (env.park ? 'grass' : 'concrete') },
  entities: { hostiles: () => monsters },
  game: { state: { phase: 'playing' } },
  powers: { owned: () => ['fire'], defs: new Map([['fire', { abilities: [{ id: 'fire.inferno', cooldown: 60 }] }]]), synergies: [{ id: 'syn.meteorDive', powers: ['strength', 'flight'] }], runtime: () => null },
} as unknown as GameContext;

const audio = createAudio(ctx);
ctx.audio = audio;

const logEl = $('log');
const history: { name: string; ok: boolean }[] = [];
function log(s: string, cls = '') { const d = document.createElement('div'); d.textContent = s; d.className = cls; logEl.prepend(d); while (logEl.childNodes.length > 80) logEl.lastChild!.remove(); }

// ---- library ----
const src = V(20, 0, -20);
const loops = new Map<string, SoundHandle>();
function play(name: string, b?: HTMLButtonElement) {
  audio.unlock();
  const at = ($('pos') as HTMLInputElement).checked ? src : undefined;
  const def = DEFS.get(audio.resolve(name));
  if (def?.loop) {
    const h = loops.get(def.name);
    if (h) { h.stop(0.3); loops.delete(def.name); b?.classList.remove('on'); return; }
    const n = audio.play(name, { at, loop: true });
    if (n) { loops.set(def.name, n); b?.classList.add('on'); }
  } else audio.play(name, { at });
  log(`play ${name}${def && def.name !== name ? ' → ' + def.name : ''}`);
}
function buildLib(f = '') {
  const lib = $('lib'); lib.innerHTML = '';
  const groups = new Map<string, string[]>();
  for (const n of audio.list()) { const d = DEFS.get(n)!; if (f && !(n + ' ' + d.desc).toLowerCase().includes(f)) continue; const g = n.split('.')[0]; if (!groups.has(g)) groups.set(g, []); groups.get(g)!.push(n); }
  for (const [g, ns] of groups) {
    const row = document.createElement('div'); row.className = 'grp'; row.innerHTML = `<b>${g}</b>`;
    const box = document.createElement('div'); row.appendChild(box);
    for (const n of ns) { const d = DEFS.get(n)!; btn(box, n.slice(g.length + 1) + (d.loop ? ' ∞' : ''), (b) => play(n, b), d.desc); }
    lib.appendChild(row);
  }
}
buildLib();
($('filter') as HTMLInputElement).oninput = (e) => buildLib((e.target as HTMLInputElement).value.toLowerCase());
$('unlock').onclick = () => audio.unlock();
$('stop').onclick = () => { events.emit('audio:stopAll'); loops.clear(); document.querySelectorAll('#lib .on').forEach((b) => b.classList.remove('on')); };

const q = $('q') as HTMLInputElement;
q.oninput = () => { const m = resolveSound(q.value); $('match').textContent = q.value ? `→ ${m.name} (${m.how})` : ''; };
q.onkeydown = (e) => { if (e.key === 'Enter' && q.value) play(q.value); };

// ---- music, mix, ambience ----
for (const s of ['auto', ...MUSIC_STATES]) btn($('music'), s, () => { audio.unlock(); audio.setMusic(s as any); }).dataset.s = s;
($('int') as HTMLInputElement).oninput = (e) => audio.setIntensity(+(e.target as HTMLInputElement).value);
for (const [bus, v] of [['master', 0.9], ['music', 0.55], ['sfx', 0.9], ['ambience', 0.6]] as const) {
  const l = document.createElement('label'); l.innerHTML = `<span>${bus}</span><input type="range" min="0" max="1.5" step="0.01" value="${v}">`;
  l.querySelector('input')!.oninput = (e) => audio.setVolume(bus, +(e.target as HTMLInputElement).value); $('mix').appendChild(l);
}
const setEnv = (water: boolean, park: boolean, alt: number, tod: number, rain = 0) => {
  audio.unlock(); env.water = water; env.park = park; player.position.y = alt; camera.position.y = alt + 2; camera.updateMatrixWorld();
  (ctx.render as any).timeOfDay = tod; setTimeout(() => events.emit('audio:weather', { rain }), 50);
};
btn($('amb'), 'Downtown', () => setEnv(false, false, 0, 15)); btn($('amb'), 'Waterfront', () => setEnv(true, false, 0, 15));
btn($('amb'), 'Park', () => setEnv(false, true, 0, 12)); btn($('amb'), 'Night', () => setEnv(false, false, 0, 23));
btn($('amb'), 'High sky', () => setEnv(false, false, 250, 15)); btn($('amb'), 'Storm', () => setEnv(false, false, 0, 15, 1));

// ---- events ----
const P = () => V(10, 0, -15);
const EV: Record<string, () => void> = {
  'level up': () => events.emit('level:up', { level: 5 }),
  'level up + explicit': () => { events.emit('level:up', { level: 5 }); audio.play('ui.levelup'); },
  'power chosen': () => events.emit('power:chosen', { powerId: 'lightning' }),
  'quest done': () => { events.emit('challenge:completed', { id: 'a', title: 'A', xp: 100 }); events.emit('notify', { text: 'x', kind: 'reward' }); },
  'soft land': () => events.emit('player:landed', { speed: 10, point: V() }),
  'hero land': () => events.emit('player:landed', { speed: 50, point: V() }),
  'collapse': () => events.emit('world:destroyed', { kind: 'building', point: P(), size: 40, byPlayer: true }),
  'wall break': () => events.emit('world:destroyed', { kind: 'buildingPart', point: P(), size: 6, byPlayer: true }),
  'car boom': () => events.emit('world:destroyed', { kind: 'vehicle', point: P(), size: 4, byPlayer: true }),
  'big impact': () => events.emit('world:impact', { point: P(), radius: 10, power: 50, type: 'physical' }),
  'cast fire': () => events.emit('ability:cast', { abilityId: 'fire.fireball', powerId: 'fire', point: P() }),
  'fire ult': () => events.emit('ability:cast', { abilityId: 'fire.inferno', powerId: 'fire', point: P() }),
  'synergy': () => events.emit('ability:cast', { abilityId: 'syn.meteorDive', powerId: 'synergy', point: P() }),
  'hit x5': () => { for (let i = 0; i < 5; i++) setTimeout(() => events.emit('entity:damaged', { target: mon(), info: { amount: 30, type: 'cold', source: player }, dealt: 30, effectiveness: 1.5 }), i * 200); },
  'kill': () => events.emit('entity:killed', { target: mon({ alive: false }), info: { amount: 10, type: 'fire', source: player } }),
  'hurt': () => events.emit('entity:damaged', { target: player, info: { amount: 10, type: 'physical', source: mon() }, dealt: 10, effectiveness: 1 }),
  'boss': () => { const b = mon({ tags: new Set(['boss']), position: V(0, 0, -80), height: 40 }); monsters.push(b); events.emit('boss:spawned', { entity: b }); },
  'kill boss': () => { const b = monsters.pop(); if (b) { b.alive = false; events.emit('entity:killed', { target: b, info: { amount: 1, type: 'fire', source: player } }); } },
  'walk': () => { player.velocity.set(player.velocity.x ? 0 : 6, 0, 0); },
  'fly': () => { player.flying = !player.flying; player.onGround = !player.flying; player.velocity.set(0, 0, player.flying ? -60 : 0); },
  'stress 200': () => { for (let i = 0; i < 200; i++) setTimeout(() => audio.play(['explosion.medium', 'impact.heavy', 'fire.impact', 'ice.impact', 'monster.roar', 'glass'][i % 6], { at: V(Math.random() * 80 - 40, 0, -Math.random() * 60) }), i * 10); },
};
for (const [k, f] of Object.entries(EV)) btn($('events'), k, () => { audio.unlock(); log(`event ${k}`); f(); });

// ---- field ----
const field = $('field') as HTMLCanvasElement, fg = field.getContext('2d')!;
field.onclick = (e) => { const r = field.getBoundingClientRect(); src.set(((e.clientX - r.left) / r.width - 0.5) * 200, 0, ((e.clientY - r.top) / r.height - 0.5) * 100); ($('pos') as HTMLInputElement).checked = true; for (const h of loops.values()) h.setPosition(src); if (!loops.size) audio.play('impact.heavy', { at: src }); };

const scope = $('scope') as HTMLCanvasElement, sg = scope.getContext('2d')!;
const fdata = new Uint8Array(1024), tdata = new Float32Array(2048);
let hooked = false;
function frame() {
  requestAnimationFrame(frame);
  audio.update!(1 / 60);
  const e = audio.engine;
  fg.fillStyle = '#0a0d12'; fg.fillRect(0, 0, 700, 360);
  fg.strokeStyle = '#1c2330'; for (let r = 10; r <= 100; r += 30) { fg.beginPath(); fg.ellipse(350, 180, r * 3.5, r * 3.6, 0, 0, 7); fg.stroke(); }
  fg.fillStyle = '#fff'; fg.beginPath(); fg.moveTo(350, 168); fg.lineTo(342, 188); fg.lineTo(358, 188); fg.fill();
  const dot = (p: { x: number; z: number }, c: string, r: number) => { fg.fillStyle = c; fg.beginPath(); fg.arc(350 + p.x * 3.5, 180 + p.z * 3.6, r, 0, 7); fg.fill(); };
  dot(src, '#ffb35c55', 12);
  if (!e) return;
  if (!hooked && audio.director) { hooked = true; audio.director.onAuto = (name, ok) => { history.push({ name, ok }); log(`auto ${name}${ok ? '' : ' (suppressed)'}`, ok ? 'a' : 'x'); }; }
  for (const v of e.voices) if (v.pos) dot(v.pos, '#ffb35c', 5);
  e.analyser.getByteFrequencyData(fdata); e.analyser.getFloatTimeDomainData(tdata);
  sg.fillStyle = '#0a0d12'; sg.fillRect(0, 0, 700, 220);
  for (let i = 0; i < 100; i++) { const k = Math.floor(Math.pow(i / 100, 2) * 900) + 1; const h = (fdata[k] / 255) * 220; sg.fillStyle = `hsl(${35 - i * 0.3},90%,${45 + h / 10}%)`; sg.fillRect(i * 7, 220 - h, 6, h); }
  sg.strokeStyle = '#9fd0ff'; sg.beginPath(); for (let i = 0; i < 700; i++) sg.lineTo(i, 110 - tdata[i * 2] * 100); sg.stroke();
  $('status').textContent = `${e.ac.state} · voices ${e.voices.length}/${e.maxVoices} · music ${e.music.state} ${(e.music.intensity).toFixed(2)} · cached ${e.bank.size} (${(e.bank.bytes / 1e6).toFixed(0)}MB, ${e.bank.pending} queued)`;
  $('unlock').style.display = e.ac.state === 'running' ? 'none' : '';
  document.querySelectorAll<HTMLElement>('#music button').forEach((b) => b.classList.toggle('on', b.dataset.s === e.music.state));
}
frame();

async function renderReel(name: string | { dur: number; cues: Cue[] }) {
  const r = typeof name === 'string' ? REELS[name] : name;
  const buf = await renderCues(r.cues, r.dur);
  const bytes = new Uint8Array(encodeWav(buf));
  let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return { wav: btoa(s), cues: r.cues.filter((c) => c.label).map((c) => ({ t: c.t, label: c.label })), dur: r.dur };
}
(window as any).__game = { ctx, audio, events, history, EV, renderReel, setEnv, player };
