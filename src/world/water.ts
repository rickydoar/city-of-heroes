import * as THREE from 'three';
import { WorldData } from './data';
import { Gfx, patch, loadTex, U } from './gfx';
import { createLakes } from './lakes';
import { TRACE } from './cityShader';

export async function createWater(d: WorldData, g: Gfx, craters: U, craterN: U) {
  const [wn, shore] = await Promise.all([loadTex('tex/water.png', false, true, 8), loadTex('shore.png', false)]);
  const mk = (lake: boolean) => patch(g, {
    key: lake ? 'lake' : 'sea', uniforms: { tWave: { value: wn }, tShore: { value: shore } },
    vHead: lake ? 'attribute vec4 aS; varying vec4 vS;' : '', vMain: lake ? 'vS=aS;' : '',
    fHead: TRACE + (lake ? 'uniform sampler2DArray tAlb; uniform vec4 uMat[44]; varying vec4 vS;' : '') + `uniform sampler2D tWave, tShore; uniform int uTrace;
      vec2 wv(vec2 p, float sc, float an, vec2 sp){ float c=cos(an), s=sin(an); mat2 m=mat2(c,s,-s,c); return (texture(tWave,m*p*sc+sp*uTime).xy*2.-1.)*m; }`,
    surf: `
    vec2 p=vW.xz; float t=uTime;
    float px=length(fwidth(p));
    // each octave turns into roughness once it is sub-pixel
    vec4 res=1.-smoothstep(vec4(.05,.15,.5,1.5),vec4(.4,1.2,4.,12.),vec4(px));
    float gust=.55+.9*texture(tNoise,p*.0015+vec2(t*.004,t*.002)).r;
    vec2 n=wv(p,.21,.3,vec2(.05,.02))*.35*res.x+wv(p,.071,1.9,vec2(-.02,.03))*.5*res.y+wv(p,.023,4.1,vec2(.012,.008))*.6*res.z+wv(p,.0061,2.7,vec2(.004,-.003))*.6*res.w;
    n*=gust*${lake ? '.4' : '1.'};
    float lost=dot(1.-res,vec4(.25));
    sN=normalize(vec3(n.x*.45,1.,n.y*.45));
    vec2 w=wuv(p);
    float inb=step(0.,w.x)*step(w.x,1.)*step(0.,w.y)*step(w.y,1.);
    float shore=${lake ? '300.' : 'mix(1000.,texture(tShore,w).r*1020.,inb)'};
    float shallow=1.-smoothstep(0.,300.,shore);
    sAlb=${lake ? 'vec3(.03,.042,.03)' : 'mix(vec3(.018,.034,.036),vec3(.04,.058,.05),shallow*.8)'};
    sRough=.08+lost*.14; sMetal=0.;
    vec3 R=reflect(-V,sN); R.y=abs(R.y)+.01; R=normalize(R);
    float fr=.02+.98*pow(1.-max(dot(sN,V),0.),5.);
    vec3 refl=skyCol(R);
    ${lake ? '' : `if(uTrace>0&&R.y<.5){
      // march the skyline for reflections and night light streaks
      vec3 rr=normalize(vec3(R.x,R.y*.8,R.z)); float tt=20.;
      for(int i=0;i<20;i++){ vec3 q=vW+rr*tt; float h=cityH(q.xz);
        if(q.y<h){ float b=cityB(q.xz);
          vec2 cell=floor(vec2(atan(rr.z,rr.x)*400.,q.y/6.));
          vec3 c=mix(vec3(.08,.08,.07),vec3(.16,.155,.15),b)*uAmb;
          c+=b*step(.55,h21(cell))*vec3(1.,.72,.42)*uNight*2.5+vec3(1.,.7,.4)*uNight*.25*(1.-smoothstep(0.,15.,q.y));
          refl=mix(c,refl,clamp(tt/6000.,.15,.8)); break; }
        tt*=1.33; }
    }`}
    sEmis=refl*fr*${lake ? '.45' : '.7'}; sSpec=${lake ? '.25' : '.35'};
    ${lake ? `
    // shallows along the bank: vS.x runs from 0 at the shore to 1 in deep water
    if(vS.x<.999){
      vec4 n1=texture(tNoise,p*.03), n2=texture(tNoise,p*.23);
      vec4 m=uMat[8]; float bed=clamp(lum(texture(tAlb,vec3((p+n*.3)*m.w,8.)).rgb)/lum(m.rgb),.5,1.8);
      float depth=clamp(vS.x+(n2.r-.5)*.35+(n1.g-.5)*.3,0.,1.), fade=1.-smoothstep(.8,1.,vS.x);
      float shoal=(1.-smoothstep(0.,.9,depth))*fade;
      float weed=smoothstep(.55,.72,n2.g*.6+n1.r*.4)*(1.-smoothstep(.1,.6,depth))*(1.-vS.z)*fade;
      sAlb=mix(mix(sAlb,vec3(.085,.075,.05)*bed,shoal*.85),vec3(.05,.065,.025)*bed,weed);
      // the bank hides the low sky
      sEmis*=1.-.6*(1.-smoothstep(0.,1.,vS.x)); sEmis*=1.-weed;
      sRough=mix(sRough,.7,weed);
    }` : `
    float ocean=smoothstep(-5000.,-8000.,p.x);
    float nz=texture(tNoise,p*.01+t*.01).g;
    float band=sin(shore*.25+t*1.2+nz*6.)*.5+.5;
    float foam=(1.-smoothstep(0.,mix(8.,70.,ocean),shore+nz*16.))*mix(.3,1.,ocean);
    foam*=smoothstep(.35,.8,band*.6+texture(tNoise,p*.08+t*.02).b*.8);
    foam=clamp(foam+smoothstep(.75,1.,length(n)+gust*.2)*res.y*.2,0.,1.);
    sAlb=mix(sAlb,vec3(.6),foam); sRough=mix(sRough,.8,foam); sEmis*=1.-foam;`}
    `,
  });
  const grp = new THREE.Group();
  // grid with exponentially growing cells, kept centred under the camera
  const geo = new THREE.PlaneGeometry(2, 2, 48, 48).rotateX(-Math.PI / 2);
  const pa = geo.attributes.position;
  const ex = (v: number) => Math.sign(v) * (Math.pow(400, Math.abs(v)) - 1) * 150;
  for (let i = 0; i < pa.count; i++) pa.setXYZ(i, ex(pa.getX(i)), 0, ex(pa.getZ(i)));
  const sea = new THREE.Mesh(geo, mk(false));
  sea.frustumCulled = false; sea.receiveShadow = true; sea.renderOrder = -1;
  grp.add(sea);
  const lakes = createLakes(d, g, mk(true), craters, craterN);
  grp.add(lakes.group);
  return { group: grp, update(c: THREE.Vector3) { sea.position.set(Math.round(c.x / 100) * 100, 0, Math.round(c.z / 100) * 100); lakes.update(c); } };
}
