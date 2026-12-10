import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { aimDirection } from '../input/command.js';
import { buildMapVisual, buildSky } from './mapVisual.js';
import { buildMechModel } from './mechModel.js';
import { Effects } from './effects.js';

export const QUALITY_LEVELS = [
  { id: 'low', label: 'Niedrig', pixelRatio: 1.0, shadows: 0 },
  { id: 'medium', label: 'Mittel', pixelRatio: 1.5, shadows: 1024 },
  { id: 'high', label: 'Hoch', pixelRatio: 2.0, shadows: 2048 },
  { id: 'ultra', label: 'Ultra', pixelRatio: 3.0, shadows: 4096 },
];

const SUN_DIR = new THREE.Vector3(0.45, 1, 0.3).normalize();
const _v = new THREE.Vector3();
const _eye = new THREE.Vector3();
const _dir = new THREE.Vector3();

function lerpAngle(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export class View {
  constructor(canvas, map) {
    this.map = map;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = (this.scene = new THREE.Scene());
    scene.fog = new THREE.Fog(0xcfe2f3, 220, 900);
    this.camera = new THREE.PerspectiveCamera(68, 1, 0.5, 2000);
    this.camYaw = 0;

    scene.add(new THREE.HemisphereLight(0xdbeaff, 0x6d6457, 1.5));
    const sun = (this.sun = new THREE.DirectionalLight(0xfff1dc, 2.3));
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.6;
    scene.add(sun, sun.target);

    this.sky = buildSky();
    scene.add(this.sky);
    scene.add(buildMapVisual(map));

    this.effects = new Effects(scene);
    this.models = new Map();
    this.pointVisuals = map.capturePoints.map((p) => this.buildPointVisual(p));

    this.resize();
    window.addEventListener('resize', () => this.resize());
    window.visualViewport?.addEventListener('resize', () => this.resize());
  }

  setQuality(id) {
    const q = QUALITY_LEVELS.find((l) => l.id === id) || QUALITY_LEVELS[1];
    this.quality = q;
    const hadShadows = this.renderer.shadowMap.enabled;
    this.renderer.shadowMap.enabled = q.shadows > 0;
    this.sun.castShadow = q.shadows > 0;
    if (q.shadows > 0) {
      const s = this.sun.shadow;
      s.mapSize.set(q.shadows, q.shadows);
      const ext = q.shadows >= 2048 ? 140 : 100;
      Object.assign(s.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 10, far: 700 });
      s.camera.updateProjectionMatrix();
      s.map?.dispose();
      s.map = null;
    }
    if (hadShadows !== this.renderer.shadowMap.enabled) {
      this.scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
    }
    this.resize();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const pr = Math.min(window.devicePixelRatio || 1, this.quality ? this.quality.pixelRatio : 1.5);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  renderSize() {
    const s = this.renderer.getDrawingBufferSize(_v);
    return `${s.x}×${s.y}`;
  }

  buildPointVisual(p) {
    const group = new THREE.Group();
    group.position.set(p.x, 0, p.z);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false });
    const ring = new THREE.Mesh(new THREE.RingGeometry(p.radius - 1.2, p.radius, 64), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.45;
    const discMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, depthWrite: false });
    const disc = new THREE.Mesh(new THREE.CircleGeometry(p.radius - 1.2, 64), discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.42;
    const beamMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false, blending: THREE.AdditiveBlending });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 60, 16, 1, true), beamMat);
    beam.position.y = 30;

    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = 'rgba(15,20,28,0.75)';
    g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2); g.fill();
    g.lineWidth = 8; g.strokeStyle = '#ffffff'; g.stroke();
    g.fillStyle = '#ffffff';
    g.font = 'bold 72px system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(p.id, 64, 68);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const labelMat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
    const label = new THREE.Sprite(labelMat);
    label.scale.set(9, 9, 1);
    label.position.y = 36;
    label.renderOrder = 10;

    group.add(ring, disc, beam, label);
    this.scene.add(group);
    return { ringMat, discMat, beamMat, labelMat };
  }

  attachGame(game, localPilot, controller) {
    for (const model of this.models.values()) this.scene.remove(model.root);
    this.models.clear();
    this.game = game;
    this.localPilot = localPilot;
    this.controller = controller;
    this.camYaw = 0;

    game.on('mechSpawned', (mech) => {
      const model = buildMechModel(mech.type, CONFIG.teams[mech.team].color);
      this.models.set(mech, model);
      this.scene.add(model.root);
    });
    game.on('mechDestroyed', (mech) => {
      const model = this.models.get(mech);
      if (model) { model.setWreck(); model.body.rotation.z = 0.12; }
      this.effects.explosion(mech.center(_v), mech.scale);
      if (mech === localPilot.mech) this.camYaw = this.controller.aimYaw;
    });
    game.on('mechRemoved', (mech) => {
      const model = this.models.get(mech);
      if (model) this.scene.remove(model.root);
      this.models.delete(mech);
    });
    game.on('impact', (pos, hitMech, def) => {
      if (hitMech) this.effects.spawn(pos, 0xffa040, 0.6, 2.4, 0.16);
      else this.effects.spawn(pos, 0xffe2a0, 0.4, 1.6, 0.12, 0.8);
    });
    game.on('fired', (mech, weapon) => {
      this.effects.spawn(mech.muzzle(weapon, _v), 0xffd27a, 0.5 * mech.scale, 0.9 * mech.scale, 0.05);
    });
    game.on('slammed', (mech) => {
      // Thrusters fire upwards to push the robot down
      _v.copy(mech.pos);
      _v.y += mech.height * 1.05;
      this.effects.spawn(_v, 0x9fdcff, 1.5 * mech.scale, 6 * mech.scale, 0.3);
    });
    game.on('jumped', (mech) => {
      // Thruster blast under the feet
      _v.copy(mech.pos);
      _v.y += 1.5 * mech.scale;
      this.effects.spawn(_v, 0x9fdcff, 1.5 * mech.scale, 6 * mech.scale, 0.35);
      this.effects.spawn(_v, 0xfff1c4, 1 * mech.scale, 3.5 * mech.scale, 0.2);
    });
    game.on('landed', (mech, speed) => {
      if (speed < 8) return;
      this.effects.spawn(mech.pos, 0xd8cbb0, 2 * mech.scale, 9 * mech.scale, 0.45, 0.55);
    });
  }

  render(alpha, dt) {
    const game = this.game;
    if (game) {
      this.updateMechs(alpha);
      this.updatePoints();
      this.effects.drawTracers(game.projectiles, alpha);
    }
    this.effects.update(dt);
    this.updateCamera(alpha, dt);
    this.renderer.render(this.scene, this.camera);
  }

  updateMechs(alpha) {
    const local = this.localPilot.mech;
    for (const [mech, model] of this.models) {
      model.root.position.lerpVectors(mech.prevPos, mech.pos, alpha);
      const useLocalAim = mech === local && mech.alive;
      const yaw = useLocalAim ? this.controller.aimYaw : lerpAngle(mech.prevYaw, mech.yaw, alpha);
      const pitch = useLocalAim ? this.controller.aimPitch : mech.pitch;
      model.torso.rotation.y = yaw;
      model.legs.rotation.y = lerpAngle(mech.prevLegYaw, mech.legYaw, alpha);
      model.guns[0].rotation.x = model.guns[1].rotation.x = Math.max(-1.2, Math.min(1.2, pitch));

      if (mech.alive && !mech.grounded) {
        // Airborne: legs tucked
        model.hips[0].rotation.x = model.hips[1].rotation.x = 0.45;
        model.knees[0].rotation.x = model.knees[1].rotation.x = -0.9;
        model.body.position.y = 0;
      } else if (mech.alive) {
        const amp = Math.min(1, Math.hypot(mech.vel.x, mech.vel.z) / mech.type.speed);
        const ph = mech.walkPhase;
        const s = Math.sin(ph), c = Math.cos(ph);
        model.hips[0].rotation.x = s * 0.5 * amp;
        model.hips[1].rotation.x = -s * 0.5 * amp;
        model.knees[0].rotation.x = -Math.max(0, c) * 0.8 * amp;
        model.knees[1].rotation.x = -Math.max(0, -c) * 0.8 * amp;
        model.body.position.y = Math.abs(c) * 0.25 * mech.scale * amp;
      } else {
        const sink = Math.max(0, this.game.time - mech.diedAt - 6);
        model.root.position.y -= sink * 0.9 * mech.scale;
      }
    }
  }

  updatePoints() {
    const neutral = new THREE.Color(0xf2f2f2);
    this.game.points.forEach((pt, i) => {
      const vis = this.pointVisuals[i];
      const teamIdx = pt.progress < 0 ? 0 : 1;
      const col = neutral.clone().lerp(new THREE.Color(CONFIG.teams[teamIdx].color), Math.abs(pt.progress));
      vis.ringMat.color.copy(col);
      vis.discMat.color.copy(col);
      vis.beamMat.color.copy(col);
      vis.labelMat.color.copy(pt.owner >= 0 ? new THREE.Color(CONFIG.teams[pt.owner].color).lerp(neutral, 0.3) : neutral);
      vis.discMat.opacity = pt.contested ? 0.2 + 0.12 * Math.sin(this.game.time * 8) : 0.12;
    });
  }

  updateCamera(alpha, dt) {
    const cam = this.camera;
    const mech = this.localPilot?.mech;
    if (!mech) {
      // Overview before the first robot is deployed
      const sp = this.map.spawns[this.localPilot ? this.localPilot.team : 0];
      cam.position.set(sp.x + 60, 70, sp.z - Math.sign(sp.z) * 10);
      cam.lookAt(0, 0, 0);
    } else {
      _v.lerpVectors(mech.prevPos, mech.pos, alpha);
      _eye.set(_v.x, _v.y + mech.height * 1.22, _v.z);
      let yaw, pitch, dist = mech.height * 2.1;
      if (mech.alive) {
        yaw = this.controller.aimYaw;
        pitch = this.controller.aimPitch;
      } else {
        this.camYaw += dt * 0.3;
        yaw = this.camYaw;
        pitch = -0.4;
        dist *= 1.8;
      }
      // The camera orbits with a limited pitch (looking up it would dive under the ground),
      // but always looks along the full aim direction.
      aimDirection(yaw, Math.max(-1.45, Math.min(0.35, pitch)), _dir);
      const t = this.map.world.raySegment(_eye.x, _eye.y, _eye.z, -_dir.x * dist, -_dir.y * dist, -_dir.z * dist);
      if (t < 1) dist = Math.max(1.5, t * dist - 0.6);
      cam.position.copy(_eye).addScaledVector(_dir, -dist);
      aimDirection(yaw, pitch, _dir);
      cam.lookAt(_v.copy(_eye).addScaledVector(_dir, 60));
    }

    // Shadow frustum follows the camera focus
    const focus = mech ? mech.pos : cam.position;
    this.sun.target.position.set(focus.x, 0, focus.z);
    this.sun.position.copy(this.sun.target.position).addScaledVector(SUN_DIR, 300);
    this.sky.position.copy(cam.position);
  }

  // World position -> CSS pixel position (z > 1 means behind camera)
  project(v, out) {
    _v.copy(v).project(this.camera);
    out.x = (_v.x * 0.5 + 0.5) * window.innerWidth;
    out.y = (-_v.y * 0.5 + 0.5) * window.innerHeight;
    out.z = _v.z;
    return out;
  }
}
