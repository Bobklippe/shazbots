// Mouse + keyboard for Windows. Mouse look uses pointer lock.
export function setupDesktop(input, canvas, { onUnlock, onSelfDestruct, canLock }) {
  const locked = () => document.pointerLockElement === canvas;

  canvas.addEventListener('mousedown', (e) => {
    if (input.touchMode) return;
    if (!locked()) {
      if (canLock()) canvas.requestPointerLock?.()?.catch?.(() => {});
      return;
    }
    if (e.button === 0) input.mouseFire[0] = true;
    if (e.button === 2) input.mouseFire[1] = true;
  });

  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) input.mouseFire[0] = false;
    if (e.button === 2) input.mouseFire[1] = false;
  });

  document.addEventListener('mousemove', (e) => {
    if (!locked()) return;
    const s = input.settings.lookSensitivityMouse;
    input.addLook(e.movementX * s, e.movementY * s);
  });

  document.addEventListener('pointerlockchange', () => {
    if (!locked()) {
      input.releaseAll();
      onUnlock();
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Tab') e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'KeyK' && locked()) onSelfDestruct();
    if (e.code === 'Space' && locked()) input.pressJump();
    if (e.code === 'KeyF' && locked()) window.dispatchEvent(new Event('shazbots:lock'));
    input.keys.add(e.code);
  });
  window.addEventListener('keyup', (e) => input.keys.delete(e.code));
  window.addEventListener('blur', () => input.releaseAll());
  window.addEventListener('contextmenu', (e) => e.preventDefault());

  // Any real mouse usage switches back from touch mode
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') input.setTouchMode(false);
  }, { capture: true });

  return { locked, unlock: () => document.exitPointerLock?.() };
}
