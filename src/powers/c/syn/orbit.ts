import * as THREE from 'three';
import type { Vec3 } from '@/contracts';
import type { K } from '../core/kit';
import { tex } from '../fx/assets';
import { D, Fx, P, V, WHITE, easeOut, randDir, rnd, rockGeo } from '../fx/fx';
import { lens } from '../fx/recipes';
import { EMBER, S, Strips, TAU, Wake, lin, live, mat, smooth, uni, up } from './common';
import { HeroLight } from './herolight';
import { ASH, GRIT, HOT, blast, comets, emberBurst, ground, polar, sparkBurst, surge, calm, wall } from './pieces';
import { SP, sprites } from './sprites';

const PSI = lin(0.5, 0.4, 1.6), PSI2 = lin(0.8, 0.75, 1.5);

const ROCK_VS = /* glsl */`
varying vec3 vN; varying vec3 vW; varying vec3 vL; varying vec3 vLN;
void main(){
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
    m = modelMatrix*instanceMatrix;
  #endif
  vec4 w = m*vec4(position,1.);
  vW = w.xyz; vN = normalize(mat3(m)*normal); vL = position; vLN = normal;
  gl_Position = projectionMatrix*viewMatrix*w;
}`;
const ROCK_FS = /* glsl */`
uniform sampler2D uRock; uniform float uHeat, uPsi, uSeed;
varying vec3 vN; varying vec3 vW; varying vec3 vL; varying vec3 vLN;
vec3 tri(sampler2D s, vec3 p, vec3 w){ return texture2D(s,p.zy).rgb*w.x + texture2D(s,p.xz).rgb*w.y + texture2D(s,p.xy).rgb*w.z; }
void main(){
  vec3 N = normalize(vN), Vd = normalize(cameraPosition-vW);
  vec3 w = pow(abs(normalize(vLN)), vec3(4.)); w /= w.x+w.y+w.z;
  vec3 p = vL*0.4 + uSeed;
  vec3 alb = tri(uRock, p*1.3, w);
  float gr = dot(alb, vec3(0.33));
  vec3 fr = tri(uFrac, p, w);
  float n = tri(uFlow, p*0.8+vec3(0.,uTime*0.04,0.), w).r;
  // Charred crust; the underside and the fissures stay molten.
  vec3 crust = vec3(gr*1.3+0.05)*vec3(0.75,0.68,0.62);
  float dif = max(dot(N,uSun),0.);
  vec3 col = crust*(uAmb*(0.7+0.3*N.y)+uSunCol*dif);
  float melt = smoothstep(0.15,0.8, fr.r + (n-0.4)*0.5 - gr*0.2 + 0.08);
  float T = (melt*1.35 + 0.18*n)*uHeat*(0.85+0.3*sin(uTime*6.+uSeed*20.+vL.y*3.));
  col = col*(1.-melt*0.8) + blaze(T);
  float rim = pow(1.-clamp(dot(N,Vd),0.,1.),2.5);
  col += blaze(0.5*uHeat)*rim*0.6;
  col += vec3(0.55,0.35,1.6)*rim*uPsi*uExposure;
  gl_FragColor = vec4(col,1.);
  /*OUT*/
}`;

let slabGeos: THREE.BufferGeometry[] | null = null;
const rockTex = () => tex('rock_c.jpg', { srgb: true, fill: [110, 105, 100] });
function rockMat(fx: Fx, heat = 1) {
  return mat(fx, ROCK_VS, ROCK_FS, { uRock: rockTex(), uHeat: uni(heat), uPsi: uni(0), uSeed: uni(rnd(0, 9)) }, { transparent: false, depthWrite: true, blending: THREE.NoBlending, side: THREE.FrontSide });
}
function geos() {
  if (slabGeos) return slabGeos;
  // Torn slabs of street: broad, flat-topped, with ragged undersides.
  slabGeos = [0, 1, 2].map((i) => { const g = rockGeo(3, 0.22, 3.7 + i * 5.1, 9); g.scale(1.25 - i * 0.1, 0.62 + i * 0.15, 1.05); return g; });
  slabGeos.push(rockGeo(1, 0.2, 21, 7));
  return slabGeos;
}

/** A chunk of molten street. */
export function slag(fx: Fx, r: number) {
  const g = new THREE.Group(), m = new THREE.Mesh(geos()[(Math.random() * 3) | 0], rockMat(fx, 0));
  m.scale.setScalar(r * 1.15); m.castShadow = true; g.add(m);
  g.userData.u = (m.material as THREE.ShaderMaterial).uniforms;
  g.userData.dispose = () => (m.material as THREE.Material).dispose();
  return g;
}

interface Body { o: THREE.Object3D; p: Vec3; a: number; r: number; gone: boolean; prop?: unknown }
interface Held { b: Body; w: Wake; w2: Wake; seed: number; fly: number; done: boolean; last: Vec3; s: number; vel: Vec3; arc: Vec3[]; near: number }

/** Visuals for one cast of Inferno Orbit. */
export class Orbit {
  private held: Held[] = []; private strips: Strips; private gr: ReturnType<typeof ground>; private glow: HeroLight;
  private chips: THREE.InstancedMesh; private chip: { a: number; r: number; y: number; s: number; sp: number; q: THREE.Quaternion; ax: Vec3 }[] = [];
  private t = 0; private end = -1; private off: () => void; private vis = 0; private next = 1.2;
  private pts: Vec3[] = Array.from({ length: 40 }, () => V());
  private m4 = new THREE.Matrix4(); private q = new THREE.Quaternion(); private sc = V(); private c = V();

  constructor(private k: K, bodies: Body[], private R0: number, private life: number) {
    const fx = k.fx, g = k.ground(k.pos), sp = sprites(fx);
    this.strips = new Strips(fx, 4000); this.gr = ground(k, g, R0 * 1.7); calm(k, g, 20, 4);
    this.glow = new HeroLight(fx, k.pl.avatar?.object);
    for (const b of bodies) {
      this.held.push({ b, w: new Wake(0.5, 36), w2: new Wake(0.5, 30), seed: rnd(0, 10), fly: -1, done: false, last: b.p.clone(), s: Math.min(1.6, Math.max(0.6, b.r)), vel: V(), near: 1, arc: Array.from({ length: 16 }, () => V()) });
      if (!b.prop) {
        fx.debris('rubble', b.p, 6, 7, 0.1, { floor: b.p.y });
        fx.decal(D.crack, b.p, 1.6, 12, HOT, 1);
        sp.add(SP.puff, { p: up(b.p, 0.4), v: V(0, 1.5, 0), s0: 0.8, s1: 2, life: 1.1, col: GRIT, a: 0.35, f0: 0.2 });
        sp.add(SP.plume, { p: b.p.clone(), s0: 0.7, s1: 0.9, life: 0.8, a: 1.1, cool: 0.5, delay: 0.15 });
      }
    }
    const n = Math.round(30 * Math.min(1, fx.mul + 0.2));
    this.chips = new THREE.InstancedMesh(geos()[3], rockMat(fx, 0.45), n); this.chips.frustumCulled = false;
    for (let i = 0; i < n; i++) this.chip.push({ a: rnd(0, TAU), r: rnd(2.6, R0 + 1.8), y: rnd(0.4, 3.6), s: rnd(0.04, 0.12), sp: rnd(1.2, 2.6), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd(6), rnd(6), rnd(6))), ax: randDir() });
    const grp = new THREE.Group(); grp.add(this.strips.mesh, this.gr.obj, this.chips);

    wall(fx, g, { r: R0 + 2.5, h: 2.2, life: 0.8, a: 1.05 });
    surge(fx, g, R0 + 2, 10, GRIT, 0.25, 1.2);
    sp.add(SP.flare, { p: k.chest, s0: 3, s1: 5, life: 0.4, col: PSI2, a: 1.2, rot: 0, fin: 0, fout: 1 });
    lens(fx, k.chest, 9, 0.6, 1.1);
    emberBurst(fx, up(g, 0.5), 60, 8, R0 * 0.7);
    this.off = sp.drawer((s) => this.draw(s));
    live(fx, grp, (dt, t) => this.tick(dt, t), { k, done: () => {
      this.off(); this.strips.dispose(); this.gr.dispose(); this.glow.dispose(); this.chips.dispose(); (this.chips.material as THREE.Material).dispose();
      for (const h of this.held) h.b.o.userData.dispose?.();
    } });
  }
  private of(b: Body) { return this.held.find((h) => h.b === b)!; }

  launch(b: Body) {
    const h = this.of(b), fx = this.k.fx; h.fly = this.t; h.w.life = 0.3;
    sprites(fx).add(SP.flare, { p: b.p, s0: 2.5, s1: 3.5, life: 0.25, col: PSI2, a: 1.3, rot: 0, fin: 0, fout: 1 });
    sparkBurst(fx, b.p, 16, 10);
    lens(fx, b.p, 3, 0.3, 1);
  }
  /** Track a hurled prop, whose own position is the source of truth. */
  track(b: Body, p: Vec3) { this.of(b).last.copy(p); }
  boom(b: Body, p: Vec3) {
    const h = this.of(b), fx = this.k.fx, g = this.k.ground(p), r = 5 + Math.min(2, b.r);
    h.done = true; if (!b.prop) b.o.visible = false;
    calm(this.k, p, r * 2.5, 8);
    const grounded = p.y - g.y < Math.max(2.5, r * 0.6);
    blast(fx, p, r * 0.75, grounded ? g : null, { smoke: 0.7, k: 0.8 });
    comets(fx, up(p, 0.5), 6, 20, 0.6, g.y);
    sprites(fx).add(SP.glow, { p: up(p, 1), s0: 5, s1: 8, life: 0.4, col: PSI, a: 0.5, fin: 0, fout: 1 });
  }
  hit(p: Vec3) {
    const fx = this.k.fx;
    sprites(fx).add(SP.air, { p, s0: 1.6, s1: 2.4, life: 0.6, col: ASH, a: 0.3, heat: 1, f0: 0.1, f1: 0.55 });
    sparkBurst(fx, p, 14, 10);
  }

  private pos(h: Held) { return h.fly >= 0 && h.b.prop ? h.last : h.b.p; }

  private draw(s: ReturnType<typeof sprites>) {
    const now = this.k.fx.time, ign = smooth(0.1, 0.7, this.t);
    for (const h of this.held) {
      if (h.done || (h.b.gone && h.fly < 0)) continue;
      const p = this.pos(h), z = h.s * h.near; if (z < 0.05) continue;
      // Flame wraps the body and streams back along its path.
      const ax = h.vel.lengthSq() > 1 ? h.vel.clone().normalize().negate().add(V(0, h.fly >= 0 ? 0.1 : 0.45, 0)).normalize() : V(0, 1, 0);
      s.draw(SP.plume, p.clone().addScaledVector(ax, -z * 0.8), z * 1.7, h.seed * 5 + now * 26, WHITE, 0.95 * ign, { axis: ax, stretch: 1.6, seed: (h.seed % 1) });
      s.draw(SP.glow, p, z * 4, 0, HOT, 0.28 * ign);
      const wind = this.windup(h);
      if (wind > 0) s.draw(SP.glow, p, z * (3 + wind * 3), 0, PSI, 0.7 * wind);
    }
    if (this.vis > 0.01) {
      s.draw(SP.glow, this.k.hand(), 0.9, 0, PSI, 0.9 * this.vis);
      s.draw(SP.glow, this.k.hand(true), 0.9, 0, PSI, 0.9 * this.vis);
    }
  }
  private windup(h: Held) {
    if (h.b.gone) return 0;
    const first = this.held.find((q) => !q.b.gone);
    return first === h ? smooth(this.next - 0.45, this.next, this.t) * (this.t < this.next + 0.1 ? 1 : 0) : 0;
  }
  /** Mirrors the launch cadence so the next body can visibly wind up. */
  armed(next: number) { this.next = next; }

  private tick(dt: number, t: number) {
    const k = this.k, fx = k.fx, s = this.strips, R0 = this.R0, c = this.c.copy(k.pos);
    this.t = t;
    const left = this.held.filter((h) => !h.b.gone);
    if (!left.length && this.end < 0) this.end = t;
    this.vis = smooth(0, 0.5, t) * (this.end < 0 ? 1 : 1 - smooth(this.end, this.end + 0.6, t));
    const ign = smooth(0.1, 0.7, t), vis = this.vis;
    s.begin();

    // Ground sigil of cracked, glowing street.
    const u = this.gr.u, gy = k.hub.floor(c.x, c.z, c.y + 1);
    this.gr.obj.position.set(c.x, gy, c.z);
    u.uBurn.value = easeOut(t / 0.8) * 1.2; u.uHeat.value = 0.7 * ign; u.uPsi.value = 0.7 * vis + 0.8 * (1 - smooth(0, 1, t));
    u.uWave.value = t < 0.7 ? easeOut(t / 0.7) : 0; u.uWaveC.value.setRGB(0.4, 0.3, 1.2).multiplyScalar(Math.max(0, 1 - t / 0.7));
    u.uFade.value = 0.75 * (this.end < 0 ? 1 : 1 - smooth(this.end, this.end + 1.5, t)) * (1 - smooth(1, 4, c.y - gy));

    // Telekinetic currents circling the hero.
    if (vis > 0.01) for (let j = 0; j < 4; j++) {
      const tilt = (j - 1.5) * 0.1, ph = t * (2.6 + j * 0.25) + j * 1.6, rr = R0 * (0.8 + j * 0.12);
      for (let i = 0; i < 40; i++) {
        const a = ph - i * 0.06;
        this.pts[i].set(c.x + Math.cos(a) * rr, c.y + 1.6 + Math.sin(a + j * 2) * rr * tilt * 1.4 + (j - 1.5) * 0.4, c.z + Math.sin(a) * rr);
      }
      s.add(this.pts, (x) => 0.45 * Math.sin(Math.min(1, x * 1.1 + 0.05) * 3.14), PSI, (x) => 1.1 * vis * (1 - x * 0.6), S.kinetic, j * 2.3, -t * 14);
    }

    let any = false;
    for (const h of this.held) {
      const b = h.b, p = this.pos(h), ru = b.o.userData.u;
      const on = !h.done && (!b.gone || (h.fly >= 0 && t - h.fly < 4.2));
      if (on) {
        any = true;
        if (dt > 0) {
          h.vel.subVectors(p, h.w.pts[0] ?? p).divideScalar(dt);
          h.w.push(p, dt);
          h.w2.push(V(p.x + Math.cos(t * 16 + h.seed) * h.s, p.y + Math.sin(t * 16 + h.seed) * h.s, p.z + Math.sin(t * 16 + h.seed + 1) * h.s), dt);
        }
        const wind = this.windup(h);
        // Slabs passing the lens shrink away so they never fill the view.
        const near = smooth(2.5, 6, p.distanceTo(k.ctx.camera.position)); h.near = near;
        if (ru) { b.o.scale.setScalar(Math.max(0.001, near)); ru.uHeat.value = ign * (1 + wind * 0.4 + (h.fly >= 0 ? 0.3 : 0)); ru.uPsi.value = (1 - ign) * 1.2 + 0.1 + wind * 1.5; }
        for (let i = fx.n((h.fly >= 0 ? 90 : 16) * dt * ign); i > 0; i--) fx.emit(P.ember, p.x + rnd(-0.5, 0.5) * h.s, p.y + rnd(-0.3, 0.6) * h.s, p.z + rnd(-0.5, 0.5) * h.s, { vx: h.vel.x * 0.3 + rnd(-1, 1), vy: rnd(1, 3.5), vz: h.vel.z * 0.3 + rnd(-1, 1), drag: 1.5, s0: rnd(0.04, 0.08), s1: 0.015, life: rnd(0.5, 1.2), col: EMBER, a: 10, turb: 1.5 });
        // Tether from the hero's hand, strongest while lifting and winding up.
        const tie = Math.max(1 - smooth(0.5, 1.3, t), wind, h.fly >= 0 ? 1 - smooth(0, 0.12, t - h.fly) : 0);
        if (tie > 0.02) {
          const from = k.hand(h.seed > 5);
          for (let i = 0; i < 16; i++) { const x = i / 15; h.arc[i].lerpVectors(from, p, x); const e = Math.sin(x * 3.14); h.arc[i].y += e * (0.8 + 0.3 * Math.sin(t * 9 + i * 0.5)); h.arc[i].x += e * 0.4 * Math.sin(t * 7 + i * 0.6 + h.seed); h.arc[i].z += e * 0.4 * Math.cos(t * 8 + i * 0.5); }
          s.add(h.arc, (x) => 0.15 + 0.4 * Math.sin(x * 3.14), PSI, 1.6 * tie, S.kinetic, h.seed, -t * 10);
        }
      } else { h.done = true; if (h.w.fade(dt)) any = true; h.w2.fade(dt); }
      h.w.draw(s, h.s * (h.fly >= 0 ? 1.25 : 1.0), WHITE, (on ? 1.1 : 0.6) * ign * (0.3 + 0.7 * h.near), S.fire);
      if (h.fly >= 0) h.w2.draw(s, h.s * 0.5, PSI, 0.9, S.kinetic);
    }

    // Grit caught in the same field.
    const lift = easeOut(t / 1.2);
    this.chip.forEach((q, i) => {
      q.a += dt * q.sp; q.q.multiply(this.q.setFromAxisAngle(q.ax, dt * 3));
      const fall = this.end < 0 ? 0 : (t - this.end) ** 2 * 10;
      const y = Math.max(gy - c.y, q.y * lift + Math.sin(t * 2 + i) * 0.2 - fall);
      this.sc.setScalar(q.s * (this.end < 0 ? 1 : 1 - smooth(this.end + 0.5, this.end + 1.2, t)) + 1e-4);
      this.chips.setMatrixAt(i, this.m4.compose(polar(c, q.a, q.r, y), q.q, this.sc));
    });
    this.chips.instanceMatrix.needsUpdate = true;

    if (left.length) {
      const a = left[0].b.p, b = left[left.length >> 1].b.p;
      this.glow.set(a, b, 0.45 * ign * vis, 5);
    } else this.glow.off();
    s.end();
    if (this.end >= 0 && !any && t > this.end + 1.5) return false;
    if (t > this.life + 8) return false;
  }
}

/** Passive: anything thrown flies wreathed in flame. */
export function comet(k: K, src: Vec3, r: number) {
  const fx = k.fx, s = new Strips(fx, 200), w = new Wake(0.4, 40), w2 = new Wake(0.35, 40), z = Math.min(2.2, 0.7 + r * 0.8);
  const p = src.clone(), vel = V(); let on = true, t = 0, seen = 0;
  const off = sprites(fx).drawer((sp) => {
    if (!on) return;
    const ax = vel.lengthSq() > 1 ? vel.clone().normalize().negate() : V(0, 1, 0);
    sp.draw(SP.plume, p.clone().addScaledVector(ax, -z), z * 1.8, t * 26, WHITE, 1.05, { axis: ax, stretch: 1.7 });
    sp.draw(SP.glow, p, z * 4, 0, HOT, 0.3);
  });
  live(fx, s.mesh, (dt) => {
    t += dt;
    if (t > 4.5 || t - seen > 0.2) on = false;
    if (on) {
      if (dt > 0) { vel.subVectors(src, p).divideScalar(dt); p.copy(src); w.push(p, dt); w2.push(V(p.x + Math.cos(t * 18) * z, p.y + Math.sin(t * 18) * z, p.z), dt); }
      for (let i = fx.n(80 * dt); i > 0; i--) fx.emit(P.ember, p.x, p.y, p.z, { vx: rnd(-3, 3), vy: rnd(-2, 3), vz: rnd(-3, 3), s0: 0.07, s1: 0.02, life: 0.8, col: EMBER, a: 10, drag: 2 });
    } else { w2.fade(dt); if (!w.fade(dt)) return false; }
    s.begin(); w.draw(s, z * 1.1, WHITE, on ? 1.1 : 0.6, S.fire); w2.draw(s, z * 0.6, PSI, 1.2, S.kinetic); s.end();
  }, { done: () => { off(); s.dispose(); } });
  const end = (at: Vec3, br: number) => {
    on = false;
    const g = k.ground(at); calm(k, at, br * 2.5, 6);
    blast(fx, at, br * 0.85, at.y - g.y < Math.max(2.5, br * 0.6) ? g : null, { smoke: 0.55 });
    comets(fx, up(at, 0.5), 6, 20, 0.6, g.y);
  };
  return { keep: () => { seen = t; }, end };
}

/** Incoming fire caught by the orbit. */
export function guardFlash(k: K, from?: Vec3) {
  const c = k.chest, d = from ? from.clone().sub(c).setY(0).normalize() : k.fwd(), p = c.clone().addScaledVector(d, 2.5);
  sparkBurst(k.fx, p, 14, 8);
  sprites(k.fx).add(SP.glow, { p, s0: 2, s1: 3, life: 0.3, col: PSI, a: 0.9, fin: 0, fout: 1 });
}
