import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// Procedural robot model, built in "model units" (height 10) and scaled to the type height.
// Every animated part is one merged mesh. Surface types (paint, dark metal, chrome, glow …) come
// from a tiny palette texture addressed by UV, so a part needs only one material and one draw call.

// Palette slots: [roughness, metalness, emissive]
const SLOTS = {
  paint: [0.32, 0.35, 0],
  dark: [0.45, 0.85, 0],
  accent: [0.28, 0.3, 0],
  glow: [0.3, 0, 1],
  joint: [0.6, 0.6, 0],
  chrome: [0.12, 1, 0],
  visor: [0.05, 0.4, 0.85],
};
const SLOT_NAMES = Object.keys(SLOTS);
const N = SLOT_NAMES.length;

function paletteTextures() {
  const mk = (fn) => {
    const c = document.createElement('canvas');
    c.width = N; c.height = 1;
    const g = c.getContext('2d');
    SLOT_NAMES.forEach((k, i) => { g.fillStyle = fn(SLOTS[k]); g.fillRect(i, 0, 1, 1); });
    const t = new THREE.CanvasTexture(c);
    t.magFilter = t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    return t;
  };
  return {
    orm: mk(([r, m]) => `rgb(255,${Math.round(r * 255)},${Math.round(m * 255)})`),
    emissive: mk(([, , e]) => { const v = Math.round(e * 255); return `rgb(${v},${v},${v})`; }),
  };
}

let palette = null;
let detailNormal = null;

// HD mode: photo panel normal map on all robot materials (null = off)
export function setRobotDetail(tex) {
  detailNormal = tex;
  for (const m of materials.values()) applyDetail(m);
}
function applyDetail(m) {
  m.normalMap = detailNormal;
  m.normalScale.set(0.6, 0.6);
  m.needsUpdate = true;
}
const materials = new Map();
function teamMaterial(teamColor) {
  if (!materials.has(teamColor)) {
    palette ??= paletteTextures();
    const glow = new THREE.Color(teamColor).lerp(new THREE.Color(0xffffff), 0.15);
    materials.set(teamColor, new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 1, metalness: 1,
      roughnessMap: palette.orm, metalnessMap: palette.orm,
      emissive: glow, emissiveMap: palette.emissive, emissiveIntensity: 2.4,
    }));
    if (detailNormal) applyDetail(materials.get(teamColor));
  }
  return materials.get(teamColor);
}
const wreckMat = new THREE.MeshStandardMaterial({ color: 0x24211f, roughness: 0.9, metalness: 0.3 });

const geoCache = new Map();

// Colours the geometry and points its UVs at a palette slot.
function piece(geo, color, slot, x = 0, y = 0, z = 0) {
  const g = geo;
  g.translate(x, y, z);
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  const u = (SLOT_NAMES.indexOf(slot) + 0.5) / N;
  for (let i = 0; i < n; i++) {
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    uv[i * 2] = u; uv[i * 2 + 1] = 0.5;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  // keep the shape's own UVs (scaled to metres) for the HD panel detail normal map
  const own = g.attributes.uv;
  const det = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { det[i * 2] = own.getX(i) * 1.5; det[i * 2 + 1] = own.getY(i) * 1.5; }
  g.setAttribute('uv1', new THREE.BufferAttribute(det, 2));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g.index ? g.toNonIndexed() : g;
}

const rbox = (w, h, d, r = 0.25) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2 - 0.01, h / 2 - 0.01, d / 2 - 0.01));
const sphere = (r) => new THREE.SphereGeometry(r, 14, 10);
const cyl = (rt, rb, h, seg = 14) => new THREE.CylinderGeometry(rt, rb, h, seg);

function part(key, build, mat) {
  if (!geoCache.has(key)) {
    const g = mergeGeometries(build());
    g.computeBoundingSphere();
    geoCache.set(key, g);
  }
  const mesh = new THREE.Mesh(geoCache.get(key), mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function buildMechModel(type, teamColor) {
  const mat = teamMaterial(teamColor);
  const accent = new THREE.Color(teamColor).getHex();
  const paint = type.titan ? 0x8a9099 : 0xd9dce0;
  const dark = 0x3b4048;
  const joint = 0x2a2d33;
  const chrome = 0xd8dde3;
  const T = !!type.titan;
  const key = `${type.id}`;
  const meshes = [];
  const add = (parent, mesh) => { parent.add(mesh); meshes.push(mesh); return mesh; };

  const root = new THREE.Group();
  const body = new THREE.Group(); // scaled container; bobs, sways and crouches
  body.scale.setScalar(type.height / 10);
  root.add(body);

  // ---- Legs (turn with walking direction) ----
  const legs = new THREE.Group();
  body.add(legs);
  add(legs, part(`${key}|pelvis`, () => [
    piece(rbox(3.0, 1.1, 2.0, 0.35), dark, 'dark', 0, 5.65, 0),
    piece(rbox(2.2, 0.5, 1.6, 0.2), paint, 'paint', 0, 6.15, 0.1),
    piece(cyl(0.85, 0.95, 0.7), joint, 'joint', 0, 6.35, 0),
  ], mat));

  const hips = [], knees = [], ankles = [];
  for (const side of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(side * 1.55, 5.5, 0);
    legs.add(hip);
    add(hip, part(`${key}|thigh`, () => [
      piece(sphere(0.72), joint, 'joint'),
      piece(new THREE.CapsuleGeometry(0.55, 1.7, 4, 12), dark, 'dark', 0, -1.35, 0),
      piece(rbox(1.25, 2.3, 0.55, 0.22), paint, 'paint', 0, -1.25, -0.48),
      piece(rbox(1.3, 0.35, 0.6, 0.12), accent, 'accent', 0, -0.35, -0.5),
      piece(rbox(0.9, 1.6, 0.4, 0.15), paint, 'paint', 0, -1.3, 0.5),
    ], mat));
    const knee = new THREE.Group();
    knee.position.set(0, -2.7, 0);
    hip.add(knee);
    add(knee, part(`${key}|shin`, () => [
      piece(sphere(0.62), joint, 'joint'),
      piece(rbox(0.95, 0.95, 0.55, 0.25), dark, 'dark', 0, 0.1, -0.55),
      piece(rbox(1.15, 2.1, 1.3, 0.3), paint, 'paint', 0, -1.15, 0.1),
      piece(rbox(1.2, 0.3, 1.35, 0.1), accent, 'accent', 0, -0.35, 0.1),
      piece(rbox(0.18, 1.1, 0.06, 0.02), 0xffffff, 'glow', 0, -1.25, -0.57),
      piece(cyl(0.14, 0.14, 1.7, 8), chrome, 'chrome', 0, -1.1, 0.85),
    ], mat));
    const ankle = new THREE.Group();
    ankle.position.set(0, -2.3, 0);
    knee.add(ankle);
    add(ankle, part(`${key}|foot`, () => [
      piece(sphere(0.45), joint, 'joint'),
      piece(rbox(1.6, 0.55, 2.7, 0.22), dark, 'dark', 0, -0.25, -0.3),
      piece(rbox(1.5, 0.5, 0.9, 0.22), paint, 'paint', 0, -0.25, -1.55),
      piece(rbox(0.9, 0.45, 0.7, 0.18), dark, 'dark', 0, -0.27, 1.15),
      piece(rbox(1.0, 0.12, 0.5, 0.05), accent, 'accent', 0, 0.06, -1.6),
    ], mat));
    hips.push(hip);
    knees.push(knee);
    ankles.push(ankle);
  }

  // ---- Torso (turns with aim) ----
  const torso = new THREE.Group();
  torso.position.y = 6.35;
  body.add(torso);
  add(torso, part(`${key}|torso`, () => {
    const p = [
      piece(rbox(3.6, 2.4, 2.6, 0.45), paint, 'paint', 0, 1.35, 0.1),
      piece(rbox(3.85, 0.42, 2.75, 0.18), accent, 'accent', 0, 0.42, 0.1),
      piece(rbox(2.9, 1.5, 0.6, 0.25).rotateX(-0.22), paint, 'paint', 0, 1.6, -1.2),
      piece(rbox(1.2, 0.16, 0.08, 0.03), 0xffffff, 'glow', 0, 1.15, -1.47),
      // cockpit head + visor
      piece(rbox(1.6, 0.95, 1.6, 0.35), paint, 'paint', 0, 2.95, -0.55),
      piece(rbox(1.3, 0.3, 0.25, 0.1), 0xbfe8ff, 'visor', 0, 3.0, -1.32),
      piece(rbox(1.0, 0.2, 1.2, 0.08), accent, 'accent', 0, 3.47, -0.5),
      // shoulders
      piece(sphere(0.7), joint, 'joint', -2.05, 1.95, 0),
      piece(sphere(0.7), joint, 'joint', 2.05, 1.95, 0),
      piece(rbox(1.55, 1.0, 2.1, 0.35), paint, 'paint', -2.35, 2.6, 0),
      piece(rbox(1.55, 1.0, 2.1, 0.35), paint, 'paint', 2.35, 2.6, 0),
      piece(rbox(1.6, 0.22, 2.15, 0.08), accent, 'accent', -2.35, 3.08, 0),
      piece(rbox(1.6, 0.22, 2.15, 0.08), accent, 'accent', 2.35, 3.08, 0),
      // backpack with two thrusters
      piece(rbox(2.6, 2.0, 1.2, 0.3), dark, 'dark', 0, 1.65, 1.75),
      piece(cyl(0.32, 0.48, 0.8), chrome, 'chrome', -0.7, 0.45, 2.0),
      piece(cyl(0.32, 0.48, 0.8), chrome, 'chrome', 0.7, 0.45, 2.0),
      piece(cyl(0.36, 0.36, 0.04), 0xffffff, 'glow', -0.7, 0.04, 2.0),
      piece(cyl(0.36, 0.36, 0.04), 0xffffff, 'glow', 0.7, 0.04, 2.0),
      piece(rbox(0.12, 1.2, 0.12, 0.04), 0xffffff, 'glow', -1.25, 1.7, 2.36),
      piece(rbox(0.12, 1.2, 0.12, 0.04), 0xffffff, 'glow', 1.25, 1.7, 2.36),
      piece(cyl(0.05, 0.07, 1.5, 6), chrome, 'chrome', 0.95, 3.4, 1.0),
    ];
    if (T) {
      p.push(
        piece(rbox(2.2, 1.4, 2.6, 0.4), paint, 'paint', -2.7, 3.0, 0),
        piece(rbox(2.2, 1.4, 2.6, 0.4), paint, 'paint', 2.7, 3.0, 0),
        piece(rbox(0.35, 2.6, 1.4, 0.12).rotateX(0.35), accent, 'accent', -0.85, 3.3, 2.1),
        piece(rbox(0.35, 2.6, 1.4, 0.12).rotateX(0.35), accent, 'accent', 0.85, 3.3, 2.1),
        piece(rbox(5.0, 0.16, 0.16, 0.05), 0xffffff, 'glow', 0, 3.75, -1.2),
      );
    }
    return p;
  }, mat));

  // Thruster nozzle markers (world positions used for flame particles)
  const nozzles = [-0.7, 0.7].map((x) => {
    const o = new THREE.Object3D();
    o.position.set(x, 0.0, 2.0);
    torso.add(o);
    return o;
  });

  // ---- Weapon arms (pitch with aim; inner mesh recoils) ----
  const guns = [], gunMeshes = [];
  for (const side of [-1, 1]) {
    const gun = new THREE.Group();
    gun.position.set(side * 2.9, 0.95, 0);
    torso.add(gun);
    const m = add(gun, part(`${key}|gun${side}`, () => [
      piece(sphere(0.55), joint, 'joint'),
      piece(rbox(1.1, 1.15, 2.9, 0.3), paint, 'paint', 0, 0, -1.0),
      piece(rbox(0.6, 0.28, 2.0, 0.1), accent, 'accent', 0, 0.66, -0.9),
      piece(rbox(0.06, 0.22, 1.6, 0.02), 0xffffff, 'glow', side * 0.57, -0.05, -1.0),
      piece(cyl(0.24, 0.28, 2.2).rotateX(Math.PI / 2), dark, 'dark', 0, 0, -3.1),
      piece(cyl(0.36, 0.36, 0.55).rotateX(Math.PI / 2), chrome, 'chrome', 0, 0, -4.2),
      piece(cyl(0.18, 0.18, 0.04).rotateX(Math.PI / 2), 0x111111, 'joint', 0, 0, -4.48),
    ], mat));
    guns.push(gun);
    gunMeshes.push(m);
  }

  return {
    root, body, legs, torso, hips, knees, ankles, guns, gunMeshes, nozzles, meshes,
    // animation state (owned by the view)
    anim: { crouch: 0, recoil: [0, 0], tuck: 0, lean: 0, roll: 0, fall: 0, idle: Math.random() * 10 },
    setWreck() {
      for (const mesh of meshes) mesh.material = wreckMat;
    },
  };
}
