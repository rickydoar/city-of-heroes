import * as THREE from 'three';
import { powerScale, type GameModule, type Quality } from '@/contracts';
import { createStage } from './stage';
import { makeStubs } from './stubs';
import { createMissions, type Missions } from '@/missions';
import { preload } from '@/missions/assets';
import { NestView } from '@/missions/nests';
import { FAMILIES, type FamilyId } from '@/missions/families';

const params = new URLSearchParams(location.search);
const quality = (params.get('q') ?? 'medium') as Quality;
const capture = params.has('capture');
if (capture) document.body.classList.add('clean');
const stage = await createStage(quality, capture);
const S = makeStubs({ scene: stage.scene, camera: stage.camera, render: stage.render, quality, params, uiRoot: document.getElementById('ui')! });
const ctx = S.ctx;
const mods: GameModule[] = [];

// `?real` swaps in the real game and UI modules when they are checked out alongside.
const real = import.meta.glob<any>(['/src/game/index.ts', '/src/ui/index.ts', '/dev/game/stub/powers.ts']);
const useReal = params.has('real') && !!real['/src/game/index.ts'];
let game: any = ctx.game, ui: any = null;
if (useReal) {
  const G = await real['/src/game/index.ts'](), P = await real['/dev/game/stub/powers.ts']?.();
  if (!params.has('nolock')) params.set('nolock', '1');
  ctx.powers = G.createPowerSystem(ctx, P ? [P.stubPack()] : []);
  ctx.game = game = G.createGame(ctx);
  mods.push(ctx.powers as any, game);
  S.external = true;
  document.body.classList.add('hosted');
}
const missions = createMissions(ctx) as Missions;
ctx.missions = missions;
if (useReal) { ui = (await real['/src/ui/index.ts']()).createUI(ctx); if (capture) ui.setFixedDt?.(1 / 30); }
await preload();

// simple autopilot for soak tests
const bot = { on: false, cd: 0, speed: 40 };
function drive(dt: number) {
  S.auto.fly = bot.on;
  if (!bot.on) return;
  const p = ctx.player, a = missions.debug.activities()[0] as any;
  const tgt: THREE.Vector3 | undefined = a?.focus ?? missions.mainObj?.position;
  if (ctx.game.state.phase !== 'playing') return;
  p.health = p.maxHealth;
  if ((missions as any).gated) { ctx.game.addXp(ctx.game.state.xpToNext, 'bot'); return; }
  if (!tgt) return;
  const foe = missions.boss ?? a?.nearestMob();
  const goal = foe && a?.spec.kind !== 'recover' && a?.spec.kind !== 'race' && (!a || a.spec.kind !== 'nests') ? foe.position : tgt;
  const d = new THREE.Vector3().subVectors(goal, p.position);
  const L = d.length();
  if (L > 400) p.teleport(goal.clone().add(new THREE.Vector3(20, 0, 0)));
  else if (L > 2.5) p.position.addScaledVector(d, Math.min(1, (Math.max(bot.speed, (a?.style?.speed ?? 0) * 1.2) * dt) / L));
  if ((bot.cd -= dt) <= 0) {
    bot.cd = 0.25;
    for (const e of ctx.entities.hostiles('player', p.position, 14)) ctx.combat.damage(e, { amount: (e.tags.has('boss') ? 400 : 25) * powerScale(ctx.game.state.level), type: 'physical', source: p });
  }
  if (missions['active']) S.press('interact'); else S.release('interact');
}

const step = (raw: number) => {
  const dt = raw * stage.timeScale(); ctx.dt = dt; ctx.time += dt;
  S.update(dt); drive(dt);
  for (const m of mods) m.update?.(dt);
  missions.update(dt);
  S.camera(dt);
  ui?.update(dt);
  stage.update(dt, raw, ctx.player.position);
};
const advance = (s: number, dt = 1 / 20) => { for (let i = 0; i < Math.round(s / dt); i++) step(dt); };

async function begin() {
  if (useReal) { step(0.016); if (ctx.game.state.phase === 'menu') game.newGame(); return; }
  if (params.has('level') || params.has('play') || params.has('chapter')) {
    if (!S.owned.length) S.owned.push('strength');
    ctx.game.setPhase('playing'); missions.start(false); return;
  }
  ctx.game.setPhase('intro');
  await missions.playOrigin();
  ctx.game.choosePower('strength'); ctx.game.setPhase('playing'); missions.start(false);
}

const hud = document.getElementById('hud')!, notes = document.getElementById('notes')!, panel = document.getElementById('panel')!;
const note = (t: string) => { const d = document.createElement('div'); d.textContent = t; notes.prepend(d); setTimeout(() => d.remove(), 5000); };
if (!useReal) {
  ctx.events.on('notify', (e) => note(e.text));
  ctx.events.on('challenge:completed', (e) => note(`✔ ${e.title} +${e.xp} XP`));
  ctx.events.on('challenge:failed', (e) => note(`✘ ${e.title}`));
}
const btn = (t: string, f: () => void) => { const b = document.createElement('button'); b.textContent = t; b.onclick = f; panel.appendChild(b); };
for (const k of missions.debug.kinds) btn(k, () => missions.debug.challenge(k));
btn('event', () => missions.debug.event()); btn('win', () => missions.debug.complete()); btn('bot', () => (bot.on = !bot.on));
btn('tp', () => { const o = ctx.game.state.objectives.find((o) => o.position); if (o) ctx.player.teleport(o.position!.clone().add(new THREE.Vector3(8, 0, 0))); });
btn('+5 lv', () => { for (let i = 0; i < 5; i++) ctx.game.addXp(ctx.game.state.xpToNext, 'debug'); });

(window as any).__game = {
  ctx, S, missions, game, ui, bot, step, advance, THREE, stage, draw: () => stage.draw(),
  get seq() { return missions.origin; }, get site() { return missions.site; },
  nest(id: FamilyId, x: number, z: number) { const n = new NestView(ctx, missions.fx, FAMILIES[id], new THREE.Vector3(x, ctx.world.groundHeight(x, z), z)); missions.fx.tasks.push((dt) => { n.update(dt, true); return true; }); return n; },
};
if (!params.has('idle')) begin();

let last = performance.now(), hudT = 0;
if (!capture) {
  const f = (n: number) => {
    const dt = Math.min(0.05, Math.max(0, (n - last) / 1000)); last = n; step(dt); stage.draw();
    if (!useReal && (hudT -= dt) < 0) {
      hudT = 0.25; const s = ctx.game.state;
      hud.innerHTML = `<div class="o"><b>Lv ${s.level} · ${Math.round(s.xp)}/${s.xpToNext} XP · city ${Math.round(s.cityHealth * 100)}%</b>WASD, drag to look, J attack, F interact</div>` +
        s.objectives.map((o) => `<div class="o ${o.kind}"><b>${o.title}</b>${o.description}${o.total ? ` ${o.progress}/${o.total}` : ''}${o.timeLeft !== undefined ? ` · ${Math.ceil(o.timeLeft)}s` : ''}</div>`).join('');
    }
    requestAnimationFrame(f);
  };
  requestAnimationFrame(f);
}
