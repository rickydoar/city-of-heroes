import * as THREE from 'three';
import type { PowerId, Quality } from '@/contracts';
import type { HeroModel } from '../model';
import { NOISE } from '../glsl';
import { Particles, spriteAtlas, SMOKE, FLAME, SPARK, WISP } from './particles';
import { Ribbons, Trail, bolt } from './ribbons';

export interface AuraStyle { c1: number; c2: number; style: number; shell: number; flow: [number, number, number]; rim: number; light: number }
/** style: 0 steady, 1 fire flicker, 2 electric, 3 pulse. shell: body sheath strength. */
export const STYLES: Record<PowerId, AuraStyle> = {
  strength: { c1: 0xff8a3c, c2: 0xffd2a0, style: 0, shell: 0.15, flow: [0, 1.5, 0], rim: 0.25, light: 0.2 },
  flight: { c1: 0x9fd4ff, c2: 0xffffff, style: 0, shell: 0.18, flow: [0, 0, -4], rim: 0.3, light: 0.2 },
  speed: { c1: 0xffc23c, c2: 0xff6a2a, style: 2, shell: 0.24, flow: [0, 0.5, -6], rim: 0.45, light: 0.5 },
  earth: { c1: 0xd99a4e, c2: 0xffcf8a, style: 0, shell: 0.0, flow: [0, 1, 0], rim: 0.15, light: 0.1 },
  telekinesis: { c1: 0xc070ff, c2: 0xff9ae8, style: 3, shell: 0.36, flow: [0, 1.2, 0], rim: 0.6, light: 0.6 },
  gravity: { c1: 0x6a5cff, c2: 0xb8a8ff, style: 3, shell: 0.42, flow: [0, -1.5, 0], rim: 0.7, light: 0.6 },
  shadow: { c1: 0x8a4dff, c2: 0x3a1a80, style: 3, shell: 0.3, flow: [0, 1.4, 0], rim: 0.5, light: 0.3 },
  energy: { c1: 0x40c8ff, c2: 0xd0f4ff, style: 0, shell: 0.6, flow: [0, 2.5, 0], rim: 0.8, light: 1 },
  fire: { c1: 0xff6a1a, c2: 0xffc860, style: 1, shell: 0.54, flow: [0, 3.2, 0], rim: 0.7, light: 1.2 },
  ice: { c1: 0x7fd8ff, c2: 0xe8fbff, style: 0, shell: 0.3, flow: [0, -1, 0], rim: 0.6, light: 0.5 },
  lightning: { c1: 0x5aa8ff, c2: 0xd8ecff, style: 2, shell: 0.36, flow: [0, 5, 0], rim: 0.7, light: 1 },
  radiation: { c1: 0x7dff4a, c2: 0xe0ff9a, style: 3, shell: 0.48, flow: [0, 0.8, 0], rim: 0.7, light: 0.9 },
};

const R = Math.random, rr = (a: number, b: number) => a + R() * (b - a);
const _p = new THREE.Vector3(), _q = new THREE.Vector3(), _d = new THREE.Vector3(), _m = new THREE.Matrix4(), _e = new THREE.Euler(), _qt = new THREE.Quaternion(), _sc = new THREE.Vector3();
const C = (h: number) => new THREE.Color(h);
const FIRE0 = C(0xff9a30), FIRE1 = C(0xa01c05), EMBER = C(0xff8a2a), SMOKEC = C(0x2a2624), DUST = C(0x8a7a68), MIST = C(0xcfe6f5), DARK = C(0x0c0812), STEAM = C(0xd8d4d0), WHITE = C(0xffffff);

/** Body sample points: [bone, offset, tier] tier 0 = hands (always), 1 = limbs, 2 = whole body. */
const EMITTERS: [string, number, number, number, number][] = [
  ['hand_l', 0, -0.08, 0, 0], ['hand_r', 0, -0.08, 0, 0], ['lowerarm_l', 0, -0.14, 0, 0.15], ['lowerarm_r', 0, -0.14, 0, 0.15],
  ['upperarm_l', 0, -0.12, 0, 0.3], ['upperarm_r', 0, -0.12, 0, 0.3], ['spine_03', 0, 0.08, 0.1, 0.4], ['spine_03', 0, 0.05, -0.12, 0.5],
  ['calf_l', 0, -0.2, 0, 0.45], ['calf_r', 0, -0.2, 0, 0.45], ['foot_l', 0, 0, -0.05, 0.55], ['foot_r', 0, 0, -0.05, 0.55],
  ['thigh_l', 0, -0.2, 0, 0.6], ['thigh_r', 0, -0.2, 0, 0.6], ['spine_01', 0, 0, 0.1, 0.5],
];

function rockGeo(sharp: boolean) {
  const g = sharp ? new THREE.OctahedronGeometry(1, 0) : new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    _p.fromBufferAttribute(p, i);
    const k = 0.75 + 0.35 * Math.sin(_p.x * 12.9 + _p.y * 78.2 + _p.z * 37.7) * Math.sin(_p.x * 4.1 + _p.z * 9.3);
    if (sharp) _p.multiply(_sc.set(0.35, 1.4, 0.35)); else _p.multiplyScalar(k).multiply(_sc.set(1, 0.75, 0.9));
    p.setXYZ(i, _p.x, _p.y, _p.z);
  }
  const ng = g.index ? g.toNonIndexed() : g; ng.computeVertexNormals(); return ng;
}

export class HeroFx {
  readonly group = new THREE.Group();
  readonly add: Particles; readonly alpha: Particles; readonly ribbons = new Ribbons();
  power: PowerId | null = null;
  readonly color = new THREE.Color(0.4, 0.8, 1); readonly color2 = new THREE.Color(1, 1, 1);
  level = 0; // 0..1 mastery
  amount = 0; // overall visibility
  boost = 0;
  private budget: number;
  private acc = 0; private time = 0;
  private emit: { o: THREE.Object3D; tier: number; w: THREE.Vector3 }[] = [];
  private shell: THREE.SkinnedMesh; private shellU: Record<string, THREE.IUniform>;
  private rocks: THREE.InstancedMesh; private shards: THREE.InstancedMesh;
  private seeds = Array.from({ length: 40 }, () => [R() * 6.28, rr(0.55, 1.25), rr(0.2, 1.9), rr(0.5, 1.4), rr(0.5, 1.5), R() * 6]);
  private arcs: { pts: Float32Array; n: number; life: number; w: number }[] = [];
  private arcT = 0;
  private trails = [new Trail(8), new Trail(8), new Trail(8), new Trail(8)];
  private trailOn = [0, 0, 0, 0]; private trailDelay = [0, 0, 0, 0];
  private last = new THREE.Vector3(); private carry = new THREE.Vector3(); private vel = new THREE.Vector3();
  private tmpC = new THREE.Color();

  constructor(private model: HeroModel, quality: Quality, attach: (bone: string, x: number, y: number, z: number) => THREE.Object3D) {
    this.budget = { low: 0.35, medium: 0.6, high: 1, ultra: 1.4 }[quality] ?? 1;
    const tex = spriteAtlas();
    this.add = new Particles(Math.round(1400 * this.budget), true, tex);
    this.alpha = new Particles(Math.round(600 * this.budget), false, tex);
    this.group.name = 'heroFx';
    this.group.add(this.alpha.mesh, this.add.mesh, this.ribbons.mesh);
    for (const [b, x, y, z, tier] of EMITTERS) this.emit.push({ o: attach(b, x, y, z), tier, w: new THREE.Vector3() });

    // energy sheath hugging the skinned body
    const src = model.hero.find((m) => m.name === 'suit')!;
    this.shellU = { uTime: model.u.uTime, uCol: { value: this.color }, uCol2: { value: this.color2 }, uAmt: { value: 0 }, uFlow: { value: new THREE.Vector3() }, uGrow: { value: 0.03 }, uReach: { value: 0 } };
    const sm = new THREE.ShaderMaterial({
      uniforms: this.shellU, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `#include <common>
#include <skinning_pars_vertex>
uniform float uGrow, uTime; uniform vec3 uFlow; varying vec3 vP; varying vec3 vN; varying vec3 vV;
${NOISE}
void main(){
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  vP = position;
  float n = hNoise(position * 6.0 - uFlow * uTime);
  transformed += normalize(objectNormal) * uGrow * (0.5 + n * 1.5);
  vec4 mv = modelViewMatrix * vec4(transformed, 1.0);
  vN = normalize(normalMatrix * objectNormal); vV = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: `uniform float uTime, uAmt, uReach; uniform vec3 uCol, uCol2, uFlow; varying vec3 vP; varying vec3 vN; varying vec3 vV;
${NOISE}
void main(){
  float fr = 1.0 - abs(dot(normalize(vN), normalize(vV)));
  vec3 q = vP * vec3(7.0, 4.0, 7.0) - uFlow * uTime;
  float n = hFbm(q + hNoise(q * 1.7) * 0.8);
  float fil = smoothstep(0.55, 0.85, n) ;
  // spreads inward from the hands as mastery grows
  float reach = smoothstep(uReach + 0.1, uReach - 0.25, 0.62 - abs(vP.x));
  float edge = smoothstep(0.0, 0.5, fr) * (1.0 - smoothstep(0.75, 1.0, fr));
  float a = fil * fil * (0.3 + edge) * 1.4 * uAmt * reach;
  gl_FragColor = vec4(mix(uCol, uCol2, fil * fil) * a, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    });
    this.shell = new THREE.SkinnedMesh(src.geometry, sm);
    this.shell.frustumCulled = false; this.shell.renderOrder = 9; this.shell.visible = false;
    model.root.add(this.shell); this.shell.bind(model.skeleton, src.bindMatrix);

    this.rocks = new THREE.InstancedMesh(rockGeo(false), new THREE.MeshStandardMaterial({ color: 0x6e655c, roughness: 0.95, flatShading: true }), 40);
    this.shards = new THREE.InstancedMesh(rockGeo(true), new THREE.MeshStandardMaterial({ color: 0xbfe8ff, roughness: 0.08, metalness: 0.1, emissive: 0x2a6a90, emissiveIntensity: 0.8, transparent: true, opacity: 0.85, flatShading: true }), 40);
    for (const m of [this.rocks, this.shards]) { m.frustumCulled = false; m.count = 0; m.castShadow = false; this.group.add(m); }
    for (let i = 0; i < 40; i++) this.rocks.setColorAt(i, this.tmpC.setHSL(0.08, 0.1, rr(0.5, 1)));
  }

  set(power: PowerId | null, color: THREE.ColorRepresentation, level: number, color2?: THREE.ColorRepresentation) {
    this.power = power; this.level = THREE.MathUtils.clamp(level, 0, 1);
    if (!power) return;
    const st = STYLES[power] ?? STYLES.energy;
    this.color.set(color ?? st.c1);
    if (color2 !== undefined) this.color2.set(color2); else this.color2.set(st.c2);
    // keep a usable emissive hue even for very dark picks
    const hsl = { h: 0, s: 0, l: 0 }; this.color.getHSL(hsl);
    if (hsl.l < 0.35) this.color.setHSL(hsl.h, Math.max(hsl.s, 0.6), 0.5);
    (this.shellU.uFlow.value as THREE.Vector3).fromArray(st.flow);
  }

  trail(i: number, t = 0.25, delay = 0) { this.trails[i].reset(); this.trailOn[i] = t; this.trailDelay[i] = delay; }

  private pick(level: number) {
    for (let k = 0; k < 6; k++) { const e = this.emit[(R() * this.emit.length) | 0]; if (e.tier <= level) return e.w; }
    return this.emit[(R() * 2) | 0].w;
  }

  /** One-off bursts. */
  dust(p: THREE.Vector3, n: number, speed: number, size = 0.5, s = 1) {
    n = Math.ceil(n * this.budget);
    for (let i = 0; i < n; i++) {
      const a = R() * 6.283, v = speed * rr(0.4, 1) * s;
      this.alpha.emit({ x: p.x + Math.cos(a) * 0.2 * s, y: p.y + 0.1 * s, z: p.z + Math.sin(a) * 0.2 * s, vx: Math.cos(a) * v, vy: rr(0.2, 1.2) * s, vz: Math.sin(a) * v, life: rr(0.8, 1.8), size: size * 0.4 * s, size1: size * rr(1.2, 2.2) * s, color: DUST, alpha: 0.35, sprite: SMOKE, drag: 3, spin: rr(-1, 1), grav: -0.2 });
    }
  }
  burst(p: THREE.Vector3, n: number, speed: number, s = 1, color = this.color) {
    n = Math.ceil(n * this.budget);
    for (let i = 0; i < n; i++) {
      _d.randomDirection().multiplyScalar(speed * rr(0.3, 1) * s);
      this.add.emit({ x: p.x, y: p.y, z: p.z, vx: _d.x, vy: _d.y, vz: _d.z, life: rr(0.3, 0.9), size: rr(0.015, 0.035) * s, size1: 0.005, color: this.color2, color1: color, power: 5, drag: 2.5, grav: 4, stretch: 0.04 });
    }
    for (let i = 0; i < Math.min(n / 8, 8); i++) {
      _d.randomDirection().multiplyScalar(speed * 0.25 * s);
      this.add.emit({ x: p.x, y: p.y, z: p.z, vx: _d.x, vy: _d.y, vz: _d.z, life: rr(0.4, 0.8), size: 0.3 * s, size1: 1.1 * s, color, power: 1.0, alpha: 0.25, sprite: SMOKE, drag: 3, spin: rr(-2, 2) });
    }
  }
  /** Motes converging on the body during the transformation. */
  gather(center: THREE.Vector3, n: number, s: number) {
    for (let i = 0; i < n * this.budget; i++) {
      _d.randomDirection(); const r = rr(1.2, 2.6) * s, life = rr(0.4, 0.7);
      _q.set(-_d.z, 0, _d.x).multiplyScalar(3 * s);
      this.add.emit({ x: center.x + _d.x * r, y: center.y + _d.y * r, z: center.z + _d.z * r, vx: (-_d.x * r) / life + _q.x, vy: (-_d.y * r) / life, vz: (-_d.z * r) / life + _q.z, life, size: 0.02 * s, size1: 0.008, color: this.color, color1: this.color2, power: 5, stretch: 0.05, follow: 1 });
    }
  }
  arc(a: THREE.Vector3, b: THREE.Vector3, w = 0.03, life = 0.12) {
    const pts = new Float32Array(17 * 3); this.arcs.push({ pts, n: bolt(pts, a, b, 0.35), life, w });
  }

  update(dt: number, root: THREE.Vector3, cam: THREE.Vector3, s: number, grounded: boolean, hands: THREE.Vector3[]) {
    this.time += dt;
    this.carry.subVectors(root, this.last); this.last.copy(root);
    if (this.carry.lengthSq() > 400) { this.carry.set(0, 0, 0); this.trails.forEach((t) => t.reset()); }
    if (dt > 0) this.vel.lerp(_d.copy(this.carry).divideScalar(dt), 0.2);
    const speed = this.vel.length();
    for (const e of this.emit) e.o.getWorldPosition(e.w);
    const L = this.level, A = this.amount * (this.power ? 1 : 0);
    const st = this.power ? STYLES[this.power] ?? STYLES.energy : null;
    const I = A * (0.12 + 0.44 * L + 0.44 * L * L + this.boost * 0.6);

    // sheath
    const sh = st ? st.shell * A * (THREE.MathUtils.smoothstep(L, 0.25, 1) * 1.1 + this.boost * 0.6) : 0;
    this.shell.visible = sh > 0.01;
    this.shellU.uAmt.value = sh * 0.8; this.shellU.uGrow.value = 0.02 + 0.04 * L + 0.02 * this.boost; this.shellU.uReach.value = 0.1 + L * 0.8 + this.boost * 0.2;

    if (st && A > 0.02) this.emitAura(dt, root, s, L, I, grounded, speed);
    this.orbit(root, s, L, A);

    // ribbons
    const rb = this.ribbons; rb.cam.copy(cam); rb.begin();
    for (let i = this.arcs.length - 1; i >= 0; i--) {
      const a = this.arcs[i]; a.life -= dt;
      if (a.life <= 0) { this.arcs.splice(i, 1); continue; }
      rb.strip(a.pts, a.n, a.w * s, this.color, 6, () => Math.min(1, a.life * 12));
    }
    const fast = this.power && (this.power === 'speed' || this.power === 'flight' || this.power === 'lightning' || this.power === 'fire' || this.power === 'energy') ? THREE.MathUtils.smoothstep(speed, 10, 30) * A * (0.3 + 0.7 * L) : 0;
    for (let i = 0; i < 4; i++) {
      if (this.trailDelay[i] > 0) this.trailDelay[i] -= dt; else this.trailOn[i] -= dt;
      const on = Math.max(this.trailOn[i] > 0 && this.trailDelay[i] <= 0 ? Math.min(1, this.trailOn[i] * 8) : 0, fast);
      if (on > 0.01) { this.trails[i].push(hands[i]); this.trails[i].draw(rb, 0.06 * s, this.power ? this.color : WHITE, this.power ? 1.6 : 0.5, on * (this.power ? 0.6 : 0.18)); }
      else this.trails[i].reset();
    }
    rb.end();

    this.add.update(dt, this.carry); this.alpha.update(dt, this.carry);
  }

  private orbit(root: THREE.Vector3, s: number, L: number, A: number) {
    const pw = this.power;
    const kind = pw === 'earth' || pw === 'gravity' || pw === 'telekinesis' ? this.rocks : pw === 'ice' ? this.shards : null;
    this.rocks.count = this.shards.count = 0;
    if (!kind || A < 0.05) return;
    const n = Math.min(40, Math.floor((pw === 'earth' ? 3 + L * 15 : pw === 'ice' ? L * 12 : L * 10) * Math.max(0.5, this.budget)));
    for (let i = 0; i < n; i++) {
      const [a0, r0, y0, sp, sz, ph] = this.seeds[i];
      const disc = pw === 'gravity';
      const ang = a0 + this.time * sp * (disc ? 2.2 / r0 : pw === 'earth' ? 0.7 : 0.9);
      const rad = (disc ? 0.7 + r0 * 0.6 : 0.45 + r0 * 0.45 * (0.5 + L)) * s;
      const x = Math.cos(ang) * rad, z = Math.sin(ang) * rad; let y = (disc ? 1.05 : 0.3 + y0 * 0.8 + Math.sin(this.time + ph) * 0.08) * s;
      if (disc) y += x * 0.3;
      const size = (pw === 'earth' ? 0.02 + 0.035 * L : pw === 'ice' ? 0.045 : 0.022) * sz * s * A;
      _e.set(this.time * sp + ph, this.time * 0.7 * sp, ph); _qt.setFromEuler(_e);
      kind.setMatrixAt(i, _m.compose(_p.set(root.x + x, root.y + y, root.z + z), _qt, _sc.setScalar(size)));
    }
    kind.count = n; kind.instanceMatrix.needsUpdate = true;
  }

  private emitAura(dt: number, root: THREE.Vector3, s: number, L: number, I: number, grounded: boolean, speed: number) {
    const rate: Partial<Record<PowerId, number>> = { fire: 220, ice: 30, lightning: 40, energy: 80, radiation: 55, shadow: 70, earth: 14, strength: 12, flight: 40, speed: 40, telekinesis: 36, gravity: 60 };
    const pw = this.power!;
    this.acc += (rate[pw] ?? 40) * I * this.budget * dt * (1 + Math.min(speed / 15, 1.5));
    const c1 = this.color, c2 = this.color2, reach = L + this.boost * 0.4;
    const fol = speed > 8 ? 0.6 : 0.85;
    let guard = 60;
    while (this.acc >= 1 && guard-- > 0) {
      this.acc -= 1;
      const e = this.pick(reach), j = 0.07 * s;
      const x = e.x + rr(-j, j), y = e.y + rr(-j, j), z = e.z + rr(-j, j);
      const g = 0.6 + L * 0.8;
      switch (pw) {
        case 'fire':
          this.add.emit({ x, y: y + 0.05 * s, z, vx: rr(-0.2, 0.2), vy: rr(0.9, 2.0) * s, vz: rr(-0.2, 0.2), life: rr(0.3, 0.6), size: rr(0.1, 0.18) * g * s, size1: rr(0.14, 0.26) * g * s, color: FIRE0, color1: FIRE1, power: 1.7, alpha: 0.4, sprite: R() < 0.6 ? FLAME : SMOKE, turb: 4, spin: rr(-1.5, 1.5), follow: fol });
          if (R() < 0.25) this.add.emit({ x, y, z, vx: rr(-0.6, 0.6), vy: rr(1, 3), vz: rr(-0.6, 0.6), life: rr(0.8, 1.8), size: 0.012 * s, size1: 0.004, color: EMBER, color1: FIRE1, power: 6, turb: 4, stretch: 0.02, follow: 0.3 });
          if (R() < 0.08 * g) this.alpha.emit({ x, y: y + 0.2, z, vy: 1.2, life: rr(1, 1.8), size: 0.1 * s, size1: 0.5 * s, color: SMOKEC, alpha: 0.25, sprite: SMOKE, spin: 0.5, turb: 1 });
          break;
        case 'ice':
          this.alpha.emit({ x, y, z, vx: rr(-0.2, 0.2), vy: rr(-0.6, -0.2), vz: rr(-0.2, 0.2), life: rr(1, 1.6), size: 0.06 * s, size1: 0.3 * g * s, color: MIST, alpha: 0.13, sprite: SMOKE, drag: 1, spin: rr(-0.6, 0.6), follow: 0.5 });
          if (R() < 0.5) this.add.emit({ x: x + rr(-0.2, 0.2) * g, y: y + rr(-0.2, 0.2), z: z + rr(-0.2, 0.2) * g, vy: -0.3, life: rr(0.5, 1.2), size: 0.018 * s, size1: 0, color: c2, color1: c1, power: 4, turb: 1, follow: 0.7 });
          if (grounded && L > 0.4 && R() < 0.15) { const a = R() * 6.28; this.alpha.emit({ x: root.x + Math.cos(a) * 0.4 * s, y: root.y + 0.1, z: root.z + Math.sin(a) * 0.4 * s, vx: Math.cos(a) * 0.8, vz: Math.sin(a) * 0.8, life: 2, size: 0.3 * s, size1: 0.8 * s, color: MIST, alpha: 0.1 * L, sprite: SMOKE, drag: 1 }); }
          break;
        case 'lightning':
          _d.randomDirection().multiplyScalar(rr(1, 4));
          this.add.emit({ x, y, z, vx: _d.x, vy: _d.y, vz: _d.z, life: rr(0.1, 0.3), size: 0.012 * s, size1: 0.004, color: c2, color1: c1, power: 6, stretch: 0.03, grav: 3, follow: fol });
          break;
        case 'energy': case 'radiation': case 'telekinesis': {
          const rad = pw === 'radiation';
          this.add.emit({ x, y, z, vx: rr(-0.3, 0.3), vy: rr(0.3, rad ? 0.8 : 1.6), vz: rr(-0.3, 0.3), life: rr(0.6, rad ? 2 : 1.2), size: rr(0.012, 0.03) * s, size1: 0, color: c2, color1: c1, power: 4, turb: 2.5, stretch: pw === 'energy' ? 0.04 : 0, follow: fol });
          if (pw === 'telekinesis' && R() < 0.5) {
            const a = R() * 6.28, r = rr(0.5, 1.1) * g * s;
            this.add.emit({ x: root.x + Math.cos(a) * r, y: root.y + rr(0.3, 1.9) * s, z: root.z + Math.sin(a) * r, vx: -Math.sin(a) * 1.2, vy: 0.2, vz: Math.cos(a) * 1.2, life: rr(0.8, 1.5), size: 0.02 * s, size1: 0.005, color: c2, color1: c1, power: 3, turb: 1.5, follow: 1 });
          }
          if (R() < 0.1 + 0.25 * L) this.add.emit({ x, y, z, vy: rad ? 0.3 : 0.9, life: rr(0.5, 1.0), size: 0.08 * g * s, size1: 0.22 * g * s, color: c1, power: 1.0, alpha: 0.22, sprite: rad || pw === 'telekinesis' ? SMOKE : FLAME, spin: rr(-1.5, 1.5), follow: fol });
          break;
        }
        case 'gravity': {
          _d.randomDirection(); const r = rr(0.8, 1.6) * g * s, life = rr(0.5, 0.9);
          _p.set(root.x, root.y + 1.1 * s, root.z);
          this.add.emit({ x: _p.x + _d.x * r, y: _p.y + _d.y * r * 0.6, z: _p.z + _d.z * r, vx: (-_d.x * r) / life - _d.z * 2.5, vy: (-_d.y * r * 0.6) / life, vz: (-_d.z * r) / life + _d.x * 2.5, life, size: 0.016 * s, size1: 0.005, color: c1, color1: c2, power: 4, stretch: 0.07, follow: 1 });
          if (R() < 0.12 * g) this.alpha.emit({ x: _p.x + _d.x * r * 0.6, y: _p.y + _d.y * 0.3, z: _p.z + _d.z * r * 0.6, vx: -_d.x * r, vz: -_d.z * r, life: 0.6, size: 0.3 * s, size1: 0.05, color: DARK, alpha: 0.35, sprite: WISP, spin: 3, follow: 1 });
          break;
        }
        case 'shadow':
          this.alpha.emit({ x, y, z, vx: rr(-0.3, 0.3), vy: rr(0.2, 0.9), vz: rr(-0.3, 0.3), life: rr(0.8, 1.6), size: 0.12 * g * s, size1: 0.45 * g * s, color: DARK, alpha: 0.7, sprite: R() < 0.5 ? SMOKE : WISP, turb: 2, spin: rr(-1, 1), drag: 1, follow: 0.6 });
          if (R() < 0.2) this.add.emit({ x, y, z, vy: 0.6, life: 1, size: 0.1 * s, size1: 0.25 * s, color: c1, color1: c2, power: 1.5, alpha: 0.5, sprite: WISP, spin: 1, follow: 0.7 });
          break;
        case 'flight': {
          // air streaming around the body
          const a = R() * 6.28, r = rr(0.35, 0.6 + L * 0.4) * s, sp = rr(3, 6) * s;
          if (R() < 0.8 || !grounded) {
            this.add.emit({ x: root.x + Math.cos(a) * r, y: root.y + rr(0, 1.6) * s * (0.4 + L), z: root.z + Math.sin(a) * r, vx: -Math.sin(a) * sp - this.vel.x * 0.3, vy: rr(1, 3) * s - this.vel.y * 0.3, vz: Math.cos(a) * sp - this.vel.z * 0.3, life: rr(0.25, 0.5), size: 0.012 * s, size1: 0.004, color: WHITE, color1: c1, power: 0.9, alpha: 0.5, stretch: 0.09, follow: 0.8 });
            break;
          }
        }
        // falls through
        case 'earth': case 'strength': {
          if (pw === 'strength' && R() < 0.6) { // heat and breath of exertion off the shoulders
            const h = this.emit[4 + ((R() * 3) | 0)].w;
            if (L > 0.2 || this.boost > 0.2) this.alpha.emit({ x: h.x, y: h.y, z: h.z, vy: rr(0.5, 1), life: rr(0.8, 1.4), size: 0.08 * s, size1: 0.3 * s, color: STEAM, alpha: 0.12, sprite: WISP, turb: 1, follow: 0.5 });
          } else if (grounded) {
            const a = R() * 6.28, r = rr(0.2, 0.6 + L) * s, out = pw === 'flight' ? 2.5 : 0.3;
            this.alpha.emit({ x: root.x + Math.cos(a) * r, y: root.y + 0.08, z: root.z + Math.sin(a) * r, vx: Math.cos(a) * out - (pw === 'flight' ? Math.sin(a) * 2 : 0), vy: rr(0.1, pw === 'earth' ? 0.9 : 0.4), vz: Math.sin(a) * out + (pw === 'flight' ? Math.cos(a) * 2 : 0), life: rr(1, 2), size: 0.15 * s, size1: 0.6 * g * s, color: DUST, alpha: 0.2, sprite: SMOKE, drag: 1.5, spin: 0.4 });
          } else if (pw === 'earth') this.alpha.emit({ x, y, z, vy: -0.5, life: 1, size: 0.06 * s, size1: 0.2 * s, color: DUST, alpha: 0.25, sprite: SMOKE });
          break;
        }
        case 'speed':
          _d.copy(this.vel).multiplyScalar(-0.1);
          this.add.emit({ x, y, z, vx: _d.x + rr(-0.5, 0.5), vy: _d.y + rr(-0.2, 0.6), vz: _d.z + rr(-0.5, 0.5), life: rr(0.15, 0.4), size: 0.014 * s, size1: 0.004, color: c2, color1: c1, power: 5, stretch: 0.06, follow: 0.5 });
          if (grounded && speed > 8 && R() < 0.3) this.alpha.emit({ x: root.x, y: root.y + 0.1, z: root.z, vx: rr(-1, 1), vy: 0.6, vz: rr(-1, 1), life: 1.2, size: 0.2 * s, size1: 0.8 * s, color: DUST, alpha: 0.25, sprite: SMOKE, drag: 2 });
          break;
      }
    }
    if (this.acc > 5) this.acc = 0;
    // crawling arcs
    if (pw === 'lightning' || (pw === 'speed' && L > 0.5) || (pw === 'energy' && L > 0.6)) {
      this.arcT -= dt * (pw === 'lightning' ? 1 : 0.3);
      if (this.arcT <= 0) {
        this.arcT = rr(0.03, 0.5) / (0.3 + I * 2);
        const a = this.pick(reach + 0.15);
        if (grounded && L > 0.5 && R() < 0.25 * L) _q.set(root.x + rr(-1.5, 1.5) * s, root.y, root.z + rr(-1.5, 1.5) * s);
        else if (R() < 0.5) _q.copy(this.pick(reach + 0.3)); else _q.copy(a).add(_d.randomDirection().multiplyScalar(rr(0.2, 0.5 + L * 0.5) * s));
        if (_q.distanceToSquared(a) > 0.01) this.arc(a, _q, rr(0.02, 0.045), rr(0.06, 0.16));
      }
    }
  }

  setLighting(sun: THREE.Color, night: number) {
    const u = this.alpha.mat.uniforms;
    (u.uLight.value as THREE.Color).copy(sun).multiplyScalar(0.9 * (1 - night * 0.85));
    (u.uAmb.value as THREE.Color).setRGB(0.45, 0.5, 0.6).multiplyScalar(1 - night * 0.75);
  }
  dispose() {
    this.add.dispose(); this.alpha.dispose(); this.ribbons.dispose();
    (this.shell.material as THREE.Material).dispose(); this.shell.removeFromParent();
    for (const m of [this.rocks, this.shards]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    this.group.removeFromParent();
  }
}
