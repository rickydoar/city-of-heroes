import * as THREE from 'three';
import { Gfx, patch } from './gfx';

/** Height-field tracing shared by glass and water reflections. */
export const TRACE = /* glsl */ `
uniform sampler2D tHeight;
float cityH(vec2 p){ vec4 t=textureLod(tHeight,wuv(p),0.); return (t.r*255.*256.+t.g*255.)/64.-64.; }
float cityB(vec2 p){ return textureLod(tHeight,wuv(p),0.).b; }
vec3 skyCol(vec3 r){
  float y=max(r.y,0.);
  vec3 zen=mix(uFogCol*vec3(.42,.62,1.1),uFogCol,.15);
  vec3 c=mix(uFogCol,zen,pow(y,.4));
  float s=max(dot(r,uSunDir),0.);
  c+=uSunCol*(pow(s,12.)*.2+pow(s,400.)*1.5)*(1.-uNight);
  return c;
}
// March the city height field; returns rgb and hit mask.
vec4 traceCity(vec3 o, vec3 r, int steps){
  float t=3.;
  for(int i=0;i<24;i++){
    if(i>=steps) break;
    vec3 p=o+r*t;
    float h=cityH(p.xz);
    if(p.y<h){
      float b=cityB(p.xz);
      vec2 cell=floor(vec2(p.x+p.z,p.y)/vec2(3.,3.8));
      vec2 f=fract(vec2(p.x+p.z,p.y)/vec2(3.,3.8));
      float win=step(.25,f.x)*step(.3,f.y)*step(f.y,.8);
      float tone=.18+.2*h21(floor(p.xz/30.));
      float lit=.45+.55*max(dot(normalize(vec3(-r.x,.3,-r.z)),uSunDir),0.);
      vec3 c=vec3(tone,tone*.95,tone*.9)*uAmb*lit*1.4;
      c=mix(c,c*.35+skyCol(reflect(r,normalize(vec3(-r.x,0.,-r.z))))*.25,win*b);
      c=mix(vec3(.12,.11,.1)*uAmb,c,step(.1,b));
      c+=win*b*step(.7,h21(cell))*vec3(1.,.7,.4)*uNight*1.2;
      return vec4(mix(c,uFogCol,clamp(t/1500.,0.,.6)),1.);
    }
    t=t*1.28+2.;
  }
  return vec4(0.);
}
`;

const vHead = /* glsl */ `
attribute vec4 aA; attribute vec4 aB; attribute vec4 aC; attribute vec4 aD;
varying vec4 vA; varying vec4 vC; flat varying vec4 vB; flat varying vec4 vD;
`;

const fHead = TRACE + /* glsl */ `
// Keep the sampler count low: the engine and city lighting add up to seven more.
uniform sampler2DArray tAlb, tNrm, tRoom;
uniform sampler2D tSign, tSignM;
uniform vec4 uMat[44]; uniform int uTrace;
varying vec4 vA; varying vec4 vC; flat varying vec4 vB; flat varying vec4 vD;
vec3 GV, GN, gT, gB; float GD;

vec3 room(vec2 p, vec3 d, float layer, float aspect){
  d.x/=aspect;
  vec3 o=vec3(p,0.), inv=1./(d+1e-5);
  vec3 t3=max((vec3(1.,1.,0.)-o)*inv,(vec3(-1.,-1.,-2.)-o)*inv);
  vec3 h=o+d*min(min(t3.x,t3.y),t3.z);
  vec2 q=h.xy/(1.-h.z);
  return textureLod(tRoom, vec3(q.x*.5+.5, .5-q.y*.5, layer), clamp(log2(GD/40.),0.,5.)).rgb;
}
vec3 envRefl(vec3 r, bool trace){
  vec3 sky=skyCol(r);
  if(trace&&uTrace>0){
    vec4 c=traceCity(vW+GN*2.5,r,uTrace);
    if(c.a>0.) return c.rgb;
    return r.y<0.?mix(sky,uAmb*.12,smoothstep(0.,-.2,r.y)):sky;
  }
  float az=atan(r.z,r.x)*9.; float blk=floor(az), top=.1+.5*h11(blk+3.);
  vec3 city=vec3(.16,.15,.14)*(.6+.8*h11(blk*1.7))*uAmb*(.7+.3*step(.5,fract(r.y*40.)));
  return mix(sky,city,smoothstep(top+.03,top-.03,r.y)*.85);
}
float aaBox(vec2 p, vec2 lo, vec2 hi, vec2 fw){ vec2 a=smoothstep(lo-fw,lo+fw,p)*(1.-smoothstep(hi-fw,hi+fw,p)); return a.x*a.y; }
vec3 tinted(vec3 tc, vec3 mean, vec3 tint){
  float l=lum(tc)/max(lum(mean),.005);
  return mix(vec3(lum(tint)),tint,.8)*vec3(.97,1.,1.04)*.85*clamp(mix(vec3(l),tc/max(mean,vec3(.005)),.15),.55,1.5);
}

vec3 rawAlb(vec3 tc, vec3 mean, vec3 tint){ // soften contrast and saturation of scanned masonry
  vec3 c=mix(mean,tc,.75); c=mix(vec3(lum(c)),c,.8);
  return c*tint*clamp(.16/max(lum(mean),.02),.8,1.5);
}
struct Win { vec3 alb; float rough; vec3 emis; vec3 n; };

// kind: 0 home 1 office 2 industrial 3 curtain 4 shop. For shops, extra = trade*2+variant.
Win shadeWin(vec2 wp, vec2 sz, float id, float kind, float bseed, vec3 tint, float frame, float extra){
  Win o;
  vec3 d=vec3(dot(-GV,gT),dot(-GV,gB),min(dot(-GV,GN),-.08));
  float r1=h11(id*91.7+bseed), r2=h11(id*17.3+3.1), r3=h11(id*53.9+bseed*.7);
  float layer, lit; vec3 lc;
  bool curtain=kind>2.5&&kind<3.5, shop=kind>3.5;
  if(kind<.5){ layer=floor(r1*7.); lit=step(r2,.3); lc=mix(vec3(1.,.6,.3),vec3(1.,.8,.58),r3*r3); }
  else if(kind<1.5||curtain){ layer=8.+floor(r1*4.); lit=step(r2,extra); lc=mix(vec3(1.,.82,.6),vec3(.82,.9,1.),step(.6,h11(bseed))); }
  else if(kind<2.5){ layer=r1<.5?7.:10.; lit=step(r2,.12); lc=vec3(1.,.8,.55); }
  else { layer=12.+extra; lit=1.; lc=extra>=10.?vec3(1.,.95,.9):(extra>=8.?vec3(1.,.78,.58):vec3(1.,.88,.75)); }
  vec2 ext=shop?vec2(1.1,1.15):(curtain?vec2(1.,1.2):vec2(2.,1.6));
  vec2 rp=(wp*2.-1.)/ext; if(!shop) rp.y+=.1;
  vec3 dd=d; if(r3>.5){ rp.x=-rp.x; dd.x=-dd.x; }
  vec3 inside;
  if(shop){ // calm shop volume: plain floor, walls and ceiling around a muted back-wall photo
    float trade=floor(extra/2.);
    float W=max(sz.x*.5,2.6)+.6, D=trade>4.5?9.:6.5, Hh=max(sz.y+.5,3.5);
    vec3 o=vec3((wp.x-.5)*sz.x,wp.y*sz.y+max(0.,3.1-sz.y)*.7,0.);
    vec3 sd=normalize(vec3(d.x,d.y*.85,min(d.z,-.3)));
    vec3 lim=vec3(sd.x>0.?W:-W,sd.y>0.?Hh:0.,-D); vec3 tt=(lim-o)/(sd+1e-5);
    float t=max(min(min(tt.x,tt.y),tt.z),0.); vec3 h=o+sd*t;
    float depth=-h.z/D;
    vec3 wallC=trade>4.5?vec3(.3,.3,.3):trade>3.5?vec3(.16,.13,.11):trade>1.5?vec3(.28,.28,.28):vec3(.26,.23,.2);
    vec3 floorC=trade>4.5?vec3(.3,.3,.3):trade<1.5||trade>3.5?vec3(.2,.15,.11):vec3(.26,.26,.25);
    float lod=clamp(1.+log2(GD/15.),1.,5.);
    vec2 pq=vec2(clamp(h.x/W*.5+.5,0.,1.),clamp(h.y/Hh,0.,1.)); if(r3>.5) pq.x=1.-pq.x;
    vec3 photo=textureLod(tRoom,vec3(.3+pq.x*.4,.68-pq.y*.36,layer),lod).rgb;
    photo=mix(vec3(lum(photo)),photo,.45)*.8;
    if(t==tt.z){
      inside=mix(wallC,photo,.85);
      if(trade>1.5&&trade<3.5){ float sh=step(.12,fract(h.y/.6))*step(.4,h.y)*step(h.y,2.4); inside=mix(wallC*.6,inside,sh); }
    } else if(t==tt.y){
      if(sd.y>0.){ vec2 gq=fract(vec2(h.x,h.z)/vec2(1.8,2.))-.5;
        float lamp=trade>1.5?step(abs(gq.x),.22)*step(abs(gq.y),.06):smoothstep(.09,.05,length(gq));
        inside=wallC*.5+lc*lamp*1.4; }
      else { vec2 tl=abs(fract(h.xz/1.2)-.5); inside=floorC*(.9+.1*step(max(tl.x,tl.y),.48)); }
    } else {
      vec2 sq=vec2(fract(-h.z/5.),clamp(h.y/Hh,0.,1.));
      vec3 sp=textureLod(tRoom,vec3(.3+sq.x*.4,.68-sq.y*.36,layer),lod+1.).rgb;
      inside=mix(wallC,mix(vec3(lum(sp)),sp,.4)*.7,.6);
      if(trade>1.5&&trade<3.5) inside*=.75+.25*step(.15,fract(h.y/.6));
      inside*=.8;
    }
    // counter or reception desk as a mid plane
    float cd=D*.55, tc2=cd/-sd.z; vec3 cp=o+sd*tc2;
    float cw=trade>4.5?1.8:W*.6, cx=trade>4.5?0.:(r1-.5)*W*.6;
    if(tc2<t&&cp.y<1.05&&abs(cp.x-cx)<cw&&(trade<1.5||trade>3.5)){
      inside=(trade>4.5?vec3(.36,.36,.35):vec3(.13,.1,.08))*(cp.y>.98?1.5:1.);
    }
    inside*=mix(1.,.6,depth);
  } else inside=room(rp,dd,layer,sz.x*ext.x/(sz.y*ext.y));
  inside=mix(vec3(lum(inside)),inside,shop?1.:.55);
  float cover=0.; vec3 cc=vec3(.7,.66,.6);
  if(!shop){
    float bl=h11(id*7.77+1.3);
    if(kind<.5&&bl<.4){ float cw=.12+.3*r3; cover=max(step(wp.x,cw),step(1.-cw,wp.x)); cc=mix(vec3(.75,.7,.62),vec3(.5,.4,.34),step(.7,r1))*(.8+.2*sin(wp.x*sz.x*35.)); }
    else if(bl<.72){ float drop=fract(bl*13.7)*.8; cover=step(1.-drop,wp.y); cc=vec3(.68,.67,.64)*(.88+.12*step(.5,fract(wp.y*sz.y*16.))); }
  }
  float glow=smoothstep(.45,1.3,uGlow);
  vec3 inner=shop?inside*mix(vec3(1.),lc,.5)*(.16+.36*uGlow)
    :inside*uAmb*(curtain?.14:.2)*(1.-uNight)+inside*lc*lit*(glow*1.1)+inside*.006;
  inner=mix(inner,cc*uAmb*.13*(1.-uNight)+cc*lc*(lit*.3*glow+.004),cover*.9);
  vec2 jit=(h22(vec2(id,bseed))-.5)*(curtain?.03:.012);
  vec3 n=normalize(GN+gT*jit.x+gB*jit.y);
  float fr=.04+.96*pow(1.-max(dot(n,GV),0.),5.);
  vec3 R=reflect(-GV,n);
  vec3 refl=envRefl(R,curtain||shop||GD<60.);
  float k=curtain?.28+.7*fr:(shop?min(.7,fr*.8+.1):min(.6,fr+.08));
  vec3 rt=curtain?tint*3.:vec3(1.);
  o.emis=inner*(1.-k)*(curtain?mix(vec3(1.),tint*3.,.6):vec3(1.))+refl*k*rt*(curtain?mix(1.,.35,uNight):1.);
  o.alb=vec3(.012); o.rough=.05; o.n=n;
  if(frame>4.5){ // geometric mullions; only a thin perimeter and, for doors, a transom
    vec2 m=wp*sz; float f=max(step(min(m.x,sz.x-m.x),.05),step(min(m.y,sz.y-m.y),.05));
    o.alb=mix(o.alb,vec3(.03),f); o.emis*=1.-f; o.rough=mix(o.rough,.5,f);
  } else if(frame>0.){
    vec2 m=wp*sz; float fw=max(.05,GD*.0012);
    float f=max(max(step(m.x,fw),step(sz.x-fw,m.x)),max(step(m.y,fw),step(sz.y-fw,m.y)));
    if(frame<1.5) f=max(f,step(abs(m.y-sz.y*.5),.035));
    else if(frame<2.5){ if(sz.x>1.) f=max(f,step(abs(m.x-sz.x*.5),.035)); f=max(f,step(abs(m.y-sz.y*.72),.03)); }
    else if(frame<3.5){ vec2 g=abs(fract(m/vec2(.6,.7)+.5)-.5)*vec2(.6,.7); f=max(f,max(step(g.x,.025),step(g.y,.025))); }
    else { float nb=max(1.,floor(sz.x/1.7+.5)), bw=sz.x/nb; f=max(f,step(abs(fract(m.x/bw+.5)-.5)*bw,.045)); f=max(f,step(abs(m.y-(sz.y-.6)),.05)); }
    f*=1.-smoothstep(60.,160.,GD)*.7;
    vec3 fc=frame>3.5?vec3(.04,.04,.045):(frame>1.5?vec3(.07,.075,.08):mix(vec3(.6,.58,.54),vec3(.1,.1,.1),step(.65,h11(bseed*3.3))));
    o.alb=mix(o.alb,fc,f); o.rough=mix(o.rough,.45,f); o.emis*=1.-f;
  }
  return o;
}
vec2 signUv(float i, vec2 q){ return (vec2(mod(i,2.),floor(i/2.))+vec2(q.x,1.-q.y))*vec2(.5,96./2048.); }
`;

const surf = /* glsl */ `
GV=V; GN=gN; GD=camD;
int mode=int(vB.x+.5); float layer=floor(vB.y+.5); float seed=vB.z; int aux=int(vB.w+.5);
vec3 tint=pow(vC.rgb,vec3(2.2));
vec2 uv=vA.xy;
if(abs(gN.y)>.7){ gT=normalize(vec3(1.,0.,0.)-gN*gN.x); gB=cross(gN,gT); } else { gT=normalize(cross(vec3(0.,1.,0.),gN)); gB=cross(gN,gT); }
vec4 vis=texture(tVis,wuv(vW.xz+gN.xz*6.));
vec2 fw=max(fwidth(uv),vec2(1e-4)), gdx=dFdx(uv), gdy=dFdy(uv);
sAO=vC.a;
float macro=texture(tNoise,vW.xz*.013+vW.y*.02).r;
float grime=smoothstep(.5,.75,texture(tNoise,vec2(uv.x*.35+seed*.37,uv.y*.025+seed*.21)).g)*smoothstep(.35,.65,texture(tNoise,uv*.05+seed).r);
float stain=clamp((texture(tNoise,uv*.04+seed*.11).r-.5)*2.2+.5,0.,1.);
#define MAT(L) vec4 mm=uMat[int(L)]; vec3 tuv=vec3(vec2(uv.x,-uv.y)*mm.w,L); vec3 tc=textureGrad(tAlb,tuv,gdx*mm.w,gdy*mm.w).rgb; vec4 tn=textureGrad(tNrm,tuv,gdx*mm.w,gdy*mm.w);
#define PERT(s) { vec3 pn=unpackN(tn,s); sN=normalize(gT*pn.x+gB*pn.y+gN*pn.z); }
#define APPLYW(W,k) sAlb=mix(sAlb,W.alb,k); sRough=mix(sRough,W.rough,k); sEmis=mix(sEmis,W.emis,k); sN=normalize(mix(sN,W.n,k)); sSpec=mix(1.,.35,k);

if(mode==0||mode==4){
  MAT(layer)
  sAlb=mode==4?rawAlb(tc,mm.rgb,tint):tinted(tc,mm.rgb,tint);
  sRough=clamp(tn.b,.3,1.);
  if(int(layer)==28){ sMetal=.6; sRough=.25+tn.b*.4; }
  if(int(layer)==27) sMetal=.35;
  PERT(1.)
  sAlb*=.85+.3*macro;
  if(gN.y<-.5) sAlb*=.6;
  if(abs(gN.y)<.5) sAlb*=(1.-.22*grime)*(.9+.18*stain); else sAlb*=.75+.4*stain;
  if(aux==3){ float s=.5-abs(fract(uv.y*2.2)-.5); sAlb*=mix(.55,1.,smoothstep(0.,.08,s)); sMetal=.2; }
}
else if(mode==1){
  MAT(layer)
  bool raw=(aux&4)!=0, shop=(aux&8)!=0, bands=(aux&64)!=0, blank=(aux&128)!=0;
  float kind=float(aux&3), frame=float((aux>>4)&3);
  vec3 wall=raw?rawAlb(tc,mm.rgb,tint):tinted(tc,mm.rgb,tint);
  float bay=vD.x/20., fh=vD.y/20., ww=vD.z/255., wh=vD.w/255., L=vA.z, top=vA.w, gh=shop?4.4:0.;
  wall*=(.86+.28*macro)*(1.-.28*grime)*(.85+.25*stain)*(1.-.35*(1.-smoothstep(-.5,2.,uv.y)));
  wall*=1.-.25*smoothstep(top-3.,top,uv.y)*grime;
  sAlb=wall; sRough=clamp(tn.b,.45,1.); PERT(.9)
  float nb=max(floor(L/bay+.5),1.), bw=L/nb;
  if(!blank&&L>1.6){
    float far=smoothstep(.2,.7,max(fw.x/bw,fw.y/fh));
    if(shop&&uv.y<gh){
      float sn=max(floor(L/7.5+.5),1.), sw=L/sn, ci=floor(uv.x/sw);
      vec2 c=vec2(uv.x-ci*sw,uv.y), lo=vec2(.35,.45), hi=vec2(sw-.35,3.3);
      float id=h21(vec2(ci,seed)); float si=floor(id*20.);
      float ins=aaBox(c,lo,hi,fw);
      vec2 sq=(c-vec2(.35,3.5))/vec2(sw-.7,.65);
      if(sq.x>0.&&sq.x<1.&&sq.y>0.&&sq.y<1.){ vec2 su=signUv(si,sq); vec4 sg=textureLod(tSign,su,log2(max(fw.x*150.,1.))); sAlb=sg.rgb*.8; sEmis=sAlb*textureLod(tSignM,su,1.).r*uNight*2.; }
      if(ins>0.){ Win W=shadeWin(clamp((c-lo)/(hi-lo),0.,1.),hi-lo,id*100.,4.,seed,tint,4.,floor(h11(id*7.)*10.)); APPLYW(W,ins) }
    } else {
      float y=uv.y-gh, nf=max(floor((top-gh)/fh+.25),1.);
      vec2 cell=vec2(floor(uv.x/bw),floor(y/fh)), c=vec2(uv.x-cell.x*bw,y-cell.y*fh);
      float sill=(1.-wh)*.55;
      vec2 lo=vec2((1.-ww)*.5*bw,sill*fh), hi=vec2((.5+ww*.5)*bw,(sill+wh)*fh);
      bool valid=cell.y>=0.&&cell.y<nf&&(cell.y+1.)*fh<=top-gh+.8;
      if(bands){ float b=1.-smoothstep(.08,.08+fw.y,abs(c.y-.05)); sAlb*=1.+.2*b; }
      if(valid){
        float ins=aaBox(c,lo,hi,fw);
        float under=step(lo.x,c.x)*step(c.x,hi.x)*step(c.y,lo.y);
        sAlb*=1.-under*.3*grime;
        float sur=aaBox(c,lo-vec2(.1,.12),hi+vec2(.1,.12),fw)*(1.-far);
        sAlb=frame<1.5?mix(sAlb,vec3(.5,.48,.45),sur*.75):sAlb*(1.-.3*sur);
        vec3 avgE=mix(skyCol(reflect(-V,gN))*.1,vec3(1.,.72,.45)*.2,uNight);
        if(far>=1.){ sAlb=mix(sAlb,vec3(.04),ww*wh); sEmis=avgE*ww*wh; }
        else if(ins>0.||far>0.){
          vec2 cw=clamp((c-lo)/(hi-lo),0.,1.), sz=hi-lo;
          float fl=.15+.5*h21(vec2(cell.y,seed));
          Win W=shadeWin(cw,sz,h21(cell+seed*1.7)*100.,kind,seed,tint,frame,fl);
          vec3 d=vec3(dot(-V,gT),dot(-V,gB),dot(-V,gN));
          float rev=1.-aaBox(cw-d.xy/max(-d.z,.4)*.12/sz,vec2(0.),vec2(1.),vec2(.03));
          W.emis*=(1.-rev*.85)*(.55+.45*smoothstep(1.,.7,cw.y)); W.alb=mix(W.alb,wall*.45,rev);
          W.emis=mix(W.emis,avgE,far); W.alb=mix(W.alb,vec3(.04),far); W.rough=mix(W.rough,.6,far); W.n=normalize(mix(W.n,gN,far));
          ins=mix(ins,ww*wh,far);
          APPLYW(W,ins)
        }
      }
    }
  }
}
else if(mode==9){ // tower
  MAT(layer)
  int pat=aux&7;
  float bay=vD.x/20., fh=vD.y/20., ww=vD.z/255., wh=vD.w/255.;
  vec3 glassT=uGlass[int(vA.w/1000.)];
  float top=mod(vA.w,1000.);
  float nb=max(floor(vA.z/bay+.5),1.), bw=vA.z/nb;
  float gy=uv.y-((aux&8)!=0?4.4:0.);
  vec2 g=vec2(bw,fh), cell=floor(vec2(uv.x,gy)/g), c=vec2(uv.x,gy)-cell*g;
  vec2 lo=vec2((1.-ww)*.5*bw,(1.-wh)*.5*fh), hi=g-lo;
  float far=smoothstep(.25,.8,max(fw.x/bw,fw.y/fh));
  float ins=aaBox(c,lo,hi,fw);
  bool off=uv.y>top-1.2||gy<0.;
  if(off) ins=0.;
  vec3 wall=tinted(tc,mm.rgb,tint)*(.9+.2*macro)*(1.-.15*grime);
  sAlb=wall; sRough=.6; PERT(.5)
  if(pat==0){ sAlb=wall*.35; sMetal=.4; sRough=.4; }
  if(pat==1||pat==4){ // shaded reveals beside piers
    float e=min(c.x,bw-c.x)/max(lo.x,.01); sAlb*=.75+.3*smoothstep(1.,.3,e);
    sN=normalize(sN+gT*(c.x<bw*.5?.5:-.5)*step(.6,e)*(1.-ins));
  }
  if(pat==4&&c.x>lo.x&&c.x<hi.x) sAlb*=.7;
  if(pat==5){ sAlb*=.8+.25*step(lo.x,c.x); }
  // parallax reveal: the jambs shade one side of each opening
  vec3 td=vec3(dot(-V,gT),dot(-V,gB),max(dot(V,gN),.2));
  vec2 sh=td.xy/td.z*(pat==0?.05:.16);
  float rev=(1.-aaBox(c+sh,lo,hi,fw))*(1.-far);
  float cov=mix(ins,off?0.:ww*wh,far);
  sMetal*=1.-cov;
  if(cov>0.){
    // offices light up per floor zone
    float zone=h21(vec2(floor(cell.x/6.),cell.y)+seed);
    float fl=zone>.72?.85:(zone>.5?.3:.04);
    vec2 rid=vec2(floor(uv.x/6.),cell.y);
    float id=h21(rid+seed)*100.;
    vec3 R=reflect(-V,normalize(gN+(gT*(h21(cell)-.5)+gB*(h21(cell+9.)-.5))*.04*(1.-far)));
    float fr=.04+.96*pow(1.-max(dot(gN,V),0.),5.);
    vec3 refl=envRefl(R,true);
    float k=pat==0?.3+.65*fr:.12+.75*fr;
    vec3 gt=glassT*2.4;
    vec2 rp=vec2(fract(uv.x/6.),clamp((c.y-lo.y)/(hi.y-lo.y),0.,1.));
    vec3 d=vec3(dot(-V,gT),dot(-V,gB),min(dot(-V,gN),-.1));
    float on=step(h21(rid*1.3+seed),fl);
    vec3 lc=mix(vec3(1.,.8,.58),vec3(.85,.92,1.),step(.55,h11(seed)));
    vec3 inside=far<1.?room(rp*2.-1.,d,8.+floor(h11(id)*4.),1.6):vec3(.3);
    float blind=step(1.-h11(id*3.1)*.7,rp.y)*step(.5,h11(id*1.7));
    inside=mix(inside,vec3(.6),blind*.8);
    vec3 e=min(refl,vec3(2.5))*k*mix(vec3(1.),gt*.8,pat==0?.85:.5)+inside*gt*uAmb*.12*(1.-uNight)+inside*lc*mix(on,.3,far)*smoothstep(.5,1.3,uGlow)*1.1;
    e*=1.-rev*.6;
    sAlb=mix(sAlb,mix(vec3(.01),wall*.4,rev),cov); sRough=mix(sRough,mix(.06,.3,far),cov); sEmis=e*cov; sSpec=mix(1.,.3,cov);
    sN=normalize(mix(sN,gN,cov));
  }
}
else if(mode==3||mode==5){
  vec2 sz=vA.zw; float id=vD.x*1.37+vD.y*7.13;
  Win W=shadeWin(clamp(uv,0.,1.),sz,id,mode==5?4.:layer,seed,tint,float(aux),mode==5?layer:vD.w/255.);
  APPLYW(W,1.)
}
else if(mode==10){ // sign
  vec2 su=aux==1?vec2((layer+uv.x)/16.,.75+(1.-uv.y)*.25):signUv(layer,uv);
  vec4 sg=texture(tSign,su); vec3 c=sg.rgb; float m=texture(tSignM,su).r;
  sAlb=mix(vec3(lum(c)),c,.75)*.7; sRough=.5;
  sEmis=c*(m*1.6+.15)*mix(.12,1.,uNight);
}
else if(mode==6){
  if(aux==3){ sAlb=vec3(.2,0.,0.); sEmis=vec3(6.,.3,.1)*step(.5,fract(uTime*.5+seed*.1))*max(uNight,.1); }
  else { sAlb=tint; sEmis=tint*mix(.2,4.,uNight); sRough=.4; }
}
else if(mode==11){ // far masses
  if(layer<.5){
    vec2 g=vec2(3.,3.2), cell=floor(uv/g), q=fract(uv/g);
    float far=smoothstep(.3,1.,max(fw.x/g.x,fw.y/g.y));
    float win=mix(aaBox(q,vec2(.25,.3),vec2(.75,.8),fw/g),.25,far);
    sAlb=mix(tint*.8,vec3(.05),win); sRough=.8;
    sEmis=vec3(1.,.7,.42)*mix(step(.75,h21(cell+seed)),.22,far)*win*smoothstep(.4,1.3,uGlow)*.9;
  } else {
    float n=h21(floor(vW.xz/7.));
    sAlb=tint*(.7+.35*n)*(.85+.3*macro); sRough=.9;
  }
}
else if(mode==8){
  float y=fract(uv.y/3.), x=fract(uv.x/8.), open=step(.38,y)*step(y,.92)*step(.06,x);
  MAT(3.)
  sAlb=mix(tinted(tc,mm.rgb,tint),vec3(.02),open); sEmis=open*vec3(.9,1.,.9)*.3*uNight*step(.85,y); sRough=.9;
}
float canyonH=vis.b*127.;
float above=(mode==1||mode==9)?max(vA.y,0.):max(vW.y-cityH(vW.xz+gN.xz*8.),0.);
float cv=mix(mix(vis.r,1.,smoothstep(0.,canyonH*1.5+8.,above)),1.,uExt);
sAO*=mix(.6,1.,cv);
// warm bounce from sunlit neighbours
sEmis+=sAlb*vec3(.4,.34,.28)*uSunCol*(1.-cv)*.2*(1.-uNight);
`;

export function cityMaterial(g: Gfx, glass: number[]): THREE.MeshStandardMaterial {
  const arr = Array.from({ length: 32 }, (_, i) => new THREE.Color(glass[i] ?? 0x607080));
  return patch(g, { key: 'city', vHead, vMain: 'vA=aA; vB=aB; vC=aC; vD=aD;', fHead: 'uniform vec3 uGlass[32];\n' + fHead, surf, uniforms: { uGlass: { value: arr } } });
}
