import * as THREE from 'three';
import { model } from './assets';
import { Fx, P, V, rnd } from './fx';

let boulderSrc: THREE.Object3D | null = null;
export function preloadModels() { return model('boulder.glb').then((g) => { boulderSrc = g; }); }
/** Photo-scanned boulder (falls back to a fractured rock until loaded). */
export function boulder(fx: Fx, r: number) {
  const g = new THREE.Group();
  if (boulderSrc) {
    const o = boulderSrc.clone(true); const box = new THREE.Box3().setFromObject(o), c = box.getCenter(V()), s = box.getSize(V());
    const k = (r * 2) / Math.max(s.x, s.y, s.z); o.scale.setScalar(k); o.position.copy(c).multiplyScalar(-k);
    o.traverse((m) => { const me = m as THREE.Mesh; if (me.isMesh) { me.castShadow = true; } });
    g.add(o);
  } else { const m = new THREE.Mesh(fx.solids.rock.mesh.geometry, fx.solids.rock.mesh.material); m.scale.setScalar(r); g.add(m); }
  return g;
}

/** Flames licking off a body. */
export function emitAround(fx: Fx, p: THREE.Vector3, s: number, dt: number) {
  for (let i = fx.n(16 * dt); i > 0; i--) fx.emit(P.flame, p.x + rnd(-0.35, 0.35) * s, p.y + rnd(0.2, 1.6) * s, p.z + rnd(-0.35, 0.35) * s, { vy: 1.5, s0: 0.4 * s, s1: 0.3 * s, life: 0.55 });
}
