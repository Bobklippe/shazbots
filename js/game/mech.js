import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { WEAPON_TYPES, DRONE_TYPES } from './defs.js';
import { Drone } from './drone.js';
import { angleDiff } from '../input/command.js';

export class Weapon {
  constructor(def, mount, group) {
    this.def = def;
    this.mount = mount;
    this.group = group;
    this.ammo = def.magazine;
    this.cooldown = 0;
    this.reloadT = 0;
  }

  update(dt, firing, mech, game) {
    if (this.reloadT > 0) {
      this.reloadT -= dt;
      if (this.reloadT <= 0) { this.reloadT = 0; this.ammo = this.def.magazine; }
      this.cooldown = 0;
      return;
    }
    this.cooldown -= dt;
    if (firing) {
      while (this.cooldown <= 0 && this.ammo > 0) {
        game.fireWeapon(mech, this);
        this.cooldown += 1 / this.def.rate;
        this.ammo--;
      }
      if (this.ammo === 0) this.reloadT = this.def.reload;
    }
    if (this.cooldown < 0) this.cooldown = 0;
  }
}

// Simulation state of one robot. Knows nothing about rendering.
export class Mech {
  constructor(id, type, team, pilot, x, z, yaw) {
    this.id = id;
    this.type = type;
    this.team = team;
    this.pilot = pilot;
    this.scale = type.height / 10;
    this.height = type.height;
    this.radius = type.radius;
    this.pos = new THREE.Vector3(x, 0, z);
    this.prevPos = this.pos.clone();
    this.vel = new THREE.Vector3();
    this.yaw = yaw;
    this.prevYaw = yaw;
    this.pitch = 0;
    this.legYaw = yaw;
    this.prevLegYaw = yaw;
    this.walkPhase = 0;
    this.hp = type.hp;
    this.maxHp = type.hp;
    this.alive = true;
    this.diedAt = 0;
    this.selfDestructT = -1;
    this.grounded = true;
    this.jumpCooldown = 0;
    this.slamming = false;
    this.weapons = type.weapons.map((w) => new Weapon(WEAPON_TYPES[w.weapon], w.mount, w.group));
    this.visibleEnemies = [];
    this.spotted = [-99, -99]; // last time seen by team 0 / 1
    // Drone and its passive bonuses
    const ds = pilot?.drone;
    this.drone = ds && DRONE_TYPES[ds.type] ? new Drone(DRONE_TYPES[ds.type], ds.level) : null;
    this.speedMul = 1 + (this.drone?.speedBonus ?? 0);
    const sh = this.drone?.shieldAbility;
    this.shieldMax = sh ? Math.round(this.maxHp * sh.value) : 0;
    this.shield = this.shieldMax;
    // Status effects { id, until } – permanent ones from the drone, timed ones via game.addEffect
    this.effects = [];
    if (this.drone?.speedBonus) this.effects.push({ id: 'speed', until: null });
    if (sh) this.effects.push({ id: 'shield', until: null });
    if (this.drone?.lifesteal) this.effects.push({ id: 'lifesteal', until: null });
    if (this.drone?.slamHeal) this.effects.push({ id: 'slamHeal', until: null });
    this.lastHitT = -99;
    this.blastReadyAt = 0; // landing blast cooldown (game time)
    this.fromJump = false;
  }

  eye(out) {
    return out.set(this.pos.x, this.pos.y + this.height * 1.22, this.pos.z);
  }

  center(out) {
    return out.set(this.pos.x, this.pos.y + this.height * 0.6, this.pos.z);
  }

  muzzle(weapon, out) {
    const s = this.scale, m = weapon.mount;
    const c = Math.cos(this.yaw), sn = Math.sin(this.yaw);
    return out.set(
      this.pos.x + (m[0] * c + m[2] * sn) * s,
      this.pos.y + m[1] * s,
      this.pos.z + (-m[0] * sn + m[2] * c) * s,
    );
  }

  // Hit box (reused object, valid until the next call).
  box(out) {
    const r = this.radius * 0.85;
    out.minX = this.pos.x - r; out.maxX = this.pos.x + r;
    out.minZ = this.pos.z - r; out.maxZ = this.pos.z + r;
    out.minY = this.pos.y; out.maxY = this.pos.y + this.height;
    return out;
  }

  step(dt, cmd, game) {
    // drop expired timed effects
    if (this.effects.some((e) => e.until != null && e.until <= game.time)) {
      this.effects = this.effects.filter((e) => e.until == null || e.until > game.time);
    }
    this.prevPos.copy(this.pos);
    this.prevYaw = this.yaw;
    this.prevLegYaw = this.legYaw;
    if (!this.alive) return;

    this.yaw = cmd.aimYaw;
    this.pitch = Math.max(-1.553, Math.min(1.553, cmd.aimPitch));

    let mx = cmd.moveX, mz = cmd.moveZ;
    const len = Math.hypot(mx, mz);
    if (len > 1) { mx /= len; mz /= len; }
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    const J = CONFIG.jump;
    const world = game.world;
    this.jumpCooldown -= dt;

    if (cmd.jump && this.grounded && this.jumpCooldown <= 0) {
      // Jump in the stick direction; without input straight up
      let jx = rx * mx + fx * mz, jz = rz * mx + fz * mz;
      const jl = Math.hypot(jx, jz);
      if (jl < 0.2) { jx = jz = 0; } else { jx /= jl; jz /= jl; }
      this.vel.set(jx * J.forward * this.speedMul, J.up, jz * J.forward * this.speedMul);
      this.fromJump = true;
      this.grounded = false;
      this.jumpCooldown = J.cooldown;
      game.emit('jumped', this);
    } else if (cmd.jump && !this.grounded && !this.slamming) {
      // Second press in the air: cancel the jump and drop straight down like a stone
      this.slamming = true;
      this.vel.set(0, -J.slam, 0);
      game.emit('slammed', this);
    }

    if (this.grounded) {
      const speed = this.type.speed * this.speedMul * (mz < -0.1 ? 0.7 : 1);
      const tx = (rx * mx + fx * mz) * speed, tz = (rz * mx + fz * mz) * speed;
      const ax = tx - this.vel.x, az = tz - this.vel.z;
      const al = Math.hypot(ax, az), maxA = this.type.accel * dt;
      if (al > maxA) { this.vel.x += (ax / al) * maxA; this.vel.z += (az / al) * maxA; }
      else { this.vel.x = tx; this.vel.z = tz; }
    } else if (this.slamming) {
      this.vel.x = this.vel.z = 0;
    } else {
      // Some air control (stick relative to the view, like on the ground); the jump keeps its momentum
      this.vel.x += (rx * mx + fx * mz) * J.airControl * dt;
      this.vel.z += (rz * mx + fz * mz) * J.airControl * dt;
      const hv = Math.hypot(this.vel.x, this.vel.z);
      const maxAir = J.airSpeed * this.speedMul;
      if (hv > maxAir) { this.vel.x *= maxAir / hv; this.vel.z *= maxAir / hv; }
    }

    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    world.resolveCircle(this.pos, this.radius, this.height);
    // Velocity after collision (so sliding along walls is reflected)
    this.vel.x = (this.pos.x - this.prevPos.x) / dt;
    this.vel.z = (this.pos.z - this.prevPos.z) / dt;

    // Vertical: walk off edges, fall, hit ceilings, land on roofs
    const foot = this.radius * 0.6;
    if (this.grounded) {
      const ground = world.groundHeight(this.pos.x, this.pos.z, foot, this.pos.y);
      if (this.pos.y - ground > 0.3) this.grounded = false;
      else this.pos.y = ground;
    }
    if (!this.grounded) {
      this.vel.y -= J.gravity * dt;
      this.pos.y += this.vel.y * dt;
      if (this.vel.y > 0) {
        const ceiling = world.ceilingHeight(this.pos.x, this.pos.z, foot, this.prevPos.y + this.height);
        if (this.pos.y + this.height > ceiling) { this.pos.y = ceiling - this.height; this.vel.y = 0; }
      }
      const ground = world.groundHeight(this.pos.x, this.pos.z, foot, this.prevPos.y);
      if (this.pos.y <= ground) {
        this.pos.y = ground;
        this.grounded = true;
        this.slamming = false;
        game.emit('landed', this, -this.vel.y);
        if (this.fromJump) { this.fromJump = false; game.landingBlast(this); }
        this.vel.y = 0;
      }
    }

    // Legs face the walking direction; walking backwards keeps them facing forward.
    const hs = this.grounded ? Math.hypot(this.vel.x, this.vel.z) : 0;
    if (hs > 0.8) {
      let target = Math.atan2(-this.vel.x, -this.vel.z);
      let backwards = false;
      if (Math.abs(angleDiff(target, this.yaw)) > Math.PI * 0.6) { target += Math.PI; backwards = true; }
      const d = angleDiff(target, this.legYaw);
      const maxTurn = 5 * dt;
      this.legYaw += Math.max(-maxTurn, Math.min(maxTurn, d));
      this.walkPhase += (backwards ? -1 : 1) * hs * dt / (2.2 * this.scale);
    } else {
      const d = angleDiff(this.yaw, this.legYaw);
      if (Math.abs(d) > 1.0) this.legYaw += Math.sign(d) * 3 * dt;
    }

    for (const w of this.weapons) w.update(dt, cmd.fire[w.group], this, game);
    this.drone?.update(dt, this, game);
    // Shield recharges after a few seconds without hits
    const sa = this.drone?.shieldAbility;
    if (sa && this.shield < this.shieldMax && game.time - this.lastHitT > sa.delay) {
      this.shield = Math.min(this.shieldMax, this.shield + (this.shieldMax / sa.regenTime) * dt);
    }

    if (cmd.selfDestruct) {
      this.selfDestructT = this.selfDestructT >= 0 ? -1 : CONFIG.selfDestructDelay;
    }
    if (this.selfDestructT >= 0) {
      this.selfDestructT -= dt;
      if (this.selfDestructT <= 0) game.destroyMech(this, null);
    }
  }
}
