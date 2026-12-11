import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { loadHD, applyHD, revertHD } from './hdAssets.js';
import { loadMechGLB, skinModel, setGlbDetail } from './glbMech.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '../config.js';
import { aimDirection } from '../input/command.js';
import { buildMapVisual } from './mapVisual.js';
import { buildMechModel, setRobotDetail } from './mechModel.js';
import { Effects } from './effects.js';
import { DroneVisual } from './droneModel.js';
import { buildSky, bakeEnvironment, SKY_HORIZON } from './sky.js';
import { setMaxAnisotropy, beamFade } from './textures.js';

// Graphics are a set of independent options; the presets only fill them in.
// res: pixel-ratio cap; shadows: shadow map size (0 = off); bloom: glow; msaa: anti-aliasing
// samples; grade: colour grading; ao: ambient occlusion; lights: dynamic flash lights;
// clouds: animated cloud layer; particles: share of particles spawned; photo: CC0 photo
// textures + HDR sky (~19 MB once); robot: AI-generated robot model
export const GFX_OPTIONS = [
  { key: 'res', label: 'Auflösung', opts: [[0.5, '0.5×'], [0.75, '0.75×'], [1, '1×'], [1.5, '1.5×'], [2, '2×'], [3, '3×']] },
  { key: 'shadows', label: 'Schatten', opts: [[0, 'Aus'], [512, 'Sehr niedrig'], [1024, 'Niedrig'], [2048, 'Mittel'], [4096, 'Hoch']] },
  { key: 'bloom', label: 'Leuchteffekte', opts: [[false, 'Aus'], [true, 'An']] },
  { key: 'msaa', label: 'Kantenglättung', opts: [[0, 'Aus'], [2, '2×'], [4, '4×']] },
  { key: 'lights', label: 'Lichtblitze', opts: [[false, 'Aus'], [true, 'An']] },
  { key: 'particles', label: 'Partikel', opts: [[0.35, 'Wenig'], [0.65, 'Mittel'], [1, 'Viel']] },
  { key: 'clouds', label: 'Wolken', opts: [[false, 'Aus'], [true, 'An']] },
  { key: 'grade', label: 'Farbstimmung', opts: [[false, 'Aus'], [true, 'An']] },
  { key: 'ao', label: 'Umgebungsschatten', opts: [[false, 'Aus'], ['low', 'Niedrig'], [true, 'Hoch']] },
  { key: 'pbr', label: 'Materialien', opts: [[false, 'Einfach'], [true, 'Realistisch']] },
  { key: 'photo', label: 'Fototexturen', opts: [[false, 'Aus'], [true, 'An']] },
  { key: 'robot', label: 'KI-Roboter', opts: [[false, 'Aus'], [true, 'An']] },
];
const G = (res, shadows, bloom, msaa, lights, particles, clouds, grade, ao, photo, robot, pbr = true) =>
  ({ res, shadows, bloom, msaa, lights, particles, clouds, grade, ao, photo, robot, pbr });
export const QUALITY_LEVELS = [
  { id: 'minimal', label: 'Minimal', gfx: G(0.6, 0, false, 0, false, 0.35, false, false, false, false, false, false) },
  { id: 'low', label: 'Niedrig', gfx: G(1, 0, false, 0, false, 0.65, false, false, false, false, false, false) },
  { id: 'medium', label: 'Mittel', gfx: G(1.5, 1024, true, 0, true, 1, true, false, false, false, false) },
  { id: 'high', label: 'Hoch', gfx: G(2, 2048, true, 4, true, 1, true, false, false, false, false) },
  { id: 'ultra', label: 'Ultra', gfx: G(3, 4096, true, 4, true, 1, true, true, false, false, false) },
  { id: 'hd', label: 'HD-Demo', gfx: G(2, 4096, true, 4, true, 1, true, true, true, true, true) },
];
export const presetGfx = (id) => ({ ...(QUALITY_LEVELS.find((l) => l.id === id) || QUALITY_LEVELS[2]).gfx });
// Which preset matches these options exactly (null = custom)
export const matchPreset = (g) => QUALITY_LEVELS.find((l) => GFX_OPTIONS.every((o) => l.gfx[o.key] === g[o.key]))?.id ?? null;


// Colour grading after tone mapping: a little more contrast and saturation, warm highlights,
// cool shadows.
const GRADE_SHADER = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec3 col = c.rgb;
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(l), col, 1.12);
      col = (col - 0.5) * 1.07 + 0.5;
      col += mix(vec3(-0.012, 0.0, 0.02), vec3(0.02, 0.008, -0.015), smoothstep(0.2, 0.8, l));
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), c.a);
    }
  `,
};
const SUN_DIR = new THREE.Vector3(0.45, 0.75, 0.3).normalize();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _eye = new THREE.Vector3();
const _dir = new THREE.Vector3();

function lerpAngle(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
const approach = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));

export class View {
  constructor(canvas, map) {
    this.map = map;
    const renderer = (this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' }));
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    setMaxAnisotropy(renderer.capabilities.getMaxAnisotropy());

    const scene = (this.scene = new THREE.Scene());
    scene.fog = new THREE.Fog(SKY_HORIZON.clone(), 200, 950);
    scene.environment = bakeEnvironment(renderer, SUN_DIR);
    scene.environmentIntensity = 0.75;
    this.camera = new THREE.PerspectiveCamera(68, 1, 0.5, 2000);
    this.camYaw = 0;
    this.ar = { on: false, target: 60, scale: 1, t: 0, frames: 0, good: 0, blockUntil: 0, lastUp: -99, check: null, floor: 0.5, floorUntil: 0 };
    this.time = 0;

    scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x5f554a, 0.9));
    const sun = (this.sun = new THREE.DirectionalLight(0xfff0dc, 3.2));
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.5;
    scene.add(sun, sun.target);

    this.sky = buildSky(SUN_DIR);
    scene.add(this.sky);
    this.mapVisual = buildMapVisual(map);
    scene.add(this.mapVisual);

    this.effects = new Effects(scene);
    this.models = new Map();
    this.beamTex = beamFade();
    this.pointVisuals = map.capturePoints.map((p) => this.buildPointVisual(p));

    this.resize();
    window.addEventListener('resize', () => this.resize());
    window.visualViewport?.addEventListener('resize', () => this.resize());
  }

  // Team colour index relative to the viewer: own team blue (0), enemy red (1)
  rel(team) { return this.localPilot && team !== this.localPilot.team ? 1 : 0; }

  setQuality(id) { this.setGraphics(presetGfx(id)); }

  setGraphics(g) {
    const preset = matchPreset(g);
    const q = { ...g, pixelRatio: g.res, label: QUALITY_LEVELS.find((l) => l.id === preset)?.label ?? 'Eigene' };
    this.quality = q;
    const hadShadows = this.renderer.shadowMap.enabled;
    const oldType = this.renderer.shadowMap.type;
    this.renderer.shadowMap.enabled = q.shadows > 0;
    // soft filtering costs ~4x the samples; only worth it with sharper maps
    this.renderer.shadowMap.type = q.shadows >= 2048 ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this.sun.castShadow = q.shadows > 0;
    // Cheaper shadow levels: map refreshed only every 2nd/3rd frame (static city, slow robots)
    // and small props (trees, lamps, containers) cast no shadow
    this.shadowEvery = q.shadows >= 2048 ? 1 : q.shadows >= 1024 ? 2 : 3;
    this.renderer.shadowMap.autoUpdate = this.shadowEvery === 1;
    this.renderer.shadowMap.needsUpdate = true;
    this.mapVisual.traverse((o) => { if (o.userData.smallCaster) o.castShadow = q.shadows >= 2048; });
    this.effects.setLights(q.lights);
    this.effects.setDensity(q.particles);
    this.sky.material.uniforms.uClouds.value = q.clouds ? 1 : 0;
    if (q.shadows > 0) {
      const s = this.sun.shadow;
      s.mapSize.set(q.shadows, q.shadows);
      const ext = q.shadows >= 2048 ? 150 : q.shadows >= 1024 ? 110 : 80;
      Object.assign(s.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 10, far: 800 });
      s.camera.updateProjectionMatrix();
      s.map?.dispose();
      s.map = null;
    }
    if (hadShadows !== this.renderer.shadowMap.enabled || oldType !== this.renderer.shadowMap.type) {
      this.scene.traverse((o) => { if (o.material) o.material.needsUpdate = true; });
    }
    // Post-processing chain (rebuilt when the quality changes)
    this.bloom?.dispose();
    this.gtao?.dispose();
    this.gtao = null;
    this.composer?.dispose();
    this.composer = null;
    this.bloom = null;
    // Without any post effect the scene renders straight to the screen (cheapest path)
    if (q.bloom || q.ao || q.grade || q.msaa > 0) {
      const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: q.msaa });
      const composer = new EffectComposer(this.renderer, rt);
      composer.addPass(new RenderPass(this.scene, this.camera));
      if (q.ao) {
        // Contact shadows in corners and under objects
        this.gtao = new GTAOPass(this.scene, this.camera, 256, 256);
        const aoLow = q.ao === 'low';
        this.gtao.updateGtaoMaterial({ radius: aoLow ? 2.5 : 3.5, distanceExponent: 1.5, thickness: 2, scale: 1.1, samples: aoLow ? 5 : 12 });
        if (aoLow) this.gtao.updatePdMaterial({ samples: 8, rings: 2, radius: 4 }); // lighter denoise
        this.gtao.blendIntensity = 0.85;
        composer.addPass(this.gtao);
      }
      if (q.bloom) {
        // photo sky lights sunlit leaves above 1.0, so with it only real light sources bloom
        this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.55, q.photo ? 1.6 : 1.0);
        composer.addPass(this.bloom);
      }
      composer.addPass(new OutputPass());
      if (q.grade) composer.addPass(new ShaderPass(GRADE_SHADER));
      this.composer = composer;
    }
    this.refreshMaterials();
    this.setPhoto(q.photo);
    this.setRobot(q.robot);
    this.resize();
  }

  // Procedural robot, or the imported model hung on the same rig
  makeModel(mech) {
    const color = CONFIG.teams[this.rel(mech.team)].color;
    const model = buildMechModel(mech.type, color);
    if (this.robotActive && this.glb) skinModel(model, this.glb, color, !!mech.type.titan);
    if (this.quality?.pbr === false) this.simplify(model.root);
    model.torso.rotation.order = 'YXZ';
    model.legs.rotation.order = 'YXZ';
    return model;
  }

  rebuildModels() {
    for (const [mech, old] of this.models) {
      const model = this.makeModel(mech);
      model.anim = old.anim;
      model.root.position.copy(old.root.position);
      model.root.rotation.copy(old.root.rotation);
      if (!mech.alive) model.setWreck();
      this.scene.remove(old.root);
      this.scene.add(model.root);
      this.models.set(mech, model);
    }
  }

  // Drones follow their robot's interpolated position; hidden once the robot is destroyed
  updateDrones(alpha, dt) {
    const local = this.localPilot.mech;
    for (const [mech, dv] of this.droneVisuals) {
      const model = this.models.get(mech);
      dv.root.visible = mech.alive && !!model;
      if (!dv.root.visible) continue;
      const yaw = mech === local ? this.controller.aimYaw : lerpAngle(mech.prevYaw, mech.yaw, alpha);
      const t = mech.drone.target;
      dv.update(dt, model.root.position, yaw, this.time, t?.alive ? t.center(_eye) : null);
    }
  }

  // Simple materials: Lambert instead of PBR, far cheaper per pixel on weak graphics chips.
  // The PBR originals stay attached and come back when switched off.
  refreshMaterials() {
    this.scene.traverse((o) => { if (o.material?.userData?.pbr) o.material = o.material.userData.pbr; });
    for (const l of this.lamberts?.values() ?? []) l.dispose();
    this.lamberts = new Map();
    if (this.quality.pbr === false) this.simplify(this.scene);
  }

  simplify(root) {
    root.traverse((o) => {
      const m = o.material;
      if (!m?.isMeshStandardMaterial) return;
      let l = this.lamberts.get(m);
      if (!l) {
        l = new THREE.MeshLambertMaterial({
          color: m.color, map: m.map, emissive: m.emissive, emissiveMap: m.emissiveMap, emissiveIntensity: m.emissiveIntensity,
          transparent: m.transparent, opacity: m.opacity, side: m.side, vertexColors: m.vertexColors,
          flatShading: m.flatShading, alphaTest: m.alphaTest, depthWrite: m.depthWrite,
        });
        if (m.onBeforeCompile) { l.onBeforeCompile = m.onBeforeCompile; l.customProgramCacheKey = m.customProgramCacheKey; }
        l.userData.pbr = m;
        this.lamberts.set(m, l);
      }
      o.material = l;
    });
  }

  // Optional AI-generated robot model (loaded on first use)
  setRobot(on) {
    this.robotWanted = on;
    if (!on) {
      if (this.robotActive) {
        this.robotActive = false;
        this.rebuildModels();
      }
      return;
    }
    loadMechGLB().then((glb) => {
      this.glb = glb;
      if (this.robotWanted && glb && !this.robotActive) {
        this.robotActive = true;
        this.rebuildModels();
      }
    });
  }

  // Optional photo textures + HDR sky (loaded on first use, reverted when switched off)
  setPhoto(on) {
    this.hdWanted = on;
    if (!on) {
      if (this.hdActive) {
        revertHD();
        setRobotDetail(null);
        setGlbDetail(null);
        this.scene.background = null;
        this.scene.environment = this.proceduralEnv;
        this.scene.environmentIntensity = this.envIntensityProc ?? this.scene.environmentIntensity;
        this.sky.visible = true;
        this.hdActive = false;
        this.rebuildModels();
      }
      return;
    }
    loadHD(this.renderer).then((hd) => {
      if (!this.hdWanted || this.hdActive) return;
      this.proceduralEnv ??= this.scene.environment;
      applyHD(hd, this.mapVisual.userData.mats);
      const detail = hd.sets.metal_plate.nor.clone();
      detail.channel = 1;
      detail.needsUpdate = true;
      setRobotDetail(detail);
      setGlbDetail(hd.sets.metal_plate);
      if (hd.hdr) {
        this.scene.background = hd.hdr;
        this.scene.backgroundIntensity = 1.0;
        this.envIntensityProc ??= this.scene.environmentIntensity;
        this.scene.environment = hd.env;
        this.scene.environmentIntensity = 0.4; // the photo sky contains the real sun: much brighter
        this.sky.visible = false;
      }
      this.hdActive = true;
      this.refreshMaterials();
      this.rebuildModels(); // robots pick up the panel detail
    }).catch((e) => console.warn('HD assets failed to load', e));
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const base = Math.min(window.devicePixelRatio || 1, this.quality ? this.quality.pixelRatio : 1.5);
    // auto resolution scales below the chosen cap, never under 0.4 (or the cap if lower)
    const pr = Math.max(Math.min(base, 0.4), base * this.ar.scale);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    if (this.composer) {
      this.composer.setPixelRatio(pr);
      this.composer.setSize(w, h);
    }
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.effects.setViewport(h * pr, this.camera.fov);
  }

  // Auto resolution: lower the render resolution while the frame rate misses the target,
  // raise it again slowly when there is headroom; an upscale that fails blocks raising for 20 s
  setAutoRes(on, target) {
    const a = this.ar;
    a.on = on;
    a.target = target;
    a.t = a.frames = a.good = 0;
    if (!on && a.scale !== 1) { a.scale = 1; this.resize(); }
  }

  tuneResolution(dt) {
    const a = this.ar;
    if (!a.on) return;
    a.t += dt;
    a.frames++;
    if (a.t < 1) return;
    const fps = a.frames / a.t;
    a.t = a.frames = 0;
    let s = a.scale;
    if (a.check) {
      // the last step down must have helped; if not, the device is CPU-bound: undo and stay
      const prev = a.check;
      a.check = null;
      if (fps < prev.fps * 1.08) {
        a.floor = prev.scale;
        a.floorUntil = this.time + 30;
        a.scale = prev.scale;
        this.resize();
        return;
      }
    }
    const floor = this.time < a.floorUntil ? a.floor : 0.5;
    if (fps < a.target * 0.88 && s > floor) {
      a.check = { fps, scale: s };
      s = Math.max(floor, s * (fps < a.target * 0.6 ? 0.8 : 0.88));
      a.good = 0;
      if (this.time - a.lastUp < 4) a.blockUntil = this.time + 20;
    } else if (fps > a.target * 0.95) {
      if (++a.good >= 4 && this.time > a.blockUntil && s < 1) {
        s = Math.min(1, s * 1.08);
        a.good = 0;
        a.lastUp = this.time;
      }
    } else a.good = 0;
    if (s !== a.scale) { a.scale = s; this.resize(); }
  }

  gpuName() {
    const gl = this.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return String(name).replace(/^ANGLE \((.*)\)$/, '$1').replace(/ Direct3D.*$/, '');
  }

  renderSize() {
    const s = this.renderer.getDrawingBufferSize(_v);
    return `${s.x}×${s.y}${this.ar.on ? ` (auto ${Math.round(this.ar.scale * 100)} %)` : ''}`;
  }

  buildPointVisual(p) {
    const group = new THREE.Group();
    group.position.set(p.x, 0, p.z);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false, toneMapped: false });
    const ring = new THREE.Mesh(new THREE.RingGeometry(p.radius - 0.9, p.radius, 96), ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.45;
    const discMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, depthWrite: false });
    const disc = new THREE.Mesh(new THREE.CircleGeometry(p.radius - 0.9, 64), discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.42;
    // Rotating dashed inner ring
    const dashMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false });
    const segs = [];
    for (let i = 0; i < 24; i++) {
      const a0 = (i / 24) * Math.PI * 2;
      segs.push(new THREE.RingGeometry(p.radius - 3.2, p.radius - 2.6, 6, 1, a0, (Math.PI * 2) / 48).rotateX(-Math.PI / 2));
    }
    const dashes = new THREE.Mesh(mergeGeometries(segs), dashMat);
    dashes.position.y = 0.44;
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending,
      alphaMap: this.beamTex, side: THREE.DoubleSide, toneMapped: false,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 2.6, 70, 24, 1, true), beamMat);
    beam.position.y = 35;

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
    label.position.y = 38;
    label.renderOrder = 10;

    group.add(ring, disc, dashes, beam, label);
    this.scene.add(group);
    return { ringMat, discMat, beamMat, labelMat, dashMat, dashes, beam };
  }

  attachGame(game, localPilot, controller) {
    for (const model of this.models.values()) this.scene.remove(model.root);
    for (const dv of this.droneVisuals?.values() ?? []) this.scene.remove(dv.root);
    this.droneVisuals = new Map();
    this.models.clear();
    this.game = game;
    this.localPilot = localPilot;
    this.controller = controller;
    this.camYaw = 0;
    const fx = this.effects;
    const near = (pos, d = 220) => pos.distanceToSquared(this.camera.position) < d * d;

    game.on('mechSpawned', (mech) => {
      const model = this.makeModel(mech);


      this.models.set(mech, model);
      if (mech.drone) {
        const dv = new DroneVisual(mech, CONFIG.teams[this.rel(mech.team)].color);
        if (this.quality?.pbr === false) this.simplify(dv.root);
        this.droneVisuals.set(mech, dv);
        this.scene.add(dv.root);
      }
      this.scene.add(model.root);
      if (near(mech.pos)) {
        fx.blast(_v.copy(mech.pos).setY(mech.pos.y + 1), mech.scale);
        fx.ring(mech.pos, 10 * mech.scale, CONFIG.teams[this.rel(mech.team)].color, 0.6);
      }
    });
    game.on('mechDestroyed', (mech) => {
      const model = this.models.get(mech);
      if (model) { model.setWreck(); model.anim.fallSide = Math.random() < 0.5 ? -1 : 1; }
      fx.explosion(mech.center(_v), mech.scale);
      if (mech === localPilot.mech) this.camYaw = this.controller.aimYaw;
    });
    game.on('mechRemoved', (mech) => {
      const model = this.models.get(mech);
      if (model) this.scene.remove(model.root);
      const dv = this.droneVisuals.get(mech);
      if (dv) { this.scene.remove(dv.root); this.droneVisuals.delete(mech); }
      this.models.delete(mech);
    });
    game.on('droneFired', (mech) => {
      const dv = this.droneVisuals.get(mech);
      if (!dv) return;
      dv.flashT = 0.06;
      if (near(dv.pos, 200)) fx.droneShot(dv.tipWorld(_w));
    });
    game.on('landingBlast', (mech, radius) => {
      if (near(mech.pos, 400)) fx.landingBlast(mech.pos, radius, mech.scale);
    });
    game.on('impact', (pos, hitMech) => {
      if (near(pos, 300)) fx.impact(pos, !!hitMech);
    });
    game.on('fired', (mech, weapon) => {
      const model = this.models.get(mech);
      const gi = weapon.mount[0] < 0 ? 0 : 1;
      if (model) model.anim.recoil[gi] = 1;
      mech.muzzle(weapon, _v);
      if (!near(_v, 260)) return;
      aimDirection(mech.yaw, mech.pitch, _dir);
      fx.muzzle(_v, _dir, mech.scale);
      if (Math.random() < 0.5) fx.flash(_v, 0xffc27a, 260 * mech.scale, 0.07);
    });
    game.on('slammed', (mech) => {
      _v.copy(mech.pos);
      _v.y += mech.height * 1.0;
      fx.blast(_v, mech.scale);
    });
    game.on('jumped', (mech) => {
      fx.blast(_v.copy(mech.pos).setY(mech.pos.y + 1), mech.scale);
      fx.dust(mech.pos, mech.scale, 0.7);
      if (mech === localPilot.mech) fx.addShake(0.25);
    });
    game.on('landed', (mech, speed) => {
      const model = this.models.get(mech);
      if (model) model.anim.crouch = Math.min(1, speed / 45);
      if (speed < 8) return;
      fx.dust(mech.pos, mech.scale, Math.min(1.3, speed / 35));
      if (speed > 20) fx.addShake(Math.min(0.6, speed / 90) * mech.scale, mech.pos);
    });
  }

  render(alpha, dt) {
    this.time += dt;
    this.tuneResolution(dt);
    const game = this.game;
    if (game) {
      this.updateMechs(alpha, dt);
      this.updateDrones(alpha, dt);
      this.updatePoints(dt);
      this.effects.drawTracers(game.projectiles, alpha);
    }
    this.effects.update(dt);
    this.updateCamera(alpha, dt);
    this.mapVisual.userData.update?.(this.time);
    this.sky.position.copy(this.camera.position);
    this.sky.material.uniforms.uTime.value = this.time;
    if (this.shadowEvery > 1 && (this.shadowFrame = (this.shadowFrame ?? 0) + 1) % this.shadowEvery === 0) this.renderer.shadowMap.needsUpdate = true;
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  updateMechs(alpha, dt) {
    const local = this.localPilot.mech;
    const fx = this.effects;
    const camPos = this.camera.position;
    for (const [mech, model] of this.models) {
      const a = model.anim;
      const sc = mech.scale;
      model.root.position.lerpVectors(mech.prevPos, mech.pos, alpha);
      const useLocalAim = mech === local && mech.alive;
      const yaw = useLocalAim ? this.controller.aimYaw : lerpAngle(mech.prevYaw, mech.yaw, alpha);
      const pitch = useLocalAim ? this.controller.aimPitch : mech.pitch;
      const legYaw = lerpAngle(mech.prevLegYaw, mech.legYaw, alpha);
      const camDist2 = mech.pos.distanceToSquared(camPos);

      if (!mech.alive) {
        // Topple over, then sink; keep smoking
        a.fall = Math.min(1, a.fall + dt * 1.1);
        const f = 1 - Math.pow(1 - a.fall, 3);
        model.body.rotation.set(-f * 0.35, 0, f * 0.45 * (a.fallSide || 1));
        model.body.position.y = -f * 1.2 * sc;
        model.knees[0].rotation.x = model.knees[1].rotation.x = -f * 0.9 * (model.reverseKnee ? -1 : 1);
        const sink = Math.max(0, this.game.time - mech.diedAt - 6);
        model.root.position.y -= sink * 0.9 * sc;
        a.smokeT = (a.smokeT ?? 0) - dt;
        if (a.smokeT <= 0 && sink < 3 && camDist2 < 300 * 300) {
          a.smokeT = 0.12;
          fx.wreckSmoke(mech.center(_v), sc);
        }
        continue;
      }

      // Airborne blend (1 = legs tucked; slamming stretches the legs down)
      const tuckTarget = mech.grounded ? 0 : mech.slamming ? -0.4 : 1;
      a.tuck = approach(a.tuck, tuckTarget, 9, dt);
      a.crouch = approach(a.crouch, 0, 5, dt);
      a.recoil[0] = approach(a.recoil[0], 0, 14, dt);
      a.recoil[1] = approach(a.recoil[1], 0, 14, dt);
      a.idle += dt;

      const hs = Math.hypot(mech.vel.x, mech.vel.z);
      const amp = Math.min(1, hs / mech.type.speed) * (1 - Math.min(1, Math.abs(a.tuck)));
      const ph = mech.walkPhase;
      const s = Math.sin(ph), c = Math.cos(ph);
      const crouchBend = a.crouch * 0.7 + 0.12;
      const air = a.tuck;

      // Legs: hip swing, knee lift on the forward-swinging leg, feet kept flat
      // reverseKnee: imported model with backward-bending knees; bend and lift are mirrored
      const kd = model.reverseKnee ? -1 : 1;
      // human knee: thigh forward, shin back; reverse knee: thigh back, shin forward
      const hipBias = kd > 0 ? -crouchBend + air * 0.65 : -crouchBend * 0.8 - air * 0.6;
      const lift0 = Math.max(0, c) * amp, lift1 = Math.max(0, -c) * amp;
      const hip0 = s * 0.55 * amp + hipBias - (kd < 0 ? lift0 * 0.45 : 0);
      const hip1 = -s * 0.55 * amp + hipBias - (kd < 0 ? lift1 * 0.45 : 0);
      const knee0 = kd * (-lift0 - crouchBend * 1.6 - air * 1.15);
      const knee1 = kd * (-lift1 - crouchBend * 1.6 - air * 1.15);
      model.hips[0].rotation.x = hip0;
      model.hips[1].rotation.x = hip1;
      model.knees[0].rotation.x = knee0;
      model.knees[1].rotation.x = knee1;
      model.ankles[0].rotation.x = -(hip0 + knee0) * (mech.grounded ? 1 : 0.4);
      model.ankles[1].rotation.x = -(hip1 + knee1) * (mech.grounded ? 1 : 0.4);

      // Pelvis: double-frequency bob, side-to-side roll, crouch; breathing when idle
      const bob = (0.5 - 0.5 * Math.cos(ph * 2)) * 0.28 * amp;
      const breathe = Math.sin(a.idle * 1.7) * 0.06 * (1 - amp);
      model.body.position.y = (bob + breathe - a.crouch * 1.3 - 0.12 * (1 - amp) * 0) * sc;
      model.body.rotation.set(0, 0, 0);
      model.legs.rotation.set(0, legYaw, s * 0.045 * amp);

      // Torso: aim, counter-twist against the stride, lean into movement, recoil kick
      const fwd = (mech.vel.x * -Math.sin(yaw) + mech.vel.z * -Math.cos(yaw)) / mech.type.speed;
      // torso rotation.x > 0 tilts the top backwards: lean forward when walking, slightly back in the air
      a.lean = approach(a.lean, mech.grounded ? -fwd * 0.09 : 0.08 * air, 6, dt);
      const kick = (a.recoil[0] + a.recoil[1]) * 0.025;

      // Inertia: under-damped springs driven by acceleration and turn rate, so the heavy upper
      // body lags behind when starting, braking and turning, then settles with a slight overshoot
      const side = (mech.vel.x * Math.cos(yaw) - mech.vel.z * Math.sin(yaw)) / mech.type.speed;
      const dtc = Math.max(dt, 1 / 240);
      const accF = (fwd - (a.pf ?? fwd)) / dtc, accS = (side - (a.ps ?? side)) / dtc;
      let turn = yaw - (a.py ?? yaw);
      turn = Math.atan2(Math.sin(turn), Math.cos(turn)) / dtc;
      a.pf = fwd; a.ps = side; a.py = yaw;
      a.sp ??= [0, 0, 0, 0]; // pitch, pitch velocity, roll, roll velocity
      const spring = (i, target) => {
        a.sp[i + 1] += ((target - a.sp[i]) * 90 - a.sp[i + 1] * 11) * dt;
        a.sp[i] += a.sp[i + 1] * dt;
      };
      spring(0, Math.max(-0.14, Math.min(0.14, accF * 0.06))); // lags back when speeding up
      spring(2, Math.max(-0.12, Math.min(0.12, accS * 0.05 + turn * 0.025)));
      model.torso.rotation.set(a.lean - kick + a.sp[0], yaw + Math.sin(ph) * 0.07 * amp, -s * 0.03 * amp + a.sp[2]);
      model.torso.position.y = 6.35 + Math.sin(a.idle * 1.7 + 0.6) * 0.04 * (1 - amp);

      const gp = Math.max(-1.2, Math.min(1.2, pitch - a.lean));
      for (let i = 0; i < 2; i++) {
        model.guns[i].rotation.x = gp + a.recoil[i] * 0.08 + Math.sin(ph + i * Math.PI) * 0.02 * amp;
        model.gunMeshes[i].position.z = a.recoil[i] * 0.7;
      }

      // Footstep dust
      if (mech.grounded && amp > 0.35 && camDist2 < 140 * 140) {
        const stepIdx = Math.floor(ph / Math.PI);
        if (a.lastStep !== undefined && stepIdx !== a.lastStep) {
          const side = stepIdx % 2 === 0 ? 1 : -1;
          _w.set(Math.cos(legYaw) * side * 1.5 * sc, 0, -Math.sin(legYaw) * side * 1.5 * sc).add(mech.pos);
          fx.step(_w, sc);
        }
        a.lastStep = stepIdx;
      }

      // Thruster flames while rising or slamming
      if (!mech.grounded && (mech.vel.y > 1 || mech.slamming) && camDist2 < 260 * 260) {
        model.root.updateMatrixWorld(true);
        for (const n of model.nozzles) fx.thruster(n.getWorldPosition(_w), sc, mech.slamming ? 1.5 : 1);
      }
    }
  }

  updatePoints(dt) {
    const neutral = new THREE.Color(0xf2f2f2);
    this.game.points.forEach((pt, i) => {
      const vis = this.pointVisuals[i];
      const teamIdx = pt.progress < 0 ? 0 : 1;
      const col = neutral.clone().lerp(new THREE.Color(CONFIG.teams[this.rel(teamIdx)].color), Math.abs(pt.progress));
      vis.ringMat.color.copy(col).multiplyScalar(1.6);
      vis.dashMat.color.copy(col).multiplyScalar(1.6);
      vis.discMat.color.copy(col);
      vis.beamMat.color.copy(col).multiplyScalar(0.8);
      vis.labelMat.color.copy(pt.owner >= 0 ? new THREE.Color(CONFIG.teams[this.rel(pt.owner)].color).lerp(neutral, 0.3) : neutral);
      vis.discMat.opacity = pt.contested ? 0.2 + 0.12 * Math.sin(this.game.time * 8) : 0.12;
      vis.dashes.rotation.y += dt * (pt.contested ? 1.2 : 0.25);
      vis.beamMat.opacity = 0.28 + 0.06 * Math.sin(this.time * 2 + i);
    });
  }

  updateCamera(alpha, dt) {
    const cam = this.camera;
    const mech = this.localPilot?.mech;
    if (!mech) {
      // Overview before the first robot is deployed (slow drift)
      const sp = this.map.spawns[this.localPilot ? this.localPilot.team : 0];
      const t = this.time * 0.05;
      cam.position.set(sp.x + 60 + Math.sin(t) * 20, 70, sp.z - Math.sign(sp.z) * 10);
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
    // Shake
    const sh = this.effects.shakeOffset;
    cam.position.add(sh);
    cam.rotation.z += sh.x * 0.02;
    this.effects.listener.copy(cam.position);

    // Shadow frustum follows the camera focus
    const focus = mech ? mech.pos : cam.position;
    this.sun.target.position.set(focus.x, 0, focus.z);
    this.sun.position.copy(this.sun.target.position).addScaledVector(SUN_DIR, 400);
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
