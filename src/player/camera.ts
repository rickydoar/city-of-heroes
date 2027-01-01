import * as THREE from 'three';
import type { CameraRig, GameContext } from '@/contracts';
import type { Input } from '@/core/input';
import { clamp, damp, dampAngle, smoothstep, wrapAngle } from '@/core/util';

const BASE_FOV = 62;
const _f = new THREE.Vector3(), _r = new THREE.Vector3(), _o = new THREE.Vector3(), _d = new THREE.Vector3(), _t = new THREE.Vector3();

/** pitch > 0 looks up. yaw matches character yaw (0 looks north, -Z). */
export class Rig implements CameraRig {
  yaw = 0;
  pitch = -0.12;
  distance = 4.6;
  baseDistance = 4.6;
  shoulder = 0.7;
  /** 0..1, widens the framing during fights so targets stay visible. */
  combat = 0;
  private combatCur = 0;
  scale = 1;
  shakeScale = 1;
  /** Player settings. */
  sensitivity = 1;
  invertY = false;
  baseFov = BASE_FOV;
  /** Extra FOV and pull-back requested by the controller. */
  speedFeel = 0;

  private zoom = 1;
  private cur = 4.6;
  private pivot = new THREE.Vector3();
  private trauma = 0;
  private traumaDecay = 2;
  private kick = 0;
  private kickT = 0;
  private kickDur = 0.4;
  private kickCur = 0;
  private dip = 0;
  private dipV = 0;
  private roll = 0;
  private t = 0;
  private idleLook = 0;
  private cine: ((dt: number, cam: THREE.PerspectiveCamera) => void) | null = null;
  private blend = 1;
  private fromPos = new THREE.Vector3();
  private fromQ = new THREE.Quaternion();
  private fromFov = BASE_FOV;
  private hidden = false;
  private side = 0.7;
  ctx!: GameContext;

  constructor(public camera: THREE.PerspectiveCamera) {
    camera.rotation.order = 'YXZ';
  }

  shake(intensity: number, duration = 0.4) {
    const i = clamp(intensity, 0, 1.5);
    if (i <= 0) return;
    this.trauma = Math.min(1.2, Math.max(this.trauma, i) + Math.min(this.trauma, i) * 0.3);
    this.traumaDecay = Math.max(0.5, this.trauma / Math.max(0.1, duration));
  }
  fovKick(degrees: number, duration = 0.4) {
    this.kick = clamp(degrees, -30, 40);
    this.kickT = 0;
    this.kickDur = Math.max(0.05, duration);
  }
  setDistance(d: number) {
    this.baseDistance = clamp(d, 1, 80);
    this.distance = this.baseDistance;
  }
  setCinematic(fn: ((dt: number, cam: THREE.PerspectiveCamera) => void) | null) {
    if (fn === this.cine) return;
    this.fromPos.copy(this.camera.position);
    this.fromQ.copy(this.camera.quaternion);
    this.fromFov = this.camera.fov;
    this.blend = fn ? 1 : 0;
    this.cine = fn;
    if (fn) this.setHidden(false);
    else this.snap();
  }
  get cinematic() { return !!this.cine; }

  landDip(v: number) { this.dipV -= v; }

  snap() {
    const p = this.ctx?.player;
    if (!p) return;
    this.pivot.copy(p.position);
    this.pivot.y += p.height * 0.88;
    this.cur = this.baseDistance * this.zoom;
    this.dip = this.dipV = 0;
  }

  forward(out: THREE.Vector3) {
    const c = Math.cos(this.pitch);
    return out.set(-Math.sin(this.yaw) * c, Math.sin(this.pitch), -Math.cos(this.yaw) * c);
  }

  private setHidden(h: boolean) {
    if (h === this.hidden) return;
    this.hidden = h;
    this.ctx.player.avatar.setVisible(!h);
  }

  update(dt: number, realDt: number) {
    const cam = this.camera;
    this.t += realDt;
    if (this.cine) {
      this.cine(dt, cam);
      this.applyShake(realDt, 0.5);
      cam.updateMatrixWorld();
      return;
    }
    const input = this.ctx.input as Input;
    const p = this.ctx.player;
    const lx = (input.look?.x ?? 0) * this.sensitivity, ly = (input.look?.y ?? 0) * this.sensitivity * (this.invertY ? -1 : 1);
    this.yaw = wrapAngle(this.yaw - lx * 0.0024);
    this.pitch = clamp(this.pitch - ly * 0.0022, -1.35, 1.25);
    this.idleLook = lx || ly ? 0 : this.idleLook + realDt;
    if (input.wheel) this.zoom = clamp(this.zoom * (1 + input.wheel * 0.12), 0.55, 2.2);

    const hs = Math.hypot(p.velocity.x, p.velocity.z);
    const speed = p.velocity.length();
    // Gentle auto-follow when moving fast without touching the mouse.
    if (this.idleLook > 1.2 && hs > 9 && input.move.y > 0.3) {
      this.yaw = dampAngle(this.yaw, Math.atan2(-p.velocity.x, -p.velocity.z), 0.8 + Math.min(2, hs / 30), dt);
    }

    // Follow: tight horizontally, looser vertically so jumps and steps feel soft.
    _t.copy(p.position);
    _t.y += p.height * 0.88;
    const fast = smoothstep(10, 60, speed);
    const kh = lerpK(22, 60, fast), kv = p.onGround ? 12 : lerpK(6, 40, fast);
    if (this.pivot.distanceToSquared(_t) > 400 * this.scale * this.scale) this.pivot.copy(_t);
    this.pivot.x = damp(this.pivot.x, _t.x, kh, dt);
    this.pivot.z = damp(this.pivot.z, _t.z, kh, dt);
    this.pivot.y = damp(this.pivot.y, _t.y, kv, dt);
    const lag = _d.subVectors(this.pivot, _t);
    const maxLag = 1.2 * this.scale;
    if (lag.length() > maxLag) this.pivot.copy(_t).add(lag.setLength(maxLag));

    // Spring for landing dips.
    const sdt = Math.min(dt, 0.033);
    this.dipV += (-this.dip * 120 - this.dipV * 16) * sdt;
    this.dip = clamp(this.dip + this.dipV * sdt, -0.6, 0.3);

    const feel = Math.max(this.speedFeel, smoothstep(9, 70, speed));
    this.combatCur = damp(this.combatCur, this.combat, this.combat > this.combatCur ? 4 : 1, dt);
    const want = this.baseDistance * this.zoom * (1 + feel * 0.35 + this.combatCur * 0.2) * (p.flying ? 1.2 : 1);
    this.distance = want;
    this.forward(_f);
    _r.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    _o.copy(this.pivot);
    _o.y += (this.dip + this.combatCur * 0.3) * this.scale;
    const world = this.ctx.world;

    // Shoulder offset, pulled in near walls.
    let side = (this.shoulder + this.combatCur * 0.5) * this.scale * (1 - feel * 0.6);
    const sh = world.raycast(_o, _r, side + 0.4);
    if (sh) side = Math.max(0, sh.dist - 0.35);
    this.side = side < this.side ? side : damp(this.side, side, 5, dt);
    _o.addScaledVector(_r, this.side);

    _d.copy(_f).negate();
    // Looking up brings the camera in so it doesn't dig into the ground.
    let target = want * (1 - smoothstep(0.3, 1.2, this.pitch) * 0.45);
    let limit = target;
    const hit = world.raycast(_o, _d, target + 0.5);
    if (hit) limit = Math.min(limit, hit.dist - 0.35);
    // Two whisker rays keep the near plane out of corners.
    for (const s of [-1, 1]) {
      _t.copy(_d).addScaledVector(_r, s * 0.08).normalize();
      const h2 = world.raycast(_o, _t, limit + 0.4);
      if (h2) limit = Math.min(limit, h2.dist - 0.3);
    }
    limit = Math.max(0.3, limit);
    this.cur = limit < this.cur ? damp(this.cur, limit, 40, realDt) : damp(this.cur, limit, 3.5, realDt);
    if (this.cur > limit + 0.3) this.cur = limit + 0.3;

    cam.position.copy(_o).addScaledVector(_d, this.cur);
    const floor = Math.max(world.groundHeight(cam.position.x, cam.position.z), world.isWater(cam.position.x, cam.position.z) ? world.seaLevel : -Infinity);
    if (cam.position.y < floor + 0.3 && p.position.y > floor - 3) cam.position.y = floor + 0.3;
    this.setHidden(this.cur < 0.9 * this.scale);

    const lateral = p.velocity.dot(_r);
    this.roll = damp(this.roll, clamp(-lateral * 0.0012, -0.06, 0.06) * (p.flying ? 1.5 : 0.5), 4, dt);
    cam.rotation.set(this.pitch, this.yaw, this.roll, 'YXZ');

    let k = 0;
    if (this.kickT < this.kickDur) {
      this.kickT += realDt;
      const u = clamp(this.kickT / this.kickDur, 0, 1);
      k = this.kick * (u < 0.15 ? u / 0.15 : 1 - smoothstep(0.15, 1, u));
    }
    this.kickCur = damp(this.kickCur, k, 25, realDt);
    const fov = this.baseFov + feel * 16 + this.kickCur;
    cam.fov = damp(cam.fov, fov, 10, realDt);

    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + realDt / 0.8);
      const e = smoothstep(0, 1, this.blend);
      cam.position.lerpVectors(this.fromPos, cam.position, e);
      cam.quaternion.slerpQuaternions(this.fromQ, cam.quaternion.clone(), e);
      cam.fov = this.fromFov + (cam.fov - this.fromFov) * e;
    }
    this.applyShake(realDt, 1);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }

  private applyShake(dt: number, amt: number) {
    if (this.trauma <= 0) return;
    const s = this.trauma * this.trauma * this.shakeScale * amt;
    const t = this.t * 28;
    const n = (o: number) => Math.sin(t + o) * 0.6 + Math.sin(t * 1.73 + o * 2.1) * 0.4;
    this.camera.rotateX(n(1) * 0.035 * s);
    this.camera.rotateY(n(7) * 0.035 * s);
    this.camera.rotateZ(n(13) * 0.05 * s);
    this.trauma = Math.max(0, this.trauma - this.traumaDecay * dt);
  }
}
const lerpK = (a: number, b: number, t: number) => a + (b - a) * t;
