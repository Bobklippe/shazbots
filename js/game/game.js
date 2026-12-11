import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { MECH_TYPES } from './defs.js';
import { Mech } from './mech.js';
import { segmentBox } from '../core/collision.js';
import { createCommand, aimDirection } from '../input/command.js';

const _eye = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _aim = new THREE.Vector3();
const _muz = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _box = {};

export class Pilot {
  constructor(id, { name, team, controller, hangar, drone = null, isLocal = false, isBot = false }) {
    this.drone = drone; // { type, level } carried by every robot of this pilot
    this.id = id;
    this.name = name;
    this.team = team;
    this.controller = controller;
    this.isLocal = isLocal;
    this.isBot = isBot;
    this.hangar = hangar.map((type) => ({ type, alive: true }));
    this.titanType = CONFIG.titanType;
    this.titanUsed = false;
    this.titanCharge = 0;
    this.mech = null;
    this.slot = null;
    this.state = 'selecting'; // selecting | alive | dead | out
    this.stateT = 0;
    this.cmd = createCommand();
    this.kills = 0;
    this.deaths = 0;
  }

  titanReady() {
    if (CONFIG.titanAlwaysAvailable && !this.isBot) return true; // testing aid
    return !this.titanUsed && this.titanCharge >= 1;
  }

  hasRobotsLeft() {
    return this.hangar.some((h) => h.alive) || this.titanReady();
  }
}

// Authoritative match simulation. Renderer-agnostic: it only emits events.
export class Game {
  constructor(map) {
    this.map = map;
    this.world = map.world;
    this.nav = map.nav;
    this.time = 0;
    this.mechs = [];
    this.pilots = [];
    this.projectiles = [];
    this.points = map.capturePoints.map((p) => ({ ...p, owner: -1, progress: 0, contested: false, counts: [0, 0] }));
    this.teamPoints = [CONFIG.teamPoints, CONFIG.teamPoints]; // drained by the enemy's points
    this.scoreAcc = 0;
    this.over = false;
    this.winner = -1;
    this.nextId = 1;
    this.visTimer = 0;
    this.listeners = {};
  }

  on(evt, fn) {
    (this.listeners[evt] ||= []).push(fn);
  }

  emit(evt, ...args) {
    const l = this.listeners[evt];
    if (l) for (const fn of l) fn(...args);
  }

  addPilot(opts) {
    const p = new Pilot(this.nextId++, opts);
    this.pilots.push(p);
    return p;
  }

  // slot: hangar index or 'titan'. Used by UI, bots and (later) network alike.
  requestSpawn(pilot, slot) {
    if (pilot.state !== 'selecting' || this.over) return false;
    let typeId;
    if (slot === 'titan') {
      if (!pilot.titanReady()) return false;
      typeId = pilot.titanType;
      pilot.titanUsed = true;
    } else {
      const h = pilot.hangar[slot];
      if (!h || !h.alive) return false;
      typeId = h.type;
    }
    const type = MECH_TYPES[typeId];
    const sp = this.map.spawns[pilot.team];
    let x = sp.x, z = sp.z;
    for (let tries = 0; tries < 20; tries++) {
      x = sp.x + (Math.random() - 0.5) * sp.width;
      z = sp.z + (Math.random() - 0.5) * 12;
      const free = this.mechs.every((m) => !m.alive || Math.hypot(m.pos.x - x, m.pos.z - z) > m.radius + type.radius + 2);
      if (free) break;
    }
    const mech = new Mech(this.nextId++, type, pilot.team, pilot, x, z, sp.yaw);
    this.world.resolveCircle(mech.pos, mech.radius, mech.height);
    mech.prevPos.copy(mech.pos);
    this.mechs.push(mech);
    pilot.mech = mech;
    pilot.slot = slot;
    pilot.state = 'alive';
    pilot.cmd = createCommand();
    pilot.cmd.aimYaw = sp.yaw;
    pilot.controller.onSpawn?.(mech, this);
    this.emit('mechSpawned', mech);
    return true;
  }

  step(dt) {
    if (this.over) return;
    this.time += dt;

    this.visTimer -= dt;
    if (this.visTimer <= 0) {
      this.visTimer = 0.25;
      this.updateVisibility();
    }

    for (const p of this.pilots) {
      if (p.state === 'alive') {
        p.controller.update(p, this, dt);
        p.mech.step(dt, p.cmd, this);
        p.cmd.selfDestruct = false;
        p.cmd.jump = false;
        if (p.mech.alive) this.addTitanCharge(p, CONFIG.titanChargePerSecond * dt);
      } else if (p.state === 'dead') {
        p.stateT -= dt;
        if (p.stateT <= 0) {
          p.state = p.hasRobotsLeft() ? 'selecting' : 'out';
          this.emit('pilotState', p);
        }
      } else if (p.state === 'selecting') {
        p.controller.update(p, this, dt);
      }
    }
    // Wrecks keep their previous position for interpolation
    for (const m of this.mechs) if (!m.alive) { m.prevPos.copy(m.pos); m.prevYaw = m.yaw; m.prevLegYaw = m.legYaw; }

    this.separateMechs();
    this.stepProjectiles(dt);
    this.stepPoints(dt);
    this.checkEnd();

    // Remove old wrecks
    for (let i = this.mechs.length - 1; i >= 0; i--) {
      const m = this.mechs[i];
      if (!m.alive && this.time - m.diedAt > 12) {
        this.mechs.splice(i, 1);
        this.emit('mechRemoved', m);
      }
    }
  }

  addTitanCharge(pilot, amount) {
    if (pilot.titanUsed || pilot.titanCharge >= 1) return;
    pilot.titanCharge = Math.min(1, pilot.titanCharge + amount);
    if (pilot.titanCharge >= 1) this.emit('titanReady', pilot);
  }

  updateVisibility() {
    const alive = this.mechs.filter((m) => m.alive);
    for (const m of alive) m.visibleEnemies.length = 0;
    for (const a of alive) {
      a.eye(_a);
      for (const b of alive) {
        if (b.team === a.team) continue;
        const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
        if (dx * dx + dz * dz > 380 * 380) continue;
        b.center(_b);
        if (!this.world.blocked(_a.x, _a.y, _a.z, _b.x, _b.y, _b.z)) {
          a.visibleEnemies.push(b);
          b.spotted[a.team] = this.time;
        }
      }
    }
  }

  separateMechs() {
    const ms = this.mechs;
    for (let i = 0; i < ms.length; i++) {
      const a = ms[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < ms.length; j++) {
        const b = ms[j];
        if (!b.alive) continue;
        const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
        const min = a.radius + b.radius;
        const d2 = dx * dx + dz * dz;
        if (d2 >= min * min) continue;
        if (a.pos.y >= b.pos.y + b.height * 0.8 || b.pos.y >= a.pos.y + a.height * 0.8) continue; // jumping over
        const d = Math.sqrt(d2) || 0.01;
        const push = (min - d) / 2 / d;
        a.pos.x -= dx * push; a.pos.z -= dz * push;
        b.pos.x += dx * push; b.pos.z += dz * push;
        this.world.resolveCircle(a.pos, a.radius, a.height);
        this.world.resolveCircle(b.pos, b.radius, b.height);
      }
    }
  }

  // Ray against world + robots. Returns { dist, mech }.
  raycast(origin, dir, maxDist, ignore) {
    const dx = dir.x * maxDist, dy = dir.y * maxDist, dz = dir.z * maxDist;
    let t = this.world.raySegment(origin.x, origin.y, origin.z, dx, dy, dz);
    let hit = null;
    for (const m of this.mechs) {
      if (!m.alive || m === ignore) continue;
      const tm = segmentBox(origin.x, origin.y, origin.z, dx, dy, dz, m.box(_box), t < 1 ? t : 1);
      if (tm < t) { t = tm; hit = m; }
    }
    return { dist: (t <= 1 ? t : 1) * maxDist, mech: hit };
  }

  fireWeapon(mech, weapon) {
    const def = weapon.def;
    mech.eye(_eye);
    aimDirection(mech.yaw, mech.pitch, _dir);
    const r = this.raycast(_eye, _dir, def.range, mech);
    _aim.copy(_eye).addScaledVector(_dir, r.dist);
    mech.muzzle(weapon, _muz);
    const d = _aim.sub(_muz);
    if (d.lengthSq() < 1 || d.dot(_dir) <= 0) d.copy(_dir);
    d.normalize();
    d.x += (Math.random() - 0.5) * 2 * def.spread;
    d.y += (Math.random() - 0.5) * 2 * def.spread;
    d.z += (Math.random() - 0.5) * 2 * def.spread;
    d.normalize();
    this.projectiles.push({
      pos: _muz.clone(),
      prev: _muz.clone(),
      vel: d.clone().multiplyScalar(def.speed),
      def,
      owner: mech,
      team: mech.team,
      traveled: 0,
      age: 0,
    });
    this.emit('fired', mech, weapon);
  }

  stepProjectiles(dt) {
    const ps = this.projectiles;
    for (let i = ps.length - 1; i >= 0; i--) {
      const p = ps[i];
      p.prev.copy(p.pos);
      p.age += dt;
      const dx = p.vel.x * dt, dy = p.vel.y * dt, dz = p.vel.z * dt;
      let t = this.world.raySegment(p.pos.x, p.pos.y, p.pos.z, dx, dy, dz);
      let hit = null;
      for (const m of this.mechs) {
        if (!m.alive || m.team === p.team) continue;
        const tm = segmentBox(p.pos.x, p.pos.y, p.pos.z, dx, dy, dz, m.box(_box), t < 1 ? t : 1);
        if (tm < t) { t = tm; hit = m; }
      }
      if (t <= 1) {
        p.pos.x += dx * t; p.pos.y += dy * t; p.pos.z += dz * t;
        if (hit) {
          const dealt = this.applyDamage(hit, p.def.damage, p.owner);
          if (p.drone?.lifesteal && p.owner.alive) this.heal(p.owner, dealt * p.drone.lifesteal);
        }
        this.emit('impact', p.pos, !!hit, p.def);
        ps[i] = ps[ps.length - 1];
        ps.pop();
        continue;
      }
      p.pos.x += dx; p.pos.y += dy; p.pos.z += dz;
      p.traveled += p.def.speed * dt;
      if (p.traveled > p.def.range) {
        ps[i] = ps[ps.length - 1];
        ps.pop();
      }
    }
  }

  // Returns the damage actually dealt (shield + hull)
  applyDamage(target, amount, attacker) {
    if (!target.alive) return 0;
    target.lastHitT = this.time;
    let rest = amount;
    if (target.shield > 0) {
      const absorbed = Math.min(target.shield, rest);
      target.shield -= absorbed;
      rest -= absorbed;
    }
    const dealt = amount - rest + Math.min(rest, target.hp);
    target.hp -= rest;
    if (attacker && attacker.pilot && attacker.team !== target.team) {
      this.addTitanCharge(attacker.pilot, dealt * CONFIG.titanChargePerDamage);
    }
    this.emit('damage', target, dealt, attacker);
    if (target.hp <= 0) this.destroyMech(target, attacker);
    return dealt;
  }

  // Timed (or permanent with duration null) status effect; refreshes an existing one
  addEffect(mech, id, duration = null) {
    const until = duration == null ? null : this.time + duration;
    const e = mech.effects.find((x) => x.id === id);
    if (e) e.until = until == null || e.until == null ? null : Math.max(e.until, until);
    else mech.effects.push({ id, until });
  }

  // Enemy under a ray (crosshair). Each robot has a generous hit volume around its
  // centre that grows slightly with distance; the front one along the ray wins.
  aimTarget(mech, origin, dir, range = 500) {
    return this.aimTargets(mech, origin, dir, range)[0] || null;
  }

  // All enemies inside that volume, nearest first (for cycling through stacked targets).
  // Display only: weapon hits still use the exact hit boxes.
  aimTargets(mech, origin, dir, range = 500) {
    // angular offset from the ray and angular size of each robot's volume (as seen on screen)
    const all = [];
    for (const e of this.mechs) {
      if (!e.alive || e === mech || e.team === mech.team) continue;
      e.center(_a);
      _b.subVectors(_a, origin);
      const t = _b.dot(dir);
      if (t <= 0 || t > range) continue;
      const off = _b.addScaledVector(dir, -t).length();
      const reach = Math.max(e.radius * 1.5, e.height * 0.7) + t * 0.02;
      all.push({ e, t, a: off / t, r: reach / t });
    }
    // the front robot under the crosshair, then everything that overlaps it on screen
    // (robots standing close behind or beside it), nearest first
    all.sort((x, y) => x.t - y.t);
    const front = all.find((x) => x.a <= x.r && this.visibleFrom(origin, x.e));
    if (!front) return [];
    const list = [front.e];
    for (const x of all) {
      if (x === front || x.a > front.r + x.r) continue;
      if (this.visibleFrom(origin, x.e)) list.push(x.e);
    }
    return list;
  }

  // robots behind cover are not selectable; robots behind other robots are
  visibleFrom(origin, e) {
    e.center(_a);
    return !this.world.blocked(origin.x, origin.y, origin.z, _a.x, _a.y, _a.z);
  }

  heal(mech, amount) {
    if (!mech.alive || amount <= 0) return;
    const before = mech.hp;
    mech.hp = Math.min(mech.maxHp, mech.hp + amount);
    if (mech.hp > before) this.emit('healed', mech, mech.hp - before);
  }

  // Drone gun shot (same projectile path as weapons, tagged with the drone for lifesteal)
  fireDrone(mech, drone, from, dir) {
    const g = drone.gun;
    const d = dir.clone();
    d.x += (Math.random() - 0.5) * 2 * g.spread;
    d.y += (Math.random() - 0.5) * 2 * g.spread;
    d.z += (Math.random() - 0.5) * 2 * g.spread;
    d.normalize();
    this.projectiles.push({
      pos: from.clone(), prev: from.clone(), vel: d.multiplyScalar(g.speed), def: g,
      owner: mech, team: mech.team, traveled: 0, age: 0, drone,
    });
    this.emit('droneFired', mech, from);
  }

  // Landing after a jump: area damage around the robot, falling off towards the edge
  landingBlast(mech) {
    const B = CONFIG.landingBlast;
    if (this.time < mech.blastReadyAt) return;
    mech.blastReadyAt = this.time + B.cooldown;
    const mul = mech.type.titan ? B.titanMul : 1;
    let total = 0;
    for (const e of this.mechs) {
      if (!e.alive || e.team === mech.team) continue;
      const d = Math.hypot(e.pos.x - mech.pos.x, (e.pos.y - mech.pos.y) * 0.7, e.pos.z - mech.pos.z);
      const reach = B.radius + e.radius;
      if (d > reach) continue;
      const f = 1 - (1 - B.edge) * Math.min(1, d / reach);
      total += this.applyDamage(e, B.damage * mul * f, mech);
    }
    this.emit('landingBlast', mech, B.radius, total);
    if (mech.drone?.slamHeal) this.heal(mech, total);
  }

  destroyMech(mech, attacker) {
    if (!mech.alive) return;
    mech.alive = false;
    mech.hp = 0;
    mech.diedAt = this.time;
    mech.selfDestructT = -1;
    mech.vel.set(0, 0, 0);
    const pilot = mech.pilot;
    if (pilot.slot !== 'titan' && pilot.hangar[pilot.slot]) pilot.hangar[pilot.slot].alive = false;
    pilot.deaths++;
    if (attacker && attacker !== mech) attacker.pilot.kills++;
    pilot.state = 'dead';
    pilot.stateT = CONFIG.respawnDelay;
    this.emit('mechDestroyed', mech, attacker);
  }

  stepPoints(dt) {
    for (const pt of this.points) {
      pt.counts[0] = pt.counts[1] = 0;
      for (const m of this.mechs) {
        if (!m.alive) continue;
        const dx = m.pos.x - pt.x, dz = m.pos.z - pt.z;
        if (dx * dx + dz * dz <= pt.radius * pt.radius) pt.counts[m.team] += m.type.titan ? 2 : 1;
      }
      const c0 = Math.min(pt.counts[0], 3), c1 = Math.min(pt.counts[1], 3);
      pt.contested = c0 > 0 && c1 > 0;
      if (pt.contested || (!c0 && !c1)) continue;
      const dir = c0 ? -1 : 1;
      pt.progress = Math.max(-1, Math.min(1, pt.progress + dir * CONFIG.captureRatePerMech * (c0 || c1) * dt));
      const prevOwner = pt.owner;
      if (pt.progress <= -1) pt.owner = 0;
      else if (pt.progress >= 1) pt.owner = 1;
      else if ((pt.owner === 0 && pt.progress > 0) || (pt.owner === 1 && pt.progress < 0)) pt.owner = -1;
      if (pt.owner !== prevOwner) {
        if (pt.owner >= 0) this.drainTeam(1 - pt.owner, CONFIG.captureLoss);
        this.emit('pointOwner', pt, prevOwner);
      }
    }

    this.scoreAcc += dt;
    while (this.scoreAcc >= 1) {
      this.scoreAcc -= 1;
      for (const pt of this.points) if (pt.owner >= 0) this.drainTeam(1 - pt.owner, CONFIG.drainPerPoint);
    }
  }

  drainTeam(team, amount) {
    this.teamPoints[team] = Math.max(0, this.teamPoints[team] - amount);
  }

  checkEnd() {
    let winner = -1;
    const tp = this.teamPoints;
    if (tp[0] <= 0 || tp[1] <= 0) {
      winner = tp[0] <= 0 && tp[1] <= 0 ? 2 : tp[0] <= 0 ? 1 : 0;
    } else {
      const active = [0, 1].map((t) => this.pilots.some((p) => p.team === t && p.state !== 'out'));
      if (!active[0] && !active[1]) winner = 2;
      else if (!active[0]) winner = 1;
      else if (!active[1]) winner = 0;
    }
    if (winner >= 0) {
      this.over = true;
      this.winner = winner; // 2 = draw
      this.emit('matchOver', winner);
    }
  }
}
