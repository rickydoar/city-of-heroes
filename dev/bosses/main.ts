import * as THREE from 'three';
import type { Quality } from '@/contracts';
import { createBosses, ROSTER, type Boss } from '@/bosses';
import { MODELS } from '@/bosses/models';
import { createHarness } from './harness';

const q = new URLSearchParams(location.search);
const h = createHarness({ quality: (q.get('q') as Quality) ?? 'high' });
const ctx = h.ctx; const bosses = await createBosses(ctx); ctx.bosses = bosses; await h.ready;
if (q.has('capture')) (h as any).godMode = true;
let boss: Boss | null = null;
ctx.destruction.setDebrisProvider(() => {}); // boss effects draw their own debris

const el = (id: string, html = '') => { const d = document.createElement('div'); d.id = id; d.innerHTML = html; ctx.uiRoot.appendChild(d); return d; };
const bar = el('bar', '<b></b><i></i><div id="hp"><div></div></div><span></span>'), msg = el('msg'), ui = el('ui'), st = el('st');
if (q.has('nohud')) for (const e of [bar, msg, ui, st]) e.style.display = 'none';
if (q.has('capture')) { ui.style.display = 'none'; st.style.display = 'none'; }
let msgT = 0; ctx.events.on('notify', (e) => { msg.textContent = e.text; msgT = 3; });

async function spawn(kind: string, dist?: number, skipIntro = false) {
  bosses.despawn(); const d = ROSTER.find((r) => r.kind === kind)!; const H = MODELS[d.model].height;
  h.setArena(Math.max(60, H * 5), H); h.resetArena(); ctx.player.level = d.level;
  await bosses.preload(kind);
  ctx.player.teleport(new THREE.Vector3(0, 0, dist ?? d.radius + H * 1.2 + 8));
  boss = bosses.spawnBoss(new THREE.Vector3(), d.level, kind) as Boss;
  while (!boss.rig) await new Promise((r) => setTimeout(r, 20));
  if (skipIntro) { boss.state2.introDone = true; boss.state = 'idle'; boss.engage(ctx.player); }
  return boss;
}
function force(id: string) { const a = boss!.def.attacks.find((x) => x.id === id)!; boss!.target = ctx.player; boss!.yaw = boss!.yawTo(ctx.player.position); boss!.use(a); }
function step(dt: number, n = 1) { for (let i = 0; i < n; i++) { h.update(dt); bosses.update!(dt); hud(dt); } }
function hurt(frac: number, weak = -1) { if (!boss) return; ctx.combat.damage(boss, { amount: (boss.maxHealth * frac), type: 'energy', source: ctx.player, point: weak >= 0 ? boss.weakPoints[weak].pos.clone() : undefined, tags: weak >= 0 ? ['projectile'] : ['dot'] }); }
function hud(dt: number) {
  msgT -= dt; msg.style.opacity = msgT > 0 ? '1' : '0';
  if (!boss) return; const [b, i, hp, s] = bar.children as unknown as HTMLElement[];
  b.textContent = boss.name; i.textContent = `${boss.epithet} · ${boss.phaseName}`; (hp.firstChild as HTMLElement).style.width = (100 * boss.health) / boss.maxHealth + '%';
  s.textContent = boss.staggered > 0 ? 'STAGGERED' : boss.shielded ? 'GUARDED' : boss.def.attacks.find((a) => a.id === boss!.currentAttack)?.name ?? '';
  st.textContent = `HP ${Math.round(ctx.player.health)}/${Math.round(ctx.player.maxHealth)} · WASD, F fly, J attack, K hurt boss`;
}
for (const d of ROSTER) { const b = document.createElement('button'); b.textContent = `${d.level} ${d.name}`; b.onclick = () => spawn(d.kind); ui.appendChild(b); }
addEventListener('keydown', (e) => { if (e.code === 'KeyK') hurt(0.1); if (e.code === 'KeyL') hurt(0.03, 0); });

(window as any).__game = { h, ctx, bosses, THREE, spawn, force, step, hurt, get boss() { return boss; }, render: () => h.render() };
if (!q.has('manual')) {
  await spawn('boss.' + (q.get('boss') ?? '20'));
  let last = performance.now();
  const loop = (t: number) => { step(Math.min(0.05, Math.max(0.001, (t - last) / 1000))); last = t; h.render(); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
}
