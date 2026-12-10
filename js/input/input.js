// Touch look sensitivity slider value (-5..+5) -> multiplier. 0 keeps the base speed,
// +2 doubles it, -2 halves it; between -1 and +1 the factor stays 1.
export function lookFactor(v) {
  if (Math.abs(v) < 1) return 1;
  return v > 0 ? v : 1 / -v;
}

// Collects raw device input (touch, mouse, keyboard) into one neutral state
// that the PlayerController turns into Commands.
export class InputManager {
  constructor(settings) {
    this.settings = settings;
    this.enabled = false;
    this.touchMode = false;
    this.lookX = 0;
    this.lookY = 0;
    this.keys = new Set();
    this.mouseFire = [false, false];
    this.touchFire = [false, false];
    this.stickX = 0;
    this.stickY = 0;
    this.jumpPressed = false;
    this.onTouchMode = null;
  }

  setTouchMode(on) {
    if (this.touchMode === on) return;
    this.touchMode = on;
    this.onTouchMode?.(on);
  }

  // dx/dy in CSS pixels (touch) or mouse movement units, already scaled per axis
  addLook(dx, dy) {
    if (!this.enabled) return;
    this.lookX += dx;
    this.lookY += dy;
  }

  consumeLook() {
    const r = { x: this.lookX, y: this.lookY };
    this.lookX = this.lookY = 0;
    return r;
  }

  pressJump() {
    if (this.enabled) this.jumpPressed = true;
  }

  consumeJump() {
    const j = this.jumpPressed;
    this.jumpPressed = false;
    return j;
  }

  move() {
    if (!this.enabled) return { x: 0, z: 0 };
    let x = this.stickX, z = this.stickY;
    const k = this.keys;
    if (k.has('KeyW') || k.has('ArrowUp')) z += 1;
    if (k.has('KeyS') || k.has('ArrowDown')) z -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
    if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
    const l = Math.hypot(x, z);
    if (l > 1) { x /= l; z /= l; }
    return { x, z };
  }

  fire(group) {
    if (!this.enabled) return false;
    return this.mouseFire[group] || this.touchFire[group];
  }

  releaseAll() {
    this.keys.clear();
    this.mouseFire[0] = this.mouseFire[1] = false;
    this.touchFire[0] = this.touchFire[1] = false;
    this.stickX = this.stickY = 0;
    this.lookX = this.lookY = 0;
    this.jumpPressed = false;
  }
}
