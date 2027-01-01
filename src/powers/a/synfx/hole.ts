import * as THREE from 'three';
import type { Vec3 } from '@/contracts';
import type { SynFx } from './core';
import { shader, type Hue } from './glsl';

const vert = /* glsl */`
varying vec2 vUv;
void main(){
  vUv=position.xy; float s=length(modelMatrix[0].xyz);
  vec4 mv=viewMatrix*modelMatrix*vec4(0,0,0,1); mv.xy+=position.xy*s;
  gl_Position=projectionMatrix*mv;
  float pull=min(s*.45,max(0.,-mv.z-1.));
  vec4 q=projectionMatrix*vec4(mv.xyz*((-mv.z-pull)/max(-mv.z,.5)),1.);
  gl_Position.z=q.z/q.w*gl_Position.w;
}`;

// Units are shadow radii. The far side of the disc is drawn bent over and under the shadow.
const frag = /* glsl */`
varying vec2 vUv; uniform vec3 uMid,uDeep; uniform float uA,uT,uHeat,uTilt,uSeed;
const float EXT=5.;
vec2 gas(float r, float an, float o){
  float om=2.2/pow(max(r,1.),1.3);
  float lr=log(max(r,.5));
  vec2 acc=vec2(0.);
  for(int i=0;i<2;i++){
    float ph=fract(uT*.2+float(i)*.5), w=1.-abs(ph*2.-1.);
    float a=an/6.2832+ph*5.*om*.35+lr*.7+float(i)*.41+o;
    float n=nzl(vec2(a,lr*1.3+uSeed)).r;
    float f=nzl(vec2(a*2.,lr*5.+n*.2+uSeed)).b;
    float l=nzl(vec2(a,lr*9.+n*.15)).g;
    acc+=vec2(n*.5+f*.5,l)*w;
  }
  return acc;
}
vec4 disc(float r, float an, float dop, float o){
  float x=(r-1.45)/3.4; if(x<0.||x>1.) return vec4(0.);
  vec2 g=gas(r,an,o);
  float n=sat((g.x-.5)*2.6+.5), l=smoothstep(.45,.95,g.y);
  float prof=smoothstep(0.,.08,x)*pow(1.-x,1.4);
  float d=prof*(.25+n*1.1+l*.7);
  float t=(pow(1.-x,1.8)*.95+d*.45)*dop*uHeat;
  vec3 c=ramp(t,uMid,uDeep)*sat(d*1.6);
  return vec4(c,sat(d*2.2)*.95);
}
void main(){
  vec2 q=rot2(uTilt)*(vUv*EXT); float r=length(q); if(r>EXT) discard;
  float an=atan(q.y,q.x);
  float dop=1.-.28*q.x/max(r,1.);
  // halo of darkened air so the light holds up against a bright sky
  float veil=smoothstep(3.6,1.,r)*.4;
  vec3 col=uDeep*exp(-max(r-1.,0.)*1.3)*.5*uHeat*(1.-smoothstep(3.,5.,r)); float a=veil;
  // lensed far side
  float w=mix(.4,1.,smoothstep(-.6,.6,q.y));
  float lr=1.45+(r-1.08)*3.4/w;
  vec4 back=disc(lr,an*(q.y>0.?1.:-1.),dop,.3);
  col=col*(1.-back.a)+back.rgb; a=a+(1.-a)*back.a;
  // shadow and photon ring
  float sh=smoothstep(1.02,.98,r);
  col*=1.-sh; a=max(a,sh);
  float ring=exp(-sq((r-1.04)/.022))+exp(-sq((r-1.1)/.08))*.25;
  col+=ramp(1.25*dop*uHeat,uMid,uDeep)*ring*(.8+.4*nzl(vec2(an/6.2832*3.+uT*.3,.2)).r);
  // the disc itself
  vec2 p=vec2(q.x,q.y/.2); float pr=length(p);
  vec4 f=disc(pr,atan(p.y,p.x),dop,0.);
  float vis=q.y<0.?1.:smoothstep(.95,1.1,r);
  f*=vis;
  col=col*(1.-f.a)+f.rgb; a=a+(1.-a)*f.a;
  float e=uA*smoothstep(EXT,EXT*.85,r);
  gl_FragColor=vec4(col*uGain*e,a*e); OUT;
}`;

let geo: THREE.PlaneGeometry | null = null;

/** Black hole with a crisp shadow and a lensed accretion disc. `r` is the shadow radius. */
export function hole(fx: SynFx, at: Vec3, h: Hue, tilt = 0.15, over = false) {
  geo ??= new THREE.PlaneGeometry(2, 2);
  const u = { uMid: { value: h.mid }, uDeep: { value: h.deep }, uA: { value: 0 }, uT: { value: 0 }, uHeat: { value: 1 }, uTilt: { value: tilt }, uSeed: { value: Math.random() * 5 } };
  const m = new THREE.Mesh(geo, shader(vert, frag, u));
  m.position.copy(at); m.frustumCulled = false; m.renderOrder = over ? 28 : 18; fx.root.add(m);
  return {
    set(r: number, a: number, heat: number, dt: number) { m.scale.setScalar(Math.max(0.01, r * 5)); u.uA.value = a; u.uHeat.value = heat; u.uT.value += dt; },
    stop() { m.removeFromParent(); m.material.dispose(); },
  };
}
