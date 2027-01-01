// Behaviour checks for the integration contract. Run with window.__game.checks().
import * as THREE from 'three';
import { CSM } from 'three/addons/csm/CSM.js';
import type { GameContext } from '@/contracts';
import { createCityLight } from '../../src/citylight';
import type { City } from './city';

export async function runChecks(base: GameContext, city: City) {
  const out: Record<string, boolean | string> = {};
  const ok = (k: string, v: boolean) => { out[k] = v; };
  const renderer = base.render.renderer;
  const make = (over: any = {}) => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.5, 5000);
    camera.position.set(700, 150, -300); camera.lookAt(400, 0, -500);
    const sun = new THREE.DirectionalLight(0xffffff, 3);
    sun.position.set(-1, 0.3, 0.2); sun.castShadow = true;
    scene.add(sun, new THREE.HemisphereLight());
    const h = new Map<string, Set<any>>();
    const on = (k: string, f: any) => { (h.get(k) ?? h.set(k, new Set()).get(k)!).add(f); return () => h.get(k)!.delete(f); };
    const emit = (k: string, e?: any) => h.get(k)?.forEach((f) => f(e));
    const ctx = { ...base, scene, camera, quality: 'low', params: new URLSearchParams(), events: { on, emit, onAny: on, emitAny: emit },
      render: { renderer, scene, timeOfDay: 16, sunDirection: sun.position.clone().normalize(), uniforms: base.render.uniforms }, ...over } as any;
    return { ctx, scene, camera, sun, emit, h };
  };
  const geo = new THREE.BoxGeometry(20, 20, 20);
  const mesh = (m: THREE.Material) => { const o = new THREE.Mesh(geo, m); o.position.set(500, 40, -430); o.receiveShadow = true; return o; };
  const rt = new THREE.WebGLRenderTarget(64, 64);
  const draw = (s: THREE.Scene, c: THREE.Camera) => { renderer.setRenderTarget(rt); renderer.render(s, c); renderer.setRenderTarget(null); };
  const patched = (m: THREE.Material) => m.customProgramCacheKey().includes('citylight');
  const failed = () => (renderer.info.programs as any[]).filter((p) => p.diagnostics?.runnable === false).length;

  {
    // Bounds wider than one window, so the near map has to follow the camera.
    const b = base.world.bounds;
    const t = make({ world: { ...base.world, bounds: { ...b, maxX: b.maxX + 4000 } } });
    let chained = 0;
    const a = new THREE.MeshStandardMaterial();
    const prev = (s: any) => { chained++; s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\n// mine'); };
    a.onBeforeCompile = prev; a.customProgramCacheKey = () => 'mine';
    const plain = new THREE.MeshStandardMaterial();
    const phys = new THREE.MeshPhysicalMaterial({ clearcoat: 1, sheen: 1 });
    const glass = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.5 });
    const fx = new THREE.MeshStandardMaterial({ name: 'vfx_core' });
    const skin = new THREE.MeshStandardMaterial();
    const opt = new THREE.MeshStandardMaterial(); opt.userData.noCityLight = true;
    const odd = new THREE.MeshStandardMaterial(); odd.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <lights_fragment_end>', THREE.ShaderChunk.lights_fragment_end); };
    const broken = new THREE.MeshStandardMaterial(); broken.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float clParams;'); };
    const inst = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial(), 2); inst.position.set(500, 40, -430);
    const sg = geo.clone(); const nv = sg.attributes.position.count;
    sg.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(nv * 4), 4));
    sg.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(nv * 4).fill(0.25), 4));
    const sk = new THREE.SkinnedMesh(sg, skin); sk.bind(new THREE.Skeleton([new THREE.Bone()])); sk.position.set(500, 40, -430); sk.frustumCulled = false;
    const deep = new THREE.Group();
    t.scene.add(mesh(a), mesh(plain), mesh(phys), mesh(glass), mesh(fx), mesh(opt), mesh(odd), inst, sk, deep);
    draw(t.scene, t.camera); // already compiled before the module arrives
    const before = failed();
    const m = await createCityLight(t.ctx);
    m.update!(0.016);
    ok('time-sliced start', (m.stats!() as any).job === 'initial');
    m.settle!();
    draw(t.scene, t.camera);
    ok('chains onBeforeCompile', chained >= 2 && patched(a));
    ok('extends cache key', a.customProgramCacheKey().startsWith('mine|'));
    ok('patches physical + instanced', patched(phys) && patched(inst.material as THREE.Material));
    ok('skips transparent, vfx, skinned, opt-out', ![glass, fx, skin, opt].some(patched));
    ok('no compile errors', failed() === before);
    const late = new THREE.MeshStandardMaterial(), late2 = new THREE.MeshStandardMaterial();
    t.scene.add(mesh(late)); deep.add(mesh(late2));
    for (let i = 0; i < 200; i++) m.update!(0.016);
    ok('late meshes', patched(late) && patched(late2));
    const swapped = () => {};
    plain.onBeforeCompile = swapped;
    for (let i = 0; i < 200; i++) m.update!(0.016);
    ok('re-chains replaced hook', patched(plain) && plain.onBeforeCompile !== swapped);
    // A hook that collides with our names must fall back to the original shader.
    const warn = console.error; console.error = () => {};
    t.scene.add(mesh(broken)); m.update!(0.016); draw(t.scene, t.camera); m.update!(0.016); draw(t.scene, t.camera);
    console.error = warn;
    ok('recovers from failed program', !patched(broken));
    const s0 = m.sunVisibility!({ x: 700, y: 600, z: -300 });
    ok('sun visibility in open air', s0 === 1);
    t.emit('world:destroyed', { kind: 'building', point: new THREE.Vector3(600, 0, -400), size: 30 });
    city.flatten(600, -400, 20);
    for (let i = 0; i < 40; i++) m.update!(0.016);
    ok('resamples after destruction', (m.stats!() as any).job === 'resample');
    m.settle!();
    t.camera.position.x -= 1500; m.update!(0.016);
    ok('follows camera', (m.stats!() as any).job === 'move');
    m.settle!();
    t.emit('citylight:config', { enabled: false }); m.settle!();
    ok('config event', m.uniforms!.clParams.value.w === 0);
    m.dispose!();
    ok('restores hooks', a.onBeforeCompile === prev && a.customProgramCacheKey() === 'mine' && !patched(phys));
    ok('unsubscribes', [...t.h.values()].every((s) => s.size === 0));
    draw(t.scene, t.camera);
  }
  {
    const t = make();
    t.scene.remove(t.sun);
    const csm = new CSM({ camera: t.camera, parent: t.scene, cascades: 3, maxFar: 300, shadowMapSize: 256, lightDirection: new THREE.Vector3(1, -0.3, -0.2).normalize() });
    const a = new THREE.MeshStandardMaterial(); csm.setupMaterial(a); t.scene.add(mesh(a));
    const before = failed();
    const m = await createCityLight(t.ctx); m.settle!(); csm.update(); draw(t.scene, t.camera);
    ok('works with CSM', patched(a) && failed() === before);
    m.dispose!(); csm.dispose();
  }
  {
    const t = make({ params: new URLSearchParams('citylightShafts=1') });
    t.ctx.render.sunDirection.negate();
    t.scene.add(mesh(new THREE.MeshStandardMaterial()));
    const m = await createCityLight(t.ctx); m.settle!(); draw(t.scene, t.camera);
    ok('inverted sun direction', (m.stats!() as any).sun[1] > 0);
    ok('shafts render', (m.stats!() as any).shafts !== 'off');
    m.dispose!();
    ok('removes overlay', !t.scene.getObjectByName('citylight-shafts'));
  }
  const vis = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  vis.needsUpdate = true;
  for (const flag of ['', 'citylightVertex=1']) {
    // Mirrors the world module's shared material, which hands its own canyon terms over through uExt.
    const t = make({ params: new URLSearchParams(flag) });
    const w = new THREE.MeshStandardMaterial();
    let seen = '';
    w.onBeforeCompile = (s) => {
      s.uniforms.uExt = { value: 1 };
      s.uniforms.tVis = { value: vis };
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uExt; uniform sampler2D tVis;')
        .replace('#include <map_fragment>', 'diffuseColor.rgb *= mix(texture(tVis, vec2(0.5)).r, 1.0, uExt);');
    };
    t.scene.add(mesh(w));
    const before = failed();
    const m = await createCityLight(t.ctx); m.settle!();
    const hook = w.onBeforeCompile;
    w.onBeforeCompile = (s, r) => { hook.call(w, s, r); seen = s.fragmentShader; };
    draw(t.scene, t.camera);
    const st = m.stats!() as any;
    ok(flag ? 'per-vertex fallback compiles' : 'world handover follows fade', failed() === before && seen.includes('(clParams.w * clParams.z)') && (st.perVertex > 0) === !!flag);
    m.dispose!();
  }
  {
    const info = { id: 42, footprint: [[580, -420], [620, -420], [620, -380], [580, -380]], baseY: 0, topY: 60, surface: 'concrete' };
    const t = make({ world: { ...base.world, buildings: { near: () => [info], at: () => info } } });
    const m: any = await createCityLight(t.ctx); m.settle!();
    t.emit('building:damaged', { id: 42, collapsed: true });
    ok('building:damaged targets footprint', m.dirty.length > 0 && m.dirty[0].x === 600);
    m.settle!();
    t.emit('building:restored', { id: 42 });
    ok('building:restored targets footprint', m.dirty.length > 0 && m.dirty[0].x === 600);
    m.dispose!();
  }
  {
    const warn = console.warn; console.warn = () => {};
    const t = make({ world: { ...base.world, floorHeight: () => { throw new Error('x'); } } });
    const m = await createCityLight(t.ctx); m.settle!();
    ok('fails safe on broken world', (m.stats!() as any).active === false);
    const n = await createCityLight({} as any);
    ok('fails safe on empty context', (n.stats!() as any).active === false);
    console.warn = warn;
  }
  rt.dispose(); vis.dispose();
  return out;
}
