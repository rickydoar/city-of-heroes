import * as THREE from 'three';
import type { GameContext, ImpactInfo, SurfaceKind } from '@/contracts';
import { Geo, L, Mat, mat } from './builder';
import { Collision } from './collision';
import { Segment } from './kit';
import { MAX_DMG, MAX_SEG, Materials, loadTex } from './materials';
import { V3, clamp, rng } from './path';

interface Scar { p: THREE.Vector3; r: number; hole: number; heat: number; kind: number; dent: number; born: number }
interface Bit { p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; w: THREE.Vector3; s: THREE.Vector3; life: number; rest: boolean; floor: number }
interface Puff { p: THREE.Vector3; v: THREE.Vector3; age: number; life: number; s0: number; s1: number; rot: number; shade: number }

const REBUILD_AFTER = 150, REBUILD_DIST = 700;

export class Damage {
  scars: Scar[] = [];
  private bits: Bit[] = [];
  private puffs: Puff[] = [];
  private rubble: THREE.InstancedMesh;
  private girders: THREE.InstancedMesh;
  private girderBits: Bit[] = [];
  private smoke: THREE.InstancedMesh;
  private smokeA: THREE.InstancedBufferAttribute;
  private wrecks: { mesh: THREE.Mesh; born: number; p: THREE.Vector3 }[] = [];
  private r = rng(99);
  private m4 = new THREE.Matrix4(); private dq = new THREE.Quaternion(); private e = new THREE.Euler();
  private time = 0;
  private cap: number;
  group = new THREE.Group();

  constructor(private ctx: GameContext, private M: Materials, private col: Collision, private segs: Segment[]) {
    this.cap = { low: 80, medium: 160, high: 260, ultra: 360 }[ctx.quality] ?? 160;
    // chipped chunk
    const g = new THREE.IcosahedronGeometry(0.5, 1), pa = g.attributes.position;
    const seen = new Map<string, number>();
    for (let i = 0; i < pa.count; i++) {
      const k = `${pa.getX(i).toFixed(2)},${pa.getY(i).toFixed(2)},${pa.getZ(i).toFixed(2)}`;
      if (!seen.has(k)) seen.set(k, 0.65 + this.r() * 0.6);
      const f = seen.get(k)!; pa.setXYZ(i, pa.getX(i) * f, pa.getY(i) * f * 0.7, pa.getZ(i) * f);
    }
    g.computeVertexNormals();
    const rm = new THREE.MeshStandardMaterial({ map: loadTex('rubble_d', true), normalMap: loadTex('rubble_n'), color: 0x8a8680, roughness: 0.95, flatShading: true });
    this.rubble = new THREE.InstancedMesh(g, rm, this.cap);
    const gm = new THREE.MeshStandardMaterial({ map: loadTex('rust_d', true), normalMap: loadTex('rust_n'), color: 0x9a8a80, roughness: 0.7, metalness: 0.4 });
    this.girders = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), gm, 80);
    for (const m of [this.rubble, this.girders]) { m.count = 0; m.frustumCulled = false; m.castShadow = ctx.quality !== 'low'; m.receiveShadow = true; this.group.add(m); }

    const pg = new THREE.PlaneGeometry(1, 1);
    this.smokeA = new THREE.InstancedBufferAttribute(new Float32Array(96 * 4), 4);
    pg.setAttribute('iA', this.smokeA);
    const U = (ctx.render?.uniforms ?? {}) as any, A = M.atmos;
    const sm = new THREE.ShaderMaterial({
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...A.uniforms, map: { value: null }, uNight: M.S.uNight, uSun: U.sunColor ?? { value: new THREE.Color(1, 1, 1) },
        uAmb: A.engine && U.skyFill ? U.skyFill : { value: new THREE.Color(1, 1, 1) }, uLit: { value: A.engine ? 1 : 0 } },
      fog: true, transparent: true, depthWrite: false,
      vertexShader: `attribute vec4 iA; varying vec2 vU; varying vec4 vA; varying vec4 vAtm;
#include <fog_pars_vertex>
${A.glsl}
void main(){ vU=uv; vA=iA; vAtm=bridgeAtmos(instanceMatrix[3].xyz); vec4 mvPosition=viewMatrix*instanceMatrix*vec4(0,0,0,1);
float c=cos(iA.z),s=sin(iA.z); mvPosition.xy+=mat2(c,s,-s,c)*position.xy*iA.x; gl_Position=projectionMatrix*mvPosition;
#include <fog_vertex>
}`,
      fragmentShader: `uniform sampler2D map; uniform float uNight, uLit; uniform vec3 uSun, uAmb; varying vec2 vU; varying vec4 vA; varying vec4 vAtm;
#include <fog_pars_fragment>
void main(){
float fr=floor(mod(vA.z*20.0+vA.y*40.0,64.0)); vec2 cell=vec2(mod(fr,8.0),7.0-floor(fr/8.0));
vec4 t=texture2D(map,(cell+clamp(vU,0.01,0.99))/8.0);
float a=t.a*smoothstep(0.0,0.08,vA.y)*(1.0-smoothstep(0.4,1.0,vA.y))*0.7;
vec3 c=t.rgb*vec3(0.62,0.58,0.54)*vA.w*(0.55+0.12*uSun); c*=mix(1.0,0.15,uNight);
// engine lighting is in physical-ish HDR units: treat the sprite as dust with albedo ~0.35
if(uLit>0.5) c=(0.5+t.rgb*3.0)*vec3(0.27,0.255,0.24)*vA.w*(uAmb*0.4+uSun*0.11);
c=c*vAtm.a+vAtm.rgb;
gl_FragColor=vec4(c,a);
#include <tonemapping_fragment>
#include <colorspace_fragment>
#include <fog_fragment>
}`,
    });
    sm.uniforms.map.value = loadTex('smoke', true, false);
    this.smoke = new THREE.InstancedMesh(pg, sm, 96);
    this.smoke.count = 0; this.smoke.frustumCulled = false; this.smoke.renderOrder = 4;
    this.group.add(this.smoke);

    const dg = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.decalA = new THREE.InstancedBufferAttribute(new Float32Array(48), 1);
    dg.setAttribute('iCell', this.decalA);
    const dm = new THREE.MeshStandardMaterial({ map: loadTex('decals', true, false), transparent: true, depthWrite: false, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    dm.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float iCell;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv=(uv+vec2(mod(iCell,2.0),1.0-floor(iCell/2.0)))*0.5;');
    };
    this.decals = new THREE.InstancedMesh(dg, dm, 48);
    this.decals.count = 0; this.decals.frustumCulled = false; this.decals.receiveShadow = true; this.decals.renderOrder = 1;
    this.group.add(this.decals);
  }
  private decals: THREE.InstancedMesh; private decalA: THREE.InstancedBufferAttribute;
  private marks: { m: THREE.Matrix4; cell: number; p: THREE.Vector3; born: number; seg: number }[] = [];
  private addMark(p: THREE.Vector3, size: number, cell: number, seg: number) {
    if (this.marks.length >= 48) this.marks.shift();
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.r() * 6.283);
    this.marks.push({ m: new THREE.Matrix4().compose(p.clone().setY(p.y + 0.04), q, new THREE.Vector3(size, 1, size)), cell, p: p.clone(), born: this.time, seg });
    this.syncMarks();
  }
  private syncMarks() {
    this.marks = this.marks.filter((k) => !this.col.gone.has(k.seg) && !this.col.holes.some((h) => Math.hypot(h.x - k.p.x, h.z - k.p.z) < h.r * 1.3 && Math.abs(h.y - k.p.y) < 4));
    this.marks.forEach((k, i) => { this.decals.setMatrixAt(i, k.m); this.decalA.setX(i, k.cell); });
    this.decals.count = this.marks.length; this.decals.instanceMatrix.needsUpdate = true; this.decalA.needsUpdate = true;
  }

  impact(i: ImpactInfo) {
    if (i.power < 2) return;
    const p = i.point, R = clamp(i.radius, 1, 60);
    if (this.col.bounds.distanceToPoint(p) > R) return;
    // find what was struck
    const deck = this.col.locate(p.x, p.z, p.y, Math.min(R, 12));
    const onDeck = deck && deck.d.rail > 0 && p.y > deck.y - deck.d.depth(deck.t) - R * 0.6 && p.y < deck.y + R * 0.6 + 2 ? deck : null;
    let solidHit: THREE.Vector3 | null = null, surf: SurfaceKind = 'metal';
    let bd = R;
    for (const b of this.col.solids) {
      if (Math.abs(b.cx - p.x) > 150 || Math.abs(b.cz - p.z) > 150) continue;
      const dx = p.x - b.cx, dz = p.z - b.cz, lt = dx * b.ux + dz * b.uz, ls = -dx * b.uz + dz * b.ux;
      const qt = clamp(lt, -b.ht, b.ht), qs = clamp(ls, -b.hs, b.hs), qy = clamp(p.y, b.y0, b.y1);
      const d = Math.hypot(lt - qt, ls - qs, p.y - qy);
      if (d < bd) { bd = d; solidHit = new THREE.Vector3(b.cx + qt * b.ux - qs * b.uz, qy, b.cz + qt * b.uz + qs * b.ux); surf = b.surf; }
    }
    if (!onDeck && !solidHit) return;
    const at = p.clone();
    if (onDeck) { at.y = clamp(p.y, onDeck.y - onDeck.d.depth(onDeck.t), onDeck.y); if (Math.abs(p.y - onDeck.y) < 3) surf = 'asphalt'; }
    else at.copy(solidHit!);

    const kind = i.type === 'cold' ? 2 : i.type === 'fire' || i.type === 'energy' || i.type === 'electric' ? 1 : 0;
    const r = clamp(1.5 + i.power * 0.16 + R * 0.35, 1.5, 28);
    const hole = onDeck && i.power >= 35 && kind !== 2 ? clamp((i.power - 25) * 0.16, 2, 9) : 0;
    const heat = kind === 1 ? 1 : i.power > 30 && kind === 0 ? 0.5 : 0;
    // merge into a nearby scar
    let sc = this.scars.find((s) => s.kind === kind && s.p.distanceTo(at) < Math.max(1.5, s.r * 0.5));
    if (sc) { sc.r = Math.min(30, Math.max(sc.r, r) + r * 0.15); sc.hole = Math.max(sc.hole, hole || (onDeck && sc.r > 12 && kind !== 2 ? 3 : 0)); sc.heat = Math.max(sc.heat, heat); sc.born = this.time; }
    else {
      sc = { p: at, r, hole, heat, kind, dent: clamp(i.power / 60, 0.1, 1.2), born: this.time };
      if (this.scars.length >= MAX_DMG) this.scars.shift();
      this.scars.push(sc);
    }
    this.sync();
    if (onDeck && !sc.hole && kind !== 2 && Math.abs(p.y - onDeck.y) < 3) {
      const d = onDeck.d, room = Math.min(onDeck.s + d.left(onDeck.t), d.right(onDeck.t) - onDeck.s);
      const size = Math.min(r * 2.2, Math.max(1.5, room * 2 + 1));
      const at2 = new THREE.Vector3(at.x, onDeck.y + (d.lift ? d.lift(onDeck.t, onDeck.s) : 0), at.z);
      this.addMark(at2, size, kind === 1 ? 2 : i.power > 15 ? 0 : this.r() < 0.5 ? 1 : 3, d.seg(onDeck.t));
    } else if (this.marks.length) this.syncMarks();

    const n = Math.round(clamp(i.power * 0.6, 3, 40) * (this.cap / 260));
    this.burst(at, n, r, i.power, onDeck ? onDeck.y : -1e9, i.dir);
    this.ctx.destruction?.debris?.(at, surf, Math.round(clamp(i.power * 0.4, 3, 30)), 8 + i.power * 0.3, i.dir);
    if (hole > 0 && onDeck) {
      const seg = this.segs[onDeck.d.seg(onDeck.t) - 1];
      this.wreck(at, hole, seg?.color ?? mat(L.Paint, 0x777777), onDeck.y);
    }
    if (i.power >= 10) this.ctx.events?.emit('world:destroyed', { kind: 'buildingPart', point: at.clone(), size: r, byPlayer: !!i.byPlayer });

    // structural failure
    if (onDeck && kind !== 2 && i.power >= 30) {
      for (const s of this.segs) {
        if (!s.breakable || s.state) continue;
        const d = s.pivot.distanceTo(at);
        const reach = s.half + (i.power >= 80 ? R : 0);
        if (d > reach + 10) continue;
        const own = s.id === onDeck.d.seg(onDeck.t);
        if (!own && i.power < 80) continue;
        s.hp -= i.power >= 80 ? 1 : (i.power - 20) / 90;
        if (s.hp <= 0) this.collapse(s, !!i.byPlayer);
      }
    }
  }

  collapse(s: Segment, byPlayer = true) {
    if (s.state) return;
    s.state = 1; s.time = 0; s.vel = 0; s.drop = 0; s.ang = 0; s.spin = (this.r() < 0.5 ? -1 : 1) * (0.12 + this.r() * 0.15);
    this.col.gone.add(s.id); this.syncMarks();
    for (const t of [s.t0, s.t1]) {
      const e = new THREE.Vector3(...s.path.at(t, 0, -2));
      this.burst(e, 24, 14, 90, -1e9);
      for (let k = 0; k < 8; k++) this.puff(e.clone().add(new THREE.Vector3((this.r() - 0.5) * 20, (this.r() - 0.5) * 8, (this.r() - 0.5) * 20)), 10, 34, 6);
      this.tornEnd(s, t, t === s.t0 ? 1 : -1);
    }
    this.ctx.events?.emit('world:destroyed', { kind: 'building', point: s.pivot.clone(), size: s.half * 2, byPlayer });
    this.ctx.events?.emitAny?.('bridge:collapse', { point: s.pivot.clone(), length: s.half * 2 });
    this.ctx.audio?.play?.('collapse', { at: s.pivot, volume: 1 });
  }

  private addWreck(g: Geo, p: THREE.Vector3) {
    const geo = g.build(); if (!geo) return;
    const m = new THREE.Mesh(geo, this.M.surf); m.castShadow = true; m.receiveShadow = true; m.customDepthMaterial = this.M.depth;
    this.group.add(m); this.wrecks.push({ mesh: m, born: this.time, p: p.clone() });
    if (this.wrecks.length > 16) { const w = this.wrecks.shift()!; this.group.remove(w.mesh); w.mesh.geometry.dispose(); }
  }
  private bentBar(g: Geo, a: V3, d: V3, l: number, w: number, droop: number) {
    let p = a, dir = new THREE.Vector3(...d).normalize();
    for (let k = 0; k < 4; k++) {
      const q: V3 = [p[0] + dir.x * l / 4, p[1] + dir.y * l / 4, p[2] + dir.z * l / 4];
      g.beam(p, q, w, w, [0, 1, 0.01], k === 3);
      p = q; dir.x += (this.r() - 0.5) * 0.5; dir.z += (this.r() - 0.5) * 0.5; dir.y -= droop; dir.normalize();
    }
  }
  /** Rebar and twisted plate around a punched hole. */
  private wreck(at: THREE.Vector3, hole: number, c: Mat, y: number) {
    const g = new Geo(); g.solid = true;
    const steel = mat(L.Paint, 0x4a403a), slabM = mat(L.Rubble, 0x77736d);
    for (let k = 0; k < 22; k++) {
      const a = this.r() * 6.283, cx = Math.cos(a), cz = Math.sin(a), rr = hole * 1.35;
      const p: V3 = [at.x + cx * rr, y - 0.25, at.z + cz * rr];
      if (k % 4 === 0) { g.use({ layer: L.Paint, c: [c.c[0] * 0.6, c.c[1] * 0.6, c.c[2] * 0.6] }, 0.8); this.bentBar(g, [p[0], y - 1.2, p[2]], [-cx, -0.3, -cz], hole * 0.9, 0.3, 0.35); }
      else { g.use(steel); this.bentBar(g, p, [-cx, 0.1 - this.r() * 0.5, -cz], hole * (0.5 + this.r() * 0.4), 0.05, 0.25); }
    }
    g.use(slabM);
    for (let k = 0; k < 14; k++) {
      const a = this.r() * 6.283, rr = hole * (1.05 + this.r() * 0.5), s = 0.3 + this.r() * 0.7;
      const x = at.x + Math.cos(a) * rr, z = at.z + Math.sin(a) * rr;
      if (this.col.floor(x, z, y + 1) === null) continue;
      const u = new THREE.Vector3(Math.cos(a), (this.r() - 0.3) * 0.8, Math.sin(a)).normalize().multiplyScalar(s);
      const w = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(s * 0.8);
      const n = new THREE.Vector3().crossVectors(w, u).normalize().multiplyScalar(0.12);
      g.obox([x, y + 0.1, z], u.toArray() as V3, n.toArray() as V3, w.toArray() as V3);
    }
    this.addWreck(g, at);
  }
  /** Jagged members left hanging off the surviving deck edge. */
  private tornEnd(s: Segment, t: number, dir: number) {
    const other = s.path; const probe = t - dir * 2;
    const nb = this.segs.find((o) => o.path === other && probe > o.t0 && probe < o.t1);
    const g = new Geo(); g.solid = true; g.segId = nb?.id ?? 0;
    const [ux, uz] = s.path.dir(t);
    for (let k = 0; k < 16; k++) {
      const o = (this.r() * 2 - 1) * s.width, edge = k < 6;
      const so = edge ? (k % 2 ? 1 : -1) * s.width : o, dy = edge ? -0.5 - this.r() * 6 : -0.3 - this.r() * 1.5;
      g.use({ layer: L.Paint, c: [s.color.c[0] * 0.7, s.color.c[1] * 0.7, s.color.c[2] * 0.7] }, 0.8);
      this.bentBar(g, s.path.at(t - dir, so, dy), [ux * dir, -0.1 - this.r() * 0.4, uz * dir], edge ? 5 + this.r() * 8 : 2 + this.r() * 4, edge ? 0.6 : 0.2, 0.3);
    }
    g.use(mat(L.Rubble, 0x6a665f));
    for (let o = -s.width + 1; o < s.width - 1; o += 2.2) {
      const l = 0.8 + this.r() * 2.2, c = s.path.at(t + dir * l * 0.4, o, -0.5 - l * 0.2);
      g.obox(c, [ux * l * 0.6 * dir, -l * 0.25, uz * l * 0.6 * dir], [0, 0.25, 0], [-uz * 1.0, (this.r() - 0.5) * 0.4, ux * 1.0]);
    }
    this.addWreck(g, new THREE.Vector3(...s.path.at(t, 0)));
  }

  private burst(at: THREE.Vector3, n: number, r: number, power: number, floor: number, dir?: THREE.Vector3) {
    for (let k = 0; k < n; k++) {
      const girder = power > 25 && k % 6 === 0;
      const list = girder ? this.girderBits : this.bits, cap = girder ? 80 : this.cap;
      if (list.length >= cap) list.shift();
      const a = this.r() * 6.283, sp = (3 + this.r() * 9) * (0.6 + power / 60);
      const v = new THREE.Vector3(Math.cos(a) * sp, 4 + this.r() * sp, Math.sin(a) * sp);
      if (dir) v.addScaledVector(dir, sp * 0.5);
      const s = (0.15 + this.r() ** 2 * 0.9) * (0.7 + power / 70);
      list.push({
        p: at.clone().add(new THREE.Vector3((this.r() - 0.5) * r * 0.6, 0.5, (this.r() - 0.5) * r * 0.6)), v,
        q: new THREE.Quaternion().setFromEuler(this.e.set(this.r() * 6, this.r() * 6, this.r() * 6)),
        w: new THREE.Vector3(this.r() - 0.5, this.r() - 0.5, this.r() - 0.5).multiplyScalar(12),
        s: girder ? new THREE.Vector3(0.25, 0.3, 2 + this.r() * 4) : new THREE.Vector3(s, s, s * (0.7 + this.r() * 0.6)),
        life: 40 + this.r() * 20, rest: false, floor,
      });
    }
    const np = Math.round(clamp(power / 8, 1, 10));
    for (let k = 0; k < np; k++) this.puff(at.clone().add(new THREE.Vector3((this.r() - 0.5) * r, this.r() * 2, (this.r() - 0.5) * r)), r * 0.6 + 1, r * 1.6 + 4, 2.5 + this.r() * 2.5);
  }
  private puff(p: THREE.Vector3, s0: number, s1: number, life: number) {
    if (this.puffs.length >= 96) this.puffs.shift();
    this.puffs.push({ p, v: new THREE.Vector3((this.r() - 0.3) * 3, 1.5 + this.r() * 3, (this.r() - 0.5) * 3), age: 0, life, s0, s1, rot: this.r() * 6.28, shade: 0.7 + this.r() * 0.5 });
  }

  private sync() {
    const S = this.M.S;
    this.col.holes.length = 0;
    this.scars.forEach((s, i) => {
      S.uDmg.value[i].set(s.p.x, s.p.y, s.p.z, s.r);
      S.uDmgB.value[i].set(s.hole, s.heat, s.kind, s.dent);
      if (s.hole > 0) this.col.holes.push({ x: s.p.x, y: s.p.y, z: s.p.z, r: s.hole * 0.9 });
    });
    S.uDmgN.value = this.scars.length;
  }
  private writeSeg(s: Segment) {
    const d = this.M.segData, o = s.id * 4, W = MAX_SEG * 4;
    d[o] = s.pivot.x; d[o + 1] = s.pivot.y; d[o + 2] = s.pivot.z; d[o + 3] = s.state;
    d[W + o] = s.axis.x; d[W + o + 1] = s.axis.y; d[W + o + 2] = s.axis.z; d[W + o + 3] = s.ang;
    d[2 * W + o + 1] = -s.drop;
    this.M.segTex.needsUpdate = true;
  }

  repairAll() {
    this.scars.length = 0; this.sync();
    for (const s of this.segs) { s.hp = 1; if (s.state) { s.state = 0; this.writeSeg(s); } }
    this.col.gone.clear();
    for (const w of this.wrecks) { this.group.remove(w.mesh); w.mesh.geometry.dispose(); }
    this.marks.length = 0; this.syncMarks();
    this.wrecks.length = 0; this.bits.length = 0; this.girderBits.length = 0; this.puffs.length = 0;
    this.rubble.count = this.girders.count = this.smoke.count = 0;
  }

  private stepBits(list: Bit[], mesh: THREE.InstancedMesh, dt: number) {
    if (!list.length && !mesh.count) return;
    let n = 0;
    for (const b of list) {
      b.life -= dt; if (b.life <= 0 || b.p.y < -10) continue;
      if (!b.rest) {
        b.v.y -= 9.8 * dt; const py = b.p.y; b.p.addScaledVector(b.v, dt);
        b.q.multiply(this.dq.setFromEuler(this.e.set(b.w.x * dt, b.w.y * dt, b.w.z * dt)));
        if (b.v.y < 0) {
          let f = this.col.floor(b.p.x, b.p.z, py);
          if (f === null) { const gh = this.ctx.world.groundHeight(b.p.x, b.p.z); if (gh > 0.5) f = gh; }
          if (f !== null && b.p.y < f + b.s.y * 0.3) {
            b.p.y = f + b.s.y * 0.3; b.v.multiplyScalar(0.4); b.v.y *= -0.6; b.w.multiplyScalar(0.5);
            if (b.v.lengthSq() < 2) b.rest = true;
          }
        }
      }
      const k = Math.min(1, b.life / 2);
      mesh.setMatrixAt(n, this.m4.compose(b.p, b.q, this.tmp.copy(b.s).multiplyScalar(k)));
      list[n++] = b;
    }
    list.length = n; mesh.count = n; mesh.instanceMatrix.needsUpdate = true;
  }
  private tmp = new THREE.Vector3();

  update(dt: number) {
    this.time += dt;
    const cam = this.ctx.camera.position;
    let dirty = false;
    for (let i = this.scars.length - 1; i >= 0; i--) {
      const s = this.scars[i];
      if (s.heat > 0) { s.heat = Math.max(0, s.heat - dt * 0.08); this.M.S.uDmgB.value[i].y = s.heat; }
      if (this.time - s.born > REBUILD_AFTER && s.p.distanceTo(cam) > REBUILD_DIST) { this.scars.splice(i, 1); dirty = true; }
    }
    if (dirty) { this.sync(); this.marks = this.marks.filter((k) => this.time - k.born < REBUILD_AFTER || k.p.distanceTo(cam) < REBUILD_DIST); this.syncMarks(); }
    for (const s of this.segs) {
      if (!s.state) continue;
      s.time += dt;
      if (s.state === 1) {
        if (s.time > 0.5) { s.vel += 9.8 * dt; s.drop += s.vel * dt; }
        s.ang += s.spin * dt * Math.min(1.5, s.time);
        const sea = this.M.S.uSea.value;
        if (s.pivot.y - s.drop < sea && s.pivot.y - s.drop + s.vel * dt >= sea) {
          for (let k = 0; k < 10; k++) this.puff(new THREE.Vector3(s.pivot.x + s.along.x * (k - 5) * 6, sea + 3, s.pivot.z + s.along.z * (k - 5) * 6), 14, 40, 5);
        }
        if (s.drop > s.pivot.y + 40 || s.time > 12) s.state = 2;
        this.writeSeg(s);
      } else if (s.time > REBUILD_AFTER && s.pivot.distanceTo(cam) > REBUILD_DIST) { s.state = 0; s.hp = 1; this.col.gone.delete(s.id); this.writeSeg(s); }
    }
    for (let i = this.wrecks.length - 1; i >= 0; i--) {
      const w = this.wrecks[i];
      if (this.time - w.born > REBUILD_AFTER && w.p.distanceTo(cam) > REBUILD_DIST) { this.group.remove(w.mesh); w.mesh.geometry.dispose(); this.wrecks.splice(i, 1); }
    }
    this.stepBits(this.bits, this.rubble, dt); this.stepBits(this.girderBits, this.girders, dt);
    if (this.puffs.length || this.smoke.count) {
      let n = 0;
      for (const p of this.puffs) {
        p.age += dt; if (p.age > p.life) continue;
        const u = p.age / p.life; p.p.addScaledVector(p.v, dt); p.v.multiplyScalar(1 - dt * 0.5);
        this.smoke.setMatrixAt(n, this.m4.makeTranslation(p.p.x, p.p.y, p.p.z));
        this.smokeA.setXYZW(n, (p.s0 + (p.s1 - p.s0) * (1 - (1 - u) ** 2)) * 1.5, u, p.rot, p.shade);
        this.puffs[n++] = p;
      }
      this.puffs.length = n; this.smoke.count = n; this.smoke.instanceMatrix.needsUpdate = true; this.smokeA.needsUpdate = true;
    }
  }
}
