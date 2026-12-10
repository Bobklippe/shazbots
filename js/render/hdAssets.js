import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';

// Optional high-detail asset layer ("HD-Demo" quality): CC0 photo textures and an HDR sky from
// Poly Haven (assets/hd). Loaded on demand; the procedural look stays the fallback, so new maps
// and robots keep working without any of these files.

const BASE = 'assets/hd/';
const SETS = ['asphalt_02', 'concrete_wall_008', 'plastered_wall_04', 'red_brick_03', 'corrugated_iron', 'grass_path_2', 'patterned_paving_02', 'metal_plate'];

let loading = null;

export function loadHD(renderer) {
  loading ??= (async () => {
    const tl = new THREE.TextureLoader();
    const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const tex = async (file, srgb) => {
      const t = await tl.loadAsync(BASE + file);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = aniso;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const sets = {};
    await Promise.all(SETS.map(async (id) => {
      const [diff, nor, rough] = await Promise.all([tex(`${id}_diff.jpg`, true), tex(`${id}_nor.jpg`), tex(`${id}_rough.jpg`)]);
      sets[id] = { diff, nor, rough };
    }));
    // The HDR sky is optional: hosts that cannot serve .hdr fall back to the GitHub Pages copy,
    // and if that fails too, HD keeps the procedural sky.
    let hdr = null, env = null;
    for (const url of [BASE + 'sky_2k.hdr', 'https://bobklippe.github.io/shazbots/assets/hd/sky_2k.hdr']) {
      try { hdr = await new RGBELoader().loadAsync(url); break; } catch { /* try next */ }
    }
    if (hdr) {
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      const pmrem = new THREE.PMREMGenerator(renderer);
      env = pmrem.fromEquirectangular(hdr).texture;
      pmrem.dispose();
    }
    return { sets, hdr, env, aniso };
  })();
  return loading;
}

const canvas = (s) => { const c = document.createElement('canvas'); c.width = c.height = s; return [c, c.getContext('2d')]; };

// Combines a procedural facade (window layout, glass) with a photo material for the walls.
// tiles: how often the photo repeats across one facade tile (8 m wide).
function hdFacade(proc, photo, tiles, aniso, overlayAlpha = 0.9) {
  const S = 1024;
  const [mc, m] = canvas(S);
  m.drawImage(proc.map.image, 0, 0, S, S);
  // wall mask from the procedural roughness: glass is smooth (G < ~0.3)
  const [oc, o] = canvas(S);
  o.imageSmoothingEnabled = false;
  o.drawImage(proc.orm.image, 0, 0, S, S);
  const orm = o.getImageData(0, 0, S, S);

  // Photo detail blended over walls only
  const [pc, p] = canvas(S);
  for (let y = 0; y < tiles; y++) for (let x = 0; x < tiles; x++) p.drawImage(photo.diff.image, (x * S) / tiles, (y * S) / tiles, S / tiles, S / tiles);
  const base = m.getImageData(0, 0, S, S), ph = p.getImageData(0, 0, S, S);
  // normals: photo where wall, flat where glass
  const [nc, n] = canvas(S);
  for (let y = 0; y < tiles; y++) for (let x = 0; x < tiles; x++) n.drawImage(photo.nor.image, (x * S) / tiles, (y * S) / tiles, S / tiles, S / tiles);
  const nor = n.getImageData(0, 0, S, S);
  // roughness: photo where wall
  const [rc, r] = canvas(S);
  for (let y = 0; y < tiles; y++) for (let x = 0; x < tiles; x++) r.drawImage(photo.rough.image, (x * S) / tiles, (y * S) / tiles, S / tiles, S / tiles);
  const rough = r.getImageData(0, 0, S, S);

  const B = base.data, P = ph.data, O = orm.data, N = nor.data, R = rough.data;
  for (let i = 0; i < B.length; i += 4) {
    const wall = O[i + 1] > 90; // roughness channel
    if (wall) {
      // overlay blend: keeps the facade tint, adds the photo's structure
      for (let k = 0; k < 3; k++) {
        const a = B[i + k] / 255, b = P[i + k] / 255;
        const ov = a < 0.5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b);
        B[i + k] = (a + (ov - a) * overlayAlpha) * 255;
      }
      O[i + 1] = R[i + 1];
    } else {
      N[i] = 128; N[i + 1] = 128; N[i + 2] = 255;
    }
  }
  m.putImageData(base, 0, 0);
  n.putImageData(nor, 0, 0);
  o.putImageData(orm, 0, 0);
  const mk = (c, srgb) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return { map: mk(mc, true), normal: mk(nc), orm: mk(oc) };
}

function repeated(t, rep) {
  const c = t.clone();
  c.repeat.set(rep, rep);
  c.needsUpdate = true;
  return c;
}

// Material swaps. Originals are remembered so leaving HD restores the procedural look.
const saved = new Map();
function swap(mat, props) {
  if (!saved.has(mat)) {
    saved.set(mat, {
      map: mat.map, normalMap: mat.normalMap, roughnessMap: mat.roughnessMap, metalnessMap: mat.metalnessMap,
      bumpMap: mat.bumpMap, metalness: mat.metalness, roughness: mat.roughness, normalScale: mat.normalScale.clone(),
    });
  }
  Object.assign(mat, props);
  mat.needsUpdate = true;
}

let facadeCache = null;

export function applyHD(hd, mapMats) {
  const S = hd.sets, a = hd.aniso;
  const photo = (set, rep, extra = {}) => ({
    map: repeated(set.diff, rep), normalMap: repeated(set.nor, rep), roughnessMap: repeated(set.rough, rep),
    metalnessMap: null, bumpMap: null, metalness: 0, roughness: 1, ...extra,
  });
  swap(mapMats.asphalt, photo(S.asphalt_02, 4));
  swap(mapMats.sidewalks, photo(S.patterned_paving_02, 3));
  swap(mapMats.plazas, photo(S.patterned_paving_02, 2.5));
  swap(mapMats.lawns, photo(S.grass_path_2, 2.5));
  swap(mapMats.concrete, photo(S.concrete_wall_008, 1.5));
  swap(mapMats.roofs, photo(S.concrete_wall_008, 2));
  swap(mapMats.containers, photo(S.corrugated_iron, 1.2, { metalness: 0.45 }));

  facadeCache ??= {
    house: hdFacade(mapMatsProc(mapMats.house), S.plastered_wall_04, 3, a, 0.85),
    office: hdFacade(mapMatsProc(mapMats.office), S.red_brick_03, 3, a, 0.9),
    warehouse: hdFacade(mapMatsProc(mapMats.warehouse), S.corrugated_iron, 3, a, 0.8),
  };
  for (const k of ['house', 'office', 'warehouse']) {
    const f = facadeCache[k];
    swap(mapMats[k], { map: f.map, normalMap: f.normal, roughnessMap: f.orm, metalnessMap: f.orm, bumpMap: null, normalScale: new THREE.Vector2(1.2, 1.2) });
  }
}

// Procedural texture set of a facade material (before any swap)
function mapMatsProc(mat) {
  const s = saved.get(mat) || mat;
  return { map: s.map, orm: s.roughnessMap };
}

export function revertHD() {
  for (const [mat, s] of saved) {
    Object.assign(mat, s);
    mat.needsUpdate = true;
  }
  saved.clear();
}
