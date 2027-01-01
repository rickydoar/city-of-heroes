import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { HeroAnim, HeroAvatar, HeroSocket, Vec3 } from '@/contracts';
import { clamp, damp } from '@/core/util';

/** Clip name and the window [start, hit, end] in clip seconds. The hit lands a quarter of the way through the move. */
type Seg = [clip: string, start: number, hit: number, end: number];
const lin = (clip: string, a: number, b: number): Seg => [clip, a, a + (b - a) * 0.25, b];
const MOVES: Record<string, Seg> = {
  punch: ['punch_jab', 0.08, 0.22, 0.62],
  punchAlt: ['punch_cross', 0.12, 0.3, 0.78],
  uppercut: ['punch_right', 0.28, 0.5, 0.85],
  kick: ['kick_front', 0.3, 0.58, 1.1],
  kickSpin: ['kick_roundhouse', 0.3, 0.68, 1.25],
  slam: ['super_jump_land', 0, 0.12, 0.85],
  stomp: ['kick_front_left', 0.3, 0.5, 0.95],
  dodge: lin('roll', 0.15, 1.15),
  dash: lin('roll', 0.15, 1.15),
  land: lin('jump_land', 0.3, 0.8),
  landHard: lin('super_jump_land', 0.08, 0.85),
  hit: lin('hit_head', 0, 0.42),
  throw: ['throw', 0.26, 0.36, 1.0],
  lift: lin('lift', 0.6, 1.3),
  interact: lin('interact', 0.4, 1.2),
  castGround: ['super_jump_land', 0, 0.12, 0.85],
};
const CAST: Seg = lin('cast_shoot', 0, 0.5);

let assets: Promise<[GLTF, GLTF]> | null = null;
const clipSpeed: Record<string, number> = { carry_walk: 1.4 };
export function loadCharacters() {
  const l = new GLTFLoader(), b = import.meta.env.BASE_URL + 'engine/char/';
  return (assets ??= Promise.all(['hero', 'foe', 'combat'].map((n) => l.loadAsync(`${b}${n}.glb`))).then(([hero, foe, combat]) => {
    const extra = new Set(combat.animations.map((c) => c.name));
    hero.animations = [...hero.animations.filter((c) => !extra.has(c.name)), ...combat.animations];
    for (const c of hero.animations) {
      const ud = c.userData as { speed_mps?: number; root_motion?: boolean };
      if (ud.speed_mps) clipSpeed[c.name] = ud.speed_mps;
      const root = c.tracks.find((t) => t.name === 'Bip01_Pelvis.position');
      // Gameplay drives translation, so keep every clip in place.
      if (root && (ud.root_motion || c.name === 'death')) for (let i = 0; i < root.values.length; i += 3) { root.values[i] = 0; root.values[i + 2] = 0; }
    }
    return [hero, foe] as [GLTF, GLTF];
  }));
}

interface Layer { a: THREE.AnimationAction; w: number }

/** Skinned stand-in character driven by mocap and keyframed clips. */
export class Puppet {
  root = new THREE.Group();
  model: THREE.Object3D;
  mats: THREE.MeshStandardMaterial[] = [];
  bones: Record<string, THREE.Object3D> = {};
  private mixer: THREE.AnimationMixer;
  private clips = new Map<string, THREE.AnimationClip>();
  private layers: Layer[] = [];
  private cur = '';
  private stance = 0;
  private deadT = 0;
  loco: HeroAnim = 'idle';
  speed = 0;
  carry = false;
  /** Keep a fighting stance while idle. */
  fighter = false;
  act: { a: HeroAnim; seg: Seg; t: number; d: number; hold: boolean; layer: Layer } | null = null;

  constructor(src: GLTF, clips: THREE.AnimationClip[]) {
    this.model = cloneSkinned(src.scene);
    this.model.rotation.y = Math.PI;
    this.root.add(this.model);
    this.model.traverse((o: any) => {
      if (o.name?.startsWith('Bip01')) this.bones[o.name.replace('Bip01_', '')] = o;
      if (o.isMesh) {
        o.castShadow = o.receiveShadow = true;
        o.frustumCulled = false;
        const m: THREE.MeshStandardMaterial = (o.material = o.material.clone());
        if (m.transparent) { m.transparent = false; m.alphaTest = 0.4; m.depthWrite = true; }
        else m.side = THREE.FrontSide;
        this.mats.push(m);
      }
    });
    this.mixer = new THREE.AnimationMixer(this.model);
    for (const c of clips) this.clips.set(c.name, c);
    this.setClip('idle').a.time = Math.random();
  }

  private layer(name: string, fresh = false): Layer {
    const clip = this.clips.get(name)!;
    // A repeated move needs its own action so it can blend out of itself.
    const busy = fresh && this.layers.some((l) => l.a.getClip() === clip);
    const a = this.mixer.clipAction(busy ? clip.clone() : clip);
    a.reset().play();
    a.timeScale = 0;
    const old = this.layers.find((l) => l.a === a);
    if (old) { this.layers.splice(this.layers.indexOf(old), 1); this.layers.push(old); return old; }
    const l = { a, w: this.layers.length ? 0 : 1 };
    this.layers.push(l);
    return l;
  }
  private setClip(n: string) { this.cur = n; return this.layer(n); }

  play(a: HeroAnim, d = 0.4, hold = false) {
    if (a === 'jump' || a === 'dead') return;
    if (a === 'land' && this.speed > 3) return;
    const seg = MOVES[a] ?? (hold ? lin('cast_loop', 0, 2) : CAST);
    if (/punch|kick|uppercut/.test(a)) this.stance = 2.5;
    this.act = { a, seg, t: 0, d: Math.max(0.05, d), hold, layer: this.layer(seg[0], true) };
    this.cur = '';
  }

  private base(): [string, number] {
    const a = this.loco, s = this.speed;
    if (a === 'swim') return [s > 0.5 ? 'swim' : 'swim_idle', 1];
    if (a === 'jump' || a === 'fall' || a === 'hover') return ['jump_loop', 1];
    if (a === 'fly' || a === 'flyFast') return ['super_jump_loop', 1];
    if (this.carry) return ['carry_walk', s > 0.4 ? clamp(s / 1.4, 0.7, 2.2) : 0];
    if (a === 'walk' || a === 'run' || a === 'sprint') {
      const c = s < 1.4 ? 'walk' : s < 2.4 ? 'walk_fast' : s < 4.6 ? 'run' : 'sprint';
      return [c, clamp(s / (clipSpeed[c] || 3), 0.7, 1.8)];
    }
    return this.fighter || this.stance > 0 ? ['punch_jab', 0] : ['idle', 1];
  }

  update(dt: number) {
    this.stance -= dt;
    let rate = 14;
    const act = this.act;
    if (this.loco === 'dead') {
      this.act = null;
      if (this.cur !== 'hit_knockback') { this.deadT = 0; this.setClip('hit_knockback'); }
      this.deadT += dt * 1.3;
      this.layers[this.layers.length - 1].a.time = Math.min(this.deadT, 0.82);
    } else if (act) {
      rate = 30;
      act.t += dt;
      const u = Math.min(1, act.t / act.d);
      const [, s0, hit, s1] = act.seg;
      act.layer.a.time = act.hold ? s0 + (act.t % (s1 - s0)) : u < 0.25 ? s0 + (hit - s0) * (u / 0.25) : hit + (s1 - hit) * ((u - 0.25) / 0.75);
      if (u >= 1 && !act.hold) this.act = null;
    }
    if (!this.act && this.loco !== 'dead') {
      const [c, k] = this.base();
      const l = c === this.cur ? this.layers[this.layers.length - 1] : this.setClip(c);
      const dur = l.a.getClip().duration;
      l.a.time = c === 'punch_jab' ? 0.02 : (l.a.time + dt * k) % dur;
    }
    this.model.position.y = damp(this.model.position.y, this.loco === 'swim' && this.speed > 0.5 ? 0.4 : 0, 6, dt);

    const top = this.layers[this.layers.length - 1];
    top.w = Math.min(1, top.w + dt * rate * 0.6);
    const rest = 1 - top.w; let sum = 0;
    for (const l of this.layers) if (l !== top) sum += l.w;
    for (let i = this.layers.length - 1; i >= 0; i--) {
      const l = this.layers[i];
      if (l !== top) {
        l.w = sum > 0 ? (l.w / sum) * rest : 0;
        if (l.w < 0.01) {
          l.a.stop();
          if (this.clips.get(l.a.getClip().name) !== l.a.getClip()) this.mixer.uncacheClip(l.a.getClip());
          this.layers.splice(i, 1);
          continue;
        }
      }
      l.a.setEffectiveWeight(Math.max(l.w, 1e-3));
    }
    this.mixer.update(0);
  }
}

export async function createStubHero(): Promise<HeroAvatar> {
  const [hero] = await loadCharacters();
  const p = new Puppet(hero, hero.animations);
  const B = p.bones;
  const sockets: Record<HeroSocket, THREE.Object3D> = { handL: B.L_Hand, handR: B.R_Hand, head: B.Head, chest: B.Spine2, footL: B.L_Foot, footR: B.R_Foot, back: B.Spine2, root: p.root };
  let flash = 0, aura = 0;
  const fc = new THREE.Color(), ac = new THREE.Color();
  return {
    object: p.root,
    setLocomotion(a, s) { p.loco = a; p.speed = s; },
    play(a, o = {}) { if (a === 'carry') p.carry = true; else p.play(a, o.duration ?? 0.4, !!o.hold); },
    stop(a) { if (!a || a === 'carry') p.carry = false; if (!a || p.act?.a === a) p.act = null; },
    socket: (s) => sockets[s] ?? p.root,
    socketWorld: (s, out?: Vec3) => (sockets[s] ?? p.root).getWorldPosition(out ?? new THREE.Vector3()),
    setForm() {},
    setAura(id, c, i) { ac.set(c); aura = id ? i : 0; },
    setScale(s) { p.root.scale.setScalar(s); },
    setVisible(v) { p.root.visible = v; },
    setOpacity(o) { for (const m of p.mats) { const t = o < 1; if (m.transparent !== t) { m.transparent = t; m.needsUpdate = true; } m.opacity = o; } },
    flash(c, s = 1) { fc.set(c); flash = s; },
    update(dt) {
      p.update(dt);
      flash = Math.max(0, flash - dt * 6);
      for (const m of p.mats) m.emissive.copy(ac).multiplyScalar(aura * 0.08).lerp(fc, flash * 0.35);
    },
  };
}
