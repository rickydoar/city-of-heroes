import * as THREE from 'three';
import { assetUrl, makeSkin, type SkinLook, type SkinMaps, type SkinUniforms } from './material';

export interface ModelMeta {
  rig: string;
  sockets: Record<string, { b: number; p: [number, number, number] }>;
  [k: string]: any;
}
interface Head { lods: { nv: number; big: boolean }[]; min: number[]; max: number[]; bones: [string, number, number, number, number][]; meta: ModelMeta; layout: Record<string, [number, number]> }

export interface ModelAsset {
  kind: string;
  geo: THREE.BufferGeometry;
  lod: THREE.BufferGeometry;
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
async function tex(f: string, srgb = false) {
  return texAt(assetUrl(f), srgb);
}
async function texAt(url: string, srgb = false) {
  const t = new THREE.Texture(await imgLoader.loadAsync(url));
  t.flipY = false; t.anisotropy = 4; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
  return t;
}

export function loadModel(kind: string): Promise<ModelAsset> {
  let p = cache.get(kind);
  if (!p) {
    const bin = fetch(assetUrl(`models/${kind}.bin`)).then((r) => { if (!r.ok) throw new Error(`model ${kind}: ${r.status}`); return r.arrayBuffer(); }).then(gunzip);
    p = Promise.all([bin, tex(`models/${kind}_a.webp`, true), tex(`models/${kind}_n.webp`), tex(`models/${kind}_m.webp`)]).then(([buf, map, normalMap, roughnessMap]) => {
      const a = parse(kind, buf, { map, normalMap, roughnessMap }); loaded.set(kind, a); return a;
    });
    cache.set(kind, p);
  }
  return p;
}

/** Loads a packed model from an explicit path prefix (no extension), bypassing the cache. */
export async function loadModelAt(kind: string, prefix: string, query = ''): Promise<ModelAsset> {
  const bin = fetch(`${prefix}.bin${query}`).then((r) => { if (!r.ok) throw new Error(`model ${kind}: ${r.status}`); return r.arrayBuffer(); }).then(gunzip);
  const [buf, map, normalMap, roughnessMap] = await Promise.all([bin, texAt(`${prefix}_a.webp${query}`, true), texAt(`${prefix}_n.webp${query}`), texAt(`${prefix}_m.webp${query}`)]);
  return parse(kind, buf, { map, normalMap, roughnessMap });
}

function parse(kind: string, buf: ArrayBuffer, maps: SkinMaps): ModelAsset {
  const jl = new DataView(buf).getUint32(0, true);
  const head: Head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, jl)));
  const base = 4 + jl; const L = head.layout;
  const geos = head.lods.map(({ nv, big }, li) => {
    const at = (k: string) => [base + L[k + li][0], L[k + li][1]] as const;
    const q = new Uint16Array(buf, ...at('pos')); const pos = new Float32Array(nv * 3); const at2 = new Uint8Array(nv * 3); const nr = new Int8Array(buf, ...at('nrm'));
    for (let i = 0; i < nv; i++) { for (let k = 0; k < 3; k++) pos[i * 3 + k] = head.min[k] + (q[i * 4 + k] / 65535) * (head.max[k] - head.min[k]); at2[i * 3] = q[i * 4 + 3] >> 8; at2[i * 3 + 1] = q[i * 4 + 3] & 255; at2[i * 3 + 2] = Math.max(0, nr[i * 4 + 3]) * 2; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aOcc', new THREE.BufferAttribute(at2, 3, true));
    g.setAttribute('normal', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(nr, 4), 3, 0, true));
    g.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(buf, ...at('uv')), 2, true));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(buf, ...at('si')), 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(new Uint8Array(buf, ...at('sw')), 4, true));
    g.setIndex(new THREE.BufferAttribute(big ? new Uint32Array(buf, ...at('idx')) : new Uint16Array(buf, ...at('idx')), 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  });
  const bones = head.bones.map(([name, parent, x, y, z]) => ({ name, parent, pos: new THREE.Vector3(x, y, z) }));
  const inverses = bones.map((bn) => new THREE.Matrix4().makeTranslation(-bn.pos.x, -bn.pos.y, -bn.pos.z));
  return { kind, geo: geos[0], lod: geos[1] ?? geos[0], maps, bones, inverses, meta: head.meta, size: geos[0].boundingBox!.getSize(new THREE.Vector3()) };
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
  private isLod = false;

  constructor(public asset: ModelAsset, look: SkinLook, low = false) {
    const { mat, u } = makeSkin(asset.maps, look, low, asset.size.y);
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
  setLod(on: boolean) { if (on !== this.isLod) { this.isLod = on; this.mesh.geometry = on ? this.asset.lod : this.asset.geo; } }
  socket(name: string, out: THREE.Vector3) {
    const s = this.sockets[name] ?? this.sockets.chest ?? this.bones[Math.min(1, this.bones.length - 1)];
    s.updateWorldMatrix(true, false);
    return out.setFromMatrixPosition(s.matrixWorld);
  }
  dispose() { this.root.removeFromParent(); this.mat.dispose(); this.mesh.skeleton.dispose(); }
}
