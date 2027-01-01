import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import type { Action, PowerId, Quality } from '@/contracts';
import { pack } from '../../src/powers/b/index';
import { loadChars, loadProps, makeCity, makeSky } from './scene';
import { assets } from '../../src/powers/b/fx/assets';
import { createSim } from './sim';
import { installTests } from './test';
import { installShowcase } from './showcase';
import * as effects from '../../src/powers/b/fx/effects';
import { GRAV } from '../../src/powers/b/gravity';

const q = new URLSearchParams(location.search);
const quality = (q.get('q') ?? 'high') as Quality, low = quality === 'low', manual = q.has('manual');
if (q.has('clean')) document.body.classList.add('clean');
const W = innerWidth, H = innerHeight;
const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: manual, powerPreference: 'high-performance' });
renderer.setSize(W, H); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.9;
renderer.shadowMap.enabled = !low; renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, W / H, 0.1, 6000);
const [{ sun, dir }, buildings] = await Promise.all([makeSky(renderer, scene, low), makeCity(scene, low), loadProps(), loadChars(), assets.load()]);
const sim = createSim(renderer, scene, camera, buildings, quality, pack);
sim.ctx.render.sunDirection.copy(dir); sim.ctx.render.uniforms.sunDir.value.copy(dir); sim.ctx.render.uniforms.sunColor.value.setRGB(1, 0.85, 0.7);

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: low ? 0 : +(q.get('msaa') ?? 4), depthTexture: new THREE.DepthTexture(W, H, THREE.UnsignedIntType) }));
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(W, H), 0.22, 0.5, 2.0));
const post = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uWave: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, uChroma: { value: 0 }, uFlash: { value: new THREE.Vector4() }, uTint: { value: new THREE.Vector4() }, uDesat: { value: 0 }, uAspect: { value: W / H } },
  vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: `uniform sampler2D tDiffuse; uniform vec4 uWave[4]; uniform float uChroma,uDesat,uAspect; uniform vec4 uFlash,uTint; varying vec2 vUv;
  void main(){ vec2 uv=vUv; float ca=uChroma*.006;
    for(int i=0;i<4;i++){ vec4 w=uWave[i]; if(w.w<=0.) continue; vec2 d=(uv-w.xy)*vec2(uAspect,1.); float r=length(d); float x=(r-w.z)/(.03+w.z*.25); float k=exp(-x*x)*w.w; uv-=normalize(d+1e-5)/vec2(uAspect,1.)*k*.012*x; ca+=k*.002; }
    vec2 c=uv-.5; vec3 col=vec3(texture2D(tDiffuse,uv+c*ca*2.).r,texture2D(tDiffuse,uv).g,texture2D(tDiffuse,uv-c*ca*2.).b);
    col=min(col,vec3(60.));
    float l=dot(col,vec3(.3,.59,.11)); col=mix(col,vec3(l),uDesat); col=mix(col,col*uTint.rgb*1.5+uTint.rgb*.03,uTint.a); col+=uFlash.rgb*uFlash.a;
    col*=1.-dot(c,c)*.45; col+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)*.004; gl_FragColor=vec4(col,1.); }`,
});
composer.addPass(post); composer.addPass(new OutputPass());

function render() {
  const s = sim.sfx, u = post.uniforms;
  sun.target.position.copy(sim.player.position); sun.position.copy(sim.player.position).addScaledVector(dir, 200);
  sun.intensity = 3.4 * (1 - s.weather * 0.75); scene.environmentIntensity = 1.0 * (1 - s.weather * 0.5);
  renderer.toneMappingExposure = 0.85 * (1 - s.weather * 0.35);
  for (let i = 0; i < 4; i++) {
    const w = s.waves[i], v = u.uWave.value[i] as THREE.Vector4;
    if (!w) { v.w = 0; continue; }
    const p = w.p.clone().project(camera), d = camera.position.distanceTo(w.p), k = w.t / w.d;
    v.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5, (k * w.r) / d / 1.15, p.z < 1 ? w.s * (1 - k) : 0);
  }
  u.uChroma.value = s.chroma; u.uDesat.value = s.desat;
  u.uFlash.value.set(s.flashC.r, s.flashC.g, s.flashC.b, s.flash); u.uTint.value.set(s.tintC.r, s.tintC.g, s.tintC.b, s.tint);
  composer.render();
}

// ---------- UI ----------
const ui = document.getElementById('ui')!, bar = document.getElementById('bar')!;
let cur: PowerId = (q.get('power') as PowerId) ?? pack.powers[0].id, pts = +(q.get('pts') ?? 40), stopPrev: (() => void) | null = null;
function arena(n = 8, hp = 3) {
  sim.clearMobs();
  for (let i = 0; i < n; i++) sim.spawn(i === 7 ? 'brute' : 'grunt', new THREE.Vector3(((i % 4) - 1.5) * 2.2 + (i > 3 ? 1 : 0), 0, -6 - Math.floor(i / 4) * 5 - (i % 2) * 1.5), { hp });
}
function apply() { stopPrev?.(); stopPrev = null; sim.reset(); sim.loadout([cur], pts, pts > 20 ? 50 : pts > 5 ? 20 : 3, ['energy', 'ice', 'lightning', 'earth', 'radiation', 'flight']); arena(); draw(); }
function draw() {
  const def = pack.powers.find((p) => p.id === cur)!;
  ui.innerHTML = `<b>Power pack B</b><select id="pw">${pack.powers.map((p) => `<option ${p.id === cur ? 'selected' : ''}>${p.id}</option>`).join('')}</select>
  <label>Talent points: <span id="pv">${pts}</span><input id="pt" type="range" min="0" max="40" value="${pts}"></label>
  <div style="opacity:.7">Click view to look. WASD, Space, Shift, Ctrl dodge, LMB melee, RMB/F grab+throw, 1-6, Q/E. H hides UI.</div>
  <button data-c="reset">Reset arena</button><button data-c="ai">Aggressive mobs</button><button data-c="prev">Toggle preview</button><h4>Abilities</h4>
  ${sim.ctx.powers.unlockedAbilities().map((a) => `<button data-a="${a.id}" title="${a.description}">${a.name}</button>`).join('')}
  <h4>Talents</h4>${def.branches.map((b) => `<div><b>${b.name}</b>${def.talents.filter((t) => t.branch === b.id).map((t) => `<div title="${t.description}" style="opacity:${sim.ctx.powers.rank(t.id) ? 1 : 0.4}">${t.capstone ? '★ ' : ''}${t.name}</div>`).join('')}</div>`).join('')}`;
  bar.innerHTML = ['LMB Melee', 'RMB Grab'].map((s) => `<div>${s}</div>`).join('') + sim.ctx.powers.slots().filter((s) => s.ability).map((s) => `<div>${s.ability!.icon}<b>${s.slot.replace('slot', '').replace('synergy1', 'Q').replace('synergy2', 'E')}</b> ${s.ability!.name}</div>`).join('');
}
function preview(id: PowerId | null) { stopPrev?.(); stopPrev = null; if (id) stopPrev = pack.powers.find((p) => p.id === id)!.preview!(sim.ctx, new THREE.Vector3(0, 0, 0)); }
ui.addEventListener('change', (e) => { const t = e.target as HTMLInputElement; if (t.id === 'pw') cur = t.value as PowerId; if (t.id === 'pt') pts = +t.value; apply(); });
ui.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button'); if (!b) return;
  if (b.dataset.a) { const id = b.dataset.a; sim.cast(id); setTimeout(() => sim.uncast(id), 2000); }
  if (b.dataset.c === 'reset') apply();
  if (b.dataset.c === 'ai') sim.ents.forEach((m) => (m.ai = true));
  if (b.dataset.c === 'prev') { if (stopPrev) apply(); else { sim.reset(); sim.loadout([], 0); preview(cur); } }
});
const keys: Record<string, Action> = { KeyW: 'forward', KeyS: 'back', KeyA: 'left', KeyD: 'right', ShiftLeft: 'sprint', Space: 'jump', KeyC: 'descend', ControlLeft: 'dodge', AltLeft: 'dodge', KeyF: 'interact', KeyQ: 'synergy1', KeyE: 'synergy2' };
for (let i = 1; i <= 6; i++) keys['Digit' + i] = ('slot' + i) as Action;
const slotAb = (a: Action) => sim.ctx.powers.slots().find((s) => s.slot === a)?.ability;
function act(a: Action, on: boolean) {
  if (on) sim.press(a); else sim.release(a);
  const m = sim.ctx.input, mv = sim.ctx.input.move;
  mv.x = +m.down('right') - +m.down('left'); mv.y = +m.down('forward') - +m.down('back');
  const ab = slotAb(a);
  if (ab) { on ? sim.cast(ab.id) : sim.uncast(ab.id); return; }
  if (!on) return;
  if (a === 'primary') sim.ctx.kit.perform('melee');
  if (a === 'secondary' || a === 'interact') sim.ctx.kit.perform('grabOrThrow');
  if (a === 'dodge') sim.ctx.kit.perform('dodge');
}
addEventListener('keydown', (e) => { if (e.code === 'KeyH') document.body.classList.toggle('clean'); const a = keys[e.code]; if (a && !e.repeat) { e.preventDefault(); act(a, true); } });
addEventListener('keyup', (e) => { const a = keys[e.code]; if (a) act(a, false); });
const cv = renderer.domElement;
cv.addEventListener('contextmenu', (e) => e.preventDefault());
cv.addEventListener('mousedown', (e) => { if (document.pointerLockElement !== cv) { cv.requestPointerLock?.(); return; } act(e.button === 2 ? 'secondary' : 'primary', true); });
addEventListener('mouseup', (e) => act(e.button === 2 ? 'secondary' : 'primary', false));
addEventListener('mousemove', (e) => { if (document.pointerLockElement === cv) { sim.camState.yaw -= e.movementX * 0.0025; sim.camState.pitch = Math.max(-1.3, Math.min(1.2, sim.camState.pitch - e.movementY * 0.0025)); } });

const caption = (t: string, sub = '') => { const c = document.getElementById('cap')!; c.style.display = t ? 'block' : 'none'; c.innerHTML = `<small>${sub}</small>${t}`; };
(window as any).__game = Object.assign(sim, { pack, render, arena, preview, caption, renderer, advance(sec: number, fps = 30) { for (let i = 0; i < Math.round(sec * fps); i++) sim.step(1 / fps); } });
installTests(sim, (window as any).__game); installShowcase(sim, (window as any).__game); (window as any).__fx = { ...effects, GRAV };
if (!manual) {
  apply();
  let last = performance.now();
  renderer.setAnimationLoop((now) => { sim.step(Math.max(0, (now - last) / 1000)); last = now; render(); });
}
