// Standalone harness: a stub street of plain blocks dressed by src/detail.
// ?q=low|medium|high|ultra  ?manual  ?night  ?detailNoBatch
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { BuildingInfo, GameContext, Quality } from '@/contracts';
import { createDetail, DetailSystem } from '@/detail';
import { RECIPES, Family } from '@/detail/styles';

const params = new URLSearchParams(location.search);
const hud = document.getElementById('hud')!;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: params.has('manual') });
renderer.setSize(innerWidth, innerHeight); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9fb4c8);
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.5;
const sun = new THREE.DirectionalLight(0xffe0c0, 3); sun.position.set(40, 60, 30); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -90, right: 90, top: 90, bottom: -90, far: 250 }); scene.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(600, 600).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x55534f })); ground.receiveShadow = true; scene.add(ground);
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.3, 2000);

const fams: Family[] = ['china', 'china', 'china', 'brick', 'edwardian', 'victorian', 'stucco', 'stone', 'medit', 'modern', 'office', 'industrial'];
const list: (BuildingInfo & Record<string, any>)[] = [];
let x = -80;
fams.forEach((f, i) => {
  for (const side of [-1, 1]) {
    const fam = side > 0 ? f : fams[(i + 1) % fams.length], R = RECIPES[fam], w = fam === 'victorian' ? 8 : 14, d = 16;
    const z0 = side > 0 ? 8 : -8 - d, z1 = z0 + d, floors = fam === 'victorian' ? 2 : 3 + (i % 3), gs = R.home ? 0 : 4.4;
    const top = gs + floors * R.floor + 0.8;
    const b = { id: list.length + 1, footprint: [[x, z1], [x + w, z1], [x + w, z0], [x, z0]] as [number, number][], baseY: 0, topY: top, surface: 'concrete' as const,
      style: fam, color: R.color, floorHeight: R.floor, groundFloorHeight: gs || R.floor, bayWidth: R.bay,
      edges: (side > 0 ? ['side', 'side', gs ? 'shop' : 'street', 'side'] : [gs ? 'shop' : 'street', 'side', 'side', 'side']) as BuildingInfo['edges'],
      minY: 0, gridStart: gs, floors, windowWidth: R.ww, windowHeight: R.wh, windowSill: (1 - R.wh) * 0.55, trimColor: R.trim[0], roof: 'flat' };
    list.push(b);
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, top, d), new THREE.MeshStandardMaterial({ color: R.color, roughness: 0.9 }));
    m.position.set(x + w / 2, top / 2, (z0 + z1) / 2); m.castShadow = m.receiveShadow = true; scene.add(m);
  }
  x += f === 'victorian' ? 8 : 14;
});
const at = (px: number, pz: number) => list.find((b) => px >= b.footprint[0][0] && px <= b.footprint[1][0] && pz <= b.footprint[0][1] && pz >= b.footprint[2][1]) ?? null;

const L = new Map<string, Set<(e: any) => void>>();
const events = {
  on(k: string, f: any) { if (!L.has(k)) L.set(k, new Set()); L.get(k)!.add(f); return () => L.get(k)!.delete(f); },
  emit(k: string, e: any) { L.get(k)?.forEach((f) => f(e)); },
  onAny(k: string, f: any) { return events.on(k, f); }, emitAny(k: string, e: any) { events.emit(k, e); },
};
const uniforms = { time: { value: 0 }, night: { value: params.has('night') ? 1 : 0 }, fogColor: { value: new THREE.Color(0.6, 0.65, 0.7) }, sunDir: { value: sun.position.clone().normalize() }, sunColor: { value: new THREE.Color(1, 1, 1) } };
const ctx = {
  THREE, scene, camera, params, events, quality: (params.get('q') ?? 'high') as Quality, render: { renderer, uniforms }, destruction: { debris() {} },
  world: { buildings: { near: () => list, at, setHidden() {}, extract: () => null }, groundHeight: () => 0, floorHeight: (px: number, pz: number) => at(px, pz)?.topY ?? 0,
    districtAt: (px: number) => (px < -40 ? { id: 'chinatown', name: 'Chinatown' } : { id: 'mission', name: 'Mission' }), roadsNear: () => [] },
} as any as GameContext;
const detail = (await createDetail(ctx)) as DetailSystem;

const go = (v: number[]) => { camera.position.set(v[0], v[1], v[2]); camera.lookAt(v[3], v[4], v[5]); camera.updateMatrixWorld(); detail.settle(); };
const frame = (dt = 0.016) => { uniforms.time.value += dt; detail.update!(dt); renderer.render(scene, camera); hud.textContent = JSON.stringify(detail.stats) + '\nA/D move, X impact, H damage, R restore'; };
go([-90, 6, 0, 0, 8, 0]);
(window as any).__game = { ctx, detail, camera, renderer, go, frame };

let target = 1;
addEventListener('keydown', (e) => {
  if (e.code === 'KeyA' || e.code === 'KeyD') camera.position.x += e.code === 'KeyA' ? -5 : 5;
  const b = list.find((q) => q.footprint[1][0] > camera.position.x + 10) ?? list[0];
  if (e.code === 'KeyX') events.emit('world:impact', { point: new THREE.Vector3(b.footprint[0][0] + 5, 6, 8), power: 40, radius: 6 });
  if (e.code === 'KeyH') { target = b.id; events.emitAny('building:damaged', { id: target, collapsed: true }); }
  if (e.code === 'KeyR') events.emitAny('building:restored', { id: target });
});
if (!params.has('manual')) renderer.setAnimationLoop(() => frame());
