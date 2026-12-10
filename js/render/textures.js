import * as THREE from 'three';
import { mulberry32 } from '../core/rng.js';

// Procedural textures painted on canvases at startup (no image files).
// Each material set has: map (albedo, mostly light so vertex colours can tint it),
// orm (G = roughness, B = metalness, used as roughnessMap + metalnessMap) and bump (height).

let maxAniso = 4;
export function setMaxAnisotropy(a) { maxAniso = Math.max(1, Math.min(8, a)); }

function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function toTex(c, srgb) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = maxAniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const gray = (v) => { const n = Math.round(Math.max(0, Math.min(1, v)) * 255); return `rgb(${n},${n},${n})`; };
const orm = (rough, metal) => `rgb(255,${Math.round(rough * 255)},${Math.round(metal * 255)})`;

// Fine per-pixel noise on top of what is already drawn (multiplies brightness by 1 ± amount).
function noise(g, w, h, amount, seed, scale = 1) {
  const rnd = mulberry32(seed);
  const img = g.getImageData(0, 0, w, h);
  const d = img.data;
  // value noise at a coarser scale blended with per-pixel grain
  const cw = Math.ceil(w / (4 * scale)) + 2, ch = Math.ceil(h / (4 * scale)) + 2;
  const grid = new Float32Array(cw * ch).map(() => rnd() * 2 - 1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = x / (4 * scale), gy = y / (4 * scale);
      const ix = gx | 0, iy = gy | 0, fx = gx - ix, fy = gy - iy;
      const a = grid[iy * cw + ix], b = grid[iy * cw + ix + 1], c = grid[(iy + 1) * cw + ix], e = grid[(iy + 1) * cw + ix + 1];
      const v = (a + (b - a) * fx) + ((c + (e - c) * fx) - (a + (b - a) * fx)) * fy;
      const k = 1 + (v * 0.6 + (rnd() * 2 - 1) * 0.4) * amount;
      const i = (y * w + x) * 4;
      d[i] *= k; d[i + 1] *= k; d[i + 2] *= k;
    }
  }
  g.putImageData(img, 0, 0);
}

function set(build) {
  const [mc, m] = canvas(build.size, build.sizeY);
  const [oc, o] = canvas(build.size, build.sizeY);
  const [bc, b] = canvas(build.size, build.sizeY);
  build.paint(m, o, b);
  return { map: toTex(mc, true), orm: toTex(oc, false), bump: toTex(bc, false) };
}

// ---------- Facades (one tile = 2 bays x 2 floors = 8 m x 7.2 m) ----------

function houseFacade() {
  return set({
    size: 256,
    paint(m, o, b) {
      m.fillStyle = '#e9e4dc'; m.fillRect(0, 0, 256, 256);
      noise(m, 256, 256, 0.07, 11, 2);
      o.fillStyle = orm(0.9, 0); o.fillRect(0, 0, 256, 256);
      b.fillStyle = gray(0.8); b.fillRect(0, 0, 256, 256);
      for (let fy = 0; fy < 2; fy++) {
        // floor ledge
        m.fillStyle = '#d6d0c6'; m.fillRect(0, fy * 128 + 120, 256, 8);
        b.fillStyle = gray(1); b.fillRect(0, fy * 128 + 120, 256, 8);
        for (let fx = 0; fx < 2; fx++) {
          const x = fx * 128 + 34, y = fy * 128 + 26, w = 60, h = 74;
          // frame, glass, cross bars, sill
          m.fillStyle = '#f7f5f0'; m.fillRect(x - 5, y - 5, w + 10, h + 10);
          const lit = (fx + fy * 2) % 3 === 1;
          const grd = m.createLinearGradient(0, y, 0, y + h);
          grd.addColorStop(0, lit ? '#7f97ad' : '#4e6377'); grd.addColorStop(1, lit ? '#3d4c5a' : '#26323d');
          m.fillStyle = grd; m.fillRect(x, y, w, h);
          if ((fx + fy) % 2 === 0) { m.fillStyle = 'rgba(235,225,205,0.55)'; m.fillRect(x, y, w * 0.32, h); } // curtain
          m.fillStyle = '#f7f5f0'; m.fillRect(x + w / 2 - 2, y, 4, h); m.fillRect(x, y + h * 0.38, w, 4);
          m.fillStyle = '#c9c2b6'; m.fillRect(x - 8, y + h + 4, w + 16, 7);
          o.fillStyle = orm(0.12, 0); o.fillRect(x, y, w, h);
          b.fillStyle = gray(0.2); b.fillRect(x, y, w, h);
          b.fillStyle = gray(1); b.fillRect(x - 8, y + h + 4, w + 16, 7);
        }
      }
    },
  });
}

function officeFacade() {
  return set({
    size: 256,
    paint(m, o, b) {
      m.fillStyle = '#e2e0dc'; m.fillRect(0, 0, 256, 256);
      noise(m, 256, 256, 0.05, 12, 3);
      o.fillStyle = orm(0.75, 0); o.fillRect(0, 0, 256, 256);
      b.fillStyle = gray(1); b.fillRect(0, 0, 256, 256);
      for (let fy = 0; fy < 2; fy++) {
        const y = fy * 128 + 30, h = 70;
        const grd = m.createLinearGradient(0, y, 0, y + h);
        grd.addColorStop(0, '#8fa7bd'); grd.addColorStop(0.5, '#56708a'); grd.addColorStop(1, '#3a4c5e');
        m.fillStyle = grd; m.fillRect(0, y, 256, h);
        o.fillStyle = orm(0.06, 0.55); o.fillRect(0, y, 256, h);
        b.fillStyle = gray(0.35); b.fillRect(0, y, 256, h);
        m.fillStyle = '#5d6670';
        for (let x = 0; x <= 256; x += 32) { m.fillRect(x - 2, y, 4, h); b.fillStyle = gray(0.6); b.fillRect(x - 2, y, 4, h); }
        m.fillStyle = '#cfccc6'; m.fillRect(0, y + h, 256, 4);
      }
    },
  });
}

function towerFacade() {
  return set({
    size: 256,
    paint(m, o, b) {
      const rnd = mulberry32(13);
      m.fillStyle = '#c9d6e0'; m.fillRect(0, 0, 256, 256);
      o.fillStyle = orm(0.05, 0.92); o.fillRect(0, 0, 256, 256);
      b.fillStyle = gray(0.5); b.fillRect(0, 0, 256, 256);
      // glass panels with slight brightness variation (reflections look less uniform)
      for (let y = 0; y < 256; y += 64) {
        for (let x = 0; x < 256; x += 32) {
          const v = 0.72 + rnd() * 0.22;
          const grd = m.createLinearGradient(0, y, 0, y + 64);
          grd.addColorStop(0, `rgba(${200 * v},${218 * v},${232 * v},1)`);
          grd.addColorStop(1, `rgba(${170 * v},${190 * v},${210 * v},1)`);
          m.fillStyle = grd; m.fillRect(x + 2, y + 3, 28, 58);
          o.fillStyle = orm(0.03 + rnd() * 0.05, 0.95); o.fillRect(x + 2, y + 3, 28, 58);
        }
      }
      // mullions + floor bands
      m.fillStyle = '#8b97a3';
      o.fillStyle = orm(0.35, 0.8);
      b.fillStyle = gray(1);
      for (let x = 0; x <= 256; x += 32) { m.fillRect(x - 2, 0, 4, 256); o.fillRect(x - 2, 0, 4, 256); b.fillRect(x - 2, 0, 4, 256); }
      for (let y = 0; y <= 256; y += 64) { m.fillRect(0, y - 3, 256, 6); o.fillRect(0, y - 3, 256, 6); b.fillRect(0, y - 3, 256, 6); }
    },
  });
}

function warehouseFacade() {
  return set({
    size: 256,
    paint(m, o, b) {
      m.fillStyle = '#d9dadb'; m.fillRect(0, 0, 256, 256);
      o.fillStyle = orm(0.5, 0.55); o.fillRect(0, 0, 256, 256);
      for (let x = 0; x < 256; x += 8) {
        const grd = m.createLinearGradient(x, 0, x + 8, 0);
        grd.addColorStop(0, '#c3c5c7'); grd.addColorStop(0.5, '#eceeef'); grd.addColorStop(1, '#b7b9bb');
        m.fillStyle = grd; m.fillRect(x, 0, 8, 256);
        const bg = b.createLinearGradient(x, 0, x + 8, 0);
        bg.addColorStop(0, gray(0.2)); bg.addColorStop(0.5, gray(1)); bg.addColorStop(1, gray(0.2));
        b.fillStyle = bg; b.fillRect(x, 0, 8, 256);
      }
      noise(m, 256, 256, 0.08, 14, 4);
      // high window band + streaks
      m.fillStyle = '#4b5d6e'; m.fillRect(0, 14, 256, 22);
      o.fillStyle = orm(0.1, 0.2); o.fillRect(0, 14, 256, 22);
      m.fillStyle = 'rgba(90,70,50,0.10)';
      for (let x = 6; x < 256; x += 37) m.fillRect(x, 40, 3, 200);
    },
  });
}

export const FACADE_STYLES = ['house', 'office', 'tower', 'warehouse'];
export function facadeSets() {
  return { house: houseFacade(), office: officeFacade(), tower: towerFacade(), warehouse: warehouseFacade() };
}

// ---------- Ground & surfaces (world-scale planar UVs, see repeat sizes in mapVisual) ----------

export function asphalt() {
  return set({
    size: 512,
    paint(m, o, b) {
      m.fillStyle = '#5d6066'; m.fillRect(0, 0, 512, 512);
      const rnd = mulberry32(21);
      for (let i = 0; i < 9; i++) { // repair patches
        m.fillStyle = rnd() < 0.5 ? 'rgba(40,42,46,0.35)' : 'rgba(120,122,126,0.18)';
        m.fillRect(rnd() * 480, rnd() * 480, 30 + rnd() * 90, 20 + rnd() * 60);
      }
      noise(m, 512, 512, 0.22, 22, 0.5);
      m.strokeStyle = 'rgba(30,30,34,0.55)'; m.lineWidth = 1.5;
      for (let i = 0; i < 7; i++) { // cracks
        let x = rnd() * 512, y = rnd() * 512;
        m.beginPath(); m.moveTo(x, y);
        for (let k = 0; k < 8; k++) { x += (rnd() - 0.5) * 40; y += (rnd() - 0.5) * 40; m.lineTo(x, y); }
        m.stroke();
      }
      o.fillStyle = orm(0.88, 0); o.fillRect(0, 0, 512, 512);
      b.drawImage(m.canvas, 0, 0);
    },
  });
}

export function sidewalk() {
  return set({
    size: 256,
    paint(m, o, b) {
      m.fillStyle = '#c8c5bf'; m.fillRect(0, 0, 256, 256);
      noise(m, 256, 256, 0.12, 31, 1);
      b.fillStyle = gray(1); b.fillRect(0, 0, 256, 256);
      m.fillStyle = 'rgba(90,88,84,0.6)'; b.fillStyle = gray(0.1);
      for (let i = 0; i <= 256; i += 64) { m.fillRect(i - 1, 0, 2, 256); m.fillRect(0, i - 1, 256, 2); b.fillRect(i - 1, 0, 2, 256); b.fillRect(0, i - 1, 256, 2); }
      o.fillStyle = orm(0.85, 0); o.fillRect(0, 0, 256, 256);
    },
  });
}

export function pavers() {
  return set({
    size: 256,
    paint(m, o, b) {
      const rnd = mulberry32(41);
      m.fillStyle = '#8f877a'; m.fillRect(0, 0, 256, 256);
      b.fillStyle = gray(0.1); b.fillRect(0, 0, 256, 256);
      for (let y = 0; y < 256; y += 32) {
        const off = (y / 32) % 2 ? 16 : 0;
        for (let x = -32; x < 256; x += 32) {
          const v = 0.85 + rnd() * 0.2;
          m.fillStyle = `rgb(${215 * v},${204 * v},${186 * v})`;
          m.fillRect(x + off + 1.5, y + 1.5, 29, 29);
          b.fillStyle = gray(1); b.fillRect(x + off + 1.5, y + 1.5, 29, 29);
        }
      }
      noise(m, 256, 256, 0.08, 42, 1);
      o.fillStyle = orm(0.75, 0); o.fillRect(0, 0, 256, 256);
    },
  });
}

export function grass() {
  return set({
    size: 256,
    paint(m, o, b) {
      const rnd = mulberry32(51);
      m.fillStyle = '#6c8f4a'; m.fillRect(0, 0, 256, 256);
      noise(m, 256, 256, 0.25, 52, 3);
      for (let i = 0; i < 2600; i++) {
        const v = rnd();
        m.fillStyle = v < 0.5 ? 'rgba(150,185,95,0.5)' : 'rgba(55,85,35,0.5)';
        m.fillRect(rnd() * 256, rnd() * 256, 1, 2 + rnd() * 3);
      }
      o.fillStyle = orm(0.95, 0); o.fillRect(0, 0, 256, 256);
      b.drawImage(m.canvas, 0, 0);
    },
  });
}

export function concrete() {
  return set({
    size: 256,
    paint(m, o, b) {
      m.fillStyle = '#c4c3bf'; m.fillRect(0, 0, 256, 256);
      noise(m, 256, 256, 0.14, 61, 2);
      m.fillStyle = 'rgba(80,80,80,0.25)';
      for (let i = 0; i <= 256; i += 128) { m.fillRect(i - 1, 0, 2, 256); m.fillRect(0, i - 1, 256, 2); }
      const rnd = mulberry32(62);
      for (let i = 0; i < 12; i++) { m.fillStyle = 'rgba(60,60,60,0.5)'; m.beginPath(); m.arc(rnd() * 256, rnd() * 256, 1.5, 0, 7); m.fill(); }
      o.fillStyle = orm(0.9, 0); o.fillRect(0, 0, 256, 256);
      b.drawImage(m.canvas, 0, 0);
    },
  });
}

export function roofGravel() {
  return set({
    size: 256,
    paint(m, o, b) {
      m.fillStyle = '#9b9890'; m.fillRect(0, 0, 256, 256);
      noise(m, 256, 256, 0.35, 71, 0.3);
      o.fillStyle = orm(0.97, 0); o.fillRect(0, 0, 256, 256);
      b.drawImage(m.canvas, 0, 0);
    },
  });
}

export function corrugated() {
  return set({
    size: 128,
    paint(m, o, b) {
      for (let x = 0; x < 128; x += 8) {
        const grd = m.createLinearGradient(x, 0, x + 8, 0);
        grd.addColorStop(0, '#b9b9b9'); grd.addColorStop(0.5, '#ffffff'); grd.addColorStop(1, '#a9a9a9');
        m.fillStyle = grd; m.fillRect(x, 0, 8, 128);
        const bg = b.createLinearGradient(x, 0, x + 8, 0);
        bg.addColorStop(0, gray(0)); bg.addColorStop(0.5, gray(1)); bg.addColorStop(1, gray(0));
        b.fillStyle = bg; b.fillRect(x, 0, 8, 128);
      }
      const rnd = mulberry32(81);
      for (let i = 0; i < 10; i++) { m.fillStyle = 'rgba(120,60,30,0.25)'; m.beginPath(); m.arc(rnd() * 128, rnd() * 128, 2 + rnd() * 6, 0, 7); m.fill(); }
      noise(m, 128, 128, 0.08, 82, 1);
      o.fillStyle = orm(0.55, 0.35); o.fillRect(0, 0, 128, 128);
    },
  });
}

export function brushedMetal() {
  return set({
    size: 128,
    paint(m, o, b) {
      m.fillStyle = '#e6e8ea'; m.fillRect(0, 0, 128, 128);
      const rnd = mulberry32(91);
      for (let y = 0; y < 128; y++) { m.fillStyle = `rgba(${rnd() < 0.5 ? '255,255,255' : '120,120,125'},0.12)`; m.fillRect(0, y, 128, 1); }
      for (let y = 0; y < 128; y += 32) { m.fillStyle = 'rgba(90,90,95,0.5)'; m.fillRect(0, y, 128, 1.5); }
      o.fillStyle = orm(0.32, 0.65); o.fillRect(0, 0, 128, 128);
      b.fillStyle = gray(1); b.fillRect(0, 0, 128, 128);
      b.fillStyle = gray(0.3); for (let y = 0; y < 128; y += 32) b.fillRect(0, y, 128, 2);
    },
  });
}

// Soft round sprite for particles.
export function softDot() {
  const [c, g] = canvas(64);
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.35, 'rgba(255,255,255,0.75)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  return t;
}

// Puffy smoke sprite.
export function smokePuff() {
  const [c, g] = canvas(64);
  const rnd = mulberry32(101);
  for (let i = 0; i < 14; i++) {
    const x = 20 + rnd() * 24, y = 20 + rnd() * 24, r = 8 + rnd() * 14;
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, 'rgba(255,255,255,0.35)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
  }
  return new THREE.CanvasTexture(c);
}

// Vertical fade for light beams (opaque at the bottom).
export function beamFade() {
  const [c, g] = canvas(4, 128);
  const grd = g.createLinearGradient(0, 0, 0, 128);
  grd.addColorStop(0, 'rgba(255,255,255,0)');
  grd.addColorStop(0.6, 'rgba(255,255,255,0.35)');
  grd.addColorStop(1, 'rgba(255,255,255,1)');
  g.fillStyle = grd; g.fillRect(0, 0, 4, 128);
  return new THREE.CanvasTexture(c);
}

// Standard PBR material from a texture set.
export function pbr(setObj, opts = {}) {
  return new THREE.MeshStandardMaterial({
    map: setObj.map,
    roughnessMap: setObj.orm,
    metalnessMap: setObj.orm,
    roughness: 1,
    metalness: 1,
    bumpMap: setObj.bump,
    bumpScale: opts.bumpScale ?? 1.2,
    vertexColors: opts.vertexColors ?? false,
    color: opts.color ?? 0xffffff,
    envMapIntensity: opts.env ?? 1,
  });
}
