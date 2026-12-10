// Positions and sizes of the touch controls. Positions are element centres as fractions of the
// viewport, sizes are fractions of the short screen side, so a layout carries over to other screens.
export const LAYOUT_ELEMENTS = {
  stick: { label: 'Bewegung', x: 0.135, y: 0.74, size: 0.34 },
  wheel: { label: 'Waffen', x: 0.875, y: 0.72, size: 0.46 },
  titan: { label: 'Titan', x: 0.715, y: 0.83, size: 0.15 },
  jump: { label: 'Sprung', x: 0.905, y: 0.34, size: 0.19 },
};

export const DEFAULT_OPACITY = 0.85;

export function defaultLayout() {
  const l = {};
  for (const [id, d] of Object.entries(LAYOUT_ELEMENTS)) l[id] = { x: d.x, y: d.y, s: 1 };
  return l;
}

// Merges a stored layout with the defaults (new elements get default values).
export function sanitizeLayout(saved) {
  const l = defaultLayout();
  if (saved && typeof saved === 'object') {
    for (const id of Object.keys(l)) {
      const s = saved[id];
      if (!s) continue;
      if (Number.isFinite(s.x)) l[id].x = Math.min(1, Math.max(0, s.x));
      if (Number.isFinite(s.y)) l[id].y = Math.min(1, Math.max(0, s.y));
      if (Number.isFinite(s.s)) l[id].s = Math.min(2.5, Math.max(0.4, s.s));
    }
  }
  return l;
}

export function elementSize(id, entry) {
  return LAYOUT_ELEMENTS[id].size * Math.min(window.innerWidth, window.innerHeight) * entry.s;
}

export function applyLayout(layout, opacity) {
  const vw = window.innerWidth, vh = window.innerHeight;
  for (const id of Object.keys(LAYOUT_ELEMENTS)) {
    const el = document.querySelector(`[data-layout="${id}"]`);
    if (!el) continue;
    const e = layout[id];
    const d = elementSize(id, e);
    const half = d / 2;
    // Keep the element fully on screen
    const cx = Math.min(vw - half, Math.max(half, e.x * vw));
    const cy = Math.min(vh - half, Math.max(half, e.y * vh));
    el.style.width = el.style.height = `${d}px`;
    el.style.left = `${cx - half}px`;
    el.style.top = `${cy - half}px`;
  }
  document.documentElement.style.setProperty('--touch-opacity', String(opacity));
}
