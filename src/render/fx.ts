import * as THREE from 'three';
import type { ScreenFx, Vec3 } from '@/contracts';
import { clamp, damp } from '@/core/util';

export const MAX_WAVES = 8;

class Pulse {
  value = 0;
  private peak = 0;
  private t = 0;
  private dur = 0;
  constructor(private hold = 0) {}
  trigger(v: number, dur: number) {
    if (v < this.value * 0.8 && this.t < this.dur) return false;
    this.peak = this.value = v;
    this.t = 0;
    this.dur = Math.max(0.02, dur || 0.3);
    return true;
  }
  update(dt: number) {
    if (this.value === 0) return;
    this.t += dt;
    const u = this.t / this.dur;
    if (u >= 1) { this.value = 0; return; }
    const f = u < this.hold ? 1 : 1 - (u - this.hold) / (1 - this.hold);
    this.value = this.peak * f * f * (3 - 2 * f);
  }
}

interface Wave { pos: THREE.Vector3; strength: number; t: number; dur: number; radius: number }

export class Fx implements ScreenFx {
  flashP = new Pulse();
  flashColor = new THREE.Color(1, 1, 1);
  chromaP = new Pulse();
  desatP = new Pulse(0.6);
  tintP = new Pulse(0.6);
  tintColor = new THREE.Color(1, 1, 1);
  speed = 0;
  /** Engine-driven speed lines from player velocity. */
  autoSpeed = 0;
  /** Engine-driven low-health / damage vignette. */
  hurt = 0;
  private speedTarget = 0;
  private waves: Wave[] = [];
  waveA = Array.from({ length: MAX_WAVES }, () => new THREE.Vector4());
  waveB = Array.from({ length: MAX_WAVES }, () => new THREE.Vector4());
  waveCount = 0;

  private stopT = 0;
  private stopScale = 0.05;
  private slowT = 0;
  private slowDur = 0;
  private slowScale = 1;
  timeScale = 1;
  private v = new THREE.Vector3();

  flash(color: THREE.ColorRepresentation, strength: number, duration: number) {
    if (this.flashP.trigger(clamp(strength, 0, 1.5), duration)) this.flashColor.set(color);
  }
  shockwave(point: Vec3, strength: number, duration: number, radius = 12) {
    if (this.waves.length >= MAX_WAVES) this.waves.shift();
    this.waves.push({ pos: new THREE.Vector3().copy(point), strength: clamp(strength, 0, 3), t: 0, dur: Math.max(0.1, duration || 0.6), radius: Math.max(1, radius) });
  }
  chromatic(strength: number, duration: number) { this.chromaP.trigger(clamp(strength, 0, 3), duration); }
  speedLines(strength: number) { this.speedTarget = clamp(strength || 0, 0, 2); }
  desaturate(amount: number, duration: number) { this.desatP.trigger(clamp(amount, 0, 1), duration); }
  tint(color: THREE.ColorRepresentation, amount: number, duration: number) {
    if (this.tintP.trigger(clamp(amount, 0, 1), duration)) this.tintColor.set(color);
  }
  hitStop(duration: number, scale = 0.05) {
    this.stopT = Math.max(this.stopT, clamp(duration, 0, 0.4));
    this.stopScale = clamp(scale, 0, 1);
  }
  slowMo(scale: number, duration: number) {
    this.slowScale = clamp(scale, 0.02, 2);
    this.slowT = this.slowDur = Math.max(0.05, duration);
  }

  /** Advance on real time and return the scaled game dt. */
  step(dt: number) {
    let s = 1;
    if (this.slowT > 0) {
      this.slowT -= dt;
      const out = Math.min(0.35, this.slowDur * 0.4);
      const k = clamp(this.slowT / out, 0, 1);
      s = 1 + (this.slowScale - 1) * k;
    }
    if (this.stopT > 0) {
      this.stopT -= dt;
      s = Math.min(s, this.stopScale);
    }
    this.timeScale = s;
    this.flashP.update(dt);
    this.chromaP.update(dt);
    this.desatP.update(dt);
    this.tintP.update(dt);
    this.hurt = damp(this.hurt, 0, 3, dt);
    this.speed = damp(this.speed, Math.max(this.speedTarget, this.autoSpeed), 6, dt);
    const wdt = dt * Math.max(s, 0.25);
    for (const w of this.waves) w.t += wdt;
    if (this.waves.length) this.waves = this.waves.filter((w) => w.t < w.dur);
    return dt * s;
  }

  project(cam: THREE.PerspectiveCamera) {
    let n = 0;
    const tanH = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
    for (const w of this.waves) {
      this.v.copy(w.pos).applyMatrix4(cam.matrixWorldInverse);
      const depth = -this.v.z;
      if (depth < -w.radius * 0.5) continue;
      const u = w.t / w.dur;
      const ease = 1 - (1 - u) * (1 - u) * (1 - u);
      const d = Math.max(depth, w.radius * 0.6, 1);
      const scale = 0.5 / (d * tanH); // meters -> screen heights
      let x = 0.5, y = 0.5;
      if (depth > 0.5) {
        this.v.copy(w.pos).project(cam);
        x = this.v.x * 0.5 + 0.5;
        y = this.v.y * 0.5 + 0.5;
      }
      const r = Math.min(1.6, w.radius * scale * (0.1 + 0.9 * ease));
      this.waveA[n].set(x, y, r, w.strength * (1 - u) * (1 - u * 0.5));
      this.waveB[n].set(Math.max(0.015, w.radius * scale * 0.16), 0, 0, 0);
      n++;
    }
    this.waveCount = n;
  }
}
