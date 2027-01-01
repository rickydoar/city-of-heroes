import * as THREE from 'three';
import { COMMON, premul } from './glsl';

const HEAD = COMMON + /* glsl */ `
uniform vec3 uC1; uniform vec3 uC2; uniform float uA; uniform float uT; uniform float uAge; uniform float uSeed; uniform vec4 uP; uniform float uSteps;
`;
const VARY = /* glsl */ `varying vec3 vP; varying vec3 vN; varying vec3 vV; varying vec2 vUv; varying vec3 vW;`;
const STD_VS = HEAD + VARY + /* glsl */ `
void main(){
  vUv=uv; vP=position;
  vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz;
  vN=normalize(mat3(modelMatrix)*normal);
  vV=normalize(cameraPosition-w.xyz);
  gl_Position=projectionMatrix*viewMatrix*w;
}`;
const LIB = /* glsl */ `
precision highp sampler3D; uniform sampler3D uN3;
float fbm3l(vec3 p){ return texture(uN3,p*0.16).r; }
float fbm3(vec3 p){ return texture(uN3,p*0.16).r*0.68+texture(uN3,p*0.47+0.3).r*0.32; }
vec4 tri(vec3 p, vec3 n, float s){ vec3 w=abs(n); w*=w; w*=w; w/=w.x+w.y+w.z; return nz(p.yz*s)*w.x+nz(p.zx*s+0.3)*w.y+nz(p.xy*s+0.7)*w.z; }
vec3 triT(sampler2D t, vec3 p, vec3 n, float s){ vec3 w=abs(n); w*=w; w*=w; w/=w.x+w.y+w.z; return texture2D(t,p.yz*s).rgb*w.x+texture2D(t,p.zx*s).rgb*w.y+texture2D(t,p.xy*s).rgb*w.z; }
`;
const FS = (body: string) => HEAD + VARY + LIB + /* glsl */ `
void main(){
  vec3 N=normalize(vN), V=normalize(vV);
  float fr=1.-abs(dot(N,V));
  vec4 o=vec4(0.);
  ${body}
  gl_FragColor=o*uA;
}`;

// Raymarched volume inside a unit sphere, drawn on back faces.
const VOL_VS = HEAD + VARY + /* glsl */ `
varying vec3 vRo; varying vec3 vSunL;
void main(){
  vUv=uv; vP=position; vN=normal; vV=normal;
  mat4 inv=inverse(modelMatrix);
  vRo=(inv*vec4(cameraPosition,1.)).xyz; vSunL=normalize(mat3(inv)*uSun);
  vec4 w=modelMatrix*vec4(position,1.); vW=w.xyz;
  gl_Position=projectionMatrix*viewMatrix*w;
}`;
const VOL = (dens: string, shade: string) => HEAD + VARY + LIB + /* glsl */ `
varying vec3 vRo; varying vec3 vSunL;
${dens}
void main(){
  vec3 rd=normalize(vP-vRo);
  float b=dot(vRo,rd), c=dot(vRo,vRo)-1., h=b*b-c;
  if(h<0.)discard; h=sqrt(h);
  float t0=max(-b-h,0.), t1=-b+h;
  float steps=uSteps; float dt=(t1-t0)/steps;
  float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
  float t=t0+dt*j; vec4 acc=vec4(0.);
  for(int i=0;i<48;i++){
    if(float(i)>=steps||acc.a>0.97)break;
    vec3 p=vRo+rd*t; t+=dt;
    ${shade}
  }
  gl_FragColor=acc*uA;
}`;

const BILL_VS = HEAD + VARY + `void main(){ vUv=uv; vP=position; vN=vec3(0.,0.,1.); vV=vN; vW=(modelMatrix*vec4(0.,0.,0.,1.)).xyz;
  vec4 c=viewMatrix*vec4(vW,1.); float s=length(modelMatrix[0].xyz); float sy=length(modelMatrix[1].xyz);
  c.xy+=position.xy*vec2(s,sy); c.z+=min(uP.z,max(0.,-c.z-1.)); gl_Position=projectionMatrix*c; }`;

/** Tube along +Y bent in the vertex shader. uP: x=length y=thickness z=curl w=writhe */
const TENDRIL_VS = HEAD + VARY + /* glsl */ `
uniform vec3 uBend;
vec3 curve(float t){
  float ph=uSeed*20.;
  vec3 c=vec3(0.,t*uP.x,0.)+uBend*t*t;
  float cu=uP.z*uP.x;
  c.z+=cu*(t*t*0.6-t*t*t*t*0.25); c.y-=cu*t*t*t*0.4;
  float w=uP.w*uP.x*0.1*t;
  c.x+=sin(t*4.+uTime*2.6+ph)*w+sin(t*9.-uTime*1.7+ph)*w*0.3; c.z+=cos(t*3.5+uTime*2.1+ph*1.3)*w;
  return c;
}
void main(){
  vUv=uv; vP=position;
  float t=position.y, tt=t*uT;
  vec3 c=curve(tt); vec3 d=normalize(curve(tt+0.02)-c+vec3(0.,1e-4,0.));
  vec3 s=normalize(cross(d,vec3(0.3,0.1,1.))); vec3 b=cross(d,s);
  float an=atan(position.z,position.x);
  float lump=textureLod(uNoise,vec2(an/TAU*2.+uSeed,t*1.5-uTime*0.3),0.).r;
  float rad=uP.y*pow(max(1.-t,0.),0.9)*(0.7+0.6*lump)*(1.+1.2*exp(-t*10.))+0.004;
  vec3 n=s*position.x+b*position.z;
  vec4 w=modelMatrix*vec4(c+n*rad,1.); vW=w.xyz;
  vN=normalize(mat3(modelMatrix)*n); vV=normalize(cameraPosition-w.xyz);
  gl_Position=projectionMatrix*viewMatrix*w;
}`;

export type ShellKind = 'orb' | 'void' | 'cloud' | 'shield' | 'pillar' | 'vortex' | 'decal' | 'flare' | 'tendril' | 'wraith' | 'disc' | 'spikes' | 'distort';
interface Def { vs?: string; fs: string; side?: THREE.Side; geo: () => THREE.BufferGeometry; solid?: boolean; order?: number }

const sphere = () => new THREE.IcosahedronGeometry(1, 4);

const defs: Record<ShellKind, Def> = {
  // roiling plasma core
  orb: {
    geo: sphere, vs: VOL_VS, side: THREE.BackSide,
    fs: VOL(`float D(vec3 p){ vec3 q=p; q.xz=rot(uTime*1.8+p.y*2.)*q.xz; return fbm3l(q*3.+vec3(uSeed,-uTime*2.5,0.)); }`, `
      float r=length(p); float n=D(p);
      float d=sat((0.62-r)*3.+(n-0.5)*3.2)*smoothstep(1.,0.7,r);
      float h=d*(0.5+1.3*sat(1.-r*1.6))*(0.6+n);
      acc.rgb+=ramp(h*1.2,uC2,uC1)*dt*2.5*(1.-acc.a);
      acc.a+=d*dt*1.2;`),
  },
  // light-eating core wrapped in smoke
  void: {
    geo: sphere, vs: VOL_VS, side: THREE.BackSide,
    fs: VOL(`float D(vec3 p){ float r=length(p); vec3 q=p; q.xz=rot(uTime*1.2+r*4.)*q.xz; q.xy=rot(r*2.)*q.xy; return fbm3l(q*3.2+uSeed); }`, `
      float r=length(p); float n=D(p);
      float core=smoothstep(0.46,0.38,r);
      float d=max(core,sat((n-0.42)*4.)*smoothstep(1.,0.45,r)*0.8);
      float x=(r-0.47)*10.; float rim=exp(-x*x)*smoothstep(0.4,0.7,n)*1.5;
      float a=1.-exp(-d*dt*9.);
      vec3 c=uC1*(uAmb+uSunCol*0.4*sat(dot(p,vSunL)+0.5))*2.+uC2*rim*0.9;
      acc.rgb+=(1.-acc.a)*c*a+uC2*rim*dt*0.8*(1.-acc.a); acc.a+=(1.-acc.a)*a;`),
  },
  // lingering volumetric cloud. uC1 albedo, uC2 inner glow, uP.x density, uP.y flatten, uP.z swirl
  cloud: {
    geo: sphere, vs: VOL_VS, side: THREE.BackSide,
    fs: VOL(``, `
      float r=length(p);
      vec3 q=p; q.xz=rot(uTime*uP.z*(1.5-r))*q.xz;
      float n=fbm3(q*2.4+vec3(uSeed,-uTime*0.25,uTime*0.1));
      float d=sat((0.85-r)*2.5+(n-0.55)*4.-uT*2.)*smoothstep(1.,0.7,r)*uP.x;
      if(d>0.01){
        float a=1.-exp(-d*dt*5.);
        float l=sat(dot(p,vSunL)*0.8+0.4)*(0.3+n*1.4);
        float g=smoothstep(0.5,0.2,r)*(0.5+n);
        vec3 c=uC1*(uAmb*0.8+uSunCol*l)+uC2*g*0.5;
        acc.rgb+=(1.-acc.a)*c*a; acc.a+=(1.-acc.a)*a;
      }`),
  },
  // thin-film interference barrier
  shield: {
    geo: sphere, side: THREE.DoubleSide,
    fs: FS(`
      vec3 p=normalize(vP);
      vec4 n=tri(p+vec3(0.,uTime*0.15,0.),p,0.5); vec4 m=tri(p*1.5+n.r*0.3-uTime*0.1,p,0.8);
      float f=pow(fr,3.);
      vec3 film=0.5+0.5*cos(TAU*(fr*1.5+n.r*1.5+vec3(0.,0.33,0.67)));
      float caus=pow(m.g,6.);
      float rip=uT*(0.5+0.5*sin(fr*30.-uTime*20.));
      vec3 c=mix(uC1,film*length(uC1)*0.6,0.35);
      o=vec4(c*(f*0.45+caus*(0.03+f*0.8)+rip*0.5*(0.3+caus*2.))+uC2*f*0.15,f*0.06);`),
  },
  pillar: {
    geo: () => new THREE.CylinderGeometry(1, 1, 1, 40, 8, true).translate(0, 0.5, 0),
    side: THREE.DoubleSide,
    fs: FS(`
      vec2 q=vec2(vUv.x*2.,vUv.y*1.2-uTime*uP.x);
      float w=nz(q+uSeed).r; float n=flow(vec2(vUv.y*0.8-uTime*uP.x,vUv.x*2.+w*0.2)); float f=nz(vec2(vUv.x*4.,vUv.y*0.3-uTime*uP.x*2.)+uSeed).g;
      float face=1.-fr;
      float vf=smoothstep(0.,0.04,vUv.y)*(1.-smoothstep(0.3,1.,vUv.y+ (w-0.5)*0.4));
      if(uP.y>0.5){
        float d=smoothstep(0.1,0.7,face*1.3*vf-(1.-n)*1.1+0.1);
        o=vec4((uC1*(uAmb+uSunCol*0.5*sat(dot(N,uSun)+0.5))*2.*(0.5+n)+uC2*pow(f,8.)*0.8)*d,d*0.9);
      } else {
        float h=(pow(face,3.)*(n*n*w*4.)+pow(f,8.)*face*0.5)*vf*(1.-uT*0.8);
        o=vec4(ramp(h,uC2,uC1),0.);
      }`),
  },
  vortex: {
    geo: () => {
      const pts: THREE.Vector2[] = [];
      for (let i = 0; i <= 16; i++) { const t = i / 16; pts.push(new THREE.Vector2(0.3 + 0.7 * t * t, t)); }
      return new THREE.LatheGeometry(pts, 48);
    },
    side: THREE.DoubleSide,
    fs: FS(`
      vec2 q=vec2(vUv.x*2.+vUv.y-uTime*0.6,vUv.y*0.7-uTime*0.4);
      float w=flow(q*0.5+uSeed)*0.6+nz(q+uSeed).r*0.4; vec4 m=nz(q*vec2(1.,2.)+w*0.3); m.a=flow(q+w*0.2);
      float vf=smoothstep(0.,0.15,vUv.y)*(1.-smoothstep(0.5,1.,vUv.y));
      float d=smoothstep(0.35,0.75,(w*0.7+m.a*0.5))*vf*smoothstep(1.,0.3,fr);
      if(uP.y>0.5) o=vec4((uC1*(uAmb+uSunCol*0.6*sat(dot(N,uSun)+0.6))*2.*(0.4+m.r)+uC2*pow(m.g,8.)*0.7)*d,d*0.85);
      else o=vec4(ramp(d*(0.4+pow(m.g,4.)),uC2,uC1)*0.8,0.);`),
  },
  // uP.x: 0 scorch, 1 ink seep, 2 charged ground, 3 dust/pressure wave, 4 light pool, 5 frost
  decal: {
    geo: () => new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
    side: THREE.DoubleSide, order: 1,
    fs: FS(`
      vec2 p=vUv*2.-1.; float r=length(p); if(r>1.)discard;
      int k=int(uP.x+0.5);
      vec4 n=nz(p*0.5+uSeed); vec4 m=nz(p*1.7+uSeed*1.3);
      vec3 sc=texture2D(uScorch,vUv).rgb;
      vec3 rock=texture2D(uRock,vW.xz*0.35).rgb; float rl=dot(rock,vec3(0.33));
      vec3 rn=texture2D(uRockN,vW.xz*0.35).xyz*2.-1.;
      vec3 gn=normalize(vec3(rn.x,1.,-rn.y));
      float lam=sat(dot(gn,uSun));
      if(k==0){
        float mask=sat(sc.r*1.1);
        float heat=pow(1.-uT,2.5);
        float fl=0.75+0.25*sin(uTime*3.+n.r*12.);
        vec3 hot=ramp(sc.g*1.6*heat*fl*(0.5+n.r)*smoothstep(0.9,0.2,r),uC2,uC1);
        o=vec4(vec3(0.012)*(uAmb+uSunCol*lam)*mask+hot,sat(mask)*0.88);
      } else if(k==1){
        vec2 s=rot(uTime*0.15*(1.2-r)+n.r)*p;
        float w=nz(s*0.45+uSeed).r; float w2=nz(s*1.1+w*0.4-uTime*0.03).a;
        float body=(1.-r)*1.3+sc.r*0.6-(w*0.9+w2*0.4)-0.25;
        float d=smoothstep(0.,0.35,body);
        vec3 H=normalize(uSun+V); float spec=pow(sat(dot(normalize(gn+vec3(w-0.5,0.,w2-0.5)*0.6),H)),60.);
        float vein=pow(nz(s*0.8+w*0.5).g,14.)*smoothstep(0.4,0.9,body)*0.5;
        o=vec4((uC1*(uAmb+uSunCol*lam)*1.5+uSunCol*spec*0.25+uC2*vein*0.6)*d,d*0.94);
      } else if(k==2){
        float reach=smoothstep(uT,uT-0.3,r);
        float fl=0.6+0.4*sin(uTime*23.+n.r*20.);
        float pulse=0.5+0.5*sin(r*14.-uTime*6.+n.r*5.);
        float h=(sc.g*1.8+smoothstep(0.5,1.,sc.r)*0.35*(0.5+m.r))*(0.6+pulse*0.6)*reach*fl;
        o=vec4(ramp(h,uC2,uC1),max(uP.y,0.5)*sc.r*0.8*reach);
      } else if(k==3){
        float R=0.1+0.85*(1.-(1.-uT)*(1.-uT));
        float an=atan(p.y,p.x)/TAU;
        float st=nz(vec2(an*4.,r*0.3-uT*0.5)+uSeed).r;
        float x=(r-R+(n.r-0.5)*0.2)/(0.08+0.1*uT);
        float g=exp(-x*x*0.5)*smoothstep(0.4,0.9,st+m.a*0.3);
        o=vec4(ramp(g*(1.-uT)*0.8,uC2,uC1),0.);
      } else if(k==4){
        float g=1./(1.+r*r*16.)-0.0588; o=vec4(uC1*max(g,0.)*(0.5+rl*2.),0.);
      } else {
        float mask=smoothstep(0.,0.3,(1.-r)*1.2+sc.r*0.5-n.r*0.8-m.a*0.3)*smoothstep(uT*1.3,uT*1.3-0.3,r);
        float cr=pow(m.g,5.);
        vec3 c=mix(vec3(0.55,0.65,0.75),uC1,0.3)*(uAmb+uSunCol*lam)*(0.5+rl*1.5)+uC2*cr*0.4;
        o=vec4(c*mask*0.85,mask*0.85);
      }`),
  },
  // uP.x: 0 optical glare, 1 smoke halo, 2 eclipse corona
  flare: {
    geo: () => new THREE.PlaneGeometry(2, 2), vs: BILL_VS, order: 8,
    fs: FS(`
      vec2 p=vUv*2.-1.; float r=length(p);
      if(uP.x<0.5){
        vec3 f=texture2D(uFlare,rot(uSeed)*p*0.5+0.5).rgb; float s=texture2D(uFlare,vUv).r;
        float g=exp(-r*6.)*0.8+exp(-r*18.);
        float e=1.-smoothstep(0.7,1.,max(abs(p.x),abs(p.y)));
        o=vec4((uC2*exp(-r*5.)*0.15*(1.-sat(r))+uC1*(g*0.6+f.g*1.5)+mix(uC1,vec3(1.5),0.3)*s*uP.y+vec3(1.5)*exp(-r*40.))*e,0.);
      } else if(uP.x<1.5){
        vec2 uv=rot(uSeed+uTime*0.2)*p*0.5+0.5;
        float s=spr(uv,uSeed*4.).g, s2=spr(rot(-uTime*0.5+2.)*p*0.45+0.5,uSeed*4.+1.).g;
        float d=sat(s*1.4+s2*1.2);
        o=vec4((uC1*(uAmb+uSunCol*0.5)*2.+uC2*exp(-r*6.)*0.6)*d,d*0.92);
      } else {
        if(r>1.)discard;
        float an=atan(p.y,p.x)/TAU; float x=r-0.42;
        float rays=nz(vec2(an*3.+uSeed,uTime*0.03)).r; float fine=nz(vec2(an*12.,r*0.2-uTime*0.05)).a;
        float cor=x>0.?(exp(-x*(9.-rays*6.))*(0.5+fine)+exp(-x*3.)*0.15)*(1.-smoothstep(0.75,1.,r)):0.;
        float prom=x>0.?exp(-x*40.)*smoothstep(0.5,0.8,nz(vec2(an*6.,uTime*0.05)).r):0.;
        float disc=smoothstep(0.004,-0.004,x);
        vec2 dp=p-vec2(0.3,0.295); float diamond=exp(-length(dp)*14.)*uP.y;
        o=vec4(mix(uC1*0.6,vec3(1.2,1.15,1.1),exp(-max(x,0.)*25.))*cor*0.8+uC2*prom*2.+vec3(2.,1.9,1.7)*diamond,disc);
      }`),
  },
  tendril: {
    geo: () => new THREE.CylinderGeometry(1, 1, 1, 14, 40, true).translate(0, 0.5, 0),
    vs: TENDRIL_VS, solid: true,
    fs: FS(`
      vec2 q=vec2(vUv.x*2.,vUv.y*3.-uTime*0.25)+uSeed;
      vec3 tex=texture2D(uRock,q*0.7).rgb; vec3 nm=texture2D(uRockN,q*0.7).xyz*2.-1.;
      vec3 Nb=normalize(N+nm*0.7);
      float lam=sat(dot(Nb,uSun)); vec3 H=normalize(uSun+V);
      float spec=pow(sat(dot(Nb,H)),48.)*0.8+pow(sat(dot(Nb,H)),8.)*0.06;
      float n=nz(q*vec2(0.5,0.6)-vec2(0.,uTime*0.3)).r;
      float dis=smoothstep(0.55,1.,vUv.y)*0.9+ (1.-uA);
      float m=n-dis+0.15; if(m<0.)discard;
      float vein=pow(nz(q*0.8).g,16.)*smoothstep(0.5,0.,vUv.y);
      vec3 alb=uC1*2.+tex*0.015;
      vec3 c=alb*(uAmb+uSunCol*lam)+uSunCol*spec*0.35+uAmb*pow(fr,4.)*0.35+uC2*(vein*0.6+smoothstep(0.08,0.,m)*0.5);
      o=vec4(c,1.)/max(uA,0.001);`),
  },
  spikes: {
    geo: () => shardGeo(), solid: true,
    fs: FS(`
      vec3 tex=triT(uRock,vP+uSeed,N,0.9); vec3 nm=triT(uRockN,vP+uSeed,N,0.9)*2.-1.;
      vec3 Nb=normalize(N+nm*0.8);
      float lam=sat(dot(Nb,uSun)); float spec=pow(sat(dot(Nb,normalize(uSun+V))),40.);
      float tl=dot(tex,vec3(0.33));
      float vein=(1.-smoothstep(0.02,0.07,tl))*smoothstep(0.7,0.,vP.y);
      vec3 alb=mix(tex*0.8+uC1*0.3,tex*0.12+uC1,uP.x);
      vec3 c=alb*(uAmb+uSunCol*lam*1.2)+uSunCol*spec*mix(1.5,0.6,uP.x)+uC2*vein*(1.-uT)*(1.-uT);
      o=vec4(c,1.);`),
  },
  wraith: {
    geo: () => new THREE.PlaneGeometry(1.65, 2.2, 1, 8).translate(0, 1.05, 0), order: 3, side: THREE.DoubleSide,
    vs: HEAD + VARY + `void main(){ vUv=uv; vP=position; vN=vec3(0.,0.,1.); vV=vN;
      vec3 c=(modelMatrix*vec4(0.,0.,0.,1.)).xyz; float s=length(modelMatrix[0].xyz);
      vec3 to=cameraPosition-c; to.y=0.; to=normalize(to+vec3(1e-4,0.,0.)); vec3 rt=vec3(to.z,0.,-to.x);
      float sway=sin(uTime*1.7+position.y*2.+uSeed)*0.06*(1.2-uv.y);
      vW=c+(rt*(position.x+sway)+vec3(0.,position.y,0.))*s;
      gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.); }`,
    fs: FS(`
      vec2 q=vec2(vUv.y*0.8-uTime*0.25,vUv.x*0.8+uSeed);
      float f1=flow(q), f2=flow(q*1.7+0.5);
      vec2 w=(vec2(f1,f2)-0.5)*(0.03+0.08*(1.-vUv.y)+uT*0.2);
      float l=texture2D(uShade,vUv+w).r;
      float d=smoothstep(0.02,0.5,l-uT*f1*0.9);
      d*=smoothstep(0.,0.25,vUv.y);
      if(d<0.01)discard;
      vec2 e=vec2(abs(vUv.x-0.5)-0.022,vUv.y-0.815);
      float eye=exp(-dot(e,e)*9000.)*(1.-uT);
      o=vec4((uC1*2.+uAmb*0.05)*(0.4+l*1.6)*d+uC2*l*l*0.12*d+mix(uC2,vec3(2.),0.4)*eye*1.5,d*0.95);`),
  },
  disc: {
    geo: () => new THREE.RingGeometry(0.3, 1, 72, 4).rotateX(-Math.PI / 2),
    side: THREE.DoubleSide,
    fs: FS(`
      float r=length(vP.xz); float an=atan(vP.z,vP.x)/TAU; float k=(r-0.3)/0.7;
      float sp=uTime*(0.5-k*0.3);
      float n=nz(vec2(an*2.+sp+k,k*1.5)+uSeed).r; float m=nz(vec2(an*3.+sp*1.3+k*2.,k*4.)).a;
      float prof=smoothstep(0.,0.08,k)*pow(1.-sat(k),1.5);
      float dop=0.65+0.35*cos(an*TAU+uSeed);
      float s=prof*(n*1.2+m*0.8-0.3)*dop;
      if(uP.x>0.5){ float d=smoothstep(0.05,0.5,s); o=vec4((uC1*(uAmb+uSunCol*0.4)*2.+uC2*exp(-k*6.)*1.5*dop)*d+uC2*exp(-k*14.)*prof,d*0.9);}
      else o=vec4(ramp(max(s,0.)*1.3,uC2,uC1),0.);`),
  },
  // screen refraction. uP.x: 0 shock ring, 1 lens, 2 haze. uP.y strength
  distort: {
    geo: () => new THREE.PlaneGeometry(2, 2), vs: BILL_VS, order: 0,
    fs: HEAD + VARY + /* glsl */ `
    uniform sampler2D uScene; uniform vec2 uRes; varying vec3 vC;
    void main(){
      vec2 p=vUv*2.-1.; float r=length(p); if(r>1.)discard;
      vec2 dir=p/max(r,1e-3); vec2 off=vec2(0.); float n=nz(p*0.8+uSeed+uTime*0.3).r-0.5;
      float s=uP.y*uA;
      if(uP.x<0.5){ float R=0.2+0.7*(1.-(1.-uT)*(1.-uT)); float x=(r-R+n*0.2)/0.16; off=-dir*exp(-x*x)*(1.-uT)*(1.-smoothstep(0.8,1.,r)); }
      else if(uP.x<1.5){ float f=smoothstep(1.,0.2,r); off=-dir*f*f*1.5+vec2(-dir.y,dir.x)*f*0.6; }
      else { vec2 q=vec2(nz(p*1.2+vec2(uSeed,-uTime*0.8)).r,nz(p*1.2+vec2(3.1,-uTime*0.7)).r)-0.5; off=q*2.*smoothstep(1.,0.3,r); }
      vec2 uv=gl_FragCoord.xy/uRes; vec2 o2=off*s*0.04;
      float m=sat(length(off)*8.)*step(0.001,s);
      if(m<0.01)discard;
      vec3 c=vec3(texture2D(uScene,uv+o2).r,texture2D(uScene,uv+o2*1.04).g,texture2D(uScene,uv+o2*1.08).b);
      gl_FragColor=vec4(c*m,m);
    }`,
  },
};
defs.distort.fs = defs.distort.fs.replace('varying vec3 vC;', '');

/** Irregular fractured shards. */
function shardGeo() {
  let s = 11; const R = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const pos: number[] = [];
  const one = (m: THREE.Matrix4, h: number, w: number) => {
    const sides = 6, rings = 5, ph = R() * 6;
    const rad = Array.from({ length: sides }, () => 0.6 + R() * 0.6);
    const grid: THREE.Vector3[][] = [];
    const bend = (R() - 0.5) * 0.4;
    for (let j = 0; j <= rings; j++) {
      const t = j / rings, row: THREE.Vector3[] = [];
      const prof = Math.pow(1 - t, 0.8);
      for (let i = 0; i < sides; i++) {
        const a = ph + (i / sides) * 6.283 + t * 0.4, rr = w * rad[i] * prof * (0.8 + R() * 0.4) + 0.002;
        row.push(new THREE.Vector3(Math.cos(a) * rr + bend * t * t * h, (t - 0.08) * h + (R() - 0.5) * 0.08 * h, Math.sin(a) * rr * 0.7).applyMatrix4(m));
      }
      grid.push(row);
    }
    for (let j = 0; j < rings; j++) for (let i = 0; i < sides; i++) {
      const a = grid[j][i], b = grid[j][(i + 1) % sides], c = grid[j + 1][i], d = grid[j + 1][(i + 1) % sides];
      for (const v of [a, c, b, b, c, d]) pos.push(v.x, v.y, v.z);
    }
  };
  for (let i = 0; i < 11; i++) {
    const a = i * 2.4 + R(), d = i ? 0.25 + R() * 0.75 : 0, h = i ? (1.3 - d * 0.7) * (0.6 + R() * 0.6) : 1.7;
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(Math.sin(a) * d * 0.8, 0, -Math.cos(a) * d * 0.8)).setPosition(Math.cos(a) * d, 0, Math.sin(a) * d);
    one(m, h, 0.12 + h * 0.16);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  return g;
}

const geoCache = new Map<ShellKind, THREE.BufferGeometry>();
export interface ShellUniforms {
  [k: string]: THREE.IUniform;
  uC1: { value: THREE.Color }; uC2: { value: THREE.Color }; uA: { value: number }; uT: { value: number };
  uAge: { value: number }; uSeed: { value: number }; uP: { value: THREE.Vector4 }; uBend: { value: THREE.Vector3 };
}
export type ShellMesh = THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> & { u: ShellUniforms; kind: ShellKind };

export function makeShell(kind: ShellKind, shared: Record<string, THREE.IUniform>): ShellMesh {
  const d = defs[kind];
  let g = geoCache.get(kind);
  if (!g) { g = d.geo(); geoCache.set(kind, g); }
  const u: ShellUniforms = {
    ...shared, uC1: { value: new THREE.Color() }, uC2: { value: new THREE.Color() }, uA: { value: 1 }, uT: { value: 0 },
    uAge: { value: 0 }, uSeed: { value: Math.random() * 10 }, uP: { value: new THREE.Vector4() }, uBend: { value: new THREE.Vector3() },
  };
  const mat = new THREE.ShaderMaterial({ ...premul, vertexShader: d.vs ?? STD_VS, fragmentShader: d.fs, uniforms: u, side: d.side ?? THREE.FrontSide });
  if (d.solid) mat.depthWrite = true;
  if (d.side === THREE.DoubleSide) mat.forceSinglePass = true;
  const m = new THREE.Mesh(g, mat) as unknown as ShellMesh;
  m.u = u; m.kind = kind; m.frustumCulled = false;
  m.renderOrder = d.order ?? (d.solid ? 2 : 5);
  return m;
}
