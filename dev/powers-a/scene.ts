import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { ImpactInfo, RenderSystem, Vec3 } from '@/contracts';
import { textures } from '@/powers/a/fx/textures';
import { surfaceMat, tex } from '@/powers/a/fx/assets';

export interface Building { x: number; z: number; w: number; d: number; floors: number; hp: number[]; meshes: THREE.Mesh[]; alive: number; style: number; fall: number }
const FH = 7;
const ASSETS: Record<string, string> = import.meta.glob('./assets/*', { eager: true, query: '?url', import: 'default' });
export const assetUrl = (n: string) => ASSETS[`./assets/${n}`];

export async function loadModels(names: string[]) {
  const L = new GLTFLoader(); const out: Record<string, GLTF> = {};
  await Promise.all(names.map(async (n) => { out[n] = await L.loadAsync(assetUrl(n + '.glb')); }));
  return out;
}

const PANO = `
uniform sampler2D pano; uniform float panoRot;
vec3 panoAt(vec3 d){ float a=atan(d.z,d.x)+panoRot; vec2 uv=vec2(a/6.2831853+0.5, asin(clamp(d.y,-1.,1.))/3.14159265+0.5);
  return pow(textureLod(pano,uv,0.).rgb,vec3(2.2))*4.0; }`;

export async function makeStage(quality: string, withBlocks: boolean) {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  renderer.setPixelRatio(1); renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.25;
  renderer.shadowMap.enabled = quality !== 'low'; renderer.shadowMap.type = THREE.PCFShadowMap;
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 6000);

  const [hdr, bg] = await Promise.all([new HDRLoader().loadAsync(assetUrl('sky.hdr')), new THREE.TextureLoader().loadAsync(assetUrl('sky_bg.jpg'))]);
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  bg.wrapS = THREE.RepeatWrapping; bg.generateMipmaps = false; bg.minFilter = THREE.LinearFilter;
  // Sun sits at u=0.6, 20 degrees up in the panorama. Rotate so it rakes across the default view.
  const rot = -0.6, phi = (0.6 - 0.5) * Math.PI * 2 - rot, th = (0.5 - 199 / 512) * Math.PI;
  const dir = new THREE.Vector3(Math.cos(phi) * Math.cos(th), Math.sin(th), Math.sin(phi) * Math.cos(th));
  scene.environment = new THREE.PMREMGenerator(renderer).fromEquirectangular(hdr).texture;
  scene.environmentRotation.y = rot; scene.environmentIntensity = 1.6;
  const pu = { pano: { value: bg }, panoRot: { value: rot } };
  const dome = new THREE.Mesh(new THREE.SphereGeometry(3000, 48, 24), new THREE.ShaderMaterial({ uniforms: pu, side: THREE.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 vD; void main(){ vD=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: PANO + 'varying vec3 vD; void main(){ gl_FragColor=vec4(panoAt(normalize(vD)),1.);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}' }));
  dome.renderOrder = -10; dome.frustumCulled = false; scene.add(dome);
  const hz = new THREE.Color(0.5, 0.55, 0.6);

  const sun = new THREE.DirectionalLight(0xffe2c4, 4.2); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -35, right: 35, top: 35, bottom: -35, near: 1, far: 400 }); sun.shadow.normalBias = 0.03; sun.shadow.bias = -0.0003;
  scene.add(sun, sun.target);

  const gm = new THREE.MeshStandardMaterial({ map: tex('asphalt_diff.jpg', true), normalMap: tex('asphalt_nor.jpg'), roughnessMap: tex('asphalt_rough.jpg'), roughness: 1, transparent: true });
  gm.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, pu, { macro: { value: textures().noise } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=(modelMatrix*vec4(position,1.)).xyz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; uniform sampler2D macro;' + PANO)
      .replace('#include <map_fragment>', `
        vec2 w=vW.xz; vec4 n1=texture2D(macro,w*0.021), n2=texture2D(macro,w*0.09+0.3);
        vec3 a=texture2D(map,w*0.3).rgb; vec3 b=texture2D(map,mat2(0.8,0.6,-0.6,0.8)*w*0.19+0.5).rgb;
        vec3 avg=textureLod(map,w*0.3,7.).rgb; float far=smoothstep(15.,60.,length(vW-cameraPosition));
        vec3 c=mix(mix(a,b,smoothstep(0.4,0.65,n2.r)*0.5),avg,far*0.75)*(0.94+0.12*n1.r);
        float lane=abs(w.x+3.); float dash=step(0.45,fract(w.y/8.));
        float wear=smoothstep(0.25,0.6,texture2D(macro,w*1.3).g*0.7+texture2D(macro,w*0.2).r*0.5);
        float paint=smoothstep(0.08,0.065,lane)*dash*wear;
        c=mix(c,vec3(0.5,0.49,0.45),paint*0.8);
        diffuseColor.rgb*=c*0.8;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(0.7+0.3*texture2D(roughnessMap,vW.xz*0.3).g*(0.8+0.3*n1.g),0.6,1.);')
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace('texture2D( normalMap, vNormalMapUv )', 'vec4(mix(texture2D( normalMap, vW.xz*0.3 ).rgb,vec3(0.5,0.5,1.),far*0.7),1.)'))
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
        float dist=length(vW.xz-cameraPosition.xz);
        gl_FragColor.a=1.-smoothstep(28.,75.,dist+(n1.r-0.5)*20.);`);
  };
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), gm);
  ground.receiveShadow = true; ground.renderOrder = -5; scene.add(ground);

  const buildings: Building[] = [];
  if (withBlocks) {
    const cm = surfaceMat('concrete', 0xa09a92);
    for (const [x, z, f] of [[-45, -50, 3], [45, -55, 4], [-50, 30, 2], [50, 40, 3], [0, -90, 5]] as const) {
      const bd: Building = { x, z, w: 16, d: 16, floors: f, hp: [], meshes: [], alive: f, style: 0, fall: 0 };
      for (let i = 0; i < f; i++) {
        const g = new THREE.BoxGeometry(16, FH - 0.1, 16); const uv = g.attributes.uv; for (let q = 0; q < uv.count; q++) uv.setXY(q, uv.getX(q) * 4, uv.getY(q) * 2);
        const m = new THREE.Mesh(g, cm); m.position.set(x, i * FH + FH / 2, z); m.castShadow = m.receiveShadow = true; scene.add(m); bd.meshes.push(m); bd.hp.push(60);
      }
      buildings.push(bd);
    }
  }

  // collision
  const inside = (b: Building, x: number, z: number, m = 0) => Math.abs(x - b.x) < b.w / 2 + m && Math.abs(z - b.z) < b.d / 2 + m;
  const floorHeight = (x: number, z: number, y = 1e9) => { for (const b of buildings) if (b.alive && inside(b, x, z)) { const h = b.alive * FH; if (h <= y) return h; } return 0; };
  const collide = (p: Vec3, rad: number, h: number, out?: Vec3) => {
    let hit = false;
    for (const b of buildings) {
      if (!b.alive || p.y >= b.alive * FH - 0.6 || !inside(b, p.x, p.z, rad)) continue;
      const dx = b.w / 2 + rad - Math.abs(p.x - b.x), dz = b.d / 2 + rad - Math.abs(p.z - b.z);
      if (dx < dz) { const s = Math.sign(p.x - b.x) || 1; p.x += s * dx; out?.set(s, 0, 0); } else { const s = Math.sign(p.z - b.z) || 1; p.z += s * dz; out?.set(0, 0, s); }
      hit = true;
    }
    void h; return hit;
  };
  const ray = new THREE.Ray(), box = new THREE.Box3(), tmp = new THREE.Vector3();
  const raycast = (o: Vec3, d: Vec3, max: number) => {
    ray.set(o, d); let best = max, n: THREE.Vector3 | null = null, surf: 'concrete' | 'asphalt' = 'concrete';
    if (d.y < -1e-4) { const t = -o.y / d.y; if (t >= 0 && t < best) { best = t; n = new THREE.Vector3(0, 1, 0); surf = 'asphalt'; } }
    for (const b of buildings) {
      if (!b.alive) continue;
      box.min.set(b.x - b.w / 2, 0, b.z - b.d / 2); box.max.set(b.x + b.w / 2, b.alive * FH, b.z + b.d / 2);
      if (box.containsPoint(o)) continue;
      if (ray.intersectBox(box, tmp)) {
        const t = tmp.distanceTo(o);
        if (t < best) { best = t; surf = 'concrete'; const e = 0.01; n = Math.abs(tmp.y - box.max.y) < e ? new THREE.Vector3(0, 1, 0) : Math.abs(Math.abs(tmp.x - b.x) - b.w / 2) < e ? new THREE.Vector3(Math.sign(tmp.x - b.x), 0, 0) : new THREE.Vector3(0, 0, Math.sign(tmp.z - b.z)); }
      }
    }
    return n ? { point: o.clone().addScaledVector(d, best), normal: n, dist: best, surface: surf } : null;
  };
  const rubble: THREE.Mesh[] = [];
  const falling: { m: THREE.Mesh; v: number; b: Building }[] = [];
  let onBreak: (p: Vec3, size: number) => void = () => {};
  const impact = (i: ImpactInfo) => {
    for (const b of buildings) {
      if (!b.alive) continue;
      box.min.set(b.x - b.w / 2, 0, b.z - b.d / 2); box.max.set(b.x + b.w / 2, b.alive * FH, b.z + b.d / 2);
      box.clampPoint(i.point, tmp); if (tmp.distanceTo(i.point) > i.radius) continue;
      const f = Math.min(b.alive - 1, Math.max(0, Math.floor(tmp.y / FH)));
      b.hp[f] -= i.power * (i.power >= 80 ? 3 : 1.2);
      if (b.hp[f] <= 0) {
        for (let q = f; q < b.alive; q++) { falling.push({ m: b.meshes[q], v: 0, b }); onBreak(b.meshes[q].position.clone(), b.w); }
        b.alive = f;
        const pile = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), surfaceMat('rubble', 0x999088));
        pile.scale.set(b.w * 0.6, 3, b.d * 0.6); pile.position.set(b.x, f * FH, b.z); pile.receiveShadow = true; scene.add(pile); rubble.push(pile);
      }
    }
  };
  const reset = () => {
    for (const b of buildings) { b.alive = b.floors; b.meshes.forEach((m, f) => { b.hp[f] = 60; m.visible = true; m.position.set(b.x, f * FH + FH / 2, b.z); m.rotation.set(0, 0, 0); }); }
    falling.length = 0; for (const m of rubble) scene.remove(m); rubble.length = 0;
  };

  // lights pool
  const lights = Array.from({ length: quality === 'low' ? 2 : 4 }, () => { const l = new THREE.PointLight(0xffffff, 0, 10, 1.5); scene.add(l); return { l, t: 0, d: 0, i: 0, h: { position: l.position, intensity: 0, release() {} } }; });
  let li = 0;
  const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: quality === 'low' ? 0 : 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.18, 0.5, 2.5));
  composer.addPass(new OutputPass());
  const post = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uFlash: { value: new THREE.Vector4() }, uTint: { value: new THREE.Vector4() }, uWave: { value: new THREE.Vector4() }, uWaveA: { value: 0 }, uChroma: { value: 0 }, uSpeed: { value: 0 }, uDesat: { value: 0 }, uTime: { value: 0 }, uAsp: { value: innerWidth / innerHeight } },
    vertexShader: 'varying vec2 vUv; void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `uniform sampler2D tDiffuse; uniform vec4 uFlash,uTint,uWave; uniform float uWaveA,uChroma,uSpeed,uDesat,uTime,uAsp; varying vec2 vUv;
    void main(){ vec2 uv=vUv; vec2 c=uv-0.5;
      if(uWaveA>0.){ vec2 d=(uv-uWave.xy)*vec2(uAsp,1.); float r=length(d); float x=(r-uWave.z)*14.; uv-=normalize(d+1e-5)*exp(-x*x)*uWaveA*0.02; }
      float ca=uChroma*0.004+0.0012; vec3 col=vec3(texture2D(tDiffuse,uv+c*ca).r,texture2D(tDiffuse,uv).g,texture2D(tDiffuse,uv-c*ca).b);
      if(uSpeed>0.){ vec3 acc=col; for(int i=1;i<6;i++) acc+=texture2D(tDiffuse,uv-c*float(i)*0.008*uSpeed*smoothstep(0.1,0.6,length(c))).rgb; col=acc/6.; }
      float l=dot(col,vec3(.299,.587,.114)); col=mix(vec3(l),col,0.92-uDesat*0.9); col=mix(col,col*uTint.rgb*1.4+uTint.rgb*0.05,uTint.a); col+=uFlash.rgb*uFlash.a;
      col=mix(col,col*col*(3.-2.*col),0.25);
      col*=1.-dot(c,c)*0.5;
      col+=(fract(sin(dot(uv*vec2(12.9898,78.233)+fract(uTime),vec2(1.,1.3))*43.7)*43758.5)-0.5)*0.018;
      gl_FragColor=vec4(col,1.); }`,
  });
  composer.addPass(post);
  const U = post.uniforms;
  const st = { flash: 0, flashD: 1, flashS: 0, tint: 0, tintD: 1, tintS: 0, wave: 0, waveD: 1, waveS: 0, waveP: new THREE.Vector3(), waveR: 10, chroma: 0, desat: 0, desatT: 0, stop: 0, stopS: 0.05, slow: 0, slowS: 1 };
  const col = new THREE.Color();
  const render: RenderSystem = {
    renderer, scene, timeOfDay: 17.5, setTimeOfDay() {}, sunDirection: dir, setWeather() {},
    uniforms: { time: { value: 0 }, night: { value: 0 }, fogColor: { value: hz }, sunDir: { value: dir }, sunColor: { value: new THREE.Color(0xffe2c4) } },
    light(p, c, i, range, d) {
      const s = lights[li++ % lights.length]; s.l.color.set(c); s.l.position.copy(p); s.l.distance = range; i = Math.min(i, 60) * 0.5; s.i = i; s.t = 0; s.d = d; s.l.intensity = i;
      s.h = { position: s.l.position, intensity: i, release() { s.d = 0; s.l.intensity = 0; } }; return s.h;
    },
    fx: {
      flash(c, s, d) { col.set(c); U.uFlash.value.set(col.r, col.g, col.b, 0); st.flash = st.flashD = d; st.flashS = s * 0.6; },
      tint(c, s, d) { col.set(c); U.uTint.value.set(col.r, col.g, col.b, 0); st.tint = st.tintD = d; st.tintS = s; },
      shockwave(p, s, d, r = 10) { st.waveP.copy(p); st.wave = st.waveD = d; st.waveS = s; st.waveR = r; },
      chromatic(s) { st.chroma = Math.max(st.chroma, s); }, speedLines(s) { U.uSpeed.value = s; },
      desaturate(a, d) { st.desat = a; st.desatT = d; }, hitStop(d, s = 0.05) { st.stop = d; st.stopS = s; }, slowMo(s, d) { st.slow = d; st.slowS = s; },
    },
  };
  const timeScale = (dt: number) => { if (st.stop > 0) { st.stop -= dt; return st.stopS; } if (st.slow > 0) { st.slow -= dt; return st.slowS; } return 1; };
  const update = (dt: number, focus: Vec3) => {
    U.uTime.value += dt; render.uniforms.time.value += dt;
    st.flash -= dt; U.uFlash.value.w = Math.max(0, st.flash / st.flashD) * st.flashS;
    st.tint -= dt; U.uTint.value.w = Math.max(0, Math.min(1, (st.tint / st.tintD) * 2)) * st.tintS;
    st.wave -= dt; const wu = 1 - Math.max(0, st.wave) / st.waveD; tmp.copy(st.waveP).project(camera);
    const dist = camera.position.distanceTo(st.waveP);
    U.uWave.value.set(tmp.x * 0.5 + 0.5, tmp.y * 0.5 + 0.5, wu * Math.min(1.2, (st.waveR / Math.max(dist, 1)) * 1.2), 0); U.uWaveA.value = st.wave > 0 && tmp.z < 1 ? st.waveS * (1 - wu) : 0;
    st.chroma = Math.max(0, st.chroma - dt * 2); st.desatT -= dt; U.uDesat.value += ((st.desatT > 0 ? st.desat : 0) - U.uDesat.value) * Math.min(1, dt * 8);
    for (const s of lights) { if (s.d <= 0) continue; s.t += dt; if (s.d === Infinity) { s.l.intensity = s.h.intensity; continue; } const k = 1 - s.t / s.d; s.l.intensity = Math.max(0, k) * s.i; if (k <= 0) s.d = 0; }
    for (let i = falling.length - 1; i >= 0; i--) { const f = falling[i]; f.v += 25 * dt; f.m.position.y -= f.v * dt; f.m.rotation.z += dt * 0.15; f.m.position.x = f.b.x + (Math.random() - 0.5) * 0.4; if (f.m.position.y < -FH) { f.m.visible = false; falling.splice(i, 1); } }
    dome.position.copy(camera.position); ground.position.set(Math.round(camera.position.x / 10) * 10, 0, Math.round(camera.position.z / 10) * 10);
    sun.target.position.copy(focus); sun.position.copy(focus).addScaledVector(dir, 200);
  };
  const draw = () => (quality === 'low' ? renderer.render(scene, camera) : composer.render());
  return { renderer, scene, camera, render, floorHeight, collide, raycast, impact, reset, update, draw, timeScale, buildings, setOnBreak: (f: typeof onBreak) => (onBreak = f) };
}

// ---------- models ----------
const std = (color: number, o: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.6, ...o });
function part(g: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D, s?: [number, number, number]) {
  const me = new THREE.Mesh(g, m); me.position.set(x, y, z); if (s) me.scale.set(...s); me.castShadow = true; parent.add(me); return me;
}
const cap = (r: number, l: number) => new THREE.CapsuleGeometry(r, l, 4, 10);
const ball = new THREE.SphereGeometry(1, 16, 12);

export function makeRig(kind: 'hero' | 'brute') {
  const hero = kind === 'hero';
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const suit = hero ? std(0x1c2c4c, { roughness: 0.45, metalness: 0.2 }) : std(0x6a5048, { roughness: 0.95 });
  const trim = hero ? std(0x8a8f99, { roughness: 0.35, metalness: 0.6 }) : std(0x2a2420, { roughness: 0.7, flatShading: true });
  const glow = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: hero ? 0x66ccff : 0x55ff33, emissiveIntensity: hero ? 2 : 2.2 });
  const W = hero ? 1 : 1.5;
  const hips = new THREE.Group(); hips.position.y = 0.95; body.add(hips);
  part(ball, suit, 0, 0, 0, hips, [0.17 * W, 0.13, 0.12 * W]);
  const torso = new THREE.Group(); hips.add(torso);
  const prof = [[0.13, 0], [0.15, 0.1], [0.16, 0.2], [0.21, 0.36], [0.22, 0.44], [0.16, 0.52], [0.06, 0.56]].map(([a, b]) => new THREE.Vector2(a * W, b));
  part(new THREE.LatheGeometry(prof, 16), suit, 0, 0, 0, torso, [1, 1, 0.68]);
  part(ball, trim, 0, 0.38, -0.06 * W, torso, [0.19 * W, 0.13, 0.11 * W]);
  part(new THREE.OctahedronGeometry(0.05), glow, 0, 0.38, -0.17 * W - (hero ? 0 : 0.02), torso, hero ? [1, 1.2, 0.5] : [1.6, 1.6, 1]);
  part(new THREE.CylinderGeometry(0.155 * W, 0.16 * W, 0.06, 16), trim, 0, 0.06, 0, torso, [1, 1, 0.72]);
  const head = new THREE.Group(); head.position.y = 0.56; torso.add(head);
  part(cap(0.05, 0.06), suit, 0, 0.03, 0, head);
  part(ball, hero ? std(0xc89878) : suit, 0, 0.15, 0, head, hero ? [0.1, 0.125, 0.115] : [0.14, 0.14, 0.16]);
  if (hero) { part(new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, 1.7), std(0x1a1410), 0, 0.17, 0.012, head, [0.108, 0.125, 0.122]); part(ball, trim, 0, 0.165, -0.06, head, [0.1, 0.03, 0.065]); }
  else for (const s of [-1, 1]) { part(ball, glow, s * 0.06, 0.17, -0.14, head, [0.03, 0.02, 0.02]); part(new THREE.ConeGeometry(0.04, 0.25, 6), trim, s * 0.1, 0.3, 0, head).rotation.z = -s * 0.5; }
  const limb = (par: THREE.Object3D, x: number, y: number, r1: number, l1: number, r2: number, l2: number) => {
    const a = new THREE.Group(); a.position.set(x, y, 0); par.add(a); part(cap(r1, l1 - r1), suit, 0, -l1 / 2, 0, a);
    const b = new THREE.Group(); b.position.y = -l1; a.add(b); part(cap(r2, l2 - r2), hero ? trim : suit, 0, -l2 / 2, 0, b);
    const e = new THREE.Group(); e.position.y = -l2; b.add(e); return { a, b, e };
  };
  const mk = (s: number) => {
    const arm = limb(torso, s * 0.25 * W, 0.46, 0.06 * W, 0.29, 0.05 * W, 0.27);
    part(ball, trim, 0, 0, 0, arm.a, [0.085 * W, 0.08 * W, 0.09 * W]); part(ball, suit, 0, -0.03, 0, arm.e, [0.055 * W, 0.065 * W, 0.055 * W]);
    const leg = limb(hips, s * 0.1 * W, -0.03, 0.085 * W, 0.44, 0.065 * W, 0.42);
    part(ball, trim, 0, -0.02, -0.05, leg.e, [0.065 * W, 0.055, 0.13]);
    if (!hero) part(new THREE.ConeGeometry(0.06, 0.3, 5), glow, s * 0.05, 0.15, 0, arm.a).rotation.z = -s * 0.6;
    return { arm, leg };
  };
  const L = mk(-1), R = mk(1);
  let cape: THREE.Mesh | null = null;
  if (hero) {
    const g = new THREE.PlaneGeometry(0.6, 1.15, 6, 10).translate(0, -0.575, 0);
    cape = part(g, std(0x7a1814, { side: THREE.DoubleSide, roughness: 0.8 }), 0, 0.5, 0.13, torso);
  } else for (let i = 0; i < 4; i++) part(new THREE.ConeGeometry(0.05, 0.3, 5), glow, 0, 0.15 + i * 0.12, 0.15, torso).rotation.x = 1.1;
  const chest = new THREE.Group(); chest.position.set(0, 0.35, -0.1); torso.add(chest);
  const back = new THREE.Group(); back.position.set(0, 0.4, 0.15); torso.add(back);
  return { root, body, hips, torso, head, L, R, cape, glow, suit, chest, back, phase: Math.random() * 6 };
}
export type Rig = ReturnType<typeof makeRig>;

export function animateRig(r: Rig, dt: number, loco: string, speed: number, act: string, actT: number) {
  r.phase += dt * (loco === 'idle' ? 2 : Math.min(22, 4 + speed * 0.9));
  const s = Math.sin(r.phase), k = Math.min(1, dt * 18);
  const T: [THREE.Object3D, number, number, number][] = [];
  const set = (o: THREE.Object3D, x: number, y = 0, z = 0) => T.push([o, x, y, z]);
  let lean = 0, drop = 0, pitch = 0, twist = 0;
  let la = [0.05, 0.15, -0.12], ra = [0.05, 0.15, 0.12], ll = [0, 0], rl = [0, 0];
  if (['run', 'sprint', 'walk', 'dash'].includes(loco)) {
    const a = loco === 'walk' ? 0.5 : 1; lean = loco === 'walk' ? -0.05 : -0.3;
    ll = [s * a, -Math.max(0, -Math.cos(r.phase)) * 1.4 * a - 0.2]; rl = [-s * a, -Math.max(0, Math.cos(r.phase)) * 1.4 * a - 0.2];
    la = [-s * a, 1.3, -0.1]; ra = [s * a, 1.3, 0.1]; drop = Math.abs(s) * 0.05;
  } else if (loco === 'fly' || loco === 'flyFast') {
    pitch = loco === 'flyFast' ? -1.45 : -1.2; ra = [3.0, 0, 0.1]; la = loco === 'flyFast' ? [3.0, 0, -0.1] : [-0.1, 0.1, -0.25]; ll = [0.05 + s * 0.05, -0.1]; rl = [-0.05, -0.3];
  } else if (loco === 'hover') { ll = [0.25, -0.5]; rl = [-0.05, -0.15]; la = [0, 0.3, -0.35]; ra = [0, 0.3, 0.35]; drop = s * 0.05; }
  else if (loco === 'jump' || loco === 'fall') { ll = [0.9, -1.3]; rl = [-0.2, -0.4]; la = [0.3, 0.5, -0.6]; ra = loco === 'jump' ? [2.6, 0.2, 0.2] : [0.3, 0.5, 0.6]; }
  else if (loco === 'land' || loco === 'landHard') { drop = -0.35; lean = -0.5; ll = [1.3, -1.6]; rl = [0.1, -1.5]; ra = [0.6, 0.1, 0.2]; la = [-0.4, 0.3, -0.7]; }
  else { la[2] = -0.12 - s * 0.02; ra[2] = 0.12 + s * 0.02; }
  const e = Math.sin(Math.min(1, actT) * Math.PI);
  switch (act) {
    case 'punch': ra = [1.6, 0.05, 0]; la = [0.6, 1.8, -0.2]; twist = 0.6 * e; lean = -0.2; break;
    case 'punchAlt': la = [1.6, 0.05, 0]; ra = [0.6, 1.8, 0.2]; twist = -0.6 * e; lean = -0.2; break;
    case 'uppercut': ra = [1 + actT * 2, 0.6, 0]; twist = 0.4; break;
    case 'kick': case 'kickSpin': rl = [1.7 * Math.min(1, e * 1.5), -0.1]; lean = 0.3; la = [0.5, 1, -0.8]; if (act === 'kickSpin') twist = actT * 6.28; break;
    case 'landHard': drop = -0.4; lean = -0.6; ll = [1.4, -1.7]; rl = [0.1, -1.6]; ra = [0.7, 0.1, 0.15]; la = [-0.5, 0.3, -0.8]; break;
    case 'slam': case 'stomp': case 'castGround': { const up = act === 'stomp' && actT < 0.25; ra = [up ? 3 : 0.9, 0.1, 0.2]; la = [up ? 3 : 0.9, 0.1, -0.2]; if (!up) { drop = -0.35; lean = -0.6; ll = [1.3, -1.6]; rl = [0.2, -1.5]; } break; }
    case 'clap': la = [1.5, 0.1, 0.5 - (1 - Math.min(1, actT * 3)) * 1.5]; ra = [1.5, 0.1, -0.5 + (1 - Math.min(1, actT * 3)) * 1.5]; break;
    case 'castOne': case 'throw': ra = [act === 'throw' ? 3 - actT * 2 : 1.6, 0.1, 0.1]; twist = 0.4 * e; break;
    case 'castTwo': case 'castForward': case 'beam': case 'channel': la = [1.55, 0.1, 0.15]; ra = [1.55, 0.1, -0.15]; break;
    case 'castUp': case 'lift': case 'carry': la = [2.9, 0.2, -0.3]; ra = [2.9, 0.2, 0.3]; break;
    case 'roar': case 'powerUp': la = [-0.2, 0.6, -1.0]; ra = [-0.2, 0.6, 1.0]; lean = 0.25; break;
  }
  set(r.L.arm.a, la[0], 0, la[2]); set(r.L.arm.b, la[1]); set(r.R.arm.a, ra[0], 0, ra[2]); set(r.R.arm.b, ra[1]);
  set(r.L.leg.a, ll[0]); set(r.L.leg.b, ll[1]); set(r.R.leg.a, rl[0]); set(r.R.leg.b, rl[1]);
  set(r.torso, lean, twist); set(r.hips, pitch); set(r.head, -pitch * 0.7 - lean * 0.5);
  for (const [o, x, y, z] of T) { o.rotation.x += (x - o.rotation.x) * k; o.rotation.y += (y - o.rotation.y) * (act === 'kickSpin' ? 1 : k); o.rotation.z += (z - o.rotation.z) * k; }
  r.hips.position.y += (0.95 + drop - r.hips.position.y) * k;
  if (r.cape) {
    const p = r.cape.geometry.attributes.position, flow = Math.min(1, speed / 25);
    for (let i = 0; i < p.count; i++) {
      const cx = (i % 7) / 6 - 0.5, cy = Math.floor(i / 7) / 10;
      p.setXYZ(i, cx * (0.45 + cy * 0.5), -cy * 1.15 * (1 - flow * 0.3), 0.03 + cy * (0.15 + flow * 0.5) * (pitch < -0.5 ? 0.2 : 1) + Math.sin(r.phase * 1.3 - cy * 6 + cx * 3) * 0.06 * cy * (0.5 + flow * 2) + Math.abs(cx) * -0.1);
    }
    p.needsUpdate = true; r.cape.geometry.computeVertexNormals();
  }
}

