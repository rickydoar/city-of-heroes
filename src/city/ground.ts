import * as THREE from 'three';
import { U } from './util';

const _m = new THREE.Matrix4();

/** Per-frame ground quads: contact shadows (mode 0), light pools (1) and headlight beams (2). */
class Layer {
  mesh: THREE.InstancedMesh; a: THREE.InstancedBufferAttribute; n = 0;
  constructor(root: THREE.Object3D, public cap: number, additive: boolean) {
    const g = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aI', this.a);
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: `attribute vec4 aI; varying vec2 vP; varying vec4 vI; void main(){ vP=position.xz; vI=aI; gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(position,1.); }`,
      fragmentShader: additive
        ? `varying vec2 vP; varying vec4 vI; void main(){ float a;
            if(vI.w<0.0){ float t=vP.y*0.5+0.5; float w=mix(1.0,0.25,t); a=smoothstep(w,w*0.2,abs(vP.x))*smoothstep(0.0,0.7,t)*smoothstep(1.0,0.9,t); a*=a*(-vI.w); }
            else { float r=length(vP); a=max(0.0,1.0-r); a=a*a*vI.w; }
            gl_FragColor=vec4(vI.rgb*a,1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`
        : `varying vec2 vP; varying vec4 vI; void main(){ vec2 q=abs(vP)-vI.xy; float d=length(max(q,0.0))+min(max(q.x,q.y),0.0); float a=(1.0-smoothstep(-0.1,vI.z,d))*vI.w; gl_FragColor=vec4(0.,0.,0.,a); }`,
    });
    this.mesh = new THREE.InstancedMesh(g, m, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.userData.fogged = true; this.mesh.frustumCulled = false; this.mesh.renderOrder = additive ? 3 : 1; this.mesh.count = 0;
    root.add(this.mesh);
  }
  add(m: THREE.Matrix4, a: number, b: number, c: number, d: number) {
    if (this.n >= this.cap) return;
    m.toArray(this.mesh.instanceMatrix.array as Float32Array, this.n * 16);
    this.a.setXYZW(this.n++, a, b, c, d);
  }
  flush() {
    this.mesh.count = this.n; this.mesh.visible = this.n > 0;
    if (this.n) for (const a of [this.mesh.instanceMatrix, this.a]) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * a.itemSize); a.needsUpdate = true; }
    this.n = 0;
  }
}

export class GroundFx {
  private sh: Layer; private li: Layer;
  constructor(root: THREE.Object3D, cap = 600) { this.sh = new Layer(root, cap, false); this.li = new Layer(root, 300, true); }
  blob(x: number, y: number, z: number, r: number, a = 0.45) {
    _m.makeScale(r, 1, r).setPosition(x, y + 0.03, z); this.sh.add(_m, 0, 0, 1, a);
  }
  /** Soft box shadow following a model matrix whose origin is on the ground. */
  box(src: THREE.Matrix4, hw: number, hl: number, a = 0.6, soft = 0.45) {
    const W = hw + soft, L = hl + soft;
    _m.makeScale(W, 1, L).setPosition(0, 0.04, 0).premultiply(src);
    this.sh.add(_m, (hw - soft * 0.3) / W, (hl - soft * 0.3) / L, 0.35, a);
  }
  pool(x: number, y: number, z: number, r: number, cr: number, cg: number, cb: number, i: number) {
    _m.makeScale(r, 1, r).setPosition(x, y + 0.06, z); this.li.add(_m, cr, cg, cb, i);
  }
  beam(src: THREE.Matrix4, front: number, i: number) {
    _m.makeScale(3.2, 1, 9).setPosition(0, 0.07, front - 8.5).premultiply(src);
    this.li.add(_m, 1, 0.92, 0.8, -i);
  }
  get night() { return U.uNight.value; }
  flush() { this.sh.flush(); this.li.flush(); }
}
