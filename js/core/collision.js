// Axis-aligned box world used for movement, line of sight and projectiles.
// Boxes whose bottom is above OVERHEAD_Y (e.g. bridge decks) do not block walking.
export const OVERHEAD_Y = 4;

// Height a robot can step onto without jumping.
export const STEP = 0.6;

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function circleHitsRect(x, z, r, b) {
  const dx = x - clamp(x, b.minX, b.maxX), dz = z - clamp(z, b.minZ, b.maxZ);
  return dx * dx + dz * dz < r * r;
}

// Slab test of segment o -> o + d against box b. Returns fraction t of first hit or Infinity.
export function segmentBox(ox, oy, oz, dx, dy, dz, b, tMax = 1) {
  let t0 = 0, t1 = tMax;
  if (Math.abs(dx) < 1e-9) {
    if (ox < b.minX || ox > b.maxX) return Infinity;
  } else {
    const inv = 1 / dx;
    let ta = (b.minX - ox) * inv, tb = (b.maxX - ox) * inv;
    if (ta > tb) { const s = ta; ta = tb; tb = s; }
    if (ta > t0) t0 = ta;
    if (tb < t1) t1 = tb;
    if (t0 > t1) return Infinity;
  }
  if (Math.abs(dy) < 1e-9) {
    if (oy < b.minY || oy > b.maxY) return Infinity;
  } else {
    const inv = 1 / dy;
    let ta = (b.minY - oy) * inv, tb = (b.maxY - oy) * inv;
    if (ta > tb) { const s = ta; ta = tb; tb = s; }
    if (ta > t0) t0 = ta;
    if (tb < t1) t1 = tb;
    if (t0 > t1) return Infinity;
  }
  if (Math.abs(dz) < 1e-9) {
    if (oz < b.minZ || oz > b.maxZ) return Infinity;
  } else {
    const inv = 1 / dz;
    let ta = (b.minZ - oz) * inv, tb = (b.maxZ - oz) * inv;
    if (ta > tb) { const s = ta; ta = tb; tb = s; }
    if (ta > t0) t0 = ta;
    if (tb < t1) t1 = tb;
    if (t0 > t1) return Infinity;
  }
  return t0;
}

export class CollisionWorld {
  constructor(bounds) {
    this.bounds = bounds; // { minX, maxX, minZ, maxZ }
    this.boxes = [];
  }

  addBox(minX, minY, minZ, maxX, maxY, maxZ) {
    const b = { minX, minY, minZ, maxX, maxY, maxZ };
    this.boxes.push(b);
    return b;
  }

  // First hit of segment o -> o + d against boxes and the ground plane (y = 0).
  // Returns fraction t in [0, 1] or Infinity.
  raySegment(ox, oy, oz, dx, dy, dz) {
    let best = Infinity;
    if (dy < 0 && oy + dy < 0) best = oy / -dy;
    const x0 = Math.min(ox, ox + dx), x1 = Math.max(ox, ox + dx);
    const y0 = Math.min(oy, oy + dy), y1 = Math.max(oy, oy + dy);
    const z0 = Math.min(oz, oz + dz), z1 = Math.max(oz, oz + dz);
    const boxes = this.boxes;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (b.maxX < x0 || b.minX > x1 || b.maxZ < z0 || b.minZ > z1 || b.maxY < y0 || b.minY > y1) continue;
      const t = segmentBox(ox, oy, oz, dx, dy, dz, b, best < 1 ? best : 1);
      if (t < best) best = t;
    }
    return best <= 1 ? best : Infinity;
  }

  blocked(ax, ay, az, bx, by, bz) {
    return this.raySegment(ax, ay, az, bx - ax, by - ay, bz - az) < 1;
  }

  // Highest surface below the feet (box tops at most STEP above them, else the ground).
  groundHeight(x, z, r, feetY) {
    let best = 0;
    for (const b of this.boxes) {
      if (b.maxY > feetY + STEP || b.maxY <= best) continue;
      if (circleHitsRect(x, z, r, b)) best = b.maxY;
    }
    return best;
  }

  // Lowest box bottom above the head (Infinity if open sky).
  ceilingHeight(x, z, r, headY) {
    let best = Infinity;
    for (const b of this.boxes) {
      if (b.minY < headY - 0.05 || b.minY >= best) continue;
      if (circleHitsRect(x, z, r, b)) best = b.minY;
    }
    return best;
  }

  // Pushes a vertical cylinder (feet at pos.y, given height) sideways out of the boxes it
  // overlaps vertically and keeps it in bounds. Boxes below the feet or above the head are ignored.
  resolveCircle(pos, r, height = 10) {
    const boxes = this.boxes;
    for (let iter = 0; iter < 2; iter++) {
      for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i];
        if (b.maxY <= pos.y + STEP || b.minY >= pos.y + height * 0.9) continue;
        if (pos.x + r < b.minX || pos.x - r > b.maxX || pos.z + r < b.minZ || pos.z - r > b.maxZ) continue;
        const cx = clamp(pos.x, b.minX, b.maxX), cz = clamp(pos.z, b.minZ, b.maxZ);
        const dx = pos.x - cx, dz = pos.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          const push = (r - d) / d;
          pos.x += dx * push;
          pos.z += dz * push;
        } else {
          const l = pos.x - b.minX, rr = b.maxX - pos.x, n = pos.z - b.minZ, f = b.maxZ - pos.z;
          const m = Math.min(l, rr, n, f);
          if (m === l) pos.x = b.minX - r;
          else if (m === rr) pos.x = b.maxX + r;
          else if (m === n) pos.z = b.minZ - r;
          else pos.z = b.maxZ + r;
        }
      }
    }
    const B = this.bounds;
    pos.x = clamp(pos.x, B.minX + r, B.maxX - r);
    pos.z = clamp(pos.z, B.minZ + r, B.maxZ - r);
  }
}
