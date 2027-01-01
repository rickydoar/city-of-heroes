import * as THREE from 'three';

/**
 * The engine fogs opaque geometry in screen space and draws blended geometry afterwards.
 * When its fog uniforms are reachable, blended bridge geometry (suspenders, lamp glare)
 * evaluates the same atmosphere per vertex so it sits inside the haze and marine fog.
 */
export interface Atmos { uniforms: Record<string, THREE.IUniform>; glsl: string; engine: boolean }

const NONE = 'vec4 bridgeAtmos(vec3 p){ return vec4(0.0,0.0,0.0,1.0); }';

export function engineAtmos(render: unknown): Atmos {
  const pl = (render as any)?.pipeline, f = pl?.fog, a = pl?.atmos;
  if (!f?.uBank || !f.uTongue || !f.tNoise || !f.tSky || !f.uWind || !f.uFogLit || !f.uFogAmb || !a?.uFog) return { uniforms: {}, glsl: NONE, engine: false };
  return {
    engine: true,
    uniforms: { bDir: f.uLightDir ?? { value: new THREE.Vector3(0, 1, 0) }, bBank: f.uBank, bTongue: f.uTongue, bNoise: f.tNoise, bSky: f.tSky, bWind: f.uWind, bLit: f.uFogLit, bAmb: f.uFogAmb, bFog: a.uFog },
    glsl: /* glsl */`
uniform vec4 bBank, bTongue, bFog; uniform sampler2D bNoise; uniform samplerCube bSky; uniform vec2 bWind; uniform vec3 bLit, bAmb, bDir;
float bDen(vec3 p){
  float warp=textureLod(bNoise,p.xz/9000.0+0.3,0.0).r-0.5;
  float x=p.x+warp*2600.0;
  float m=smoothstep(bBank.x+900.0,bBank.x-1400.0,x);
  float ch=1.0-smoothstep(bTongue.y*0.4,bTongue.y*1.3,abs(p.z-bTongue.x+warp*900.0));
  m=clamp(max(m,ch*smoothstep(bBank.x+bTongue.z,bBank.x+bTongue.z-2500.0,x))+bBank.w,0.0,1.0);
  if(m<=0.001) return 0.0;
  vec2 q=p.xz+bWind;
  float n=textureLod(bNoise,q/3200.0,0.0).r, n2=textureLod(bNoise,q/1100.0+0.37,0.0).g;
  float top=bBank.y*(0.35+0.9*n)*mix(0.35,1.0,m)+(n2-0.5)*bBank.y*0.35;
  float h=(top-p.y)/(bBank.y*0.45);
  if(h<=0.0) return 0.0;
  return smoothstep(0.0,1.0,h)*m*smoothstep(0.25,0.6,n+m*0.45);
}
// rgb: in-scattered light, a: transmittance
vec4 bridgeAtmos(vec3 p){
  vec3 d=p-cameraPosition; float dist=length(d); vec3 rd=d/max(dist,1e-3);
  float ya=max(p.y,0.0), yb=max(cameraPosition.y,0.0), dy=yb-ya;
  float ea=exp(-ya/bFog.y), eb=exp(-yb/bFog.y), fa=exp(-ya/bFog.w), fb=exp(-yb/bFog.w);
  float tau=bFog.x*dist*(abs(dy)>1.0?(ea-eb)*bFog.y/dy:ea);
  float tau2=bFog.z*dist*(abs(dy)>1.0?(fa-fb)*bFog.w/dy:fa);
  float T=exp(-tau*tau-tau2);
  vec3 sky=min(textureLod(bSky,normalize(vec3(rd.x,max(rd.y,0.015),rd.z)),1.0).rgb,vec3(8.0));
  vec3 L=sky*(1.0-T);
  if(bBank.z>0.0){
    float len=min(dist,9000.0), st=len/10.0, ft=1.0; vec3 acc=vec3(0.0);
    float c=dot(rd,bDir), ph=0.64/pow(1.36-1.2*c,1.5)*0.25;
    for(int i=0;i<10;i++){
      float t=(float(i)+0.5)*st; vec3 q=cameraPosition+rd*t; float den=bDen(q);
      if(den<0.002) continue;
      float lit=exp(-(bDen(q+bDir*70.0)+bDen(q+bDir*200.0))*1.6);
      vec3 fc=bAmb*(0.55+0.6*clamp(q.y/bBank.y,0.0,1.0))+bLit*lit*(0.55+ph*1.6);
      float k=t*0.00024; fc=mix(fc,sky,1.0-exp(-k*k));
      float a=exp(-den*bBank.z*st*0.95); acc+=ft*(1.0-a)*fc; ft*=a;
    }
    L=L*ft+acc; T*=ft;
  }
  return vec4(L,T);
}`,
  };
}
