// Touch controls: stick on the left, weapon wheel on the right.
// The wheel centre fires all weapons, the ring segments fire single weapon groups. Holding fires;
// dragging while holding turns the view. Dragging on free space on the right turns the view too.
// The stick rests at its layout position; touching elsewhere on the left side moves it there.
// The jump button jumps on touch; dragging from it turns the view like free space does.
import { CONFIG } from '../config.js';
import { lookFactor } from './input.js';

const DEAD_ZONE = 0.12;
const WHEEL_CENTER = 0.56; // inner radius of the ring, as fraction of the wheel radius

export function setupTouch(input) {
  const layer = document.getElementById('touch-layer');
  const base = document.getElementById('stick-base');
  const knob = document.getElementById('stick-knob');
  const wheel = document.getElementById('wheel');
  const jump = document.getElementById('jump-btn');
  const parts = {
    all: document.getElementById('wheel-center'),
    0: document.getElementById('wheel-seg-0'),
    1: document.getElementById('wheel-seg-1'),
  };
  const pointers = new Map(); // pointerId -> { kind, x, y, ox, oy, travel, part, groups }

  const sensX = () => CONFIG.lookSensitivityTouch * lookFactor(input.settings.touchLookX);
  const sensY = () => CONFIG.lookSensitivityTouch * lookFactor(input.settings.touchLookY);
  const editing = () => document.body.classList.contains('editing');
  const capture = (el, id) => { try { el.setPointerCapture(id); } catch { /* synthetic or already released */ } };

  function resetStick() {
    base.classList.remove('active');
    base.style.transform = '';
    knob.style.transform = 'translate(-50%, -50%)';
    input.stickX = input.stickY = 0;
  }

  function updateStick(p, x, y) {
    let dx = x - p.ox, dy = y - p.oy;
    const d = Math.hypot(dx, dy);
    if (d > p.travel) { dx *= p.travel / d; dy *= p.travel / d; }
    knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    let sx = dx / p.travel, sy = -dy / p.travel;
    const m = Math.hypot(sx, sy);
    if (m < DEAD_ZONE) { sx = sy = 0; }
    else { const k = (m - DEAD_ZONE) / (1 - DEAD_ZONE) / m; sx *= k; sy *= k; }
    input.stickX = sx;
    input.stickY = sy;
  }

  function syncFire() {
    const held = { all: false, 0: false, 1: false };
    input.touchFire[0] = input.touchFire[1] = false;
    for (const p of pointers.values()) {
      if (p.kind !== 'fire') continue;
      held[p.part] = true;
      for (const g of p.groups) input.touchFire[g] = true;
    }
    for (const [k, el] of Object.entries(parts)) el.classList.toggle('pressed', held[k]);
  }

  layer.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || editing()) return;
    input.setTouchMode(true);
    e.preventDefault();
    capture(layer, e.pointerId);
    const leftSide = e.clientX < window.innerWidth * 0.45;
    const stickTaken = [...pointers.values()].some((p) => p.kind === 'stick');
    if (leftSide && !stickTaken) {
      const r = base.getBoundingClientRect();
      const rad = r.width / 2, cx = r.left + rad, cy = r.top + rad;
      let ox = cx, oy = cy;
      if (Math.hypot(e.clientX - cx, e.clientY - cy) > rad * 1.5) {
        // Floating: move the stick under the finger (kept on screen)
        ox = Math.min(window.innerWidth - rad, Math.max(rad, e.clientX));
        oy = Math.min(window.innerHeight - rad, Math.max(rad, e.clientY));
        base.style.transform = `translate(${ox - cx}px, ${oy - cy}px)`;
      }
      const p = { kind: 'stick', ox, oy, travel: rad * 0.75 };
      pointers.set(e.pointerId, p);
      base.classList.add('active');
      updateStick(p, e.clientX, e.clientY);
    } else {
      pointers.set(e.pointerId, { kind: 'look', x: e.clientX, y: e.clientY });
    }
  });

  wheel.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || editing()) return;
    input.setTouchMode(true);
    e.preventDefault();
    e.stopPropagation();
    capture(wheel, e.pointerId);
    const r = wheel.getBoundingClientRect();
    const rad = r.width / 2;
    const dx = e.clientX - (r.left + rad), dy = e.clientY - (r.top + rad);
    // bottom ring segment (134°–226° from the top, clockwise) toggles the target lock
    const ang = (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
    if (Math.hypot(dx, dy) >= rad * WHEEL_CENTER && ang > 130 && ang < 230) {
      window.dispatchEvent(new Event('shazbots:lock'));
      pointers.set(e.pointerId, { kind: 'look', x: e.clientX, y: e.clientY });
      return;
    }
    let part, groups;
    if (Math.hypot(dx, dy) < rad * WHEEL_CENTER) { part = 'all'; groups = [0, 1]; }
    else { part = dx < 0 ? 0 : 1; groups = [part]; }
    pointers.set(e.pointerId, { kind: 'fire', part, groups, x: e.clientX, y: e.clientY });
    syncFire();
  });

  function onMove(e) {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    e.preventDefault();
    if (p.kind === 'stick') {
      updateStick(p, e.clientX, e.clientY);
    } else {
      input.addLook((e.clientX - p.x) * sensX(), (e.clientY - p.y) * sensY());
      p.x = e.clientX;
      p.y = e.clientY;
    }
  }

  function onUp(e) {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    pointers.delete(e.pointerId);
    if (p.kind === 'stick') resetStick();
    if (p.kind === 'fire') syncFire();
    if (p.jump) jump.classList.remove('pressed');
  }

  jump.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' || editing()) return;
    input.setTouchMode(true);
    e.preventDefault();
    e.stopPropagation();
    capture(jump, e.pointerId);
    input.pressJump();
    jump.classList.add('pressed');
    pointers.set(e.pointerId, { kind: 'look', jump: true, x: e.clientX, y: e.clientY });
  });

  for (const el of [layer, wheel, jump]) {
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
  }

  return {
    // Release everything when the UI hides the controls (menus, robot selection, editor)
    reset() {
      pointers.clear();
      resetStick();
      syncFire();
      jump.classList.remove('pressed');
    },
  };
}
