// The one and only interface between a pilot (local player, bot, later network) and its robot.
// A controller fills this once per simulation tick.
//   moveX / moveZ : strafe right / forward in [-1, 1], relative to aim yaw
//   aimYaw        : absolute yaw in radians (0 = facing -Z, positive = turn left)
//   aimPitch      : absolute pitch in radians (positive = up)
//   fire[g]       : weapon group g held
//   selfDestruct  : one-tick pulse; starts (or cancels) the self-destruct countdown
//   jump          : one-tick pulse; high arc jump in the stick direction
export function createCommand() {
  return { moveX: 0, moveZ: 0, aimYaw: 0, aimPitch: 0, fire: [false, false], selfDestruct: false, jump: false };
}

export function aimDirection(yaw, pitch, out) {
  const cp = Math.cos(pitch);
  out.x = -Math.sin(yaw) * cp;
  out.y = Math.sin(pitch);
  out.z = -Math.cos(yaw) * cp;
  return out;
}

export function yawTowards(dx, dz) {
  return Math.atan2(-dx, -dz);
}

export function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
