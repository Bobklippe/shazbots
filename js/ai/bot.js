import * as THREE from 'three';
import { angleDiff, yawTowards } from '../input/command.js';

const _eye = new THREE.Vector3();
const _tgt = new THREE.Vector3();

// Bot brain. Produces exactly the same Command a human player would — nothing more.
export class BotController {
  constructor(skill = 0.6) {
    this.skill = skill;
    this.seed = Math.random() * 100;
    this.selectDelay = 0.5 + Math.random() * 1.5;
    this.reset();
  }

  reset() {
    this.aimYaw = 0;
    this.aimPitch = 0;
    this.objective = null;
    this.objectiveT = 0;
    this.goal = null;
    this.path = null;
    this.pathIdx = 0;
    this.repathT = 0;
    this.target = null;
    this.targetT = 0;
    this.stuckT = 0;
    this.lastX = 0;
    this.lastZ = 0;
  }

  onSpawn(mech) {
    this.reset();
    this.aimYaw = mech.yaw;
    this.lastX = mech.pos.x;
    this.lastZ = mech.pos.z;
  }

  update(pilot, game, dt) {
    if (pilot.state === 'selecting') {
      this.selectDelay -= dt;
      if (this.selectDelay <= 0) {
        this.selectDelay = 1 + Math.random() * 2;
        const slot = pilot.titanReady() ? 'titan' : pilot.hangar.findIndex((h) => h.alive);
        if (slot !== -1) game.requestSpawn(pilot, slot);
      }
      return;
    }
    const mech = pilot.mech;
    const cmd = pilot.cmd;
    if (!mech || !mech.alive) return;

    this.think(mech, game, dt);

    // --- Movement ---------------------------------------------------------
    let mx = 0, mz = 0;
    if (this.path && this.pathIdx < this.path.length) {
      let wp = this.path[this.pathIdx];
      while (Math.hypot(wp.x - mech.pos.x, wp.z - mech.pos.z) < 4 && this.pathIdx < this.path.length - 1) {
        wp = this.path[++this.pathIdx];
      }
      const dx = wp.x - mech.pos.x, dz = wp.z - mech.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 2.5) { mx = dx / d; mz = dz / d; }
      else if (this.pathIdx >= this.path.length - 1) this.path = null; // arrived
    }

    const target = this.target && this.target.alive ? this.target : null;
    let tdist = Infinity;
    if (target) {
      const dx = target.pos.x - mech.pos.x, dz = target.pos.z - mech.pos.z;
      tdist = Math.hypot(dx, dz);
      if (tdist < 280) {
        // Strafe around the target while fighting
        const s = Math.sin(game.time * 0.6 + this.seed);
        const px = -dz / tdist, pz = dx / tdist;
        mx = mx * 0.6 + px * s * 0.8;
        mz = mz * 0.6 + pz * s * 0.8;
        if (tdist < 45) { mx -= (dx / tdist) * 0.6; mz -= (dz / tdist) * 0.6; }
      }
    }

    // World direction -> local stick input relative to current aim yaw
    const yaw = this.aimYaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    cmd.moveZ = mx * fx + mz * fz;
    cmd.moveX = mx * rx + mz * rz;

    // --- Aiming -----------------------------------------------------------
    let wantYaw = this.aimYaw, wantPitch = 0;
    if (target) {
      mech.eye(_eye);
      target.center(_tgt);
      const flight = tdist / mech.weapons[0].def.speed;
      _tgt.x += target.vel.x * flight;
      _tgt.z += target.vel.z * flight;
      const wobble = (1 - this.skill) * 0.07;
      const dx = _tgt.x - _eye.x, dz = _tgt.z - _eye.z;
      wantYaw = yawTowards(dx, dz) + Math.sin(game.time * 1.9 + this.seed) * wobble;
      wantPitch = Math.atan2(_tgt.y - _eye.y, Math.hypot(dx, dz)) + Math.sin(game.time * 2.3 + this.seed * 2) * wobble * 0.5;
    } else if (Math.hypot(mx, mz) > 0.3) {
      wantYaw = yawTowards(mx, mz);
    }
    const turn = (1.4 + this.skill * 1.6) * dt;
    const dy = angleDiff(wantYaw, this.aimYaw);
    this.aimYaw += Math.max(-turn, Math.min(turn, dy));
    const dp = wantPitch - this.aimPitch;
    this.aimPitch += Math.max(-turn, Math.min(turn, dp));
    cmd.aimYaw = this.aimYaw;
    cmd.aimPitch = this.aimPitch;

    // --- Firing -----------------------------------------------------------
    const range = mech.weapons[0].def.range;
    const onTarget = target && Math.abs(dy) < 0.07 && Math.abs(dp) < 0.08 && tdist < range * 0.9;
    const reacted = target && game.time - this.targetT > 0.9 - this.skill * 0.6;
    cmd.fire[0] = cmd.fire[1] = !!(onTarget && reacted);
  }

  think(mech, game, dt) {
    // Target: nearest enemy currently in line of sight
    let best = null, bestD = Infinity;
    for (const e of mech.visibleEnemies) {
      if (!e.alive) continue;
      const d = Math.hypot(e.pos.x - mech.pos.x, e.pos.z - mech.pos.z);
      if (d < bestD) { bestD = d; best = e; }
    }
    if (best !== this.target) { this.target = best; this.targetT = game.time; }

    // Objective: a capture point we don't own (spread out by random preference)
    this.objectiveT -= dt;
    const obj = this.objective;
    const done = obj && obj.owner === mech.team && !obj.contested;
    if (!obj || this.objectiveT <= 0 || (done && Math.random() < dt * 0.5)) {
      let bestP = null, bestS = -Infinity;
      for (const p of game.points) {
        let s = -Math.hypot(p.x - mech.pos.x, p.z - mech.pos.z);
        if (p.owner === mech.team && !p.contested) s -= 350;
        if (p.contested) s += 60;
        s += Math.random() * 140;
        if (s > bestS) { bestS = s; bestP = p; }
      }
      if (bestP !== this.objective) {
        this.objective = bestP;
        const a = Math.random() * Math.PI * 2, r = Math.random() * bestP.radius * 0.6;
        this.goal = { x: bestP.x + Math.cos(a) * r, z: bestP.z + Math.sin(a) * r };
        this.path = null;
        this.repathT = 0;
      }
      this.objectiveT = 6 + Math.random() * 6;
    }

    // Wander inside the point once arrived
    if (!this.path && this.objective && Math.hypot(this.goal.x - mech.pos.x, this.goal.z - mech.pos.z) < 8) {
      const p = this.objective;
      const a = Math.random() * Math.PI * 2, r = Math.random() * p.radius * 0.7;
      this.goal = { x: p.x + Math.cos(a) * r, z: p.z + Math.sin(a) * r };
      this.repathT = 0.5 + Math.random();
    }

    this.repathT -= dt;
    if (this.goal && this.repathT <= 0) {
      this.path = game.nav.findPath(mech.pos.x, mech.pos.z, this.goal.x, this.goal.z);
      this.pathIdx = 0;
      this.repathT = this.path ? 3 + Math.random() * 2 : 1;
    }

    // Stuck detection
    this.stuckT += dt;
    if (this.stuckT > 1.5) {
      const moved = Math.hypot(mech.pos.x - this.lastX, mech.pos.z - this.lastZ);
      if (moved < 1.5 && this.path) {
        const a = Math.random() * Math.PI * 2;
        this.goal = { x: this.goal.x + Math.cos(a) * 8, z: this.goal.z + Math.sin(a) * 8 };
        this.path = null;
        this.repathT = 0;
      }
      this.stuckT = 0;
      this.lastX = mech.pos.x;
      this.lastZ = mech.pos.z;
    }
  }
}
