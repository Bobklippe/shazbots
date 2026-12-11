import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MeshBVH } from 'https://cdn.jsdelivr.net/npm/three-mesh-bvh@0.8.3/build/index.module.js';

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
      let gltf;
      try { gltf = await new GLTFLoader().loadAsync(url); } catch { continue; }
      try { return await prepare(gltf.scene); } catch (e) { console.warn('Robot model preparation failed', e); return null; }
    }
    console.warn('Robot model not available');
    return null;
  })();
  return loading;
}

async function prepare(scene) {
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
  if (!material?.map) await bakeZones(geo);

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
    // above the hips, or hanging beside the legs (arm cannons): torso
    if (cy >= SPLIT_Y || Math.abs(cx) > Math.max(Math.abs(legX[0]), Math.abs(legX[1])) + 1.15) { tri('torso', i); continue; }
    const side = cx < 0 ? 0 : 1;
    tri((cy >= KNEE_Y ? 'thigh' : cy >= ANKLE_Y ? 'shin' : 'foot') + side, i);
  }
  const origin = {
    torso: [0, TORSO_Y, 0],
    thigh0: [legX[0], HIP_Y, 0], thigh1: [legX[1], HIP_Y, 0],
    shin0: [legX[0], KNEE_Y, 0], shin1: [legX[1], KNEE_Y, 0],
    foot0: [legX[0], ANKLE_Y, 0], foot1: [legX[1], ANKLE_Y, 0],
  };
  const parts = {}, lods = {};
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
    // Distance versions: vertex clustering at two cell sizes (model units)
    lods[name] = [g, cluster(g, 0.1), cluster(g, 0.28)];
  }
  return { parts, lods, legX, material };
}

// ---- Simplified distance versions ----
// Vertex clustering: snap every vertex to the first vertex found in its grid cell and drop
// triangles that collapse. Fast (one pass) and good enough for robots seen from afar.
function cluster(src, cell) {
  const pos = src.attributes.position, N = pos.count;
  const rep = new Map();
  const repIdx = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    const key = `${Math.floor(pos.getX(i) / cell)}|${Math.floor(pos.getY(i) / cell)}|${Math.floor(pos.getZ(i) / cell)}`;
    let r = rep.get(key);
    if (r === undefined) { r = i; rep.set(key, i); }
    repIdx[i] = r;
  }
  const keep = [];
  for (let i = 0; i < N; i += 3) {
    const a = repIdx[i], b = repIdx[i + 1], c = repIdx[i + 2];
    if (a !== b && b !== c && a !== c) keep.push(i);
  }
  const g = new THREE.BufferGeometry();
  for (const [k, attr] of Object.entries(src.attributes)) {
    const n = attr.itemSize, out = new Float32Array(keep.length * 3 * n);
    let o = 0;
    for (const i of keep) {
      for (let v = 0; v < 3; v++) {
        // positions (and model-space positions) snap to the representative, the rest stays
        const from = (k === 'position' || k === 'triPos') ? repIdx[i + v] : i + v;
        for (let c = 0; c < n; c++) out[o++] = attr.array[from * n + c];
      }
    }
    g.setAttribute(k, new THREE.BufferAttribute(out, n));
  }
  g.computeBoundingSphere();
  return g;
}

// ---- Colour zones for untextured models ----
// Bakes per-vertex weights (dark, accent, visor, ambient occlusion) into a 'zw' attribute:
// occlusion from short hemisphere rays (crevices, joints, pistons and undersides turn into dark
// gunmetal), team-colour accents on exposed top surfaces of the shoulders and on the shin fronts,
// and a glowing visor on the front of the head.
const AO_RAYS = 10, AO_DIST = 1.4;

async function bakeZones(geo) {
  const pos = geo.attributes.position, nrm = geo.attributes.normal, N = pos.count;

  // Unique vertices (non-indexed meshes repeat each vertex ~6x)
  const map = new Map(), uid = new Uint32Array(N), up = [], un = [];
  for (let i = 0; i < N; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const key = `${Math.round(x * 2000)}|${Math.round(y * 2000)}|${Math.round(z * 2000)}`;
    let u = map.get(key);
    if (u === undefined) { u = up.length / 3; map.set(key, u); up.push(x, y, z); un.push(0, 0, 0); }
    uid[i] = u;
    un[u * 3] += nrm.getX(i); un[u * 3 + 1] += nrm.getY(i); un[u * 3 + 2] += nrm.getZ(i);
  }
  const U = up.length / 3;

  // BVH over a copy (MeshBVH adds an index to the geometry it is given)
  const bg = new THREE.BufferGeometry();
  bg.setAttribute('position', pos.clone());
  const bvh = new MeshBVH(bg);

  // Fixed cosine-weighted hemisphere directions around +z
  const dirs = [];
  for (let k = 0; k < AO_RAYS; k++) {
    const r = Math.sqrt((k + 0.5) / AO_RAYS), a = k * 2.39996;
    dirs.push(new THREE.Vector3(r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)));
  }
  const ao = new Float32Array(U);
  const ray = new THREE.Ray(), n = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3();
  for (let u = 0; u < U; u++) {
    n.set(un[u * 3], un[u * 3 + 1], un[u * 3 + 2]).normalize();
    t.set(Math.abs(n.x) < 0.9 ? 1 : 0, Math.abs(n.x) < 0.9 ? 0 : 1, 0).cross(n).normalize();
    b.crossVectors(n, t);
    let hits = 0;
    for (const s of dirs) {
      d.copy(t).multiplyScalar(s.x).addScaledVector(b, s.y).addScaledVector(n, s.z);
      ray.origin.set(up[u * 3], up[u * 3 + 1], up[u * 3 + 2]).addScaledVector(n, 0.02);
      ray.direction.copy(d);
      if (bvh.raycastFirst(ray, THREE.DoubleSide, 0, AO_DIST)) hits++;
    }
    ao[u] = 1 - hits / AO_RAYS;
    if (u % 3000 === 2999) await new Promise((r) => setTimeout(r, 0)); // keep the game responsive
  }

  // Head: top of the centre column; visor = forward-facing band below its top
  let headTop = 0, headFront = Infinity;
  for (let u = 0; u < U; u++) if (Math.abs(up[u * 3]) < 0.7) headTop = Math.max(headTop, up[u * 3 + 1]);
  for (let u = 0; u < U; u++) {
    const y = up[u * 3 + 1];
    if (Math.abs(up[u * 3]) < 0.7 && y > headTop - 1.0) headFront = Math.min(headFront, up[u * 3 + 2]);
  }
  let shoulderTop = 0;
  for (let u = 0; u < U; u++) if (Math.abs(up[u * 3]) > 1.6) shoulderTop = Math.max(shoulderTop, up[u * 3 + 1]);

  const zw = new Float32Array(N * 4);
  const ss = (e0, e1, x) => { const k = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return k * k * (3 - 2 * k); };
  for (let i = 0; i < N; i++) {
    const u = uid[i];
    const x = up[u * 3], y = up[u * 3 + 1], z = up[u * 3 + 2];
    n.set(un[u * 3], un[u * 3 + 1], un[u * 3 + 2]).normalize();
    const o = ao[u];
    const dark = ss(0.92, 0.74, o);
    const exposed = ss(0.8, 0.92, o);
    // accents: shoulder pad tops, shin fronts
    const shoulder = Math.abs(x) > 1.6 && y > shoulderTop - 0.9 && n.y > 0.55 ? 1 : 0;
    const shin = y > 1.5 && y < 2.4 && n.z < -0.55 ? 1 : 0;
    const accent = Math.max(shoulder, shin) * exposed;
    const visor = Math.abs(x) < 0.6 && y > headTop - 0.95 && y < headTop - 0.3 && n.z < -0.45 && z < headFront + 0.35 ? 1 : 0;
    zw[i * 4] = dark * (1 - visor);
    zw[i * 4 + 1] = accent * (1 - visor);
    zw[i * 4 + 2] = visor;
    zw[i * 4 + 3] = o;
  }
  geo.setAttribute('zw', new THREE.BufferAttribute(zw, 4));
}

const teamMats = new Map();
function teamMaterial(base, teamColor, titan) {
  const key = `${teamColor}|${titan}`;
  if (!teamMats.has(key)) {
    // Untextured models (free generator tiers) get our own glossy armour paint
    const m = base.map ? base.clone() : new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.18 });
    // subtle team tint plus a faint team glow so sides stay readable
    m.color = new THREE.Color(base.map ? 0xffffff : 0xe8eaec).lerp(new THREE.Color(teamColor), base.map ? 0.12 : 0.04);
    if (titan) m.color.multiplyScalar(0.75);
    m.emissive = new THREE.Color(teamColor).multiplyScalar(0.06);
    if (!base.map) triplanar(m, new THREE.Color(teamColor));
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

function triplanar(m, accent) {
  const uAccent = { value: accent };
  m.customProgramCacheKey = () => 'glbTri';
  m.onBeforeCompile = (s) => {
    s.uniforms.uAccent = uAccent;
    s.uniforms.uTriMap = tri.map;
    s.uniforms.uTriNor = tri.nor;
    s.uniforms.uTriRough = tri.rough;
    s.uniforms.uTriScale = tri.scale;
    s.uniforms.uTriOn = tri.on;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 triPos;\nattribute vec4 zw;\nvarying vec4 vZw;\nvarying vec3 vTriPos;\nvarying vec3 vTriNrm;\nvarying vec3 vNm0;\nvarying vec3 vNm1;\nvarying vec3 vNm2;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvZw = zw;\nvTriPos = triPos;\nvTriNrm = normal;\nvNm0 = normalMatrix[0]; vNm1 = normalMatrix[1]; vNm2 = normalMatrix[2];');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D uTriMap, uTriNor, uTriRough;
        uniform float uTriScale, uTriOn;
        uniform vec3 uAccent;
        varying vec4 vZw;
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
        }
        {
          // colour zones: gunmetal in occluded areas, team accents, visor; then baked occlusion
          vec3 detailF = diffuseColor.rgb / max(diffuse, vec3(0.001));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.085, 0.09, 0.1) * detailF, vZw.x);
          diffuseColor.rgb = mix(diffuseColor.rgb, uAccent * detailF * 0.85, vZw.y);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.15, 0.75, 0.9), vZw.z);
          diffuseColor.rgb *= mix(0.3, 1.0, vZw.w);
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        if (uTriOn > 0.5) roughnessFactor = clamp(roughnessFactor * (0.6 + triTex(uTriRough).g * 0.9), 0.2, 1.0);
        roughnessFactor = mix(roughnessFactor, 0.42, vZw.x);
        roughnessFactor = mix(roughnessFactor, 0.15, vZw.z);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 0.8, vZw.x);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += vec3(0.25, 1.5, 2.0) * vZw.z;`)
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
  // Each part is a LOD: full detail close up, simplified versions further away (world metres)
  const sc = titan ? 1.6 : 1;
  const put = (parent, geo) => {
    const name = Object.keys(glb.parts).find((k) => glb.parts[k] === geo);
    const lod = new THREE.LOD();
    glb.lods[name].forEach((g, i) => {
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = mesh.receiveShadow = true;
      lod.addLevel(mesh, [0, 35, 90][i] * sc);
      model.meshes.push(mesh);
    });
    parent.add(lod);
    model.meshes.push(lod);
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
  model.reverseKnee = true; // this design bends its knees backwards
}
