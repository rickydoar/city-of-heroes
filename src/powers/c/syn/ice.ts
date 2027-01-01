import * as THREE from 'three';
import type { Vec3 } from '@/contracts';
import { T } from '../fx/assets';
import { Fx, UP, V, randDir, rnd } from '../fx/fx';
import { refractive } from '../fx/refract';
import { SYN, fracTex, shared } from './common';

const VS = /* glsl */`
attribute vec4 aI; // heat, charge, glow, seed
varying vec3 vN; varying vec3 vW; varying vec3 vL; varying vec4 vI; varying float vS; varying vec3 vE;
void main(){
  mat4 m = modelMatrix*instanceMatrix;
  mat3 m3 = mat3(m);
  vec4 w = m*vec4(position,1.);
  vW = w.xyz; vL = position; vI = aI;
  vec3 sc = vec3(length(m3[0]),length(m3[1]),length(m3[2]));
  vS = sc.x; vE = position*sc;
  vN = normalize(m3*(normal/max(sc*sc,vec3(1e-6))));
  gl_Position = projectionMatrix*viewMatrix*w;
}`;

const FS = /* glsl */`
uniform sampler2D uIceMask;
varying vec3 vN; varying vec3 vW; varying vec3 vL; varying vec4 vI; varying float vS; varying vec3 vE;
void main(){
  vec3 N = normalize(vN), Vd = normalize(cameraPosition-vW);
  if(dot(N,Vd)<0.) N = normalize(N - Vd*dot(N,Vd)*1.2);
  float ndv = clamp(dot(N,Vd),0.,1.);
  float F = 0.04+0.96*pow(1.-ndv,4.);
  // Triplanar-free projection in metres, scaled down for big spires.
  float k = 1./(1.8+vS*2.2);
  vec3 an = abs(N);
  vec2 uv = (an.x>an.z ? vE.zy : vE.xy)*k + vI.w*7.;
  vec3 T1 = normalize(cross(N, vec3(0.01,1.,0.02))), B1 = cross(N,T1);
  vec3 Rf = refract(-Vd, N, 0.76);
  vec2 par = vec2(dot(Rf,T1), dot(Rf,B1));
  vec3 a = frac3(uv);
  vec3 b = frac3(uv*0.8+par*0.25+0.31);
  vec3 c = texture2D(uIceMask, uv*0.6+par*0.6).rgb;
  float inner = a.g*0.5 + b.g*0.7 + c.r*0.6;
  float cloud = b.b*0.6 + c.g*0.6;

  vec2 suv = gl_FragCoord.xy/transmissionSamplerSize;
  vec3 vn = (viewMatrix*vec4(N,0.)).xyz;
  vec2 off = -vn.xy*0.08 + (vec2(b.b,c.g)-0.4)*0.03;
  vec3 bg = sceneAt(suv+off, 2.5);
  float thick = 0.4+ndv*0.9+vS*0.15;

  float dif = max(dot(N,uSun),0.);
  float back = pow(clamp(dot(Vd,-uSun)*0.5+0.5,0.,1.),3.);
  vec3 sunN = mix(uSunCol, vec3(dot(uSunCol,vec3(0.33))), 0.7);
  vec3 L = uAmb*0.8 + sunN*(0.05+dif*0.7+back*0.4);
  float h0 = clamp(vL.y,0.,1.);
  vec3 deep = vec3(0.01,0.07,0.25), pale = vec3(0.4,0.68,0.95);
  vec3 body = mix(bg, vec3(dot(bg,vec3(0.33))), 0.6)*exp(-thick*vec3(2.2,0.8,0.35));
  vec3 milk = mix(deep, pale, clamp(cloud*0.6+inner*0.7+(1.-ndv)*0.3+h0*0.25-0.2,0.,1.))*L;
  body = mix(body, milk, clamp(0.6+cloud*0.3+inner*0.4,0.,0.95));
  // Facet-to-facet contrast.
  body *= 0.35+1.2*clamp(dot(N,normalize(vec3(0.5,0.6,-0.4)))*0.5+0.5,0.,1.);

  float h = clamp(vL.y,0.,1.);
  // Cold light held in the core.
  body += vec3(0.03,0.35,1.6)*vI.z*(0.1+inner*1.3+cloud*0.3)*max(0.,1.3-h*1.3)*uExposure;
  // Lightning running through the fractures.
  body += vec3(0.5,0.55,2.4)*vI.y*(0.3+inner*2.5+F)*uExposure;
  // Heat splitting the ice from the base up.
  float heat = vI.x;
  float cr = smoothstep(0.35,0.95,a.r+a.g*0.3);
  float reach = smoothstep(heat*1.5, heat*1.5-0.6, h+ (b.b-0.5)*0.5);
  vec3 hot = blaze((cr*1.5+cloud*0.2)*reach*min(1.3,heat*1.3));
  body = body*(1.-cr*reach*0.7) + hot;

  float frost = smoothstep(0.75,1.0, a.b*0.7 + (1.-h)*0.4 + max(N.y,0.)*0.2 + a.g*0.2)*(1.-reach*0.8);
  vec3 rime = vec3(0.8,0.9,1.0)*(uAmb + uSunCol*(dif*0.8+0.1));
  vec3 R = reflect(-Vd,N);
  vec3 refl = envAt(R, 0.08)*vec3(0.8,0.95,1.1);
  float sd = max(dot(R,uSun),0.);
  vec3 col = mix(body, refl, F*0.8) + uSunCol*(pow(sd,300.)*20.+pow(sd,30.)*0.5);
  col += vec3(0.5,0.8,1.2)*F*0.35*L;
  col = mix(col, rime, frost*0.7);
  gl_FragColor = vec4(col,1.);
  /*OUT*/
}`.replace('/*OUT*/', '#include <tonemapping_fragment>\n#include <colorspace_fragment>');

function rng(seed: number) { let s = seed * 9301 + 49297; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }

/** Faceted glacial blade: an irregular prism with a sheared, chiselled point. Base at y=0, tip near y=1. */
function bladeGeo(seed: number, sides = 6) {
  const r = rng(seed), pos: number[] = [];
  const ang: number[] = [], rad: number[] = [];
  for (let i = 0; i < sides; i++) { ang.push(((i + r() * 0.5) / sides) * 6.283); rad.push(0.7 + r() * 0.5); }
  const sh = 0.3 + r() * 0.3, tip = V((r() - 0.5) * 1.1, 1, (r() - 0.5) * 0.8), flat = 0.6 + r() * 0.3;
  const ring = (y: number, s: number, j: number, lean: number) => ang.map((a, i) => V(Math.cos(a) * rad[i] * s + tip.x * lean, y + (r() - 0.5) * j, Math.sin(a) * rad[i] * s * flat + tip.z * lean));
  const rings = [ring(-0.1, 1.15, 0, 0), ring(sh * 0.5, 1.0, 0.08, 0.1), ring(sh, 0.85, 0.16, 0.3), ring(sh + (1 - sh) * 0.5, 0.45, 0.12, 0.7)];
  const tri = (a: Vec3, b: Vec3, c: Vec3) => pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  for (let i = 0; i < sides; i++) {
    const n = (i + 1) % sides;
    for (let k = 0; k < 3; k++) { const A = rings[k], B = rings[k + 1]; tri(A[i], B[i], B[n]); tri(A[i], B[n], A[n]); }
    tri(rings[3][i], tip, rings[3][n]);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  return g;
}
function shardGeo(seed: number) {
  const r = rng(seed), g = new THREE.OctahedronGeometry(1, 0), p = g.attributes.position, map = new Map<string, Vec3>();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i)},${p.getY(i)},${p.getZ(i)}`;
    let q = map.get(key); if (!q) map.set(key, (q = V(p.getX(i) * (0.5 + r() * 0.6), p.getY(i) * (1 + r()), p.getZ(i) * (0.3 + r() * 0.4))));
    p.setXYZ(i, q.x, q.y, q.z);
  }
  g.computeVertexNormals(); return g;
}

export interface Blade { p: Vec3; q: THREE.Quaternion; s: Vec3; t: number; grow: number; life: number; heat: number; charge: number; glow: number; seed: number; v: Vec3 | null; spin: Vec3; floor: number; batch: number; dead: boolean; shake: number }

let geos: THREE.BufferGeometry[] | null = null;
const mats = new WeakMap<Fx, THREE.Material>();
const _m = new THREE.Matrix4(), _s = V(), _p = V(), _q = new THREE.Quaternion(), _d = V();

/** A field of ice blades and flying shards owned by one effect. */
export class Ice {
  obj = new THREE.Group();
  list: Blade[] = [];
  private meshes: THREE.InstancedMesh[] = [];
  private data: THREE.InstancedBufferAttribute[] = [];
  constructor(fx: Fx, cap = 160, shards = 240) {
    geos ??= [bladeGeo(3, 6), bladeGeo(11, 5), bladeGeo(29, 7), shardGeo(5)];
    let m = mats.get(fx);
    if (!m) mats.set(fx, (m = refractive('synIce', VS, SYN.replace('uniform vec3 uAmb; uniform vec3 uSun; uniform vec3 uSunCol;', '') + FS, { ...fx.shared, ...shared(fx), uIceMask: T.iceMask(), uFrac: fracTex() })));
    geos.forEach((g, i) => {
      const n = i === 3 ? shards : Math.ceil(cap / 3) + 20, geo = new THREE.BufferGeometry();
      geo.setAttribute('position', g.attributes.position); geo.setAttribute('normal', g.attributes.normal);
      const d = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4); d.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('aI', d);
      const im = new THREE.InstancedMesh(geo, m, n); im.count = 0; im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.castShadow = i < 3 && (fx.ctx.quality === 'high' || fx.ctx.quality === 'ultra');
      this.meshes.push(im); this.data.push(d); this.obj.add(im);
    });
  }
  blade(p: Vec3, dir: Vec3, h: number, w: number, o: { delay?: number; grow?: number; life?: number; glow?: number } = {}) {
    const q = new THREE.Quaternion().setFromUnitVectors(UP, _d.copy(dir).normalize()).multiply(_q.setFromAxisAngle(UP, rnd(0, 6.28)));
    const b: Blade = { p: p.clone(), q, s: V(w, h, w), t: -(o.delay ?? 0), grow: o.grow ?? 0.25, life: o.life ?? 1e9, heat: 0, charge: 0, glow: o.glow ?? 0.3, seed: Math.random(), v: null, spin: V(), floor: p.y, batch: (Math.random() * 3) | 0, dead: false, shake: 0 };
    this.list.push(b); return b;
  }
  /** A main blade with splinters crowding its foot. */
  cluster(p: Vec3, dir: Vec3, h: number, n = 4, o: { delay?: number; grow?: number; life?: number; glow?: number; w?: number } = {}) {
    const d = dir.clone().normalize(), w = o.w ?? 0.22;
    const out = [this.blade(p, d, h, h * w, o)];
    for (let i = 0; i < n; i++) {
      const a = rnd(0, 6.28), hh = h * rnd(0.25, 0.6), c = Math.cos(a), s = Math.sin(a), off = h * w * rnd(0.6, 1.3);
      out.push(this.blade(V(p.x + c * off, p.y, p.z + s * off), V(d.x + c * rnd(0.3, 0.8), d.y, d.z + s * rnd(0.3, 0.8)), hh, hh * w * 1.2, { ...o, delay: (o.delay ?? 0) + rnd(0.02, 0.15) }));
    }
    return out;
  }
  shard(p: Vec3, v: Vec3, size: number, floor: number, life = 1.8, heat = 0) {
    const b: Blade = { p: p.clone(), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd(6), rnd(6), rnd(6))), s: V(size, size, size), t: 0, grow: 0, life: life * rnd(0.7, 1.2), heat, charge: 0, glow: 0.4, seed: Math.random(), v: v.clone(), spin: randDir().multiplyScalar(rnd(4, 12)), floor: floor + size * 0.3, batch: 3, dead: false, shake: 0 };
    this.list.push(b); return b;
  }
  /** Break every standing blade into shards thrown away from `c`. */
  shatter(c: Vec3, speed: number, per = 3, floor = c.y, max = 200) {
    const standing = this.list.filter((b) => !b.v && !b.dead && b.t > 0);
    const k = Math.min(per, max / Math.max(1, standing.length));
    for (const b of standing) {
      b.dead = true;
      _d.set(0, 1, 0).applyQuaternion(b.q);
      for (let i = Math.floor(k + Math.random()); i > 0; i--) {
        const p = b.p.clone().addScaledVector(_d, b.s.y * rnd(0.1, 0.9));
        const v = p.clone().sub(c); v.y = 0; if (v.lengthSq() < 0.01) randDir(v); v.normalize().multiplyScalar(speed * rnd(0.4, 1.1));
        v.y = speed * rnd(0.3, 0.9); v.x += rnd(-3, 3); v.z += rnd(-3, 3);
        this.shard(p, v, Math.min(1.4, Math.max(0.08, b.s.x * rnd(0.2, 0.5))), floor, 2.2, b.heat * 0.25);
      }
    }
    for (const b of this.list) if (!b.v) b.dead = true;
  }
  update(dt: number) {
    const n = [0, 0, 0, 0]; let live = 0;
    for (const b of this.list) {
      if (b.dead) continue;
      b.t += dt; if (b.t >= b.life) continue;
      this.list[live++] = b;
      if (b.t < 0) continue;
      const im = this.meshes[b.batch], i = n[b.batch];
      if (i >= im.instanceMatrix.count) continue;
      n[b.batch]++;
      let f = 1;
      _p.copy(b.p);
      if (b.v) {
        b.v.y -= 20 * dt; b.p.addScaledVector(b.v, dt);
        if (b.p.y < b.floor) { b.p.y = b.floor; b.v.y *= -0.3; b.v.x *= 0.6; b.v.z *= 0.6; b.spin.multiplyScalar(0.5); }
        const sp = b.spin.length(); if (sp > 0.01) b.q.premultiply(_q.setFromAxisAngle(_d.copy(b.spin).divideScalar(sp), sp * dt));
        b.heat = Math.max(0, b.heat - dt * 0.8); b.glow = Math.max(0.1, b.glow - dt);
        _p.copy(b.p); f = Math.min(1, (b.life - b.t) / 0.5); _s.copy(b.s).multiplyScalar(f);
      } else {
        const g = Math.min(1, b.t / b.grow);
        // Overshoot slightly, the way ice snaps into place.
        f = 1 + 2.2 * Math.pow(g - 1, 3) + 1.2 * Math.pow(g - 1, 2);
        f *= Math.min(1, (b.life - b.t) / 0.4);
        _s.set(b.s.x * (0.5 + 0.5 * f), b.s.y * Math.max(0.01, f), b.s.z * (0.5 + 0.5 * f));
        if (b.shake > 0) { _p.x += rnd(-1, 1) * b.shake; _p.z += rnd(-1, 1) * b.shake; }
      }
      im.setMatrixAt(i, _m.compose(_p, b.q, _s));
      this.data[b.batch].setXYZW(i, b.heat, b.charge, b.glow, b.seed);
    }
    this.list.length = live;
    this.meshes.forEach((im, i) => { im.count = n[i]; im.visible = n[i] > 0; if (n[i]) { im.instanceMatrix.needsUpdate = true; this.data[i].needsUpdate = true; } });
    return live;
  }
  dispose() { for (const m of this.meshes) { m.geometry.dispose(); m.dispose(); } }
}
