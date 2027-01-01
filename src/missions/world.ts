import * as THREE from 'three';
import { monsterHealth } from '@/core/balance';
import { MAX_LEVEL, powerScale, type DamageInfo, type Entity, type GameContext, type StatusEffect, type StatusId, type Team, type Vec3 } from '@/contracts';
import { Person, model, prop, makeMats } from './assets';
import { Fx, glowSprite, randDir, shared } from './fx';
import { V, rand, clamp, dist2, yawTo, angleLerp, damp, groundAt, safe } from './util';

// ------------------------------------------------------------------ rewards (mirrors the game module's XP curve)
export const xpToNext = (l: number) => Math.round((100 + 45 * (l - 1) + 6 * (l - 1) ** 2) / 5) * 5;
/** XP worth `frac` of a level at `level`, trimmed when the player has outgrown the content. */
export function reward(ctx: GameContext, level: number, frac: number): number {
  const s = ctx.game.state, pl = s.level || 1;
  const ref = clamp(Math.round(level), 1, MAX_LEVEL - 1);
  // follow the live curve if the game module ever retunes it
  const live = pl < MAX_LEVEL && s.xpToNext > 0 ? s.xpToNext / xpToNext(pl) : 1;
  const over = pl - level;
  const mod = over > 3 ? Math.max(0.35, 1 - (over - 3) * 0.1) : 1;
  return Math.max(1, Math.round(xpToNext(Math.min(ref, pl + 5)) * live * frac * mod));
}

// ------------------------------------------------------------------ entities owned by missions
let nextId = 9_000_000;
export interface TargetOpts { name: string; kind: string; team?: Team; level: number; hp: number; radius: number; height: number; at: Vec3; tags?: string[]; onHit?: (dealt: number, info: DamageInfo) => void; onDie?: (info: DamageInfo) => void; armor?: () => number }

export class Target implements Entity {
  readonly id = nextId++;
  team: Team; name: string; kind: string; level: number;
  position: THREE.Vector3; velocity = V();
  radius: number; height: number; mass = 50000;
  health: number; maxHealth: number; alive = true;
  object = new THREE.Group();
  tags: Set<string>; resist = {}; statuses = new Map<StatusId, StatusEffect>();
  constructor(private ctx: GameContext, private o: TargetOpts) {
    this.team = o.team ?? 'monster'; this.name = o.name; this.kind = o.kind; this.level = o.level;
    this.radius = o.radius; this.height = o.height;
    this.maxHealth = this.health = o.hp * powerScale(o.level) * (1 + (monsterHealth(o.level) - 1) * 0.5);
    this.position = o.at.clone(); this.object.position.copy(o.at);
    this.tags = new Set(['structure', 'noxp', 'ground', 'static', ...(o.tags ?? [])]);
    ctx.entities.add(this);
  }
  takeDamage(info: DamageInfo) {
    if (!this.alive) return 0;
    if (this.team === 'monster' && info.source?.team === 'monster') return 0;
    const d = Math.max(0, Math.min(this.health, info.amount * (this.o.armor?.() ?? 1)));
    this.health -= d;
    if (d > 0) this.o.onHit?.(d, info);
    if (this.health <= 0) { this.alive = false; this.o.onDie?.(info); }
    return d;
  }
  heal(n: number) { if (this.alive) this.health = Math.min(this.maxHealth, this.health + n); }
  addStatus(s: StatusEffect) { if (s.id === 'burn' || s.id === 'irradiated' || s.id === 'vulnerable' || s.id === 'regen') this.statuses.set(s.id, { ...s }); }
  removeStatus(id: StatusId) { this.statuses.delete(id); }
  applyImpulse() {}
  setHeld() {}
  remove() { this.alive = false; safe(() => this.ctx.entities.remove(this), undefined); }
}

// ------------------------------------------------------------------ people
export class Npc {
  p: Person; goal: THREE.Vector3 | null = null; speed = 3; idle: string; onArrive?: () => void;
  health = 1; down = false; gone = false; stuck = 0; side = 1; hurtT = 0;
  constructor(private ctx: GameContext, key: string, at: Vec3, anim = 'idle') {
    this.p = new Person(key, anim); this.idle = anim;
    this.p.object.position.copy(at); this.p.object.rotation.y = rand(0, 6.28);
    ctx.scene.add(this.p.object);
  }
  get pos() { return this.p.object.position; }
  go(to: Vec3, speed = 3.2, then?: () => void) { this.goal = to.clone(); this.speed = speed; this.onArrive = then; this.stuck = 0; }
  stop(anim = this.idle) { this.goal = null; this.idle = anim; this.p.play(anim); }
  face(t: Vec3, dt = 1) { this.p.object.rotation.y = angleLerp(this.p.object.rotation.y, yawTo(t.x - this.pos.x, t.z - this.pos.z), Math.min(1, dt * 8)); }
  /** Run off and vanish. */
  leave(from?: Vec3, delay = 0) {
    const a = from ? Math.atan2(this.pos.z - from.z, this.pos.x - from.x) + rand(-0.6, 0.6) : rand(0, 6.28);
    const to = safe(() => this.ctx.world.randomStreetPoint(V(this.pos.x + Math.cos(a) * 60, this.pos.y, this.pos.z + Math.sin(a) * 60), 15), null as Vec3 | null) ?? V(this.pos.x + Math.cos(a) * 60, 0, this.pos.z + Math.sin(a) * 60);
    this.leaveT = delay; this.leaving = 14;
    this.go(to, rand(4.5, 6), () => this.dispose());
  }
  private leaveT = 0; leaving = 0;
  update(dt: number) {
    if (this.gone) return;
    const far = dist2(this.pos, this.ctx.camera.position);
    this.p.object.visible = far < 220;
    if (this.leaving && (this.leaving -= dt) <= 0) return this.dispose();
    if (this.leaveT > 0) this.leaveT -= dt;
    else if (this.goal && !this.down) {
      const d = V(this.goal.x - this.pos.x, 0, this.goal.z - this.pos.z), len = d.length();
      if (len < 0.8) { const cb = this.onArrive; this.goal = null; this.onArrive = undefined; this.p.play(this.idle); cb?.(); if (this.gone) return; }
      else {
        d.divideScalar(len);
        if (this.stuck > 0) { this.stuck -= dt; d.applyAxisAngle(UP, this.side * 1.2); }
        const before = this.pos.clone();
        this.pos.addScaledVector(d, Math.min(len, this.speed * dt));
        this.pos.y = damp(this.pos.y, groundAt(this.ctx, this.pos.x, this.pos.z), 12, dt);
        const probe = this.pos.clone(); probe.y += 0.4;
        if (safe(() => this.ctx.world.collide(probe, 0.35, 1.4), false)) {
          this.pos.x = probe.x; this.pos.z = probe.z;
          if (this.stuck <= 0 && dist2(before, this.pos) < this.speed * dt * 0.5) { this.stuck = 1.2; if (Math.random() < 0.3) this.side *= -1; }
        }
        this.face(this.pos.clone().add(d), dt);
        this.p.move(this.speed);
      }
    }
    this.hurtT -= dt;
    if (far < 120) this.p.update(dt);
  }
  dispose() { this.gone = true; this.p.dispose(); }
}
const UP = V(0, 1, 0);

// ------------------------------------------------------------------ set dressing
export class Dressing {
  root = new THREE.Group();
  private owned: { dispose(): void }[] = [];
  tickers: ((dt: number) => void)[] = [];
  constructor(public ctx: GameContext, public fx: Fx) { ctx.scene.add(this.root); }
  add<T extends THREE.Object3D>(o: T, at: Vec3, ry = rand(0, 6.28)): T { o.position.copy(at); o.rotation.y = ry; this.root.add(o); return o; }
  prop(name: string, at: Vec3, s = 1, ry?: number) { return this.add(prop(name, s), at, ry); }
  model(name: string, at: Vec3, s = 1, ry?: number, glow?: number) {
    const mm = glow !== undefined ? makeMats(glow) : undefined;
    const m = model(name, mm); m.scale.setScalar(s); m.userData.mats = mm;
    return this.add(m, at, ry);
  }
  own<T extends { dispose(): void }>(x: T) { this.owned.push(x); return x; }

  /** Signal smoke column, visible from far away. */
  smoke(at: Vec3, color = 0x3a3633, size = 3, rate = 2.2) {
    const p = at.clone(); let on = true;
    this.tickers.push((dt) => {
      if (!on || dist2(p, this.ctx.camera.position) > 1400) return;
      this.fx.emit(rate, dt, () => this.fx.puffs.add({ pos: p.clone().add(V(rand(-1, 1), size, rand(-1, 1))), vel: V(rand(1, 2.5), rand(5, 8), rand(0.3, 1.2)), size, grow: 5, life: rand(10, 14), color, alpha: 0.55, drag: 0.08, rise: 0.2, floor: p.y }));
    });
    return () => { on = false; };
  }
  /** Road flare: a small hot light with a thin colored plume. */
  flare(at: Vec3, color = 0xff5a30) {
    const c = new THREE.Color(color), p = at.clone().setY(at.y + 0.15);
    const g = glowSprite(c, 0.15); g.position.copy(p); g.material.uniforms.uSize.value = 2.2; g.material.uniforms.uI.value = 1.2; this.root.add(g);
    const l = this.fx.light(p.clone().setY(p.y + 0.6), color, 0.6, 12, Infinity);
    this.owned.push({ dispose: () => l?.release() });
    const hot = c.clone().multiplyScalar(4), haze = c.clone().lerp(new THREE.Color(0.5, 0.5, 0.5), 0.55);
    let t = rand(0, 9);
    this.tickers.push((dt) => {
      t += dt; g.material.uniforms.uI.value = 1 + Math.sin(t * 30) * 0.15 + Math.random() * 0.2;
      if (dist2(p, this.ctx.camera.position) > 300) return;
      this.fx.emit(5, dt, () => this.fx.puffs.add({ pos: p, vel: V(rand(0.2, 0.8), rand(1.5, 2.5), rand(-0.2, 0.4)), size: 0.35, grow: 7, life: rand(3, 5), color: haze, alpha: 0.3, drag: 0.3, rise: 0.4, floor: at.y }));
      this.fx.emit(10, dt, () => this.fx.sparks.add(p, randDir().multiplyScalar(1.5).add(V(0, 2, 0)), hot, 0.5, 0.02, 6, 1, 0.03, at.y));
    });
  }
  fire(at: Vec3, size = 1.5) {
    let on = true; const p = at.clone();
    for (let i = 0; i < 2; i++) { const q = p.clone().add(V(rand(-0.5, 0.5) * size, 0, rand(-0.5, 0.5) * size)); this.fx.flip('flame', { pos: q, size: size * rand(1, 1.5), life: Infinity, loop: true, gain: 2, follow: () => (on ? q : null) }); }
    this.owned.push({ dispose: () => { on = false; } });
  }
  /** Soft vertical beacon of drifting light, used sparingly to mark a goal in the world. */
  beacon(at: Vec3, color: THREE.ColorRepresentation, height = 30, radius = 1.5) {
    const m = beaconMesh(color, height, radius); m.position.copy(at); this.root.add(m);
    this.owned.push({ dispose: () => { m.geometry.dispose(); m.material.dispose(); } });
    return m;
  }
  update(dt: number) { for (const t of this.tickers) t(dt); }
  dispose() { for (const o of this.owned) o.dispose(); this.owned = []; this.tickers = []; this.root.removeFromParent(); }
}

export function beaconMesh(color: THREE.ColorRepresentation, height: number, radius: number) {
  const g = new THREE.CylinderGeometry(radius, radius, height, 24, 1, true).translate(0, height / 2, 0);
  const m = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: { uNoise: shared.uNoise, uTime: shared.uTime, uCol: { value: new THREE.Color(color) }, uI: { value: 1 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; varying float vF; varying float vD; void main(){ vUv=uv; vec4 mv=modelViewMatrix*vec4(position,1.); vF=abs(dot(normalize(normalMatrix*normal),normalize(-mv.xyz))); vD=-mv.z; gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `uniform sampler2D uNoise; uniform float uTime,uI; uniform vec3 uCol; varying vec2 vUv; varying float vF; varying float vD;
    void main(){ float n=texture2D(uNoise,vec2(vUv.x*2.,vUv.y*1.5-uTime*0.25)).r; float s=texture2D(uNoise,vec2(vUv.x*4.,vUv.y*0.3-uTime*0.1)).a;
      float a=pow(vF,2.5)*pow(1.-vUv.y,1.8)*smoothstep(0.,0.04,vUv.y)*(0.35+n*0.9)*(0.6+s*0.8);
      a*=mix(0.25,1.,smoothstep(4.,40.,vD));
      gl_FragColor=vec4(uCol*a*uI*0.9,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  }));
  m.renderOrder = 9;
  return m;
}
