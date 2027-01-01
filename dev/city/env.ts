import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

export const asset = (f: string) => new URL('./assets/' + f, import.meta.url).href;

const Grade = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uShock: { value: new THREE.Vector4() }, uAspect: { value: 1.7 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime; uniform vec4 uShock; uniform float uAspect; varying vec2 vUv;
  void main(){
    vec2 uv=vUv;
    if(uShock.w>0.0){ vec2 d=(uv-uShock.xy)*vec2(uAspect,1.); float r=length(d); float w=exp(-pow((r-uShock.z)*18.,2.)); uv-=normalize(d+1e-5)*w*uShock.w*0.03; }
    vec3 c=texture2D(tDiffuse,uv).rgb;
    float l=dot(c,vec3(.2126,.7152,.0722));
    c=mix(vec3(l),c,0.92);
    c=c*c*(3.-2.*c)*0.35+c*0.65;
    vec2 q=vUv-.5; c*=1.-dot(q,q)*0.55;
    float g=fract(sin(dot(vUv*vec2(12.9898,78.233)+uTime,vec2(1.,1.3)))*43758.5453);
    c+=(g-.5)*0.018;
    gl_FragColor=vec4(c,1.);
  }`,
};

export async function createEnv(w: number, h: number, post: boolean, shadowSize = 2048) {
  const renderer = new THREE.WebGLRenderer({ antialias: !post, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setSize(w, h); renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, w / h, 0.1, 6000);
  const hdr = await new HDRLoader().loadAsync(asset('sky.hdr'));
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = hdr; scene.background = hdr; scene.environmentIntensity = 1.1; scene.backgroundIntensity = 0.9;
  // sun position measured from the HDRI
  const az = (0.5996 - 0.5) * Math.PI * 2, el = (0.5 - 0.3926) * Math.PI;
  const rot = Number(new URLSearchParams(location.search).get('sun') ?? 5.0);
  scene.environmentRotation.y = rot; scene.backgroundRotation.y = rot;
  const sunDir = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).applyAxisAngle(new THREE.Vector3(0, 1, 0), rot);
  const sun = new THREE.DirectionalLight(0xffe2c0, 4.2);
  sun.castShadow = true; sun.shadow.mapSize.set(shadowSize, shadowSize);
  const S = 70, sc = sun.shadow.camera; sc.left = -S; sc.right = S; sc.top = S; sc.bottom = -S; sc.near = 1; sc.far = 600;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04; sun.shadow.radius = 2;
  scene.add(sun, sun.target);
  scene.fog = new THREE.FogExp2(0xb9b4ab, 0.0011);

  let composer: EffectComposer | null = null, grade: ShaderPass | null = null;
  if (post) {
    composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 }));
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), 0.22, 0.5, 2.5));
    composer.addPass(new OutputPass());
    grade = new ShaderPass(Grade); grade.uniforms.uAspect.value = w / h; composer.addPass(grade);
  }
  const fwd = new THREE.Vector3();
  return {
    renderer, scene, camera, sun, sunDir, grade,
    render(t: number) {
      camera.getWorldDirection(fwd); fwd.y = 0; fwd.normalize();
      sun.target.position.copy(camera.position).addScaledVector(fwd, S * 0.6); sun.target.position.y = 0;
      sun.target.position.x = Math.round(sun.target.position.x); sun.target.position.z = Math.round(sun.target.position.z);
      sun.position.copy(sun.target.position).addScaledVector(sunDir, 300);
      if (composer) { grade!.uniforms.uTime.value = t % 10; composer.render(); } else renderer.render(scene, camera);
    },
  };
}
export type Env = Awaited<ReturnType<typeof createEnv>>;
