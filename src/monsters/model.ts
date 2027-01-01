import * as THREE from 'three';
import { CREATURES } from './creatures';
import { assetUrl, makeSkin, type SkinLook, type SkinMaps, type SkinUniforms } from './material';

export interface ModelMeta {
  rig: string;
  sockets: Record<string, { b: number; p: [number, number, number] }>;
  [k: string]: any;
}
interface Head { lods: { nv: number; big: boolean; share?: number }[]; min: number[]; max: number[]; bones: [string, number, number, number, number][]; meta: ModelMeta; layout: Record<string, [number, number]> }

export interface ModelAsset {
  kind: string;
  geo: THREE.BufferGeometry;
  lod: THREE.BufferGeometry;
  lods: THREE.BufferGeometry[];
  maps: SkinMaps;
  bones: { name: string; parent: number; pos: THREE.Vector3 }[];
  inverses: THREE.Matrix4[];
  meta: ModelMeta;
  size: THREE.Vector3;
}

const cache = new Map<string, Promise<ModelAsset>>();
export const loaded = new Map<string, ModelAsset>();
const imgLoader = new THREE.ImageLoader();

async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const h = new Uint8Array(buf, 0, 2);
  if (h[0] !== 0x1f || h[1] !== 0x8b) return buf; // already decoded by the server
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
async function texAt(url: string, srgb = false) {
  const t = new THREE.Texture(await imgLoader.loadAsync(url));
  t.flipY = false; t.anisotropy = 4; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
  return t;
}

export function loadModel(kind: string): Promise<ModelAsset> {
  let p = cache.get(kind);
  if (!p) {
    p = loadModelAt(kind, assetUrl(CREATURES[kind] ? `creatures/${kind}/model` : `models/${kind}`)).then((a) => { loaded.set(kind, a); return a; });
    cache.set(kind, p);
  }
  return p;
}

/** Loads a packed model from an explicit path prefix (no extension), bypassing the cache. */
export async function loadModelAt(kind: string, prefix: string, query = ''): Promise<ModelAsset> {
  const bin = fetch(`${prefix}.bin${query}`).then((r) => { if (!r.ok) throw new Error(`model ${kind}: ${r.status}`); return r.arrayBuffer(); }).then(gunzip).then(async (buf) => {
    const jl = new DataView(buf).getUint32(0, true);
    const head: Head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, jl)));
    return { buf, jl, head, emissiveMap: head.meta.emissive ? await texAt(`${prefix}_e.webp${query}`, true) : null };
  });
  const [{ buf, jl, head, emissiveMap }, map, normalMap, roughnessMap] = await Promise.all([bin, texAt(`${prefix}_a.webp${query}`, true), texAt(`${prefix}_n.webp${query}`), texAt(`${prefix}_m.webp${query}`)]);
  return parse(kind, buf, jl, head, { map, normalMap, roughnessMap, emissiveMap, metal: !!head.meta.metal });
}

function parse(kind: string, buf: ArrayBuffer, jl: number, head: Head, maps: SkinMaps): ModelAsset {
  const base = 4 + jl; const L = head.layout;
  const geos: THREE.BufferGeometry[] = [];
  head.lods.forEach(({ nv, big, share }, li) => {
    const at = (k: string) => [base + L[k + li][0], L[k + li][1]] as const;
    const index = () => new THREE.BufferAttribute(big ? new Uint32Array(buf, ...at('idx')) : new Uint16Array(buf, ...at('idx')), 1);
    if (share !== undefined) {
      const src = geos[share], g = new THREE.BufferGeometry();
      for (const k in src.attributes) g.setAttribute(k, src.attributes[k]);
      g.setIndex(index()); g.boundingSphere = src.boundingSphere; g.boundingBox = src.boundingBox; geos.push(g); return;
    }
    const q = new Uint16Array(buf, ...at('pos')); const pos = new Float32Array(nv * 3); const at2 = new Uint8Array(nv * 3); const nr = new Int8Array(buf, ...at('nrm'));
    for (let i = 0; i < nv; i++) { for (let k = 0; k < 3; k++) pos[i * 3 + k] = head.min[k] + (q[i * 4 + k] / 65535) * (head.max[k] - head.min[k]); at2[i * 3] = q[i * 4 + 3] >> 8; at2[i * 3 + 1] = q[i * 4 + 3] & 255; at2[i * 3 + 2] = Math.max(0, nr[i * 4 + 3]) * 2; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aOcc', new THREE.BufferAttribute(at2, 3, true));
    g.setAttribute('normal', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(nr, 4), 3, 0, true));
    g.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(buf, ...at('uv')), 2, true));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(buf, ...at('si')), 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(new Uint8Array(buf, ...at('sw')), 4, true));
    g.setIndex(index());
    g.computeBoundingSphere(); g.computeBoundingBox();
    geos.push(g);
  });
  const bd = head.meta.bounds as number[] | undefined;
  if (bd) { geos[0].boundingBox!.set(new THREE.Vector3(-bd[0], 0, -bd[2]), new THREE.Vector3(bd[0], bd[1], bd[2])); }
  const bones = head.bones.map(([name, parent, x, y, z]) => ({ name, parent, pos: new THREE.Vector3(x, y, z) }));
  const inverses = bones.map((bn) => new THREE.Matrix4().makeTranslation(-bn.pos.x, -bn.pos.y, -bn.pos.z));
  return { kind, geo: geos[0], lod: geos[1] ?? geos[0], lods: geos, maps, bones, inverses, meta: head.meta, size: geos[0].boundingBox!.getSize(new THREE.Vector3()) };
}

/** One animated instance of a creature model. */
export class CreatureModel {
  root = new THREE.Group();
  body = new THREE.Group();
  mesh: THREE.SkinnedMesh;
  bones: THREE.Bone[];
  rest: THREE.Vector3[];
  map: Record<string, THREE.Bone> = {};
  u: SkinUniforms;
  mat: THREE.MeshStandardMaterial;
  sockets: Record<string, THREE.Object3D> = {};
  private level = 0;

  constructor(public asset: ModelAsset, look: SkinLook, private low = false) {
    const { mat, u } = makeSkin(asset.maps, asset.meta.look && !look.baked ? { ...asset.meta.look, ...CREATURES[asset.kind]?.look } : look, low, asset.size.y);
    this.mat = mat; this.u = u;
    this.bones = asset.bones.map((b) => { const o = new THREE.Bone(); o.name = b.name; return o; });
    this.rest = asset.bones.map((b, i) => {
      const o = this.bones[i]; o.position.copy(b.pos);
      if (b.parent >= 0) { o.position.sub(asset.bones[b.parent].pos); this.bones[b.parent].add(o); }
      this.map[b.name] = o; o.userData.i = i; o.userData.bind = b.pos;
      return o.position.clone();
    });
    this.mesh = new THREE.SkinnedMesh(asset.geo, mat);
    this.mesh.add(this.bones[0]);
    this.mesh.updateMatrixWorld(true);
    this.mesh.bind(new THREE.Skeleton(this.bones, asset.inverses), new THREE.Matrix4());
    this.mesh.boundingSphere = asset.geo.boundingSphere!.clone();
    this.mesh.boundingSphere.radius *= 1.5;
    this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    for (const k in asset.meta.sockets) {
      const s = asset.meta.sockets[k]; const o = new THREE.Object3D();
      o.position.fromArray(s.p).sub(asset.bones[s.b].pos); this.bones[s.b].add(o); this.sockets[k] = o;
    }
    this.body.add(this.mesh); this.root.add(this.body);
  }
  setLod(on: boolean) { this.setLevel(on ? 1 : 0); }
  setLevel(i: number) { i = Math.min(i, this.asset.lods.length - 1); if (i !== this.level) { this.level = i; this.mesh.geometry = this.asset.lods[i]; } }
  /** `rel` is camera distance relative to the creature's size. */
  lodAt(rel: number) {
    if (this.asset.lods.length < 3) { this.setLod(rel > (this.low ? 12 : 28)); return; }
    const r = (this.low ? rel * 1.8 : rel) * (this.asset.meta.lodBias ?? 1);
    // a little hysteresis keeps the level from flickering at a boundary
    const k = (i: number) => (this.level >= i ? 0.9 : 1);
    this.setLevel(r > 45 * k(2) ? 2 : r > 16 * k(1) ? 1 : 0);
  }
  socket(name: string, out: THREE.Vector3) {
    const s = this.sockets[name] ?? this.sockets.chest ?? this.bones[Math.min(1, this.bones.length - 1)];
    s.updateWorldMatrix(true, false);
    return out.setFromMatrixPosition(s.matrixWorld);
  }
  dispose() { this.root.removeFromParent(); this.mat.dispose(); this.mesh.skeleton.dispose(); }
}
