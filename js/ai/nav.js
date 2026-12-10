import { OVERHEAD_Y } from '../core/collision.js';

// Uniform walkability grid over the map with A* path finding (8-neighbour, no corner cutting).
export class NavGrid {
  constructor(world, cellSize = 4, inflate = 4) {
    const B = world.bounds;
    this.cs = cellSize;
    this.ox = B.minX;
    this.oz = B.minZ;
    this.w = Math.ceil((B.maxX - B.minX) / cellSize);
    this.h = Math.ceil((B.maxZ - B.minZ) / cellSize);
    const n = this.w * this.h;
    this.blocked = new Uint8Array(n);

    for (const b of world.boxes) {
      if (b.minY > OVERHEAD_Y) continue;
      const ix0 = Math.max(0, Math.floor((b.minX - inflate - this.ox) / cellSize));
      const ix1 = Math.min(this.w - 1, Math.floor((b.maxX + inflate - this.ox) / cellSize));
      const iz0 = Math.max(0, Math.floor((b.minZ - inflate - this.oz) / cellSize));
      const iz1 = Math.min(this.h - 1, Math.floor((b.maxZ + inflate - this.oz) / cellSize));
      for (let iz = iz0; iz <= iz1; iz++) {
        const cz = this.oz + (iz + 0.5) * cellSize;
        if (cz < b.minZ - inflate || cz > b.maxZ + inflate) continue;
        for (let ix = ix0; ix <= ix1; ix++) {
          const cx = this.ox + (ix + 0.5) * cellSize;
          if (cx < b.minX - inflate || cx > b.maxX + inflate) continue;
          this.blocked[iz * this.w + ix] = 1;
        }
      }
    }
    // Border cells
    const border = Math.ceil(inflate / cellSize);
    for (let iz = 0; iz < this.h; iz++) {
      for (let ix = 0; ix < this.w; ix++) {
        if (ix < border || iz < border || ix >= this.w - border || iz >= this.h - border) this.blocked[iz * this.w + ix] = 1;
      }
    }

    this.g = new Float32Array(n);
    this.f = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.state = new Uint8Array(n);
    this.heap = new Int32Array(n);
  }

  // Marks free cells that cannot be reached from (x, z) as blocked, so goals never land in pockets.
  removeIslands(x, z) {
    const start = this.nearestFree(x, z);
    if (start < 0) return;
    const seen = new Uint8Array(this.blocked.length);
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop();
      const ix = i % this.w, iz = Math.floor(i / this.w);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = ix + dx, nz = iz + dz;
        if (nx < 0 || nz < 0 || nx >= this.w || nz >= this.h) continue;
        const j = nz * this.w + nx;
        if (seen[j] || this.blocked[j]) continue;
        seen[j] = 1;
        stack.push(j);
      }
    }
    let removed = 0;
    for (let i = 0; i < seen.length; i++) {
      if (!seen[i] && !this.blocked[i]) { this.blocked[i] = 1; removed++; }
    }
    return removed;
  }

  cellOf(x, z) {
    const ix = Math.floor((x - this.ox) / this.cs), iz = Math.floor((z - this.oz) / this.cs);
    if (ix < 0 || iz < 0 || ix >= this.w || iz >= this.h) return -1;
    return iz * this.w + ix;
  }

  cx(i) { return this.ox + ((i % this.w) + 0.5) * this.cs; }
  cz(i) { return this.oz + (Math.floor(i / this.w) + 0.5) * this.cs; }

  walkableAt(x, z) {
    const i = this.cellOf(x, z);
    return i >= 0 && !this.blocked[i];
  }

  nearestFree(x, z) {
    let ix = Math.floor((x - this.ox) / this.cs), iz = Math.floor((z - this.oz) / this.cs);
    ix = Math.max(0, Math.min(this.w - 1, ix));
    iz = Math.max(0, Math.min(this.h - 1, iz));
    if (!this.blocked[iz * this.w + ix]) return iz * this.w + ix;
    for (let r = 1; r < 25; r++) {
      let best = -1, bestD = Infinity;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          const jx = ix + dx, jz = iz + dz;
          if (jx < 0 || jz < 0 || jx >= this.w || jz >= this.h) continue;
          const j = jz * this.w + jx;
          if (this.blocked[j]) continue;
          const d = dx * dx + dz * dz;
          if (d < bestD) { bestD = d; best = j; }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  lineFree(ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    const steps = Math.ceil(len / (this.cs * 0.5));
    for (let s = 0; s <= steps; s++) {
      const t = steps ? s / steps : 0;
      if (!this.walkableAt(ax + dx * t, az + dz * t)) return false;
    }
    return true;
  }

  findPath(sx, sz, tx, tz) {
    const start = this.nearestFree(sx, sz), goal = this.nearestFree(tx, tz);
    if (start < 0 || goal < 0) return null;
    const { w, h, g, f, parent, state, heap, blocked } = this;
    state.fill(0);
    const gx = goal % w, gz = Math.floor(goal / w);
    const heur = (i) => {
      const dx = Math.abs((i % w) - gx), dz = Math.abs(Math.floor(i / w) - gz);
      return dx + dz + (Math.SQRT2 - 2) * Math.min(dx, dz);
    };
    let size = 0;
    const push = (i) => {
      let k = size++;
      heap[k] = i;
      while (k > 0) {
        const p = (k - 1) >> 1;
        if (f[heap[p]] <= f[heap[k]]) break;
        const t = heap[p]; heap[p] = heap[k]; heap[k] = t; k = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      heap[0] = heap[--size];
      let k = 0;
      for (;;) {
        const l = 2 * k + 1, r = l + 1;
        let m = k;
        if (l < size && f[heap[l]] < f[heap[m]]) m = l;
        if (r < size && f[heap[r]] < f[heap[m]]) m = r;
        if (m === k) break;
        const t = heap[m]; heap[m] = heap[k]; heap[k] = t; k = m;
      }
      return top;
    };

    g[start] = 0; f[start] = heur(start); parent[start] = -1; state[start] = 1; push(start);
    let found = false, iterations = 0;
    while (size > 0 && iterations++ < 40000) {
      const cur = pop();
      if (state[cur] === 2) continue;
      if (cur === goal) { found = true; break; }
      state[cur] = 2;
      const cx = cur % w, cz = Math.floor(cur / w);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const nx = cx + dx, nz = cz + dz;
          if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
          const ni = nz * w + nx;
          if (blocked[ni] || state[ni] === 2) continue;
          if (dx && dz && (blocked[cz * w + nx] || blocked[nz * w + cx])) continue;
          const ng = g[cur] + (dx && dz ? Math.SQRT2 : 1);
          if (state[ni] === 1 && ng >= g[ni]) continue;
          g[ni] = ng; f[ni] = ng + heur(ni); parent[ni] = cur; state[ni] = 1;
          push(ni);
        }
      }
    }
    if (!found) return null;

    const cells = [];
    for (let i = goal; i !== -1; i = parent[i]) cells.push(i);
    cells.reverse();
    const pts = cells.map((i) => ({ x: this.cx(i), z: this.cz(i) }));
    pts[pts.length - 1] = { x: tx, z: tz };
    if (!this.walkableAt(tx, tz)) pts[pts.length - 1] = { x: this.cx(goal), z: this.cz(goal) };

    // String pulling: keep only points needed to stay on walkable cells.
    const out = [];
    let ax = sx, az = sz, k = 0;
    while (k < pts.length) {
      let far = k;
      for (let j = pts.length - 1; j > k; j--) {
        if (this.lineFree(ax, az, pts[j].x, pts[j].z)) { far = j; break; }
      }
      out.push(pts[far]);
      ax = pts[far].x; az = pts[far].z;
      k = far + 1;
    }
    return out;
  }
}
