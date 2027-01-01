import * as THREE from 'three';
import { loadModelAt, CreatureModel, type ModelAsset } from '@/monsters/model';
import { initNoise, loadDetails, type SkinLook } from '@/monsters/material';
import { Animator, type AnimInput } from '@/monsters/anim';

export const OPTIONS = [
  { id: 'ossuary', name: 'Ossuary' },
  { id: 'carapace', name: 'Carapace Brood' },
  { id: 'wildgrowth', name: 'Wildgrowth' },
  { id: 'cinderborn', name: 'Cinderborn' },
];
export type Kind = 'hound' | 'stalker';
type Look = SkinLook & { emit?: number; irid?: number; coatRough?: number };

const base = '/dev/monster-options/' + (new URLSearchParams(location.search).has('draft') ? '.draft/' : 'models/');
const loader = new THREE.TextureLoader();
async function tex(f: string, srgb = false) {
  const t = await loader.loadAsync(base + f);
  t.flipY = false; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const cache = new Map<string, Promise<{ asset: ModelAsset; emit: THREE.Texture | null }>>();
/** Loads an option model from this folder through the game's own loader. */
export function loadOption(id: string, kind: Kind, bust = '') {
  const key = `${id}_${kind}`;
  let p = bust ? undefined : cache.get(key);
  if (!p) {
    p = (async () => {
      initNoise(); await loadDetails();
      const q = bust ? `?v=${bust}` : '';
      const asset = await loadModelAt(key, base + key, q);
      const emit = asset.meta.emissive ? await tex(`${key}_e.webp${q}`, true) : null;
      return { asset, emit };
    })();
    cache.set(key, p);
  }
  return p;
}

export async function spawnOption(id: string, kind: Kind, bust = '') {
  const { asset, emit } = await loadOption(id, kind, bust);
  const look: Look = { ...(asset.meta.look as Look) };
  const m = new CreatureModel(asset, look);
  const mat = m.mat as THREE.MeshPhysicalMaterial;
  mat.metalness = 1; mat.metalnessMap = asset.maps.roughnessMap;
  if (emit) { mat.emissiveMap = emit; mat.emissive.set(0xffffff); mat.emissiveIntensity = look.emit ?? 2; }
  if (mat.isMeshPhysicalMaterial) {
    if (look.coatRough !== undefined) mat.clearcoatRoughness = look.coatRough;
    if (look.irid) { mat.iridescence = look.irid; mat.iridescenceIOR = 1.6; mat.iridescenceThicknessMinimum = 200; mat.iridescenceThicknessMaximum = 600; mat.iridescenceMap = asset.maps.roughnessMap; }
  }
  m.u.uSeed.value = 3.7;
  mat.needsUpdate = true;
  return { m, an: new Animator(m) };
}

export function pose(an: Animator, o: Partial<AnimInput> = {}, t = 1.2) {
  const I: AnimInput = { speed: 0, scale: 1, turn: 0, strafe: 0, lookYaw: 0, lookPitch: 0, act: 'none', actT: 0, windup: 0.5, pose: 'normal', vy: 0, enraged: 0, ...o };
  an.reset(); an.t = 2; an.phase = 0;
  for (let i = 0; i < t * 30; i++) an.update(1 / 30, I);
}
