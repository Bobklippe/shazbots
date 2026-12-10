// Makes every <input type="range"> draggable with touch and mouse: press on the track or the
// thumb, drag left/right, release. Needed because the page disables browser touch gestures
// (touch-action: none), which keeps native range inputs on phones from following the finger.
// Fires the normal 'input' and 'change' events, so existing listeners keep working.
const THUMB = 22; // approximate thumb width in CSS px

export function enhanceSliders(root = document) {
  for (const el of root.querySelectorAll('input[type=range]')) enhance(el);
}

function enhance(el) {
  if (el.dataset.drag) return;
  el.dataset.drag = '1';
  let active = null;

  const setFromX = (clientX) => {
    const r = el.getBoundingClientRect();
    const min = Number(el.min || 0), max = Number(el.max || 100), step = Number(el.step) || 1;
    const t = Math.max(0, Math.min(1, (clientX - r.left - THUMB / 2) / Math.max(1, r.width - THUMB)));
    let v = min + t * (max - min);
    v = Math.round((v - min) / step) * step + min;
    v = Math.max(min, Math.min(max, Number(v.toFixed(4))));
    if (Number(el.value) !== v) {
      el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  };

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    active = e.pointerId;
    try { el.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    el.classList.add('dragging');
    setFromX(e.clientX);
  });
  el.addEventListener('pointermove', (e) => {
    if (e.pointerId !== active) return;
    e.preventDefault();
    setFromX(e.clientX);
  });
  const end = (e) => {
    if (e.pointerId !== active) return;
    active = null;
    el.classList.remove('dragging');
    el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  // Native mouse/touch handling would fight with ours
  el.addEventListener('mousedown', (e) => e.preventDefault());
  el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });
}
