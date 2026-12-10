import { CONFIG } from '../config.js';
import { mulberry32, range, pick } from '../core/rng.js';
import { CollisionWorld } from '../core/collision.js';
import { NavGrid } from '../ai/nav.js';

// Daylight city. Layout is generated from a seed and is point-symmetric (x,z) -> (-x,-z),
// so both teams get the same map. Grid: 5x5 blocks of 60 m, streets 20 m wide.
const BLOCK = 60;
const CENTERS = [-160, -80, 0, 80, 160];

const FACADES = [0xe8dcc4, 0xd8d2c8, 0xc98f6f, 0xb9c8d6, 0xf0ece4, 0xd9c49c, 0xa9b4a0, 0xcfb8a8];
const TOWER = [0x8fa6bd, 0x9fb3c4, 0x7d93a8, 0xb4c2cc, 0x6f8799];
const CONTAINERS = [0xc0492f, 0x2f6fa8, 0xd8a531, 0x3f8f5a, 0x8a8f96, 0xe06a2a];

export const CAPTURE_POINTS = [
  { id: 'A', x: -160, z: 0 },
  { id: 'B', x: -80, z: 80 },
  { id: 'C', x: 0, z: 0 },
  { id: 'D', x: 80, z: -80 },
  { id: 'E', x: 160, z: 0 },
];

function generateLayout(seed) {
  const rnd = mulberry32(seed);
  const objs = [];
  const add = (o) => objs.push(o);
  const isPoint = (cx, cz) => CAPTURE_POINTS.some((p) => p.x === cx && p.z === cz);

  const building = (x, z, w, d, h, color, style) => add({ kind: 'building', x, z, w, d, h, color, style });
  const tree = (x, z) => add({ kind: 'tree', x, z, s: range(rnd, 0.85, 1.25) });

  function residentialLot(lx, lz) {
    const r = rnd();
    if (r < 0.55) {
      const h1 = range(rnd, 7, 11), h2 = range(rnd, 7, 11);
      const d1 = range(rnd, 12, 20), d2 = range(rnd, 12, 20);
      building(lx - 6.5, lz + range(rnd, -2, 2), 10, d1, h1, pick(rnd, FACADES), 'house');
      building(lx + 6.5, lz + range(rnd, -2, 2), 10, d2, h2, pick(rnd, FACADES), 'house');
    } else if (r < 0.85) {
      building(lx, lz, range(rnd, 18, 23), range(rnd, 10, 14), range(rnd, 9, 14), pick(rnd, FACADES), 'house');
      tree(lx - 7, lz + 9); tree(lx + 7, lz + 9);
    } else {
      for (let i = 0; i < 4; i++) tree(lx + range(rnd, -9, 9), lz + range(rnd, -9, 9));
    }
  }

  function officeLot(lx, lz) {
    building(lx, lz, range(rnd, 16, 23), range(rnd, 16, 23), range(rnd, 16, 34), pick(rnd, FACADES), 'office');
  }

  function downtownLot(lx, lz) {
    building(lx, lz, range(rnd, 14, 22), range(rnd, 14, 22), range(rnd, 40, 105), pick(rnd, TOWER), 'tower');
  }

  function industrialLot(lx, lz) {
    const r = rnd();
    if (r < 0.35) {
      building(lx, lz, range(rnd, 20, 23), range(rnd, 18, 23), range(rnd, 11, 15), pick(rnd, [0x9aa0a6, 0xb5ad9c, 0x8d9a8a]), 'warehouse');
    } else if (r < 0.65) {
      const tr = range(rnd, 4, 5), th = range(rnd, 9, 14);
      add({ kind: 'tank', x: lx - 6, z: lz - 5, r: tr, h: th, color: 0xd4d6d8 });
      add({ kind: 'tank', x: lx + 6, z: lz + 5, r: tr, h: th * range(rnd, 0.8, 1.1), color: 0xc9cdd1 });
    } else {
      const along = rnd() < 0.5;
      for (let k = -1; k <= 1; k++) {
        const stack = 1 + Math.floor(rnd() * 3);
        for (let s = 0; s < stack; s++) {
          const w = along ? 12 : 2.6, d = along ? 2.6 : 12;
          const x = along ? lx : lx + k * 7, z = along ? lz + k * 7 : lz;
          add({ kind: 'box', style: 'container', x, z, y: s * 2.6, w, d, h: 2.6, color: pick(rnd, CONTAINERS) });
        }
      }
    }
  }

  // Capture point plaza: open centre, symmetric cover around it.
  function plaza(cx, cz) {
    const pairs = (fn) => { fn(1); fn(-1); };
    // Gaps between the cover pieces must stay wide enough for robots (see NavGrid inflate).
    pairs((s) => {
      building(cx + s * 24, cz + s * 24, 10, 10, range(rnd, 8, 10), pick(rnd, FACADES), 'house');
    });
    const hb = range(rnd, 7, 9);
    pairs((s) => building(cx - s * 24, cz + s * 24, 10, 10, hb, pick(rnd, FACADES), 'house'));
    const color = pick(rnd, CONTAINERS);
    pairs((s) => {
      add({ kind: 'box', style: 'container', x: cx, z: cz + s * 12, y: 0, w: 10, d: 2.6, h: 2.6, color });
      add({ kind: 'box', style: 'container', x: cx, z: cz + s * 12, y: 2.6, w: 10, d: 2.6, h: 2.6, color: pick(rnd, CONTAINERS) });
      add({ kind: 'box', style: 'concrete', x: cx + s * 12, z: cz, y: 0, w: 2.6, d: 8, h: 4, color: 0xb8b2a6 });
    });
    pairs((s) => { tree(cx + s * 27, cz - s * 6); tree(cx - s * 6, cz + s * 27); });
  }

  function blockContents(cx, cz) {
    if (isPoint(cx, cz)) return plaza(cx, cz);
    let type;
    if (Math.abs(cz) === 160) type = rnd() < 0.7 ? 'residential' : 'office';
    else if (Math.abs(cx) <= 80 && Math.abs(cz) <= 80) type = 'downtown';
    else { const r = rnd(); type = r < 0.35 ? 'industrial' : r < 0.7 ? 'office' : 'residential'; }

    if (type === 'downtown' && rnd() < 0.3) {
      building(cx, cz, 42, 42, range(rnd, 65, 110), pick(rnd, TOWER), 'tower');
      return;
    }
    for (const ox of [-17.5, 17.5]) {
      for (const oz of [-17.5, 17.5]) {
        const lx = cx + ox, lz = cz + oz;
        if (type === 'residential') residentialLot(lx, lz);
        else if (type === 'office') officeLot(lx, lz);
        else if (type === 'downtown') rnd() < 0.2 ? officeLot(lx, lz) : downtownLot(lx, lz);
        else industrialLot(lx, lz);
      }
    }
  }

  const mirror = (o) => ({ ...o, x: -o.x, z: -o.z });

  for (const cz of CENTERS) {
    for (const cx of CENTERS) {
      add({ kind: 'plinth', x: cx, z: cz, w: BLOCK + 4, d: BLOCK + 4, style: isPoint(cx, cz) ? 'plaza' : 'sidewalk' });
      const source = cz < 0 || (cz === 0 && cx < 0);
      if (!source && !(cx === 0 && cz === 0)) continue;
      const start = objs.length;
      blockContents(cx, cz);
      if (cx === 0 && cz === 0) continue; // centre plaza is symmetric by construction
      const created = objs.slice(start);
      for (const o of created) add(mirror(o));
    }
  }

  // Two elevated highways along Z over the streets at x = ±40. Robots walk underneath.
  for (const hx of [-40, 40]) {
    add({ kind: 'deck', style: 'road', x: hx, z: 0, w: 14, d: 480, y: 21, h: 1.6, color: 0xa7a9ac });
    for (const s of [-1, 1]) add({ kind: 'deck', style: 'rail', x: hx + s * 6.7, z: 0, w: 0.6, d: 480, y: 22.6, h: 1.1, color: 0xcfd1d3 });
    for (const pz of CENTERS) add({ kind: 'box', style: 'pillar', x: hx, z: pz, y: 0, w: 3, d: 3, h: 21, color: 0x9c9fa3 });
  }

  // Trees along the spawn boulevards
  for (const sz of [-1, 1]) {
    for (let x = -190; x <= 190; x += 19) {
      if (Math.abs(x) > 70) { tree(x, sz * 232); }
    }
  }

  // Perimeter skyline (outside the playable bounds, also stops shots).
  const prnd = mulberry32(seed + 7);
  const ring = [];
  for (let t = -250; t <= 250; t += 26) {
    ring.push([t, -262], [t, 262], [-232, t], [232, t]);
  }
  for (const [x, z] of ring) {
    add({ kind: 'building', x, z, w: 24, d: 24, h: range(prnd, 25, 85), color: pick(prnd, prnd() < 0.5 ? TOWER : FACADES), style: 'office' });
  }

  return objs;
}

// Builds simulation data (collision + navigation) from the layout.
export function createCityMap(seed = CONFIG.mapSeed) {
  const objects = generateLayout(seed);
  const bounds = { minX: -208, maxX: 208, minZ: -240, maxZ: 240 };
  const world = new CollisionWorld(bounds);
  for (const o of objects) {
    switch (o.kind) {
      case 'building':
        world.addBox(o.x - o.w / 2, 0, o.z - o.d / 2, o.x + o.w / 2, o.h, o.z + o.d / 2);
        break;
      case 'box':
      case 'deck':
        world.addBox(o.x - o.w / 2, o.y, o.z - o.d / 2, o.x + o.w / 2, o.y + o.h, o.z + o.d / 2);
        break;
      case 'tank': {
        const r = o.r * 0.9;
        world.addBox(o.x - r, 0, o.z - r, o.x + r, o.h, o.z + r);
        break;
      }
    }
  }
  const spawns = [
    { x: 0, z: -222, yaw: Math.PI, width: 150 },
    { x: 0, z: 222, yaw: 0, width: 150 },
  ];
  const nav = new NavGrid(world, 4, 4);
  nav.removeIslands(spawns[0].x, spawns[0].z);
  return {
    name: 'Stadt',
    objects,
    bounds,
    world,
    nav,
    spawns,
    capturePoints: CAPTURE_POINTS.map((p) => ({ ...p, radius: 22 })),
  };
}
