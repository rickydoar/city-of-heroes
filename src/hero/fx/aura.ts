import * as THREE from 'three';
import type { PowerId, Quality } from '@/contracts';
import type { HeroModel } from '../model';
import { NOISE } from '../glsl';
import { Particles, additive, SMOKE, FLAME, WISP, PUFF, RING, BALL } from './particles';
import { Ribbons, Trail, bolt } from './ribbons';

export interface AuraStyle { c1: number; c2: number; style: number; shell: number; flow: [number, number, number]; rim: number; light: number }
/** style: 0 steady, 1 fire flicker, 2 electric, 3 pulse. shell: body sheath strength. */
export const STYLES: Record<PowerId, AuraStyle> = {
  strength: { c1: 0xff8a3c, c2: 0xffd2a0, style: 0, shell: 0, flow: [0, 1.5, 0], rim: 0, light: 0 },
  flight: { c1: 0x9fd4ff, c2: 0xffffff, style: 0, shell: 0, flow: [0, 0, -4], rim: 0.1, light: 0 },
  speed: { c1: 0xffc23c, c2: 0xff6a2a, style: 2, shell: 0.15, flow: [0, 0.5, -6], rim: 0.3, light: 0.4 },
  earth: { c1: 0xd99a4e, c2: 0xffcf8a, style: 0, shell: 0, flow: [0, 1, 0], rim: 0, light: 0 },
  telekinesis: { c1: 0xc070ff, c2: 0xff9ae8, style: 3, shell: 0.25, flow: [0, 1.2, 0], rim: 0.4, light: 0.5 },
  gravity: { c1: 0x6a5cff, c2: 0xb8a8ff, style: 3, shell: 0.3, flow: [0, -1.5, 0], rim: 0.5, light: 0.5 },
  shadow: { c1: 0x8a4dff, c2: 0x3a1a80, style: 3, shell: 0.15, flow: [0, 1.4, 0], rim: 0.35, light: 0.25 },
  energy: { c1: 0x40c8ff, c2: 0xd0f4ff, style: 0, shell: 0.45, flow: [0, 2.5, 0], rim: 0.6, light: 1 },
  fire: { c1: 0xff6a1a, c2: 0xffc860, style: 1, shell: 0.35, flow: [0, 3.2, 0], rim: 0.5, light: 1.2 },
  ice: { c1: 0x7fd8ff, c2: 0xe8fbff, style: 0, shell: 0.2, flow: [0, -1, 0], rim: 0.4, light: 0.4 },
  lightning: { c1: 0x5aa8ff, c2: 0xd8ecff, style: 2, shell: 0.25, flow: [0, 5, 0], rim: 0.5, light: 1 },
  radiation: { c1: 0x7dff4a, c2: 0xe0ff9a, style: 3, shell: 0.35, flow: [0, 0.8, 0], rim: 0.5, light: 0.8 },
};
/** Powers that act through the body alone and emit no energy. */
export const PHYSICAL = new Set<PowerId>(['strength', 'flight', 'earth']);

const R = Math.random, rr = (a: number, b: number) => a + R() * (b - a);
const _p = new THREE.Vector3(), _q = new THREE.Vector3(), _d = new THREE.Vector3(), _m = new THREE.Matrix4(), _e = new THREE.Euler(), _qt = new THREE.Quaternion(), _sc = new THREE.Vector3();
const C = (h: number) => new THREE.Color(h);
const FIRE1 = C(0xa01c05), EMBER = C(0xff8a2a), SMOKEC = C(0x3a3634), DUST = C(0x9a8c7c), MIST = C(0xcfe0ea), DARK = C(0x15111c), STEAM = C(0xc8c6c4), WHITE = C(0xffffff);

/** Body sample points: [bone, offset, tier] tier 0 = hands (always), 1 = limbs, 2 = whole body. */
const EMITTERS: [string, number, number, number, number][] = [
  ['hand_l', 0, -0.08, 0, 0], ['hand_r', 0, -0.08, 0, 0], ['lowerarm_l', 0, -0.14, 0, 0.15], ['lowerarm_r', 0, -0.14, 0, 0.15],
  ['upperarm_l', 0, -0.12, 0, 0.3], ['upperarm_r', 0, -0.12, 0, 0.3], ['spine_03', 0, 0.08, 0.1, 0.4], ['spine_03', 0, 0.05, -0.12, 0.5],
  ['calf_l', 0, -0.2, 0, 0.45], ['calf_r', 0, -0.2, 0, 0.45], ['foot_l', 0, 0, -0.05, 0.55], ['foot_r', 0, 0, -0.05, 0.55],
  ['thigh_l', 0, -0.2, 0, 0.6], ['thigh_r', 0, -0.2, 0, 0.6], ['spine_01', 0, 0, 0.1, 0.5],
];

export interface FxAssets { atlas: THREE.Texture; rock: THREE.BufferGeometry; rockMap: THREE.Texture; rockN: THREE.Texture; iceMap: THREE.Texture; iceN: THREE.Texture }

export async function loadFxAssets(base: string): Promise<FxAssets> {
  const L = new THREE.TextureLoader();
  const T = (f: string, srgb = false, rep = true) => L.loadAsync(base + f).then((t) => {
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return t;
  });
  const [atlas, rockMap, rockN, iceMap, iceN, r] = await Promise.all([T('fx.jpg', false, false), T('rock.jpg', true), T('rock_n.jpg'), T('ice.jpg', true), T('ice_n.jpg'),
    fetch(base + 'rock.json').then((x) => x.json() as Promise<{ p: number[]; i: number[] }>)]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(r.p, 3)); g.setIndex(r.i);
  const rock = g.toNonIndexed(); g.dispose();
  rock.computeVertexNormals();
  // box-projected UVs per face
  const P = rock.attributes.position, N = rock.attributes.normal, uv = new Float32Array(P.count * 2);
  for (let i = 0; i < P.count; i += 3) {
    const ax = Math.abs(N.getX(i)), ay = Math.abs(N.getY(i)), az = Math.abs(N.getZ(i));
    for (let k = i; k < i + 3; k++) {
      const x = P.getX(k), y = P.getY(k), z = P.getZ(k);
      uv[k * 2] = (ax > ay && ax > az ? z : x) * 0.6; uv[k * 2 + 1] = (ay > ax && ay > az ? z : y) * 0.6;
    }
  }
  rock.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return { atlas, rock, rockMap, rockN, iceMap, iceN };
}

/** Irregular six-sided ice crystal. */
function shardGeo() {
  const pts: number[] = [], ring: THREE.Vector3[][] = [[], []];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2, r = rr(0.22, 0.36);
    ring[0].push(new THREE.Vector3(Math.cos(a) * r, rr(-0.5, -0.2), Math.sin(a) * r));
    ring[1].push(new THREE.Vector3(Math.cos(a) * r * 0.85, rr(0.3, 0.6), Math.sin(a) * r * 0.85));
  }
  const top = new THREE.Vector3(0.06, 1.3, 0.03), bot = new THREE.Vector3(-0.04, -1.0, 0);
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => pts.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  for (let i = 0; i < 6; i++) {
    const j = (i + 1) % 6, [a, b, c, d] = [ring[0][i], ring[0][j], ring[1][i], ring[1][j]];
    tri(a, c, b); tri(b, c, d); tri(c, top, d); tri(a, b, bot);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  const uv: number[] = []; for (let i = 0; i < pts.length; i += 3) uv.push(pts[i] + pts[i + 2], pts[i + 1] * 0.5);
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
  return g;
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

  constructor(model: HeroModel, quality: Quality, attach: (bone: string, x: number, y: number, z: number) => THREE.Object3D, private assets: FxAssets) {
    this.budget = { low: 0.35, medium: 0.6, high: 1, ultra: 1.4 }[quality] ?? 1;
    this.add = new Particles(Math.round(1200 * this.budget), true, assets.atlas);
    this.alpha = new Particles(Math.round(400 * this.budget), false, assets.atlas);
    this.group.name = 'heroFx';
    this.group.add(this.alpha.mesh, this.add.mesh, this.ribbons.mesh);
    for (const [b, x, y, z, tier] of EMITTERS) this.emit.push({ o: attach(b, x, y, z), tier, w: new THREE.Vector3() });

    // energy sheath hugging the skinned body
    const src = model.hero.find((m) => m.name === 'suit')!;
    this.shellU = { uTime: model.u.uTime, uCol: { value: this.color }, uCol2: { value: this.color2 }, uAmt: { value: 0 }, uFlow: { value: new THREE.Vector3() }, uGrow: { value: 0.03 }, uReach: { value: 0 } };
    const sm = new THREE.ShaderMaterial({
      uniforms: this.shellU, transparent: true, depthWrite: false,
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
  float fil = smoothstep(0.45, 0.9, n) ;
  // spreads inward from the hands as mastery grows
  float reach = smoothstep(uReach + 0.1, uReach - 0.25, 0.62 - abs(vP.x));
  float edge = smoothstep(0.0, 0.5, fr) * (1.0 - smoothstep(0.75, 1.0, fr));
  float a = fil * fil * (0.15 + edge) * 1.2 * uAmt * reach;
  gl_FragColor = vec4(mix(uCol, uCol2, fil * fil) * a, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    });
    this.shell = new THREE.SkinnedMesh(src.geometry, additive(sm));
    this.shell.frustumCulled = false; this.shell.renderOrder = 9; this.shell.visible = false;
    model.root.add(this.shell); this.shell.bind(model.skeleton, src.bindMatrix);

    this.rocks = new THREE.InstancedMesh(assets.rock, new THREE.MeshStandardMaterial({ map: assets.rockMap, normalMap: assets.rockN, roughness: 0.92 }), 40);
    this.shards = new THREE.InstancedMesh(shardGeo(), new THREE.MeshStandardMaterial({ map: assets.iceMap, normalMap: assets.iceN, color: 0xd8ecf8, roughness: 0.12, metalness: 0.2, emissive: 0x1c4a66, emissiveIntensity: 0.6, envMapIntensity: 1.5 }), 40);
    this.shell.userData.noGhost = true;
    for (const m of [this.rocks, this.shards]) { m.frustumCulled = false; m.count = 0; m.castShadow = false; this.group.add(m); }
    for (let i = 0; i < 40; i++) this.rocks.setColorAt(i, this.tmpC.setScalar(rr(0.6, 1)));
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
    if (n >= 20) this.alpha.emit({ x: p.x, y: p.y, z: p.z, life: 1.6, size: speed * 0.22 * s, size1: speed * 0.32 * s, color: DUST, alpha: 0.7, sprite: RING });
    n = Math.ceil(n * 0.5 * this.budget);
    for (let i = 0; i < n; i++) {
      const a = R() * 6.283, v = speed * rr(0.4, 1) * s;
      this.alpha.emit({ x: p.x + Math.cos(a) * 0.2 * s, y: p.y + 0.25 * s, z: p.z + Math.sin(a) * 0.2 * s, vx: Math.cos(a) * v, vy: rr(0.2, 1.0) * s, vz: Math.sin(a) * v, life: rr(1.0, 1.8), size: size * 0.6 * s, size1: size * rr(1.3, 2.0) * s, color: DUST, alpha: 0.45, sprite: PUFF, drag: 3, spin: rr(-0.5, 0.5), grav: -0.2 });
    }
  }
  burst(p: THREE.Vector3, n: number, speed: number, s = 1, color = this.color) {
    n = Math.ceil(n * this.budget);
    for (let i = 0; i < n; i++) {
      _d.randomDirection().multiplyScalar(speed * rr(0.3, 1) * s);
      this.add.emit({ x: p.x, y: p.y, z: p.z, vx: _d.x, vy: _d.y, vz: _d.z, life: rr(0.3, 0.9), size: rr(0.012, 0.028) * s, size1: 0.005, color: this.color2, color1: color, power: 4, drag: 2.5, grav: 4, stretch: 0.04 });
    }
    for (let i = 0; i < Math.min(n / 12, 6); i++) {
      _d.randomDirection().multiplyScalar(speed * 0.25 * s);
      this.add.emit({ x: p.x, y: p.y, z: p.z, vx: _d.x, vy: _d.y, vz: _d.z, life: rr(0.4, 0.7), size: 0.25 * s, size1: 0.8 * s, color, power: 1.2, alpha: 0.5, sprite: BALL, drag: 3, spin: rr(-2, 2) });
    }
  }
  /** Motes converging on the body during the transformation. */
  gather(center: THREE.Vector3, n: number, s: number) {
    for (let i = 0; i < n * this.budget; i++) {
      _d.randomDirection(); const r = rr(1.2, 2.6) * s, life = rr(0.4, 0.7);
      _q.set(-_d.z, 0, _d.x).multiplyScalar(3 * s);
      this.add.emit({ x: center.x + _d.x * r, y: center.y + _d.y * r, z: center.z + _d.z * r, vx: (-_d.x * r) / life + _q.x, vy: (-_d.y * r) / life, vz: (-_d.z * r) / life + _q.z, life, size: 0.02 * s, size1: 0.008, color: this.color, color1: this.color2, power: 4, stretch: 0.05, follow: 1 });
    }
  }
  arc(a: THREE.Vector3, b: THREE.Vector3, w = 0.03, life = 0.12) {
    const pts = new Float32Array(33 * 3); this.arcs.push({ pts, n: bolt(pts, a, b, 0.4, 5), life, w });
    if (a.distanceToSquared(b) > 0.2) { // fork
      const k = (8 + ((R() * 14) | 0)) * 3, f = new Float32Array(17 * 3);
      _p.set(pts[k], pts[k + 1], pts[k + 2]);
      const e = _d.subVectors(b, a).multiplyScalar(0.35).add(_sc.randomDirection().multiplyScalar(a.distanceTo(b) * 0.3)).add(_p);
      this.arcs.push({ pts: f, n: bolt(f, _p, e, 0.4), life: life * 0.8, w: w * 0.5 });
    }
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
      rb.strip(a.pts, a.n, a.w * s, this.color, 5, () => Math.min(1, a.life * 12), (t) => 1 - t * 0.6);
    }
    const fast = this.power && (this.power === 'speed' || this.power === 'lightning' || this.power === 'fire' || this.power === 'energy') ? THREE.MathUtils.smoothstep(speed, 10, 30) * A * (0.3 + 0.7 * L) : 0;
    for (let i = 0; i < 4; i++) {
      if (this.trailDelay[i] > 0) this.trailDelay[i] -= dt; else this.trailOn[i] -= dt;
      const on = Math.max(this.trailOn[i] > 0 && this.trailDelay[i] <= 0 ? Math.min(1, this.trailOn[i] * 8) : 0, fast);
      if (on > 0.01) { this.trails[i].push(hands[i]); const lit = !!this.power && !PHYSICAL.has(this.power);
        this.trails[i].draw(rb, 0.05 * s, lit ? this.color : WHITE, lit ? 1.6 : 0.5, on * (lit ? 0.5 : 0.15)); }
      else this.trails[i].reset();
    }
    rb.end();

    this.alpha.mat.uniforms.uFloor.value = grounded ? root.y : -1e5;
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
      const size = (pw === 'earth' ? 0.025 + 0.04 * L : pw === 'ice' ? 0.05 : 0.025) * sz * s * A;
      _e.set(this.time * sp + ph, this.time * 0.7 * sp, ph); _qt.setFromEuler(_e);
      kind.setMatrixAt(i, _m.compose(_p.set(root.x + x, root.y + y, root.z + z), _qt, _sc.setScalar(size)));
    }
    kind.count = n; kind.instanceMatrix.needsUpdate = true;
  }

  private emitAura(dt: number, root: THREE.Vector3, s: number, L: number, I: number, grounded: boolean, speed: number) {
    const rate: Record<PowerId, number> = { fire: 60, ice: 18, lightning: 40, energy: 60, radiation: 40, shadow: 26, earth: 8, strength: 8, flight: 36, speed: 40, telekinesis: 30, gravity: 50 };
    const pw = this.power!;
    this.acc += (rate[pw] ?? 40) * I * this.budget * dt * (1 + Math.min(speed / 15, 1.5));
    const c1 = this.color, c2 = this.color2, reach = L + this.boost * 0.4;
    const fol = speed > 8 ? 0.6 : 0.9;
    let guard = 60;
    while (this.acc >= 1 && guard-- > 0) {
      this.acc -= 1;
      const e = this.pick(reach), j = 0.06 * s;
      const x = e.x + rr(-j, j), y = e.y + rr(-j, j), z = e.z + rr(-j, j);
      const g = 0.6 + L * 0.8;
      switch (pw) {
        case 'fire':
          if (R() < 0.85) this.add.emit({ x, y: y - 0.04 * s, z, vx: rr(-0.1, 0.1), vy: rr(0.3, 0.9) * s, vz: rr(-0.1, 0.1), life: rr(0.35, 0.7), size: rr(0.13, 0.22) * g * s, size1: rr(0.18, 0.28) * g * s, color: WHITE, power: 2.2, alpha: 0.75, sprite: FLAME, fire: true, follow: fol });
          else this.add.emit({ x, y, z, vx: rr(-0.2, 0.2), vy: rr(0.8, 1.6) * s, vz: rr(-0.2, 0.2), life: rr(0.3, 0.55), size: rr(0.06, 0.1) * g * s, size1: rr(0.1, 0.15) * g * s, color: WHITE, power: 1.6, alpha: 0.5, sprite: BALL, fire: true, turb: 3, spin: rr(-1.5, 1.5), follow: fol });
          if (R() < 0.6) this.add.emit({ x, y, z, vx: rr(-0.6, 0.6), vy: rr(1, 3), vz: rr(-0.6, 0.6), life: rr(0.8, 1.8), size: 0.01 * s, size1: 0.004, color: EMBER, color1: FIRE1, power: 5, turb: 4, stretch: 0.02, follow: 0.3 });
          if (R() < 0.12 * g) this.alpha.emit({ x, y: y + 0.3 * s, z, vy: 1.2, life: rr(1.2, 2), size: 0.15 * s, size1: 0.5 * s, color: SMOKEC, alpha: 0.3, sprite: PUFF, spin: 0.4, turb: 1 });
          break;
        case 'ice':
          this.alpha.emit({ x, y, z, vx: rr(-0.2, 0.2), vy: rr(-0.6, -0.2), vz: rr(-0.2, 0.2), life: rr(1, 1.6), size: 0.08 * s, size1: 0.32 * g * s, color: MIST, alpha: 0.16, sprite: WISP, drag: 1, spin: rr(-0.6, 0.6), follow: 0.5 });
          if (R() < 0.5) this.add.emit({ x: x + rr(-0.2, 0.2) * g, y: y + rr(-0.2, 0.2), z: z + rr(-0.2, 0.2) * g, vy: -0.3, life: rr(0.5, 1.2), size: 0.014 * s, size1: 0, color: c2, color1: c1, power: 3, turb: 1, follow: 0.7 });
          if (grounded && L > 0.4 && R() < 0.15) { const a = R() * 6.28; this.alpha.emit({ x: root.x + Math.cos(a) * 0.4 * s, y: root.y + 0.25, z: root.z + Math.sin(a) * 0.4 * s, vx: Math.cos(a) * 0.8, vz: Math.sin(a) * 0.8, life: 2, size: 0.3 * s, size1: 0.8 * s, color: MIST, alpha: 0.12 * L, sprite: WISP, drag: 1 }); }
          break;
        case 'lightning':
          _d.randomDirection().multiplyScalar(rr(1, 4));
          this.add.emit({ x, y, z, vx: _d.x, vy: _d.y, vz: _d.z, life: rr(0.1, 0.3), size: 0.01 * s, size1: 0.004, color: c2, color1: c1, power: 5, stretch: 0.03, grav: 3, follow: fol });
          break;
        case 'energy': case 'radiation': case 'telekinesis': {
          const rad = pw === 'radiation';
          this.add.emit({ x, y, z, vx: rr(-0.3, 0.3), vy: rr(0.3, rad ? 0.8 : 1.6), vz: rr(-0.3, 0.3), life: rr(0.6, rad ? 2 : 1.2), size: rr(0.01, 0.022) * s, size1: 0, color: c2, color1: c1, power: 3.5, turb: 2.5, stretch: pw === 'energy' ? 0.04 : 0, follow: fol });
          if (pw === 'telekinesis' && R() < 0.5) {
            const a = R() * 6.28, r = rr(0.5, 1.1) * g * s;
            this.add.emit({ x: root.x + Math.cos(a) * r, y: root.y + rr(0.3, 1.9) * s, z: root.z + Math.sin(a) * r, vx: -Math.sin(a) * 1.2, vy: 0.2, vz: Math.cos(a) * 1.2, life: rr(0.8, 1.5), size: 0.016 * s, size1: 0.005, color: c2, color1: c1, power: 3, turb: 1.5, follow: 1 });
          }
          if (pw === 'energy' && R() < 0.3 + 0.2 * L) this.add.emit({ x, y: y - 0.03 * s, z, vy: 0.5, life: rr(0.35, 0.7), size: 0.13 * g * s, size1: 0.2 * g * s, color: c1, power: 1.8, alpha: 0.65, sprite: FLAME, follow: fol });
          else if (rad && R() < 0.3) this.add.emit({ x, y, z, vy: 0.3, life: rr(0.8, 1.4), size: 0.1 * g * s, size1: 0.28 * g * s, color: c1, power: 0.8, alpha: 0.5, sprite: WISP, spin: rr(-1, 1), follow: fol });
          else if (pw === 'telekinesis' && R() < 0.2) this.add.emit({ x, y, z, vy: 0.2, life: rr(0.6, 1), size: 0.1 * g * s, size1: 0.25 * g * s, color: c1, power: 0.8, alpha: 0.5, sprite: WISP, spin: 2, follow: fol });
          break;
        }
        case 'gravity': {
          _d.randomDirection(); const r = rr(0.8, 1.6) * g * s, life = rr(0.5, 0.9);
          _p.set(root.x, root.y + 1.1 * s, root.z);
          this.add.emit({ x: _p.x + _d.x * r, y: _p.y + _d.y * r * 0.6, z: _p.z + _d.z * r, vx: (-_d.x * r) / life - _d.z * 2.5, vy: (-_d.y * r * 0.6) / life, vz: (-_d.z * r) / life + _d.x * 2.5, life, size: 0.013 * s, size1: 0.005, color: c1, color1: c2, power: 3.5, stretch: 0.07, follow: 1 });
          if (R() < 0.12 * g) this.alpha.emit({ x: _p.x + _d.x * r * 0.6, y: _p.y + _d.y * 0.3, z: _p.z + _d.z * r * 0.6, vx: -_d.x * r, vz: -_d.z * r, life: 0.6, size: 0.3 * s, size1: 0.05, color: DARK, alpha: 0.5, sprite: WISP, spin: 3, follow: 1 });
          break;
        }
        case 'shadow':
          this.alpha.emit({ x, y, z, vx: rr(-0.3, 0.3), vy: rr(0.2, 0.9), vz: rr(-0.3, 0.3), life: rr(0.9, 1.7), size: 0.12 * g * s, size1: 0.4 * g * s, color: DARK, alpha: 0.55, sprite: R() < 0.8 ? WISP : PUFF, turb: 2, spin: rr(-1, 1), drag: 1, follow: 0.6 });
          if (R() < 0.25) this.add.emit({ x, y, z, vy: 0.6, life: 1, size: 0.12 * s, size1: 0.3 * s, color: c1, color1: c2, power: 1.0, alpha: 0.6, sprite: WISP, spin: 1, follow: 0.7 });
          break;
        case 'flight': {
          // air streaming around the body
          if (R() < 0.75 || !grounded) {
            const a = R() * 6.28, r = rr(0.35, 0.6 + L * 0.4) * s, sp = rr(3, 6) * s;
            this.add.emit({ x: root.x + Math.cos(a) * r, y: root.y + rr(0, 1.6) * s * (0.4 + L), z: root.z + Math.sin(a) * r, vx: -Math.sin(a) * sp - this.vel.x * 0.3, vy: rr(1, 3) * s - this.vel.y * 0.3, vz: Math.cos(a) * sp - this.vel.z * 0.3, life: rr(0.25, 0.5), size: 0.01 * s, size1: 0.004, color: WHITE, color1: c1, power: 0.8, alpha: 0.4, stretch: 0.09, follow: 0.8 });
          } else this.groundDust(root, s, L, g, 2.5, 2, 0.4);
          break;
        }
        case 'earth':
          if (grounded) this.groundDust(root, s, L, g, 0.3, 0, 0.9);
          else this.alpha.emit({ x, y, z, vy: -0.5, life: 1, size: 0.06 * s, size1: 0.2 * s, color: DUST, alpha: 0.35, sprite: PUFF });
          break;
        case 'strength':
          if (R() < 0.6) { // heat and breath of exertion off the shoulders
            const h = this.emit[4 + ((R() * 3) | 0)].w;
            if (L > 0.2 || this.boost > 0.2) this.alpha.emit({ x: h.x, y: h.y, z: h.z, vy: rr(0.5, 1), life: rr(0.8, 1.4), size: 0.1 * s, size1: 0.35 * s, color: STEAM, alpha: 0.18, sprite: WISP, turb: 1, follow: 0.5 });
          } else if (grounded) this.groundDust(root, s, L, g, 0.3, 0, 0.4);
          break;
        case 'speed':
          _d.copy(this.vel).multiplyScalar(-0.1);
          this.add.emit({ x, y, z, vx: _d.x + rr(-0.5, 0.5), vy: _d.y + rr(-0.2, 0.6), vz: _d.z + rr(-0.5, 0.5), life: rr(0.15, 0.4), size: 0.012 * s, size1: 0.004, color: c2, color1: c1, power: 4, stretch: 0.06, follow: 0.5 });
          if (grounded && speed > 8 && R() < 0.15) this.alpha.emit({ x: root.x, y: root.y + 0.15, z: root.z, vx: rr(-1, 1), vy: 0.6, vz: rr(-1, 1), life: 1.2, size: 0.3 * s, size1: 0.8 * s, color: DUST, alpha: 0.35, sprite: PUFF, drag: 2 });
          break;
        default: { const never: never = pw; void never; }
      }
    }
    if (this.acc > 5) this.acc = 0;
    // crawling arcs
    if (pw === 'lightning' || (pw === 'speed' && L > 0.5) || (pw === 'energy' && L > 0.6)) {
      this.arcT -= dt * (pw === 'lightning' ? 1 : 0.3);
      if (this.arcT <= 0) {
        this.arcT = rr(0.03, 0.4) / (0.3 + I * 2);
        const a = this.pick(reach + 0.15);
        if (grounded && L > 0.5 && R() < 0.25 * L) _q.set(root.x + rr(-1.5, 1.5) * s, root.y, root.z + rr(-1.5, 1.5) * s);
        else if (R() < 0.5) _q.copy(this.pick(reach + 0.3)); else _q.copy(a).add(_d.randomDirection().multiplyScalar(rr(0.2, 0.5 + L * 0.5) * s));
        if (_q.distanceToSquared(a) > 0.01) this.arc(a, _q, rr(0.02, 0.04), rr(0.06, 0.16));
      }
    }
  }

  private groundDust(root: THREE.Vector3, s: number, L: number, g: number, out: number, swirl: number, up: number) {
    const a = R() * 6.28, r = rr(0.2, 0.6 + L) * s, c = Math.cos(a), n = Math.sin(a);
    this.alpha.emit({ x: root.x + c * r, y: root.y + 0.22, z: root.z + n * r, vx: c * out - n * swirl, vy: rr(0.1, up), vz: n * out + c * swirl, life: rr(1.2, 2.2), size: 0.2 * s, size1: 0.55 * g * s, color: DUST, alpha: 0.2, sprite: PUFF, drag: 1.5, spin: 0.4 });
  }

  setLighting(sun: THREE.Color, dir: THREE.Vector3 | undefined, amb: THREE.Color | undefined, night: number) {
    const u = this.alpha.mat.uniforms;
    // the engine reports irradiance (sun near 5); simpler hosts report a 0..1 tint
    const hdr = amb && amb.r + amb.g + amb.b > 0;
    const peak = Math.max(sun.r, sun.g, sun.b);
    if (hdr) {
      (u.uLight.value as THREE.Color).copy(sun).multiplyScalar(0.25);
      (u.uAmb.value as THREE.Color).copy(amb).multiplyScalar(0.9);
    } else {
      (u.uLight.value as THREE.Color).copy(sun).multiplyScalar((0.9 / Math.max(1, peak)) * (1 - night * 0.85));
      (u.uAmb.value as THREE.Color).setRGB(0.45, 0.5, 0.6).multiplyScalar(1 - night * 0.75);
    }
    if (dir) (u.uSun.value as THREE.Vector3).copy(dir);
  }
  dispose() {
    this.add.dispose(); this.alpha.dispose(); this.ribbons.dispose();
    (this.shell.material as THREE.Material).dispose(); this.shell.removeFromParent();
    for (const m of [this.rocks, this.shards]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    const A = this.assets; for (const t of [A.atlas, A.rockMap, A.rockN, A.iceMap, A.iceN]) t.dispose();
    this.group.removeFromParent();
  }
}
