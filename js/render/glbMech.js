import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Optional imported robot model (e.g. from an AI 3D generator) for the HD showcase.
// The GLB is a single static mesh without a skeleton, so it is cut into body parts by height
// (torso / thighs / shins / feet) and the parts are hung on the procedural model's joints.
// That keeps every existing animation (stride, crouch, aim, inertia) working with any model.

// Second URL: hosts that cannot serve .glb (the artifact) load the GitHub Pages copy
const URLS = ['assets/models/strider.glb', 'https://bobklippe.github.io/shazbots/assets/models/strider.glb'];
const HEIGHT = 10; // model units of the procedural rig (feet at y = 0, top at ~10)
// FLIP: turn the model around if the generator exports it facing +z (ours face -z)
const FLIP = false;
const HIP_Y = 5.5, KNEE_Y = 2.8, ANKLE_Y = 0.5, TORSO_Y = 6.35, SPLIT_Y = 5.6;

let loading = null;

export function loadMechGLB() {
  loading ??= (async () => {
    for (const url of URLS) {
      try { return prepare((await new GLTFLoader().loadAsync(url)).scene); } catch { /* try next */ }
    }
    console.warn('Robot model not available');
    return null;
  })();
  return loading;
}

function prepare(scene) {
  scene.updateMatrixWorld(true);
  const geos = [];
  let material = null;
  scene.traverse((o) => {
    if (!o.isMesh) return;
    let g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    if (g.index) g = g.toNonIndexed();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    geos.push(g);
    material ??= o.material;
  });
  let geo = geos.length > 1 ? mergeGeometries(geos) : geos[0];
  if (!geo.attributes.normal) geo.computeVertexNormals();

  // Normalise: feet on y = 0, centred, height = HEIGHT, facing -z
  geo.computeBoundingBox();
  let bb = geo.boundingBox;
  const s = HEIGHT / (bb.max.y - bb.min.y);
  geo.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
  geo.scale(s, s, s);
  if (FLIP) geo.rotateY(Math.PI);

  // Leg pivot x: mean x of each side below the knees
  const pos = geo.attributes.position;
  const sum = [0, 0], cnt = [0, 0];
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) > KNEE_Y) continue;
    const side = pos.getX(i) < 0 ? 0 : 1;
    sum[side] += pos.getX(i); cnt[side]++;
  }
  const legX = [cnt[0] ? sum[0] / cnt[0] : -1.55, cnt[1] ? sum[1] / cnt[1] : 1.55];

  // Bucket triangles by centroid
  const buckets = { torso: [], thigh0: [], thigh1: [], shin0: [], shin1: [], foot0: [], foot1: [] };
  const tri = (b, i) => { for (let k = 0; k < 3; k++) buckets[b].push(i + k); };
  for (let i = 0; i < pos.count; i += 3) {
    const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
    const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
    if (cy >= SPLIT_Y) { tri('torso', i); continue; }
    const side = cx < 0 ? 0 : 1;
    tri((cy >= KNEE_Y ? 'thigh' : cy >= ANKLE_Y ? 'shin' : 'foot') + side, i);
  }
  const origin = {
    torso: [0, TORSO_Y, 0],
    thigh0: [legX[0], HIP_Y, 0], thigh1: [legX[1], HIP_Y, 0],
    shin0: [legX[0], KNEE_Y, 0], shin1: [legX[1], KNEE_Y, 0],
    foot0: [legX[0], ANKLE_Y, 0], foot1: [legX[1], ANKLE_Y, 0],
  };
  const parts = {};
  for (const [name, idx] of Object.entries(buckets)) {
    const g = new THREE.BufferGeometry();
    for (const [k, attr] of Object.entries(geo.attributes)) {
      const out = new Float32Array(idx.length * attr.itemSize);
      for (let j = 0; j < idx.length; j++) for (let c = 0; c < attr.itemSize; c++) out[j * attr.itemSize + c] = attr.array[idx[j] * attr.itemSize + c];
      g.setAttribute(k, new THREE.BufferAttribute(out, attr.itemSize));
    }
    const o = origin[name];
    g.translate(-o[0], -o[1], -o[2]);
    g.computeBoundingSphere();
    parts[name] = g;
  }
  return { parts, legX, material };
}

const teamMats = new Map();
function teamMaterial(base, teamColor, titan) {
  const key = `${teamColor}|${titan}`;
  if (!teamMats.has(key)) {
    // Untextured models (free generator tiers) get our own glossy armour paint
    const m = base.map ? base.clone() : new THREE.MeshStandardMaterial({ roughness: 0.36, metalness: 0.45 });
    // subtle team tint plus a faint team glow so sides stay readable
    m.color = new THREE.Color(base.map ? 0xffffff : 0xcdd1d6).lerp(new THREE.Color(teamColor), 0.22);
    if (titan) m.color.multiplyScalar(0.75);
    m.emissive = new THREE.Color(teamColor).multiplyScalar(0.06);
    teamMats.set(key, m);
  }
  return teamMats.get(key);
}

// Replace the procedural meshes of a built model with the imported parts.
export function skinModel(model, glb, teamColor, titan) {
  for (const m of model.meshes) m.parent?.remove(m);
  model.meshes.length = 0;
  const mat = teamMaterial(glb.material, teamColor, titan);
  const put = (parent, geo) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    model.meshes.push(mesh);
  };
  put(model.torso, glb.parts.torso);
  for (let i = 0; i < 2; i++) {
    model.hips[i].position.x = glb.legX[i];
    put(model.hips[i], glb.parts['thigh' + i]);
    put(model.knees[i], glb.parts['shin' + i]);
    put(model.ankles[i], glb.parts['foot' + i]);
  }
  // knee/ankle joint offsets of the rig must match the cut heights
  for (let i = 0; i < 2; i++) {
    model.knees[i].position.y = KNEE_Y - HIP_Y;
    model.ankles[i].position.y = ANKLE_Y - KNEE_Y;
  }
  // the imported cannons are part of the torso; keep the gun groups only for recoil/muzzle data
  model.imported = true;
}
