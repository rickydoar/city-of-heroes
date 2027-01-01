import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import type { Act, AnimInput } from './anim';
import { assetUrl, makeSkin, measureAlbedo, type SkinLook, type SkinMaps, type SkinUniforms } from './material';

/** A clip name, optionally trimmed to [start, end] seconds with the strike landing at `hit`. */
type ClipRef = string | [string, number, number, number?];
interface ClipSpec {
  size: number; // longest horizontal or vertical extent in model units
  yaw?: number; // extra rotation so the model faces -Z
  idle: ClipRef; walk: ClipRef; run?: ClipRef; attack: ClipRef; hit?: ClipRef; death?: ClipRef; held?: ClipRef;
  acts?: Partial<Record<Act, ClipRef>>;
  walkSpeed: number; runSpeed?: number; // model units/s at 1x playback
  fall?: 'side' | 'back';
  fly?: boolean;
}

export const CLIPS: Record<string, ClipSpec> = {
  tarantula: { size: 2, idle: 'idle', walk: 'run', attack: 'attack', hit: 'hit', death: 'death', walkSpeed: 2.2 },
  weaver: { size: 2.4, idle: 'idle', walk: 'walk', attack: ['leap', 0.3, 1.6, 1.1], hit: 'hit', death: 'death', walkSpeed: 3 },
  werewolf: { size: 2.2, idle: 'idle', walk: 'walk', run: 'gallop', attack: ['attack', 0, 1.2, 0.35], acts: { leap: ['leap', 0.2, 0.9, 0.5], roar: ['idle', 0, 1.5, 0.6] }, walkSpeed: 2, runSpeed: 6, fall: 'side' },
  brute: { size: 2.2, idle: 'idle', walk: 'walk', attack: ['attack', 0.3, 1.4, 1.3], hit: 'hit', death: 'death', walkSpeed: 2.2 },
  rex: { size: 4, idle: 'Idle', walk: 'Walk', run: 'Run', attack: ['Attack', 0.3, 2.6, 1.4], walkSpeed: 1.2, runSpeed: 3.5, fall: 'side' },
  pteranodon: { size: 3, idle: 'Flapping_Flight', walk: 'Flapping_Flight', attack: ['Aerial_Bite_Attack', 0.7, 2.6, 1.5], walkSpeed: 5, fall: 'side', fly: true },
  croc: { size: 3, idle: 'Idle_Bask_Gape', walk: 'Walk_HighWalk', attack: ['Bite_Lunge', 0.2, 1.7, 0.8], acts: { spin: 'Death_Roll' }, walkSpeed: 1, fall: 'back' },
  beetle: { size: 2, idle: 'Idle_Sensing', walk: 'Walk_Tripod', run: 'Run_Tripod', attack: ['Feed_Galea', 0, 1.5, 0.7], acts: { leap: 'Fly', charge: 'Fly' }, walkSpeed: 1, runSpeed: 2, fall: 'back' },
};

interface Seg { clip: THREE.AnimationClip; a: number; b: number; hit: number }
export interface ClipAsset { kind: string; gltf: GLTF; spec: ClipSpec; xf: THREE.Matrix4; size: THREE.Vector3; maps: Map<THREE.Material, SkinMaps>; segs: Map<ClipRef, Seg>; offset: THREE.Matrix4 }

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const cache = new Map<string, Promise<ClipAsset>>();
export const clipsLoaded = new Map<string, ClipAsset>();

export function loadClips(kind: string) {
  let p = cache.get(kind);
  if (!p) { p = loader.loadAsync(assetUrl(`clips/${kind}.glb`)).then((g) => { const a = prepare(kind, g); clipsLoaded.set(kind, a); return a; }); cache.set(kind, p); }
  return p;
}

function seg(g: GLTF, r: ClipRef): Seg {
  const [n, a, b, h] = typeof r === 'string' ? [r, 0, Infinity, undefined] : r;
  const clip = g.animations.find((c) => c.name === n) ?? g.animations[0];
  const e = Math.min(b, clip.duration);
  return { clip, a, b: e, hit: h ?? a + (e - a) * 0.5 };
}

const DETAIL_PART = /eye(?!lid)|cornea|tongue|tooth|teeth|membrane/i;

function prepare(kind: string, gltf: GLTF): ClipAsset {
  const spec = CLIPS[kind]; const segs = new Map<ClipRef, Seg>();
  for (const r of [spec.idle, spec.walk, spec.run, spec.attack, spec.hit, spec.death, spec.held, ...Object.values(spec.acts || {})]) if (r) segs.set(r, seg(gltf, r));
  // Measure in the idle pose.
  const probe = clone(gltf.scene); const mx = new THREE.AnimationMixer(probe);
  const idle = segs.get(spec.idle)!; mx.clipAction(idle.clip).play(); mx.setTime(idle.a + 0.01); probe.updateMatrixWorld(true);
  const rot = new THREE.Matrix4().makeRotationY(Math.PI + (spec.yaw ?? 0));
  const box = new THREE.Box3(); const v = new THREE.Vector3();
  probe.traverse((o) => {
    const m = o as THREE.SkinnedMesh; if (!m.isMesh) return;
    const pos = m.geometry.attributes.position; const step = Math.max(1, Math.floor(pos.count / 1500));
    if (m.isSkinnedMesh) m.skeleton.update();
    for (let i = 0; i < pos.count; i += step) { m.getVertexPosition(i, v); box.expandByPoint(v.applyMatrix4(m.matrixWorld).applyMatrix4(rot)); }
  });
  const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const k = spec.size / Math.max(size.x, size.y, size.z);
  const offset = new THREE.Matrix4().makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(-c.x, -box.min.y, -c.z)).multiply(rot);
  size.multiplyScalar(k);
  // Object-space -> model-space for the skin shader (bind pose).
  gltf.scene.updateMatrixWorld(true);
  const maps = new Map<THREE.Material, SkinMaps>(); const xf = new THREE.Matrix4();
  const body: { map: THREE.Texture; geo: THREE.BufferGeometry; color: THREE.Color; skin: SkinMaps }[] = [];
  gltf.scene.traverse((o) => {
    const m = o as THREE.SkinnedMesh; if (!m.isMesh) return;
    const src = m.material as THREE.MeshStandardMaterial;
    const known = maps.get(src);
    if (known) { if (src.map && !DETAIL_PART.test(src.name)) body.push({ map: src.map, geo: m.geometry, color: src.color, skin: known }); return; }
    const w = m.isSkinnedMesh ? new THREE.Matrix4().multiplyMatrices(m.skeleton.bones[0].matrixWorld, m.skeleton.boneInverses[0]).multiply(m.bindMatrix) : m.matrixWorld.clone();
    xf.multiplyMatrices(offset, w);
    for (const t of [src.map, src.normalMap]) if (t) t.anisotropy = 4;
    maps.set(src, { map: src.map, normalMap: src.normalMap, roughnessMap: src.roughnessMap, imported: { xf: xf.clone(), color: src.color.clone(), roughness: src.roughness, metalness: src.metalness, alphaTest: src.transparent ? 0.4 : src.alphaTest, side: src.side, aoMap: src.aoMap } });
    if (src.map && !DETAIL_PART.test(src.name)) body.push({ map: src.map, geo: m.geometry, color: src.color, skin: maps.get(src)! });
  });
  // One measurement for the whole body keeps the balance between its parts.
  const stats = measureAlbedo(body);
  for (const b of body) b.skin.stats = stats;
  return { kind, gltf, spec, xf, size, maps, segs, offset };
}

const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));

/** Clip-driven creature with procedural layering for hits, poses and deaths the clips don't cover. */
export class ClipCreature {
  root = new THREE.Group(); body = new THREE.Group();
  u: SkinUniforms; private mats: THREE.Material[] = []; private meshes: THREE.SkinnedMesh[] = [];
  private mixer: THREE.AnimationMixer; private actions = new Map<THREE.AnimationClip, THREE.AnimationAction>();
  private cur?: THREE.AnimationAction; private curSeg?: Seg;
  private head?: THREE.Object3D;
  t = Math.random() * 5; dead = -1; deathKind = 0; deathSide = 1; onStep?: () => void;
  private hx = 0; private hz = 0; private hvx = 0; private hvz = 0; private hitT = 0; private fallW = 0; private stepT = 0; private lean = 0; private lunge = 0;
  constructor(public asset: ClipAsset, look: SkinLook, low = false) {
    const inst = clone(asset.gltf.scene); const holder = new THREE.Group(); asset.offset.decompose(holder.position, holder.quaternion, holder.scale);
    holder.add(inst); this.body.add(holder); this.root.add(this.body);
    let shared: SkinUniforms | undefined; const made = new Map<THREE.Material, THREE.Material>();
    inst.traverse((o) => {
      if (!this.head && (o as THREE.Bone).isBone && /head|tete|tête|skull/i.test(o.name)) this.head = o;
      const m = o as THREE.SkinnedMesh; if (!m.isMesh) return;
      const src = m.material as THREE.Material; let mat = made.get(src);
      if (!mat) {
        const maps = asset.maps.get(src)!; const s = makeSkin(maps, maps.map ? look : { ...look, detailAmt: 0, bruiseAmt: 0, coat: 0 }, low, asset.size.y);
        if (shared) { const { uXf, uNorm } = s.u; Object.assign(s.u, shared, { uXf, uNorm }); } else shared = s.u;
        mat = s.mat; made.set(src, mat); this.mats.push(mat);
      }
      m.material = mat; m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; this.meshes.push(m);
    });
    this.u = shared!; this.mixer = new THREE.AnimationMixer(inst);
    this.play(this.S(asset.spec.idle)!, 0, true);
  }
  private S(r?: ClipRef) { return r ? this.asset.segs.get(r) : undefined; }
  private play(s: Seg, fade = 0.2, loop = true, restart = false) {
    if (this.curSeg === s && !restart) return this.cur!;
    let a = this.actions.get(s.clip); if (!a) { a = this.mixer.clipAction(s.clip); this.actions.set(s.clip, a); }
    const prev = this.cur; this.cur = a; this.curSeg = s;
    a.reset(); a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity); a.clampWhenFinished = true; a.timeScale = 1; a.enabled = true;
    a.time = loop && !prev ? Math.random() * s.clip.duration : s.a; a.play();
    if (prev && prev !== a) { if (fade > 0) a.crossFadeFrom(prev, fade, false); else prev.stop(); }
    return a;
  }
  setLod(on: boolean) { for (const m of this.meshes) m.castShadow = !on; }
  setVisible(v: boolean) { this.root.visible = v; }
  socket(name: string, out: THREE.Vector3) {
    const s = this.asset.size;
    if ((name === 'mouth' || name === 'head') && this.head) { this.head.updateWorldMatrix(true, false); return out.setFromMatrixPosition(this.head.matrixWorld); }
    this.body.updateWorldMatrix(true, false);
    out.set(0, s.y * (name === 'back' ? 0.9 : 0.55), name === 'mouth' || name === 'head' ? -s.z * 0.4 : 0);
    return out.applyMatrix4(this.body.matrixWorld);
  }
  hit(x: number, z: number, s: number) { this.hvz += z * s * 6; this.hvx += x * s * 6; if (s > 0.5 && this.asset.spec.hit && this.hitT <= -0.6) this.hitT = 0.35; }
  die(kind: number) { this.dead = 0; this.deathKind = kind; this.deathSide = Math.random() < 0.5 ? -1 : 1; const d = this.S(this.asset.spec.death); if (d) this.play(d, 0.1, false, true); }
  reset() { this.dead = -1; this.fallW = 0; this.play(this.S(this.asset.spec.idle)!, 0, true, true); }

  update(dt: number, I: AnimInput) {
    const sp = this.asset.spec, b = this.body, H = this.asset.size.y;
    if (I.pose === 'frozen' && this.dead < 0) return;
    this.t += dt; this.hitT -= dt;
    const sdt = Math.min(dt, 0.033);
    this.hvx += (-this.hx * 140 - this.hvx * 13) * sdt; this.hx += this.hvx * sdt; this.hvz += (-this.hz * 140 - this.hvz * 13) * sdt; this.hz += this.hvz * sdt;
    b.position.set(0, 0, 0); b.rotation.set(0, 0, 0);
    let lean = 0, lunge = 0, rate = 1;
    if (this.dead >= 0) { this.dead += dt; if (!sp.death) rate = Math.max(0, 1 - this.dead * 2); }
    else if (I.act === 'charge' && !sp.acts?.charge) { const a = this.play(this.S(sp.run ?? sp.walk)!); a.timeScale = I.actT < I.windup ? 0.4 : 2.4; lean = -0.1; }
    else if (I.act !== 'none') {
      const s = this.S(sp.acts?.[I.act] ?? sp.attack)!; const a = this.play(s, 0.12, false);
      const u = I.actT, w = I.windup;
      a.time = Math.min(s.clip.duration - 0.001, u < w ? s.a + (s.hit - s.a) * (u / w) : s.hit + (s.b - s.hit) * ((u - w) / (1 - w))); a.timeScale = 0; a.paused = false;
      const wind = u < w ? u / w : 0, strike = u < w ? 0 : 1 - (u - w) / (1 - w);
      if (I.act === 'roar' || I.act === 'cast' || I.act === 'nova' || I.act === 'breath' || I.act === 'summon') lean = 0.18 * Math.max(wind, strike);
      else if (I.act === 'slam' || I.act === 'stomp') lean = 0.3 * wind - 0.12 * strike;
      else { lean = 0.1 * wind - 0.1 * strike; lunge = 0.25 * strike - 0.1 * wind; }
      if (I.act === 'spin' && !sp.acts?.spin) b.rotation.y = clamp((u - w) / (0.9 - w)) * Math.PI * 2;
    } else if (I.pose === 'held' || I.pose === 'air') { const a = this.play(this.S(sp.held ?? sp.run ?? sp.walk)!); a.timeScale = 2.2; }
    else if (this.hitT > 0 && sp.hit) { const a = this.play(this.S(sp.hit)!, 0.05, false); a.timeScale = 1.2; }
    else {
      const v = I.speed / I.scale;
      if (v > sp.walkSpeed * 0.15) {
        const run = sp.run && v > (sp.walkSpeed + sp.runSpeed!) * 0.45;
        const a = this.play(this.S(run ? sp.run : sp.walk)!); a.timeScale = clamp(v / (run ? sp.runSpeed! : sp.walkSpeed), 0.5, 2.6);
        this.stepT += dt * a.timeScale * 1.6; if (this.stepT > 1) { this.stepT = 0; this.onStep?.(); }
      } else { const a = this.play(this.S(sp.idle)!, 0.25); a.timeScale = I.pose === 'stun' ? 0.3 : 1; }
    }
    this.mixer.update(dt * rate);
    this.lean = damp(this.lean, lean + (I.pose === 'stun' ? -0.15 : 0), 14, dt); this.lunge = damp(this.lunge, lunge, 16, dt);
    b.rotation.x += this.lean + this.hz * 0.35; b.rotation.z += -this.hx * 0.35; b.position.z -= this.lunge * H;
    if (sp.fly && this.dead < 0) { b.rotation.z += clamp(I.turn * 0.3, -0.6, 0.6); b.rotation.x += clamp(I.vy * 0.04, -0.5, 0.5); }
    if (I.pose === 'held') { b.rotation.x += Math.sin(this.t * 3) * 0.3; b.rotation.z += Math.sin(this.t * 2.3) * 0.3; }
    if (I.pose === 'shock') { b.position.x += (Math.random() - 0.5) * 0.04 * H; b.rotation.z += (Math.random() - 0.5) * 0.08; }
    if (I.pose === 'stun') b.rotation.z += Math.sin(this.t * 2.5) * 0.08;
    const wantFall = this.dead >= 0 ? (sp.death ? 0 : 1) : I.pose === 'down' ? 1 : 0;
    if (this.dead >= 0 && !sp.death) { const x = clamp((this.dead - 0.1) / 0.6); this.fallW = x * x; } else this.fallW = damp(this.fallW, wantFall, 8, dt);
    if (this.fallW > 0.001) {
      const s = this.asset.size;
      if (sp.fall === 'back') { b.rotation.z = this.deathSide * this.fallW * Math.PI * 0.95; b.position.y = this.fallW * s.y * 0.8 + Math.sin(this.fallW * Math.PI) * s.y * 0.5; }
      else { b.rotation.z = this.deathSide * this.fallW * 1.45; b.position.y = this.fallW * Math.min(s.x, s.y) * 0.22; b.position.x = this.deathSide * this.fallW * s.y * 0.4; }
    }
  }
  dispose() { this.root.removeFromParent(); this.mixer.stopAllAction(); for (const m of this.mats) m.dispose(); for (const m of this.meshes) m.skeleton?.dispose(); }
}
