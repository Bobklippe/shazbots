// Touch controls: floating stick on the left, fire buttons on the right.
// Holding a fire button fires; dragging while holding turns the view. Dragging on free
// space on the right side turns the view as well.
const STICK_RADIUS = 58;
const DEAD_ZONE = 0.12;

export function setupTouch(input) {
  const layer = document.getElementById('touch-layer');
  const base = document.getElementById('stick-base');
  const knob = document.getElementById('stick-knob');
  const pointers = new Map(); // pointerId -> { kind, x, y, ox, oy, group }

  const sens = () => input.settings.lookSensitivityTouch;

  function placeStick(x, y) {
    base.style.left = `${x}px`;
    base.style.top = `${y}px`;
  }

  function resetStick() {
    base.classList.remove('active');
    base.style.left = '';
    base.style.top = '';
    knob.style.transform = 'translate(-50%, -50%)';
    input.stickX = input.stickY = 0;
  }

  function updateStick(p, x, y) {
    let dx = x - p.ox, dy = y - p.oy;
    const d = Math.hypot(dx, dy);
    if (d > STICK_RADIUS) { dx *= STICK_RADIUS / d; dy *= STICK_RADIUS / d; }
    knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    let sx = dx / STICK_RADIUS, sy = -dy / STICK_RADIUS;
    const m = Math.hypot(sx, sy);
    if (m < DEAD_ZONE) { sx = sy = 0; }
    else { const k = (m - DEAD_ZONE) / (1 - DEAD_ZONE) / m; sx *= k; sy *= k; }
    input.stickX = sx;
    input.stickY = sy;
  }

  layer.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    input.setTouchMode(true);
    e.preventDefault();
    try { layer.setPointerCapture(e.pointerId); } catch { /* synthetic or already released */ }
    const leftSide = e.clientX < window.innerWidth * 0.42;
    const stickTaken = [...pointers.values()].some((p) => p.kind === 'stick');
    if (leftSide && !stickTaken) {
      const x = Math.max(STICK_RADIUS + 16, e.clientX), y = Math.min(window.innerHeight - STICK_RADIUS - 16, Math.max(STICK_RADIUS + 16, e.clientY));
      pointers.set(e.pointerId, { kind: 'stick', ox: x, oy: y });
      placeStick(x, y);
      base.classList.add('active');
      updateStick(pointers.get(e.pointerId), e.clientX, e.clientY);
    } else {
      pointers.set(e.pointerId, { kind: 'look', x: e.clientX, y: e.clientY });
    }
  });

  for (const btn of document.querySelectorAll('.fire-btn')) {
    const group = Number(btn.dataset.group);
    btn.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      input.setTouchMode(true);
      e.preventDefault();
      e.stopPropagation();
      try { btn.setPointerCapture(e.pointerId); } catch { /* synthetic or already released */ }
      pointers.set(e.pointerId, { kind: 'fire', group, x: e.clientX, y: e.clientY });
      input.touchFire[group] = true;
      btn.classList.add('pressed');
    });
    btn.addEventListener('pointermove', onMove);
    btn.addEventListener('pointerup', onUp);
    btn.addEventListener('pointercancel', onUp);
  }

  function onMove(e) {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    e.preventDefault();
    if (p.kind === 'stick') {
      updateStick(p, e.clientX, e.clientY);
    } else {
      input.addLook(e.clientX - p.x, e.clientY - p.y, sens());
      p.x = e.clientX;
      p.y = e.clientY;
    }
  }

  function onUp(e) {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    pointers.delete(e.pointerId);
    if (p.kind === 'stick') resetStick();
    if (p.kind === 'fire') {
      const still = [...pointers.values()].some((q) => q.kind === 'fire' && q.group === p.group);
      if (!still) {
        input.touchFire[p.group] = false;
        document.querySelector(`.fire-btn[data-group="${p.group}"]`)?.classList.remove('pressed');
      }
    }
  }

  layer.addEventListener('pointermove', onMove);
  layer.addEventListener('pointerup', onUp);
  layer.addEventListener('pointercancel', onUp);

  // Reset everything when the UI hides the controls (menus, robot selection)
  return {
    reset() {
      pointers.clear();
      resetStick();
      for (const b of document.querySelectorAll('.fire-btn')) b.classList.remove('pressed');
      input.touchFire[0] = input.touchFire[1] = false;
    },
  };
}
