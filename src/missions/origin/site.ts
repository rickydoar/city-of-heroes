import * as THREE from 'three';
import type { GameContext, Vec3 } from '@/contracts';
import { model, prop, makeMats, tex, type ModelMats } from '../assets';
import { Fx, Volume, glowSprite, scorchDecal, GAMMA, shared, randDir, lightScale } from '../fx';

import { V, rand, smooth, groundAt, isOpen, damp, safe, openPoint, clearWalk, dist2 } from '../util';

export const ARC = new THREE.Color(0.8, 3.2, 1.3);

export interface SiteFrame { shore: THREE.Vector3; out: THREE.Vector3; along: THREE.Vector3; water: boolean; gap: number }

/** Open ground that isn't part of a sloped, wave-washed bank. */
export function isDry(ctx: GameContext, q: Vec3, r = 1): boolean {
  if (!isOpen(ctx, q, r)) return false;
  const g = groundAt(ctx, q.x, q.z), sea = ctx.world.seaLevel ?? 0;
  if (g < sea + 1) return false;
  return Math.abs(groundAt(ctx, q.x + 2, q.z) - g) < 0.7 && Math.abs(groundAt(ctx, q.x, q.z + 2) - g) < 0.7;
}

/** Locate open water near the start point and derive a frame on the shoreline.
 *  The hull footprint (plus margin) is probed densely so it never overlaps piers or breakwaters. */
export function findSite(ctx: GameContext): SiteFrame {
  const w = ctx.world, s = w.startPoint, sea = w.seaLevel ?? 0;
  const marks = (w.landmarks ?? []).filter((l) => l.radius > 0 && l.radius <= 150 && /ferry|pier|bridge|tower|pyramid|salesforce|transamerica|coit|oracle|alcatraz/i.test(l.id + ' ' + l.name));
  const nearMark = (x: number, z: number, pad: number) => marks.some((l) => Math.hypot(l.position.x - x, l.position.z - z) < l.radius + pad);
  const wet = (x: number, z: number) => {
    if (!w.isWater(x, z)) return false;
    // decks and bridges may sit over water without being flagged as land
    const top = safe(() => w.floorHeight(x, z, sea + 80), -Infinity);
    return !(top > sea + 0.4);
  };
  const dry = (q: Vec3, r: number) => isDry(ctx, q, r);
  const SHIP_OFF = 15; // hull centre lies 15 m along -X from the rig
  const fits = (c: Vec3, out: Vec3, step: number) => {
    const ax = out.z, az = -out.x;
    for (let i = -42; i <= 42; i += step) for (let j = -12; j <= 12; j += step > 4 ? 12 : 4) {
      const u = i - SHIP_OFF, x = c.x + ax * u + out.x * j, z = c.z + az * u + out.z * j;
      if (!wet(x, z) || nearMark(x, z, 10)) return false;
    }
    return true;
  };
  // sample shoreline points on a grid around the start
  const cands: { shore: THREE.Vector3; d: THREE.Vector3; hit: number }[] = [];
  const G = 16, R = 800;
  for (let gx = -R; gx <= R; gx += G) for (let gz = -R; gz <= R; gz += G) {
    const x = s.x + gx, z = s.z + gz, hit = Math.hypot(gx, gz);
    if (hit > R || w.isWater(x, z)) continue;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2, d = V(Math.cos(a), 0, Math.sin(a));
      if (!w.isWater(x + d.x * G, z + d.z * G)) continue;
      let lo = 0, hi = G;
      for (let i = 0; i < 6; i++) { const m = (lo + hi) / 2; if (w.isWater(x + d.x * m, z + d.z * m)) hi = m; else lo = m; }
      cands.push({ shore: V(x + d.x * lo, 0, z + d.z * lo), d, hit });
      break;
    }
  }
  cands.sort((p, q) => p.hit - q.hit);
  let best: SiteFrame | null = null, bestScore = 1e9, tried = 0;
  const seen: Vec3[] = [];
  for (const c0 of cands) {
    const { d, hit } = c0; let shore = c0.shore;
    if (hit * 0.25 > bestScore || tried > 400) break;
    if (seen.some((q) => dist2(q, shore) < 24)) continue;
    seen.push(shore); tried++;
    const n = V();
    for (let i = 0; i < 16; i++) {
      const b = (i / 16) * Math.PI * 2;
      for (const r of [10, 25, 45]) { const sg = w.isWater(shore.x + Math.cos(b) * r, shore.z + Math.sin(b) * r) ? 1 : -1; n.x += Math.cos(b) * sg; n.z += Math.sin(b) * sg; }
    }
    if (n.lengthSq() < 1e-3) n.copy(d);
    n.normalize();
    for (const tw of [0, 0.3, -0.3, 0.6, -0.6]) {
      const o = n.clone().applyAxisAngle(V(0, 1, 0), tw);
      // step inland past any sloped bank until the ground is properly above the waterline
      shore = c0.shore.clone(); let bank = 0;
      let top = -Infinity;
      for (let r = 4; r <= 30; r += 2) { const x = shore.x - o.x * r, z = shore.z - o.z * r; if (!w.isWater(x, z)) top = Math.max(top, Math.min(groundAt(ctx, x, z), sea + 4)); }
      const want = Math.max(sea + 1, top - 0.35);
      while (bank < 30 && groundAt(ctx, shore.x - o.x, shore.z - o.z) < want) { shore.addScaledVector(o, -1); bank++; }
      const at = (u: number, v: number) => V(shore.x + o.z * u + o.x * v, 0, shore.z - o.x * u + o.z * v);
      const quay = at(0, -10);
      if (!isOpen(ctx, quay, 2) || !isOpen(ctx, at(0, -4), 1.5) || nearMark(quay.x, quay.z, 15)) continue;
      if (Math.abs(groundAt(ctx, quay.x, quay.z) - groundAt(ctx, at(0, -4).x, at(0, -4).z)) > 2) continue;
      for (let gap = Math.max(18, Math.ceil((bank + 12) / 6) * 6); gap <= 66; gap += 6) {
        const c = at(0, gap);
        // the stretch between quay and hull must be open water
        let clear = true;
        for (let r = bank + 8; r < gap - 8; r += 5) { const q = at(0, r); if (!wet(q.x, q.z)) { clear = false; break; } }
        if (!clear) break;
        if (!fits(c, o, 12) || !fits(c, o, 4)) continue;
        let open = 0;
        for (const u of [-36, -24, -12, 12, 24, 36]) for (const v of [-6, -14]) if (dry(at(u, v), 1.2)) open++;
        if (isOpen(ctx, at(0, -20), 1.5)) open += 2;
        const lane = Math.max(...[1, -1].map((sd) => (clearWalk(ctx, quay, at(sd * 30, -12)) ? 1 : 0)));
        let bay = 0; for (const u of [-60, -20, 20, 60]) { const q = at(u, gap + 50); if (w.isWater(q.x, q.z)) bay++; }
        const score = hit * 0.25 + (gap - bank) * 3 + bank * 2.5 + (14 - open) * 15 + (4 - bay) * 25 + (lane ? 0 : 100) + Math.abs(tw) * 30;
        if (score < bestScore) { bestScore = score; best = { shore: shore.clone(), out: o, along: V(o.z, 0, -o.x), water: true, gap }; }
        break;
      }
    }
  }
  if (best) { best.shore.y = groundAt(ctx, best.shore.x - best.out.x * 4, best.shore.z - best.out.z * 4); return best; }
  // No usable water: stage the rig on land near the start point.
  const out = V(1, 0, 0);
  const c = openPoint(ctx, V(s.x + 34, 0, s.z), 60, 6);
  const shore = V(c.x - 14, 0, c.z);
  shore.y = groundAt(ctx, shore.x, shore.z);
  return { shore, out, along: V(0, 0, -1), water: false, gap: 14 };
}

function label(text: string, sub: string, w = 1024, h = 256, fg = '#d8d4c8'): THREE.Mesh {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `700 ${h * 0.46}px "Arial Narrow", "Helvetica Neue", Arial, sans-serif`;
  g.fillText(text, w / 2, sub ? h * 0.38 : h / 2, w * 0.94);
  if (sub) { g.font = `600 ${h * 0.17}px Arial, sans-serif`; g.fillText(sub, w / 2, h * 0.8, w * 0.9); }
  g.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 2600; i++) { g.globalAlpha = Math.random() * 0.5; g.fillRect(Math.random() * w, Math.random() * h, rand(1, 7), rand(1, 4)); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, h / w), new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
  return m;
}

function signBoard(): THREE.Mesh {
  const c = document.createElement('canvas'); c.width = 512; c.height = 320;
  const g = c.getContext('2d')!;
  g.fillStyle = '#c9c4b4'; g.fillRect(0, 0, 512, 320);
  g.fillStyle = '#b8891c'; g.fillRect(0, 0, 512, 96);
  g.fillStyle = '#1b1a18'; g.textAlign = 'center';
  g.font = '700 64px Arial'; g.fillText('CAUTION', 256, 72);
  g.font = '700 34px Arial'; g.fillText('RESTRICTED TEST AREA', 256, 150);
  g.font = '500 24px Arial'; g.fillText('HALCYON DYNAMICS  ·  PROJECT LANTERN', 256, 196);
  g.fillText('AUTHORIZED PERSONNEL ONLY', 256, 232);
  g.font = '700 22px Arial'; g.fillStyle = '#7a1d14'; g.fillText('IONIZING RADIATION HAZARD', 256, 284);
  for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(60,45,30,${Math.random() * 0.18})`; g.fillRect(Math.random() * 512, Math.random() * 320, rand(1, 10), rand(1, 30)); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1), new THREE.MeshStandardMaterial({ map: t, roughness: 0.7, side: THREE.DoubleSide }));
}

interface Petal { o: THREE.Object3D; home: THREE.Vector3; v: THREE.Vector3; w: THREE.Vector3; flying: boolean; dir: THREE.Vector3 }

/** The R/V Meridian and its containment rig. Local frame: +Z seaward, +X along shore, origin on the shore. */
export class OriginSite {
  root = new THREE.Group();
  ship = new THREE.Group();
  rig = new THREE.Group();
  quay = new THREE.Group();
  shipMats: ModelMats; rigMats: ModelMats;
  core: Volume; column: Volume; blast: Volume;
  flare = glowSprite(GAMMA, 0.5);
  petals: Petal[] = [];
  /** 0 idle .. 1 critical */
  charge = 0;
  /** 0..1 after the detonation */
  wrecked = 0;
  beam = 0;
  fires: { p: THREE.Vector3; s: number }[] = [];
  coreLocal = V(0, 5.3, 0);
  coreWorld = V();
  light: ReturnType<Fx['light']> = null;
  fireLight: ReturnType<Fx['light']> = null;
  t = 0; arcT = 0; ventT = 0;
  scorch: ReturnType<typeof scorchDecal>;
  deckY: number;
  loose: { o: THREE.Object3D; v: THREE.Vector3; w: number }[] = [];

  constructor(public ctx: GameContext, public fx: Fx, public frame: SiteFrame) {
    this.root.position.set(frame.shore.x, 0, frame.shore.z);
    this.root.rotation.y = Math.atan2(frame.out.x, frame.out.z);
    ctx.scene.add(this.root);
    this.root.add(this.ship, this.quay);
    this.shipMats = makeMats(); this.rigMats = makeMats();
    const sea = ctx.world.seaLevel ?? 0;

    if (frame.water) {
      // ship bow points along -X so the aft deck (reactor at ship x=-15) sits at site x=0
      this.ship.position.set(-15, sea, frame.gap);
      this.ship.rotation.y = Math.PI;
      this.ship.add(model('ship', this.shipMats));
      this.deckY = 3;
      this.rig.position.set(-15, 3, 0);
      this.dressShip();
    } else {
      const c = this.toWorld(0, frame.gap);
      this.ship.position.set(15, c.y, frame.gap);
      this.deckY = 0;
      this.rig.position.set(-15, 0, 0);
    }
    this.ship.add(this.rig);
    const r = model('reactor', this.rigMats);
    this.rig.add(r);
    this.root.updateMatrixWorld(true);
    for (let i = 0; i < 24; i++) {
      const o = r.getObjectByName(`petal${i}`);
      if (!o) continue;
      // re-pivot each petal around its centroid
      const box = new THREE.Box3().setFromObject(o), c = box.getCenter(V());
      const piv = new THREE.Group();
      this.rig.add(piv); piv.position.copy(this.rig.worldToLocal(c.clone()));
      piv.updateMatrixWorld(true); piv.attach(o);
      this.petals.push({ o: piv, home: piv.position.clone(), v: V(), w: V(), flying: false, dir: V(piv.position.x, 0, piv.position.z).normalize() });
    }
    this.core = new Volume(0, GAMMA, fx.steps);
    for (const p of this.petals) p.o.position.addScaledVector(p.dir, 0.25);
    this.core.mesh.position.copy(this.coreLocal); this.core.mesh.scale.setScalar(2.1);
    this.rig.add(this.core.mesh);
    this.flare.position.copy(this.coreLocal); this.rig.add(this.flare);
    this.column = new Volume(1, GAMMA, Math.round(fx.steps * 1.5));
    this.column.mesh.scale.set(22, 260, 22); this.column.intensity = 0; this.column.u.uSpeed.value = 1.6;
    this.blast = new Volume(0, GAMMA, fx.steps); this.blast.intensity = 0;
    fx.root.add(this.column.mesh, this.blast.mesh);

    this.dressQuay();
    this.root.updateMatrixWorld(true);
    this.updateCore();
    for (const m of [this.shipMats, this.rigMats]) m.weathering.center.value.copy(this.coreWorld);
    this.shipMats.weathering.radius.value = 26; this.rigMats.weathering.radius.value = 12;

    this.scorch = scorchDecal(16);
    const sp = this.toWorld(0, -8);
    this.scorch.position.set(sp.x, sp.y + 0.08, sp.z); this.scorch.visible = false;
    const pa = this.scorch.geometry.attributes.position;
    for (let i = 0; i < pa.count; i++) pa.setY(i, Math.max(-1, Math.min(1.5, groundAt(ctx, sp.x + pa.getX(i), sp.z + pa.getZ(i)) - sp.y)));
    fx.root.add(this.scorch);
    this.light = fx.light(this.coreWorld, GAMMA, 1, 60, Infinity);
    this.setCharge(0.1);
    // Keep trees and street furniture off the set and the walking lane.
    const areas: { x: number; z: number; r: number }[] = [];
    for (let x = -48; x <= 48; x += 8) for (const z of [-4, -12, -20]) { const p = this.toWorld(x, z, 0); areas.push({ x: p.x, z: p.z, r: 9 }); }
    ctx.events.emitAny('stage:clear', { id: 'missions.origin', areas });
  }

  /** Site-local (x along shore, z seaward) to world, on the ground. */
  toWorld(x: number, z: number, y?: number): THREE.Vector3 {
    const f = this.frame;
    const p = V(f.shore.x + f.along.x * x + f.out.x * z, 0, f.shore.z + f.along.z * x + f.out.z * z);
    p.y = y ?? groundAt(this.ctx, p.x, p.z);
    return p;
  }
  toLocal(p: Vec3) {
    const f = this.frame, dx = p.x - f.shore.x, dz = p.z - f.shore.z;
    return { x: dx * f.along.x + dz * f.along.z, z: dx * f.out.x + dz * f.out.z };
  }
  updateCore() { this.rig.updateMatrixWorld(true); this.rig.localToWorld(this.coreWorld.copy(this.coreLocal)); }

  private put(parent: THREE.Object3D, o: THREE.Object3D, x: number, y: number, z: number, ry = 0) {
    o.position.set(x, y, z); o.rotation.y = ry; parent.add(o); return o;
  }

  private dressShip() {
    const S = this.ship, D = 3;
    // hull lettering on both sides
    for (const s of [1, -1]) {
      const a = label('MERIDIAN', 'HALCYON DYNAMICS  ·  MARINE RESEARCH');
      a.scale.setScalar(9); this.put(S, a, -10, 1.45, s * 6.86, s > 0 ? 0 : Math.PI);
      const b = label('RV-07', ''); b.scale.setScalar(4); this.put(S, b, -20, 1.5, s * 6.86, s > 0 ? 0 : Math.PI);
      const leakMat = new THREE.MeshStandardMaterial({ map: tex('tex/leak.webp', true, false), color: 0x8a6a50, transparent: true, opacity: 0.35, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -3 });
      for (let i = 0; i < 5; i++) {
        const l = new THREE.Mesh(new THREE.PlaneGeometry(5, 2.2), leakMat);
        this.put(S, l, -20 + i * 6, 1.6, s * 6.84, s > 0 ? 0 : Math.PI);
      }
      this.put(S, prop('lifebuoy'), 4.4, D + 1.0, s * 5.3, s > 0 ? 0 : Math.PI);
      this.put(S, prop('lifebuoy'), 18.5, D + 1.0, s * 5.3, s > 0 ? 0 : Math.PI);
    }
    const st = label('MERIDIAN', 'SAN FRANCISCO'); st.scale.setScalar(5); this.put(S, st, -34.78, 2.2, 0, -Math.PI / 2);
    // lab modules and deck clutter
    this.put(S, model('lab', this.shipMats), -3.2, D, 2.6, Math.PI / 2);
    this.put(S, model('container', this.shipMats, { container: 'container2' }), -23.5, D, 0, Math.PI / 2);
    this.put(S, model('container', this.shipMats), -23.5, D + 2.59, 0.2, Math.PI / 2 + 0.03);
    this.put(S, prop('generator', 1.6), -8.5, D, -4.6, 0.3);
    this.put(S, prop('compressor', 1.5), -8.2, D, 4.8, 2.8);
    this.put(S, prop('utility2', 1.3), -21.5, D, 4.6, 0.4);
    this.put(S, prop('utility', 1.3), -21.8, D, -4.4, -0.4);
    for (let i = 0; i < 6; i++) this.put(S, prop(i % 2 ? 'barrel' : 'barrel2'), -6.2 - (i % 3) * 0.7, D, -1.5 + Math.floor(i / 3) * 0.7, rand(0, 6));
    this.put(S, prop('crate', 1.2), -31.5, D, 2.5, 0.2);
    this.put(S, prop('crate', 1.2), -31, D, -2.8, 1.4);
    this.put(S, prop('welder', 1.2), -10.5, D, 5.2, 1);
    this.put(S, prop('aircon', 1.4), 3.5, D + 3.2, 1.5, Math.PI / 2);
    this.put(S, prop('aircon', 1.4), 3.5, D + 3.2, -2, Math.PI / 2);
    this.put(S, prop('propane', 1.5), 1.2, D, 0.8);
    this.put(S, prop('propane', 1.5), 1.2, D, -0.2);
    for (const z of [-5.6, 5.6]) this.put(S, prop('seclight', 1.5), 1.8, D + 2.6, z * 0.6, -Math.PI / 2);
  }

  private dressQuay() {
    const f = this.frame;
    const place = (o: THREE.Object3D, x: number, z: number, ry = 0, force = false) => {
      const w = this.toWorld(x, z);
      if (!force && !isDry(this.ctx, w, 0.8)) return null;
      return this.put(this.quay, o, x, w.y, z, ry);
    };
    // cordon of jersey barriers parallel to the shore, gap in the middle
    for (let i = -9; i <= 9; i++) {
      if (Math.abs(i) < 2) continue;
      place(prop(i % 3 ? 'barrier2' : 'barrier'), i * 1.75 + (i > 0 ? 1 : -1), -7 + Math.sin(i) * 0.05, (i % 2) * Math.PI);
    }
    for (const s of [-1, 1]) {
      const sb = signBoard();
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.2, 8), new THREE.MeshStandardMaterial({ color: 0x555555, metalness: 0.8, roughness: 0.5 }));
      post.position.set(0, -0.9, -0.03); sb.add(post);
      const w = this.toWorld(s * 11, -7.6);
      if (isOpen(this.ctx, w, 0.5)) this.put(this.quay, sb, s * 11, w.y + 1.5, -7.6, Math.PI);
      place(prop('utility'), s * 12, -4, Math.PI);
      place(prop('generator', 1.5), s * 9, -3.5, 0.4 * s);
      place(prop('crate'), s * 15, -3.2, 0.3);
      place(prop('crate'), s * 15.3, -4.6, -0.2);
      for (let i = 0; i < 4; i++) place(prop(i % 2 ? 'barrel' : 'barrel2'), s * (19 + (i % 2) * 0.7), -3.5 - (i >> 1) * 0.7, i);
      place(prop('storage'), s * 7, -4.5, 0.5);
      const c = isOpen(this.ctx, this.toWorld(s * 26 + 3, -6), 1.5) && isOpen(this.ctx, this.toWorld(s * 26 - 3, -6), 1.5) ? place(model('lab', this.shipMats), s * 26, -6, 0.1 * s) : null;
      if (c) c.rotation.y = s > 0 ? Math.PI : 0;
    }
    place(prop('radio', 1.3), -6.2, -5.6, 2.6);
    place(prop('cart'), 6.5, -5.8, 0.2);
    if (f.water) for (const x of [-30, -14, 14, 30]) place(model('bollard'), x, -1.5);
    // mooring lines and power umbilicals from quay to ship
    if (f.water) {
      const sea = this.ctx.world.seaLevel ?? 0;
      const rope = new THREE.MeshStandardMaterial({ color: 0x4a4236, roughness: 1 });
      const cable = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.6 });
      const line = (a: THREE.Vector3, b: THREE.Vector3, sag: number, r: number, m: THREE.Material) => {
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= 12; i++) { const t = i / 12; const p = a.clone().lerp(b, t); p.y -= Math.sin(t * Math.PI) * sag; pts.push(p); }
        const mesh = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 24, r, 6), m);
        mesh.castShadow = true; this.lines.add(mesh);
      };
      const y = f.shore.y;
      if (isDry(this.ctx, this.toWorld(14, -1.5), 0.5)) line(V(14, y + 0.6, -1.5), V(16, sea + 3.4, f.gap - 6), 1.2, 0.05, rope);
      if (isDry(this.ctx, this.toWorld(-30, -1.5), 0.5)) line(V(-30, y + 0.6, -1.5), V(-25, sea + 3.4, f.gap - 6), 1.2, 0.05, rope);
      for (let i = 0; i < 3; i++) for (const s of [-1, 1]) if (isDry(this.ctx, this.toWorld(s * 9, -3.5), 0.5))
        line(V(s * (9 + i * 0.3), y + 0.8, -3.2), V(s * (5 + i * 0.4), sea + 3.6, f.gap - 5), 2.5 + i * 0.3, 0.07, cable);
      this.quay.add(this.lines);
    }
  }
  lines = new THREE.Group();

  setCharge(c: number) { this.charge = c; }

  /** Tear one armor segment (three shards) off the core. */
  blowPetal(i: number, power = 14, quiet = false) {
    let wp: THREE.Vector3 | null = null;
    for (let k = 0; k < 3; k++) {
      const p = this.petals[((i % 8) * 3 + k) % Math.max(1, this.petals.length)];
      if (!p || p.flying) continue;
      p.flying = true;
      p.v.copy(p.dir).applyAxisAngle(V(0, 1, 0), rand(-0.5, 0.5)).multiplyScalar(power * rand(0.6, 1.4)); p.v.y = rand(4, 12);
      p.w.set(rand(-9, 9), rand(-9, 9), rand(-9, 9));
      wp ??= p.o.getWorldPosition(V());
    }
    if (!wp || quiet) return;
    this.fx.sparkBurst(wp, 40, 12);
    this.fx.explosion(wp, 1.6, { debris: 4, floor: wp.y - 5, light: false });
  }

  detonate() {
    for (let i = 0; i < 8; i++) this.blowPetal(i, 35, true);
    this.wrecked = 0.001; this.charge = 0;
    this.lines.visible = false;
    const c = this.coreWorld.clone();
    const floor = this.frame.water ? (this.ctx.world.seaLevel ?? 0) : this.frame.shore.y;
    this.fx.fireball(c.clone().add(V(0, 3, 0)), 11, new THREE.Color(0.4, 1.3, 0.5));
    this.fx.explosion(c, 8, { floor, debris: 30, tint: new THREE.Color(0.45, 1.3, 0.55) });
    this.fx.explosion(c.clone().add(V(5, -3, 3)), 6, { floor, debris: 12, light: false });
    this.fx.sparkBurst(c, 350, 60, new THREE.Color(1.5, 4, 2), { life: 3, w: 0.08, g: 6, up: 0.4 });
    // ground-hugging blast front of dust and spray
    for (let i = 0, n = this.fx.n(70); i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rand(-0.05, 0.05), sp = rand(45, 75);
      this.fx.puffs.add({ pos: V(c.x + Math.cos(a) * 8, floor + 3, c.z + Math.sin(a) * 8), vel: V(Math.cos(a) * sp, rand(1, 5), Math.sin(a) * sp),
        size: rand(3, 6), grow: 3, life: rand(3, 5), color: this.frame.water ? 0x9a9c9c : 0x8a8074, alpha: 0.32, drag: 1.4, rise: 0.6, floor });
    }
    for (const [x, y, z, s] of [[0, 3.5, 0, 2.4], [3.5, 1.5, 2, 1.8], [-3, 2, -2.5, 2], [6.5, 0.5, -3, 1.8], [-6.5, 0.5, 3, 1.8], [11.8, 2.8, 2.6, 1.6], [-8.5, 5.2, 0, 1.5]] as const)
      this.fires.push({ p: V(x, y, z), s });
    for (const f of this.fires) for (let i = 0; i < 4; i++) {
      const lp = f.p.clone().add(V(rand(-1, 1) * f.s, -0.6, rand(-1, 1) * f.s)), wp = V();
      const follow = () => (this.root.parent ? this.rig.localToWorld(wp.copy(lp)) : null);
      if (i < 2) this.fx.flip('flame', { pos: wp, size: f.s * rand(1.6, 2.6), life: Infinity, loop: true, gain: 1.8, follow });
      else { lp.y += f.s * 0.6; this.fx.flip('fireball', { pos: wp, size: f.s * rand(0.9, 1.4), life: Infinity, loop: true, gain: 2.2, rot: rand(-3, 3), follow }); }
    }
    this.scorch.visible = true;
    this.rigMats.lamp.emissiveIntensity = 0; this.shipMats.lamp.emissiveIntensity = 0.3;
    this.fireLight = this.fx.light(c.clone().add(V(0, 2, 0)), 0xff7a30, 0.5, 40, Infinity);
    // knock quay clutter about
    for (const o of this.quay.children) {
      if (o === this.lines || Math.abs(o.position.x) > 22) continue;
      if ((o as THREE.Mesh).isMesh) { o.visible = false; continue; }
      const sx = Math.sign(o.position.x) || 1;
      this.loose.push({ o, v: V(sx * rand(6, 12), rand(3, 7), -rand(2, 7)), w: rand(-5, 5) });
    }
  }

  /** Jump straight to the aftermath. */
  setWrecked() {
    if (!this.wrecked) this.detonate();
    this.fx.clear();
    this.wrecked = 1; this.beam = 0;
    for (const p of this.petals) p.o.visible = false;
    for (const l of this.loose) { l.o.position.addScaledVector(l.v, 0.6); l.o.position.y = this.toWorld(l.o.position.x, l.o.position.z).y; l.o.rotation.z = Math.PI / 2 * (Math.random() < 0.5 ? 1 : 0); }
    this.loose = [];
    this.applyWreck();
  }

  private applyWreck() {
    const k = this.wrecked;
    this.shipMats.weathering.scorch.value = k * 0.8; this.rigMats.weathering.scorch.value = k;
    if (this.frame.water) { this.ship.rotation.x = -0.07 * k; this.ship.rotation.z = 0.025 * k; this.ship.position.y = (this.ctx.world.seaLevel ?? 0) - 0.8 * k; }
    this.rig.rotation.z = 0.06 * k;
  }

  update(dt: number) {
    this.t += dt;
    const fx = this.fx, c = this.charge, t = this.t;
    const flick = 0.85 + 0.15 * Math.sin(t * 23) * Math.sin(t * 7.3) + (Math.random() - 0.5) * 0.3 * c;
    if (this.wrecked > 0 && this.wrecked < 1) { this.wrecked = Math.min(1, this.wrecked + dt * 0.5); this.applyWreck(); }
    else if (this.frame.water && !this.wrecked) { this.ship.rotation.x = Math.sin(t * 0.7) * 0.004; }
    this.updateCore();
    const cw = this.coreWorld;

    const alive = this.wrecked ? 0.25 : 1;
    const inten = (this.wrecked ? 0.5 : 0.7 + c * 1.1) * flick;
    this.core.intensity = inten;
    this.core.u.uFill.value = this.wrecked ? 0.35 : 0.45 + c * 0.3;
    this.core.u.uSpeed.value = 0.6 + c * 3;
    this.core.mesh.scale.setScalar(this.wrecked ? 2.2 : 1.9 + c * 0.6);
    this.flare.material.uniforms.uI.value = (this.wrecked ? 0.1 : 0.12 + c * c * 0.6) * flick;
    this.flare.material.uniforms.uSize.value = 4 + c * 10;
    this.rigMats.glow.emissiveIntensity = this.wrecked ? 0.2 : 1.5 + c * 4 * flick;
    this.rigMats.lampR.emissiveIntensity = c > 0.25 ? (Math.sin(t * 10) > 0 ? 12 : 0.5) : 3;
    if (c > 0.25) { this.rigMats.lamp.emissive.set(0xff4020); this.rigMats.lamp.emissiveIntensity = 3 + 6 * Math.max(0, Math.sin(t * 8)); }
    if (this.light) { this.light.position.copy(cw); this.light.intensity = (0.1 + c * 1.2) * alive * flick * lightScale(60); }
    shared.uGlowPos.value.copy(cw);
    shared.uGlowCol.value.copy(GAMMA).multiplyScalar((0.2 + c * 1.2) * (this.wrecked ? 0.5 : 1) + this.beam * 0.8);
    shared.uGlowR.value = 30 + this.beam * 60;

    // column
    this.column.intensity = damp(this.column.u.uI.value, this.beam * 1.1, 6, dt);
    this.column.mesh.position.set(cw.x, cw.y + 258, cw.z);
    this.column.u.uFill.value = 0.45 + this.beam * 0.35;

    // pre-detonation distress
    if (!this.wrecked && c > 0.2) {
      for (const p of this.petals) if (!p.flying) {
        const open = 0.25 + smooth(0.3, 1, c) * 0.45;
        p.o.position.copy(p.home).addScaledVector(p.dir, open + (Math.random() - 0.5) * 0.06 * c);
      }
      this.rig.position.x = -15 + (Math.random() - 0.5) * 0.05 * c;
      this.arcT -= dt;
      if (this.arcT < 0) {
        this.arcT = rand(0.08, 0.6) * (1.3 - c);
        const a = rand(0, 6.28);
        const far = c > 0.5 && Math.random() < c * 0.4;
        const tgt = far ? this.toWorld(rand(-25, 25), rand(-10, -1)) : this.rig.localToWorld(V(Math.cos(a) * 4.2, rand(1, 10), Math.sin(a) * 4.2));
        if (Math.random() < 0.25 * c) tgt.copy(cw).add(V(rand(-15, 15), rand(15, 40), rand(-15, 15)));
        fx.arcs.add(cw, tgt, ARC, far ? 0.5 : 0.3, rand(0.08, 0.22), 0.16, far ? 4 : 1);
        fx.sparkBurst(tgt, far ? 30 : 8, 8);
      }
      this.ventT -= dt;
      if (this.ventT < 0 && c > 0.4) {
        this.ventT = rand(0.4, 1.4) * (1.4 - c);
        const a = rand(0, 6.28), src = this.rig.localToWorld(V(Math.cos(a) * 2.4, rand(2.5, 8), Math.sin(a) * 2.4));
        const d = V().subVectors(src, cw).setY(0.3).normalize();
        fx.run(0.7, (_, dt2) => fx.emit(40, dt2, () => fx.puffs.add({ pos: src, vel: d.clone().multiplyScalar(rand(10, 18)).add(randDir().multiplyScalar(2)), size: 0.6, grow: 6, life: rand(1.5, 2.8), color: 0xb0b0ac, alpha: 0.28, drag: 2.2, rise: 1.5 })));
        fx.sparkBurst(src, 25, 10, undefined, { dir: d });
      }
      fx.emit(30 * c, dt, () => {
        const d = randDir(); const p = cw.clone().addScaledVector(d, rand(8, 16));
        fx.sparks.add(p, d.multiplyScalar(-14), new THREE.Color(1.5, 4, 2), 0.8, 0.05, 0, 0, 0.08);
      });
    }

    for (const p of this.petals) if (p.flying && p.o.visible) {
      p.v.y -= 14 * dt; p.o.position.addScaledVector(p.v, dt);
      p.o.rotation.x += p.w.x * dt; p.o.rotation.y += p.w.y * dt; p.o.rotation.z += p.w.z * dt;
      if (p.o.position.y < -8) p.o.visible = false;
    }
    for (let i = this.loose.length - 1; i >= 0; i--) {
      const l = this.loose[i], o = l.o;
      l.v.y -= 14 * dt; o.position.addScaledVector(l.v, dt); o.rotation.x += l.w * dt; o.rotation.y += l.w * 0.5 * dt;
      const g = this.toWorld(o.position.x, o.position.z).y;
      if (o.position.y < g && l.v.y < 0) { o.position.y = g; o.rotation.x = Math.round(o.rotation.x / (Math.PI / 2)) * (Math.PI / 2); if (Math.cos(o.rotation.x) < 0.5) o.position.y += 0.3; this.loose.splice(i, 1); }
    }

    if (this.wrecked) {
      const near = this.ctx.camera.position.distanceToSquared(cw) < 900 * 900;
      this.rigMats.weathering.heat.value = 0.6 + 0.15 * Math.sin(t * 2);
      this.shipMats.weathering.heat.value = 0;
      this.scorch.material.uniforms.uHeat.value = 0.25 * smooth(0.5, 1, this.wrecked);
      if (this.fireLight) this.fireLight.intensity = 0.5 * lightScale(40) * (0.8 + 0.2 * Math.sin(t * 13) + Math.random() * 0.15);
      if (near) {
        for (const f of this.fires) {
          const wp = this.rig.localToWorld(f.p.clone());
          fx.emit(1.6, dt, () => fx.puffs.add({ pos: wp.clone().add(V(rand(-1, 1), f.s * 1.5, rand(-1, 1))), vel: V(rand(0.5, 1.5), rand(3, 5), rand(-0.5, 0.5)),
            size: f.s * rand(0.8, 1.2), grow: 3, life: rand(3, 5), color: 0x24211f, alpha: 0.55, heat: 0.7, cool: 1.2, drag: 0.4, rise: 1, floor: -1e4 }));
        }
        fx.emit(7, dt, () => fx.puffs.add({ pos: cw.clone().add(V(rand(-6, 6), 3, rand(-4, 4))), vel: V(rand(1.5, 3.5), rand(6, 10), rand(0.5, 2)),
          size: rand(4, 6), grow: 5, life: rand(9, 14), color: 0x4a4540, alpha: 0.6, floor: -1e4, drag: 0.15, rise: 0.4, heat: 0.5, cool: 0.5, spin: rand(-0.15, 0.15) }));
        fx.emit(14, dt, () => fx.sparks.add(cw.clone().add(V(rand(-5, 5), 0, rand(-5, 5))), V(rand(-1, 3), rand(3, 8), rand(-1, 2)), new THREE.Color(5, 1.8, 0.4), rand(2, 4), 0.06, -0.5, 0.3, 0.03));
        if (this.beam > 0.1 && Math.random() < dt * 6 * this.beam) {
          const a = cw.clone().add(V(0, rand(5, 120), 0));
          fx.arcs.add(a, a.clone().add(V(rand(-50, 50), rand(-30, 30), rand(-50, 50))), ARC, 1.6, 0.2, 0.2, 3);
        }
      }
    }
  }

  dispose() {
    this.ctx.events.emitAny('stage:clear', { id: 'missions.origin', areas: [] });
    this.ctx.events.emitAny('stage:quiet', {});
    this.light?.release(); this.fireLight?.release();
    this.core.dispose(); this.column.dispose(); this.blast.dispose();
    this.scorch.removeFromParent();
    this.root.removeFromParent();
    shared.uGlowCol.value.setRGB(0, 0, 0);
  }
}
