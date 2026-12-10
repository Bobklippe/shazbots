import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Procedural robot model, built in "model units" (height 10) and scaled to the type height.
// Every animated part is a single merged, vertex-coloured mesh, so one robot costs ~8 draw calls.
const mechMat = new THREE.MeshLambertMaterial({ vertexColors: true });
const wreckMat = new THREE.MeshLambertMaterial({ color: 0x2a2624 });
const geoCache = new Map();

function piece(geo, color, x, y, z) {
  const g = geo.clone().translate(x, y, z);
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

const box = (w, h, d, color, x, y, z) => piece(new THREE.BoxGeometry(w, h, d), color, x, y, z);
const barrel = (color, x, y, z) => piece(new THREE.CylinderGeometry(0.22, 0.26, 2.4, 10).rotateX(Math.PI / 2), color, x, y, z);

function part(key, build) {
  if (!geoCache.has(key)) geoCache.set(key, mergeGeometries(build()));
  const mesh = new THREE.Mesh(geoCache.get(key), mechMat);
  mesh.castShadow = true;
  return mesh;
}

export function buildMechModel(type, teamColor) {
  const accent = new THREE.Color(teamColor).getHex();
  const glow = new THREE.Color(teamColor).lerp(new THREE.Color(0xffffff), 0.55).getHex();
  const bodyC = type.titan ? 0x7d828a : 0xc3c6cb;
  const dark = 0x3a3e45;
  const key = `${type.id}|${accent}`;
  const meshes = [];
  const add = (parent, mesh) => { parent.add(mesh); meshes.push(mesh); return mesh; };

  const root = new THREE.Group();
  const body = new THREE.Group(); // scaled container, bobs while walking
  body.scale.setScalar(type.height / 10);
  root.add(body);

  // Legs (turn with walking direction)
  const legs = new THREE.Group();
  body.add(legs);
  add(legs, part(`${key}|pelvis`, () => [box(3.2, 1.2, 2.2, dark, 0, 5.2, 0)]));
  const hips = [], knees = [];
  for (const side of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(side * 1.55, 5.0, 0);
    legs.add(hip);
    add(hip, part(`${key}|thigh`, () => [box(1.3, 2.8, 1.5, bodyC, 0, -1.3, 0), box(1.5, 1.0, 1.7, dark, 0, 0, 0)]));
    const knee = new THREE.Group();
    knee.position.set(0, -2.6, 0);
    hip.add(knee);
    add(knee, part(`${key}|shin`, () => [
      box(1.1, 2.0, 1.3, bodyC, 0, -1.0, 0.15),
      box(1.2, 1.4, 0.35, accent, 0, -0.7, -0.6),
      box(1.8, 0.6, 3.0, dark, 0, -2.1, -0.3),
    ]));
    hips.push(hip);
    knees.push(knee);
  }

  // Torso (turns with aim)
  const torso = new THREE.Group();
  torso.position.y = 5.8;
  body.add(torso);
  add(torso, part(`${key}|torso`, () => {
    const p = [
      box(3.8, 2.6, 2.8, bodyC, 0, 1.2, 0),
      box(4.4, 1.0, 3.0, accent, 0, 2.8, 0),
      box(1.6, 1.0, 1.7, bodyC, 0, 3.6, -0.5),
      box(1.25, 0.32, 0.12, glow, 0, 3.65, -1.4),
      box(2.6, 2.0, 1.2, dark, 0, 1.8, 1.9),
      box(1.4, 1.4, 2.0, dark, -2.6, 2.2, 0),
      box(1.4, 1.4, 2.0, dark, 2.6, 2.2, 0),
    ];
    if (type.titan) {
      p.push(box(0.4, 2.4, 1.6, accent, -0.9, 3.4, 2.2), box(0.4, 2.4, 1.6, accent, 0.9, 3.4, 2.2), box(5.6, 0.5, 3.4, dark, 0, 3.4, 0));
    }
    return p;
  }));

  // Weapon arms (pitch with aim)
  const guns = [];
  for (const side of [-1, 1]) {
    const gun = new THREE.Group();
    gun.position.set(side * 2.9, 1.5, 0);
    torso.add(gun);
    add(gun, part(`${key}|gun`, () => [
      box(1.0, 1.0, 2.6, bodyC, 0, 0, -0.9),
      box(1.05, 0.3, 1.4, accent, 0, 0.55, -0.6),
      barrel(dark, 0, 0, -3.0),
    ]));
    guns.push(gun);
  }

  return {
    root, body, legs, torso, hips, knees, guns, meshes,
    setWreck() {
      for (const mesh of meshes) mesh.material = wreckMat;
    },
  };
}
