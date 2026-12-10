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
const FLIP = true;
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

  // Model-space position for triplanar texturing (stays continuous across the cut parts)
  geo.setAttribute('triPos', geo.attributes.position.clone());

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
    const m = base.map ? base.clone() : new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.18 });
    // subtle team tint plus a faint team glow so sides stay readable
    m.color = new THREE.Color(base.map ? 0xffffff : 0xe2e4e7).lerp(new THREE.Color(teamColor), 0.12);
    if (titan) m.color.multiplyScalar(0.75);
    m.emissive = new THREE.Color(teamColor).multiplyScalar(0.06);
    if (!base.map) triplanar(m);
    teamMats.set(key, m);
  }
  return teamMats.get(key);
}

// ---- Triplanar photo texturing for models without UVs ----
// Samples a PBR set (colour, normal, roughness) from three axes in model space and blends by the
// surface normal. The colour map acts as detail (panel lines, wear) on top of the paint colour.
const tri = { map: { value: null }, nor: { value: null }, rough: { value: null }, scale: { value: 0.32 }, on: { value: 0 } };

export function setGlbDetail(set) {
  tri.map.value = set?.diff ?? null;
  tri.nor.value = set?.nor ?? null;
  tri.rough.value = set?.rough ?? null;
  tri.on.value = set ? 1 : 0;
}

function triplanar(m) {
  m.onBeforeCompile = (s) => {
    s.uniforms.uTriMap = tri.map;
    s.uniforms.uTriNor = tri.nor;
    s.uniforms.uTriRough = tri.rough;
    s.uniforms.uTriScale = tri.scale;
    s.uniforms.uTriOn = tri.on;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 triPos;\nvarying vec3 vTriPos;\nvarying vec3 vTriNrm;\nvarying vec3 vNm0;\nvarying vec3 vNm1;\nvarying vec3 vNm2;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTriPos = triPos;\nvTriNrm = normal;\nvNm0 = normalMatrix[0]; vNm1 = normalMatrix[1]; vNm2 = normalMatrix[2];');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uTriMap, uTriNor, uTriRough;
        uniform float uTriScale, uTriOn;
        varying vec3 vTriPos;
        varying vec3 vTriNrm;
        varying vec3 vNm0, vNm1, vNm2;
        vec3 triW() { vec3 w = pow(abs(normalize(vTriNrm)), vec3(4.0)); return w / (w.x + w.y + w.z); }
        vec4 triTex(sampler2D t) {
          vec3 w = triW(); vec3 p = vTriPos * uTriScale;
          return texture2D(t, p.zy) * w.x + texture2D(t, p.xz) * w.y + texture2D(t, p.xy) * w.z;
        }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        if (uTriOn > 0.5) {
          vec3 c = triTex(uTriMap).rgb;
          float l = dot(c, vec3(0.299, 0.587, 0.114));
          diffuseColor.rgb *= mix(vec3(1.0), vec3(clamp(l * 1.9, 0.35, 1.15)), 0.85);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        if (uTriOn > 0.5) roughnessFactor = clamp(roughnessFactor * (0.6 + triTex(uTriRough).g * 0.9), 0.2, 1.0);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        if (uTriOn > 0.5) {
          // whiteout-blended triplanar normal in model space, then to view space
          vec3 n = normalize(vTriNrm); vec3 w = triW(); vec3 p = vTriPos * uTriScale;
          vec3 tx = texture2D(uTriNor, p.zy).xyz * 2.0 - 1.0;
          vec3 ty = texture2D(uTriNor, p.xz).xyz * 2.0 - 1.0;
          vec3 tz = texture2D(uTriNor, p.xy).xyz * 2.0 - 1.0;
          tx = vec3(tx.xy + n.zy, abs(tx.z) * n.x);
          ty = vec3(ty.xy + n.xz, abs(ty.z) * n.y);
          tz = vec3(tz.xy + n.xy, abs(tz.z) * n.z);
          vec3 bn = normalize(tx.zyx * w.x + ty.xzy * w.y + tz.xyz * w.z);
          normal = normalize(mix(normal, normalize(mat3(vNm0, vNm1, vNm2) * bn), 0.9));
        }`);
  };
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
