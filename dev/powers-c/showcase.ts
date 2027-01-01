import * as THREE from 'three';
import type { PowerId } from '@/contracts';
import { hub } from '@/powers/c/core/world';
import { kitOf, type K } from '@/powers/c/core/kit';
import { cataclysm, crystals, explosion, groundFx } from '@/powers/c/fx/recipes';
import { D } from '@/powers/c/fx/fx';
import type { Sim } from './sim';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
type Tick = (dt: number, t: number) => void;
interface Scene { title: string; sub?: string; dur: number; setup(s: Sim): Tick | void }

function tl(s: Sim, cam: (t: number) => [THREE.Vector3, THREE.Vector3], events: [number, () => void][], each?: Tick): Tick {
  const ev = [...events].sort((a, b) => a[0] - b[0]); let T = 0;
  s.setCam((c) => { const [p, l] = cam(T); c.position.copy(p); c.lookAt(l); });
  return (dt, t) => { T = t; while (ev.length && ev[0][0] <= t) ev.shift()![1](); each?.(dt, t); };
}
const dolly = (a: THREE.Vector3, b: THREE.Vector3, look: THREE.Vector3, dur = 5) => (t: number): [THREE.Vector3, THREE.Vector3] => [a.clone().lerp(b, Math.min(1, t / dur)), look];
function stage(s: Sim, ids: PowerId[], pts: number | 'all' | string[], at = V(0, 0, 12), showHero = false) {
  s.cfg.ai = false; s.cfg.respawn = false; s.cfg.god = true;
  s.loadout(ids, pts); s.player.teleport(at); s.player.yaw = 0; s.player.avatar.setVisible(showHero);
  return {
    k: kitOf(s.ctx, ids[0]) as K,
    foes: (list: [number, number][], hp = 40) => list.map(([x, z]) => s.spawnDummy(x, z, { hp, scale: 1.1 })),
    cast: (id: string) => s.cast(s.unlocked().find((a) => a.id === id)!, true),
    stop: (id: string) => s.release(s.unlocked().find((a) => a.id === id)!),
  };
}
const fxOf = (s: Sim) => { s.player.avatar.setVisible(false); s.player.teleport(V(0, 0, 60)); return hub(s.ctx).fx; };

const MID = ['spatter', 'flashover', 'jet', 'volley', 'lance', 'charge', 'pressure', 'fists', 'waveKick', 'molotov', 'rocket', 'furnace', 'spotfire', 'ring', 'trailblaze', 'fuel', 'stoke', 'mantle', 'hearth', 'storm'].map((n) => 'fire.' + n);
export const scenes: Record<string, Scene> = {
  hero: { title: '', dur: 5, setup(s) {
    const g = stage(s, ['fire'], MID, V(-6, 0, -4), true);
    const f = g.foes([[8, -16], [11, -14], [6, -19], [12, -19]]);
    s.aim.e = f[0];
    hub(s.ctx).ignite(V(2, 0, -26), 3, 8);
    return tl(s, dolly(V(-3, 1.4, 6), V(-2, 1.6, 5), V(2, 3.4, -12)), [[1.2, () => { g.k.st.charge = 1; g.cast('fire.bolt'); }], [2.2, () => { s.aim.e = null; s.aim.p = V(8, 1.2, -15); g.cast('fire.jet'); }]]);
  } },
  hero2: { title: '', dur: 5, setup(s) {
    const g = stage(s, ['fire'], MID.filter((n) => !/volley|pressure/.test(n)), V(-5, 0, 2), true);
    const f = g.foes([[5, -14], [8, -12], [3, -17], [9, -17]]);
    s.aim.e = f[0];
    return tl(s, dolly(V(-3.5, 1.6, 10), V(-3, 1.8, 9), V(0.5, 3.4, -10)), [[1.0, () => { g.k.st.charge = 1; g.cast('fire.bolt'); }], [2.0, () => { s.aim.e = null; s.aim.p = V(6, 1.4, -12); g.cast('fire.jet'); }]]);
  } },
  blast: { title: '', dur: 4, setup(s) { const fx = fxOf(s); return tl(s, dolly(V(4, 2.2, 6), V(3, 2.4, 5), V(0, 4, -16)), [[0.1, () => explosion(fx, V(0, 1, -16), 'fire', 7, V(0, 0, -16), 0.8)]]); } },
  burn: { title: '', dur: 4, setup(s) { const fx = fxOf(s); const g = V(0, 0, -10); fx.decal(D.scorch, g, 5, 20); fx.light(V(0, 3, -10), 0xff7a2a, 2, 25, 10); return tl(s, dolly(V(2, 1.8, 0), V(1, 1.8, -1), V(0, 1.8, -10)), [], (dt) => groundFx(fx, g, 'fire', 3.5, dt, 1.5)); } },
  iceburst: { title: '', dur: 4, setup(s) { const fx = fxOf(s); return tl(s, dolly(V(4, 2.5, 4), V(3, 2.5, 3), V(0, 2, -12)), [[0.1, () => { explosion(fx, V(0, 1, -12), 'ice', 6, V(0, 0, -12), 0.8); crystals(fx, V(0, 0, -12), 3, 12, 5, 6); }]]); } },
  nuke: { title: '', dur: 6, setup(s) { const fx = fxOf(s); return tl(s, dolly(V(10, 6, 40), V(8, 7, 36), V(0, 16, -40)), [[0.1, () => cataclysm(fx, V(0, 0, -40), 'fire', 26)]]); } },
  jet: { title: '', dur: 4, setup(s) {
    const g = stage(s, ['fire'], 16, V(-8, 0, 0)); if (!s.unlocked().some((a) => a.id === 'fire.jet')) s.loadout(['fire'], ['fire.jet', 'fire.spatter', 'fire.flashover']);
    s.aim.p = V(6, 1, -14);
    return tl(s, dolly(V(6, 2, 8), V(5, 2.2, 7), V(-1, 1.8, -8)), [[0.1, () => g.cast('fire.jet')], [3, () => g.stop('fire.jet')]]);
  } },
  ring: { title: '', dur: 5, setup(s) { const g = stage(s, ['fire'], 24, V(0, 0, 14)); s.aim.p = V(0, 0, -12); return tl(s, dolly(V(10, 5, 10), V(6, 5, 11), V(0, 2, -12)), [[0.2, () => g.cast('fire.ring')]]); } },
  storm: { title: '', dur: 8, setup(s) { const g = stage(s, ['fire'], 'all', V(0, 0, 30)); s.aim.p = V(-5, 0, -40); return tl(s, dolly(V(22, 8, 40), V(18, 10, 36), V(-5, 10, -35), 8), [[0.2, () => g.cast('fire.storm')]]); } },
};
