import * as THREE from 'three';

/** GPU rain streaks wrapped in a box around the camera. */
export class Rain {
  mesh: THREE.LineSegments;
  private u = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uAmount: { value: 0 }, uColor: { value: new THREE.Color(0.6, 0.65, 0.7) } };

  constructor(count: number) {
    const pos = new Float32Array(count * 6);
    const seed = new Float32Array(count * 8);
    for (let i = 0; i < count; i++) {
      const s = [Math.random(), Math.random(), Math.random(), Math.random()];
      for (let k = 0; k < 2; k++) {
        seed.set(s, (i * 2 + k) * 4);
        pos[(i * 2 + k) * 3] = k;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
    const m = new THREE.ShaderMaterial({
      uniforms: this.u,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec4 seed; uniform float uTime, uAmount; uniform vec3 uCam; varying float vA;
        void main() {
          vec3 box = vec3(50.0, 36.0, 50.0);
          vec3 vel = vec3(3.0, -22.0 - seed.w * 6.0, 1.5);
          vec3 p = mod(seed.xyz * box + vel * uTime - uCam, box) - box * 0.5 + uCam;
          p -= normalize(vel) * position.x * (0.5 + seed.w * 0.5);
          vA = step(seed.w, uAmount) * (1.0 - position.x * 0.8) * smoothstep(25.0, 8.0, length(p - uCam));
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `uniform vec3 uColor; varying float vA; void main() { gl_FragColor = vec4(uColor, vA * 0.35); }`,
    });
    this.mesh = new THREE.LineSegments(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }
  update(time: number, cam: THREE.Vector3, amount: number, color: THREE.Color) {
    this.mesh.visible = amount > 0.02;
    this.u.uTime.value = time;
    this.u.uCam.value.copy(cam);
    this.u.uAmount.value = amount;
    this.u.uColor.value.copy(color);
  }
}
