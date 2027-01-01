import * as THREE from 'three';
import { textures } from './textures';
import { tex } from './assets';

const OUT = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;
const HEAD = `
uniform float uT; uniform float uTime; uniform float uA; uniform float uSeed; uniform float uK; uniform float uMode;
uniform vec3 uC; uniform vec3 uC2; uniform sampler2D uNoise; uniform sampler2D uMap;
varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vP;
float sq(float x){return x*x;}
`;
const VERT = `
uniform float uT; uniform float uTime; uniform float uSeed; uniform float uK; uniform float uMode; uniform sampler2D uNoise;
varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vP;
void main(){
  vUv = uv; vec3 p = position;
  #ifdef WOBBLE
  float h = uv.y;
  float n = texture2D(uNoise, vec2(uv.x*2.+uSeed, h*0.8-uTime*0.6)).r;
  p.xz *= 1. + (n-0.5)*0.45*uK;
  p.x += sin(h*4.+uTime*3.+uSeed*9.)*0.18*h*uK; p.z += cos(h*3.3+uTime*2.4)*0.18*h*uK;
  #endif
  vP = p;
  vec4 mv = modelViewMatrix*vec4(p,1.);
  vN = normalize(normalMatrix*normal); vV = -mv.xyz;
  gl_Position = projectionMatrix*mv;
}`;

/** Ground decal: dark fractures + fading emissive glow. mode 0 cracks, 1 scorch, 2 frost. */
export function decalMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uT: { value: 0 }, uTime: { value: 0 }, uA: { value: 1 }, uSeed: { value: 0 }, uK: { value: 1 }, uMode: { value: 0 },
      uC: { value: new THREE.Color() }, uC2: { value: new THREE.Color(0.03, 0.025, 0.02) }, uNoise: { value: textures().noise }, uMap: { value: textures().cracks[0] },
    },
    vertexShader: VERT,
    fragmentShader: `${HEAD}
void main(){
  vec2 q = vUv*2.-1.; float r = length(q); if (r>1.) discard;
  vec4 n = texture2D(uNoise, q*0.6+uSeed);
  float n2 = texture2D(uNoise, q*1.7+uSeed*1.3).g;
  float grow = smoothstep(uTime*6., uTime*6.-0.15, r);
  float fade = 1.-smoothstep(0.7,1.,uT);
  float heat = uK*(1.-smoothstep(0.,0.45,uT));
  vec3 col = uC2; float a = 0.; vec3 em = vec3(0.);
  if (uMode < 0.5) {
    vec4 c = texture2D(uMap, vUv);
    float halo = texture2D(uMap, vUv, 3.).r;
    float dark = c.g*(0.55+0.6*n.r);
    a = max(c.r*0.95, dark*0.75);
    em = uC*(c.r*1.6 + halo*1.5)*heat*(1.2-r);
  } else if (uMode < 1.5) {
    float m = smoothstep(1.,0.3,r+(n.r-0.5)*0.6);
    a = m*0.85;
    float cr = texture2D(uMap, vUv).r; float veins = (cr*1.2 + smoothstep(0.75,1.,n.a)*0.5*smoothstep(0.4,0.7,n.r))*m + smoothstep(0.7,0.95,n2)*m*0.3;
    em = uC*veins*heat*1.2*(0.7+0.3*sin(uTime*4.+n.r*20.));
  } else {
    float m = smoothstep(1.,0.5,r+(n.r-0.5)*0.7);
    a = m*(0.12+0.3*n.a+0.25*n2);
    em = uC*(n.a*0.8+step(0.82,n2)*0.8)*m*(0.3+heat);
  }
  a *= grow*fade*uA; em *= grow*fade*uA;
  gl_FragColor = vec4(col*a + em, a);
}`,
    transparent: true, depthWrite: false, premultipliedAlpha: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
}

/** Ribbon material for trails and lightning: uv.x across, uv.y along, vertex alpha in color. */
export function ribbonMaterial(bolt: boolean) {
  return new THREE.ShaderMaterial({
    uniforms: { uC: { value: new THREE.Color() }, uA: { value: 1 }, uTime: { value: 0 }, uNoise: { value: textures().noise } },
    vertexShader: `attribute float alpha; varying vec2 vUv; varying float vA;
      void main(){ vUv=uv; vA=alpha; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform vec3 uC; uniform float uA; uniform float uTime; uniform sampler2D uNoise; varying vec2 vUv; varying float vA;
      void main(){ float x = 1.-abs(vUv.x*2.-1.);
      ${bolt
        ? 'float core = smoothstep(0.72,0.95,x); float g = x*x*x; vec3 c = uC*g*1.2 + vec3(1.)*core*3.; float a = vA*uA;'
        : 'float n = texture2D(uNoise, vec2(vUv.y*2.-uTime*3., vUv.x*0.5)).r; float g = x*x*(0.45+n); vec3 c = mix(uC, uC+vec3(1.5), pow(x,6.)*vA)*g; float a = vA*uA;'}
      gl_FragColor = vec4(c*a,1.);
      ${OUT}}`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
  });
}

/** Soft, noise-torn condensation trail. */
export function vaporMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uC: { value: new THREE.Color(1, 1, 1) }, uA: { value: 0.4 }, uTime: { value: 0 }, uNoise: { value: textures().noise } },
    vertexShader: `attribute float alpha; varying vec2 vUv; varying float vA; varying vec3 vW;
      void main(){ vUv=uv; vA=alpha; vW=position; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform vec3 uC; uniform float uA; uniform sampler2D uNoise; varying vec2 vUv; varying float vA; varying vec3 vW;
      void main(){ float x=1.-abs(vUv.x*2.-1.);
      float n=texture2D(uNoise,vW.xz*0.13+vW.y*0.11).r*0.7+texture2D(uNoise,vW.zy*0.5).g*0.4;
      float a=smoothstep(0.,0.8,x*1.1-(1.-vA)*0.5-(n-0.4))*vA*uA;
      gl_FragColor=vec4(uC,a);
      ${OUT}}`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  });
}

/** Lit broken rock. */
export function rockMaterial(tint: THREE.ColorRepresentation = 0xffffff) {
  return new THREE.MeshStandardMaterial({ map: tex('rubble_diff.jpg', true), normalMap: tex('rubble_nor.jpg'), roughnessMap: tex('rubble_rough.jpg'), vertexColors: true, color: tint, roughness: 1, metalness: 0 });
}
