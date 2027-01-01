import * as THREE from 'three';
import type { Vec3 } from '@/contracts';
import type { K } from '../core/kit';
import { T } from '../fx/assets';
import { D, Fx, P, V, WHITE, easeOut, randDir, rnd, type Col } from '../fx/fx';
import { lens } from '../fx/recipes';
import { EMBER, S, SPARK, Strips, TAU, Wake, grid, lin, live, mat, mesh, smooth, uni, up, type U } from './common';
import { SP, sprites } from './sprites';

export const FROST = lin(0.25, 0.6, 1.6), RIME = lin(0.62, 0.72, 0.85), VAPOUR = lin(0.95, 0.95, 0.97), ASH = lin(0.13, 0.12, 0.115), GRIT = lin(0.36, 0.33, 0.3);
export const VOLT = lin(0.35, 0.3, 1.9), VOLT2 = lin(0.7, 0.75, 1.6), PSI = lin(0.75, 0.3, 1.6), HOT = lin(1.6, 0.6, 0.15);
export const polar = (c: Vec3, a: number, r: number, y = 0) => V(c.x + Math.cos(a) * r, c.y + y, c.z + Math.sin(a) * r);

/** Thin the world's dust, fire and debris where this effect draws its own blast. Call before the damage lands. */
export function calm(k: K, p: Vec3, radius: number, duration: number, o: { dust?: number; fire?: number; debris?: number; id?: string } = {}) {
  k.ctx.events?.emitAny?.('destruction:calm', { point: p.clone(), radius, duration, dust: 0.2, fire: 0.15, debris: 0.4, ...o });
}

// ---------- ground ----------
const GROUND_VS = /* glsl */`
varying vec3 vW; varying vec2 vUv;
void main(){ vUv = uv*2.-1.; vec4 w = modelMatrix*vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`;
const GROUND_FS = /* glsl */`
uniform float uIce, uIceA, uBurn, uHeat, uCharge, uR, uSeed, uWave, uGlow, uPsi, uFade;
uniform vec3 uWaveC;
uniform sampler2D uIceMask;
varying vec3 vW; varying vec2 vUv;
float sq(float x){ return x*x; }
void main(){
  float r = length(vUv); vec2 dir = vUv/max(r,1e-3);
  vec2 w = vW.xz + uSeed*13.;
  vec3 n1 = fl(w*0.045), n2 = fl(w*0.16);
  vec3 fr = frac3(w*0.07+n1.rg*0.05), fr2 = frac3(w*0.23+0.5+n2.rg*0.04);
  // Radial streaks give the spreading front its fingers.
  float ang = atan(dir.y,dir.x);
  float streak = textureLod(uFlow, vec2(ang*0.95493+uSeed, r*0.35), 1.).r*0.6 + textureLod(uFlow, vec2(ang*2.22817, r*0.6+uSeed), 1.).b;
  float rr = r + (n1.g-0.4)*0.35 - streak*0.18;
  float edge = smoothstep(1.,0.85,r);

  float ice = smoothstep(uIce, uIce-0.12, rr)*uIceA;
  float front = exp(-sq((rr-uIce+0.05)*14.))*step(0.01,uIce)*smoothstep(1.3,1.0,uIce)*uIceA;
  float burn = smoothstep(uBurn, uBurn-0.15, rr);
  float bfront = exp(-sq((rr-uBurn+0.06)*10.))*step(0.01,uBurn)*smoothstep(1.4,1.0,uBurn);
  ice *= 1.-burn;

  vec3 L = uAmb + uSunCol*0.55;
  vec3 im = texture2D(uIceMask, w*0.09).rgb;
  float cover = clamp(0.3+fr.b*0.4+im.g*0.6+n1.g*0.6+n2.g*0.3-0.1,0.,1.);
  vec3 iceC = mix(vec3(0.06,0.18,0.36), vec3(0.6,0.72,0.86), clamp(im.g*0.8+n1.g*0.7+fr.b*0.4+streak*0.3-0.4,0.,1.))*L;
  iceC += (fr.g*0.35+im.r*0.5)*L*0.5;
  float ia = ice*cover*0.75;
  vec3 col = iceC*ia; float al = ia;
  col += vec3(0.1,0.45,1.5)*(front*1.6 + ice*uGlow*(fr.g*1.5+streak*0.5+im.r*0.6))*uExposure;
  col += vec3(0.5,0.5,2.2)*uCharge*ice*(fr.g*2.5+fr2.g+0.15)*uExposure;

  // Charred ground split by molten fissures.
  float ca = burn*(0.55+0.35*n2.g)*smoothstep(1.05,0.6,rr);
  col += vec3(0.02,0.018,0.016)*L*ca; al += ca;
  float fis = uR<12. ? max(frac3(w*0.16+n2.rg*0.05).r, fr2.r*0.5) : max(fr.r, fr2.r*0.55);
  float flick = 0.75+0.5*fl(w*0.08+vec2(uTime*0.05,uTime*0.03)).r;
  float T = (fis*1.5-0.3+(1.-r)*0.25)*uHeat*flick*burn*smoothstep(0.2,0.5,n1.g+0.1) + bfront*(0.8+fis);
  col += blaze(max(T,0.))*smoothstep(1.05,0.7,rr);

  if(uPsi>0.){
    // Slow spiral of force pressed into the ground.
    float sw = ang*0.47746 + r*0.8 - uTime*0.25;
    float sp_ = textureLod(uFlow, vec2(sw, r*1.2+uTime*0.1), 1.).b + textureLod(uFlow, vec2(sw*2., r*1.5), 1.).r*0.3;
    float ringm = exp(-sq((r-0.59)*9.));
    col += vec3(0.45,0.35,1.5)*uPsi*(smoothstep(0.35,0.9,sp_)*ringm*0.9 + ringm*0.08)*uExposure;
  }

  float wv = exp(-sq((rr-uWave)*9.))*step(0.001,uWave)*(0.5+streak+fr.r*0.5);
  col += uWaveC*wv*uExposure;
  gl_FragColor = vec4(col, al)*edge*uFade;
  /*OUT*/
}`;

export type GroundU = Record<'uIce' | 'uIceA' | 'uBurn' | 'uHeat' | 'uCharge' | 'uR' | 'uSeed' | 'uWave' | 'uGlow' | 'uPsi' | 'uWaveC' | 'uFade', THREE.IUniform>;
/** Terrain-hugging disc that can freeze over, burn through and carry a shock front. Radii are 0..1. */
export function ground(k: K, g: Vec3, r: number) {
  const geo = grid(24, 24, (u, v, o) => {
    const x = (u * 2 - 1) * r, z = (v * 2 - 1) * r;
    let y = k.hub.floor(g.x + x, g.z + z, g.y + 2.5) - g.y;
    if (Math.abs(y) > 2.4) y = 0;
    o.set(x, y + 0.08, z);
  });
  const u: GroundU = { uIce: uni(0), uIceA: uni(1), uBurn: uni(0), uHeat: uni(0), uCharge: uni(0), uR: uni(r), uSeed: uni(rnd(0, 3)), uWave: uni(0), uGlow: uni(0), uPsi: uni(0), uFade: uni(1), uWaveC: uni(new THREE.Color(1, 1, 1)) };
  const m = mat(k.fx, GROUND_VS, GROUND_FS, { ...u, uIceMask: T.iceMask() }, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const o = mesh(k.fx, geo, m, 2); o.position.copy(g);
  return { obj: o, u, set: (key: keyof GroundU, v: number) => { u[key].value = v; }, dispose: () => { geo.dispose(); m.dispose(); } };
}

// ---------- rings ----------
const WALL_VS = /* glsl */`
uniform float uR, uH, uTime, uLean;
varying vec2 vUv; varying float vZ; varying float vFace;
void main(){
  vUv = uv;
  float a = uv.x*6.28318;
  float r = uR + uv.y*uH*uLean + (sin(a*9.+uTime*2.)+sin(a*5.-uTime))*uH*0.15;
  vec3 n = vec3(cos(a),0.,sin(a));
  vec4 w = modelMatrix*vec4(n*r+vec3(0.,uv.y*uH,0.),1.);
  vFace = abs(dot(n, normalize(cameraPosition-w.xyz)));
  vec4 mv = viewMatrix*w; vZ=-mv.z;
  gl_Position = projectionMatrix*mv;
}`;
const WALL_FS = /* glsl */`
uniform float uA, uSeed, uRep;
varying vec2 vUv; varying float vZ; varying float vFace;
void main(){
  float x = vUv.x*uRep + uSeed;
  float big = textureLod(uFlow, vec2(vUv.x*max(1.,floor(uRep*0.5))+uSeed, 0.2+uTime*0.05), 1.).g;
  float big2 = textureLod(uFlow, vec2(vUv.x*uRep*0.5+uSeed*3., 0.6+uTime*0.1), 2.).r;
  float y = vUv.y*(1.7-big*1.3-big2*0.5)+0.1;
  float T = wallFire(uTime*22., vec2(x, y)) + wallFire(uTime*19.+20., vec2(-x+0.37, y*1.15))*0.35;
  T *= uA*(0.4+big*1.2+big2*0.4)*smoothstep(0.,0.2,vUv.y)*smoothstep(1.,0.8,vUv.y);
  gl_FragColor = fireOut(T, 0.6)*smoothstep(0.02,0.35,vFace)*softDepth(vZ,1.)*smoothstep(2.,10.,vZ);
  /*OUT*/
}`;
let wallGeo: THREE.BufferGeometry | null = null;
export interface WallO { r0?: number; r: number; h: number; life: number; a?: number; lean?: number; hold?: number; grow?: number }
/** An expanding ring wall of simulated flame. */
export function wall(fx: Fx, g: Vec3, o: WallO) {
  wallGeo ??= grid(96, 4, (u, v, p) => p.set(u, v, 0));
  const u: U = { uR: uni(1), uH: uni(o.h), uA: uni(0), uSeed: uni(rnd(0, 5)), uRep: uni(Math.max(2, 2 * Math.round((o.r * TAU) / (o.h * 4.4)))), uLean: uni(o.lean ?? 0.3) };
  const m = mat(fx, WALL_VS, WALL_FS, u), ob = mesh(fx, wallGeo, m, 6);
  ob.position.copy(g); ob.position.y -= 0.3;
  const r0 = o.r0 ?? o.r * 0.1, grow = o.grow ?? 0.8, hold = o.hold ?? 0.3;
  return live(fx, ob, (_, t) => {
    const k = t / o.life; if (k >= 1) return false;
    u.uR.value = r0 + (o.r - r0) * easeOut(k / grow);
    u.uH.value = o.h * (0.4 + 0.6 * easeOut(k * 3)) * (1 - 0.4 * smooth(hold, 1, k));
    u.uA.value = (o.a ?? 1) * smooth(0, 0.08, k) * (1 - smooth(hold, 1, k));
  }, { done: () => m.dispose() });
}

// ---------- lightning ----------
function jag(a: Vec3, b: Vec3, rough: number, depth: number) {
  let pts = [a.clone(), b.clone()], amp = a.distanceTo(b) * rough;
  const d = b.clone().sub(a).normalize();
  for (let l = 0; l < depth; l++) {
    const out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const o = randDir(); o.addScaledVector(d, -o.dot(d));
      out.push(pts[i - 1].clone().lerp(pts[i], 0.5).addScaledVector(o, amp * rnd(0.3, 1.2)), pts[i]);
    }
    pts = out; amp *= 0.55;
  }
  return pts;
}
interface Bolt { main: Vec3[]; br: { pts: Vec3[]; w: number; at: number }[]; w: number; t: number; life: number; col: Col; a: number; lead: number }
/** Branching, restriking lightning drawn into one strip batch. */
export class Bolts {
  s: Strips; list: Bolt[] = [];
  constructor(private fx: Fx, cap = 9000) { this.s = new Strips(fx, cap, 8); }
  add(a: Vec3, b: Vec3, o: { w?: number; life?: number; rough?: number; branches?: number; col?: Col; a?: number; depth?: number; lead?: number; delay?: number } = {}) {
    const rough = o.rough ?? 0.16, depth = o.depth ?? 5, main = jag(a, b, rough, depth), len = a.distanceTo(b), dir = b.clone().sub(a).normalize();
    const br: Bolt['br'] = [];
    const nb = Math.round((o.branches ?? 4) * Math.min(1, this.fx.mul + 0.3));
    for (let i = 0; i < nb; i++) {
      const at = rnd(0.1, 0.8), s = main[Math.floor(at * (main.length - 1))];
      const d = dir.clone().add(randDir().multiplyScalar(0.9)).normalize(), l = len * rnd(0.15, 0.4);
      const pts = jag(s, s.clone().addScaledVector(d, l), rough * 1.3, Math.max(2, depth - 2));
      br.push({ pts, w: rnd(0.35, 0.6), at });
      if (depth >= 5 && Math.random() < 0.6) {
        const s2 = pts[pts.length >> 1], d2 = d.clone().add(randDir().multiplyScalar(0.8)).normalize();
        br.push({ pts: jag(s2, s2.clone().addScaledVector(d2, l * 0.5), rough * 1.4, 2), w: 0.25, at: at + 0.1 });
      }
    }
    this.list.push({ main, br, w: o.w ?? 0.6, t: -(o.delay ?? 0), life: o.life ?? 0.4, col: o.col ?? VOLT, a: o.a ?? 1, lead: o.lead ?? 0.05 });
  }
  update(dt: number) {
    const s = this.s; s.begin();
    this.list = this.list.filter((b) => (b.t += dt) < b.life);
    for (const b of this.list) {
      if (b.t < 0) continue;
      if (b.t < b.lead) { // stepped leader feeling its way down
        const n = Math.max(2, Math.floor(b.main.length * (b.t / b.lead)));
        s.add(b.main, b.w * 0.5, b.col, b.a * 0.4, S.bolt, 0, 0, n); continue;
      }
      const u = (b.t - b.lead) / (b.life - b.lead);
      // Return stroke, then two weaker restrikes.
      const f = b.a * (Math.exp(-u * 5) * 1.2 + 0.7 * Math.exp(-Math.pow((u - 0.35) * 12, 2)) + 0.5 * Math.exp(-Math.pow((u - 0.62) * 14, 2)) + 0.12 * (1 - u));
      s.add(b.main, b.w * (0.7 + 0.4 * Math.min(1, f)), b.col, f, S.bolt);
      for (const q of b.br) if (u < 0.7) s.add(q.pts, (x) => b.w * q.w * (1 - x * 0.8), b.col, (x) => f * 0.7 * (1 - x * 0.7), S.bolt);
    }
    s.end();
    return this.list.length;
  }
  dispose() { this.s.dispose(); }
}

/** Comets of flame thrown from a blast on ballistic arcs. */
export function comets(fx: Fx, c: Vec3, n: number, speed: number, size: number, floor: number, o: { col?: Col; mode?: number; grav?: number; drag?: number; life?: number; lift?: number } = {}) {
  const N = Math.max(3, fx.n(n)), s = new Strips(fx, N * 44), mode = o.mode ?? S.fire, col = o.col ?? WHITE;
  const ps = Array.from({ length: N }, (_, i) => {
    const a = (i / N) * TAU + rnd(-0.3, 0.3), e = rnd(0.2, 1.2) * (o.lift ?? 1);
    return { p: c.clone(), v: V(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)).multiplyScalar(speed * rnd(0.6, 1.15)), w: new Wake(0.4, 20), life: (o.life ?? 1) * rnd(0.6, 1.2), sz: size * rnd(0.6, 1.2) };
  });
  live(fx, s.mesh, (dt, t) => {
    let any = false; s.begin();
    for (const q of ps) {
      if (t < q.life) {
        any = true;
        q.v.multiplyScalar(Math.exp(-(o.drag ?? 1.8) * dt)); q.v.y -= (o.grav ?? 9) * dt;
        q.p.addScaledVector(q.v, dt); if (q.p.y < floor + 0.2) { q.p.y = floor + 0.2; q.v.y *= -0.3; q.v.multiplyScalar(0.6); }
        if (dt > 0) q.w.push(q.p, dt);
        if (mode === S.fire && Math.random() < dt * 25) fx.at(P.ember, q.p, { vx: rnd(-1, 1), vy: rnd(0, 2), vz: rnd(-1, 1), s0: 0.06 * size + 0.02, s1: 0.02, life: 1, col: EMBER, a: 10, turb: 1 });
      } else if (q.w.fade(dt)) any = true;
      q.w.draw(s, 0.4 * q.sz, col, (mode === S.fire ? 1.2 : 1.5) * (1 - smooth(q.life * 0.5, q.life, t)), mode);
    }
    s.end();
    return any;
  }, { done: () => s.dispose() });
}

export function sparkBurst(fx: Fx, p: Vec3, n: number, speed: number, col: Col = SPARK, size = 1) {
  fx.burst(P.spark, p, n, speed, { s0: 0.03 * size, s1: 0.012 * size, life: 0.9, col, a: 10, g: 12, drag: 1.2, up: 0.3, spin: 0.035 });
}
export function emberBurst(fx: Fx, p: Vec3, n: number, speed: number, spread = 1, size = 1, life = 2.5) {
  fx.burst(P.ember, p, n, speed, { s0: 0.06 * size, s1: 0.02, life, col: EMBER, a: 10, g: -1.5, drag: 1.5, turb: 1.6, up: 0.4, spread });
}

/** Ring of rolling dust or vapour. */
export function surge(fx: Fx, g: Vec3, r: number, n: number, col: Col, a = 0.5, life = 2, delay = 0, heat = 0) {
  const sp = sprites(fx), N = Math.max(5, fx.n(n));
  for (let i = 0; i < N; i++) {
    const an = (i / N) * TAU + rnd(-0.2, 0.2), v = r * rnd(1.6, 2.2), s = r * rnd(0.16, 0.26);
    sp.add(SP.puff, { p: polar(g, an, r * 0.2, s * 0.4), v: V(Math.cos(an) * v, rnd(0.3, 1.5), Math.sin(an) * v), drag: 2.4, s0: s * 0.7, s1: s * 1.7, life: life * rnd(0.8, 1.2), col, a, delay: delay + rnd(0, 0.1), f0: 0.1, heat, spin: rnd(-0.4, 0.4) });
  }
}

/** Compact fireball blast with controlled smoke. */
export function blast(fx: Fx, p: Vec3, r: number, g: Vec3 | null, o: { smoke?: number; k?: number } = {}) {
  const sp = sprites(fx), smoke = o.smoke ?? 0.7, k = o.k ?? 1, c = g ? up(g, r * 0.35) : p;
  sp.add(SP.flare, { p: c, s0: r * 1.6, s1: r * 2, life: 0.25, col: HOT, a: 1.6, rot: 0, fin: 0, fout: 1 });
  if (g) sp.add(SP.blast, { p: up(g, -r * 0.1), s0: r * 1.7, s1: r * 2.2, life: 1.5 + r * 0.08, col: ASH, a: smoke, heat: 1.05, f0: 0.05, f1: 0.9, fout: 0.4 });
  else sp.add(SP.air, { p: c, s0: r * 1.6, s1: r * 2.1, life: 1.4, col: ASH, a: smoke, heat: 1.05, f0: 0.05, f1: 0.9, fout: 0.4 });
  for (let i = 0; i < 3; i++) {
    const d = randDir(); d.y = Math.abs(d.y) * 0.8;
    sp.add(SP.air, { p: c.clone().addScaledVector(d, r * 0.4), v: d.multiplyScalar(r * 1.2), drag: 3, s0: r * 0.9, s1: r * 1.3, life: rnd(0.9, 1.3), col: ASH, a: smoke * 0.6, heat: 1, f0: 0.05, f1: 0.7, delay: 0.04 + i * 0.05 });
  }
  sparkBurst(fx, c, 30 * k, r * 4 + 6); emberBurst(fx, c, 30 * k, r * 2.5, r * 0.3);
  fx.light(up(c, 2), 0xff7a2a, 3.5, r * 4 + 8, 0.7);
  lens(fx, c, r * 1.8, 0.45, 0.9);
  if (g) {
    wall(fx, g, { r: r * 1.3, h: r * 0.5, life: 0.7, a: 1.1 });
    fx.decal(D.scorch, g, r, 10, WHITE, 1.2); fx.decal(D.light, g, r * 2.2, 0.7, HOT, 0.8);
  }
  fx.shake(Math.min(0.6, r / 18), 0.4);
  fx.sfx?.shockwave(c, Math.min(0.7, r / 12), 0.5, r * 2);
  fx.sound(r > 12 ? 'explosion.large' : r > 5 ? 'explosion.medium' : 'explosion.small', c, Math.min(1, 0.4 + r / 15));
}
