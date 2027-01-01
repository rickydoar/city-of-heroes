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
uniform sampler2DArray tAlb, tNrm, tFac, tFacN, tFacM, tRoom;
uniform sampler2D tSign, tSignM;
uniform vec4 uMat[32]; uniform vec2 uFac[12]; uniform int uTrace;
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
  vec3 city=envCity(vec3(r.x,r.y*.8+.05,r.z),2.)*uAmb*1.3;
  return mix(sky,city,smoothstep(.45,.0,r.y)*.8);
}
float aaBox(vec2 p, vec2 lo, vec2 hi, vec2 fw){ vec2 a=smoothstep(lo-fw,lo+fw,p)*(1.-smoothstep(hi-fw,hi+fw,p)); return a.x*a.y; }
vec3 tinted(vec3 tc, vec3 mean, vec3 tint){
  float l=lum(tc)/max(lum(mean),.005);
  return tint*clamp(mix(vec3(l),tc/max(mean,vec3(.005)),.3),.3,2.);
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
  else { layer=12.+extra; lit=1.; lc=extra>=10.?vec3(1.,.93,.85):(extra>=8.?vec3(1.,.6,.35):vec3(1.,.82,.62)); }
  vec2 ext=shop?vec2(1.1,1.15):(curtain?vec2(1.,1.2):vec2(2.,1.6));
  vec2 rp=(wp*2.-1.)/ext; if(!shop) rp.y+=.1;
  vec3 dd=d; if(r3>.5){ rp.x=-rp.x; dd.x=-dd.x; }
  vec3 inside;
  if(shop){ // deep, wide shop volume
    vec3 o=vec3((wp.x-.5)*sz.x,wp.y*sz.y,0.); vec3 bx=vec3(sz.x*.5+.3,sz.y+.4,7.);
    vec3 lim=vec3(d.x>0.?bx.x:-bx.x,d.y>0.?bx.y:-.5,-bx.z); vec3 tt=(lim-o)/(d+1e-5);
    float t=min(min(tt.x,tt.y),tt.z); vec3 h=o+d*t;
    vec3 rel=h-vec3(0.,1.4,1.5); vec2 q=vec2(rel.x/(-rel.z)/(bx.x/4.5),(rel.y)/(-rel.z)/.62);
    if(r3>.5) q.x=-q.x;
    q=clamp(q,-.98,.98);
    inside=textureLod(tRoom,vec3(q*.5*vec2(1.,-1.)+.5,layer),clamp(log2(GD/30.),0.,5.)).rgb;
    inside*=mix(1.,.6,clamp(t/8.,0.,1.));
  } else inside=room(rp,dd,layer,sz.x*ext.x/(sz.y*ext.y));
  if(shop){
    // parallax layers: mid-floor fixtures and a window display
    vec2 m=wp*sz; vec2 sl=d.xy/-d.z;
    vec2 mid=m+sl*2.2, fore=m+sl*.45;
    float trade=floor(extra/2.);
    // ceiling light rows
    vec3 L=vec3(0.);
    if(d.y>0.){ float tc=(sz.y+.3-m.y)/max(sl.y,1e-3); vec2 cp=vec2(m.x+sl.x*tc,tc);
      vec2 g=fract(cp/vec2(1.6,2.))-.5; L+=lc*smoothstep(.12,.06,length(g))*1.5*step(tc,8.); }
    // mid fixtures
    float fx=0.; vec3 fc=vec3(.2);
    if(trade==2.||trade==3.){ // mid-floor fixtures cut from the second photo of the trade
      vec2 q=vec2(fract(mid.x/3.),mid.y/2.2);
      fx=smoothstep(.1,.14,q.x)*smoothstep(.9,.86,q.x)*step(q.y,.62);
      fc=textureLod(tRoom,vec3(.3+q.x*.4,.75-q.y*.5,12.+trade*2.+1.-mod(extra,2.)),1.).rgb;
    } else if(trade<1.5||trade==4.){ // counter and tables
      fx=step(mid.y,.75)*step(.3,fract(mid.x/5.));
      fc=vec3(.16,.1,.06)*(.7+.3*step(.68,mid.y));
      float lamp=length(vec2(fract(mid.x/1.8)-.5,(mid.y-2.1)/1.8));
      L+=lc*smoothstep(.06,.03,lamp)*2.;
    } else { fx=step(mid.y,.9)*step(abs(mid.x-sz.x*.5),1.6); fc=vec3(.3,.28,.26); }
    inside=mix(inside,fc*(.4+.5*clamp(mid.y,0.,1.)),fx*.6);
    if(trade<3.5){ // window display: a low table with a photographed arrangement
      float k=floor(fore.x/2.6); vec2 q=vec2(fract(fore.x/2.6),fore.y);
      float on=step(.55,h11(k+id))*step(.25,q.x)*step(q.x,.75);
      float top=.45+.25*h11(k*3.1+id);
      vec3 dc=textureLod(tRoom,vec3(.35+q.x*.3,.8-q.y*.3,layer),1.).rgb;
      inside=mix(inside,q.y<top-.25?vec3(.12,.09,.07):dc*1.1,on*step(q.y,top)*.9);
    }
    inside+=L*.5;
  }
  float cover=0.; vec3 cc=vec3(.7,.66,.6);
  if(!shop){
    float bl=h11(id*7.77+1.3);
    if(kind<.5&&bl<.4){ float cw=.12+.3*r3; cover=max(step(wp.x,cw),step(1.-cw,wp.x)); cc=mix(vec3(.75,.7,.62),vec3(.5,.4,.34),step(.7,r1))*(.8+.2*sin(wp.x*sz.x*35.)); }
    else if(bl<.72){ float drop=fract(bl*13.7)*.8; cover=step(1.-drop,wp.y); cc=vec3(.68,.67,.64)*(.88+.12*step(.5,fract(wp.y*sz.y*16.))); }
  }
  vec3 day=shop?inside*lc*.32+inside*uAmb*.12:inside*uAmb*(curtain?.22:.4);
  vec3 night=inside*lc*lit*(shop?1.8:1.7)+inside*.012;
  vec3 inner=mix(day,night,uNight);
  inner=mix(inner,mix(cc*uAmb*.22,cc*lc*(lit*.45+.01),uNight),cover*.9);
  vec2 jit=(h22(vec2(id,bseed))-.5)*(curtain?.03:.012);
  vec3 n=normalize(GN+gT*jit.x+gB*jit.y);
  float fr=.04+.96*pow(1.-max(dot(n,GV),0.),5.);
  vec3 R=reflect(-GV,n);
  vec3 refl=envRefl(R,curtain||shop);
  float k=curtain?.28+.7*fr:(shop?fr*.6:min(.55,fr+.06));
  vec3 rt=curtain?tint*3.:vec3(1.);
  o.emis=inner*(1.-k)*(curtain?mix(vec3(1.),tint*3.,.6):vec3(1.))+refl*k*rt*(curtain?mix(1.,.35,uNight):1.);
  o.alb=vec3(.012); o.rough=.05; o.n=n;
  if(frame>0.){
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
float grime=texture(tGrime,vec2(uv.x*.07+seed*.37,-uv.y*.08+seed*.21)).r*smoothstep(.35,.65,texture(tNoise,uv*.05+seed).g);
float stain=texture(tGrime,uv*.06+seed*.11).g;
#define MAT(L) vec4 mm=uMat[int(L)]; vec3 tuv=vec3(vec2(uv.x,-uv.y)*mm.w,L); vec3 tc=textureGrad(tAlb,tuv,gdx*mm.w,gdy*mm.w).rgb; vec4 tn=textureGrad(tNrm,tuv,gdx*mm.w,gdy*mm.w);
#define PERT(s) { vec3 pn=unpackN(tn,s); sN=normalize(gT*pn.x+gB*pn.y+gN*pn.z); }
#define APPLYW(W,k) sAlb=mix(sAlb,W.alb,k); sRough=mix(sRough,W.rough,k); sEmis=mix(sEmis,W.emis,k); sN=normalize(mix(sN,W.n,k)); sSpec=mix(1.,.35,k);

if(mode==0||mode==4||mode==7){
  MAT(layer)
  sAlb=mode==4?tc*tint:tinted(tc,mm.rgb,tint);
  sRough=clamp(tn.b,.3,1.);
  if(int(layer)==28){ sMetal=.6; sRough=.25+tn.b*.4; }
  if(int(layer)==27) sMetal=.35;
  PERT(1.)
  sAlb*=.85+.3*macro;
  if(abs(gN.y)<.5) sAlb*=1.-.22*grime; else sAlb*=.75+.4*stain;
  if(mode==7){ sAlb*=.6; sAO*=.55; }
  if(aux==1){ sAlb*=.15+.5*stain; sRough=1.; sMetal=0.; }
  if(aux==2){ float st=step(.5,fract(uv.x*1.4)); sAlb=mix(sAlb,vec3(.55,.52,.46)*clamp(lum(tc)/mm.g,.6,1.4),st*.85); }
  if(aux==3){ float s=.5-abs(fract(uv.y*2.2)-.5); sAlb*=mix(.55,1.,smoothstep(0.,.08,s)); sMetal=.2; }
  if(aux==4){ sEmis=vec3(1.,.35,.08)*smoothstep(.55,.9,texture(tNoise,uv*.3+uTime*.05).g)*2.; sAlb*=.3; }
}
else if(mode==1){
  MAT(layer)
  bool raw=(aux&4)!=0, shop=(aux&8)!=0, bands=(aux&64)!=0, blank=(aux&128)!=0;
  float kind=float(aux&3), frame=float((aux>>4)&3);
  vec3 wall=raw?tc*tint:tinted(tc,mm.rgb,tint);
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
      if(sq.x>0.&&sq.x<1.&&sq.y>0.&&sq.y<1.){ vec2 su=signUv(si,sq); sAlb=textureLod(tSign,su,log2(max(fw.x*150.,1.))).rgb*.8; sEmis=sAlb*textureLod(tSignM,su,1.).r*uNight*2.5; }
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
        vec3 avgE=mix(skyCol(reflect(-V,gN))*.1,vec3(1.,.72,.45)*.22,uNight);
        if(far>=1.){ sAlb=mix(sAlb,vec3(.04),ww*wh); sEmis=avgE*ww*wh; }
        else if(ins>0.||far>0.){
          vec2 cw=clamp((c-lo)/(hi-lo),0.,1.), sz=hi-lo;
          float fl=.15+.5*h21(vec2(cell.y,seed));
          Win W=shadeWin(cw,sz,h21(cell+seed*1.7)*100.,kind,seed,tint,frame,fl);
          vec3 d=vec3(dot(-V,gT),dot(-V,gB),dot(-V,gN));
          float rev=1.-aaBox(cw-d.xy/max(-d.z,.25)*.2/sz,vec2(0.),vec2(1.),vec2(.03));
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
  bool off=uv.y>top-3.||gy<0.;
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
  vec2 sh=td.xy/td.z*(pat==0?.08:.35);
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
    float k=pat==0?.22+.7*fr:.08+.8*fr;
    vec3 gt=glassT*2.4;
    vec2 rp=vec2(fract(uv.x/6.),clamp((c.y-lo.y)/(hi.y-lo.y),0.,1.));
    vec3 d=vec3(dot(-V,gT),dot(-V,gB),min(dot(-V,gN),-.1));
    float on=step(h21(rid*1.3+seed),fl);
    vec3 lc=mix(vec3(1.,.8,.58),vec3(.85,.92,1.),step(.55,h11(seed)));
    vec3 inside=far<1.?room(rp*2.-1.,d,8.+floor(h11(id)*4.),1.6):vec3(.3);
    float blind=step(1.-h11(id*3.1)*.7,rp.y)*step(.5,h11(id*1.7));
    inside=mix(inside,vec3(.6),blind*.8);
    vec3 e=min(refl,vec3(2.5))*k*mix(vec3(1.),gt*.8,pat==0?.85:.5)+inside*gt*uAmb*.12*(1.-uNight)+inside*lc*mix(on,.3,far)*uNight*1.5;
    e*=1.-rev*.8;
    sAlb=mix(sAlb,mix(vec3(.01),wall*.4,rev),cov); sRough=mix(sRough,mix(.06,.3,far),cov); sEmis=e*cov; sSpec=mix(1.,.3,cov);
    sN=normalize(mix(sN,gN,cov));
  }
}
else if(mode==2){
  vec2 fm=uFac[int(layer)];
  vec3 tuv=vec3(vec2(uv.x+seed*.71,-uv.y)*fm.x,layer);
  vec3 tc=textureGrad(tFac,tuv,gdx*fm.x,gdy*fm.x).rgb; vec4 tn=textureGrad(tFacN,tuv,gdx*fm.x,gdy*fm.x);
  vec4 tm=textureGrad(tFacM,tuv,gdx*fm.x,gdy*fm.x);
  float glass=clamp(max(tm.r,1.-smoothstep(.12,.35,tn.b)),0.,1.);
  sAlb=tc*mix(vec3(1.),tint*2.,.35)*(.9+.2*macro); sRough=mix(clamp(tn.b,.35,1.),.08,glass);
  PERT(1.)
  float fr=.04+.96*pow(1.-max(dot(gN,V),0.),5.);
  sAlb*=mix(1.,.4,glass);
  sEmis=envRefl(reflect(-V,gN),false)*(.08+.9*fr)*glass;
  sEmis+=tm.g*mix(vec3(1.,.78,.52),vec3(.85,.92,1.),step(.6,h11(seed)))*uNight*1.4;
}
else if(mode==3||mode==5){
  vec2 sz=vA.zw; float id=vD.x*1.37+vD.y*7.13;
  Win W=shadeWin(clamp(uv,0.,1.),sz,id,mode==5?4.:layer,seed,tint,float(aux),mode==5?layer:vD.w/255.);
  APPLYW(W,1.)
  if(vD.z>0.){
    float n=texture(tNoise,uv*sz*.7+id).g, hole=smoothstep(.3,.4,n+(1.-length(uv-.5)*1.6)*.5);
    sEmis*=1.-hole; sAlb=mix(sAlb,vec3(.01),hole); sRough=mix(sRough,1.,hole);
  }
}
else if(mode==10){ // sign
  vec2 su=aux==1?vec2((layer+uv.x)/16.,.75+(1.-uv.y)*.25):signUv(layer,uv);
  vec3 c=texture(tSign,su).rgb; float m=texture(tSignM,su).r;
  sAlb=mix(vec3(lum(c)),c,.7)*.6; sRough=.5;
  sEmis=c*(m*2.2+.25)*mix(.08,1.,uNight);
}
else if(mode==6){
  if(aux==3){ sAlb=vec3(.2,0.,0.); sEmis=vec3(6.,.3,.1)*step(.5,fract(uTime*.5+seed*.1))*max(uNight,.1); }
  else { sAlb=tint; sEmis=tint*mix(.3,3.,uNight); sRough=.4; }
}
else if(mode==8){
  float y=fract(uv.y/3.), x=fract(uv.x/8.), open=step(.38,y)*step(y,.92)*step(.06,x);
  MAT(3.)
  sAlb=mix(tinted(tc,mm.rgb,tint),vec3(.02),open); sEmis=open*vec3(.9,1.,.9)*.3*uNight*step(.85,y); sRough=.9;
}
float canyonH=vis.b*127.;
float above=(mode==1||mode==2||mode==9)?max(vA.y,0.):max(vW.y-cityH(vW.xz+gN.xz*8.),0.);
float cv=mix(vis.r,1.,smoothstep(0.,canyonH*1.5+8.,above));
sAO*=mix(.6,1.,cv);
// warm bounce from sunlit neighbours
sEmis+=sAlb*vec3(.4,.34,.28)*uSunCol*(1.-cv)*.35*(1.-uNight);
`;

export function cityMaterial(g: Gfx, glass: number[]): THREE.MeshStandardMaterial {
  const arr = Array.from({ length: 32 }, (_, i) => new THREE.Color(glass[i] ?? 0x607080));
  return patch(g, { key: 'city', vHead, vMain: 'vA=aA; vB=aB; vC=aC; vD=aD;', fHead: 'uniform vec3 uGlass[32];\n' + fHead, surf, uniforms: { uGlass: { value: arr } } });
}
