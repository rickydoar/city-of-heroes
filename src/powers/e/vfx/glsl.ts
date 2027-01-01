import * as THREE from 'three';

/** Tileable RGBA noise: r = fbm, g = ridged, b = cellular, a = fine fbm. */
export function makeNoiseTexture(size = 256): THREE.DataTexture {
  let s = 1337;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const lattice = (n: number) => Float32Array.from({ length: n * n }, rnd);
  const sample = (L: Float32Array, n: number, x: number, y: number) => {
    const fx = x * n, fy = y * n;
    const ix = Math.floor(fx), iy = Math.floor(fy);
    let tx = fx - ix, ty = fy - iy;
    tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
    const x0 = ix % n, y0 = iy % n, x1 = (ix + 1) % n, y1 = (iy + 1) % n;
    const a = L[y0 * n + x0], b = L[y0 * n + x1], c = L[y1 * n + x0], d = L[y1 * n + x1];
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };
  const oct = [4, 8, 16, 32, 64];
  const A = oct.map(lattice), B = oct.map(lattice), C = oct.map(lattice);
  const cells = 12;
  const pts = Float32Array.from({ length: cells * cells * 2 }, rnd);
  const data = new Uint8Array(size * size * 4);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = i / size, y = j / size;
    let f = 0, r = 0, g = 0, amp = 0.5, tot = 0;
    for (let o = 0; o < 5; o++) {
      f += sample(A[o], oct[o], x, y) * amp;
      const v = 1 - Math.abs(sample(B[o], oct[o], x, y) * 2 - 1);
      r += v * v * amp;
      g += sample(C[o], oct[o] * 1, (x + 0.37) % 1, y) * (o > 1 ? amp * 3 : amp * 0.3);
      tot += amp; amp *= 0.5;
    }
    const cx = x * cells, cy = y * cells;
    let d1 = 9, d2 = 9;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const gx = Math.floor(cx) + ox, gy = Math.floor(cy) + oy;
      const k = (((gy + cells) % cells) * cells + ((gx + cells) % cells)) * 2;
      const d = Math.hypot(gx + pts[k] - cx, gy + pts[k + 1] - cy);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    const o = (j * size + i) * 4;
    const cl = (v: number) => Math.max(0, Math.min(255, v * 255));
    data[o] = cl((f / tot - 0.5) * 1.9 + 0.5);
    data[o + 1] = cl((r / tot - 0.42) * 2.2 + 0.5);
    data[o + 2] = cl((d2 - d1) * 1.6);
    data[o + 3] = cl((g / 1.05 - 0.5) * 1.8 + 0.5);
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Premultiplied output: rgb is added, a occludes. One blend mode covers glow and ink. */
export const premul = {
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  // leave destination alpha alone: the engine stores material data there
  blendSrcAlpha: THREE.ZeroFactor,
  blendDstAlpha: THREE.OneFactor,
} as const;

export const COMMON = /* glsl */ `
uniform sampler2D uNoise; uniform sampler2D uSixP; uniform sampler2D uSixN; uniform sampler2D uFlow; uniform sampler2D uShade; uniform sampler2D uBlast; uniform sampler2D uCloud; uniform sampler2D uScorch; uniform sampler2D uFlare; uniform sampler2D uRock; uniform sampler2D uRockN;
uniform float uTime; uniform float uGain; uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uAmb;
#define TAU 6.2831853
float sat(float x){return clamp(x,0.,1.);}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
vec4 nz(vec2 p){return texture2D(uNoise,p);}
float flow(vec2 p){ return texture2D(uFlow,p).r; }
vec3 cell(sampler2D t, vec2 uv, float f, float n){ vec2 c=vec2(mod(f,n),n-1.-floor(f/n)); return texture2D(t,(c+clamp(uv,0.006,0.994))/n).rgb; }
vec3 flip(sampler2D t, vec2 uv, float f, float n){ f=clamp(f,0.,n*n-1.001); float i=floor(f); return mix(cell(t,uv,i,n),cell(t,uv,i+1.,n),f-i); }
float fire(vec2 uv, float f){ f=mod(f,64.); float i=floor(f); return mix(cell(uCloud,uv,i,8.).r,cell(uCloud,uv,mod(i+1.,64.),8.).r,f-i); }
// filmic emission ramp: deep -> mid -> white hot
vec3 ramp(float h, vec3 deep, vec3 mid){ h=max(h,0.); return mix(deep,mid,smoothstep(0.2,1.0,h))*h*h*1.15 + vec3(1.,0.97,0.94)*smoothstep(1.1,2.0,h)*1.6; }
`;

export const PARTICLE_VS = /* glsl */ `
attribute vec4 aPos; attribute vec4 aVel; attribute vec4 aCol; attribute vec4 aCol2; attribute vec4 aSize; attribute vec4 aMisc; attribute float aFloor;
uniform float uTime; uniform float uGain; uniform vec3 uSun;
varying vec2 vUv; varying vec4 vCol; varying vec3 vCol2; varying vec3 vInfo; varying vec3 vL; varying float vH; varying float vS;
vec3 at(float t){
  float d=max(aCol2.w,0.001);
  float k=(1.-exp(-d*t))/d;
  vec3 p=aPos.xyz+aVel.xyz*k;
  p.y-=0.5*aMisc.x*t*t;
  return p;
}
void main(){
  float t=uTime-aPos.w; float life=aVel.w;
  if(t<0.||t>life){gl_Position=vec4(2.,2.,2.,1.);return;}
  float u=t/life;
  float kind=aSize.z;
  vec3 p=at(t);
  float seed=aSize.w;
  bool vol=(kind>1.5&&kind<2.5)||(kind>5.5&&kind<7.5);
  if(vol){ p+=vec3(sin(t*1.3+seed*40.),cos(t*1.1+seed*20.)*.4,cos(t*1.5+seed*60.))*0.18*t*aSize.y; }
  float e=1.-(1.-u)*(1.-u);
  float sz=mix(aSize.x,aSize.y,e);
  vec4 mv=viewMatrix*vec4(p,1.);
  vec2 q=position.xy;
  vec3 L=normalize((viewMatrix*vec4(uSun,0.)).xyz);
  if(aMisc.w>0.){
    vec3 p2=at(t+0.03);
    vec2 dir=(viewMatrix*vec4(p2,1.)).xy-mv.xy;
    float l=length(dir);
    dir=l>1e-5?dir/l:vec2(0.,1.);
    float len=sz+min(l*aMisc.w*10.,sz*40.);
    vec2 sd=vec2(-dir.y,dir.x);
    mv.xy+=dir*q.y*len+sd*q.x*sz;
    L.xy=vec2(dot(L.xy,sd),dot(L.xy,dir));
  } else {
    float a=aMisc.y+aMisc.z*t; float c=cos(a),s=sin(a);
    mat2 R=mat2(c,s, -s,c);
    mv.xy+=R*q*sz;
    L.xy=transpose(R)*L.xy;
  }
  vL=L; vec2 off=mv.xy-(viewMatrix*vec4(p,1.)).xy; vH=(p.y-aFloor)+(inverse(mat3(viewMatrix))*vec3(off,0.)).y; vH/=max(sz*0.7,0.3); vS=clamp(sz*0.5,0.2,4.);
  vUv=q; vCol=aCol; vCol2=aCol2.rgb; vInfo=vec3(u,kind,seed);
  float nf=min(sz,6.); vCol.a*=smoothstep(0.5+nf*0.4,1.5+nf*1.4,-mv.z);
  gl_Position=projectionMatrix*mv;
}`;

export const PARTICLE_FS = COMMON + /* glsl */ `
uniform sampler2D uDepth; uniform vec4 uSoft; // xy = 1/size, z = near, w = far (0 = off)
float softZ(float range){
  if(uSoft.w<=0.)return 1.;
  float d=texture2D(uDepth,gl_FragCoord.xy*uSoft.xy).r;
  float n=uSoft.z,f=uSoft.w;
  float zs=n*f/(f-d*(f-n));
  return sat((zs-1./gl_FragCoord.w)/range);
}
varying vec2 vUv; varying vec4 vCol; varying vec3 vCol2; varying vec3 vInfo; varying vec3 vL; varying float vH; varying float vS;
void main(){
  float u=vInfo.x, kind=vInfo.y, seed=vInfo.z;
  float r=length(vUv);
  vec2 uv=vUv*0.5+0.5;
  if(seed>0.5) uv.x=1.-uv.x;
  vec3 col=mix(vCol.rgb,vCol2,smoothstep(0.05,0.8,u));
  vec4 o=vec4(0.);
  if(kind<0.5){ // soft glow / ember
    if(r>1.)discard;
    float a=vCol.a*smoothstep(0.,0.06,u)*(1.-u*u);
    float g=exp(-r*r*9.)*(1.-r);
    float fl=0.75+0.25*sin(uTime*30.+seed*90.);
    o=vec4(col*g*a*fl*1.4,0.);
  } else if(kind<1.5){ // motion-stretched spark, hot head
    if(r>1.)discard;
    float a=vCol.a*(1.-u*u);
    float g=exp(-vUv.x*vUv.x*6.)*smoothstep(-1.,0.7,vUv.y)*(1.-smoothstep(0.7,1.,vUv.y));
    o=vec4(col*g*a*3.5,g*a*0.4);
  } else if(kind<2.5||(kind>6.5&&kind<7.5)){ // lit volumetric smoke (2) or flowing wisp (7). col=albedo, col2=emission
    bool wisp=kind>6.5;
    vec2 w=vec2(nz(uv*0.35+seed*3.+vec2(u*0.12,0.)).r,nz(uv*0.35+seed*5.+vec2(0.4,-u*0.12)).r)-0.5;
    vec2 q=uv+w*(0.03+u*0.08);
    float f=wisp?mod(seed*40.,30.)+u*30.:6.+seed*14.+u*40.;
    vec3 s=flip(uCloud,q,f,8.);
    float gh=uSoft.w>0.?softZ(vS):smoothstep(0.,1.,vH);
    float a=vCol.a*smoothstep(0.,0.15,u)*(1.-smoothstep(0.55,1.,u));
    float d=(wisp?s.b*0.9:s.g)*gh; if(d<0.004)discard;
    vec3 L=vL; if(seed>0.5)L.x=-L.x;
    float direct, amb;
    if(wisp){ vec3 n=normalize(vec3(vUv*1.2,0.8)); direct=sat(dot(n,vL)*0.5+0.5)*0.6; amb=0.5+0.4*s.b; }
    else { // six-way lighting
      vec3 P6=flip(uSixP,q,f,8.), N6=flip(uSixN,q,f,8.);
      vec3 lp=max(L,0.), ln=max(-L,0.);
      direct=dot(lp*lp,P6)+dot(ln*ln,N6);
      amb=P6.g*0.6+N6.b*0.3+N6.g*0.2;
    }
    vec3 lit=vCol.rgb*(uAmb*(0.3+amb*1.6)+uSunCol*direct*2.2);
    lit+=uSunCol*max(direct-0.35,0.)*0.05; // faint silver lining keeps black smoke legible
    float em=(1.-u)*(1.-u);
    lit+=vCol2*em*sat(1.2-amb*1.5)*smoothstep(0.3,1.,d);
    o=vec4(lit*d,d)*a;
  } else if(kind<3.5){ // lens burst
    float a=vCol.a*(1.-u)*(1.-u);
    vec4 f=texture2D(uFlare,uv);
    o=vec4(col*(f.g*2.5+f.b*0.25)*a,0.);
  } else if(kind<4.5){ // broken pressure ripple
    if(r>1.)discard;
    float n=nz(vec2(atan(vUv.y,vUv.x)/TAU*2.+seed,u*0.3)).r;
    float x=(r-0.7-(n-0.5)*0.3)/0.12;
    o=vec4(col*exp(-x*x)*smoothstep(0.35,0.8,n)*(1.-u)*vCol.a*0.6,0.);
  } else if(kind<5.5){ // grit / debris fleck
    float n=nz(uv*0.5+seed*3.).r;
    float d=smoothstep(0.55,0.6,n*(1.-r)*1.8);
    if(d<0.01)discard;
    float a=vCol.a*(1.-smoothstep(0.7,1.,u))*d;
    o=vec4(col*(uAmb+uSunCol*0.6)*a+col*0.,a);
  } else if(kind>7.5){ // simulated fireball cooling to smoke
    vec3 s=flip(uBlast,uv,4.5+pow(u,1.3)*19.5,5.);
    float gh=uSoft.w>0.?softZ(vS):smoothstep(0.,0.7,vH);
    float d=s.g*gh; if(d<0.004)discard;
    float a=vCol.a*(1.-smoothstep(0.7,1.,u));
    float fall=1.-smoothstep(0.05,0.75,r);
    float det=0.65+0.7*nz(uv*1.3+seed*4.+u*0.2).r;
    float h=pow(sat(s.r*1.2),1.7)*(0.6+0.9*fall)*det*(1.3-u*0.8);
    vec3 em=ramp(h*1.3,vCol2,vCol.rgb)*1.25+vCol2*s.r*0.5;
    vec3 n=normalize(vec3(vUv,0.8));
    float lam=sat(dot(n,vL)*0.6+0.4);
    vec3 sm=vec3(0.09,0.088,0.09)*(uAmb*0.8+uSunCol*lam*1.4)*(0.3+s.b*1.4);
    float occ=d*0.9;
    o=vec4(em*d+sm*occ*(1.-sat(h)),occ)*a;
  } else { // turbulent fireball cooling into soot. col=hot, col2=cool
    vec2 w=vec2(flow(uv*0.7+seed*3.+vec2(u*0.4,0.)),flow(uv*0.7+seed*5.+vec2(0.4,u*0.4)))-0.5;
    float l=fire(uv+w*0.05,seed*64.+u*24.)*1.15;
    float gh=uSoft.w>0.?softZ(vS):smoothstep(0.,0.8,vH);
    float body=smoothstep(0.03,0.4,l)*gh; if(body<0.004)discard;
    float a=vCol.a*smoothstep(0.,0.04,u)*(1.-smoothstep(0.6,1.,u));
    float cool=u*u*1.6+u*0.3;
    float h=max(pow(l,1.4)*1.6-cool,0.);
    vec3 em=ramp(h,vCol2,vCol.rgb)*0.75;
    float soot=smoothstep(0.05,0.5,l)*gh*smoothstep(0.25,0.7,u)*0.7;
    float occ=max(soot,body*0.45);
    vec3 sm=vec3(0.05,0.048,0.047)*(uAmb+uSunCol*(0.2+l))*soot+vCol2*0.08*body*(1.-u);
    o=vec4(em*gh+sm,occ)*a;
  }
  gl_FragColor=vec4(o.rgb*uGain,o.a);
}`;

export const RIBBON_VS = /* glsl */ `
attribute vec4 aCol; attribute vec4 aCol2; attribute vec4 aInfo;
varying vec2 vUv; varying vec4 vCol; varying vec4 vCol2; varying vec4 vInfo;
void main(){ vUv=uv; vCol=aCol; vCol2=aCol2; vInfo=aInfo; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`;

export const RIBBON_FS = COMMON + /* glsl */ `
varying vec2 vUv; varying vec4 vCol; varying vec4 vCol2; varying vec4 vInfo;
float fbm(vec2 p){ return nz(p).r*0.6+nz(p*2.7+0.31).a*0.4; }
void main(){
  float st=vInfo.x, seed=vInfo.y, al=vInfo.z, sc=vInfo.w;
  float y=abs(vUv.y); float x=vUv.x; float a=vCol.a;
  vec3 c1=vCol.rgb, c2=vCol2.rgb;
  float edge=1.-smoothstep(0.7,1.,y);
  vec4 o;
  if(st<0.5){ // turbulent glow trail
    float n=flow(vec2(x*0.08-uTime*sc*0.5+seed,vUv.y*0.25+seed));
    float g=exp(-y*y*5.)*(0.3+n*1.4)*edge;
    o=vec4(ramp(g*1.1,c2,c1)*a,0.);
  } else if(st<1.5){ // plasma jet: white core, fibrous sheath, ionised haze
    float t=uTime*sc;
    float f1=flow(vec2(x*0.035-t*1.1+seed,vUv.y*0.22+seed));
    float f2=flow(vec2(x*0.07-t*2.3+0.5,vUv.y*0.4+f1*0.15+0.3));
    float f3=flow(vec2(x*0.15-t*3.7,vUv.y*0.7+f2*0.1));
    float fib=f1*0.45+f2*0.35+f3*0.2;
    float yy=abs(vUv.y+(f1-0.5)*0.25);
    float sheath=exp(-yy*yy*10.)*(0.35+smoothstep(0.2,0.85,fib)*1.3);
    float core=exp(-yy*yy*45.)*(0.9+0.4*f3);
    float outer=exp(-y*y*3.5)*smoothstep(0.5,0.95,f2)*0.5;
    float h=sheath+core*1.1+outer;
    float fl=0.92+0.08*sin(uTime*50.);
    o=vec4((ramp(h*1.15,c2,c1)*1.3+c2*exp(-y*y*4.)*0.12)*edge*fl*a,sat(sheath)*0.3*a*edge);
  } else if(st<2.5){ // flowing smoke ribbon with a lit edge
    float t=uTime*sc;
    float ends=smoothstep(0.,0.1,al)*(1.-smoothstep(0.8,1.,al));
    float w1=nz(vec2(x*0.05-t*0.3+seed,vUv.y*0.15+seed)).r;
    float f1=textureLod(uFlow,vec2(x*0.05-t*0.35+seed,vUv.y*0.25+w1*0.3),2.).r;
    float f2=textureLod(uFlow,vec2(x*0.11-t*0.6+0.3,vUv.y*0.4+f1*0.2),1.5).r;
    float fib=f1*0.6+f2*0.4;
    float yy=abs(vUv.y+(w1-0.5)*0.6);
    float body=exp(-yy*yy*3.)*ends*1.3-(1.-fib)*(0.9+al*0.5);
    float d=smoothstep(0.,0.6,body)*edge;
    float rim=smoothstep(0.02,0.2,body)*(1.-smoothstep(0.2,0.55,body))*edge;
    vec3 lit=c1*(uAmb+uSunCol*(0.3+f2))*2.+uAmb*rim*0.25;
    o=vec4((lit+c2*rim*0.35*(0.4+f2))*max(d,rim*0.6),d*0.93)*a;
  } else if(st<3.5){ // electric filament
    float g=exp(-y*y*8.)*edge; float core=exp(-y*y*60.);
    o=vec4((c1*g*0.8+mix(c1,vec3(3.),0.7)*core)*a,0.);
  } else { // swept arc: streaky, eroded
    float e=vUv.y*0.5+0.5;
    float n=flow(vec2(x*0.1+seed,e*0.5+seed));
    float n2=flow(vec2(x*0.23+seed*2.,e*0.9));
    float prof=smoothstep(0.,0.7,e)*(1.-smoothstep(0.7,1.,e));
        float body=prof*max(n*1.4+n2*1.0-0.9,0.)*1.3*smoothstep(0.,0.8,al);
    body=max(body,0.);
    if(st<4.5) o=vec4(ramp(body*1.1,c2,c1)*a,0.);
    else { float d=smoothstep(0.,0.6,body); o=vec4((c1*(uAmb+uSunCol*0.3)*1.5+c2*pow(prof,8.)*n2*0.4)*d,d*0.9)*a; }
  }
  gl_FragColor=vec4(o.rgb*uGain,o.a);
}`;
