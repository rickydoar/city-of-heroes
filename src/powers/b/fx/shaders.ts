import { FLIP, MESH_HEAD } from './glsl';

export type Blend = 'add' | 'alpha' | 'premul';
export interface ShaderDef { frag: string; vert?: string; geo: 'sphere' | 'plane' | 'tube' | 'quad' | 'cone' | 'wall' | 'any'; blend: Blend; side?: 'front' | 'back' | 'double'; order?: number; refract?: boolean }

const HEAD = `${MESH_HEAD}
${FLIP}
uniform sampler2D uScene; uniform vec2 uRes; uniform float uHasScene; uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uAmb;
float fbm2(vec2 p){ return nz(p).r*.55+nz(p*2.7+.31).g*.3+nz(p*6.1+.7).g*.15; }
vec3 scene(vec2 off){ vec2 uv=gl_FragCoord.xy/uRes; return texture2D(uScene,clamp(uv+off,vec2(.001),vec2(.999))).rgb; }
vec3 sceneCA(vec2 off, float ca){ return vec3(scene(off*(1.+ca)).r, scene(off).g, scene(off*(1.-ca)).b); }
`;
const out = (body: string, pre = '') => `${HEAD}${pre}
void main(){ vec3 col=vec3(0.); float a=0.;
${body}
#ifdef ADD
gl_FragColor=vec4(max(col,0.)*max(a,0.)*uAlpha*uPower,1.);
#else
gl_FragColor=vec4(max(col,0.)*uAlpha,sat(a)*uAlpha);
#endif
}`;
/** Refractive surface: body sets `off` (screen offset), `mask`, emissive `col`. */
const refr = (body: string, pre = '') => `${HEAD}${pre}
void main(){ vec3 col=vec3(0.); vec2 off=vec2(0.); float mask=0.; float ca=.03; float dim=1.;
${body}
mask=sat(mask)*uAlpha; col=max(col,0.)*uPower*uAlpha;
if(uHasScene>.5){ gl_FragColor=vec4(sceneCA(off*uAlpha,ca)*dim*mask+col,mask); }
else { gl_FragColor=vec4(col+(1.-dim)*vec3(0.),mask*(1.-dim)*.8+mask*.06); }
}`;
const TRI = `vec4 tri(vec3 p){ vec3 w=abs(normalize(vL+1e-4)); w=w*w; w/=w.x+w.y+w.z; return nz(p.yz)*w.x+nz(p.xz)*w.y+nz(p.xy)*w.z; }
vec2 vn(){ return (viewMatrix*vec4(normalize(vN),0.)).xy; }`;

const BILLBOARD = /* glsl */ `
varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vL; varying vec3 vW;
void main(){ vUv=uv; float s=length(modelMatrix[0].xyz); vW=(modelMatrix*vec4(0,0,0,1)).xyz;
  vec4 mv=viewMatrix*vec4(vW,1.); vN=vec3(s*projectionMatrix[0][0]*.5, s*projectionMatrix[1][1]*.5, 0.)/max(-mv.z,.1); vV=vec3(0,0,1); vL=position;
  mv.xy+=position.xy*s; gl_Position=projectionMatrix*mv; }`;

export const SHADERS = {
  /** Pressure shell: refracts the scene, faint turbulent filaments at the rim. */
  shell: { geo: 'sphere', blend: 'premul', side: 'front', refract: true, frag: refr(`
    float d=sat(dot(normalize(vN),normalize(vV))); float f=1.-d;
    vec3 p=vL*.6; p.xz=rot(uTime*.9+p.y)*p.xz;
    vec4 n=tri(p+vec3(0.,-uTime*.3,uSeed)); vec4 m=tri(p*2.3+uTime*.2);
    float edge=smoothstep(0.,.25,d);
    off=vn()*(.02+.06*f*f)*( .5+n.r)+ (n.rg-.5)*.03;
    mask=edge*(.5+.5*f);
    float fil=smoothstep(.62,1.,m.b)*smoothstep(.35,.7,n.r);
    col=(uA*pow(f,3.)*.35+mix(uB,uA,.5)*fil*(.15+f)*.9)*edge; ca=.04;`, TRI) },
  /** Held barrier: layered refraction with crawling interference. */
  barrier: { geo: 'sphere', blend: 'premul', side: 'front', refract: true, frag: refr(`
    float d=sat(dot(normalize(vN),normalize(vV))); float f=1.-d;
    vec3 p=vL*.7;
    vec4 n=tri(p+vec3(uSeed,uTime*.08,0.)); vec4 m=tri(p*1.9-vec3(0.,uTime*.12,uTime*.05));
    float caus=pow(sat(1.-abs(n.r-m.r)*5.),6.);
    float rip=sin(vL.y*30.+n.r*8.-uTime*6.)*.5+.5;
    float edge=smoothstep(0.,.15,d);
    off=vn()*.05*f*f+(n.rg-.5)*(.012+uParam*.05);
    mask=edge;
    col=(uA*pow(f,4.)*.7+mix(uA,uB,caus)*caus*(.08+f*.6+uParam*1.5)+uB*rip*uParam*.3*f)*edge;`, TRI) },
  /** Incandescent turbulent core. */
  plasma: { geo: 'sphere', blend: 'add', side: 'front', frag: out(`
    float d=sat(dot(normalize(vN),normalize(vV)));
    vec3 p=vL*.55; p.xy=rot(uTime*1.6+p.z*2.5)*p.xy;
    vec4 n=tri(p+vec3(uTime*.3,uSeed,-uTime*.25));
    vec4 m=tri(p*2.1+n.r*.4-uTime*.5);
    float t=sat(d*1.1+(n.r-.5)*1.3)*( .35+m.b*1.1);
    t*=smoothstep(0.,.4,d);
    col=heat(t*1.25,uB,uA); a=t*1.3;`, TRI) },
  void: { geo: 'sphere', blend: 'premul', side: 'front', frag: out(`
    float d=sat(dot(normalize(vN),normalize(vV)));
    vec3 p=vL*.5; p.xz=rot(uTime*1.2+p.y*2.)*p.xz;
    vec4 n=tri(p+uSeed+uTime*.1);
    float body=smoothstep(.05,.6,d+(n.r-.5)*.5);
    float rim=exp(-sq((d-.35+(n.r-.5)*.3)*7.));
    col=(uA*rim*.8+uB*smoothstep(.7,1.,n.b)*body*.5)*uPower;
    a=body*.95;`, TRI) },
  /** Force construct: mostly refracted air with a thin lit contour. */
  construct: { geo: 'any', blend: 'premul', side: 'front', refract: true, frag: refr(`
    vec3 N=normalize(vN); if(!gl_FrontFacing) N=-N;
    float f=1.-sat(abs(dot(N,normalize(vV))));
    vec2 w=vW.xy*.22+vW.z*.17;
    vec4 n=nz(w+vec2(0.,-uTime*.4)); vec4 m=nz(w*2.6+n.rg*.3+vec2(uTime*.1,-uTime*.7));
    float dis=uParam>0.?smoothstep(uParam,uParam+.2,n.r):1.;
    float burn=uParam>0.?exp(-sq((n.r-uParam-.12)*10.)):0.;
    vec2 o=(viewMatrix*vec4(N,0.)).xy;
    off=o*.035+(n.rg-.5)*.03+(m.rg-.5)*.01; ca=.2;
    mask=dis*.95; dim=.82;
    float l=sat(dot(N,uSun));
    float fil=smoothstep(.6,1.,m.b);
    col=(uA*(pow(f,2.5)*1.1+.05)+mix(uA,uB,.6)*fil*.45*(.3+f)+uSunCol*pow(l,8.)*.12+uB*burn*1.5)*dis;`) },
  umbra: { geo: 'any', blend: 'premul', side: 'front', frag: out(`
    float f=fres(2.4);
    vec4 n=nz(vUv*vec2(1.,2.)+vec2(uSeed,-uTime*.6)+vL.xz*.2);
    float dis=uParam>0.?smoothstep(uParam,uParam+.2,n.r):1.;
    col=(uA*f*.8+uB*smoothstep(.7,1.,n.b)*.4)*uPower*dis; a=.95*dis;`) },
  crystal: { geo: 'any', blend: 'premul', side: 'front', refract: true, frag: refr(`
    vec3 N=normalize(vN); float f=fres(2.);
    vec4 n=nz(vL.xy*.8+vL.z*.5);
    off=(viewMatrix*vec4(N,0.)).xy*.06+(n.rg-.5)*.02; mask=1.; dim=.9; ca=.12;
    float cr=1.-smoothstep(0.,.06,n.a);
    float sp=pow(sat(dot(reflect(-normalize(vV),N),uSun)),40.);
    col=uA*.12+uAmb*f*.5+uB*cr*.25+uSunCol*sp*2.;`) },

  // ---- ground ----
  /** Ground pressure front: a ragged band of displaced dust, barely emissive. */
  ring: { geo: 'plane', blend: 'premul', side: 'double', frag: out(`
    vec2 q=vUv*2.-1.; float r=length(q); if(r>1.) discard;
    float R=(1.-pow(1.-uLife,3.))*.85;
    vec2 dir=q/max(r,1e-3);
    float n=fbm2(dir*.35+uSeed+r*.2); float g=nz(q*1.3+uSeed).g;
    float rr=r+(n-.5)*.22;
    float w=mix(.10,.05,uLife);
    float front=exp(-sq((rr-R)/w));
    float tail=smoothstep(R-.45,R,rr)*smoothstep(R+.03,R-.03,rr);
    float dust=(front*.7+tail*.5)*smoothstep(.3,.75,n*.7+g*.5)*(1.-uLife);
    vec3 dc=vec3(.42,.39,.35)*(uAmb+uSunCol*.35);
    float glow=front*smoothstep(.45,.8,g)*(1.-uLife)*(1.-uLife);
    a=dust*.55; col=dc*a+mix(uB,uA,g)*glow*.5*uPower;`) },
  /** Fractured, scorched ground. */
  scorch: { geo: 'plane', blend: 'premul', side: 'double', order: 2, frag: out(`
    vec2 q=vUv*2.-1.; float r=length(q); if(r>1.) discard;
    vec2 w=q+(nz(q*.5+uSeed).rg-.5)*.35;
    vec4 n=nz(w*.45+uSeed); vec4 m=nz(w*1.4+uSeed*2.); vec4 fine=nz(q*4.+uSeed);
    float rr=length(w);
    float mask=smoothstep(.95,.3,rr+(n.r-.5)*.5);
    float cr=(1.-smoothstep(0.,.035+fine.g*.03,n.a))*smoothstep(.9,.25,rr)*smoothstep(.35,.6,m.r+ (1.-rr)*.4);
    float cr2=(1.-smoothstep(0.,.05,m.a))*smoothstep(.6,.1,rr)*.7;
    float crack=max(cr,cr2);
    float fade=smoothstep(1.,.75,uLife);
    float soot=mask*(.45+.4*fine.g)*(.6+.4*n.g);
    a=sat(soot*.8+crack*.9)*fade;
    float h=pow(1.-uLife,6.)*smoothstep(.55,.0,rr)*smoothstep(.4,.7,m.g);
    col=vec3(.02,.018,.016)*a*(uAmb+uSunCol*.3)+uA*crack*h*1.6*uPower*fade;`) },
  /** Area under telekinetic strain: trembling grit and interference shimmer on the ground. */
  sigil: { geo: 'plane', blend: 'premul', side: 'double', frag: out(`
    vec2 q=vUv*2.-1.; float r=length(q); if(r>1.) discard;
    vec4 n=nz(q*.6+uSeed+uTime*.03); vec4 m=nz(rot(uTime*.1)*q*1.1-uTime*.04);
    float rr=r+(n.r-.5)*.25;
    float body=smoothstep(.95,.55,rr);
    float caus=pow(sat(1.-abs(n.r-m.r)*6.),5.);
    float wave=pow(.5+.5*sin(rr*28.-uTime*5.+n.g*6.),6.)*smoothstep(.4,.7,m.g);
    float rim=exp(-sq((rr-.86)*16.))*smoothstep(.35,.7,m.r);
    a=body*.28;
    col=(uA*(caus*.35+wave*.12)+mix(uA,uB,.5)*rim*.5)*body*uPower+uA*rim*.25*uPower;`) },
  /** Gravity-loaded ground: darkened, stressed, with inward-creeping strain. */
  grid: { geo: 'plane', blend: 'premul', side: 'double', frag: out(`
    vec2 q=vUv*2.-1.; float r=length(q); if(r>1.) discard;
    float an=atan(q.y,q.x);
    vec2 w=rot((1.-r)*2.2*uParam+uTime*.25)*q;
    vec4 n=nz(w*.55+uSeed); vec4 m=nz(w*1.5+vec2(uTime*.05,0.));
    vec2 sq2=q+(n.rg-.5)*.2;
    float cr=(1.-smoothstep(0.,.04,nz(sq2*.5+uSeed).a))*smoothstep(.45,.7,nz(q*.8-uSeed).r);
    float body=smoothstep(1.,.45,r+(n.r-.5)*.3);
    float streak=smoothstep(.55,.95,m.b)*smoothstep(.3,.7,n.r);
    float pulse=exp(-sq((r-(1.-fract(uTime*.6)))*7.));
    a=sat(body*(.35+.3*(1.-r))+cr*.6*body);
    col=vec3(.01)*a+(mix(uB,uA,sat(1.-r))*(streak*(.25+pulse*.9))+uA*cr*pulse*.5+uB*exp(-r*4.)*.15)*body*uPower;`) },
  pool: { geo: 'plane', blend: 'premul', side: 'double', order: 3, frag: out(`
    vec2 q=vUv*2.-1.; float r=length(q); if(r>1.) discard;
    vec2 w=rot(uTime*.25+(1.-r)*2.5)*q; vec4 n=nz(w*.4+uSeed); vec4 m=nz(w*.9-uTime*.05);
    float R=.85*smoothstep(0.,.6,uT); float rr=r+(n.r-.5)*.35;
    float body=smoothstep(R,R-.2,rr);
    col=(uA*exp(-sq((rr-R+.05)*14.))*.6+uB*smoothstep(.65,1.,m.b)*body*.5)*uPower; a=body*.9;`) },
  glowpad: { geo: 'plane', blend: 'add', side: 'double', frag: out(`
    vec2 q=vUv*2.-1.; float r=length(q); if(r>1.) discard;
    float n=fbm2(q*.7+uSeed+uTime*.02);
    a=pow(1.-r,2.5)*(.3+n)*.6; col=mix(uB,uA,1.-r);`) },
  frost: { geo: 'plane', blend: 'premul', side: 'double', order: 3, frag: out(`
    vec2 q=vUv*2.-1.; float r=length(q); if(r>1.) discard;
    vec4 n=nz(q*.5+uSeed); vec4 m=nz(q*2.3); vec4 k=nz(q*7.);
    float R=.9*smoothstep(0.,.5,uT);
    float body=smoothstep(R,R-.3,r+(n.r-.5)*.5);
    float cr=1.-smoothstep(0.,.06,n.a);
    float frost=sat(m.g*.8+k.g*.5-.2);
    a=body*(.35+frost*.5);
    col=(mix(uA,vec3(.85,.92,1.),.6)*(uAmb*.9+uSunCol*.45)*(.6+frost*.6)+uB*cr*.3+step(.93,k.g)*uSunCol)*a;`) },

  // ---- volumes ----
  beam: { geo: 'tube', blend: 'add', side: 'double', frag: out(`
    float d=abs(dot(normalize(vN),normalize(vV)));
    float y=vUv.y*uParam;
    vec4 n=nz(vec2(vUv.x*2.+y*.03,y*.05-uTime*2.4+uSeed));
    vec4 m=nz(vec2(vUv.x*4.+n.r*.2,y*.11-uTime*4.));
    float ends=smoothstep(0.,.03,vUv.y)*smoothstep(1.,.96,vUv.y);
    float t=pow(d,2.2)*(.3+n.r*.8)+smoothstep(.6,1.,m.b)*d*.8+pow(d,8.)*.6;
    col=heat(t,uB,uA); a=t*ends*.8;`) },
  pillar: { geo: 'tube', blend: 'add', side: 'double', frag: out(`
    float d=abs(dot(normalize(vN),normalize(vV)));
    vec4 n=nz(vec2(vUv.x*3.+uSeed,vUv.y*.6-uTime*.9*uParam));
    vec4 m=nz(vec2(vUv.x*7.+n.r*.3,vUv.y*.25-uTime*1.5*uParam));
    float t=pow(d,2.)*pow(1.-vUv.y,1.5)*(smoothstep(.4,.9,n.r)*.8+smoothstep(.6,1.,m.b));
    a=t*smoothstep(0.,.08,vUv.y)*.8; col=heat(t*1.2,uB,uA);`) },
  /** Rolling wall of dust. */
  wall: { geo: 'wall', blend: 'premul', side: 'double', frag: out(`
    vec2 uv=vec2(vUv.x*6.+uSeed,vUv.y*.35-uTime*.25);
    float n=fbm2(uv); float g=nz(uv*3.+n*.2).g;
    float h=vUv.y+(n-.5)*.9;
    float body=smoothstep(.9,.1,h)*smoothstep(0.,.08,vUv.y+.02);
    float d=abs(dot(normalize(vN),normalize(vV)));
    a=body*smoothstep(.25,.7,n+g*.3)*(1.-uLife)*(1.-uLife*.5)*.6*smoothstep(0.,.5,d+.15);
    col=vec3(.45,.41,.36)*(uAmb*(.6+.6*vUv.y)+uSunCol*(.25+.5*g))*a;`) },
  /** Spiral of entrained dust and vapour. */
  vortex: { geo: 'cone', blend: 'premul', side: 'double', frag: out(`
    float d=abs(dot(normalize(vN),normalize(vV)));
    vec2 uv=vec2(vUv.x*2.+vUv.y*1.2-uTime*.9*uParam,vUv.y*.7-uTime*.3);
    float n=fbm2(uv+uSeed); vec4 m=nz(uv*vec2(1.,3.)+n*.3);
    float env=sin(vUv.y*PI)*smoothstep(.05,.7,d);
    float s=smoothstep(.42,.8,n)*env;
    a=s*.28;
    col=vec3(.4,.37,.34)*(uAmb+uSunCol*.4*(.5+m.g))*a+mix(uB,uA,m.g)*smoothstep(.7,1.,m.b)*env*.35*uPower;`) },
  darkvortex: { geo: 'cone', blend: 'premul', side: 'double', frag: out(`
    float d=abs(dot(normalize(vN),normalize(vV)));
    vec4 n=nz(vec2(vUv.x*2.+vUv.y*1.5-uTime*.9*uParam,vUv.y*.8-uTime*.4)+uSeed);
    float s=smoothstep(.35,.75,n.r)*sin(vUv.y*PI)*smoothstep(0.,.5,d);
    col=uA*smoothstep(.7,1.,n.b)*s*.5*uPower; a=s*.7;`) },
  /** Crescent pressure cut. */
  slash: { geo: 'plane', blend: 'premul', side: 'double', refract: true, frag: refr(`
    vec2 q=vUv*2.-1.; float r=length(q); float an=atan(q.x,q.y);
    float t=(an+1.5)/3.; if(t<0.||t>1.) discard;
    float head=uLife*1.8; float tail=sat(1.-(head-t)*1.4)*smoothstep(head,head-.05,t);
    float w=.3*sin(t*PI)*(.4+tail*.6)+1e-3;
    float x=(r-(.95-w))/w; if(x<0.||x>1.05) discard;
    float n=nz(vec2(t*1.2-uTime*2.,r*1.5+uSeed)).g;
    float e=pow(sat(x),3.)*smoothstep(1.05,.9,x)*tail;
    off=vec2(n-.5,x-.5)*.06*tail; mask=tail*sat(x*1.5);
    col=heat(e*(.5+n),uB,uA)*e*(.4+n)*.9;`) },

  /** Screen-facing refraction pulse. uParam 0 = expanding shock, 1 = steady lens. */
  warp: { geo: 'quad', blend: 'premul', side: 'double', refract: true, order: 5, vert: BILLBOARD, frag: refr(`
    vec2 q=vUv*2.-1.; float r=length(q); if(r>1.) discard;
    vec2 dir=q/max(r,1e-3);
    float n=nz(q*.6+uSeed+uTime*.2).r;
    if(uParam<.5){
      float R=mix(.1,.85,1.-pow(1.-uLife,2.5)); float x=(r-R+(n-.5)*.08)/.12;
      float k=exp(-x*x)*(1.-uLife);
      off=-dir*x*k*.035; mask=sat(k*1.5); ca=.06;
    } else {
      float k=smoothstep(1.,0.,r); k*=k;
      vec2 sw=rot(k*1.5)*q;
      vec2 tb=(nz(sw*.8+vec2(uTime*.3,-uTime*.2)+uSeed).rg-.5);
      off=(-q*k*.5+tb*k*.35)*vN.xy; mask=smoothstep(1.,.6,r); ca=.04;
    }`) },

  /** Black hole: rays are integrated along Schwarzschild geodesics through a thin turbulent accretion disk. */
  blackhole: { geo: 'quad', blend: 'premul', side: 'double', refract: true, order: 11, vert: /* glsl */ `
varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vL; varying vec3 vW;
void main(){ vUv=uv; float s=length(modelMatrix[0].xyz); vW=(modelMatrix*vec4(0,0,0,1)).xyz;
  vec4 mv=viewMatrix*vec4(vW,1.); vN=vec3(s*projectionMatrix[0][0]*.5/max(-mv.z,.1), s*projectionMatrix[1][1]*.5/max(-mv.z,.1), s);
  vec3 wp=vW+(vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0])*position.x+vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1])*position.y)*s;
  vL=wp; vV=cameraPosition; vec3 toE=cameraPosition-wp; float L=length(toE); gl_Position=projectionMatrix*viewMatrix*vec4(wp+toE/L*min(s*.6,L*.8),1.); }`, frag: `${HEAD}
  uniform mat4 projectionMatrix;
  vec3 bb(float t){ // blackbody-like ramp tinted by the palette
    vec3 c=mix(uB*.35,uB,smoothstep(0.,.35,t)); c=mix(c,uA,smoothstep(.3,.8,t)); return mix(c,vec3(1.,.92,.82),smoothstep(.9,1.8,t));
  }
  vec2 diskAt(vec3 p){
    float r=length(p.xz); float x=(r-2.3)/8.; if(x<0.||x>1.) return vec2(0.);
    float an=atan(p.z,p.x);
    float om=1.6/pow(r/2.6,1.5);
    // two phases of differentially rotating turbulence, cross-faded
    float ph=fract(uTime*.25), ph2=fract(uTime*.25+.5), wgt=abs(ph*2.-1.);
    float acc=0.;
    for(int i=0;i<2;i++){
      float P=i==0?ph:ph2; float a=an+P*4.*om*1.5+log(r)*3.;
      vec2 uv=vec2(a/TAU, r*.11+float(i)*.37+uSeed);
      float n=textureLod(uNoise,vec2(uv.x,uv.y*.9),1.).r*.55+textureLod(uNoise,vec2(uv.x*2.,uv.y*2.3),1.).g*.3+textureLod(uNoise,vec2(uv.x*3.,uv.y*5.),2.).r*.15;
      acc+=n*(i==0?1.-wgt:wgt);
    }
    float n=sat((acc-.5)*1.5+.5);
    float prof=smoothstep(0.,.08,x)*pow(1.-x,1.5);
    float dens=prof*(.25+n*n*2.2);
    return vec2(dens, 1.-x);
  }
  void main(){
    vec2 qs=vUv*2.-1.; float r0=length(qs); if(r0>1.) discard;
    float rs=vN.z/13.; // world size of the Schwarzschild radius
    vec3 ro=(vV-vW)/rs; vec3 rd=normalize(vL-vV);
    // disk frame: tilted, and kept near edge-on to the viewer
    vec3 toC=normalize(ro); vec3 side=normalize(cross(vec3(0,1,0),toC)+vec3(1e-4,0,0));
    vec3 up0=normalize(cross(toC,side));
    float el=.13;
    vec3 nrm=normalize(up0*cos(el)+toC*sin(el)); nrm=normalize(nrm+side*uParam);
    vec3 ax=normalize(cross(nrm,toC)); vec3 az=cross(ax,nrm);
    mat3 F=mat3(ax,nrm,az); mat3 Fi=transpose(F);
    ro=Fi*ro; rd=Fi*rd;
    // advance to bounding sphere
    float B=14.; float b=dot(ro,rd); float cc=dot(ro,ro)-B*B; float disc=b*b-cc;
    vec3 p=ro+rd*max(0.,-b-sqrt(max(disc,0.)));
    vec3 v=rd; vec3 hv=cross(p,v); float h2=dot(hv,hv);
    vec3 acc=vec3(0.); float T=1.; float hit=0.;
    for(int i=0;i<STEPS;i++){
      float r2=dot(p,p); float r=sqrt(r2);
      if(r<1.){hit=1.;break;}
      if(r>B+1.&&i>2) break;
      float dt=clamp((r-.6)*.16,.07,2.)*STEPK;
      vec3 a=-1.5*h2*p/(r2*r2*r);
      v+=a*dt; vec3 np=p+v*dt;
      if(p.y*np.y<0.){
        vec3 hp=mix(p,np,p.y/(p.y-np.y));
        vec2 d=diskAt(hp);
        if(d.x>0.){
          vec3 tang=normalize(vec3(-hp.z,0.,hp.x));
          float dop=1.+.3*dot(tang,-normalize(v));
          float I=d.x*dop*dop;
          acc+=T*bb(pow(d.y,1.6)*1.05*dop+d.x*.2)*I*2.4;
          T*=1.-sat(d.x*1.6)*.9;
        }
      }
      // faint hot corona
      
      p=np;
    }
    if(length(p)<1.6) hit=1.;
    vec3 vd=normalize(F*v); vec3 v0=normalize(vL-vV);
    vec4 c0=(viewMatrix*vec4(v0,0.)), c1=(viewMatrix*vec4(vd,0.));
    vec2 s0=c0.xy/max(-c0.z,.05), s1=c1.xy/max(-c1.z,.2);
    float infl=smoothstep(.55,.2,r0);
    vec2 off=-qs*vN.xy*(.9*infl*infl)*(.04/max(r0*r0,.04));
    vec3 bg=uHasScene>.5?min(scene(off),vec3(6.)):vec3(0.);
    float bga=uHasScene>.5?smoothstep(.55,.4,r0):0.;
    float edge=smoothstep(1.,.8,r0);
    float occ=max(hit,1.-T)*edge;
    vec3 col=acc*uPower*edge; col=col/(1.+max(col.r,max(col.g,col.b))*.18);
    float A=max(bga,occ);
    gl_FragColor=vec4((bg*bga*(1.-occ)+col)*uAlpha,A*uAlpha);
  }` },
} satisfies Record<string, ShaderDef>;
export type ShaderName = keyof typeof SHADERS;
