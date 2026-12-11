import * as THREE from 'three';

// Small saucer drone (about the size of a robot head): polished hull, glass dome with a glowing
// core in team colour, a ring of running lights and a short laser emitter underneath.
const hullMat = new THREE.MeshStandardMaterial({ color: 0xd9dee4, metalness: 0.75, roughness: 0.28 });
const darkMat = new THREE.MeshStandardMaterial({ color: 0x2a2f36, metalness: 0.6, roughness: 0.45 });
const glassMat = new THREE.MeshStandardMaterial({ color: 0x9fd8ff, metalness: 0.1, roughness: 0.05, transparent: true, opacity: 0.55 });
const laserMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 3, 1.1), toneMapped: false });

export function buildDroneModel(teamColor) {
  const root = new THREE.Group();   // position + heading
  const body = new THREE.Group();   // tilt (banking / pitching)
  root.add(body);

  // Saucer: lathe profile (radius, height), ~2 m across
  const prof = [[0, -0.32], [0.55, -0.3], [0.95, -0.12], [1.05, 0], [0.95, 0.1], [0.6, 0.2], [0, 0.22]].map(([x, y]) => new THREE.Vector2(x, y));
  const hull = new THREE.Mesh(new THREE.LatheGeometry(prof, 28), hullMat);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.02, 0.06, 8, 36).rotateX(Math.PI / 2), darkMat);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.45, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), glassMat);
  dome.position.y = 0.18;
  const coreMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(teamColor).multiplyScalar(2.2), toneMapped: false });
  const core = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 8), coreMat);
  core.position.y = 0.3;
  // Running lights around the rim (spin as a group)
  const lights = new THREE.Group();
  const lightGeo = new THREE.SphereGeometry(0.07, 6, 4);
  const lightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(teamColor).multiplyScalar(2.5), toneMapped: false });
  for (let i = 0; i < 8; i++) {
    const l = new THREE.Mesh(lightGeo, lightMat);
    const a = (i / 8) * Math.PI * 2;
    l.position.set(Math.cos(a) * 1.04, 0, Math.sin(a) * 1.04);
    lights.add(l);
  }
  // Emitter underneath, pointing forward (-z)
  const gun = new THREE.Group();
  gun.position.set(0, -0.3, -0.25);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.6, 8).rotateX(Math.PI / 2), darkMat);
  barrel.position.z = -0.25;
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 6), laserMat);
  tip.position.z = -0.56;
  gun.add(barrel, tip);
  body.add(hull, rim, dome, core, lights, gun);
  for (const m of [hull, rim, barrel]) m.castShadow = true;
  return { root, body, lights, gun, tip };
}

const _anchor = new THREE.Vector3();
const _target = new THREE.Vector3();
const _acc = new THREE.Vector3();

// Animated follower: drifts around its anchor at the robot's shoulder, lags behind on fast moves
// and tilts into acceleration (forward when speeding up, back when braking, sideways in curves).
export class DroneVisual {
  constructor(mech, teamColor) {
    this.mech = mech;
    this.m = buildDroneModel(teamColor);
    this.m.root.scale.setScalar(mech.scale);
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.accS = new THREE.Vector3();
    this.seed = Math.random() * 100;
    this.heading = mech.yaw;
    this.flashT = 0;
    this.placed = false;
  }

  get root() { return this.m.root; }

  // Current gun tip in world space (for muzzle flashes)
  tipWorld(out) {
    return this.m.tip.getWorldPosition(out);
  }

  update(dt, mechPos, yaw, time, targetPos) {
    const s = this.mech.scale, t = time + this.seed;
    // Anchor beside the head (same as the simulation) plus a slow wandering orbit
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    const ox = 3.4 + Math.sin(t * 0.37) * 1.6 + Math.sin(t * 0.91) * 0.6;
    const oy = 11.2 + Math.sin(t * 0.73) * 0.7 + Math.sin(t * 1.9) * 0.2;
    const oz = 0.6 + Math.cos(t * 0.29) * 2.2 + Math.sin(t * 1.3) * 0.5;
    // now and then it swings round the head to the other side
    const swing = Math.sin(t * 0.11) > 0.82 ? -1 : 1;
    const sx = ox * (swing > 0 ? 1 : -0.8);
    _anchor.set(mechPos.x + (sx * c + oz * sn) * s, mechPos.y + oy * s, mechPos.z + (-sx * sn + oz * c) * s);
    if (!this.placed) { this.pos.copy(_anchor); this.placed = true; }

    // Spring follow (slightly under-damped so it overshoots a little)
    const k = 14, d = 6.5;
    _acc.subVectors(_anchor, this.pos).multiplyScalar(k).addScaledVector(this.vel, -d);
    this.vel.addScaledVector(_acc, dt);
    this.pos.addScaledVector(this.vel, dt);
    this.accS.lerp(_acc, 1 - Math.exp(-6 * dt));

    // Heading: towards the current target, otherwise where the robot looks
    let want = yaw;
    if (targetPos) want = Math.atan2(-(targetPos.x - this.pos.x), -(targetPos.z - this.pos.z));
    let dh = (want - this.heading) % (Math.PI * 2);
    if (dh > Math.PI) dh -= Math.PI * 2;
    if (dh < -Math.PI) dh += Math.PI * 2;
    this.heading += dh * (1 - Math.exp(-8 * dt));

    // Tilt into acceleration in the drone's own frame
    const fx = -Math.sin(this.heading), fz = -Math.cos(this.heading);
    const aF = (this.accS.x * fx + this.accS.z * fz) / s;
    const aS = (this.accS.x * -fz + this.accS.z * fx) / s;
    const m = this.m;
    m.root.position.copy(this.pos);
    m.root.rotation.y = this.heading;
    m.body.rotation.x = THREE.MathUtils.clamp(-aF * 0.03, -0.5, 0.5) + Math.sin(t * 1.7) * 0.04;
    m.body.rotation.z = THREE.MathUtils.clamp(-aS * 0.03, -0.55, 0.55) + Math.sin(t * 1.3) * 0.05;
    m.lights.rotation.y += dt * 2.2;
    // gun aims at the target's height
    if (targetPos) {
      _target.subVectors(targetPos, this.pos);
      m.gun.rotation.x = THREE.MathUtils.clamp(Math.atan2(_target.y, Math.hypot(_target.x, _target.z)), -0.9, 0.6);
    } else m.gun.rotation.x *= 1 - Math.min(1, dt * 4);
    this.flashT = Math.max(0, this.flashT - dt);
    m.tip.scale.setScalar(1 + this.flashT * 18);
  }
}
