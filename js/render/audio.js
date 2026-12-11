import * as THREE from 'three';

// Procedural sound effects (Web Audio, no sound files). Subscribes to game events like the View.
// Browsers only allow audio after a user gesture, so the context is created on the first input.
const MAX_VOICES = 40;
const HEAR_DISTANCE = 450;
const _v = new THREE.Vector3();
const _fwd = new THREE.Vector3();

export class AudioSystem {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.voices = 0;
    this.listenerPos = new THREE.Vector3();
    this.steps = new Map(); // mech -> last footstep index
    this.hitT = 0;
    this.hurtT = 0;
    this.sdSecond = -1;
    const unlock = () => this.unlock();
    window.addEventListener('pointerdown', unlock, { capture: true });
    window.addEventListener('pointerup', unlock, { capture: true });
    window.addEventListener('keydown', unlock, { capture: true });
  }

  unlock() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  get ready() {
    return this.ctx && this.ctx.state === 'running';
  }

  attachGame(game, localPilot) {
    this.game = game;
    this.local = localPilot;
    this.steps.clear();
    const isLocal = (m) => m && m === localPilot.mech;

    game.on('fired', (mech, weapon) => {
      const heavy = weapon.def.damage > 150;
      this.shot(mech.muzzle(weapon, _v), heavy, isLocal(mech));
    });
    game.on('impact', (pos, hitMech, def) => { if (!def?.laser) this.impact(pos, hitMech); });
    game.on('droneFired', (mech, from) => this.laser(from, isLocal(mech)));
    game.on('landingBlast', (mech) => this.explosion(mech.pos, mech.scale * 1.2));
    game.on('damage', (target, amount, attacker) => {
      if (isLocal(attacker) && target.team !== localPilot.team && game.time - this.hitT > 0.06) {
        this.hitT = game.time;
        this.hitTick();
      }
      if (isLocal(target) && game.time - this.hurtT > 0.18) {
        this.hurtT = game.time;
        this.hurt();
      }
    });
    game.on('mechDestroyed', (mech) => this.explosion(mech.center(_v), mech.scale));
    game.on('jumped', (mech) => this.jumpThrust(mech.pos, mech.scale, isLocal(mech)));
    game.on('slammed', (mech) => this.jumpThrust(mech.pos, mech.scale * 1.3, isLocal(mech)));
    game.on('landed', (mech, speed) => { if (speed > 8) this.landing(mech.pos, mech.scale, isLocal(mech)); });
    game.on('pointOwner', (pt) => {
      if (pt.owner === localPilot.team) this.chime([660, 880, 1320]);
      else if (pt.owner >= 0) this.chime([520, 390, 260]);
    });
    game.on('titanReady', (p) => { if (p === localPilot) this.chime([440, 554, 659, 880]); });
  }

  // Called every rendered frame with the camera as listener.
  update(camera) {
    if (!this.ready) return;
    this.master.gain.value = this.settings.volume ?? 0.7;
    const l = this.ctx.listener;
    this.listenerPos.copy(camera.position);
    camera.getWorldDirection(_fwd);
    const t = this.ctx.currentTime;
    if (l.positionX) {
      l.positionX.setValueAtTime(camera.position.x, t);
      l.positionY.setValueAtTime(camera.position.y, t);
      l.positionZ.setValueAtTime(camera.position.z, t);
      l.forwardX.setValueAtTime(_fwd.x, t);
      l.forwardY.setValueAtTime(_fwd.y, t);
      l.forwardZ.setValueAtTime(_fwd.z, t);
      l.upX.setValueAtTime(0, t);
      l.upY.setValueAtTime(1, t);
      l.upZ.setValueAtTime(0, t);
    } else {
      l.setPosition(camera.position.x, camera.position.y, camera.position.z);
      l.setOrientation(_fwd.x, _fwd.y, _fwd.z, 0, 1, 0);
    }

    const game = this.game;
    if (!game) return;
    // Footsteps: one stomp per half walk cycle
    for (const m of game.mechs) {
      if (!m.alive) { this.steps.delete(m); continue; }
      const idx = Math.floor(m.walkPhase / Math.PI);
      const last = this.steps.get(m);
      this.steps.set(m, idx);
      if (last === undefined || last === idx) continue;
      if (m.pos.distanceTo(this.listenerPos) > 160) continue;
      this.footstep(m.pos, m.scale, m === this.local.mech);
    }
    // Self-destruct countdown beeps
    const me = this.local.mech;
    if (me && me.alive && me.selfDestructT >= 0) {
      const s = Math.ceil(me.selfDestructT);
      if (s !== this.sdSecond) { this.sdSecond = s; this.beep(s <= 1 ? 1320 : 880); }
    } else this.sdSecond = -1;
  }

  // ---- building blocks -----------------------------------------------------

  // Output node for a sound at a world position (null if inaudible or too many voices).
  out(pos, duration, loud = 1) {
    // Own/UI sounds (no position) always play; only world sounds are capped
    if (!this.ready || (pos && this.voices >= MAX_VOICES)) return null;
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.value = loud;
    if (pos) {
      const d = pos.distanceTo(this.listenerPos);
      if (d > HEAR_DISTANCE) return null;
      const p = ctx.createPanner();
      p.panningModel = 'equalpower';
      p.distanceModel = 'inverse';
      p.refDistance = 18;
      p.rolloffFactor = 1.1;
      p.maxDistance = HEAR_DISTANCE;
      if (p.positionX) { p.positionX.value = pos.x; p.positionY.value = pos.y; p.positionZ.value = pos.z; }
      else p.setPosition(pos.x, pos.y, pos.z);
      g.connect(p);
      p.connect(this.master);
    } else {
      g.connect(this.master);
    }
    this.voices++;
    setTimeout(() => { this.voices--; g.disconnect(); }, (duration + 0.1) * 1000);
    return g;
  }

  noiseBurst(dest, t, dur, type, freq, q, peak, endFreq) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (endFreq) f.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  tone(dest, t, dur, type, f0, f1, peak, attack = 0.004) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  // ---- sounds ----------------------------------------------------------------

  shot(pos, heavy, own) {
    const dur = heavy ? 0.35 : 0.14;
    const o = this.out(own ? null : pos, dur, own ? 0.45 : 1);
    if (!o) return;
    const t = this.ctx.currentTime;
    this.noiseBurst(o, t, dur, 'bandpass', heavy ? 700 : 1500, 0.9, heavy ? 0.9 : 0.55, heavy ? 200 : 500);
    this.tone(o, t, dur * 0.9, 'sine', heavy ? 110 : 190, heavy ? 35 : 60, heavy ? 0.9 : 0.45);
  }

  // Drone laser: short descending zap, kept quiet (10 shots per second)
  laser(pos, own) {
    const o = this.out(own ? null : pos, 0.09, own ? 0.12 : 0.35);
    if (!o) return;
    const t = this.ctx.currentTime;
    this.tone(o, t, 0.08, 'sawtooth', 2200, 700, 0.18);
  }

  impact(pos, hitMech) {
    const o = this.out(pos, 0.2, hitMech ? 0.7 : 0.45);
    if (!o) return;
    const t = this.ctx.currentTime;
    if (hitMech) {
      this.noiseBurst(o, t, 0.12, 'highpass', 2500, 0.7, 0.4);
      this.tone(o, t, 0.15, 'square', 900, 500, 0.12);
    } else {
      this.noiseBurst(o, t, 0.16, 'lowpass', 2200, 0.7, 0.45, 600);
    }
  }

  explosion(pos, scale) {
    const o = this.out(pos, 2, Math.min(2, 1.1 * scale));
    if (!o) return;
    const t = this.ctx.currentTime;
    this.noiseBurst(o, t, 1.6, 'lowpass', 1800, 0.5, 1, 120);
    this.tone(o, t, 1.1, 'sine', 70, 28, 1);
    this.noiseBurst(o, t + 0.12, 0.9, 'bandpass', 500, 0.6, 0.4, 150);
  }

  footstep(pos, scale, own) {
    const o = this.out(own ? null : pos, 0.3, own ? 0.35 : 0.6);
    if (!o) return;
    const t = this.ctx.currentTime;
    const low = scale > 1.2;
    this.tone(o, t, 0.22, 'sine', low ? 55 : 80, low ? 28 : 38, 0.7);
    this.noiseBurst(o, t, 0.14, 'lowpass', low ? 260 : 400, 0.6, 0.35);
    this.tone(o, t + 0.03, 0.08, 'triangle', 320, 260, 0.05); // metal clank
  }

  jumpThrust(pos, scale, own) {
    const o = this.out(own ? null : pos, 0.9, own ? 0.6 : 0.9);
    if (!o) return;
    const t = this.ctx.currentTime;
    this.noiseBurst(o, t, 0.8, 'bandpass', 300, 0.8, 0.8, 1600);
    this.tone(o, t, 0.6, 'sawtooth', scale > 1.2 ? 45 : 60, 120, 0.15, 0.05);
  }

  landing(pos, scale, own) {
    const o = this.out(own ? null : pos, 0.8, own ? 0.7 : 1);
    if (!o) return;
    const t = this.ctx.currentTime;
    this.tone(o, t, 0.5, 'sine', scale > 1.2 ? 50 : 70, 24, 1);
    this.noiseBurst(o, t, 0.45, 'lowpass', 700, 0.6, 0.7, 120);
    this.tone(o, t + 0.02, 0.15, 'triangle', 260, 180, 0.1); // metal
  }

  hitTick() {
    const o = this.out(null, 0.1, 0.3);
    if (!o) return;
    this.tone(o, this.ctx.currentTime, 0.06, 'triangle', 1900, 1700, 0.5, 0.002);
  }

  hurt() {
    const o = this.out(null, 0.3, 0.5);
    if (!o) return;
    const t = this.ctx.currentTime;
    this.tone(o, t, 0.25, 'sine', 140, 60, 0.6);
    this.noiseBurst(o, t, 0.2, 'lowpass', 900, 0.6, 0.3);
  }

  beep(freq) {
    const o = this.out(null, 0.15, 0.25);
    if (!o) return;
    this.tone(o, this.ctx.currentTime, 0.1, 'square', freq, freq, 0.4, 0.002);
  }

  chime(notes) {
    const o = this.out(null, notes.length * 0.12 + 0.6, 0.3);
    if (!o) return;
    const t = this.ctx.currentTime;
    notes.forEach((f, i) => this.tone(o, t + i * 0.12, 0.5, 'triangle', f, f, 0.5, 0.01));
  }
}
