import type { Entity, GameContext, GameModule, MissionSystem, Objective, Vec3 } from '@/contracts';
import { levelXp } from './progression';
import { clamp, dist2, pointAway, safe } from './util';
import { DAY_NIGHT } from '@/render/daytime';

/** Minimal stand-in used only when the missions module is absent: a brief origin and endless bounties. */
export class FallbackMissions implements MissionSystem, GameModule {
  private running = false;
  private count = 0;
  private obj: Objective | null = null;
  private mobs: Entity[] = [];
  private active = false;
  private wait = 0;
  private originT = -1;
  private originDone: (() => void) | null = null;
  private off: () => void;

  constructor(private ctx: GameContext) {
    this.off = ctx.events.on('entity:killed', ({ target }) => {
      const i = this.mobs.indexOf(target);
      if (i < 0 || !this.obj) return;
      this.mobs.splice(i, 1);
      this.obj.progress = (this.obj.progress ?? 0) + 1;
      if (!this.mobs.length) this.complete();
    });
  }
  playOrigin() {
    const ctx = this.ctx;
    ctx.player.avatar.setForm('civilian');
    ctx.player.teleport(ctx.world.startPoint.clone());
    ctx.events.emit('notify', { text: `An ordinary ${DAY_NIGHT ? 'evening' : 'afternoon'} on the Embarcadero…`, kind: 'info' });
    this.originT = 0;
    return new Promise<void>((r) => { this.originDone = r; });
  }
  skip() { if (this.originT >= 0) this.originT = 100; }
  start() { this.running = true; this.wait = 3; this.obj = null; this.mobs = []; this.active = false; }
  reset() { this.running = false; this.count = 0; this.obj = null; this.mobs = []; this.originT = -1; this.originDone = null; }
  serialize() { return { count: this.count }; }
  restore(d: any) { this.count = Number(d?.count) || 0; }
  markers() { return this.obj ? [this.obj] : []; }

  private complete() {
    const o = this.obj!, g = this.ctx.game, xp = levelXp(g.state.level, 0.5);
    this.count++; this.obj = null; this.active = false; this.wait = 6;
    g.state.objectives = [];
    g.state.cityHealth = clamp(g.state.cityHealth + 0.04, 0, 1);
    this.ctx.events.emit('challenge:completed', { id: o.id, title: o.title, xp });
    g.addXp(xp, o.title);
  }
  update(dt: number) {
    const ctx = this.ctx, g = ctx.game;
    if (this.originT >= 0) {
      const before = this.originT; this.originT += dt;
      if (before < 6 && this.originT >= 6) {
        g.setPhase('origin');
        ctx.events.emit('notify', { text: 'Containment failure on the waterfront!', kind: 'warning' });
        ctx.render.fx.flash(0x6dff5a, 1, 2.5); ctx.render.fx.tint(0x6dff5a, 0.5, 3); ctx.cam.shake(1, 2.5);
        safe('snd', () => ctx.audio.play('explosion.large'));
      }
      if (this.originT >= 9) { this.originT = -1; const r = this.originDone; this.originDone = null; r?.(); }
      return;
    }
    if (!this.running || g.state.phase !== 'playing') return;
    if (!this.obj) {
      if ((this.wait -= dt) > 0) return;
      const pos: Vec3 = pointAway(ctx, ctx.player.position, 120 + ctx.rand() * 150);
      const name = ctx.world.districtAt(pos.x, pos.z)?.name ?? 'the streets';
      const boss = this.count % 5 === 4;
      this.obj = { id: 'patrol' + this.count, title: boss ? `Titan in ${name}` : `Patrol: ${name}`, description: 'Reach the outbreak', position: pos, kind: boss ? 'boss' : 'main', level: g.state.level };
      g.state.objectives = [this.obj];
      return;
    }
    if (!this.active && dist2(ctx.player.position, this.obj.position!) < 60) {
      this.active = true;
      const L = g.state.level, p = this.obj.position!;
      this.mobs = safe('spawn', () => (this.obj!.kind === 'boss' ? [ctx.monsters.spawnBoss(p, L)] : ctx.monsters.spawnGroup(p, L, 4 + Math.floor(L / 12), { group: 'patrol', alert: true }))) ?? [];
      Object.assign(this.obj, { description: 'Defeat the monsters', progress: 0, total: this.mobs.length });
      ctx.events.emit('challenge:started', { id: this.obj.id, title: this.obj.title });
      if (!this.mobs.length) this.complete();
    } else if (this.active) {
      this.mobs = this.mobs.filter((m) => m.alive && m.team === 'monster');
      if (!this.mobs.length) this.complete(); else this.obj.position = this.mobs[0].position;
    }
  }
  dispose() { this.off(); }
}
