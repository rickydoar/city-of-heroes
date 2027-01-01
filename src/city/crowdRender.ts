import * as THREE from 'three';

export interface Clip { start: number; n: number; dur: number; speed: number }
type Span = [number, number];
interface Meta {
  bones: number; frames: number; anim: Span;
  avatars: { name: string; g: 'm' | 'f'; lods: Record<'pos' | 'nrm' | 'uv' | 'bi' | 'bw' | 'idx', Span>[] }[];
  clips: Record<'m' | 'f', Record<string, Clip>>;
}

const SKIN = /* glsl */`
attribute vec4 aBi; attribute vec4 aBw; attribute vec4 iAnim; attribute vec4 iTint;
uniform highp sampler2D uAnim;
mat4 boneAt(float b, float f){
  int x = int(b)*3, y = int(f);
  vec4 r0 = texelFetch(uAnim, ivec2(x,y), 0), r1 = texelFetch(uAnim, ivec2(x+1,y), 0), r2 = texelFetch(uAnim, ivec2(x+2,y), 0);
  return mat4(r0.x,r1.x,r2.x,0., r0.y,r1.y,r2.y,0., r0.z,r1.z,r2.z,0., r0.w,r1.w,r2.w,1.);
}
mat4 skinAt(float f){
  return boneAt(aBi.x,f)*aBw.x + boneAt(aBi.y,f)*aBw.y + boneAt(aBi.z,f)*aBw.z + boneAt(aBi.w,f)*aBw.w;
}
mat4 skin(){
  mat4 m = skinAt(iAnim.x)*(1.0-iAnim.z) + skinAt(iAnim.y)*iAnim.z;
  if (iAnim.w >= 0.0) { float k = fract(iAnim.w); m = m*k + skinAt(floor(iAnim.w))*(1.0-k); }
  return m;
}`;

interface Slot { mesh: THREE.InstancedMesh; anim: THREE.InstancedBufferAttribute; tint: THREE.InstancedBufferAttribute; n: number; cap: number }

export class CrowdRenderer {
  meta: Meta;
  slots: Slot[][] = [];
  constructor(parent: THREE.Object3D, buf: ArrayBuffer, map: THREE.Texture, cap: number, shadows: boolean) {
    const jl = new DataView(buf).getUint32(0, true);
    const meta: Meta = (this.meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, jl))));
    const base = 4 + jl;
    const view = <T>(C: new (b: ArrayBuffer, o: number, l: number) => T, s: Span) => new C(buf, base + s[0], s[1]);
    const anim = new THREE.DataTexture(view(Uint16Array, meta.anim), meta.bones * 3, meta.frames, THREE.RGBAFormat, THREE.HalfFloatType);
    anim.needsUpdate = true;
    const patch = (sh: THREE.WebGLProgramParametersWithUniforms, depth: boolean) => {
      sh.uniforms.uAnim = { value: anim };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\n' + SKIN + (depth ? '' : '\nvarying vec4 vTint;'))
        .replace('void main() {', 'void main() {\n mat4 sk = skin();' + (depth ? '' : ' vTint = iTint;'))
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = mat3(sk) * normal;')
        .replace('#include <begin_vertex>', 'vec3 transformed = (sk * vec4(position,1.0)).xyz;');
      if (!depth) sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec4 vTint;')
        .replace('#include <map_fragment>', `#include <map_fragment>
          // recolour clothing: skip skin-like hues
          vec3 cc = diffuseColor.rgb; float mx = max(cc.r,max(cc.g,cc.b)), mn = min(cc.r,min(cc.g,cc.b));
          float skinlike = step(cc.g, cc.r) * step(cc.b, cc.g*1.05) * smoothstep(0.08,0.2,(mx-mn)/max(mx,1e-3));
          diffuseColor.rgb = mix(cc, cc*vTint.rgb, (1.0-skinlike)*vTint.a);`);
    };
    map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
    const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.78, alphaTest: 0.4, side: THREE.DoubleSide });
    mat.onBeforeCompile = (sh) => patch(sh, false); mat.customProgramCacheKey = () => 'city-crowd';
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    depth.onBeforeCompile = (sh) => patch(sh, true); depth.customProgramCacheKey = () => 'city-crowd-d';
    for (const av of meta.avatars) {
      this.slots.push(av.lods.map((l, li) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(view(Int16Array, l.pos), (v) => v / 8000), 3));
        g.setAttribute('normal', new THREE.BufferAttribute(view(Int8Array, l.nrm), 3, true));
        g.setAttribute('uv', new THREE.BufferAttribute(view(Uint16Array, l.uv), 2, true));
        g.setAttribute('aBi', new THREE.BufferAttribute(view(Uint8Array, l.bi), 4));
        const bw = Float32Array.from(view(Uint8Array, l.bw));
        for (let i = 0; i < bw.length; i += 4) { const s = bw[i] + bw[i + 1] + bw[i + 2] + bw[i + 3] || 1; for (let k = 0; k < 4; k++) bw[i + k] /= s; }
        g.setAttribute('aBw', new THREE.BufferAttribute(bw, 4));
        g.setIndex(new THREE.BufferAttribute(view(Uint16Array, l.idx), 1));
        const c = li ? cap : Math.min(cap, 48);
        const a = new THREE.InstancedBufferAttribute(new Float32Array(c * 4), 4).setUsage(THREE.DynamicDrawUsage);
        const t = new THREE.InstancedBufferAttribute(new Float32Array(c * 4), 4).setUsage(THREE.DynamicDrawUsage);
        g.setAttribute('iAnim', a); g.setAttribute('iTint', t);
        const mesh = new THREE.InstancedMesh(g, mat, c);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false; mesh.castShadow = shadows; mesh.receiveShadow = true; mesh.customDepthMaterial = depth; mesh.count = 0;
        parent.add(mesh);
        return { mesh, anim: a, tint: t, n: 0, cap: c };
      }));
    }
  }
  static async load(parent: THREE.Object3D, cap: number, shadows: boolean) {
    const url = import.meta.env.BASE_URL + 'city/';
    const [buf, map] = await Promise.all([
      fetch(url + 'crowd.bin').then((r) => { if (!r.ok) throw new Error('crowd.bin ' + r.status); return r.arrayBuffer(); }),
      new THREE.TextureLoader().loadAsync(url + 'crowd.webp'),
    ]);
    return new CrowdRenderer(parent, buf, map, cap, shadows);
  }
  get count() { return this.meta.avatars.length; }
  clip(av: number, name: string): Clip { const c = this.meta.clips[this.meta.avatars[av].g]; return c[name] ?? c.idle; }
  /** prev/blend cross-fade from an earlier clip. */
  add(av: number, lod: number, m: THREE.Matrix4, c: Clip, t: number, prev: Clip | null, pt: number, blend: number, tint: THREE.Vector4) {
    let s = this.slots[av][lod];
    if (s.n >= s.cap) { s = this.slots[av][1]; if (s.n >= s.cap) return; }
    const i = s.n++, o = i * 4;
    m.toArray(s.mesh.instanceMatrix.array as Float32Array, i * 16);
    const f = (((t / c.dur) % 1) + 1) % 1 * c.n, f0 = Math.floor(f) % c.n;
    const A = s.anim.array as Float32Array;
    A[o] = c.start + f0; A[o + 1] = c.start + ((f0 + 1) % c.n); A[o + 2] = f - Math.floor(f);
    A[o + 3] = prev && blend < 0.99 ? prev.start + (Math.floor(((((pt / prev.dur) % 1) + 1) % 1) * prev.n) % prev.n) + Math.max(0.01, blend) : -1;
    tint.toArray(s.tint.array as Float32Array, o);
  }
  flush() {
    for (const l of this.slots) for (const s of l) {
      s.mesh.count = s.n; s.mesh.visible = s.n > 0;
      if (s.n) for (const a of [s.mesh.instanceMatrix, s.anim, s.tint]) { a.clearUpdateRanges(); a.addUpdateRange(0, s.n * a.itemSize); a.needsUpdate = true; }
      s.n = 0;
    }
  }
}
