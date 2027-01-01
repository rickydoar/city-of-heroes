import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { GroundedSkybox } from 'three/addons/objects/GroundedSkybox.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import type { Entity, HeroSocket, Prop, Quality, SurfaceKind, Vec3 } from '@/contracts';
import { BUILDINGS, type HeroRig, type Stub, type Visuals } from './stub';
import hdrUrl from './assets/venice_sunset_2k.hdr?url';
import diffUrl from './assets/asphalt_diff.jpg?url';
import norUrl from './assets/asphalt_nor.jpg?url';
import roughUrl from './assets/asphalt_rough.jpg?url';
import duskUrl from './assets/overcast_soil_puresky_2k.hdr?url';
import crateUrl from './assets/crate.glb?url';
import barrelUrl from './assets/barrel.glb?url';
import barrierUrl from './assets/barrier.glb?url';

// soldier.glb is optional in the checkout (Mixamo terms); fall back to the upstream copy.
const localSoldier = import.meta.glob<string>('./assets/soldier.glb', { query: '?url', import: 'default', eager: true });
const soldierUrl = Object.values(localSoldier)[0] ?? 'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/Soldier.glb';

const rr = (a: number, b: number) => a + Math.random() * (b - a);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// ---------- screen fx ----------
const FxShader = {
  uniforms: {
    tDiffuse: { value: null }, uTime: { value: 0 }, uAspect: { value: 1 }, uFlash: { value: new THREE.Vector4() }, uTint: { value: new THREE.Vector4() },
    uDesat: { value: 0 }, uChroma: { value: 0 }, uSpeed: { value: 0 }, uWave: { value: new THREE.Vector4(0.5, 0.5, 0, 0) }, uWaveW: { value: 0.15 }, uContrast: { value: 0 },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime,uAspect,uDesat,uChroma,uSpeed,uWaveW,uContrast; uniform vec4 uFlash,uTint,uWave; varying vec2 vUv;
    float h(float n){return fract(sin(n*127.1)*43758.5453);}
    void main(){
      vec2 uv=vUv; vec2 asp=vec2(uAspect,1.);
      if(uWave.w>0.){ vec2 d=(uv-uWave.xy)*asp; float r=length(d); float k=(r-uWave.z)/uWaveW;
        float ring=exp(-k*k*2.)*uWave.w; uv-=normalize(d+1e-5)/asp*sin(k*3.)*ring*0.012; }
      vec2 c=uv-0.5; float ca=uChroma*0.012;
      vec3 col=vec3(texture2D(tDiffuse,uv+c*ca*2.).r,texture2D(tDiffuse,uv).g,texture2D(tDiffuse,uv-c*ca*2.).b);
      float l=dot(col,vec3(.299,.587,.114));
      col=mix(col,vec3(l),uDesat);
      col=mix(col,col*uTint.rgb*1.6+uTint.rgb*0.08,uTint.a);
      if(uSpeed>0.){ vec2 d=c*asp; float a=atan(d.y,d.x)*40.; float i=floor(a); float r=length(d);
        float s=step(0.72,h(i+floor(uTime*18.)*7.))*smoothstep(0.5,0.1,abs(fract(a)-0.5));
        col+=vec3(1.)*s*smoothstep(0.35,0.9,r)*uSpeed*0.5; }
      col=mix(col,uFlash.rgb,uFlash.a);
      col=mix(col,col*col*(3.-2.*col),uContrast);
      col*=1.-0.22*smoothstep(0.4,1.0,length(c*vec2(1.,0.85)));
      gl_FragColor=vec4(col,1.);
    }`,
};



function canvasTex(n: number, f: (x: number, y: number) => number[]) {
  const c = document.createElement('canvas'); c.width = c.height = n;
  const g = c.getContext('2d')!, img = g.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) img.data.set(f(x / n, y / n), (y * n + x) * 4);
  g.putImageData(img, 0, 0);
  return new THREE.CanvasTexture(c);
}
const hash = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
function vnoise(x: number, y: number, per = 256) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const h = (a: number, b: number) => hash(((a % per) + per) % per, ((b % per) + per) % per);
  return (h(xi, yi) * (1 - u) + h(xi + 1, yi) * u) * (1 - v) + (h(xi, yi + 1) * (1 - u) + h(xi + 1, yi + 1) * u) * v;
}
const fbm = (x: number, y: number, p = 8) => { let s = 0, a = 0.5, f = p; for (let i = 0; i < 5; i++) { s += a * vnoise(x * f, y * f, f); f *= 2; a *= 0.5; } return s; };

/** Average linear colour of an image. */
function avgColor(img: CanvasImageSource) {
  const c = document.createElement('canvas'); c.width = c.height = 16;
  const g = c.getContext('2d')!; g.drawImage(img, 0, 0, 16, 16);
  const d = g.getImageData(0, 0, 16, 16).data, out = new THREE.Color(0, 0, 0), t = new THREE.Color();
  for (let i = 0; i < d.length; i += 4) out.add(t.setRGB(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, THREE.SRGBColorSpace));
  return out.multiplyScalar(1 / 256);
}

interface Char { root: THREE.Group; model: THREE.Object3D; mixer: THREE.AnimationMixer; acts: Record<string, THREE.AnimationAction>; cur: string; mats: THREE.MeshStandardMaterial[]; bone(n: string): THREE.Object3D }

export async function createScene(container: HTMLElement, quality: Quality, preserve = false) {
  const day = new URLSearchParams(location.search).get('mood') === 'day';
  const q = { low: 0, medium: 1, high: 2, ultra: 2 }[quality] ?? 1;
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: preserve });
  renderer.setPixelRatio(Math.min(devicePixelRatio, [0.75, 1, 1.5][q]));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.85;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  container.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 3000);

  const tl = new THREE.TextureLoader(), gl = new GLTFLoader();
  const hl = new HDRLoader(); hl.setDataType(THREE.FloatType);
  const [hdr, diff, nor, rough, soldier, crate, barrel, barrier] = await Promise.all([
    hl.loadAsync(day ? hdrUrl : duskUrl), tl.loadAsync(diffUrl), tl.loadAsync(norUrl), tl.loadAsync(roughUrl),
    gl.loadAsync(soldierUrl), gl.loadAsync(crateUrl), gl.loadAsync(barrelUrl), gl.loadAsync(barrierUrl),
  ]);

  // ---------- HDRI analysis ----------
  const { width: W, height: H, data } = hdr.image as unknown as { width: number; height: number; data: Float32Array };
  const dirOf = (u: number, v: number) => { const a = (u - 0.5) * Math.PI * 2, e = (0.5 - v) * Math.PI; return V(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)); };
  let best = 0, bx = 0, by = 0;
  const skyAvg = new THREE.Color(0, 0, 0), gndAvg = new THREE.Color(0, 0, 0), sunAvg = new THREE.Color(0, 0, 0);
  let ns = 0, ng = 0;
  for (let y = 0; y < H; y += 4) for (let x = 0; x < W; x += 4) {
    const i = (y * W + x) * 4, r = data[i], g = data[i + 1], b = data[i + 2], l = r * 0.3 + g * 0.6 + b * 0.1;
    if (y < H / 2) {
      if (l > best) { best = l; bx = x; by = y; }
      skyAvg.r += Math.min(r, 4); skyAvg.g += Math.min(g, 4); skyAvg.b += Math.min(b, 4); ns++;
    } else if (y > H * 0.65) { gndAvg.r += r; gndAvg.g += g; gndAvg.b += b; ng++; }
  }
  skyAvg.multiplyScalar(1 / ns); gndAvg.multiplyScalar(1 / ng);
  for (let y = -20; y <= 20; y += 4) for (let x = -20; x <= 20; x += 4) {
    const i = (THREE.MathUtils.clamp(by + y, 0, H - 1) * W + ((bx + x + W) % W)) * 4;
    sunAvg.r += data[i]; sunAvg.g += data[i + 1]; sunAvg.b += data[i + 2];
  }
  const aniso = Math.min(renderer.capabilities.getMaxAnisotropy(), [4, 8, 16][q]);
  for (const t of [diff, nor, rough]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; }
  diff.colorSpace = THREE.SRGBColorSpace;
  function buildDay() {
  const rawSun = dirOf(bx / W, by / H);
  // Rotate the panorama so the sun sits to the left and slightly behind of the default view.
  const wantAz = Math.atan2(0.25, -0.97); // azimuth measured as atan2(z, x)
  const rot = Math.atan2(rawSun.z, rawSun.x) - wantAz;
  const sunDir = rawSun.clone().applyAxisAngle(V(0, 1, 0), rot);
  const elev = Math.max(Math.asin(sunDir.y), THREE.MathUtils.degToRad(18));
  const az = Math.atan2(sunDir.z, sunDir.x);
  sunDir.set(Math.cos(az) * Math.cos(elev), Math.sin(elev), Math.sin(az) * Math.cos(elev));

  const half = new Uint16Array(data.length), halfEnv = new Uint16Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    // Soft-knee the panorama so the sky stays under the bloom threshold.
    const m = Math.max(data[i], data[i + 1], data[i + 2]), k = m > 1 ? (1 + 0.8 * (1 - Math.exp(-(m - 1) / 2))) / m : 1;
    for (let c = 0; c < 4; c++) half[i + c] = THREE.DataUtils.toHalfFloat(c < 3 ? data[i + c] * k : 1);
  }
  for (let i = 0; i < data.length; i++) {
    halfEnv[i] = THREE.DataUtils.toHalfFloat(Math.min(data[i], 3));
  }
  const mk = (d: Uint16Array) => {
    const t = new THREE.DataTexture(d, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
    t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.LinearSRGBColorSpace;
    t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.flipY = true; t.needsUpdate = true; return t;
  };
  const bgTex = mk(half), envTex = mk(halfEnv);
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromEquirectangular(envTex).texture; envTex.dispose(); pm.dispose();
  scene.environmentRotation.y = rot;
  const skyH = 1.7;
  const sky = new GroundedSkybox(bgTex, skyH, 400, 96);
  sky.position.y = skyH - 0.05; sky.rotation.y = rot;
  const skyMat = sky.material as THREE.MeshBasicMaterial;
  scene.add(sky);

  const sunCol = sunAvg.clone().multiplyScalar(1 / Math.max(sunAvg.r, sunAvg.g, sunAvg.b, 1e-3)).lerp(new THREE.Color(1, 0.72, 0.48), 0.5);
  const SUN = 3.4, ENV = 0.8;

  // ---------- ground ----------
  const macro = canvasTex(256, (x, y) => { const v = fbm(x, y, 4) * 255; return [v, v, v, 255]; });
  macro.wrapS = macro.wrapT = THREE.RepeatWrapping;
  const GR = 130, TILE = 4;
  for (const t of [diff, nor, rough]) t.repeat.setScalar((GR * 2) / TILE);
  // Match the lit asphalt brightness to the photographed ground.
  const alb = avgColor(diff.image as HTMLImageElement);
  const irr = new THREE.Color(skyAvg.r * ENV + (sunCol.r * SUN * sunDir.y) / Math.PI, skyAvg.g * ENV + (sunCol.g * SUN * sunDir.y) / Math.PI, skyAvg.b * ENV + (sunCol.b * SUN * sunDir.y) / Math.PI);
  const tint = new THREE.Color(gndAvg.r / (alb.r * irr.r), gndAvg.g / (alb.g * irr.g), gndAvg.b / (alb.b * irr.b));
  const tl0 = THREE.MathUtils.clamp((tint.r + tint.g + tint.b) / 3, 0.4, 1.6) * 0.8;
  const groundMat = new THREE.MeshStandardMaterial({ map: diff, normalMap: nor, roughnessMap: rough, roughness: 1, metalness: 0, transparent: true, color: new THREE.Color(tl0, tl0, tl0).lerp(tint, 0.15) });
  groundMat.onBeforeCompile = (sh) => {
    sh.uniforms.uMacro = { value: macro };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGW=(modelMatrix*vec4(position,1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vGW; uniform sampler2D uMacro;')
      .replace('#include <map_fragment>', `
        float m1=texture2D(uMacro,vGW.xz/37.).r, m2=texture2D(uMacro,vGW.xz/9.+.3).r;
        vec3 a1=texture2D(map,vMapUv).rgb; vec3 a3=texture2D(map,vMapUv*.5+vec2(.5)).rgb; a1=mix(a1,a3,.5);
        vec3 a2=texture2D(map,mat2(.28,.96,-.96,.28)*vMapUv*.61+.37).rgb;
        diffuseColor.rgb*=mix(a1,a2,smoothstep(.4,.6,m2))*(.8+.45*m1);
        float gd=length(vGW.xz-vec2(0.,-15.));
        diffuseColor.a*=1.-smoothstep(55.,105.,gd+(m1-.5)*30.);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=clamp(roughnessFactor*(.8+.4*m1),.35,1.);');
  };
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(GR * 2, GR * 2).rotateX(-Math.PI / 2), groundMat);
  ground.position.z = -15; ground.receiveShadow = true; ground.renderOrder = -10;
  scene.add(ground);

  return { sunDir, sunCol, SUN, ENV, skyMat };
  }
  // ---------- dusk look: graded overcast sky, wet asphalt with planar reflections ----------
  function buildDusk() {
    renderer.toneMappingExposure = 1.0;
    const lum = (i: number) => data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
    const samples: number[] = [];
    for (let i = 0; i < (W * H * 4) / 2; i += 4 * 37) samples.push(lum(i));
    samples.sort((a, b) => a - b);
    const med = samples[samples.length >> 1] || 1;
    const haze = new THREE.Color(0.17, 0.21, 0.29);
    const cool = [0.62, 0.8, 1.18], warm = [1.15, 0.92, 0.82];
    const bg = new Uint16Array(data.length), env = new Uint16Array(data.length);
    const one = THREE.DataUtils.toHalfFloat(1);
    // Low-frequency luminance, used to flatten the overall gradient and lift cloud detail.
    const LW = 32, LH = 16, low = new Float32Array(LW * LH), cnt = new Float32Array(LW * LH);
    for (let y = 0; y < H; y += 4) for (let x = 0; x < W; x += 4) { const k = ((y * LH / H) | 0) * LW + ((x * LW / W) | 0); low[k] += Math.log(Math.max(lum((y * W + x) * 4), 1e-4)); cnt[k]++; }
    for (let k = 0; k < low.length; k++) low[k] /= cnt[k];
    const lowAt = (x: number, y: number) => {
      const fx = (x / W) * LW - 0.5, fy = THREE.MathUtils.clamp((y / H) * LH - 0.5, 0, LH - 1.001), x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
      const g = (a: number, b: number) => low[b * LW + ((a + LW) % LW)];
      return Math.exp((g(x0, y0) * (1 - tx) + g(x0 + 1, y0) * tx) * (1 - ty) + (g(x0, y0 + 1) * (1 - tx) + g(x0 + 1, y0 + 1) * tx) * ty);
    };
    for (let y = 0; y < H; y++) {
      const el = 1 - (y / H) * 2; // 1 zenith, 0 horizon
      const hz = Math.exp(-Math.max(el, 0) * 14);
      const zen = 1.15 - 0.6 * Math.max(el, 0);
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        // Boost cloud contrast around the median, then roll off highlights.
        let l = 0;
        if (el >= 0) {
          const lo = lowAt(x, y);
          l = Math.pow(Math.max(lum(i), 1e-4) / lo, 2.6) * Math.pow(lo / med, 0.6) * 0.16 * zen;
          l = 0.03 + l / (1 + l * 1.6);
        }
        const glow = Math.exp(-Math.max(el, 0) * 9) * 0.35;
        for (let c = 0; c < 3; c++) {
          const h = c === 0 ? haze.r : c === 1 ? haze.g : haze.b;
          let v = l * (cool[c] + (warm[c] - cool[c]) * glow);
          v = el < 0 ? h * Math.max(0.15, 1 + el * 12) : v + (h - v) * hz * 0.85;
          bg[i + c] = THREE.DataUtils.toHalfFloat(v);
          env[i + c] = THREE.DataUtils.toHalfFloat(el < 0 ? h * 0.12 : v * 2.2);
        }
        bg[i + 3] = env[i + 3] = one;
      }
    }
    const mkT = (d: Uint16Array) => {
      const t = new THREE.DataTexture(d, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
      t.mapping = THREE.EquirectangularReflectionMapping; t.colorSpace = THREE.LinearSRGBColorSpace;
      t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.flipY = true; t.needsUpdate = true; return t;
    };
    const bgT = mkT(bg), envT = mkT(env);
    const pmg = new THREE.PMREMGenerator(renderer);
    scene.environment = pmg.fromEquirectangular(envT).texture; envT.dispose(); pmg.dispose();
    // Face the brightest part of the sky down the default view, offset to one side.
    const raw = dirOf(bx / W, by / H);
    const r = Math.atan2(raw.z, raw.x) - Math.atan2(-1, 0.45);
    scene.background = bgT; scene.backgroundRotation.y = r; scene.environmentRotation.y = r;
    const sd = V(0.45, 0, -1).normalize().multiplyScalar(Math.cos(0.6)).setY(Math.sin(0.6));
    const col = new THREE.Color(0.62, 0.72, 0.95);

    const N = 512;
    const nz = canvasTex(N, (x, y) => [fbm(x, y, 4) * 255, fbm(x + 0.37, y + 0.61, 8) * 255, fbm(x + 0.71, y + 0.13, 16) * 255, 255]);
    nz.wrapS = nz.wrapT = THREE.RepeatWrapping;

    const dbs = renderer.getDrawingBufferSize(new THREE.Vector2()), rs = [0.35, 0.5, 0.75][q];
    const rt = new THREE.WebGLRenderTarget(Math.round(dbs.x * rs), Math.round(dbs.y * rs), { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    const rcam = new THREE.PerspectiveCamera();
    const U = { uNoise: { value: nz }, uRefl: { value: rt.texture }, uReflM: { value: new THREE.Matrix4() }, uHaze: { value: haze.clone() }, uHazeD: { value: 0.009 } };
    const mat = new THREE.MeshStandardMaterial({ map: diff, normalMap: nor, roughnessMap: rough, roughness: 1, metalness: 0, fog: false });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGW=(modelMatrix*vec4(position,1.)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>
          varying vec3 vGW; uniform sampler2D uNoise,uRefl; uniform mat4 uReflM; uniform vec3 uHaze; uniform float uHazeD;
          vec2 gA,gB,gDx,gDy; float gK;
          vec4 noTile(sampler2D s){ return mix(textureGrad(s,gA,gDx,gDy),textureGrad(s,gB,gDx,gDy),gK); }`)
        .replace('#include <map_fragment>', `
          vec2 wp=vGW.xz; vec2 tuv=wp/3.5; gDx=dFdx(tuv); gDy=dFdy(tuv);
          vec3 n1=texture2D(uNoise,wp/61.).rgb, n2=texture2D(uNoise,wp/17.+.21).rgb, n3=texture2D(uNoise,wp/4.3+.57).rgb;
          float tk=texture2D(uNoise,wp/90.+.5).g*14.; float ti=floor(tk); gK=smoothstep(.3,.7,fract(tk));
          gA=tuv+sin(vec2(3.,7.)*ti); gB=tuv+sin(vec2(3.,7.)*(ti+1.));
          vec3 alb=noTile(map).rgb; float al=dot(alb,vec3(.3,.59,.11));
          float hgt=n1.r*.35+n2.r*.45+n3.g*.2+(al-.12)*.08;
          float puddle=smoothstep(.5,.52,hgt), damp=smoothstep(.43,.495,hgt);
          vec3 gAlb=mix(vec3(al),alb,.5)*.42*(.75+.5*n2.r);
          diffuseColor.rgb=gAlb*mix(1.,.55,damp)*mix(1.,.6,puddle);`)
        .replace('#include <roughnessmap_fragment>', `float roughnessFactor=mix(mix(.7,.45,damp)*(.8+.4*noTile(roughnessMap).g),.12,puddle);`)
        .replace('#include <normal_fragment_maps>', `
          vec3 mapN=noTile(normalMap).xyz*2.-1.; mapN.xy*=mix(1.1,.0,puddle);
          normal=normalize(tbn*mapN);`)
        .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
          radiance*=.25;`)
        .replace('#include <opaque_fragment>', `
          vec4 rc=uReflM*vec4(vGW,1.); vec2 ruv=rc.xy/rc.w;
          vec3 vd=normalize(cameraPosition-vGW);
          float fres=.04+.96*pow(1.-max(vd.y,0.),5.);
          vec2 dist=mapN.xy*.05+ (n3.rg-.5)*.004*puddle;
          vec3 sharp=textureLod(uRefl,ruv+dist*.3,.3).rgb;
          vec3 soft=textureLod(uRefl,ruv+dist,3.5).rgb+textureLod(uRefl,ruv+dist+vec2(0.,.02),4.).rgb;
          soft*=.5;
          vec3 refl=mix(soft*(.25+.75*fres)*mix(.25,.6,damp), sharp*mix(.3,.85,fres), puddle);
          outgoingLight+=min(refl,vec3(40.));
          float fd=length(cameraPosition-vGW);
          outgoingLight=mix(outgoingLight,uHaze,1.-exp(-pow(fd*uHazeD,1.6)));
          #include <opaque_fragment>`);
    };
    const g = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000).rotateX(-Math.PI / 2), mat);
    g.receiveShadow = true; scene.add(g);

    const fwd = V(), up = V(), tgt = V();
    const reflect = () => {
      camera.updateMatrixWorld();
      rcam.position.set(camera.position.x, -camera.position.y, camera.position.z);
      camera.getWorldDirection(fwd); fwd.y = -fwd.y;
      up.set(0, 1, 0).applyQuaternion(camera.quaternion); up.y = -up.y;
      rcam.up.copy(up); rcam.lookAt(tgt.copy(rcam.position).add(fwd));
      rcam.near = camera.near; rcam.far = camera.far; rcam.fov = camera.fov; rcam.aspect = camera.aspect;
      rcam.updateMatrixWorld(); rcam.projectionMatrix.copy(camera.projectionMatrix); rcam.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
      U.uReflM.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(rcam.projectionMatrix).multiply(rcam.matrixWorldInverse);
      g.visible = false;
      const au = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, rcam); renderer.setRenderTarget(null);
      renderer.shadowMap.autoUpdate = au; g.visible = true;
    };
    const resizeR = () => { renderer.getDrawingBufferSize(dbs); rt.setSize(Math.round(dbs.x * rs), Math.round(dbs.y * rs)); };
    return { sd, col, haze, U, reflect, resizeR };
  }
  const dusk = day ? null : buildDusk();
  const old = day ? buildDay() : null;
  hdr.dispose();
  const sunDir = old?.sunDir ?? dusk!.sd, sunCol = old?.sunCol ?? dusk!.col;
  const SUN = old?.SUN ?? 1.6, ENV = old?.ENV ?? 1.0;
  // Kept below 0.5 so dusk does not switch on night-only gameplay.
  const BASE_NIGHT = day ? 0 : 0.4;
  const sun = new THREE.DirectionalLight(sunCol, SUN);
  sun.castShadow = true; sun.shadow.mapSize.setScalar([1024, 2048, 4096][q]);
  const sc = sun.shadow.camera; sc.left = sc.bottom = -28; sc.right = sc.top = 28; sc.near = 1; sc.far = 200;
  sun.shadow.normalBias = 0.03; sun.shadow.bias = -0.0003; sun.shadow.radius = 4; sun.shadow.intensity = day ? 1 : 0.7;
  scene.add(sun, sun.target);
  scene.environmentIntensity = ENV;

  const debug = new THREE.Group(); debug.visible = false; scene.add(debug);
  for (const b of BUILDINGS) {
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(b.maxX - b.minX, b.h, b.maxZ - b.minZ)), new THREE.LineBasicMaterial({ color: 0x44ffaa }));
    e.position.set((b.minX + b.maxX) / 2, b.h / 2, (b.minZ + b.maxZ) / 2); debug.add(e);
  }

  // ---------- characters ----------
  function makeChar(g: GLTF): Char {
    const model = cloneSkinned(g.scene), root = new THREE.Group(); root.add(model);
    const mats: THREE.MeshStandardMaterial[] = [];
    model.traverse((o) => {
      const m = o as THREE.SkinnedMesh; if (!m.isMesh) return;
      const mat = (m.material as THREE.MeshStandardMaterial).clone(); mat.roughness = 0.62; mat.metalness = 0.15;
      m.material = mat; mats.push(mat); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
    });
    const mixer = new THREE.AnimationMixer(model), acts: Record<string, THREE.AnimationAction> = {};
    for (const c of g.animations) acts[c.name] = mixer.clipAction(c);
    acts.Idle.play(); mixer.update(0);
    return { root, model, mixer, acts, cur: 'Idle', mats, bone: (n) => model.getObjectByName('mixamorig' + n)! };
  }
  function playClip(c: Char, name: string, ts = 1) {
    c.acts[name].timeScale = ts;
    if (c.cur === name) return;
    const a = c.acts[name]; a.reset().play(); a.crossFadeFrom(c.acts[c.cur], 0.2, false); c.cur = name;
  }
  const blobTex = canvasTex(64, (x, y) => { const d = Math.min(1, Math.hypot(x - 0.5, y - 0.5) * 2); return [0, 0, 0, 255 * (1 - d) ** 1.5 * 0.7]; });
  const blobMat = new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
  const blobGeo = new THREE.PlaneGeometry(1.4, 1.4).rotateX(-Math.PI / 2);
  const addBlob = (p: THREE.Object3D) => { const b = new THREE.Mesh(blobGeo, blobMat); b.position.y = 0.02; p.add(b); return b; };

  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion(), va = V(), vb = V(), vc = V();
  /** Swing a bone so that the segment to `child` points along world dir. */
  function aimBone(b: THREE.Object3D, child: THREE.Object3D, dir: Vec3, w: number) {
    b.getWorldPosition(va); child.getWorldPosition(vb); vb.sub(va).normalize();
    qa.setFromUnitVectors(vb, dir); if (w < 1) qa.slerp(qc.identity(), 1 - w);
    b.getWorldQuaternion(qb); qb.premultiply(qa);
    b.parent!.getWorldQuaternion(qc).invert(); b.quaternion.copy(qc.multiply(qb));
    b.updateMatrixWorld(true);
  }
  function twistBone(b: THREE.Object3D, axis: Vec3, ang: number) {
    qa.setFromAxisAngle(axis, ang); b.getWorldQuaternion(qb); qb.premultiply(qa);
    b.parent!.getWorldQuaternion(qc).invert(); b.quaternion.copy(qc.multiply(qb)); b.updateMatrixWorld(true);
  }

  function dressHero(r: HeroRig) {
    const c = makeChar(soldier); r.body.add(c.root); addBlob(r.root);
    const limbs: [THREE.Object3D, THREE.Object3D, THREE.Object3D, boolean][] = [
      [c.bone('LeftArm'), c.bone('LeftForeArm'), r.armL, false], [c.bone('LeftForeArm'), c.bone('LeftHand'), r.foreL, false],
      [c.bone('RightArm'), c.bone('RightForeArm'), r.armR, false], [c.bone('RightForeArm'), c.bone('RightHand'), r.foreR, false],
      [c.bone('LeftUpLeg'), c.bone('LeftLeg'), r.legL, true], [c.bone('LeftLeg'), c.bone('LeftFoot'), r.shinL, true],
      [c.bone('RightUpLeg'), c.bone('RightLeg'), r.legR, true], [c.bone('RightLeg'), c.bone('RightFoot'), r.shinR, true],
    ];
    const spine = c.bone('Spine1');
    const saved = [...limbs.map((l) => l[0]), spine].map((b) => ({ b, q: b.quaternion.clone() }));
    // Re-home sockets onto the real skeleton.
    const map: Partial<Record<HeroSocket, string>> = { handL: 'LeftHand', handR: 'RightHand', head: 'Head', chest: 'Spine2', back: 'Spine2', footL: 'LeftFoot', footR: 'RightFoot' };
    r.root.updateMatrixWorld(true);
    for (const [s, n] of Object.entries(map) as [HeroSocket, string][]) {
      const sock = r.sockets[s], b = c.bone(n), wp = b.getWorldPosition(V());
      if (s === 'chest') wp.z -= 0.15; if (s === 'back') wp.z += 0.18; if (s === 'head') wp.y += 0.1;
      const holder = new THREE.Group(); r.root.add(holder); holder.position.copy(r.root.worldToLocal(wp));
      holder.updateMatrixWorld(true); b.attach(holder); holder.add(sock); sock.position.set(0, 0, 0);
    }
    let w = 0, fl = 0, aura = 0; const flc = new THREE.Color(), auraC = new THREE.Color(), right = V(), up = V(0, 1, 0), dir = V();
    return {
      tick(dt: number, loco: string, speed: number, action: string | null, weight: number) {
        for (const s of saved) s.b.quaternion.copy(s.q);
        const air = loco === 'jump' || loco === 'fall' || loco.startsWith('fly') || loco === 'hover';
        if (air || speed < 0.6) playClip(c, 'Idle'); else if (speed < 3.5) playClip(c, 'Walk', speed / 1.6); else playClip(c, 'Run', THREE.MathUtils.clamp(speed / 5.5, 0.8, 1.8));
        c.mixer.update(dt);
        for (const s of saved) s.q.copy(s.b.quaternion);
        const target = action === 'dead' ? 0 : action ? weight : air ? 1 : 0;
        w += (target - w) * (1 - Math.exp(-dt * 25));
        if (w > 0.01) {
          r.root.updateMatrixWorld(true);
          r.body.getWorldQuaternion(qc); right.set(1, 0, 0).applyQuaternion(qc);
          twistBone(spine, right, r.torso.rotation.x * 0.8); twistBone(spine, up, r.torso.rotation.y);
          const legs = air || speed < 0.6;
          for (const [b, ch, j, leg] of limbs) {
            if (leg && !legs) continue;
            dir.set(0, -1, 0).applyQuaternion(j.getWorldQuaternion(qc));
            aimBone(b, ch, dir, w * (leg ? 0.8 : 1));
          }
        }
        vc.set(0, 0, 0);
        c.root.position.y = (r.hips.position.y - 0.95) * 0.6 * (speed < 0.6 ? w : 0);
        fl = Math.max(0, fl - dt * 4);
        for (const m of c.mats) m.emissive.copy(auraC).multiplyScalar(aura * 0.06).lerp(flc, Math.min(0.6, fl * 0.5));
      },
      setOpacity(o: number) { for (const m of c.mats) { const tr = o < 0.999; if (m.transparent !== tr) { m.transparent = tr; m.needsUpdate = true; } m.opacity = o; m.depthWrite = o > 0.5; } },
      flash(col: THREE.ColorRepresentation, s: number) { flc.set(col); fl = Math.min(1.5, s); },
      setAura(col: THREE.ColorRepresentation, i: number) { aura = i; auraC.set(col); },
      setForm() {},
    };
  }

  interface MRig { c: Char; hit: number; blob: THREE.Mesh; arm: THREE.Object3D; fore: THREE.Object3D; spine: THREE.Object3D; saved: { b: THREE.Object3D; q: THREE.Quaternion }[]; base: THREE.Color }
  const TINTS: Record<string, number> = { brute: 0x3c4436, stalker: 0x34323e, spitter: 0x46422f, flyer: 0x4a5560, colossus: 0x4a5044, civilian: 0xbbbbbb };
  function dressMonster(e: Entity) {
    const c = makeChar(soldier);
    const s = e.height / 1.8, bulk = e.kind === 'brute' || e.kind === 'colossus' ? 1.18 : 1;
    c.root.scale.set(s * bulk, s, s * bulk);
    const base = new THREE.Color(TINTS[e.kind] ?? 0x585858).multiplyScalar(day ? 1 : 1.8);
    for (const m of c.mats) {
      m.color.copy(base);
      if (e.team !== 'civilian' && /visor/i.test(m.name)) { m.emissive.set(0x55ff33); m.emissiveIntensity = 1.2; m.userData.visor = true; }
    }
    c.mixer.update(Math.random() * 2); c.acts.Idle.timeScale = rr(0.7, 1.1);
    e.object.add(c.root);
    const blob = addBlob(e.object); blob.scale.setScalar(s);
    const arm = c.bone('RightArm'), fore = c.bone('RightForeArm'), spine = c.bone('Spine1');
    e.object.userData.rig = { c, hit: 0, blob, arm, fore, spine, base, saved: [arm, fore, spine].map((b) => ({ b, q: b.quaternion.clone() })) } as MRig;
  }
  const tmpC = new THREE.Color(), fwdV = V(), sideV = V();
  function animate(e: Entity, dt: number, t: number) {
    const r = e.object.userData.rig as MRig | undefined; if (!r) return;
    for (const s of r.saved) s.b.quaternion.copy(s.q);
    const frozen = e.statuses.has('freeze');
    const sp = Math.hypot(e.velocity.x, e.velocity.z);
    const air = e.position.y > 0.4;
    if (air || sp < 0.8 || r.hit > 0.2) playClip(r.c, 'Idle'); else if (sp < 3) playClip(r.c, 'Walk', sp / 1.6); else playClip(r.c, 'Run', sp / 5);
    if (!frozen) r.c.mixer.update(dt);
    for (const s of r.saved) s.q.copy(s.b.quaternion);
    r.hit = Math.max(0, r.hit - dt * 5);
    r.blob.visible = !air;
    const atk = Math.max(0, 1 - (t - (e.object.userData.attackT ?? -9)) * 3);
    if (r.hit > 0 || atk > 0) {
      e.object.updateMatrixWorld(true);
      const y = e.object.rotation.y; fwdV.set(-Math.sin(y), 0, -Math.cos(y)); sideV.set(Math.cos(y), 0, -Math.sin(y));
      if (r.hit > 0) twistBone(r.spine, sideV, r.hit * 0.35);
      if (atk > 0) { const k = Math.sin(atk * Math.PI); aimBone(r.arm, r.fore, fwdV, k); aimBone(r.fore, r.c.bone('RightHand'), fwdV, k); }
    }
    tmpC.setRGB(0, 0, 0);
    if (frozen || e.statuses.has('chill')) tmpC.setRGB(0.05, 0.12, 0.2);
    else if (e.statuses.has('burn')) tmpC.setRGB(0.2, 0.06, 0.01);
    else if (e.team === 'ally') tmpC.setRGB(0.02, 0.06, 0.15);
    for (const m of r.c.mats) if (!m.userData.visor) { m.emissive.copy(tmpC); m.emissive.r += r.hit * 0.12; m.emissive.g += r.hit * 0.1; m.emissive.b += r.hit * 0.08; }
  }

  // ---------- props ----------
  const prep = (g: GLTF) => {
    g.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = o.receiveShadow = true; } });
    const box = new THREE.Box3().setFromObject(g.scene);
    return { scene: g.scene, c: box.getCenter(V()), size: box.getSize(V()) };
  };
  const models = { crate: prep(crate), barrel: prep(barrel), barrier: prep(barrier) };
  const rockMat = new THREE.MeshStandardMaterial({ map: diff, normalMap: nor, roughnessMap: rough, color: new THREE.Color(1.6, 1.55, 1.5) });
  const rockGeo = (() => {
    const g = new THREE.IcosahedronGeometry(1, 3), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      va.fromBufferAttribute(p, i);
      const k = 0.75 + 0.35 * vnoise(va.x * 1.7 + 5, va.y * 1.7 + va.z * 1.3 + 5) + 0.08 * vnoise(va.x * 6 + 9, va.z * 6 + va.y * 4);
      p.setXYZ(i, va.x * k, va.y * k * 0.7, va.z * k);
    }
    g.deleteAttribute('normal'); g.computeVertexNormals(); return g;
  })();
  function dressProp(p: Prop) {
    const m = (models as any)[p.kind] as ReturnType<typeof prep> | undefined;
    const g = new THREE.Group(); p.object.add(g);
    if (m) {
      const o = m.scene.clone(); o.position.sub(m.c); g.add(o);
      g.scale.setScalar((p.radius * 2) / Math.max(m.size.x, m.size.z));
      if (p.kind === 'barrel') g.scale.setScalar(p.radius / 0.45);
      if (p.kind === 'crate') g.scale.setScalar(1.4 * (p.radius / 0.6));
      g.rotation.y = p.kind === 'barrier' ? Math.PI / 2 + rr(-0.3, 0.3) : rr(0, 6.28);
    } else {
      const o = new THREE.Mesh(rockGeo, rockMat); o.castShadow = o.receiveShadow = true;
      o.scale.set(p.radius, p.kind === 'slab' ? p.radius * 0.3 : p.radius, p.radius); g.add(o);
    }
  }

  // ---------- debris, dust, scorch ----------
  const N = [80, 200, 320][q];
  const chip = new THREE.IcosahedronGeometry(1, 1); { const p = chip.attributes.position; for (let i = 0; i < p.count; i++) { va.fromBufferAttribute(p, i); const k = 0.7 + 0.5 * hash(Math.round(va.x * 10), Math.round(va.y * 10 + va.z * 7)); p.setXYZ(i, va.x * k, va.y * k * 0.6, va.z * k); } chip.computeVertexNormals(); }
  const deb = new THREE.InstancedMesh(chip, new THREE.MeshStandardMaterial({ map: diff, normalMap: nor, roughness: 0.95 }), N);
  deb.castShadow = q > 0; deb.frustumCulled = false; deb.count = 0; scene.add(deb); deb.setColorAt(0, new THREE.Color());
  const chunks: { p: Vec3; v: Vec3; s: number; life: number; c: THREE.Color; r: number }[] = [];
  const surfCol: Partial<Record<SurfaceKind, [number, number, number]>> = { wood: [2.6, 1.7, 1.0], brick: [2.2, 1.2, 0.9], metal: [0.8, 0.8, 0.9], concrete: [2, 1.95, 1.9] };
  const puffTex = canvasTex(128, (x, y) => { const d = Math.hypot(x - 0.5, y - 0.5) * 2; const a = THREE.MathUtils.clamp((1 - d) * 1.6 - (1 - fbm(x, y, 4)) * 1.1, 0, 1); return [255, 255, 255, a * 255]; });
  const puffs = Array.from({ length: [8, 16, 28][q] }, () => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTex, color: 0x8a8078, transparent: true, depthWrite: false, opacity: 0, rotation: rr(0, 6) })); s.visible = false; scene.add(s); return { s, v: V(), t: 1, size: 1 }; });
  let pi = 0;
  const puff = (p: Vec3, size: number, n: number) => { for (let i = 0; i < n; i++) { const f = puffs[pi++ % puffs.length]; f.s.position.copy(p); f.s.position.y = Math.max(0.6, p.y); f.v.set(rr(-1, 1), rr(0.2, 0.8), rr(-1, 1)).multiplyScalar(size); f.t = 0; f.size = size; f.s.visible = true; } };
  const scorchTex = canvasTex(256, (x, y) => { const d = Math.hypot(x - 0.5, y - 0.5) * 2; const a = THREE.MathUtils.clamp((1 - d) * 1.8 - fbm(x, y, 6) * 1.2, 0, 1); return [8, 7, 6, a * 200]; });
  const scorchM = new THREE.MeshStandardMaterial({ map: scorchTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, roughness: 1 });
  const scorches = Array.from({ length: 12 }, () => { const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), scorchM); m.visible = false; m.receiveShadow = true; scene.add(m); return m; });
  let si = 0;
  const dummy = new THREE.Object3D();

  // ---------- lights ----------
  const pool = Array.from({ length: [3, 6, 8][q] }, () => { const l = new THREE.PointLight(0xffffff, 0, 10, 2); scene.add(l); return l; });

  // ---------- audio (tiny procedural placeholder) ----------
  let ac: AudioContext | null = null, noise: AudioBuffer | null = null, lastSnd = 0;
  const unlock = () => { if (!ac && !preserve) { try { ac = new AudioContext(); noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; } catch { /* no audio */ } } };
  addEventListener('pointerdown', unlock); addEventListener('keydown', unlock);
  function sound(name: string, vol: number, pitch: number) {
    if (!ac || !noise || ac.currentTime - lastSnd < 0.04) return;
    const t = (lastSnd = ac.currentTime);
    const big = /explo|impact|boom|collapse|slam|heavy|thunder/.test(name), zap = /energy|zap|laser|beam|elec|light/.test(name);
    const dur = big ? 0.5 : 0.25, g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.001, 0.12 * Math.min(vol, 1.5)), t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); g.connect(ac.destination);
    if (zap) { const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(900 * pitch, t); o.frequency.exponentialRampToValueAtTime(120, t + dur); o.connect(g); o.start(t); o.stop(t + dur); return; }
    const s = ac.createBufferSource(); s.buffer = noise; const f = ac.createBiquadFilter(); f.type = big ? 'lowpass' : 'bandpass';
    f.frequency.setValueAtTime((big ? 900 : /shadow|void|dark/.test(name) ? 300 : 1200) * pitch, t); f.frequency.exponentialRampToValueAtTime(80, t + dur);
    s.connect(f).connect(g); s.start(t, Math.random() * 0.4); s.stop(t + dur);
  }

  // ---------- post ----------
  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: q ? 4 : 0 }));
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x / (q ? 1 : 2), size.y / (q ? 1 : 2)), 0.3, day ? 0.4 : 0.55, day ? 2.0 : 1.2);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const fxPass = new ShaderPass(FxShader); composer.addPass(fxPass);
  fxPass.uniforms.uContrast.value = day ? 0 : 0.25;
  const resize = () => {
    renderer.setSize(innerWidth, innerHeight); composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); fxPass.uniforms.uAspect.value = camera.aspect; dusk?.resizeR();
  };
  addEventListener('resize', resize); resize();


  let weather = { fog: 0, overcast: 0, storm: 0 }, night = 0;
  const fogCol = dusk ? dusk.haze.clone() : skyAvg.clone();
  const applyAtmos = () => {
    const dim = 1 - Math.max(weather.overcast, weather.storm) * 0.8, k = 1 - night * 0.92;
    sun.intensity = SUN * dim * k; scene.environmentIntensity = ENV * (0.15 + 0.85 * k);
    const f = weather.fog * 0.03 + weather.storm * 0.01;
    if (dusk) {
      const kk = (1 - night * 0.6) * (0.6 + 0.4 * dim);
      sun.intensity = SUN * dim * (1 - night * 0.7); scene.environmentIntensity = ENV * kk; scene.backgroundIntensity = kk;
      fogCol.copy(dusk.haze).multiplyScalar(kk); dusk.U.uHaze.value.copy(fogCol); dusk.U.uHazeD.value = 0.009 + f;
      scene.fog = new THREE.FogExp2(fogCol, 0.008 + f);
      return;
    }
    old!.skyMat.color.setScalar(k * (0.5 + 0.5 * dim));
    scene.fog = f > 0.0005 ? new THREE.FogExp2(fogCol.clone().multiplyScalar(k), f) : null;
  };

  applyAtmos();

  const v3 = V();
  const visuals: Visuals = {
    renderer, uiRoot: container, dressHero, dressMonster, dressProp, animate, sound,
    undress(o) { const r = o.userData.rig as MRig | undefined; if (r) { r.c.mixer.stopAllAction(); r.c.mats.forEach((m) => m.dispose()); r.c.model.traverse((x) => (x as THREE.SkinnedMesh).skeleton?.dispose()); } },
    hit(e) { const r = e.object.userData.rig as MRig | undefined; if (r) r.hit = 1; },
    impact(i) {
      if (i.power < 6) return;
      if (i.point.y < Math.max(1.5, i.radius * 0.6)) { const m = scorches[si++ % scorches.length]; m.position.set(i.point.x, 0.01 + (si % 12) * 0.001, i.point.z); m.rotation.y = rr(0, 6); m.scale.setScalar(Math.min(12, 1.5 + i.radius + i.power * 0.05)); m.visible = true; }
      if (i.power >= 12) puff(i.point, Math.min(5, 1 + i.power * 0.07), 3);
    },
    debris(p, kind, amount, speed, dir) {
      const n = Math.min(30, Math.ceil(amount * [0.4, 0.7, 1][q])), col = surfCol[kind] ?? [1.2, 1.2, 1.2];
      for (let i = 0; i < n; i++) {
        if (chunks.length >= N) chunks.shift();
        const v = V(rr(-1, 1), rr(0.3, 1.4), rr(-1, 1)).multiplyScalar(Math.min(speed, 25) * 0.6); if (dir) v.addScaledVector(dir, speed * 0.4);
        chunks.push({ p: p.clone().setY(Math.max(0.2, p.y)), v, s: rr(0.04, 0.16), life: rr(1.5, 3), c: new THREE.Color(...col).multiplyScalar(rr(0.7, 1.2)), r: rr(0, 6) });
      }
      if (amount > 8) puff(p, 1.5, 1);
    },
    setTimeOfDay(h) { night = h < 5 || h > 20 ? 1 : h > 18.5 ? (h - 18.5) / 1.5 : h < 6.5 ? (6.5 - h) / 1.5 : 0; applyAtmos(); },
    setWeather(w) { weather = { fog: w.fog ?? weather.fog, overcast: w.overcast ?? weather.overcast, storm: w.storm ?? weather.storm }; applyAtmos(); },
    update(dt, stub: Stub) {
      for (let i = chunks.length - 1; i >= 0; i--) {
        const c = chunks[i]; c.life -= dt; if (c.life <= 0) { chunks.splice(i, 1); continue; }
        c.v.y -= 20 * dt; c.p.addScaledVector(c.v, dt); c.r += dt * 8 * Math.min(1, c.v.length());
        if (c.p.y < c.s * 0.4) { c.p.y = c.s * 0.4; c.v.y *= -0.3; c.v.x *= 0.6; c.v.z *= 0.6; }
      }
      chunks.forEach((c, i) => { dummy.position.copy(c.p); dummy.rotation.set(c.r, c.r * 0.7, 0); dummy.scale.setScalar(c.s * Math.min(1, c.life * 2)); dummy.updateMatrix(); deb.setMatrixAt(i, dummy.matrix); deb.setColorAt(i, c.c); });
      deb.count = chunks.length; if (chunks.length) { deb.instanceMatrix.needsUpdate = true; deb.instanceColor!.needsUpdate = true; }
      for (const f of puffs) if (f.s.visible) { f.t += dt / 2; if (f.t >= 1) { f.s.visible = false; continue; } f.s.position.addScaledVector(f.v, dt * (1 - f.t)); f.s.scale.setScalar(f.size * (1 + f.t * 2)); f.s.material.opacity = 0.4 * (1 - f.t) * Math.min(1, f.t * 8); }
      const ls = stub.lights.length > pool.length ? [...stub.lights].sort((a, b) => b.intensity - a.intensity) : stub.lights;
      pool.forEach((l, i) => {
        const h = ls[i]; if (!h) { l.intensity = 0; return; }
        const fade = isFinite(h.duration) ? Math.min(1, (1 - h.age / h.duration) * 1.5) : 1;
        l.position.copy(h.position); l.color.copy(h.color); l.distance = h.range; l.intensity = THREE.MathUtils.clamp(h.intensity, 0, 1500) * Math.max(0, fade);
      });
      const f = stub.fx, u = fxPass.uniforms;
      u.uTime.value = stub.ctx.time;
      const srgb = (c: THREE.Color) => c.clone().convertLinearToSRGB();
      const fc = srgb(f.flashColor), tc = srgb(f.tintColor);
      u.uFlash.value.set(fc.r, fc.g, fc.b, f.flash); u.uTint.value.set(tc.r, tc.g, tc.b, f.tint);
      u.uDesat.value = f.desat; u.uChroma.value = Math.min(f.chroma, 4); u.uSpeed.value = f.speed;
      if (f.wave.strength > 0) {
        v3.copy(f.wave.point).project(camera);
        const dist = Math.max(1, camera.position.distanceTo(f.wave.point));
        const maxR = Math.min(1.5, f.wave.radius / dist / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / 2);
        u.uWave.value.set(v3.x * 0.5 + 0.5, v3.y * 0.5 + 0.5, maxR * (1 - (1 - f.wave.t) ** 2), v3.z > 1 ? 0 : Math.min(2, f.wave.strength) * (1 - f.wave.t));
      } else u.uWave.value.w = 0;

      stub.ctx.render.uniforms.fogColor.value.copy(fogCol);
      if (dusk) stub.ctx.render.uniforms.night.value = Math.max(BASE_NIGHT, night);
    },
    reset() { chunks.length = 0; deb.count = 0; scorches.forEach((s) => (s.visible = false)); puffs.forEach((p) => (p.s.visible = false)); weather = { fog: 0, overcast: 0, storm: 0 }; night = 0; applyAtmos(); },
  };

  function render(target: Vec3) {
    const cx = Math.round(target.x / 2) * 2, cz = Math.round(target.z / 2) * 2 - 8;
    sun.target.position.set(cx, 0, cz); sun.position.set(cx, 0, cz).addScaledVector(sunDir, 100);
    dusk?.reflect();
    composer.render(1 / 60);
  }
  return { renderer, scene, camera, visuals, render, composer, bloom, sun, sunDir, sunCol, showColliders: (v = true) => { debug.visible = v; } };
}
