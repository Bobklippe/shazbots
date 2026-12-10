// Almost exactly vertical (89°); exactly 90° would make the camera orientation undefined.
export const MAX_PITCH = 1.553;

// Local human pilot: turns device input into the same Command bots produce.
export class PlayerController {
  constructor(input) {
    this.input = input;
    this.aimYaw = 0;
    this.aimPitch = 0;
    this.selfDestructPulse = false;
  }

  onSpawn(mech) {
    this.aimYaw = mech.yaw;
    this.aimPitch = 0;
    this.input.consumeLook();
  }

  // Called every rendered frame so the camera reacts without waiting for the next tick.
  frame() {
    const d = this.input.consumeLook();
    this.aimYaw -= d.x;
    this.aimPitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, this.aimPitch - d.y));
  }

  requestSelfDestruct() {
    this.selfDestructPulse = true;
  }

  update(pilot) {
    if (pilot.state !== 'alive') return;
    const cmd = pilot.cmd;
    const mv = this.input.move();
    cmd.moveX = mv.x;
    cmd.moveZ = mv.z;
    cmd.aimYaw = this.aimYaw;
    cmd.aimPitch = this.aimPitch;
    cmd.fire[0] = this.input.fire(0);
    cmd.fire[1] = this.input.fire(1);
    if (this.input.consumeJump()) cmd.jump = true;
    if (this.selfDestructPulse) {
      cmd.selfDestruct = true;
      this.selfDestructPulse = false;
    }
  }
}
