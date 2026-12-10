import * as THREE from 'three';

// Pooled flashes / explosions and instanced projectile tracers.
export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.pool = [];
    this.active = [];
    const geo = new THREE.IcosahedronGeometry(1, 1);
    for (let i = 0; i < 80; i++) {
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.pool.push(mesh);
    }

    this.maxTracers = 400;
    const tgeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0, -0.5);
    this.tracers = new THREE.InstancedMesh(tgeo, new THREE.MeshBasicMaterial({ color: 0xffffff }), this.maxTracers);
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
  }

  spawn(pos, color, startScale, endScale, life, opacity = 1) {
    const mesh = this.pool.pop() || this.active.shift()?.mesh;
    if (!mesh) return;
    mesh.position.copy(pos);
    mesh.material.color.setHex(color);
    mesh.material.opacity = opacity;
    mesh.scale.setScalar(startScale);
    mesh.visible = true;
    this.active.push({ mesh, t: 0, life, startScale, endScale, opacity });
  }

  explosion(pos, scale) {
    this.spawn(pos, 0xffb24a, 2 * scale, 11 * scale, 0.7);
    this.spawn(pos, 0xff5a1f, 1 * scale, 7 * scale, 0.5);
    this.spawn(pos, 0xfff1c4, 1 * scale, 4 * scale, 0.25);
  }

  update(dt) {
    for (let i = this.active.length - 1; i >= 0; i--) {
      const e = this.active[i];
      e.t += dt;
      const k = e.t / e.life;
      if (k >= 1) {
        e.mesh.visible = false;
        this.pool.push(e.mesh);
        this.active.splice(i, 1);
        continue;
      }
      e.mesh.scale.setScalar(e.startScale + (e.endScale - e.startScale) * k);
      e.mesh.material.opacity = e.opacity * (1 - k);
    }
  }

  drawTracers(projectiles, alpha) {
    const n = Math.min(projectiles.length, this.maxTracers);
    for (let i = 0; i < n; i++) {
      const p = projectiles[i];
      this._p.lerpVectors(p.prev, p.pos, alpha);
      this._d.copy(p.vel).normalize();
      this._q.setFromUnitVectors(this._fwd, this._d);
      const len = Math.min(p.def.tracerLength, p.traveled + p.def.speed * alpha / 60 + 0.5);
      this._s.set(p.def.tracerWidth, p.def.tracerWidth, len);
      this._m.compose(this._p, this._q, this._s);
      this.tracers.setMatrixAt(i, this._m);
      this.tracers.setColorAt(i, this._c.setHex(p.def.tracerColor));
    }
    this.tracers.count = n;
    this.tracers.instanceMatrix.needsUpdate = true;
    if (this.tracers.instanceColor) this.tracers.instanceColor.needsUpdate = true;
  }
}
