// Small deterministic PRNG so the map layout is identical on every client.
export function mulberry32(seed) {
  let s = seed | 0;
  return function () {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function range(rnd, a, b) {
  return a + (b - a) * rnd();
}

export function pick(rnd, arr) {
  return arr[Math.floor(rnd() * arr.length)];
}
