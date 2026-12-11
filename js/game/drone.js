import * as THREE from 'three';

const _from = new THREE.Vector3();
const _to = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _aim = new THREE.Vector3();

// Simulation side of a drone: picks targets, fires its gun and provides the robot's passive
// bonuses (speed, shield, lifesteal, landing heal). The view draws and animates it separately.
export class Drone {
  constructor(def, level) {
    this.def = def;
    this.level = Math.max(1, Math.min(def.maxLevel, level));
    const has = (id) => def.abilities.find((a) => a.id === id && a.level <= this.level);
    this.gunAbility = has('gun');
    this.speedBonus = has('speed')?.value ?? 0;
    this.shieldAbility = has('shield') ?? null;
    this.lifesteal = has('lifesteal')?.value ?? 0;
    this.slamHeal = !!has('slamHeal');
    // Gun with the level bonus baked into its damage
    const g = def.gun;
    this.gun = { ...g, damage: g.damage * (1 + g.perLevel * (this.level - 1)) };
    this.cooldown = 0;
    this.target = null;
    this.retarget = 0;
  }

  // Simulation anchor: beside the head, slightly behind the right shoulder (model units x scale)
  anchor(mech, out) {
    const s = mech.scale;
    const c = Math.cos(mech.yaw), sn = Math.sin(mech.yaw);
    const ox = 3.4, oy = 11.2, oz = 0.6;
    return out.set(mech.pos.x + (ox * c + oz * sn) * s, mech.pos.y + oy * s, mech.pos.z + (-ox * sn + oz * c) * s);
  }

  update(dt, mech, game) {
    if (!this.gunAbility) return;
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.retarget -= dt;
    if (this.retarget <= 0 || (this.target && !this.target.alive)) {
      this.retarget = 0.25;
      this.target = this.pickTarget(mech, game);
    }
    const t = this.target;
    if (!t || this.cooldown > 0) return;
    this.anchor(mech, _from);
    t.center(_to);
    // lead the target a little
    const dist = _from.distanceTo(_to);
    _to.addScaledVector(t.vel, dist / this.gun.speed);
    _dir.subVectors(_to, _from).normalize();
    while (this.cooldown <= 0) {
      game.fireDrone(mech, this, _from, _dir);
      this.cooldown += 1 / this.gun.rate;
    }
  }

  // Enemy in range with a clear line of fire; prefers the one the pilot is aiming at
  pickTarget(mech, game) {
    this.anchor(mech, _from);
    _aim.set(-Math.sin(mech.yaw) * Math.cos(mech.pitch), Math.sin(mech.pitch), -Math.cos(mech.yaw) * Math.cos(mech.pitch));
    let best = null, bestScore = Infinity;
    const range = this.gun.range;
    for (const e of game.mechs) {
      if (!e.alive || e.team === mech.team) continue;
      e.center(_to);
      const d = _from.distanceTo(_to);
      if (d > range) continue;
      if (game.world.blocked(_from.x, _from.y, _from.z, _to.x, _to.y, _to.z)) continue;
      _dir.subVectors(_to, _from).divideScalar(d || 1);
      const angle = Math.acos(Math.max(-1, Math.min(1, _dir.dot(_aim))));
      // aimed-at targets (within ~12°) win; otherwise the nearest
      const score = angle < 0.2 ? angle : 10 + d;
      if (score < bestScore) { bestScore = score; best = e; }
    }
    return best;
  }
}
