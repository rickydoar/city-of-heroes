import * as THREE from 'three';
import type { Vec3 } from '@/contracts';

interface VLight {
  position: Vec3;
  intensity: number;
  color: THREE.Color;
  range: number;
  t: number;
  dur: number;
  dead: boolean;
  score: number;
  slot: number;
  release(): void;
}

/**
 * Authors disagree on light units: some pass artistic 1-10 values, others candela in the hundreds.
 * Map both onto a bounded brightness so either convention reads on screen.
 */
function brightness(i: number) {
  if (i <= 0) return 0;
  return i <= 4 ? i : Math.min(14, 4 + Math.log2(i / 4) * 1.5);
}

export class LightPool {
  private pool: THREE.PointLight[] = [];
  private owner: (VLight | null)[] = [];
  private active: VLight[] = [];

  constructor(scene: THREE.Scene, count: number) {
    // Fixed light count: adding or removing lights would recompile every shader.
    for (let i = 0; i < count; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 10, 1.4);
      l.castShadow = false;
      scene.add(l);
      this.pool.push(l);
      this.owner.push(null);
    }
  }

  add(point: Vec3, color: THREE.ColorRepresentation, intensity: number, range: number, duration: number) {
    if (this.active.length > 96) {
      const i = this.active.findIndex((l) => Number.isFinite(l.dur));
      if (i >= 0) this.active[i].dead = true;
    }
    const l: VLight = {
      position: new THREE.Vector3().copy(point),
      intensity,
      color: new THREE.Color(color),
      range: Math.max(0.5, range || 10),
      t: 0,
      dur: duration ?? 0.5,
      dead: false,
      score: 0,
      slot: -1,
      release() { l.dead = true; },
    };
    this.active.push(l);
    return l;
  }

  /** Copy the strongest pooled lights out for in-scattering. */
  export(pos: THREE.Vector4[], col: THREE.Vector3[]) {
    let n = 0;
    for (let i = 0; i < this.pool.length && n < pos.length; i++) {
      const l = this.owner[i], p = this.pool[i];
      if (!l || p.intensity <= 0) continue;
      const k = p.intensity / (Math.pow(l.range * 0.3, 1.4) * 0.5);
      pos[n].set(p.position.x, p.position.y, p.position.z, l.range);
      col[n].set(p.color.r * k, p.color.g * k, p.color.b * k);
      n++;
    }
    return n;
  }

  update(dt: number, cam: THREE.Vector3, gain: number) {
    let n = 0;
    for (const l of this.active) {
      l.t += dt;
      if (l.dead || l.t >= l.dur) {
        if (l.slot >= 0) { this.owner[l.slot] = null; this.pool[l.slot].intensity = 0; l.slot = -1; }
        continue;
      }
      const d = l.position.distanceTo(cam);
      l.score = (brightness(l.intensity) * l.range) / (10 + d) * (l.slot >= 0 ? 1.3 : 1);
      this.active[n++] = l;
    }
    this.active.length = n;
    if (n > this.pool.length) this.active.sort((a, b) => b.score - a.score);
    for (let i = this.pool.length; i < n; i++) {
      const l = this.active[i];
      if (l.slot >= 0) { this.owner[l.slot] = null; this.pool[l.slot].intensity = 0; l.slot = -1; }
    }
    const m = Math.min(n, this.pool.length);
    for (let i = 0; i < m; i++) {
      const l = this.active[i];
      if (l.slot < 0) {
        l.slot = this.owner.indexOf(null);
        this.owner[l.slot] = l;
      }
      const p = this.pool[l.slot];
      let env = 1;
      if (Number.isFinite(l.dur)) {
        const u = l.t / l.dur;
        env = Math.min(1, l.t / 0.03 + 0.3) * (1 - u * u);
      }
      p.position.copy(l.position);
      p.color.copy(l.color);
      p.distance = l.range;
      // With decay 1.4 this gives roughly `brightness` irradiance at a third of the range.
      p.intensity = brightness(l.intensity) * Math.pow(l.range * 0.3, 1.4) * 0.5 * env * gain;
    }
  }
}
