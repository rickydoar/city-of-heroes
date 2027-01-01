import * as THREE from 'three';
import type { Shared } from './materials';
import type { Env } from './particles';
import { MASK, R, type TypeLook } from './config';

export interface Decal {
  pos: THREE.Vector3; normal: THREE.Vector3; size: number; mask: number;
  color: THREE.Color; opacity: number; glow: THREE.Color; cool: number; born: number;
  /** 0 darken/cover, 1 light cover (frost), 2 glass cracks */
  mode: number; rot: number; depth: number; owner: number; fade: number; aspect: number; life: number;
}

export interface PostCtx { renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera; target: THREE.WebGLRenderTarget; depth: THREE.Texture; width: number; height: number }

const _m = new THREE.Matrix4(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _s = new THREE.Vector3();

/**
 * Surface marks. With scene depth available they are projected boxes drawn after opaque geometry,
 * so they wrap recesses and curbs; otherwise they fall back to flat quads.
 */
export class Decals {
  list: Decal[] = [];
  mesh: THREE.Mesh;
  private g: THREE.InstancedBufferGeometry;
  private attrs: THREE.InstancedBufferAttribute[];
  private mat: THREE.ShaderMaterial;
  private scene = new THREE.Scene();
  private dirty = true;
  projected: boolean;

  constructor(private cap: number, private sh: Shared, env: Env, projected: boolean) {
    this.projected = projected;
    const g = (this.g = new THREE.InstancedBufferGeometry());
    if (projected) {
      const b = new THREE.BoxGeometry(2, 2, 2);
      g.setAttribute('position', b.attributes.position); g.setIndex(b.index);
    } else {
      g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    }
    this.attrs = [4, 4, 4, 4, 4, 4, 4].map((k) => new THREE.InstancedBufferAttribute(new Float32Array(cap * k), k).setUsage(THREE.DynamicDrawUsage));
    ['iX', 'iY', 'iZ', 'iO', 'iC', 'iG', 'iK'].forEach((n, i) => g.setAttribute(n, this.attrs[i]));
    g.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      defines: projected ? { PROJECTED: 1 } : {},
      uniforms: {
        tMask: { value: sh.assets.masks }, tGlass: { value: sh.assets.glass }, tNoise: { value: sh.assets.noise }, tDepth: env.depth, uScreen: env.screen,
        uInvVP: { value: new THREE.Matrix4() }, uTime: sh.time, uEmit: sh.emit, uSun: env.sun, uSunDir: env.sunDir, uSky: env.sky,
      },
      transparent: true, depthWrite: false, depthTest: !projected, side: projected ? THREE.BackSide : THREE.FrontSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      polygonOffset: !projected, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
      vertexShader: /* glsl */ `
attribute vec4 iX, iY, iZ, iO, iC, iG, iK;
varying vec3 vX, vY, vZ, vO; varying vec4 vC, vG, vK; varying vec2 vUv; varying float vA;
void main(){
  vX=iX.xyz; vY=iY.xyz; vZ=iZ.xyz; vO=iO.xyz; vC=iC; vG=iG; vK=iK; vA=iO.w; vUv=position.xy;
  vec3 w = iO.xyz + iX.xyz*position.x + iY.xyz*position.y + iZ.xyz*(position.z);
  #ifndef PROJECTED
  w += normalize(iZ.xyz)*0.04;
  #endif
  gl_Position = projectionMatrix*viewMatrix*vec4(w,1.);
}`,
      fragmentShader: /* glsl */ `
uniform sampler2D tMask, tGlass, tNoise, tDepth; uniform vec4 uScreen; uniform mat4 uInvVP;
uniform float uTime, uEmit; uniform vec3 uSun, uSunDir, uSky;
varying vec3 vX, vY, vZ, vO; varying vec4 vC, vG, vK; varying vec2 vUv; varying float vA;
void main(){
  vec3 N = normalize(vZ);
  float fall = 1.;
  vec2 uv = vUv;
  #ifdef PROJECTED
  vec2 suv = gl_FragCoord.xy*uScreen.xy;
  float d = texture(tDepth, suv).r;
  vec4 wp = uInvVP*vec4(suv*2.-1., d*2.-1., 1.); wp/=wp.w;
  vec3 rel = wp.xyz - vO;
  vec3 l = vec3(dot(rel,vX)/dot(vX,vX), dot(rel,vY)/dot(vY,vY), dot(rel,vZ)/dot(vZ,vZ));
  vec3 gn = normalize(cross(dFdx(wp.xyz), dFdy(wp.xyz)));
  if (d>=1. || any(greaterThan(abs(l), vec3(1.)))) discard;
  uv = l.xy;
  fall = smoothstep(1., .6, abs(l.z)) * smoothstep(.15, .5, abs(dot(gn, N)));
  #endif
  vec2 q = clamp(vec2(uv.x, -uv.y)*.5+.5, .004, .996);
  float mode = vK.y;
  vec3 m;
  if (mode > 1.5) { float a = texture(tGlass, q).r; m = vec3(a, a*.5, a); }
  else { float k=vK.x; m = texture(tMask, (vec2(mod(k,4.), floor(k/4.))+q)/vec2(4.,2.)).rgb; }
  float age = uTime - vK.z;
  float grow = smoothstep(0., .12, age*1.2 - length(uv)*.08 + .05);
  float a = m.r * vC.a * fall * vA * grow;
  vec3 light = uSky*1.2 + uSun*max(dot(N,uSunDir),0.)*.32;
  vec3 col;
  if (mode > 1.5) { col = vec3(.8,.85,.9)*light*.8; a*=.8; }
  else if (mode > .5) { col = vC.rgb*light*.8; a = clamp(a*.8 + m.b*.3*vC.a*fall*vA, 0., .7); }
  else { col = vC.rgb*light*.5; a = clamp(a + m.g*.35*vC.a*fall*vA*vK.w, 0., .97); }
  float heat = exp(-max(age,0.)/max(vG.a,.01));
  vec3 e = vec3(0.);
  if (heat > .01) {
    vec4 nz = texture(tNoise, q*2.3+vO.xz*.1);
    float k = vK.x;
    // thin glowing fissures for cracks and burns; broad scorch only smoulders in specks
    float thin = (k < 2.5 || (k > 5.5 && k < 6.5)) ? smoothstep(.5,1.,m.r)*smoothstep(.35,.8,m.b) : (1.-smoothstep(0.,.2,nz.b))*smoothstep(.55,.75,nz.r)*smoothstep(.5,.9,m.b);
    e = vG.rgb*heat*thin*.7*uEmit*fall*vA;
  }
  gl_FragColor = vec4(col*a + e, a);
}`,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; this.mesh.name = 'destruction-decals';
    this.mesh.userData.fogged = true;
    if (projected) this.scene.add(this.mesh);
  }

  add(d: Partial<Decal> & { pos: THREE.Vector3; normal: THREE.Vector3; size: number; mask: number }): Decal {
    // Replace a similar mark at the same spot.
    const dup = this.list.findIndex((o) => o.mask === d.mask && o.pos.distanceTo(d.pos) < Math.min(o.size, d.size) * 0.35);
    if (dup >= 0) { d = { ...d, size: Math.max(d.size, this.list[dup].size) }; this.list.splice(dup, 1); }
    if (this.list.length >= this.cap) this.list.shift();
    const full: Decal = {
      color: new THREE.Color(0.02, 0.018, 0.016), opacity: 0.9, glow: new THREE.Color(0, 0, 0), cool: 1, mode: 0, rot: R() * 6.283,
      depth: Math.min(1.2, Math.max(0.5, d.size * 0.3)), owner: -1, fade: 1, aspect: 1, life: 240, ...d,
      pos: d.pos.clone(), normal: d.normal.clone().normalize(), born: this.sh.time.value,
    };
    this.list.push(full); this.dirty = true;
    return full;
  }

  /** The characteristic marks of a damage type. */
  forType(look: TypeLook, pos: THREE.Vector3, normal: THREE.Vector3, size: number, owner = -1, strength = 1) {
    const glow = new THREE.Color(look.glow).multiplyScalar(look.glowAmt * 0.6);
    const wall = Math.abs(normal.y) < 0.5;
    const base = { pos, normal, size, owner, glow, cool: look.cool };
    const stain = new THREE.Color(look.stain);
    switch (look.index) {
      case 3: // fire
        this.add({ ...base, mask: wall ? MASK.soot : MASK.scorch, color: stain, opacity: 0.95 * strength, size: size * 1.3, rot: wall ? (R() - 0.5) * 0.4 : R() * 6.28, aspect: wall ? 1.3 : 1,
          pos: wall ? pos.clone().setY(pos.y + size * 0.35) : pos });
        break;
      case 4:
        this.add({ ...base, mask: MASK.frost, mode: 1, color: stain, opacity: 0.5 * strength, size: size * 1.2 });
        this.add({ ...base, mask: MASK.crack2, color: new THREE.Color(0.1, 0.16, 0.22), opacity: 0.6 * strength, size: size * 0.8 });
        break;
      case 5:
        this.add({ ...base, mask: MASK.lichtenberg, color: stain, opacity: strength, size: size * 1.3 });
        break;
      case 6: case 7: case 8:
        this.add({ ...base, mask: look.mask, color: stain, opacity: 0.9 * strength, size: size * 1.2 });
        this.add({ ...base, mask: MASK.crack, color: stain, opacity: 0.8 * strength });
        break;
      default:
        this.add({ ...base, mask: size > 3 && !wall ? MASK.crater : R() < 0.5 ? MASK.crack : MASK.crack2, color: stain.clone().multiplyScalar(0.3), opacity: 0.95 * strength });
    }
  }

  removeOwner(owner: number) {
    const n = this.list.length;
    this.list = this.list.filter((d) => d.owner !== owner);
    if (n !== this.list.length) this.dirty = true;
  }
  removeWhere(f: (d: Decal) => boolean) {
    const n = this.list.length;
    this.list = this.list.filter((d) => !f(d));
    if (n !== this.list.length) this.dirty = true;
  }
  clear() { this.list.length = 0; this.dirty = true; }

  update(dt: number) {
    const t = this.sh.time.value;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const d = this.list[i];
      if (t - d.born > d.life) { d.fade -= dt / 4; this.dirty = true; if (d.fade <= 0) this.list.splice(i, 1); }
    }
    if (!this.dirty) return;
    this.dirty = false;
    const A = this.attrs;
    this.list.forEach((d, i) => {
      _z.copy(d.normal);
      if (Math.abs(_z.y) > 0.9) _y.set(0, 0, -1); else _y.set(0, 1, 0);
      _x.crossVectors(_y, _z).normalize(); _y.crossVectors(_z, _x);
      _x.applyAxisAngle(_z, d.rot); _y.applyAxisAngle(_z, d.rot);
      _s.copy(_x).multiplyScalar(d.size); A[0].setXYZW(i, _s.x, _s.y, _s.z, 0);
      _s.copy(_y).multiplyScalar(d.size * d.aspect); A[1].setXYZW(i, _s.x, _s.y, _s.z, 0);
      _s.copy(_z).multiplyScalar(d.depth); A[2].setXYZW(i, _s.x, _s.y, _s.z, 0);
      A[3].setXYZW(i, d.pos.x, d.pos.y, d.pos.z, Math.max(0, d.fade));
      A[4].setXYZW(i, d.color.r, d.color.g, d.color.b, d.opacity);
      A[5].setXYZW(i, d.glow.r, d.glow.g, d.glow.b, d.cool);
      A[6].setXYZW(i, d.mask, d.mode, d.born, d.mask >= 3 ? 1 : 0.3);
    });
    for (const a of A) a.needsUpdate = true;
    this.g.instanceCount = this.list.length;
    this.mesh.visible = this.list.length > 0;
  }

  render(c: PostCtx) {
    if (!this.list.length) return;
    (this.mat.uniforms.uInvVP.value as THREE.Matrix4).copy(_m.multiplyMatrices(c.camera.projectionMatrix, c.camera.matrixWorldInverse)).invert();
    const r = c.renderer, ac = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(c.target);
    r.render(this.scene, c.camera);
    r.autoClear = ac;
  }
  dispose() { this.mesh.removeFromParent(); this.g.dispose(); this.mat.dispose(); }
}
