import * as THREE from 'three';
import { textures } from './textures';
import { tex } from './assets';
import { env, ENV_GLSL, keepAlpha } from './env';

const OUT = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;
const RIBBON_V = `attribute float alpha; varying vec2 vUv; varying float vA; varying vec3 vW; varying float vZ;
  void main(){ vUv=uv; vA=alpha; vW=position; vec4 mv=viewMatrix*vec4(position,1.); vZ=-mv.z; gl_Position=projectionMatrix*mv; }`;

/** Ground mark: mode 1 scorch with cooling embers, mode 2 frost. */
export function decalMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...env, uT: { value: 0 }, uTime: { value: 0 }, uSeed: { value: 0 }, uK: { value: 1 }, uMode: { value: 1 }, uC: { value: new THREE.Color() }, uNoise: { value: textures().noise }, tMap: { value: tex('vfx/scorch.webp', true, false) }, tEm: { value: tex('vfx/scorch_em.webp', true, false) }, tIce: { value: tex('ice_diff.jpg', true) } },
    vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `${ENV_GLSL}
uniform float uT,uTime,uSeed,uK,uMode; uniform vec3 uC; uniform sampler2D uNoise,tMap,tEm,tIce; varying vec2 vUv; varying vec3 vW;
void main(){
  vec2 q=vUv*2.-1.; float r=length(q);
  vec4 s=texture2D(tMap,vUv);
  float fade=(1.-smoothstep(0.7,1.,uT))*smoothstep(uTime*5.,uTime*5.-0.3,r);
  vec3 light=uSunC*max(uSun.y,0.)*0.8+uSky;
  vec3 col; float a; vec3 em=vec3(0.);
  if(uMode<1.5){
    a=s.a*0.9; col=s.rgb*light*0.5;
    float e=texture2D(tEm,vUv).r;
    float fl=0.75+0.25*sin(uTime*5.+texture2D(uNoise,vUv*2.).r*30.);
    em=uC*e*uK*fl*(1.-smoothstep(0.,0.6,uT))*uGain;
  } else {
    vec4 n=texture2D(uNoise,vW.xz*0.08+uSeed);
    float m=smoothstep(1.,0.35,r+(n.r-0.5)*0.8)*smoothstep(1.,0.8,r);
    vec3 ice=texture2D(tIce,vW.xz*0.25).rgb;
    a=m*(0.15+0.35*n.g*n.a+0.2*n.g); col=mix(vec3(0.75,0.8,0.85),ice,0.3)*light;
  }
  a*=fade; em*=fade;
  gl_FragColor=vec4(col*a+em,a);
}`,
    transparent: true, depthWrite: false, premultipliedAlpha: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
}

/** Ribbon for trails and lightning: uv.x across, uv.y along. */
export function ribbonMaterial(bolt: boolean) {
  return keepAlpha(new THREE.ShaderMaterial({
    uniforms: { uGain: env.uGain, uC: { value: new THREE.Color() }, uA: { value: 1 }, uTime: { value: 0 }, uNoise: { value: textures().noise } },
    vertexShader: RIBBON_V,
    fragmentShader: `uniform vec3 uC; uniform float uA; uniform float uTime; uniform float uGain; uniform sampler2D uNoise; varying vec2 vUv; varying float vA;
      void main(){ float d=abs(vUv.x*2.-1.), x=1.-d;
      ${bolt
        ? 'float core=exp(-d*d*160.); float g=exp(-d*7.)*(1.-d); vec3 c=uC*g*1.4+mix(uC,vec3(1.),0.7)*core*9.; float a=vA*uA;'
        : 'float n=texture2D(uNoise, vec2(vUv.y*2.-uTime*3., vUv.x*0.5)).r; float g=x*x*(0.45+n); vec3 c=mix(uC,uC+vec3(1.),pow(x,6.)*vA)*g; float a=vA*uA;'}
      gl_FragColor=vec4(c*a*uGain,1.);
      ${OUT}}`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  }), true);
}

/** Soft, noise-torn condensation trail. */
export function vaporMaterial() {
  return keepAlpha(new THREE.ShaderMaterial({
    uniforms: { ...env, uC: { value: new THREE.Color(1, 1, 1) }, uA: { value: 0.4 }, uTime: { value: 0 }, uNoise: { value: textures().noise } },
    vertexShader: RIBBON_V,
    fragmentShader: `${ENV_GLSL}
      uniform vec3 uC; uniform float uA; uniform sampler2D uNoise; varying vec2 vUv; varying float vA; varying vec3 vW; varying float vZ;
      void main(){ float x=1.-abs(vUv.x*2.-1.);
      float n=texture2D(uNoise,vW.xz*0.13+vW.y*0.11).r*0.7+texture2D(uNoise,vW.zy*0.5).g*0.4;
      float a=smoothstep(0.,0.8,x*1.1-(1.-vA)*0.5-(n-0.4))*vA*uA*smoothstep(1.,5.,vZ);
      gl_FragColor=vec4(fogged(uC*(uSunC*0.7+uSky*1.2),vZ),a);
      ${OUT}}`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  }));
}

/** Transonic condensation collar: a soft bell of mist with a crisp trailing edge. Geometry runs from y=0 (rear) to y=1 (nose). */
export function coneMaterial() {
  return keepAlpha(new THREE.ShaderMaterial({
    uniforms: { ...env, uA: { value: 0.6 }, uTime: { value: 0 }, uC: { value: new THREE.Color(0.9, 0.92, 0.95) }, uNoise: { value: textures().noise } },
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vWN;
      void main(){ vUv=uv; vec4 mv=modelViewMatrix*vec4(position,1.); vN=normalize(normalMatrix*normal); vWN=normalize(mat3(modelMatrix)*normal); vV=-mv.xyz; gl_Position=projectionMatrix*mv; }`,
    fragmentShader: `${ENV_GLSL}
      uniform float uA,uTime; uniform vec3 uC; uniform sampler2D uNoise; varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vWN;
      void main(){
        float f=abs(dot(normalize(vN),normalize(vV)));
        float n=texture2D(uNoise,vec2(vUv.x*3.,vUv.y*0.6+uTime*1.5)).r;
        float body=smoothstep(0.,0.25+n*0.2,vUv.y)*smoothstep(1.,0.3,vUv.y);
        float a=body*f*f*(0.6+0.8*n)*uA*1.3*softZ(length(vV),1.5)*smoothstep(1.,6.,length(vV));
        float l=dot(normalize(vWN),uSun)*0.5+0.5;
        gl_FragColor=vec4(fogged(uC*(uSunC*(0.35+l*0.6)+uSky*1.1),length(vV)),min(a,1.));
        ${OUT}}`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  }));
}
