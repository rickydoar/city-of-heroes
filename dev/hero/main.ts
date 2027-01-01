import * as THREE from 'three';
import { POWER_IDS, type GameContext, type PowerId, type Quality } from '@/contracts';
import { createHero } from '@/hero/index';
import { STYLES } from '@/hero/fx/aura';
import { createStage } from './stage';

const q = new URLSearchParams(location.search);
const quality = (q.get('q') ?? 'high') as Quality;
const manual = q.has('manual');
const st = await createStage(quality, { studio: q.has('studio') });
const { scene, camera } = st;

// --- minimal context stubs ---
const handlers = new Map<string, Set<(e: any) => void>>();
const on = (k: string, f: (e: any) => void) => { (handlers.get(k) ?? handlers.set(k, new Set()).get(k)!).add(f); return () => handlers.get(k)!.delete(f); };
const emit = (k: string, e?: any) => handlers.get(k)?.forEach((f) => f(e));
let held: any = null;
const ctx = {
  THREE, scene, camera, quality, time: 0, dt: 0, params: q, uiRoot: document.getElementById('ui')!,
  events: { on, emit, onAny: on, emitAny: emit },
  render: {
    renderer: st.renderer, scene, fx: new Proxy({}, { get: () => () => {} }),
    uniforms: { time: { value: 0 }, night: { value: 0 }, sunColor: { value: new THREE.Color(1, 0.9, 0.8) }, sunDir: { value: st.sunDir }, fogColor: { value: new THREE.Color() } },
    light(p: THREE.Vector3, c: THREE.ColorRepresentation, i: number, r: number, d: number) {
      const l = new THREE.PointLight(c, i, r, 2); l.position.copy(p); scene.add(l);
      const h = { position: l.position, get intensity() { return l.intensity; }, set intensity(v) { l.intensity = v; }, release() { l.removeFromParent(); } };
      if (isFinite(d)) setTimeout(h.release, d * 1000);
      return h;
    },
  },
  cam: { shake() {} }, audio: { play: () => null },
  kit: { held: () => held },
} as unknown as GameContext;

const hero = await createHero(ctx);
scene.add(hero.object);
const sunYaw = Math.atan2(-st.sunDir.x, -st.sunDir.z);
hero.object.rotation.y = sunYaw - 1.0;

// --- camera orbit ---
const view = { yaw: 0.35, pitch: 0.08, dist: 4.2, y: 1.0 };
function placeCam() {
  const a = hero.object.rotation.y + view.yaw, o = hero.object.position;
  camera.position.set(o.x - Math.sin(a) * Math.cos(view.pitch) * view.dist, o.y + view.y + Math.sin(view.pitch) * view.dist, o.z - Math.cos(a) * Math.cos(view.pitch) * view.dist);
  camera.lookAt(o.x, o.y + view.y, o.z);
}

// --- prop for carry tests ---
const crate = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.4, 0.4), new THREE.MeshStandardMaterial({ color: 0x7a5a3a, roughness: 0.8 }));
crate.castShadow = true; crate.visible = false; scene.add(crate);
function hold(kind: 'none' | 'crate' | 'heavy') {
  if (kind === 'none') { held = null; crate.visible = false; hero.stop('carry'); return; }
  const heavy = kind === 'heavy';
  crate.scale.setScalar(heavy ? 3 : 1); crate.visible = true;
  held = { position: crate.position, radius: heavy ? 1.0 : 0.3, mass: heavy ? 1500 : 20, off: heavy ? new THREE.Vector3(0, 2.6, 0) : new THREE.Vector3(0, 1.2, -0.45) };
  hero.play('lift'); hero.play('carry', { hold: true });
}

const state = { loco: 'idle', speed: 0, power: null as PowerId | null, level: 0.5 };
const SPEEDS: Record<string, number> = { idle: 0, walk: 1.6, run: 6, sprint: 11, fly: 18, flyFast: 60, hover: 0, swim: 2, fall: 0, jump: 0 };
function step(dt: number) {
  ctx.time += dt; ctx.dt = dt;
  hero.setLocomotion(state.loco, state.speed);
  const air = ['fly', 'flyFast', 'hover', 'fall'].includes(state.loco);
  hero.object.position.y += ((air ? 1.5 : state.loco === 'swim' ? 1 : 0) - hero.object.position.y) * Math.min(1, dt * 5);
  if (held) crate.position.copy(held.off).applyMatrix4(hero.object.matrixWorld);
  hero.update(dt);
  st.follow(hero.object.position);
}
function aura(p: PowerId | null, level = state.level) { state.power = p; state.level = level; hero.setAura(p, p ? STYLES[p].c1 : 0xffffff, p ? level : 0); }
function loco(n: string, sp = SPEEDS[n] ?? 0) { state.loco = n; state.speed = sp; }

// --- UI ---
if (!q.has('noui')) {
  const ui = ctx.uiRoot;
  ui.innerHTML = `<style>#ui{position:fixed;left:8px;top:8px;bottom:8px;width:250px;overflow:auto;background:#000a;padding:8px;border-radius:6px}
#ui button{margin:1px;padding:3px 6px;background:#333;color:#ddd;border:0;border-radius:3px;cursor:pointer;font-size:11px}#ui button:hover{background:#555}#ui h4{margin:8px 0 3px;color:#9ab}</style>`;
  const sec = (t: string, items: [string, () => void][]) => {
    const h = document.createElement('h4'); h.textContent = t; ui.appendChild(h);
    for (const [n, f] of items) { const b = document.createElement('button'); b.textContent = n; b.onclick = f; ui.appendChild(b); }
  };
  sec('Form', [['Transform', () => hero.setForm('hero', 3.2)], ['Revert', () => hero.setForm('civilian', 1)], ['Hero', () => hero.setForm('hero')], ['Civilian', () => hero.setForm('civilian')],
    ['Flash', () => hero.flash(0xff3020)], ['Ghost', () => hero.setOpacity(0.4)], ['Solid', () => hero.setOpacity(1)], ['Big', () => hero.setScale(2)], ['Normal', () => hero.setScale(1)]]);
  sec('Aura', [['none', () => aura(null)], ...POWER_IDS.map((p) => [p, () => aura(p)] as [string, () => void])]);
  const r = document.createElement('input'); r.type = 'range'; r.min = '0'; r.max = '1'; r.step = '0.01'; r.value = '0.5'; r.oninput = () => aura(state.power, +r.value); ui.appendChild(r);
  sec('Locomotion', Object.keys(SPEEDS).map((n) => [n, () => loco(n)]));
  sec('Carry', [['crate', () => hold('crate')], ['heavy', () => hold('heavy')], ['throw', () => { hero.play('throw'); setTimeout(() => hold('none'), 250); }], ['drop', () => hold('none')]]);
  sec('Actions', [['STOP', () => hero.stop()], ['combo', () => combo()], ...hero.animations().map((n) => [n, () => hero.play(n)] as [string, () => void])]);
}
function combo() { ['punchAlt', 'punch', 'punch', 'kick', 'kickSpin'].forEach((n, i) => setTimeout(() => hero.play(n), i * 380)); }

let drag = false;
st.renderer.domElement.onpointerdown = () => (drag = true); onpointerup = () => (drag = false);
onpointermove = (e) => { if (drag) { view.yaw -= e.movementX * 0.006; view.pitch = THREE.MathUtils.clamp(view.pitch + e.movementY * 0.005, -0.3, 1.4); } };
onwheel = (e) => (view.dist = THREE.MathUtils.clamp(view.dist * (1 + e.deltaY * 0.001), 0.6, 30));
const keys = new Set<string>();
onkeydown = (e) => { keys.add(e.code); if (e.code === 'KeyJ') hero.play('punch'); if (e.code === 'KeyK') hero.play('kick'); if (e.code === 'Space') hero.play('jump'); if (e.code === 'KeyX') hero.play('dodge'); };
onkeyup = (e) => keys.delete(e.code);

if (q.get('form') !== 'civ') hero.setForm('hero');
if (q.get('power')) aura(q.get('power') as PowerId, +(q.get('m') ?? 0.6));

(window as any).__game = {
  hero, ctx, state, view, st, aura, loco, hold, THREE,
  advance(sec: number, fps = 30) { for (let i = 0; i < Math.round(sec * fps); i++) step(1 / fps); },
  render() { placeCam(); st.render(); },
  cam(o: Partial<typeof view>) { Object.assign(view, o); },
};

if (!manual) {
  let last = performance.now();
  const loop = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (keys.has('KeyW')) { const sp = keys.has('ShiftLeft') ? 11 : 6; loco(sp > 8 ? 'sprint' : 'run', sp); hero.object.translateZ(-sp * dt); if (keys.has('KeyA')) hero.object.rotation.y += 2.5 * dt; if (keys.has('KeyD')) hero.object.rotation.y -= 2.5 * dt; (state as any).kb = true; }
    else if ((state as any).kb) { loco('idle'); (state as any).kb = false; }
    step(dt); placeCam(); st.render(); requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
