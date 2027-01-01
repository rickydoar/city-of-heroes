import * as THREE from 'three';
import type { Vec3 } from '@/contracts';
import type { K, Zone } from '../core/kit';
import { D, Fx, P, V, WHITE, easeOut, randDir, rnd } from '../fx/fx';
import { lens } from '../fx/recipes';
import { EMBER, S, Strips, TAU, grid, lin, live, mat, mesh, smooth, uni, up, type U } from './common';
import { Ice, type Blade } from './ice';
import { ASH, FROST, HOT, RIME, VAPOUR, VOLT, VOLT2, Bolts, comets, emberBurst, ground, polar, sparkBurst, surge, calm, wall } from './pieces';
import { SP, sprites } from './sprites';

const COLD = lin(0.5, 0.9, 1.8), STORM = lin(0.2, 0.21, 0.26);

// ---------- storm deck ----------
const DECK_VS = /* glsl */`
uniform float uTime, uLayer;
varying vec2 vUv; varying vec3 vW; varying float vZ;
void main(){
  vUv = uv*2.-1.;
  vec3 p = position;
  float r = length(vUv);
  // Funnel down toward the eye.
  p.y -= exp(-r*r*20.)*0.1 - r*r*0.1 - sin(vUv.x*9.+uLayer)*sin(vUv.y*8.)*0.03;
  vec4 w = modelMatrix*vec4(p,1.); vW = w.xyz;
  vec4 mv = viewMatrix*w; vZ = -mv.z;
  gl_Position = projectionMatrix*mv;
}`;
const DECK_FS = /* glsl */`
uniform float uA, uLayer, uHeat, uSpin, uPull;
uniform vec4 uF0, uF1, uF2;
varying vec2 vUv; varying vec3 vW; varying float vZ;
float dens(vec2 q, float r){
  float a = atan(q.y,q.x) + r*2.2 + uSpin*(1.3-r*0.6) + uLayer*2.;
  vec2 s = vec2(cos(a),sin(a))*r;
  vec3 n1 = textureLod(uFlow, s*0.9+uLayer*0.3, 2.).rgb;
  vec3 n2 = textureLod(uFlow, s*2.3+n1.rg*0.1+vec2(uTime*0.01,0.), 1.5).rgb;
  vec3 n3 = textureLod(uNoise, s*1.3+n2.rg*0.1, 2.).rgb;
  return n1.g*0.7+n2.g*0.45+n3.r*0.5;
}
float lamp(vec4 f, vec2 q){ vec2 d = q-f.xy; return f.z*exp(-dot(d,d)/f.w); }
void main(){
  float r = length(vUv);
  float d = dens(vUv, r);
  float d2 = dens(vUv+vec2(0.025,0.02), r);
  float shape = smoothstep(0.95,0.35,r+(d-0.7)*0.7)*smoothstep(0.02,0.14+uPull*0.1,r);
  float al = smoothstep(0.25,0.9,d*shape*1.3)*uA;
  float relief = clamp(0.45+(d-d2)*3.5+(d-0.7)*0.8,0.,1.);
  vec3 base = vec3(0.2,0.21,0.27);
  vec3 col = base*(uAmb*(0.5+relief*0.9)+uSunCol*relief*0.35);
  // Cold sheen around the rim, fire underlighting the eye, lightning inside.
  col += vec3(0.05,0.16,0.4)*smoothstep(0.3,0.8,r)*relief*uExposure*0.8;
  col += vec3(1.6,0.42,0.06)*uHeat*exp(-r*r*7.)*(0.3+relief*1.2)*uExposure;
  float fl_ = lamp(uF0,vUv)+lamp(uF1,vUv)+lamp(uF2,vUv);
  col += vec3(0.6,0.6,2.0)*min(fl_,1.6)*(0.25+relief*1.3+d*0.4)*uExposure;
  gl_FragColor = vec4(col*al, al)*softDepth(vZ, 8.);
  /*OUT*/
}`;

// ---------- fire whirl ----------
const VORTEX_VS = /* glsl */`
uniform float uTime, uR, uH, uL;
varying vec2 vUv; varying float vZ; varying float vFace;
void main(){
  vUv = uv;
  float y = uv.y, a = uv.x*6.28318;
  float prof = 0.65 - 0.2*sin(min(y*1.5,1.)*3.14) + y*y*y*1.3 + 0.7*exp(-y*10.);
  float r = uR*prof*uL*(1.+0.12*sin(a*3.+y*9.-uTime*5.));
  vec2 sway = vec2(sin(y*3.5-uTime*1.3), cos(y*2.7-uTime*1.1))*uR*0.45*y;
  vec3 n = vec3(cos(a),0.,sin(a));
  vec4 w = modelMatrix*vec4(n*r+vec3(sway.x,y*uH,sway.y),1.);
  vFace = abs(dot(n, normalize(cameraPosition-w.xyz)));
  vec4 mv = viewMatrix*w; vZ=-mv.z;
  gl_Position = projectionMatrix*mv;
}`;
const VORTEX_FS = /* glsl */`
uniform float uA, uL, uHot, uSeed;
varying vec2 vUv; varying float vZ; varying float vFace;
void main(){
  float y = vUv.y;
  // Streams of simulated flame wound around the column.
  float a = vUv.x*3. + y*2.5 - uTime*(1.1+uSeed*0.4) + uSeed;
  float id = mod(floor(a),3.), f = fract(a);
  float along = fract(y*1.3 - uTime*0.7 + id*0.37 + uSeed);
  float along2 = fract(along+0.5);
  float w1 = sin(along*3.14159), w2 = sin(along2*3.14159);
  float T = trailFire(uTime*22.+id*13.+uSeed*40., vec2(0.15+along*0.5, f))*w1
          + trailFire(uTime*22.+id*7.+20., vec2(0.15+along2*0.5, 1.-f))*w2;
  vec2 q = vec2(vUv.x*3.+y*2.-uTime*1.2+uSeed, y*2.-uTime*1.1);
  vec3 n = textureLod(uFlow,q,1.).rgb;
  T = T*0.95 + (n.r-0.3)*0.8 + (n.g-0.4)*0.5 + 0.08;
  T *= uHot*uA*(1.2-y*0.6);
  T *= smoothstep(0.,0.05,y)*smoothstep(1.,0.65,y+ (n.g-0.4)*0.3)*smoothstep(0.1,0.75,vFace);
  gl_FragColor = fireOut(max(T,0.), 0.6)*softDepth(vZ,2.);
  /*OUT*/
}`;

let deckGeo: THREE.BufferGeometry | null = null, tubeGeo: THREE.BufferGeometry | null = null;

function glints(fx: Fx, p: Vec3, n: number, speed: number, size = 1) {
  fx.burst(P.shard, p, n, speed, { s0: 0.06 * size, s1: 0.02, life: 1.1, col: COLD, a: 2.5, g: 12, drag: 0.8, up: 0.3 });
}

function strikeFx(fx: Fx, p: Vec3, r: number) {
  const sp = sprites(fx);
  sp.add(SP.flare, { p: up(p, 1.5), s0: r * 1.2, s1: r * 1.6, life: 0.3, col: VOLT2, a: 1.6, rot: 0, fin: 0, fout: 1 });
  sp.add(SP.glow, { p: up(p, 2), s0: r * 2, s1: r * 2.5, life: 0.45, col: VOLT, a: 0.6, fin: 0, fout: 1 });
  sparkBurst(fx, up(p, 0.5), 30, 22, VOLT2, 2);
  fx.decal(D.elec, p, r * 1.2, 1.2, VOLT, 1.5);
  fx.decal(D.light, p, r * 2.5, 0.4, VOLT, 1);
  fx.light(up(p, 4), 0x8a8cff, 4, 40, 0.35);
  sp.add(SP.puff, { p: up(p, 1), v: V(0, 4, 0), drag: 1.5, s0: r * 0.4, s1: r * 0.9, life: 1.6, col: lin(0.4, 0.42, 0.5), a: 0.4, f0: 0.2, delay: 0.1 });
}

/** Passive proc: a pocket storm over one enemy. */
export function pocketStorm(k: K, g: Vec3) {
  const fx = k.fx, ice = new Ice(fx, 30, 80), bolts = new Bolts(fx, 3000), sp = sprites(fx);
  calm(k, g, 16, 5);
  for (let i = 0; i < 7; i++) { const a = (i / 7) * TAU; ice.cluster(polar(g, a, rnd(2.5, 4), -0.2), V(Math.cos(a) * 0.5, 1, Math.sin(a) * 0.5), rnd(2.5, 4), 2, { grow: 0.15, glow: 0.8 }); }
  bolts.add(up(g, 40).add(V(rnd(-5, 5), 0, rnd(-5, 5))), g, { w: 1.4, life: 0.5, branches: 6 });
  for (let i = 0; i < 5; i++) bolts.add(up(g, 0.3), polar(g, (i / 5) * TAU, 7, 0.3), { w: 0.5, life: 0.4, branches: 1, depth: 4 });
  strikeFx(fx, g, 6);
  sp.add(SP.blast, { p: g, s0: 7, s1: 10, life: 1.5, col: ASH, a: 0.5, heat: 1, f0: 0.08, f1: 0.8 });
  wall(fx, g, { r: 9, h: 3, life: 0.8 });
  emberBurst(fx, up(g, 1), 40, 12, 2); glints(fx, up(g, 1), 50, 16, 1.5);
  fx.light(up(g, 3), 0xff7a2a, 3, 30, 0.8);
  lens(fx, up(g, 2), 12, 0.5, 1); fx.shake(0.45, 0.5); fx.sfx?.shockwave(g, 0.5, 0.6, 16);
  fx.sound('explosion.medium', g, 0.85);
  const grp = new THREE.Group(); grp.add(ice.obj, bolts.s.mesh); let broke = false;
  live(fx, grp, (dt, t) => {
    for (const b of ice.list) if (!b.v) { b.charge = Math.max(0, 1 - t * 2); b.heat = smooth(0.3, 1.2, t); }
    if (!broke && t > 1.2) { broke = true; ice.shatter(g, 12, 2, g.y, 60); glints(fx, up(g, 1), 40, 10); fx.sound('ice.shatter', g, 0.6); }
    ice.update(dt); bolts.update(dt);
    return t < 4;
  }, { done: () => { ice.dispose(); bolts.dispose(); } });
}

/** Visuals for one cast of Primal Cataclysm. */
export class Cataclysm {
  private ice: Ice; private bolts: Bolts; private strips: Strips; private gr: ReturnType<typeof ground>;
  private deck: THREE.Group = new THREE.Group(); private du: U; private vortex = new THREE.Group(); private vu: U[] = [];
  private mats: THREE.Material[] = [];
  private spires: { b: Blade; d: number; main: boolean }[] = [];
  private zone: Zone | null = null; private tFire = -1; private tEnd = -1; private t = 0;
  private flashes = [new THREE.Vector4(0, 0, 0, 0.05), new THREE.Vector4(0, 0, 0, 0.05), new THREE.Vector4(0, 0, 0, 0.05)]; private fi = 0;
  private fronts: { d: Vec3; len: number; pts: Vec3[] }[] = [];
  private pts: Vec3[] = Array.from({ length: 48 }, () => V());
  private H = 27; private DR: number; private off: () => void; private vc = V(); private vg = 0; private pull = 0;
  private light: ReturnType<Fx['light']> = null;

  constructor(private k: K, private g: Vec3, private r: number, private dur: number) {
    const fx = k.fx, sp = sprites(fx);
    this.DR = r * 2.1; this.vc.copy(g);
    calm(k, g, r * 2.4, dur + 10, { dust: 0.15, fire: 0.1, debris: 0.3 });
    this.ice = new Ice(fx, 330, 320); this.bolts = new Bolts(fx, 14000); this.strips = new Strips(fx, 6000); this.gr = ground(k, g, r * 1.4);
    deckGeo ??= grid(40, 40, (u, v, o) => o.set(u * 2 - 1, 0, v * 2 - 1));
    tubeGeo ??= grid(48, 32, (u, v, o) => o.set(u, v, 0));
    this.du = { uA: uni(0), uHeat: uni(0), uSpin: uni(0), uPull: uni(0), uF0: uni(this.flashes[0]), uF1: uni(this.flashes[1]), uF2: uni(this.flashes[2]) };
    for (let i = 0; i < 2; i++) {
      const m = mat(fx, DECK_VS, DECK_FS, { ...this.du, uLayer: uni(i) }); this.mats.push(m);
      const o = mesh(fx, deckGeo, m, 3 + i * 0.1); o.position.y = 6 - i * 6; o.scale.setScalar(this.DR * (1 - i * 0.2)); o.scale.y = this.DR; this.deck.add(o);
    }
    this.deck.position.copy(up(g, this.H));
    [[1.4, 0.85, 0.1], [1.0, 1.2, 0.5], [0.6, 1.7, 0.8]].forEach(([l, hot, sd], i) => {
      const u = { uR: uni(6), uH: uni(this.H), uL: uni(l), uA: uni(0), uHot: uni(hot), uSeed: uni(sd) }; this.vu.push(u);
      const m = mat(fx, VORTEX_VS, VORTEX_FS, u); this.mats.push(m); this.vortex.add(mesh(fx, tubeGeo!, m, 6 + i * 0.1));
    });
    this.vortex.visible = false;
    const grp = new THREE.Group(); grp.add(this.deck, this.gr.obj, this.ice.obj, this.vortex, this.strips.mesh, this.bolts.s.mesh);

    // Phase 1: a crown of glacial spires leaning over the eye.
    const toCam = k.pos.clone().sub(g).setY(0).normalize();
    const add = (bs: Blade[], d: number) => bs.forEach((b, i) => this.spires.push({ b, d, main: i === 0 && b.s.y > 8 }));
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU + rnd(-0.15, 0.15), c = Math.cos(a), s = Math.sin(a), near = Math.max(0, c * toCam.x + s * toCam.z);
      if (near > 0.75) continue;
      const d = r * rnd(0.62, 0.78), h = rnd(15, 23) * (1 - near * 0.6);
      add(this.ice.cluster(this.seat(polar(g, a, d)), V(-c * 0.35, 1, -s * 0.35), h, 5, { delay: 0.35 + i * 0.07, grow: 0.55, glow: 1, w: 0.17 }), d / r);
    }
    for (let i = 0; i < 26; i++) {
      const a = rnd(0, TAU), d = r * rnd(0.3, 1.0), c = Math.cos(a), s = Math.sin(a);
      add(this.ice.cluster(this.seat(polar(g, a, d)), V(c * 0.7, 1, s * 0.7), rnd(2.5, 6), 2, { delay: (d / r) * 0.8, grow: 0.25, glow: 0.8 }), d / r);
    }
    surge(fx, g, r, 26, RIME, 0.5, 2.6);
    sp.add(SP.flare, { p: up(g, 3), s0: 14, s1: 20, life: 0.5, col: COLD, a: 1.4, rot: 0, fin: 0, fout: 1 });
    glints(fx, up(g, 2), 120, 30, 2.5);
    fx.light(up(g, 6), 0x60a8ff, 3.5, 45, 1.5);
    fx.shake(0.4, 1);
    // The call leaves the hero's hands.
    sp.add(SP.flare, { p: k.hand(), s0: 3, s1: 5, life: 0.5, col: VOLT2, a: 1.3, rot: 0, fin: 0, fout: 1 });
    this.bolts.add(up(k.chest, 1), up(g, this.H), { w: 0.8, life: 0.5, branches: 3 });

    this.off = sp.drawer((s) => this.draw(s));
    live(fx, grp, (dt, t) => this.tick(dt, t), { k, done: () => { this.off(); this.ice.dispose(); this.bolts.dispose(); this.strips.dispose(); this.gr.dispose(); this.mats.forEach((m) => m.dispose()); this.light?.release(); } });
  }
  private seat(p: Vec3) { const y = this.k.hub.floor(p.x, p.z, this.g.y + 4); p.y = (Math.abs(y - this.g.y) > 3.5 ? this.g.y : y) - 0.5; return p; }
  private flashAt(p: Vec3, v: number, w = 0.04) { const f = this.flashes[this.fi++ % 3]; f.set((p.x - this.g.x) / this.DR, (p.z - this.g.z) / this.DR, v, w); }

  /** Phase 2: one strike from the deck. */
  strike(p: Vec3, i: number) {
    const fx = this.k.fx, top = V(p.x + rnd(-8, 8), this.g.y + this.H + 2, p.z + rnd(-8, 8));
    this.bolts.add(top, p, { w: 1.3, life: 0.55, branches: 7, rough: 0.17 });
    this.bolts.add(top, p, { w: 0.8, life: 0.35, branches: 2, rough: 0.2, delay: 0.08, col: VOLT2 });
    for (let j = 0; j < 4; j++) this.bolts.add(up(p, 0.4), polar(p, rnd(0, TAU), rnd(6, 11), 0.4), { w: 0.6, life: 0.4, branches: 1, depth: 4, delay: 0.05 });
    strikeFx(fx, p, 7);
    this.flashAt(top, 2.2);
    this.gr.u.uCharge.value = 0.5;
    // Nearby spires take the charge.
    let best: Blade | null = null, bd = 22;
    for (const s of this.spires) { const d = s.b.p.distanceTo(p); if (d < 12) s.b.charge = 1; if (s.main && d < bd) { bd = d; best = s.b; } }
    if (best) { best.charge = 1.3; this.bolts.add(up(p, 1), best.p.clone().add(V(0, best.s.y * 0.8, 0).applyQuaternion(best.q)), { w: 0.7, life: 0.35, branches: 2, depth: 4, delay: 0.06 }); }
    if (i % 3 === 0) {
      for (let j = 0; j < 3; j++) { const a = rnd(0, TAU); this.bolts.add(polar(this.g, a, this.r * 0.3, this.H - 2), polar(this.g, a + rnd(-0.6, 0.6), this.r * 1.5, this.H + 2), { w: 1.1, life: 0.5, branches: 4, delay: j * 0.06 }); }
      this.flashAt(this.g, 1.2, 0.3);
    }
    fx.shake(0.2, 0.25);
  }

  /** Phase 3. */
  ignite(z: Zone) {
    const fx = this.k.fx, g = this.g, sp = sprites(fx);
    this.zone = z; this.tFire = this.t;
    sp.add(SP.blast, { p: g, s0: 16, s1: 22, life: 1.6, col: ASH, a: 0.4, heat: 1, f0: 0.08, f1: 0.7 });
    sp.add(SP.flare, { p: up(g, 4), s0: 16, s1: 22, life: 0.4, col: HOT, a: 1.3, rot: 0, fin: 0, fout: 1 });
    wall(fx, g, { r: 16, h: 7, life: 1, a: 1.05 });
    emberBurst(fx, up(g, 3), 120, 25, 5, 2.5);
    comets(fx, up(g, 2), 14, 45, 1.8, g.y);
    this.light = fx.light(up(g, 8), 0xff7a2a, 4, 45, this.dur - this.t + 0.5);
  }
  front(d: Vec3, len: number) { this.fronts.push({ d: d.clone(), len, pts: Array.from({ length: 20 }, () => V()) }); }
  frontStep(p: Vec3, j: number) {
    const fx = this.k.fx, sp = sprites(fx);
    sp.add(SP.plume, { p: V(p.x + rnd(-1.5, 1.5), p.y - 0.3, p.z + rnd(-1.5, 1.5)), s0: rnd(2.2, 3), s1: 3.4, stretch: 1.5, life: rnd(1.2, 1.8), a: 1.05, cool: 0.5 });
    if (j % 3 === 0) { sp.add(SP.air, { p: up(p, 2.5), v: V(0, 5, 0), drag: 2, s0: 4, s1: 6, life: 0.9, col: ASH, a: 0.35, heat: 0.8, f0: 0.2, f1: 0.65 }); sparkBurst(fx, up(p, 1), 12, 14, undefined, 1.6); }
    if (j % 2 === 0) fx.decal(D.scorch, p, 4.5, 8, WHITE, 1.2);
    for (const s of this.spires) if (s.b.p.distanceTo(p) < 8) s.b.heat = Math.max(s.b.heat, 0.5);
  }

  /** Collapse. */
  collapse() {
    const fx = this.k.fx, g = this.g, r = this.r, c = up(g, r * 0.2), sp = sprites(fx);
    this.tEnd = this.t; this.vortex.visible = false; this.light?.release();
    for (const s of this.spires) { s.b.heat = 0.6; s.b.shake = 0; }
    this.ice.shatter(up(g, -4), 42, 1.5, g.y, 300); this.spires = [];
    fx.sfx?.flash(0xffe0c0, 0.3, 0.5); fx.sfx?.chromatic(0.5, 0.8); fx.sfx?.hitStop(0.07); fx.sfx?.shockwave(c, 1, 1.2, r * 3);
    fx.shake(1, 1.6); if (!fx.quiet) fx.ctx.cam?.fovKick(6, 0.8);
    fx.sound('explosion.large', c, 1, 0.8);
    lens(fx, c, r * 2.2, 1.1, 1.5);

    sp.add(SP.flare, { p: c, s0: r * 1.3, s1: r * 1.8, life: 0.5, col: lin(1.8, 1.3, 1.2), a: 1.8, rot: 0, fin: 0, fout: 1 });
    sp.add(SP.glow, { p: c, s0: r * 2, s1: r * 2.6, life: 0.9, col: VOLT, a: 0.5, fin: 0, fout: 1 });
    // Fire: a towering core and a ring of secondary bursts.
    sp.add(SP.blast, { p: up(g, -3), s0: r * 1.5, s1: r * 2.0, life: 3.6, col: ASH, a: 0.9, heat: 1.05, f0: 0.1, f1: 0.95, fout: 0.45 });
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU + rnd(0.4), p = polar(g, a, r * rnd(0.35, 0.6), r * rnd(0.12, 0.3));
      sp.add(SP.air, { p, v: V(Math.cos(a) * 14, rnd(6, 14), Math.sin(a) * 14), drag: 1.5, s0: r * 0.5, s1: r * 0.75, life: rnd(2, 3), col: ASH, a: 0.75, heat: 1.0, f0: 0.1, f1: 0.9, delay: 0.08 + i * 0.05 });
    }
    // A rising cap of fire above the stem.
    for (let i = 0; i < 5; i++) { const a = (i / 5) * TAU; sp.add(SP.air, { p: polar(g, a, 5, 14), v: V(Math.cos(a) * 10, 26, Math.sin(a) * 10), drag: 1.3, s0: r * 0.45, s1: r * 0.75, life: 3.4, col: ASH, a: 0.85, heat: 1.0, f0: 0.12, f1: 0.95, delay: 0.15 + i * 0.06 }); }
    sp.add(SP.plume, { p: up(g, -2), s0: r * 0.5, s1: r * 0.6, stretch: 1.8, life: 2, a: 1.1, cool: 0.4, fin: 0.06, fout: 0.6 });
    for (let i = 0; i < 2; i++) sp.add(SP.column, { p: polar(g, i * 3, 4, -2), s0: r * 1.0, s1: r * 1.3, life: 6.5, col: ASH, a: 0.8, heat: 1.5, delay: 1 + i * 0.4, fin: 0.25, fout: 0.5 });
    wall(fx, g, { r: r * 1.05, h: 9, life: 1.3, a: 1.0, lean: 0.5 });
    wall(fx, g, { r: r * 0.7, h: 14, life: 1.3, a: 1.0 });
    comets(fx, c, 12, 55, 3.2, g.y, { life: 1.3, drag: 2, grav: 14 });
    comets(fx, c, 12, 60, 2.4, g.y, { mode: S.kinetic, col: FROST, life: 1.2, drag: 1.6, grav: 16 });
    sparkBurst(fx, c, 140, 60, undefined, 3.5); emberBurst(fx, c, 200, 40, r * 0.5, 3.5, 4); glints(fx, c, 200, 55, 4);
    surge(fx, g, r * 1.3, 22, VAPOUR, 0.5, 3.2, 0.3, 0.8);
    // Lightning thrown out in every direction.
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + rnd(0.3), e = i % 2 ? polar(g, a, r * rnd(0.9, 1.4)) : polar(g, a, r * rnd(0.8, 1.3), rnd(20, 45));
      this.bolts.add(up(g, 8), e, { w: 1.6, life: 0.55, branches: 4, delay: rnd(0, 0.25) });
    }
    for (let i = 0; i < 4; i++) { const p = polar(g, (i / 4) * TAU + rnd(1), r * rnd(0.6, 1.0)); this.bolts.add(up(p, this.H + 10), p, { w: 1.5, life: 0.45, branches: 4, delay: 0.4 + i * 0.2 }); }
    this.flashAt(g, 1.5, 0.3);
    fx.light(up(g, 14), 0xff8a40, 6, 45, 3);
    fx.light(up(g, 10), 0x8a8cff, 5, 45, 0.8);
    fx.decal(D.light, g, r * 2, 1.5, HOT, 1);
    // Fires left burning across the scorched ground.
    for (let i = 0; i < 14; i++) sp.add(SP.plume, { p: polar(g, rnd(0, TAU), r * rnd(0.15, 0.9), -0.5), s0: rnd(2.5, 4.5), s1: 2, stretch: 1.6, life: rnd(4, 6.5), a: 1.05, cool: 0.5, delay: rnd(0.6, 1.2), fin: 0.1, fout: 0.5 });
  }

  private draw(s: ReturnType<typeof sprites>) {
    const now = this.k.fx.time;
    if (this.vg > 0.01 && this.tEnd < 0) {
      const c = this.vc, g = this.vg;
      s.draw(SP.plume, up(c, -1), 8 * g, now * 20, WHITE, 0.95, { stretch: 1.6 });
      s.draw(SP.glow, up(c, 8), 26 * g, 0, HOT, 0.3);
      s.draw(SP.glow, up(c, this.H - 6), 30 * g, 0, HOT, 0.25);
    }
    if (this.pull > 0 && this.tEnd < 0) {
      const c = up(this.g, this.r * 0.2), p = this.pull;
      s.draw(SP.glow, c, 8 + p * 18, 0, lin(1.4, 1.1, 1.8), 0.6 + p * 2.5);
      s.draw(SP.flare, c, 10 + p * 26, 0, VOLT2, p * 2);
    }
  }

  private tick(dt: number, t: number) {
    const k = this.k, fx = k.fx, g = this.g, r = this.r, u = this.gr.u, s = this.strips, du = this.du;
    this.t = t; s.begin();
    const end = this.tEnd < 0 ? -1 : t - this.tEnd, fire = this.tFire < 0 ? -1 : t - this.tFire;
    this.pull = end < 0 ? smooth(this.dur - 1.1, this.dur, t) : 0;
    const pull = this.pull;

    // Storm deck.
    du.uSpin.value += dt * (0.35 + pull * 1.5);
    du.uA.value = smooth(0, 1.2, t) * (end < 0 ? 0.85 : 0.85 * (1 - smooth(0.3, 3, end)));
    du.uHeat.value = fire < 0 ? 0 : end < 0 ? smooth(0, 1, fire) : 1.5 * (1 - smooth(0, 2.5, end));
    du.uPull.value = pull;
    const ds = (0.5 + 0.5 * easeOut(t / 1.5)) * (1 - pull * 0.25) * (end < 0 ? 1 : 0.75 + easeOut(end / 2) * 0.6);
    this.deck.scale.set(ds, 1, ds); this.deck.position.y = g.y + this.H - pull * 8 + (end > 0 ? end * 4 - 8 : 0);
    this.deck.visible = du.uA.value > 0.01;
    for (const f of this.flashes) f.z = Math.max(0, f.z - dt * 5);
    for (let i = end < 0 && t < this.dur ? fx.n((t < 1 ? 40 : 16) * dt) : 0; i > 0; i--) {
      const a = rnd(0, TAU), d = r * rnd(0.5, 1.6);
      sprites(fx).add(SP.puff, { p: polar(g, a, d, this.H + rnd(0, 9) + d * 0.15), v: V(-Math.sin(a) * 14, 0, Math.cos(a) * 14), s0: r * 0.4, s1: r * 0.65, life: 3, col: STORM, a: 0.7, f0: 0.25, f1: 0.7, fin: 0.3, fout: 0.4, heat: fire > 0 ? 0.5 * (1.6 - d / r) : 0 });
    }
    if (end < 0 && Math.random() < dt * 2.5) this.flashAt(polar(g, rnd(0, TAU), r * rnd(0.3, 1.5)), rnd(0.6, 1.2));

    // Ground.
    if (end < 0) {
      u.uIce.value = easeOut(t / 1.1) * 1.25; u.uGlow.value = 0.3 + 1.3 * (1 - smooth(0.3, 1.8, t)) + pull;
      u.uCharge.value = Math.max(pull * 0.25, u.uCharge.value - dt * 2.5);
      if (fire >= 0) { u.uBurn.value = 0.15 + easeOut(fire / 3) * 0.5 + pull * 0.2; u.uHeat.value = 1.1; }
    } else {
      u.uBurn.value = 0.8 + easeOut(end / 0.6) * 0.7; u.uHeat.value = 1.3 * (1 - smooth(0.5, 6, end));
      u.uIceA.value = 1 - smooth(0, 0.5, end); u.uCharge.value = 0;
      u.uWave.value = end < 0.9 ? easeOut(end / 0.9) : 0; u.uWaveC.value.setRGB(1.2, 1.0, 2.2).multiplyScalar(Math.max(0, 1 - end / 0.9));
      u.uFade.value = 1 - smooth(5, 7.5, end);
    }

    for (const q of this.spires) {
      const b = q.b;
      b.charge = Math.max(pull * 0.2, b.charge - dt * 2.5);
      b.glow = 0.25 + 0.8 * (1 - smooth(0.2, 1.2, b.t));
      if (fire >= 0) b.heat = Math.max(b.heat, smooth(0, 3.5, fire) * Math.max(0.15, 1.3 - q.d * 1.2) + pull * 0.3);
      b.shake = pull * 0.25;
    }

    // Blizzard bands circling the storm.
    const wind = smooth(0.6, 1.6, t) * (end < 0 ? 1 : 0);
    if (wind > 0.01) {
      for (let j = 0; j < 6; j++) {
        const ph = t * (1.3 + pull * 2) + j * 1.05, rr = r * (0.8 + (j % 3) * 0.15) * (1 - pull * 0.6), y0 = 2 + j * 3.2;
        for (let i = 0; i < 48; i++) { const x = i / 47, a = ph - x * 2.2; this.pts[i].set(g.x + Math.cos(a) * rr * (1 - x * 0.15), g.y + y0 + x * 6 + Math.sin(x * 5 + j) * 1.5, g.z + Math.sin(a) * rr * (1 - x * 0.15)); }
        const env = (x: number) => Math.sin(x * 3.14);
        if (j % 2) s.add(this.pts, (x) => 3.5 * env(x), RIME, 0.22 * wind, S.smoke, j * 3.1, -t * 20);
        else s.add(this.pts, (x) => 1.6 * env(x), FROST, 1.0 * wind, S.kinetic, j * 3.1, -t * 20);
      }
      for (let i = fx.n(160 * dt); i > 0; i--) { const a = rnd(0, TAU), d = rnd(0.3, 1.1) * r; fx.emit(P.shard, g.x + Math.cos(a) * d, g.y + rnd(1, 30), g.z + Math.sin(a) * d, { vx: -Math.sin(a) * 30, vy: -10, vz: Math.cos(a) * 30, s0: 0.09, life: 0.8, col: COLD, a: 2, spin: 0.03 }); }
    }

    // Fire whirl.
    if (fire >= 0 && end < 0 && this.zone) {
      this.vg = easeOut(fire / 0.9);
      this.vc.lerp(this.zone.p, pull > 0 ? pull : 1);
      if (pull > 0) this.vc.lerpVectors(this.zone.p, g, pull);
      this.vortex.visible = true; this.vortex.position.copy(this.vc);
      for (const v of this.vu) { v.uA.value = this.vg * (1 + pull * 0.3); v.uH.value = (this.H + 4 - pull * 8) * this.vg + 0.1; v.uR.value = 6.5 * (0.4 + 0.6 * this.vg) * (1 - pull * 0.45); }
      this.light?.position.copy(up(this.vc, 8));
      // Loose tongues peeling off the column.
      for (let j = 0; j < 6; j++) {
        const ph = (t * 0.7 + j / 6) % 1, y0 = ph * 0.8;
        for (let i = 0; i < 24; i++) {
          const y = Math.max(0, y0 + 0.18 - (i / 23) * 0.22), a = j * 2.4 + y * 8 - t * 5, rr = (6.5 * (0.75 + y * y * 0.9) + 3 * Math.exp(-y * 8)) * (1 - pull * 0.45);
          this.pts[i].set(this.vc.x + Math.cos(a) * rr, this.vc.y + 0.5 + y * this.H * this.vg, this.vc.z + Math.sin(a) * rr);
        }
        s.add(this.pts, 2.4, WHITE, 0.9 * this.vg * Math.sin(ph * 3.14), S.fire, j * 1.9, 0, 24);
      }
      for (let i = fx.n(140 * dt); i > 0; i--) {
        const y = Math.random(), a = rnd(0, TAU), rr = 4 + y * 8, c = Math.cos(a), sn = Math.sin(a);
        fx.emit(P.ember, this.vc.x + c * rr, this.vc.y + y * this.H, this.vc.z + sn * rr, { vx: -sn * 18 + c * 5, vy: rnd(6, 14), vz: c * 18 + sn * 5, drag: 0.8, s0: rnd(0.12, 0.25), s1: 0.05, life: rnd(0.8, 1.8), col: EMBER, a: 10, turb: 2 });
      }
      if (Math.random() < dt * 5) { const y = rnd(5, this.H - 5); this.bolts.add(polar(this.vc, rnd(0, TAU), 5, y), polar(this.vc, rnd(0, TAU), rnd(12, 20), y + rnd(-8, 8)), { w: 0.7, life: 0.3, branches: 2, depth: 4 }); }
      // Molten seams racing outward.
      for (const f of this.fronts) {
        const head = Math.min(f.len, fire * 18), fade = 1 - smooth(f.len / 18, f.len / 18 + 1.5, fire);
        if (fade <= 0 || head < 2) continue;
        for (let i = 0; i < 20; i++) { const d = Math.max(0, head - i * 0.9); f.pts[i].copy(g).addScaledVector(f.d, d); f.pts[i].y += 1.2; }
        s.add(f.pts, 3.5, WHITE, 1.1 * fade, S.fire, f.d.x * 7 + 3);
      }
    }

    // Everything is drawn into the eye before it goes.
    if (pull > 0) {
      const c = up(g, r * 0.2);
      for (let j = 0; j < 9; j++) {
        const a0 = (j / 9) * TAU + t * 3;
        for (let i = 0; i < 48; i++) { const x = i / 47, rr = r * 1.1 * x * (1.1 - pull * 0.4), a = a0 + x * 2.5; this.pts[i].set(c.x + Math.cos(a) * rr, c.y + (j % 3) * 8 * x - x * 3, c.z + Math.sin(a) * rr); }
        const kind = j % 3;
        if (kind === 0) s.add(this.pts, 3.5, WHITE, 0.5 + pull * 0.8, S.fire, j);
        else { s.add(this.pts, (x) => 1 + x * 2.5, kind === 1 ? FROST : VOLT, (x) => pull * 3 * (1 - x), S.kinetic, j, t * 30); s.add(this.pts, (x) => 0.8 * (1 - x), kind === 1 ? FROST : VOLT, pull * 1.2, S.glow); }
      }
      if (Math.random() < dt * 14) this.bolts.add(polar(g, rnd(0, TAU), r * 0.8, rnd(2, 25)), c, { w: 0.9, life: 0.25, branches: 2, depth: 4 });
      for (let i = fx.n(120 * dt); i > 0; i--) { const d = randDir(); d.y = Math.abs(d.y) * 0.6; d.multiplyScalar(r); fx.emit(P.spark, c.x + d.x, c.y + d.y, c.z + d.z, { vx: -d.x * 2.5, vy: -d.y * 2.5, vz: -d.z * 2.5, s0: 0.15, life: 0.4, col: i % 2 ? HOT : VOLT2, a: 8 }); }
    }

    if (end > 0 && end < 5) {
      for (let i = fx.n(60 * dt * (1 - end / 5)); i > 0; i--) fx.at(P.ember, polar(g, rnd(0, TAU), rnd(0, r), 0.5), { vx: rnd(-1, 1), vy: rnd(3, 8), vz: rnd(-1, 1), s0: 0.18, s1: 0.05, life: 2.5, col: EMBER, a: 10, turb: 2 });
      if (end < 2.5 && Math.random() < dt * 6) { const p = polar(g, rnd(0, TAU), rnd(0, r), 0.5); this.bolts.add(p, polar(p, rnd(0, TAU), 8, rnd(0, 5)), { w: 0.6, life: 0.25, branches: 1, depth: 4 }); }
    }
    s.end(); this.ice.update(dt); this.bolts.update(dt);
    if (end > 7.5 || t > this.dur + 12) return false;
  }
}
