import * as THREE from 'three';
import type { LightPoint } from './kit';
import type { Shared } from './material';

/** Additive glow sprites for lamps and beacons, visible at night from far away. */
export class NightLights {
  readonly points: THREE.Points;
  private alpha: THREE.BufferAttribute;
  constructor(list: LightPoint[], sh: Shared) {
    const n = list.length, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), prm = new Float32Array(n * 4);
    list.forEach((l, i) => { pos.set([l.x, l.y, l.z], i * 3); col.set([l.r, l.g, l.b], i * 3); prm.set([l.size, l.mode, l.phase, 1], i * 4); });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
    this.alpha = new THREE.BufferAttribute(prm, 4); g.setAttribute('aPrm', this.alpha);
    const mat = new THREE.ShaderMaterial({
      uniforms: { uNight: sh.uniforms.uNight, uTime: sh.uniforms.uTime, uPx: { value: 800 } },
      vertexShader: /* glsl */`
        attribute vec3 aCol; attribute vec4 aPrm; uniform float uNight, uTime, uPx; varying vec3 vC;
        void main(){
          vec4 mv = modelViewMatrix*vec4(position,1.0); float d = -mv.z;
          float k = uNight;
          if (aPrm.y > 0.5 && aPrm.y < 1.5) { float f = fract(uTime*0.6+aPrm.z); k = max(k,0.25)*smoothstep(0.0,0.1,f)*(1.0-smoothstep(0.4,0.55,f)); }
          else if (aPrm.y > 1.5) { k *= 0.2+0.8*smoothstep(0.3,0.9,0.5+0.5*sin(aPrm.z*0.02+uTime*1.3+sin(aPrm.z*0.007-uTime*0.7)*3.0)); }
          float px = aPrm.x*uPx/max(d,1.0);
          float att = clamp(px/3.0, 0.25, 1.0) * (1.0-smoothstep(9000.0,16000.0,d));
          vC = aCol*k*att*aPrm.w;
          gl_PointSize = k*aPrm.w < 0.01 ? 0.0 : clamp(px, 3.0, 96.0);
          mv.xyz += normalize(-mv.xyz)*min(aPrm.x, d*0.5);
          gl_Position = projectionMatrix*mv;
        }`,
      fragmentShader: /* glsl */`
        varying vec3 vC;
        void main(){ vec2 p = gl_PointCoord*2.0-1.0; float r = dot(p,p); if (r>1.0) discard;
          float a = exp(-r*18.0)*3.0 + exp(-r*4.0)*0.25*(1.0-r);
          gl_FragColor = vec4(vC*a, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
    });
    this.points = new THREE.Points(g, mat); this.points.frustumCulled = false; this.points.renderOrder = 5;
    this.points.onBeforeRender = (r, _s, cam) => { mat.uniforms.uPx.value = r.domElement.height * 0.5 * cam.projectionMatrix.elements[5]; };
  }
  set(i: number, on: boolean) { this.alpha.setW(i, on ? 1 : 0); this.alpha.needsUpdate = true; }
  dispose() { this.points.geometry.dispose(); (this.points.material as THREE.Material).dispose(); }
}

/** Six-way lit smoke flipbook (8x8). Loaded without premultiplication so light data survives. */
function flipbook(name: string, onLoad: (t: THREE.Texture) => void) {
  new THREE.ImageBitmapLoader().setOptions({ premultiplyAlpha: 'none', colorSpaceConversion: 'none' }).load(import.meta.env.BASE_URL + 'landmarks/fx/' + name, (bmp) => {
    const t = new THREE.Texture(bmp as ImageBitmap); t.flipY = false; t.premultiplyAlpha = false; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; t.needsUpdate = true; onLoad(t);
  });
}

/** Pooled dust billows and tumbling concrete chunks for collapses. */
export class CollapseFx {
  readonly group = new THREE.Group();
  private dust: THREE.Mesh; private chunks: THREE.InstancedMesh;
  private D: { p: THREE.Vector3; v: THREE.Vector3; s: number; g: number; t: number; life: number; rot: number; a: number }[] = [];
  private C: { p: THREE.Vector3; v: THREE.Vector3; s: THREE.Vector3; r: THREE.Euler; w: THREE.Vector3; t: number; floor: number }[] = [];
  private di = 0; private ci = 0; private m4 = new THREE.Matrix4(); private q = new THREE.Quaternion();
  private aPos: THREE.InstancedBufferAttribute; private aPrm: THREE.InstancedBufferAttribute;
  active = 0;

  constructor(sh: Shared, budget: number, private ground: (x: number, z: number) => number) {
    const nd = budget, nc = budget;
    const base = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry();
    g.index = base.index; g.setAttribute('position', base.attributes.position); g.setAttribute('uv', base.attributes.uv);
    this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(nd * 4), 4); this.aPrm = new THREE.InstancedBufferAttribute(new Float32Array(nd * 4), 4);
    g.setAttribute('iPos', this.aPos); g.setAttribute('iPrm', this.aPrm); g.instanceCount = nd;
    const u = { tPos: { value: null as THREE.Texture | null }, tNeg: { value: null as THREE.Texture | null }, uNight: sh.uniforms.uNight, uSunCol: sh.uniforms.uSunCol, uSunDir: sh.uniforms.uSunDir, uFill: sh.uniforms.uFill };
    flipbook('smoke_pos.webp', t => { u.tPos.value = t; }); flipbook('smoke_neg.webp', t => { u.tNeg.value = t; });
    this.dust = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: u,
      vertexShader: `attribute vec4 iPos; attribute vec4 iPrm; uniform vec3 uSunDir; varying vec2 vUv; varying vec4 vP; varying vec3 vL;
        void main(){ vUv=uv; vP=iPrm; float c=cos(iPrm.x), s=sin(iPrm.x); mat2 R=mat2(c,-s,s,c);
          vec3 L=(viewMatrix*vec4(uSunDir,0.0)).xyz; vL=vec3(L.xy*R, L.z);
          vec4 mv=viewMatrix*vec4(iPos.xyz,1.0); mv.xy += R*position.xy*iPos.w; gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `uniform sampler2D tPos, tNeg; uniform float uNight; uniform vec3 uSunCol, uFill; varying vec2 vUv; varying vec4 vP; varying vec3 vL;
        vec2 cellUv(float f){ return (vec2(mod(f,8.0), floor(f/8.0)) + vec2(vUv.x, 1.0-vUv.y))/8.0; }
        void main(){
          float f = 4.0 + vP.z*54.0, f0 = floor(f), k = f-f0;
          vec2 a0 = cellUv(f0), a1 = cellUv(f0+1.0);
          vec4 P = mix(texture2D(tPos,a0), texture2D(tPos,a1), k);
          float a = P.a*vP.y; if(a<0.01) discard;
          vec3 N = mix(texture2D(tNeg,a0).rgb, texture2D(tNeg,a1).rgb, k);
          vec3 L = normalize(vL), lp = max(L,0.0), ln = max(-L,0.0);
          float d = dot(lp*lp, vec3(P.r,P.g,N.b)) + dot(ln*ln, vec3(N.r,N.g,P.b));
          vec3 alb = vec3(0.62,0.57,0.51)*vP.w;
          vec3 amb = mix(vec3(0.30,0.32,0.36)+uFill*0.25, vec3(0.07,0.07,0.08), uNight);
          vec3 lit = alb*(amb*(0.5+0.9*P.g) + min(uSunCol,vec3(5.0))*d*0.42);
          gl_FragColor=vec4(lit, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true, depthWrite: false,
    }));
    this.dust.frustumCulled = false; this.dust.renderOrder = 4;
    for (let i = 0; i < nd; i++) this.D.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), s: 0, g: 0, t: 1, life: 0, rot: 0, a: 0 });

    const cg = new THREE.DodecahedronGeometry(1, 0); const pa = cg.attributes.position;
    for (let i = 0; i < pa.count; i++) { const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i), k = 0.75 + 0.4 * Math.abs(Math.sin(x * 12.9 + y * 78.2 + z * 37.7)); pa.setXYZ(i, x * k, y * k, z * k); }
    cg.computeVertexNormals();
    const tex = new THREE.TextureLoader().load(import.meta.env.BASE_URL + 'landmarks/tex/broken_c.jpg'); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    this.chunks = new THREE.InstancedMesh(cg, new THREE.MeshStandardMaterial({ map: tex, color: new THREE.Color(0.9, 0.88, 0.85), roughness: 0.95 }), nc);
    this.chunks.frustumCulled = false; this.chunks.castShadow = true;
    for (let i = 0; i < nc; i++) { this.C.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), s: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3(), t: -1, floor: 0 }); this.chunks.setMatrixAt(i, this.m4.makeScale(0, 0, 0)); }
    this.group.add(this.chunks, this.dust); this.group.visible = false;
  }
  puff(p: THREE.Vector3, size: number, spread: number, n: number, up = 2, shade = 1) {
    for (let i = 0; i < n; i++) {
      const d = this.D[this.di = (this.di + 1) % this.D.length], a = Math.random() * 6.283, r = Math.random() * spread;
      d.p.set(p.x + Math.cos(a) * r, p.y + Math.random() * size * 0.5, p.z + Math.sin(a) * r);
      d.v.set(Math.cos(a) * spread * 0.5 + 1.5, up * (0.5 + Math.random()), Math.sin(a) * spread * 0.5);
      d.s = size * (1.0 + Math.random() * 0.7); d.g = size * 0.25; d.t = 0; d.life = 4 + Math.random() * 4; d.rot = (Math.random() - 0.5) * 1.2; d.a = shade * (0.8 + Math.random() * 0.3);
    }
    this.active = 12; this.group.visible = true;
  }
  burst(p: THREE.Vector3, size: number, spread: number, n: number, speed = 10, dir?: THREE.Vector3) {
    for (let i = 0; i < n; i++) {
      const c = this.C[this.ci = (this.ci + 1) % this.C.length];
      c.p.set(p.x + (Math.random() - 0.5) * spread, p.y + (Math.random() - 0.5) * spread, p.z + (Math.random() - 0.5) * spread);
      c.v.set((Math.random() - 0.5) * speed, Math.random() * speed * 0.7, (Math.random() - 0.5) * speed); if (dir) c.v.addScaledVector(dir, speed * 0.6);
      const s = size * (0.3 + Math.random()); c.s.set(s, s * (0.4 + Math.random() * 0.6), s * (0.6 + Math.random() * 0.6));
      c.w.set(Math.random() * 6, Math.random() * 6, Math.random() * 6); c.t = 0; c.floor = Math.max(0, this.ground(c.p.x, c.p.z));
    }
    this.active = 12; this.group.visible = true;
  }
  update(dt: number) {
    if (this.active <= 0) return; this.active -= dt;
    this.D.forEach((d, i) => {
      if (d.t >= d.life) { this.aPos.setW(i, 0); return; }
      d.t += dt; d.p.addScaledVector(d.v, dt); d.v.multiplyScalar(1 - Math.min(1, dt * 0.8)); d.v.y += dt * 0.6; d.s += d.g * dt; d.rot += dt * 0.1;
      const k = d.t / d.life; this.aPos.setXYZW(i, d.p.x, d.p.y, d.p.z, d.s); this.aPrm.setXYZW(i, d.rot, Math.min(1, k * 10) * Math.min(1, (1 - k) * 3) * 0.9, k, d.a);
    });
    this.aPos.needsUpdate = this.aPrm.needsUpdate = true;
    this.C.forEach((c, i) => {
      if (c.t < 0) return; c.t += dt;
      if (c.t > 10) { c.t = -1; this.chunks.setMatrixAt(i, this.m4.makeScale(0, 0, 0)); return; }
      if (c.p.y > c.floor) { c.v.y -= 22 * dt; c.p.addScaledVector(c.v, dt); c.r.x += c.w.x * dt; c.r.y += c.w.y * dt; c.r.z += c.w.z * dt; if (c.p.y <= c.floor) { if (c.v.y < -8) { c.p.y = c.floor + 0.01; c.v.multiplyScalar(0.3); c.v.y *= -1; } else c.p.y = c.floor; } }
      const f = c.t > 9 ? 10 - c.t : 1;
      this.m4.compose(c.p, this.q.setFromEuler(c.r), c.s); if (f < 1) this.m4.scale(new THREE.Vector3(f, f, f)); this.chunks.setMatrixAt(i, this.m4);
    });
    this.chunks.instanceMatrix.needsUpdate = true;
    if (this.active <= 0) this.group.visible = false;
  }
  clear() { for (const d of this.D) d.t = d.life; this.C.forEach((c, i) => { c.t = -1; this.chunks.setMatrixAt(i, this.m4.makeScale(0, 0, 0)); }); this.chunks.instanceMatrix.needsUpdate = true; this.active = 0; this.group.visible = false; }
  dispose() { this.dust.geometry.dispose(); this.chunks.geometry.dispose(); const u = (this.dust.material as THREE.ShaderMaterial).uniforms; u.tPos.value?.dispose(); u.tNeg.value?.dispose(); }
}
