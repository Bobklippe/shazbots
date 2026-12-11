import * as THREE from 'three';
import { softDot, smokePuff } from './textures.js';

// Visual effects: GPU point-sprite particles (additive fire/sparks + alpha-blended smoke/dust),
// pooled flash lights, ground shockwave rings, glowing projectile tracers and camera shake.

const pvert = /* glsl */ `
  attribute vec4 aColor;
  attribute float aSize;
  uniform float uScale;
  varying vec4 vColor;
  #include <fog_pars_vertex>
  void main() {
    vColor = aColor;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = min(aSize * uScale / max(-mvPosition.z, 0.5), 900.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;
const pfrag = /* glsl */ `
  uniform sampler2D uMap;
  varying vec4 vColor;
  #include <fog_pars_fragment>
  void main() {
    vec4 t = texture2D(uMap, gl_PointCoord);
    gl_FragColor = vec4(vColor.rgb * t.rgb, vColor.a * t.a);
    #include <fog_fragment>
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

class ParticlePool {
  constructor(scene, max, additive, map) {
    this.max = max;
    this.density = 1;
    this.n = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4); // rgb + base alpha
    this.age = new Float32Array(max);
    this.life = new Float32Array(max);
    this.size0 = new Float32Array(max);
    this.size1 = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', this.aPos);
    this.geo.setAttribute('aColor', this.aCol);
    this.geo.setAttribute('aSize', this.aSize);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: pvert,
      fragmentShader: pfrag,
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uScale: { value: 500 }, uMap: { value: null } }]),
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      fog: true,
    });
    this.mat.uniforms.uMap.value = map;
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 3 : 2;
    scene.add(this.points);
  }

  emit(x, y, z, vx, vy, vz, life, s0, s1, r, g, b, a, drag = 0, grav = 0) {
    if (this.density < 1 && Math.random() > this.density) return; // graphics option
    let i = this.n;
    if (i >= this.max) {
      // replace the oldest-looking particle (cheap: random slot)
      i = (Math.random() * this.max) | 0;
    } else this.n++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.col[i * 4] = r; this.col[i * 4 + 1] = g; this.col[i * 4 + 2] = b; this.col[i * 4 + 3] = a;
    this.age[i] = 0; this.life[i] = life;
    this.size0[i] = s0; this.size1[i] = s1;
    this.drag[i] = drag; this.grav[i] = grav;
  }

  update(dt) {
    const P = this.pos, V = this.vel, C = this.col;
    const ap = this.aPos.array, ac = this.aCol.array, as = this.aSize.array;
    let i = 0;
    while (i < this.n) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        // swap-remove
        const j = --this.n;
        if (i !== j) {
          for (let k = 0; k < 3; k++) { P[i * 3 + k] = P[j * 3 + k]; V[i * 3 + k] = V[j * 3 + k]; }
          for (let k = 0; k < 4; k++) C[i * 4 + k] = C[j * 4 + k];
          this.age[i] = this.age[j]; this.life[i] = this.life[j];
          this.size0[i] = this.size0[j]; this.size1[i] = this.size1[j];
          this.drag[i] = this.drag[j]; this.grav[i] = this.grav[j];
        }
        continue;
      }
      const k = Math.max(0, 1 - this.drag[i] * dt);
      V[i * 3] *= k; V[i * 3 + 1] = V[i * 3 + 1] * k - this.grav[i] * dt; V[i * 3 + 2] *= k;
      P[i * 3] += V[i * 3] * dt; P[i * 3 + 1] += V[i * 3 + 1] * dt; P[i * 3 + 2] += V[i * 3 + 2] * dt;
      if (P[i * 3 + 1] < 0.05 && this.grav[i] > 0) { P[i * 3 + 1] = 0.05; V[i * 3 + 1] *= -0.3; V[i * 3] *= 0.6; V[i * 3 + 2] *= 0.6; }
      const t = this.age[i] / this.life[i];
      ap[i * 3] = P[i * 3]; ap[i * 3 + 1] = P[i * 3 + 1]; ap[i * 3 + 2] = P[i * 3 + 2];
      // fade in quickly, fade out smoothly
      const fade = Math.min(1, t * 12) * (1 - t) * (1 - t * 0.3);
      ac[i * 4] = C[i * 4]; ac[i * 4 + 1] = C[i * 4 + 1]; ac[i * 4 + 2] = C[i * 4 + 2]; ac[i * 4 + 3] = C[i * 4 + 3] * fade;
      as[i] = this.size0[i] + (this.size1[i] - this.size0[i]) * Math.sqrt(t);
      i++;
    }
    this.geo.setDrawRange(0, this.n);
    this.aPos.needsUpdate = this.aCol.needsUpdate = this.aSize.needsUpdate = true;
  }
}

const rand = (a, b) => a + Math.random() * (b - a);
function randDir(out, upBias = 0) {
  const u = Math.random() * 2 - 1, th = Math.random() * Math.PI * 2;
  const r = Math.sqrt(1 - u * u);
  out.set(r * Math.cos(th), u + upBias, r * Math.sin(th)).normalize();
  return out;
}

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.glow = new ParticlePool(scene, 2400, true, softDot());
    this.smoke = new ParticlePool(scene, 900, false, smokePuff());
    this.trauma = 0;
    this.shakeOffset = new THREE.Vector3();
    this.time = 0;

    // Flash lights (fixed count so shaders never recompile)
    this.lights = [];
    for (let i = 0; i < 3; i++) {
      const l = new THREE.PointLight(0xffb060, 0, 70, 1.6);
      l.userData = { t: 1, life: 1, peak: 0 };
      scene.add(l);
      this.lights.push(l);
    }

    this.lightsOn = true;

    // Ground shockwave rings
    this.rings = [];
    const ringGeo = new THREE.RingGeometry(0.75, 1, 48).rotateX(-Math.PI / 2);
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
      }));
      m.visible = false;
      m.userData = { t: 1, life: 1, size: 1 };
      scene.add(m);
      this.rings.push(m);
    }

    // Tracers: glowing instanced streaks
    this.maxTracers = 400;
    const tgeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, -0.5);
    this.tracers = new THREE.InstancedMesh(tgeo, new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }), this.maxTracers);
    this.tracers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tracers.frustumCulled = false;
    this.tracers.count = 0;
    scene.add(this.tracers);
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
    this._p = new THREE.Vector3();
    this._d = new THREE.Vector3();
    this._c = new THREE.Color();
    this._fwd = new THREE.Vector3(0, 0, 1);
    this._r = new THREE.Vector3();
    this.listener = new THREE.Vector3();
  }

  // Pixel scale for point sizes: drawing-buffer height / (2 tan(fov/2))
  setViewport(heightPx, fovDeg) {
    const s = heightPx / (2 * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
    this.glow.mat.uniforms.uScale.value = s;
    this.smoke.mat.uniforms.uScale.value = s;
  }

  flash(pos, color, peak, life) {
    // reuse the light that is closest to finishing
    let best = this.lights[0];
    for (const l of this.lights) if (l.userData.t / l.userData.life > best.userData.t / best.userData.life) best = l;
    best.position.copy(pos);
    best.color.setHex(color);
    best.userData = { t: 0, life, peak };
    best.intensity = peak;
  }

  ring(pos, size, color, life = 0.6) {
    const m = this.rings.find((r) => !r.visible) || this.rings[0];
    m.position.set(pos.x, Math.max(0.15, pos.y), pos.z);
    m.material.color.setHex(color).multiplyScalar(2.5);
    m.userData = { t: 0, life, size };
    m.visible = true;
  }

  addShake(amount, pos) {
    const d = pos ? pos.distanceTo(this.listener) : 0;
    const k = Math.max(0, 1 - d / 160);
    this.trauma = Math.min(1, this.trauma + amount * k * k);
  }

  // ---- emitters ----

  muzzle(pos, dir, scale) {
    const s = scale;
    this.glow.emit(pos.x, pos.y, pos.z, 0, 0, 0, 0.07, 3.2 * s, 4.5 * s, 3, 2.1, 0.9, 1);
    this.glow.emit(pos.x + dir.x * s, pos.y + dir.y * s, pos.z + dir.z * s, dir.x * 30, dir.y * 30, dir.z * 30, 0.08, 1.8 * s, 0.8 * s, 3, 1.6, 0.5, 1);
    for (let i = 0; i < 3; i++) {
      randDir(this._r);
      const sp = rand(15, 35);
      this.glow.emit(pos.x, pos.y, pos.z, dir.x * 40 + this._r.x * sp, dir.y * 40 + this._r.y * sp, dir.z * 40 + this._r.z * sp, rand(0.08, 0.18), 0.35 * s, 0.1, 3, 1.8, 0.6, 1, 4, 9);
    }
    this.smoke.emit(pos.x, pos.y, pos.z, dir.x * 6, dir.y * 6 + 1, dir.z * 6, 0.7, 1.2 * s, 3.5 * s, 0.75, 0.73, 0.7, 0.25, 2);
  }

  impact(pos, onMech) {
    const n = onMech ? 10 : 7;
    for (let i = 0; i < n; i++) {
      randDir(this._r, 0.6);
      const sp = rand(10, 28);
      this.glow.emit(pos.x, pos.y, pos.z, this._r.x * sp, this._r.y * sp, this._r.z * sp, rand(0.2, 0.5), 0.45, 0.1,
        onMech ? 4 : 3, onMech ? 1.9 : 2.4, onMech ? 0.5 : 1.2, 1, 2, 22);
    }
    this.glow.emit(pos.x, pos.y, pos.z, 0, 0, 0, 0.09, 1.5, 3.2, onMech ? 4 : 2.5, onMech ? 1.7 : 2, 0.7, 1);
    if (!onMech) {
      for (let i = 0; i < 2; i++) this.smoke.emit(pos.x, pos.y, pos.z, rand(-2, 2), rand(1, 3), rand(-2, 2), rand(0.8, 1.4), 1.5, 4.5, 0.62, 0.58, 0.52, 0.45, 1.5);
    } else {
      this.smoke.emit(pos.x, pos.y, pos.z, rand(-1, 1), rand(1, 2), rand(-1, 1), 0.9, 1.2, 3.5, 0.25, 0.24, 0.24, 0.4, 1.5);
    }
  }

  explosion(pos, scale) {
    const s = scale;
    this.flash(pos, 0xff8a30, 5000 * s, 0.9);
    this.ring({ x: pos.x, y: 0.2, z: pos.z }, 26 * s, 0xffa860, 0.7);
    this.addShake(0.75 * s, pos);
    // core flash
    this.glow.emit(pos.x, pos.y, pos.z, 0, 0, 0, 0.16, 5 * s, 13 * s, 2.2, 1.4, 0.6, 0.9);
    // fireball
    for (let i = 0; i < 26; i++) {
      randDir(this._r, 0.3);
      const sp = rand(4, 16) * s;
      const hot = Math.random();
      this.glow.emit(pos.x + this._r.x * 2 * s, pos.y + this._r.y * 2 * s, pos.z + this._r.z * 2 * s,
        this._r.x * sp, this._r.y * sp + 3, this._r.z * sp, rand(0.5, 1.2), rand(3, 5) * s, rand(7, 12) * s,
        1.25 + hot * 0.3, 0.28 + hot * 0.5, 0.04 + hot * 0.1, 0.42, 2.5, -2);
    }
    // sparks
    for (let i = 0; i < 50; i++) {
      randDir(this._r, 0.5);
      const sp = rand(20, 55) * s;
      this.glow.emit(pos.x, pos.y, pos.z, this._r.x * sp, this._r.y * sp, this._r.z * sp, rand(0.6, 1.6), 0.5 * s, 0.15, 3, 1.5, 0.5, 1, 0.8, 26);
    }
    // smoke column
    for (let i = 0; i < 30; i++) {
      randDir(this._r, 0.4);
      const sp = rand(2, 8) * s;
      const v = rand(0.16, 0.32);
      this.smoke.emit(pos.x + this._r.x * 3 * s, pos.y + this._r.y * 2 * s, pos.z + this._r.z * 3 * s,
        this._r.x * sp, rand(3, 9) * s, this._r.z * sp, rand(2.5, 4.5), rand(5, 8) * s, rand(14, 22) * s, v, v * 0.95, v * 0.9, 0.75, 0.8);
    }
    // debris chunks (dark, falling)
    for (let i = 0; i < 22; i++) {
      randDir(this._r, 0.8);
      const sp = rand(14, 34) * s;
      this.smoke.emit(pos.x, pos.y, pos.z, this._r.x * sp, this._r.y * sp + 8, this._r.z * sp, rand(1.2, 2.2), rand(0.6, 1.1) * s, 0.5 * s, 0.12, 0.11, 0.1, 1, 0.3, 30);
    }
  }

  thruster(pos, scale, strength = 1) {
    const s = scale;
    for (let i = 0; i < 2; i++) {
      this.glow.emit(pos.x + rand(-0.2, 0.2) * s, pos.y, pos.z + rand(-0.2, 0.2) * s, rand(-2, 2), -rand(18, 30) * strength, rand(-2, 2),
        rand(0.12, 0.22), 1.6 * s, 0.4 * s, 1.2, 2.2, 4.5, 1);
    }
    if (Math.random() < 0.35 * strength) {
      this.smoke.emit(pos.x, pos.y - 1.5 * s, pos.z, rand(-2, 2), -rand(4, 8), rand(-2, 2), rand(0.8, 1.4), 1.5 * s, 5 * s, 0.85, 0.85, 0.86, 0.25, 1.5);
    }
  }

  blast(pos, scale) {
    // take-off / slam burst
    this.flash(pos, 0x9fd4ff, 2500 * scale, 0.35);
    for (let i = 0; i < 18; i++) {
      randDir(this._r, -0.2);
      const sp = rand(8, 20);
      this.glow.emit(pos.x, pos.y, pos.z, this._r.x * sp, this._r.y * sp * 0.4, this._r.z * sp, rand(0.15, 0.35), 2 * scale, 0.6 * scale, 1.2, 2.4, 4.5, 1, 3);
    }
  }

  dust(pos, scale, amount = 1) {
    const n = Math.round(16 * amount);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rand(-0.2, 0.2);
      const sp = rand(6, 14) * scale * amount;
      this.smoke.emit(pos.x + Math.cos(a) * scale, pos.y + 0.4, pos.z + Math.sin(a) * scale, Math.cos(a) * sp, rand(0.5, 2.5), Math.sin(a) * sp,
        rand(0.9, 1.8), 2 * scale, rand(5, 8) * scale, 0.72, 0.67, 0.58, 0.5, 2.2);
    }
    if (amount > 0.6) this.ring({ x: pos.x, y: pos.y + 0.2, z: pos.z }, 14 * scale * amount, 0xd8c8a8, 0.5);
  }

  step(pos, scale) {
    for (let i = 0; i < 3; i++) {
      this.smoke.emit(pos.x + rand(-1, 1) * scale, pos.y + 0.3, pos.z + rand(-1, 1) * scale, rand(-2, 2), rand(0.3, 1.2), rand(-2, 2),
        rand(0.6, 1.1), 1.2 * scale, 3 * scale, 0.7, 0.66, 0.6, 0.22, 2);
    }
  }

  wreckSmoke(pos, scale) {
    this.smoke.emit(pos.x + rand(-1.5, 1.5) * scale, pos.y, pos.z + rand(-1.5, 1.5) * scale, rand(-1, 1), rand(4, 7), rand(-1, 1),
      rand(2.5, 4), 2.5 * scale, 10 * scale, 0.18, 0.17, 0.16, 0.5, 0.2);
    if (Math.random() < 0.5) {
      this.glow.emit(pos.x + rand(-1, 1) * scale, pos.y, pos.z + rand(-1, 1) * scale, rand(-1, 1), rand(3, 6), rand(-1, 1),
        rand(0.3, 0.6), 2 * scale, 0.8 * scale, 3, 1.2, 0.3, 1);
    }
  }

  // Small green flash at the drone gun
  droneShot(pos) {
    this.glow.emit(pos.x, pos.y, pos.z, 0, 0, 0, 0.06, 1.1, 0.4, 0.6, 3.2, 1.2, 1);
  }

  // Landing blast: shock ring out to the damage radius, dust wall, flash and shake
  landingBlast(pos, radius, scale) {
    this.flash({ x: pos.x, y: pos.y + 3, z: pos.z }, 0xbfe0ff, 6000 * scale, 0.4);
    this.ring({ x: pos.x, y: pos.y + 0.3, z: pos.z }, radius, 0xcfe6ff, 0.7);
    this.ring({ x: pos.x, y: pos.y + 0.5, z: pos.z }, radius * 0.6, 0xffffff, 0.45);
    this.dust(pos, scale * 1.6, 1.4);
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2;
      const sp = rand(30, 45);
      this.glow.emit(pos.x, pos.y + 0.6, pos.z, Math.cos(a) * sp, rand(1, 4), Math.sin(a) * sp, rand(0.35, 0.6), 2.2 * scale, 0.5, 1.4, 2.2, 3.2, 1, 1.2);
    }
    this.addShake(1.2 * scale, pos);
  }

  // ---- per frame ----

  // Graphics options: dynamic flash lights (each one costs on every lit pixel) and particle share
  setLights(on) {
    if (on === this.lightsOn) return;
    this.lightsOn = on;
    for (const l of this.lights) { if (on) this.scene.add(l); else this.scene.remove(l); }
  }

  setDensity(d) {
    // smoke (large overlapping translucent puffs) costs most, so it thins out faster
    this.glow.density = d;
    this.smoke.density = d * d;
  }

  update(dt) {
    this.time += dt;
    this.glow.update(dt);
    this.smoke.update(dt);
    for (const l of this.lights) {
      const u = l.userData;
      if (u.t >= u.life) { l.intensity = 0; continue; }
      u.t += dt;
      const k = Math.max(0, 1 - u.t / u.life);
      l.intensity = u.peak * k * k;
    }
    for (const m of this.rings) {
      if (!m.visible) continue;
      const u = m.userData;
      u.t += dt;
      const k = u.t / u.life;
      if (k >= 1) { m.visible = false; continue; }
      m.scale.setScalar(1 + u.size * Math.sqrt(k));
      m.material.opacity = (1 - k) * 0.8;
    }
    // camera shake (trauma^2, decays)
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
    const sh = this.trauma * this.trauma;
    const t = this.time * 35;
    this.shakeOffset.set(Math.sin(t * 1.1) * sh * 0.9, Math.sin(t * 1.7 + 1.3) * sh * 0.7, Math.sin(t * 0.9 + 2.1) * sh * 0.9);
  }

  drawTracers(projectiles, alpha) {
    const n = Math.min(projectiles.length, this.maxTracers);
    for (let i = 0; i < n; i++) {
      const p = projectiles[i];
      this._p.lerpVectors(p.prev, p.pos, alpha);
      this._d.copy(p.vel).normalize();
      this._q.setFromUnitVectors(this._fwd, this._d);
      const len = Math.min(p.def.tracerLength, p.traveled + p.def.speed * alpha / 60 + 0.5);
      this._s.set(p.def.tracerWidth * 1.3, p.def.tracerWidth * 1.3, len);
      this._m.compose(this._p, this._q, this._s);
      this.tracers.setMatrixAt(i, this._m);
      this.tracers.setColorAt(i, this._c.setHex(p.def.tracerColor).multiplyScalar(3.5));
    }
    this.tracers.count = n;
    this.tracers.instanceMatrix.needsUpdate = true;
    if (this.tracers.instanceColor) this.tracers.instanceColor.needsUpdate = true;
  }
}
