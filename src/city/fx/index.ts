import * as THREE from 'three';
import type { GameContext, SurfaceKind, SoundHandle } from '@/contracts';
import { Calm } from '@/core/calm';
import { Particles, P, ANCHORS } from './particles';
import { Debris, D } from './debris';
import { getNoise } from '../atlas';
import { R, U, clamp, sfx, loopSfx, type Budget } from '../util';

const C = (h: number) => new THREE.Color(h);
interface Surf { shapes: D[]; col: THREE.Color[]; dust: THREE.Color | null; dustAmt: number; size: number; sparks?: number; glints?: number }
const SURF: Record<SurfaceKind, Surf> = {
  concrete: { shapes: [D.Rock, D.Rock, D.Rock, D.Slab], col: [C(0xa8a49c), C(0x8c8880), C(0xbab4aa)], dust: C(0x8a847a), dustAmt: 1, size: 1 },
  glass: { shapes: [D.Shard], col: [C(0x8a9aa4), C(0xb8c4cc), C(0x5a6870)], dust: C(0xa0a4a8), dustAmt: 0.12, size: 0.8, glints: 1 },
  brick: { shapes: [D.Brick, D.Brick, D.Rock], col: [C(0x9a5a48), C(0x7a4a3c), C(0xa87060)], dust: C(0x8a7468), dustAmt: 1, size: 0.9 },
  wood: { shapes: [D.Plank, D.Plank, D.Rock], col: [C(0x9a7a5a), C(0x7a6048), C(0xb09070)], dust: C(0x857868), dustAmt: 0.5, size: 1.1 },
  metal: { shapes: [D.Scrap, D.Plank], col: [C(0x707478), C(0x44464a), C(0x7a5a4a)], dust: C(0x5a5854), dustAmt: 0.25, size: 0.9, sparks: 1.5 },
  asphalt: { shapes: [D.Rock, D.Slab], col: [C(0x4a4a4c), C(0x5a5856), C(0x6a645c)], dust: C(0x77726c), dustAmt: 0.9, size: 1 },
  dirt: { shapes: [D.Rock], col: [C(0x7a6450), C(0x8a745c), C(0x66543f)], dust: C(0x84745f), dustAmt: 1.2, size: 0.8 },
  grass: { shapes: [D.Rock, D.Flake], col: [C(0x5a6034), C(0x6e5a44), C(0x6a7040)], dust: C(0x7a705e), dustAmt: 0.7, size: 0.7 },
  foliage: { shapes: [D.Flake, D.Flake, D.Plank], col: [C(0x4a5a2c), C(0x5e6a34), C(0x3e4a28)], dust: null, dustAmt: 0, size: 0.6 },
  water: { shapes: [], col: [C(0xffffff)], dust: null, dustAmt: 0, size: 1 },
  flesh: { shapes: [D.Rock], col: [C(0x4a1814), C(0x3a2a20)], dust: C(0x4a2a24), dustAmt: 0.3, size: 0.4 },
};

export interface Emitter {
  kind: 'fire' | 'smoke' | 'geyser' | 'sparks' | 'collapse' | 'steam';
  pos: THREE.Vector3; follow?: () => THREE.Vector3 | null;
  size: number; life: number; age: number; acc: number; acc2: number;
  light?: { position: THREE.Vector3; intensity: number; release(): void } | null;
  sound?: SoundHandle | null; floor: number; height: number; power: number; anchor: number;
}

const _v = new THREE.Vector3(), _c = new THREE.Color(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _s = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

export class Fx {
  smoke: Particles; big: Particles; glow: Particles; debris: Debris;
  emitters: Emitter[] = [];
  private decals: THREE.InstancedMesh; private decalI = 0; private decalA: THREE.InstancedBufferAttribute;
  private lights = 0;
  private nextAnchor = 0;
  private timers: { t: number; fn: () => void }[] = [];
  /** Recent large bursts, to avoid doubling collapse effects. */
  recent: { x: number; z: number; t: number; amt: number }[] = [];
  private frameBudget = 0;
  k: number;
  private calm: Calm;

  constructor(private ctx: GameContext, private root: THREE.Object3D, private B: Budget) {
    this.k = B.fx;
    this.big = new Particles(root, Math.floor(B.particles * 0.5), 5);
    this.smoke = new Particles(root, B.particles, 6);
    this.glow = new Particles(root, Math.floor(B.particles * 0.8), 7);
    this.debris = new Debris(root, B.debris, B.shadows);
    this.calm = this.big.calm = this.smoke.calm = this.glow.calm = this.debris.calm = new Calm(ctx.events, () => { this.smoke.thin(this.calm); this.big.thin(this.calm); });
    this.debris.onLand = (x, y, z, s) => { if (this.frameBudget < 6) { this.frameBudget++; this.puff(x, y + s * 0.3, z, s * 1.5, SURF.concrete.dust!, 0.35, 0, 0.4, 0, 1.4); } };
    const g = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    this.decalA = new THREE.InstancedBufferAttribute(new Float32Array(B.decals * 3), 3);
    g.setAttribute('aD', this.decalA);
    const dm = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
      uniforms: { uNoise: { value: getNoise() }, uTime: U.uTime },
      vertexShader: `attribute vec3 aD; varying vec2 vUv; varying vec3 vD; void main(){ vUv=uv*2.-1.; vD=aD; gl_Position=projectionMatrix*viewMatrix*modelMatrix*instanceMatrix*vec4(position,1.); }`,
      fragmentShader: `uniform sampler2D uNoise; uniform float uTime; varying vec2 vUv; varying vec3 vD;
        void main(){ float r=length(vUv); float ang=atan(vUv.y,vUv.x);
          float n=texture2D(uNoise,vUv*0.6+vD.x).r; float rays=texture2D(uNoise,vec2(ang*1.5,vD.x)).g;
          float age=uTime-vD.y; float fade=1.0-smoothstep(50.,70.,age);
          if(vD.z>0.5){ float a=smoothstep(0.9,0.6,r+(n-0.5)*0.6)*0.45*fade*smoothstep(0.,3.,age); gl_FragColor=vec4(0.02,0.03,0.04,a); return; }
          float a=smoothstep(1.0,0.25,r+(n-0.5)*0.5+(rays-0.5)*0.5)*0.85*fade;
          float f=texture2D(uNoise,vUv*2.5+vD.x).a;
          float em=smoothstep(0.72,0.9,f)*smoothstep(0.6,0.0,r)*max(0.0,1.0-age/8.0);
          gl_FragColor=vec4(vec3(0.012)+vec3(1.0,0.3,0.05)*em*2.0,a*(0.75+0.25*f)); }`,
    });
    this.decals = new THREE.InstancedMesh(g, dm, B.decals);
    this.decals.userData.fogged = true; this.decals.frustumCulled = false; this.decals.count = 0; this.decals.renderOrder = 2;
    root.add(this.decals);
  }

  after(t: number, fn: () => void) { this.timers.push({ t, fn }); }
  private n(x: number) { const v = x * this.k; return Math.floor(v) + (R.next() < v % 1 ? 1 : 0); }
  floorAt(x: number, y: number, z: number) {
    const f = this.ctx.world.floorHeight(x, z, y + 1);
    return Number.isFinite(f) ? Math.min(f, y) : y - 50;
  }
  private far(x: number, y: number, z: number, r = 600) { const c = this.ctx.camera.position; return (c.x - x) ** 2 + (c.y - y) ** 2 + (c.z - z) ** 2 > r * r; }

  decal(x: number, y: number, z: number, r: number, wet = false) {
    const i = this.decalI; this.decalI = (i + 1) % this.B.decals;
    const W = this.ctx.world, d = r * 0.6;
    const gx = clamp((W.floorHeight(x + d, z, y + 2) - W.floorHeight(x - d, z, y + 2)) / (2 * d) || 0, -0.4, 0.4), gz = clamp((W.floorHeight(x, z + d, y + 2) - W.floorHeight(x, z - d, y + 2)) / (2 * d) || 0, -0.4, 0.4);
    _q.setFromUnitVectors(UP, _v.set(-gx, 1, -gz).normalize()).multiply(_q2.setFromAxisAngle(UP, R.range(0, 6.28)));
    _m.compose(_v.set(x, y + 0.06, z), _q, _s.set(r, 1, r));
    this.decals.setMatrixAt(i, _m); this.decalA.setXYZ(i, R.next() * 10, U.uTime.value, wet ? 1 : 0);
    this.decals.count = Math.max(this.decals.count, i + 1);
    this.decals.instanceMatrix.needsUpdate = true; this.decalA.needsUpdate = true;
  }

  light(p: THREE.Vector3, color: number, intensity: number, range: number, dur: number) {
    try { return this.ctx.render?.light?.(p.clone(), color, intensity, range, dur) ?? null; } catch { return null; }
  }
  shake(p: THREE.Vector3, amt: number, dur = 0.5, range = 80) {
    const d = p.distanceTo(this.ctx.camera.position);
    const k = amt * clamp(1 - d / range, 0, 1);
    if (k > 0.03) this.ctx.cam?.shake?.(Math.min(1, k), dur);
  }

  // ---------- primitives ----------
  dust(x: number, y: number, z: number, size: number, col: THREE.Color, a = 0.5, vx = 0, vy = 0.5, vz = 0, life = 2.5, sys = this.smoke) {
    const o = sys.at(P.Dust, x, y, z, life * R.range(0.75, 1.2), size * 0.5, size * R.range(1.1, 1.6));
    const v = R.range(0.92, 1.08) * 0.7;
    o.r = col.r * v; o.g = col.g * v; o.b = col.b * v; o.a = a; o.vx = vx; o.vy = vy; o.vz = vz; o.drag = 2.2; o.grav = 0.3;
    return o;
  }
  puff(...a: Parameters<Fx['dust']>) { const o = this.dust(...a); (a[10] ?? this.smoke).emit(); return o; }

  sparks(x: number, y: number, z: number, n: number, speed = 8, dir?: THREE.Vector3, col?: THREE.Color) {
    const cnt = this.n(n);
    for (let i = 0; i < cnt; i++) {
      const o = this.glow.at(P.Spark, x, y, z, R.range(0.3, 0.9), 0.025, 0.012);
      const s = speed * R.range(0.3, 1.2);
      o.vx = R.sym(s) + (dir ? dir.x * s : 0); o.vy = R.range(-0.2, 1) * s + (dir ? dir.y * s : 0); o.vz = R.sym(s) + (dir ? dir.z * s : 0);
      o.grav = 12; o.drag = 0.8;
      if (col) { o.r = col.r; o.g = col.g; o.b = col.b; } else { o.r = 1; o.g = R.range(0.45, 0.75); o.b = 0.15; }
      this.glow.emit();
    }
  }
  glints(x: number, y: number, z: number, n: number, spread: number, speed: number) {
    for (let i = this.n(n); i > 0; i--) {
      const o = this.glow.at(P.Spark, x + R.sym(spread), y + R.sym(spread), z + R.sym(spread), R.range(0.5, 1.4), 0.03, 0.01);
      o.vx = R.sym(speed); o.vy = R.range(-0.3, 0.8) * speed; o.vz = R.sym(speed); o.grav = 12; o.drag = 0.5;
      o.r = 0.35; o.g = 0.42; o.b = 0.5; this.glow.emit();
    }
  }
  flakes(x: number, y: number, z: number, n: number, cols: number[], speed = 5, size = 0.18) {
    const f = this.floorAt(x, y, z);
    for (let i = this.n(n); i > 0; i--) this.debris.add(D.Flake, x + R.sym(0.4), y + R.sym(0.4), z + R.sym(0.4), R.sym(speed), R.range(0.2, 1.2) * speed, R.sym(speed), size * R.range(0.6, 1.4), _c.setHex(R.pick(cols)), f, R.range(5, 9));
  }
  splash(x: number, y: number, z: number, size: number) {
    for (let i = this.n(10 + size * 10); i > 0; i--) {
      const o = this.smoke.at(P.Water, x + R.sym(size * 0.5), y, z + R.sym(size * 0.5), R.range(0.8, 1.6), 0.06 + size * 0.03, 0.04);
      o.vx = R.sym(2 + size); o.vz = R.sym(2 + size); o.vy = R.range(4, 9) * (0.6 + size * 0.3); o.grav = 12; o.drag = 0.3; o.a = 0.7; o.r = 0.85; o.g = 0.92; o.b = 0.95;
      this.smoke.emit();
    }
    for (let i = this.n(4 + size * 3); i > 0; i--) {
      const o = this.smoke.at(P.Mist, x + R.sym(size * 0.5), y + 0.3, z + R.sym(size * 0.5), R.range(1.2, 2.4), size * 0.4, size * 1.4 + 0.5);
      o.vx = R.sym(1.5); o.vz = R.sym(1.5); o.vy = R.range(2, 6) * (0.5 + size * 0.25); o.drag = 2; o.grav = 1; o.a = 0.45; o.r = 0.9; o.g = 0.95; o.b = 1;
      this.smoke.emit();
    }
  }

  // ---------- shared debris provider ----------
  /**
   * amount ~ number of chunks (10 small hit, 50 wall breach, 200 floor collapse, 600+ tower).
   * speed in m/s.
   */
  burst(p: THREE.Vector3, kind: SurfaceKind, amount: number, speed: number, dir?: THREE.Vector3) {
    if (!(amount > 0) || !p) return;
    const S = SURF[kind] ?? SURF.concrete;
    amount = Math.min(amount, 2000);
    speed = clamp(Number.isFinite(speed) ? speed : 8, 1, 80);
    if (this.far(p.x, p.y, p.z, 500 + amount * 2)) return;
    // magnitude 0..1+ ; spread radius in meters
    const mag = Math.sqrt(amount / 20);
    const spread = clamp(0.25 * mag * mag * 0.6 + 0.3 * mag, 0.2, 30);
    if (amount >= 60) this.recent.push({ x: p.x, z: p.z, t: U.uTime.value, amt: amount });
    if (kind === 'water') { this.splash(p.x, p.y, p.z, clamp(mag * 1.5, 0.5, 12)); return; }
    const floor = this.floorAt(p.x, p.y, p.z);
    const dl = dir ? Math.hypot(dir.x, dir.y, dir.z) : 0, dk = dl > 1 ? 1 / dl : dl > 0 ? 1 : 0;
    const dx = dk ? dir!.x * dk : 0, dy = dk ? dir!.y * dk : 0, dz = dk ? dir!.z * dk : 0;
    const cnt = Math.min(this.n(Math.min(amount, 40) + Math.max(0, amount - 40) * 0.35) + 1, 260);
    const base = clamp(0.12 + mag * 0.16, 0.1, 2.2) * S.size;
    for (let i = 0; i < cnt; i++) {
      const sh = R.pick(S.shapes);
      let sz = base * (0.35 + R.next() ** 2 * 1.6);
      if (sh === D.Shard) sz = Math.min(sz, 0.7); if (sh === D.Flake) sz = Math.min(sz, 0.3);
      const sp = speed * R.range(0.25, 1.1) * (sz > base * 1.3 ? 0.7 : 1);
      let vx = R.sym(), vy = R.range(-0.1, 1), vz = R.sym();
      const l = Math.hypot(vx, vy, vz) || 1; vx /= l; vy /= l; vz /= l;
      if (dir) { vx = vx * 0.6 + dx; vy = vy * 0.6 + dy + 0.15; vz = vz * 0.6 + dz; }
      this.debris.add(sh, p.x + R.sym(spread), p.y + R.sym(spread * 0.7), p.z + R.sym(spread), vx * sp, vy * sp + 1.5, vz * sp, sz, R.pick(S.col), floor, R.range(5, 10) + mag * 2);
    }
    if (S.dust) {
      // Dust stays near its source and clears quickly, sooner when released in midair.
      const air = clamp((p.y - floor - 2) / 10, 0, 1);
      // Small hits (a broken crate) get a brief wisp; from amount 40 up the full scale applies.
      const full = clamp((amount - 8) / 32, 0, 1), ease = full * full * (3 - 2 * full);
      const nd = Math.min(this.n((2 + ease + amount * 0.2) * S.dustAmt), 60);
      const sys = amount > 120 ? this.big : this.smoke;
      const size = clamp(0.8 + mag * 1.4, 0.8, 18) * (0.4 + 0.6 * ease);
      const ds = Math.min(speed, 6 + mag * 5) * (0.6 + 0.4 * ease), life = Math.min(1.8 + mag * 0.9, 7) * (0.45 + 0.55 * ease) * (1 - 0.3 * air);
      const sink = 0.3 + air * 2.2, alpha = 0.7 * (0.75 + 0.25 * ease) * (1 - 0.2 * air);
      for (let i = 0; i < nd; i++) {
        const sp = ds * R.range(0.1, 0.55);
        const o = this.dust(p.x + R.sym(spread), p.y + R.sym(spread * 0.5), p.z + R.sym(spread), size, S.dust, alpha,
          (R.sym() + dx) * sp, (R.range(-0.2, 0.5) + Math.min(dy, 0.5) * 0.6) * sp, (R.sym() + dz) * sp, life, sys);
        o.floor = floor; o.grav = sink * R.range(0.6, 1.4); o.delay = amount > 100 ? R.range(0, 0.5) : 0;
        sys.emit();
      }
      for (let i = Math.min(this.n((ease + amount * 0.04) * S.dustAmt * (1 - air * 0.6)), 10); i > 0; i--) {
        const sp = ds * R.range(0.1, 0.35);
        this.billow(sys, p.x + R.sym(spread), p.y + R.sym(spread * 0.4) - size * 0.3, p.z + R.sym(spread), size * 1.4, S.dust, (R.sym() + dx) * sp, (R.range(0, 0.4) + Math.min(dy, 0.5) * 0.6) * sp, (R.sym() + dz) * sp, life * 1.1, floor, Math.min(1, alpha * 1.3), sink);
      }
      // ground-hugging skirt for heavy hits near the ground
      if (amount >= 40 && p.y - floor < 4 + spread) this.skirt(p.x, floor, p.z, spread + 2, ds, S.dust, Math.min(36, 8 + amount * 0.08));
    }
    if (S.sparks) { this.sparks(p.x, p.y, p.z, Math.min(80, 8 + amount * S.sparks), speed, dir); }
    if (S.glints) this.glints(p.x, p.y, p.z, Math.min(120, amount * 1.2), spread, speed * 0.7);
  }

  /** One-shot simulated billow. */
  billow(sys: Particles, x: number, y: number, z: number, size: number, col: THREE.Color, vx: number, vy: number, vz: number, life: number, floor: number, a = 0.75, grav = -0.4) {
    const o = sys.at(P.Burst, x, y, z, life * R.range(0.8, 1.2), size * 0.8, size * R.range(1.2, 1.6));
    o.r = col.r * 0.7; o.g = col.g * 0.7; o.b = col.b * 0.7; o.a = a; o.vx = vx; o.vy = vy; o.vz = vz; o.drag = 2; o.grav = grav; o.floor = floor; o.heat = -1;
    sys.emit();
  }

  skirt(x: number, y: number, z: number, r: number, speed: number, col: THREE.Color, n: number, size = 0, alpha = 0.6) {
    const sys = r > 12 ? this.big : this.smoke;
    const cnt = Math.max(4, this.n(n));
    for (let i = 0; i < cnt; i++) {
      const a = (i / cnt) * Math.PI * 2 + R.sym(0.4), ca = Math.cos(a), sa = Math.sin(a), sp = speed * R.range(0.4, 1.3);
      const s = (size || clamp(r * 0.6, 1.2, 26)) * R.range(0.7, 1.3);
      const o = this.dust(x + ca * r * 0.6, y + s * R.range(0.1, 0.4), z + sa * r * 0.6, s, col, alpha, ca * sp, R.range(0.3, 1.5), sa * sp, Math.min(2.4 + s * 0.3, 8), sys);
      o.drag = 1.5; o.grav = 0.1; o.floor = y; sys.emit();
    }
  }

  // ---------- set pieces ----------
  explosion(p: THREE.Vector3, size = 1) {
    const { x, y, z } = p;
    if (this.far(x, y, z, 900)) return;
    const floor = this.floorAt(x, y, z);
    const base = y - floor < 4 ? floor : y - 1;
    // one fireball rooted at the source; the simulation's origin sits 30% below the sprite centre
    const S0 = 5.2 * size;
    const o = this.glow.at(P.Blast, x, base, z, 3.2, S0, S0 * 1.3);
    o.vy = 0.8 * size; o.drag = 1; o.grav = -0.6; o.floor = floor; o.a = 1;
    this.glow.emit();
    // lingering black smoke rising out of the fireball
    for (let i = Math.max(8, this.n(20)); i > 0; i--) {
      const k = i / 20;
      const o = this.smoke.at(P.Smoke, x + R.sym(1.2) * size, base + R.range(1, 3) * size, z + R.sym(1.2) * size, R.range(9, 15), 1.6 * size, R.range(5, 8.5) * size);
      o.vx = R.sym(2.5) * size; o.vy = R.range(3, 6) * size * (0.6 + k * 0.6); o.vz = R.sym(2.5) * size; o.drag = 0.9; o.grav = -1.3;
      const g = R.range(0.012, 0.025); o.r = g; o.g = g * 0.95; o.b = g * 0.9; o.a = 0.95; o.heat = 0; o.delay = 0.7 + (1 - k) * 2.2; o.floor = floor;
      this.smoke.emit();
    }
    for (let i = this.n(4); i > 0; i--) {
      const o = this.smoke.at(P.Burst, x + R.sym(1) * size, base + 1.5 * size, z + R.sym(1) * size, R.range(5, 7), 3.5 * size, 6 * size);
      o.vy = R.range(2, 4) * size; o.vx = R.sym(1.5); o.vz = R.sym(1.5); o.drag = 0.8; o.grav = -1.2; o.r = o.g = o.b = 0.02; o.a = 0.9; o.heat = 0.2; o.delay = R.range(0.9, 1.8); o.floor = floor;
      this.smoke.emit();
    }
    this.sparks(x, y + 0.5, z, 50, 16 * size);
    for (let i = this.n(30); i > 0; i--) { // embers
      const o = this.glow.at(P.Spark, x, y + 1, z, R.range(1.5, 3), 0.04, 0.02);
      o.vx = R.sym(10) * size; o.vy = R.range(4, 16) * size; o.vz = R.sym(10) * size; o.grav = 3; o.drag = 1.2; o.r = 1; o.g = 0.4; o.b = 0.08; this.glow.emit();
    }
    for (let i = this.n(18); i > 0; i--) this.debris.add(R.chance(0.7) ? D.Scrap : D.Rock, x, y + 0.8, z, R.sym(14) * size, R.range(6, 20) * size, R.sym(14) * size, R.range(0.15, 0.5) * size, _c.setHex(0x1e1c1a), floor, 8);
    if (y - floor < 6) {
      this.skirt(x, floor, z, 2 * size, 10 * size, SURF.metal.dust!, 8, 2 * size, 0.2);
      this.decal(x, floor, z, 4.5 * size);
    }
    this.light(_v.set(x, y + 3, z), 0xff8a3a, Math.min(3, 2.2 * size), 30 * size, 0.8);
    this.shake(p, 0.7 * size, 0.8, 70 * size);
    if (p.distanceTo(this.ctx.camera.position) < 120) this.ctx.render?.fx?.shockwave?.(p.clone(), 0.6 * size, 0.6, 14 * size);
    sfx(this.ctx, size > 1.3 ? 'explosion.large' : size < 0.9 ? 'explosion.small' : 'destruction.vehicle', p, 1, R.range(0.9, 1.1));
  }

  emitter(kind: Emitter['kind'], pos: THREE.Vector3, size: number, life: number, follow?: () => THREE.Vector3 | null, height = 0): Emitter {
    const max = Math.round(10 + 14 * this.k);
    if (this.emitters.length >= max && kind !== 'collapse') {
      const i = this.emitters.findIndex((e) => e.kind !== 'collapse');
      if (i >= 0) this.kill(i);
    }
    const e: Emitter = { kind, pos: pos.clone(), follow, size, life, age: 0, acc: 0, acc2: 0, floor: this.floorAt(pos.x, pos.y, pos.z), height, power: 1, anchor: -1 };
    if (kind === 'fire' && follow) { e.anchor = this.nextAnchor; this.nextAnchor = (this.nextAnchor + 1) % ANCHORS; this.glow.anchors[e.anchor].set(pos.x, pos.y, pos.z, 1); }
    if (kind === 'fire' && this.lights < this.B.lights && !this.far(pos.x, pos.y, pos.z, 120)) {
      e.light = this.light(_v.copy(pos).setY(pos.y + 1.5), 0xff7a2a, Math.min(3, 1.5 * size), 16 * size, Infinity);
      if (e.light) this.lights++;
      e.sound = loopSfx(this.ctx, 'fire.burn', pos, 0.6);
    }
    if (kind === 'geyser') { e.sound = loopSfx(this.ctx, 'world.steam', pos, 0.7); this.decal(pos.x, e.floor, pos.z, 5, true); }
    this.emitters.push(e);
    return e;
  }
  private kill(i: number) {
    const e = this.emitters[i];
    if (e.light) { e.light.release(); this.lights--; }
    e.sound?.stop(1);
    if (e.anchor >= 0) this.glow.anchors[e.anchor].w = 0;
    this.emitters.splice(i, 1);
  }
  clearEmitters(p?: THREE.Vector3, r = 0) {
    for (let i = this.emitters.length - 1; i >= 0; i--) if (!p || this.emitters[i].pos.distanceTo(p) < r) this.kill(i);
  }

  /** Building collapse: rolling dust surge, rising column, falling chunks. */
  collapse(p: THREE.Vector3, radius: number, height = radius * 3, kind: SurfaceKind = 'concrete') {
    radius = clamp(radius, 4, 60); height = clamp(height, 8, 300);
    const floor = this.floorAt(p.x, p.y, p.z);
    const S = SURF[kind] ?? SURF.concrete, col = S.dust ?? SURF.concrete.dust!;
    const dur = clamp(2 + height / 40, 2.5, 7);
    const e = this.emitter('collapse', _v.set(p.x, floor, p.z), radius, dur, undefined, height);
    e.power = kind === 'glass' ? 2 : kind === 'brick' ? 3 : 1;
    this.recent.push({ x: p.x, z: p.z, t: U.uTime.value, amt: 1000 });
    sfx(this.ctx, 'destruction.collapse', p, 1, 1, 1);
    this.shake(p, 0.9, dur, radius * 8 + 100);
    this.skirt(p.x, floor, p.z, radius, 18 + radius * 0.5, col, 36, radius * 0.7);
  }

  trail(x: number, y: number, z: number, size: number, fire: boolean) {
    if (!fire) { this.puff(x, y, z, size * 0.7, SURF.concrete.dust!, 0.3, 0, -0.5, 0, 0.7); return; }
    const o = this.smoke.at(P.Smoke, x, y, z, 2.2, size * 0.4, size * 1.6);
    o.r = o.g = o.b = 0.03; o.a = 0.6; o.heat = 0.4;
    o.vy = 1; o.drag = 1; this.smoke.emit();
  }

  update(dt: number) {
    this.frameBudget = 0;
    this.calm.update(dt);
    for (let i = this.timers.length - 1; i >= 0; i--) { const t = this.timers[i]; if ((t.t -= dt) <= 0) { this.timers.splice(i, 1); t.fn(); } }
    const now = U.uTime.value;
    if (this.recent.length && now - this.recent[0].t > 5) this.recent = this.recent.filter((r) => now - r.t < 5);
    for (let i = this.emitters.length - 1; i >= 0; i--) {
      const e = this.emitters[i];
      e.age += dt;
      if (e.follow) { const f = e.follow(); if (!f) { this.kill(i); continue; } e.pos.copy(f); if (e.anchor >= 0) this.glow.anchors[e.anchor].set(f.x, f.y, f.z, 1); }
      if (e.age > e.life) { this.kill(i); continue; }
      if (e.kind !== 'collapse' && this.far(e.pos.x, e.pos.y, e.pos.z, 450)) continue;
      this.step(e, dt, now);
    }
    this.debris.update(dt, now);
    this.smoke.flush(); this.big.flush(); this.glow.flush();
  }

  private step(e: Emitter, dt: number, now: number) {
    const { x, y, z } = e.pos, s = e.size;
    const fade = clamp((e.life - e.age) / Math.min(4, e.life * 0.4), 0, 1) * clamp(e.age * 3, 0, 1);
    const rate = (r: number, second = false) => {
      const key = second ? 'acc2' : 'acc';
      e[key] += r * dt * Math.max(0.35, this.k);
      const n = Math.floor(e[key]); e[key] -= n; return Math.min(n, 12);
    };
    switch (e.kind) {
      case 'fire': {
        for (let i = rate(7 * Math.min(2, s) * (0.4 + 0.6 * fade)); i > 0; i--) {
          const fs = R.range(0.8, 1.4) * s * (0.4 + 0.6 * fade);
          const ride = e.anchor >= 0;
          const o = this.glow.at(P.Fire, (ride ? 0 : x) + R.sym(0.8 * s), (ride ? 0 : y) - 0.3, (ride ? 0 : z) + R.sym(0.8 * s), R.range(1.0, 1.8), fs, fs * 0.9);
          if (ride) o.floor = e.anchor;
          o.vy = R.range(0.2, 0.8) * Math.sqrt(s); o.vx = R.sym(0.3) + U.uWind.value.x * 0.4; o.vz = R.sym(0.3); o.drag = 0.5; o.heat = -1; o.a = 0.8; this.glow.emit();
        }
        for (let i = rate(6, true); i > 0; i--) {
          const o = this.smoke.at(P.Smoke, x + R.sym(0.5 * s), y + 1.6 * s, z + R.sym(0.5 * s), R.range(6, 9), 0.9 * s, R.range(4, 6.5) * s);
          o.vy = R.range(2.5, 4); o.vx = R.sym(0.8); o.vz = R.sym(0.8); o.drag = 0.4; o.grav = -0.9;
          const g = R.range(0.015, 0.035); o.r = g; o.g = g; o.b = g; o.a = 0.85 * (0.4 + 0.6 * fade); o.heat = 0.15 * fade; this.smoke.emit();
          if (R.chance(0.5)) { const m = this.glow.at(P.Spark, x, y + 1, z, R.range(1, 2.5), 0.03, 0.015); m.vx = R.sym(1.5); m.vz = R.sym(1.5); m.vy = R.range(3, 7); m.drag = 0.6; m.grav = -0.5; m.g = 0.45; m.b = 0.1; this.glow.emit(); }
        }
        if (e.light) { e.light.position.set(x, y + 1.8, z); e.light.intensity = Math.min(3, 1.5 * s) * fade * (0.75 + 0.25 * Math.sin(now * 23 + x) * Math.sin(now * 7.3)); }
        e.sound?.setPosition(e.pos);
        break;
      }
      case 'smoke': case 'steam': {
        const steam = e.kind === 'steam';
        for (let i = rate(steam ? 8 : 5); i > 0; i--) {
          const o = this.smoke.at(P.Smoke, x, y, z, steam ? 2 : 4.5, 0.3 * s, (steam ? 1.6 : 3) * s);
          o.vy = steam ? 2.5 : 2.8; o.vx = R.sym(0.4); o.vz = R.sym(0.4); o.drag = 0.5; o.grav = -0.6;
          o.r = o.g = o.b = steam ? 0.7 : 0.03 + (1 - e.power) * 0.1; o.a = (steam ? 0.3 : 0.6) * fade; this.smoke.emit();
        }
        break;
      }
      case 'geyser': {
        const h = (0.35 + 0.65 * fade) * (0.92 + 0.08 * Math.sin(now * 9));
        for (let i = rate(90); i > 0; i--) {
          const o = this.smoke.at(P.Water, x + R.sym(0.08), y, z + R.sym(0.08), R.range(1.6, 2.4), 0.06, 0.04);
          o.vy = R.range(12, 17) * h; o.vx = R.sym(1.8); o.vz = R.sym(1.8); o.grav = 13; o.drag = 0.15; o.a = 0.4; o.r = 0.7; o.g = 0.78; o.b = 0.85; this.smoke.emit();
        }
        for (let i = rate(22, true); i > 0; i--) {
          const o = this.smoke.at(P.Mist, x, y + 0.2, z, R.range(1.1, 1.7), 0.15, R.range(0.9, 1.6));
          o.vy = R.range(13, 18) * h; o.vx = R.sym(0.9); o.vz = R.sym(0.9); o.grav = 11; o.drag = 0.9; o.a = 0.32; o.r = 0.72; o.g = 0.78; o.b = 0.84; this.smoke.emit();
          if (R.chance(0.3)) { const m = this.smoke.at(P.Mist, x + R.sym(2.5), e.floor + 0.3, z + R.sym(2.5), 1.8, 0.6, 2); m.vy = 0.8; m.vx = R.sym(1.5); m.vz = R.sym(1.5); m.a = 0.18; m.r = 0.72; m.g = 0.78; m.b = 0.84; this.smoke.emit(); }
        }
        break;
      }
      case 'sparks': {
        if (rate(3) > 0 && R.chance(0.6)) { this.sparks(x, y, z, 14, 6); }
        break;
      }
      case 'collapse': {
        const t = e.age / e.life, S = e.power === 3 ? SURF.brick : SURF.concrete, col = S.dust!;
        const top = e.height * (1 - t * t * 0.9);
        // billowing column
        for (let i = rate(26); i > 0; i--) {
          const a = R.range(0, 6.283), r = s * R.range(0.3, 1.1), hy = R.range(0, 1) ** 1.5 * top;
          const o = this.dust(x + Math.cos(a) * r, y + hy, z + Math.sin(a) * r, s * R.range(0.6, 1.1), col, 0.9, Math.cos(a) * 6, R.range(2, 10), Math.sin(a) * 6, R.range(7, 12), this.big);
          o.drag = 0.8; o.grav = -0.6; o.floor = y; this.big.emit();
          if (R.chance(0.3)) this.billow(this.big, x + Math.cos(a) * s, y + hy * 0.8, z + Math.sin(a) * s, s * R.range(0.8, 1.3), col, Math.cos(a) * 8, 4, Math.sin(a) * 8, 5, y);
        }
        // pyroclastic surge along the ground
        for (let i = rate(30, true); i > 0; i--) {
          const a = R.range(0, 6.283), ca = Math.cos(a), sa = Math.sin(a), sp = R.range(14, 34) * (0.6 + s / 40);
          const o = this.dust(x + ca * s, y + 2, z + sa * s, s * R.range(0.45, 0.8) + 4, col, 0.9, ca * sp, R.range(0.5, 4), sa * sp, R.range(6, 11), this.big);
          o.drag = 0.55; o.grav = -0.5; o.floor = y; this.big.emit();
        }
        const nc = this.n(90 * dt * 1.5 + 0.5);
        for (let i = 0; i < nc; i++) {
          const a = R.range(0, 6.283), ca = Math.cos(a), sa = Math.sin(a), glass = e.power === 2 && R.chance(0.5);
          const T = glass ? SURF.glass : S;
          this.debris.add(R.pick(T.shapes), x + ca * s * 0.8, y + R.range(0.2, 1) * top, z + sa * s * 0.8, ca * R.range(3, 14), R.range(-2, 8), sa * R.range(3, 14),
            glass ? R.range(0.3, 0.9) : R.range(0.4, 1.6) * (R.chance(0.15) ? 2.5 : 1) * clamp(s / 12, 0.7, 2), R.pick(T.col), y, R.range(10, 18));
        }
        if (e.power === 2 && R.chance(0.5)) this.glints(x + R.sym(s), y + R.range(0, top), z + R.sym(s), 10, s * 0.5, 8);
        if (R.chance(dt * 3)) this.sparks(x + R.sym(s), y + R.range(2, top), z + R.sym(s), 20, 12);
        break;
      }
    }
  }

  dispose() { this.clearEmitters(); this.calm.dispose(); this.root.remove(this.smoke.mesh, this.big.mesh, this.glow.mesh, this.decals); }
}
