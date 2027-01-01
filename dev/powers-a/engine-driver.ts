// Drives pack A inside the real engine. Load from the page with import('/dev/powers-a/engine-driver.ts').
import * as THREE from 'three';
import type { AbilityDef, Entity, PowerDef, PowerId } from '@/contracts';
import { pack } from '@/powers/a';
import { shared, type K } from '@/powers/a/core';
import { getFx } from '@/powers/a/fx/fx';
import { assetsReady } from '@/powers/a/fx/assets';
import { env } from '@/powers/a/fx/env';

const g = (window as any).__game, ctx = g.ctx, pw = ctx.powers, pl = ctx.player;
const fx = getFx(ctx), sh = shared(ctx);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
g.step(10, 1 / 30, false);
document.getElementById('boot')?.remove();
// The open promenade of the engine's stub world, facing east.
let origin = V(-60, 3, -95), yaw = -Math.PI / 2;
let aim: { e: Entity | null; p: THREE.Vector3 } | null = null;
let foes: Entity[] = [], dealt = 0;
const realAim = pl.aimPoint.bind(pl), realRay = pl.aimRay.bind(pl);
const aimPos = () => (aim!.e?.alive ? aim!.e.position.clone().setY(aim!.e.position.y + aim!.e.height * 0.55) : aim!.p.clone());
pl.aimPoint = (d?: number) => (aim ? { point: aimPos(), entity: aim.e?.alive ? aim.e : null, normal: V(0, 1, 0) } : realAim(d));
pl.aimRay = () => { if (!aim) return realRay(); const o = pl.position.clone().setY(pl.position.y + 1.2); return { origin: o, dir: aimPos().sub(o).normalize() }; };
ctx.events.on('entity:damaged', (ev: any) => { if (ev.target !== pl) dealt += ev.dealt; });

for (const s of pack.synergies) for (const id of s.powers) if (!pw.defs.has(id)) {
  const node = { id: `${id}.stub`, name: 'stub', description: '', branch: 'x', tier: 0, col: 0, maxRank: 40 };
  const def = { id, name: id, tagline: '', description: '', color: '#888', color2: '#aaa', damageType: 'energy', icon: '', branches: [], baseAbility: '', abilities: [], talents: [node], install() {} } as PowerDef;
  pw.defs.set(id, def); pw.nodes.set(node.id, { def, node });
}

function loadout(ids: PowerId[], pts: number | string[]) {
  const ranks: Record<string, number> = {};
  for (const id of ids) {
    const def: PowerDef = pw.defs.get(id);
    if (Array.isArray(pts) && def.talents.length > 1) { for (const t of pts) if (t.startsWith(id + '.')) ranks[t] = 1; continue; }
    let left = Array.isArray(pts) ? 10 : pts;
    for (const t of [...def.talents].sort((a, b) => (a.grants ? a.tier - 3 : a.tier) - (b.grants ? b.tier - 3 : b.tier))) { const n = Math.min(left, t.maxRank); if (n > 0) { ranks[t.id] = n; left -= n; } }
  }
  pw.silently(() => pw.restore({ owned: ids, ranks, slots: undefined }, 120));
}
const all = (): AbilityDef[] => [...pack.powers.flatMap((p) => p.abilities), ...pack.synergies.map((s) => s.ability!)];
const owners = (id: string): PowerId[] => pack.synergies.find((s) => s.ability?.id === id)?.powers ?? [id.split('.')[0] as PowerId];
const at = (x: number, y: number, z: number) => V(x, y, z).applyAxisAngle(V(0, 1, 0), yaw).add(origin);
const run = (sec: number) => { for (let i = 0; i < Math.round(sec * 30); i++) g.step(1, 1 / 30, false); };
const tap = (a: string, hold = 0.07) => { g.input.press(a); run(hold); g.input.release(a); run(0.04); };
const kit = (id: string) => pw.runtime(id)?.state.powersA as K;

function reset() {
  g.input.clear?.(); pw.stopAll(); pw.silently(() => pw.restore({ owned: [], ranks: {}, slots: undefined }, 0));
  ctx.kit.drop?.(); ctx.monsters.despawn(); fx.clear(); ctx.cam.setCinematic(null); sh.flying = false;
  pl.teleport(origin); pl.statuses.clear(); ctx.cam.yaw = pl.yaw = yaw; ctx.cam.pitch = -0.1; g.rig.snap();
  g.render.pipeline.cut(); foes = []; aim = null; dealt = 0; run(0.1);
}
function foe(x: number, z: number, hp = 1e9): Entity {
  const e = ctx.monsters.spawn('brute', at(x, 0, z), { level: ctx.game.state.level }); e.maxHealth = e.health = hp; foes.push(e); return e;
}
function crowd(d = 14, n = 6, spread = 5) {
  for (let i = 0; i < n; i++) { const a = i * 2.4, r = i ? spread * (0.5 + 0.5 * ((i * 0.37) % 1)) : 0; foe(Math.cos(a) * r, -d + Math.sin(a) * r); }
  aim = { e: foes[0], p: foes[0].position.clone() };
}
function cam(p: number[], t: number[], fov = 58) {
  const P = at(p[0], p[1], p[2]), T = at(t[0], t[1], t[2]);
  ctx.cam.setCinematic((_: number, c: THREE.PerspectiveCamera) => { c.position.copy(P); c.lookAt(T); if (c.fov !== fov) { c.fov = fov; c.updateProjectionMatrix(); } });
}
function cast(id: string) {
  pw.resetCooldowns(); pl.energy = pl.maxEnergy;
  const slot = pw.slotOf(id) ?? 'slot6'; if (!pw.slotOf(id)) pw.equip(slot, id);
  tap(slot);
}
const grab = () => { g.step(1, 1 / 30, true); return g.render.renderer.domElement.toDataURL('image/jpeg', 0.92); };

const STAGE: Record<string, [number, number, number[], number[]]> = {
  'strength.slam': [6, 0.6, [-9, 4, 9], [0, 1.5, -2]], 'strength.clap': [12, 0.45, [-7, 3, 6], [0, 1.5, -10]],
  'strength.charge': [14, 0.7, [-12, 4, 4], [0, 1.5, -18]], 'strength.rampage': [10, 0.8, [-16, 8, 16], [0, 3, 0]],
  'flight.flyby': [16, 0.3, [-10, 4, 6], [0, 2, -14]], 'flight.dive': [20, 1.0, [-14, 7, 6], [0, 3, -18]],
  'flight.cyclone': [20, 2.2, [-14, 8, 6], [0, 8, -20]], 'flight.hypersonic': [20, 1.0, [-16, 10, 8], [0, 4, -20]],
  'syn.meteorDive': [25, 1.7, [-20, 12, 12], [0, 4, -25]], 'syn.magmaFists': [5, 0.5, [-9, 4, 9], [0, 2, 0]],
  'syn.titanForm': [8, 3, [-12, 6, 12], [0, 3, 0]], 'syn.stormRider': [15, 0.5, [-16, 6, 20], [0, 14, -10]],
  'syn.blizzardFront': [25, 0.6, [-14, 8, 6], [0, 3, -30]], 'syn.gammaColossus': [8, 0.6, [-14, 6, 14], [0, 3, 0]],
  'syn.starfall': [30, 1.3, [-16, 10, 14], [0, 10, -25]], 'syn.supernova': [40, 2.6, [-25, 20, 30], [0, 12, -40]],
};
function stage(id: string, pts = 16) {
  reset(); const o = owners(id); loadout(o, Math.min(pts, Math.floor(60 / o.length)));
  const [d, when, c, t] = STAGE[id]; crowd(d); cam(c, t); run(0.2); cast(id); return when;
}
function shoot(id: string, when?: number, pts?: number) { const w = stage(id, pts); run(when ?? w); g.step(2, 1 / 30, true); return grab(); }
function exercise(id: string) { stage(id, 40); run(10); return { id, dealt: Math.round(dealt), lock: sh.moveLock, carried: sh.carried.size }; }

/** Base-kit interactions that depend on the real engine's behaviour. */
function checks() {
  const out: Record<string, unknown> = {};
  const fresh = (ids: PowerId[], t: string[]) => { reset(); loadout(ids, t); sh.fired.clear(); run(0.1); };
  fresh(['strength'], ['strength.leap', 'strength.craterMaker']);
  tap('jump', 0.4); run(0.3); out.leapHeight = +(pl.position.y - origin.y).toFixed(1); run(4); out.leapLanded = sh.fired.has('strength.craterMaker');
  fresh(['strength'], ['strength.carToss', 'strength.ripSlab', 'strength.bowling', 'strength.clubSwing']);
  for (const p of ctx.props.query(pl.position, 8)) ctx.props.remove(p);
  tap('interact'); run(0.4); out.slabHeld = !!ctx.kit.held();
  foe(0, -3); foe(0, -15); aim = { e: foes[1], p: foes[1].position }; tap('interact'); run(2);
  out.club = sh.fired.has('strength.clubSwing'); out.bowling = sh.fired.has('strength.bowling');
  fresh(['strength'], ['strength.carToss', 'strength.ripSlab', 'strength.blockToss']);
  for (const p of ctx.props.query(pl.position, 8)) ctx.props.remove(p);
  tap('interact'); run(1); out.hauling = !!kit('strength').s.hauling; aim = { e: null, p: at(0, 0, -30) }; foe(0, -30); tap('primary'); run(2.5); out.blockDealt = Math.round(dealt);
  fresh(['strength'], ['strength.haymaker', 'strength.uppercut', 'strength.lunge', 'strength.catch', 'strength.ironSkin']);
  foe(0, -2); for (let i = 0; i < 5; i++) { foes[0].position.copy(at(0, 0, -2)); foes[0].velocity.set(0, 0, 0); ctx.kit.perform('melee'); run(0.45); }
  out.combo = ['haymaker', 'uppercut'].map((n) => sh.fired.has('strength.' + n));
  ctx.monsters.despawn(); foes = []; run(1); const far = foe(0, -16); aim = { e: far, p: far.position }; ctx.kit.perform('melee'); run(1); out.lunge = sh.fired.has('strength.lunge');
  pl.invulnerable = false; pl.iframes = 0; ctx.combat.damage(pl, { amount: 5, type: 'physical', source: far, tags: ['projectile'] }); out.catch = sh.fired.has('strength.catch');
  fresh(['strength'], ['strength.carToss', 'strength.fastball']);
  const v = foe(0, -2); v.mass = 100; tap('interact'); run(0.4); out.foeHeld = ctx.kit.held() === v; aim = { e: null, p: at(0, 0, -20) }; dealt = 0; tap('interact'); run(2); out.foeThrown = Math.round(dealt);

  fresh(['flight'], ['flight.evasion', 'flight.interceptor', 'flight.airlift', 'flight.dive']);
  tap('jump'); run(0.15); tap('jump'); run(0.6); out.flying = pl.flying;
  loadout(['flight'], ['flight.evasion', 'flight.interceptor', 'flight.airlift', 'flight.dive', 'flight.ram']); run(0.2); out.flyingAfterRelearn = pl.flying;
  pl.position.y = origin.y + 12; const t2 = foe(0, -10); aim = { e: t2, p: t2.position }; ctx.kit.perform('melee'); run(0.8); out.airMelee = Math.round(dealt);
  pl.position.y = origin.y + 12; t2.mass = 100; tap('interact'); run(1); out.airlift = ctx.kit.held() === t2; ctx.kit.drop?.();
  const t3 = foe(10, -30); aim = { e: t3, p: t3.position }; tap('dodge'); run(1); out.intercept = sh.fired.has('flight.interceptor');
  tap('jump'); tap('jump'); run(3); out.landed = !pl.flying && pl.onGround;
  pl.invulnerable = true;
  return out;
}

(window as any).__a = { g, ctx, fx, env, sh, V, at, run, tap, kit, loadout, reset, foe, crowd, cam, cast, grab, stage, shoot, exercise, checks,
  ids: () => all().map((a) => a.id), setAim: (p: number[] | null) => { aim = p ? { e: null, p: at(p[0], p[1], p[2]) } : null; },
  setOrigin: (x: number, y: number, z: number, h = 0) => { origin = V(x, y, z); yaw = h; },
  ready: async () => { fx.phys.flip.warm('boom', 'boom2', 'flame', 'fireball'); fx.phys.cracks(origin, 1, 0.1); fx.phys.crater(origin, 2); fx.clear(); await assetsReady(); } };
