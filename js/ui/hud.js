import { VERSION } from '../version.js';
import * as THREE from 'three';
import { CONFIG } from '../config.js';
import { EFFECTS } from '../game/defs.js';

// Small line icons for status effects (24x24, drawn in currentColor)
const FX_ICONS = {
  speed: '<path d="M5 6l6 6-6 6M12 6l6 6-6 6"/>',
  shield: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/>',
  lifesteal: '<path d="M12 3c3 4 6 7.5 6 11a6 6 0 0 1-12 0c0-3.5 3-7 6-11z"/><path d="M12 11v6M9 14h6"/>',
  slamHeal: '<path d="M12 3v10M8 9l4 4 4-4M4 19h16"/><path d="M18 4v4M16 6h4"/>',
  slow: '<path d="M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9"/>',
  frozen: '<path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7M9 4l3 2 3-2M9 20l3-2 3 2"/>',
  rust: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>',
  poison: '<path d="M12 3c3 4 6 7.5 6 11a6 6 0 0 1-12 0c0-3.5 3-7 6-11z"/><path d="M10 12l4 4M14 12l-4 4"/>',
};
const fxSvg = (id) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${FX_ICONS[id] || '<circle cx="12" cy="12" r="6"/>'}</svg>`;
const _dirV = new THREE.Vector3();

const $ = (id) => document.getElementById(id);
const _v = new THREE.Vector3();
const _p = { x: 0, y: 0, z: 0 };

export class Hud {
  constructor(view, map) {
    this.view = view;
    this.map = map;
    this.el = {
      hud: $('hud'), fps: $('fps'), scoreBlue: $('score-blue'), scoreRed: $('score-red'),
      barBlue: $('bar-blue'), barRed: $('bar-red'), points: $('points'),
      hpFill: $('hp-fill'), hpText: $('hp-text'), shieldBar: $('shield-bar'), shieldFill: $('shield-fill'), shieldText: $('shield-text'), mechName: $('mech-name'),
      titanFill: $('titan-fill'), titanText: $('titan-text'),
      hit: $('hitmarker'), dmg: $('damage-flash'), labels: $('labels'), feed: $('feed'),
      banner: $('banner'), sd: $('selfdestruct'), ammo: $('ammo'),
      fireAmmo: [$('ammo-0'), $('ammo-1')],
      mag: [$('mag-0'), $('mag-1')], seg: [$('wheel-seg-0'), $('wheel-seg-1')],
      jumpBtn: $('jump-btn'), titanGauge: $('titan-gauge'), titanArc: $('titan-arc'), titanPct: $('titan-pct'),
    };
    this.minimap = $('minimap');
    this.mctx = this.minimap.getContext('2d');
    this.labelPool = [];
    this.fpsFrames = 0;
    this.fpsTime = 0;
    this.slowT = 0;
    this.hitT = 0;
    this.dmgT = 0;
    this.bannerT = 0;
  }

  attach(game, pilot) {
    this.game = game;
    this.pilot = pilot;
    // Colours are relative to the viewer: own team always blue, the enemy always red
    this.rel = (team) => (team === pilot.team ? 0 : 1);
    this.buildSlots(game, pilot);
    this.locked = null;
    this.cycled = new Set();
    if (!this.lockListen) { this.lockListen = true; window.addEventListener('shazbots:lock', () => { this.lockReq = true; }); }
    this.el.feed.innerHTML = '';
    this.el.banner.classList.remove('show');
    this.buildMinimapBase();

    this.el.points.innerHTML = '';
    this.pointEls = game.points.map((pt) => {
      const d = document.createElement('div');
      d.className = 'cp';
      d.innerHTML = `<span>${pt.id}</span>`;
      this.el.points.appendChild(d);
      return d;
    });

    game.on('damage', (target, amount, attacker) => {
      if (attacker && attacker === pilot.mech && target.team !== pilot.team) {
        this.hitT = 0.12;
        // running damage total for the current attack on this enemy
        if (this.dmgTarget !== target) { this.dmgTarget = target; this.dmgSum = 0; }
        this.dmgSum += amount;
        this.dmgLast = game.time;
      }
      if (target === pilot.mech) this.dmgT = 0.35;
    });
    game.on('mechDestroyed', (mech, attacker) => {
      const name = (m) => `<b style="color:${CONFIG.teams[this.rel(m.team)].css}">${m.pilot.name}</b>`;
      const text = attacker && attacker !== mech ? `${name(attacker)} ⟶ ${name(mech)}` : `${name(mech)} hat sich selbst zerstört`;
      this.feed(text);
    });
    game.on('pointOwner', (pt) => {
      if (pt.owner >= 0) this.banner(`${pt.owner === pilot.team ? 'Wir haben' : 'Gegner hat'} Punkt ${pt.id} erobert`, CONFIG.teams[this.rel(pt.owner)].css);
      else this.banner(`Punkt ${pt.id} neutralisiert`, '#ffffff');
    });
    game.on('titanReady', (p) => {
      if (p === pilot) this.banner('Titan bereit! Wähle ihn beim nächsten Einsatz.', '#ffd23f');
    });
  }

  // One robot head per player: own team left (blue), enemy right (red); greyed while choosing
  // a robot or waiting to respawn, faded when out of robots
  buildSlots(game, pilot) {
    const head = (c) => `<svg viewBox="0 0 16 16"><rect x="7" y="0.5" width="2" height="3" fill="${c}"/><rect x="2.5" y="3" width="11" height="9" rx="2.5" fill="${c}"/><rect x="4.5" y="6" width="7" height="2.6" rx="1.2" fill="#0d1218"/><rect x="5" y="12.3" width="6" height="3" rx="1" fill="${c}" opacity="0.7"/></svg>`;
    this.slotEls = [];
    for (const [id, mine] of [['slots-blue', true], ['slots-red', false]]) {
      const box = document.getElementById(id);
      box.innerHTML = '';
      const css = CONFIG.teams[mine ? 0 : 1].css;
      const team = game.pilots.filter((p) => (p.team === pilot.team) === mine);
      if (mine) team.sort((a, b) => (a === pilot ? -1 : b === pilot ? 1 : 0));
      for (const p of team) {
        const el = document.createElement('div');
        el.className = 'slot' + (p === pilot ? ' me' : '');
        el.title = p.name;
        el.innerHTML = head(css);
        box.appendChild(el);
        this.slotEls.push({ pilot: p, el });
      }
    }
    // the own player sits next to the score, enemies mirror that
    document.getElementById('slots-blue').style.flexDirection = 'row-reverse';
  }

  feed(html) {
    const d = document.createElement('div');
    d.innerHTML = html;
    this.el.feed.prepend(d);
    while (this.el.feed.children.length > 5) this.el.feed.lastChild.remove();
    setTimeout(() => d.remove(), 6000);
  }

  banner(text, color) {
    this.el.banner.textContent = text;
    this.el.banner.style.color = color;
    this.el.banner.classList.add('show');
    this.bannerT = 3;
  }

  // Static minimap layer, oriented so the own team always advances upwards.
  buildMinimapBase() {
    const size = this.minimap.width;
    const base = document.createElement('canvas');
    base.width = base.height = size;
    const g = base.getContext('2d');
    g.fillStyle = 'rgba(30,36,44,0.75)';
    g.fillRect(0, 0, size, size);
    g.fillStyle = 'rgba(190,198,208,0.85)';
    for (const o of this.map.objects) {
      if (!['building', 'box', 'tank'].includes(o.kind)) continue;
      const w = o.kind === 'tank' ? o.r * 2 : o.w, d = o.kind === 'tank' ? o.r * 2 : o.d;
      const a = this.toMap(o.x - w / 2, o.z - d / 2), b = this.toMap(o.x + w / 2, o.z + d / 2);
      g.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    }
    this.minimapBase = base;
  }

  toMap(x, z) {
    const size = this.minimap.width;
    const B = this.map.bounds;
    const extent = Math.max(B.maxX - B.minX, B.maxZ - B.minZ);
    const flip = this.pilot && this.pilot.team === 1 ? -1 : 1;
    return { x: size / 2 - flip * (x / extent) * size, y: size / 2 - flip * (z / extent) * size };
  }

  drawMinimap() {
    const g = this.mctx, game = this.game, size = this.minimap.width;
    g.clearRect(0, 0, size, size);
    g.drawImage(this.minimapBase, 0, 0);
    for (const pt of game.points) {
      const p = this.toMap(pt.x, pt.z);
      g.fillStyle = pt.owner >= 0 ? CONFIG.teams[this.rel(pt.owner)].css : '#e8e8e8';
      g.globalAlpha = 0.35;
      g.beginPath(); g.arc(p.x, p.y, (pt.radius / 480) * size, 0, Math.PI * 2); g.fill();
      g.globalAlpha = 1;
      g.font = 'bold 10px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(pt.id, p.x, p.y);
    }
    const me = this.pilot.mech;
    for (const m of game.mechs) {
      if (!m.alive) continue;
      const ally = m.team === this.pilot.team;
      if (!ally && m !== this.target && game.time - m.spotted[this.pilot.team] > 0.6) continue;
      const p = this.toMap(m.pos.x, m.pos.z);
      g.fillStyle = CONFIG.teams[this.rel(m.team)].css;
      if (m === me) {
        const flip = this.pilot.team === 1 ? -1 : 1;
        const a = -m.yaw;
        g.save(); g.translate(p.x, p.y); g.rotate(flip === 1 ? a + Math.PI : a);
        g.fillStyle = '#ffffff';
        g.beginPath(); g.moveTo(0, -6); g.lineTo(4, 4); g.lineTo(-4, 4); g.closePath(); g.fill();
        g.restore();
      } else {
        g.beginPath(); g.arc(p.x, p.y, m.type.titan ? 4 : 3, 0, Math.PI * 2); g.fill();
      }
    }
  }

  update(dt) {
    // FPS
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      const fps = Math.round(this.fpsFrames / this.fpsTime);
      this.el.fps.textContent = `${fps} FPS · ${this.view.quality.label} · ${this.view.renderSize()} · v${VERSION}`;
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }
    const game = this.game;
    if (!game) return;
    const mech = this.pilot.mech;

    this.hitT -= dt;
    this.el.hit.classList.toggle('show', this.hitT > 0);
    this.dmgT -= dt;
    this.el.dmg.style.opacity = Math.max(0, this.dmgT * 1.6).toFixed(2);
    if (this.bannerT > 0) {
      this.bannerT -= dt;
      if (this.bannerT <= 0) this.el.banner.classList.remove('show');
    }

    this.updateTarget();
    this.updateLabels();

    this.slowT -= dt;
    if (this.slowT > 0) return;
    this.slowT = 0.1;

    this.renderEffects($('fx-self'), this.pilot.mech);
    this.renderEffects($('fx-target'), this.target);

    // Team points (own team left in blue) + player slots
    const own = this.pilot.team, max = CONFIG.teamPoints;
    const tp = [game.teamPoints[own], game.teamPoints[1 - own]];
    this.el.scoreBlue.textContent = Math.ceil(tp[0]);
    this.el.scoreRed.textContent = Math.ceil(tp[1]);
    this.el.barBlue.style.width = `${(tp[0] / max) * 100}%`;
    this.el.barRed.style.width = `${(tp[1] / max) * 100}%`;
    for (const s of this.slotEls) {
      const st = s.pilot.state;
      s.el.classList.toggle("away", st === "selecting" || st === "dead");
      s.el.classList.toggle("out", st === "out");
    }
    game.points.forEach((pt, i) => {
      const el = this.pointEls[i];
      const team = pt.progress < 0 ? 0 : 1;
      const pct = Math.abs(pt.progress) * 100;
      el.style.background = `conic-gradient(${CONFIG.teams[this.rel(team)].css} ${pct}%, rgba(20,26,34,0.7) 0)`;
      el.classList.toggle('owned', pt.owner >= 0);
      el.classList.toggle('contested', pt.contested);
    });

    // Robot status
    if (mech) {
      const hp = Math.max(0, mech.hp);
      this.el.mechName.textContent = `${mech.type.name}${mech.alive ? '' : ' – zerstört'}`;
      this.el.hpFill.style.width = `${(hp / mech.maxHp) * 100}%`;
      this.el.hpText.textContent = `${Math.ceil(hp)} / ${mech.maxHp}`;
      this.el.shieldBar.classList.toggle('hidden', !mech.shieldMax);
      if (mech.shieldMax) {
        this.el.shieldFill.style.width = `${(mech.shield / mech.shieldMax) * 100}%`;
        this.el.shieldText.textContent = `Schild ${Math.ceil(mech.shield)}`;
      }
      const groups = [0, 1].map((g) => mech.weapons.filter((w) => w.group === g));
      const ammoText = groups.map((ws, g) => {
        const reloading = ws.some((w) => w.reloadT > 0);
        // Magazine fill: rounds left, or reload progress while reloading
        let frac = 0;
        if (ws.length) {
          frac = reloading
            ? Math.min(...ws.filter((w) => w.reloadT > 0).map((w) => 1 - w.reloadT / w.def.reload))
            : ws.reduce((s, w) => s + w.ammo, 0) / ws.reduce((s, w) => s + w.def.magazine, 0);
        }
        const m = this.el.mag[g], y0 = +m.dataset.y0, y1 = +m.dataset.y1;
        const h = (y1 - y0) * Math.max(0, Math.min(1, frac));
        m.setAttribute('y', (y1 - h).toFixed(1));
        m.setAttribute('height', h.toFixed(1));
        this.el.seg[g].classList.toggle('reloading', reloading);
        return reloading ? '↻' : `${ws.reduce((s, w) => s + w.ammo, 0)}`;
      });
      this.el.fireAmmo[0].textContent = ammoText[0];
      this.el.fireAmmo[1].textContent = ammoText[1];
      this.el.ammo.textContent = `LMB ${ammoText[0]}  ·  RMB ${ammoText[1]}`;
      if (mech.alive && mech.selfDestructT >= 0) {
        this.el.sd.textContent = `Selbstzerstörung in ${mech.selfDestructT.toFixed(1)} s`;
        this.el.sd.classList.remove('hidden');
      } else this.el.sd.classList.add('hidden');
    }
    const p = this.pilot;
    this.el.titanFill.style.width = `${(p.titanUsed ? 0 : p.titanCharge) * 100}%`;
    this.el.titanText.textContent = p.titanUsed ? 'Titan eingesetzt' : p.titanCharge >= 1 ? 'Titan bereit' : `Titan ${Math.floor(p.titanCharge * 100)}%`;
    const charge = p.titanUsed ? 0 : p.titanCharge;
    this.el.titanArc.style.strokeDashoffset = `${263.9 * (1 - charge)}`;
    this.el.titanPct.textContent = p.titanUsed ? '–' : `${Math.floor(charge * 100)}%`;
    this.el.titanGauge.classList.toggle('ready', p.titanReady());
    const alive = !!mech && mech.alive;
    this.el.jumpBtn.classList.toggle('air', alive && !mech.grounded && !mech.slamming);
    this.el.jumpBtn.classList.toggle('cooldown', alive && mech.slamming);

    this.drawMinimap();
  }

  // Enemy under the crosshair (camera ray) gets a thin frame; its effects show on the left
  updateTarget() {
    const game = this.game, me = this.pilot.mech, box = $('target-box');
    let t = null, aimed = null;
    if (me?.alive) {
      const cam = this.view.camera;
      cam.getWorldDirection(_dirV);
      // without pressing anything, the enemy under or closest to the crosshair is framed
      aimed = game.aimTarget(me, cam.position, _dirV);
      // a locked target stays selected while it lives and the crosshair stays within ~25°
      const L = this.locked;
      if (L) {
        L.center(_v).sub(cam.position).normalize();
        if (!L.alive || _v.dot(_dirV) < Math.cos(0.44)) { this.locked = null; this.cycled.clear(); }
      }
      if (this.lockReq) {
        // presses step outwards from the crosshair through all enemies within ~20° of it:
        // each press takes the closest one not picked yet; after the last one it starts over.
        // With a single enemy around, a second press releases.
        const near = game.aimTargets(me, cam.position, _dirV);
        if (!this.locked) this.cycled.clear();
        let next = near.find((e) => !this.cycled.has(e));
        if (!next) { this.cycled.clear(); next = near[0]; }
        if (!next || (next === this.locked && near.length === 1)) { this.locked = null; this.cycled.clear(); }
        else { this.locked = next; this.cycled.add(next); }
      }
      t = this.locked || aimed;
    } else this.locked = null;
    this.lockReq = false;
    this.target = t;
    box.classList.toggle("locked", !!this.locked);
    $("wheel-lock").classList.toggle("active", !!this.locked);
    // damage counter: reset when aiming at someone else, fade 2 s after the last hit
    const sumEl = $('dmg-sum');
    if (this.dmgTarget && ((t && t !== this.dmgTarget) || !this.dmgTarget.alive || game.time - this.dmgLast > 2)) this.dmgTarget = null;
    sumEl.textContent = this.dmgTarget && t === this.dmgTarget ? Math.round(this.dmgSum) : '';
    if (!t) { box.classList.add('hidden'); return; }
    // frame from projected foot and head points; width from the robot's proportions
    _v.copy(t.pos);
    this.view.project(_v, _p);
    const bx = _p.x, by = _p.y;
    _v.y += t.height * 1.15;
    this.view.project(_v, _p);
    const h = Math.max(16, by - _p.y), w = Math.max(14, h * 0.75);
    box.classList.remove('hidden');
    box.style.left = `${bx - w / 2}px`;
    box.style.top = `${_p.y}px`;
    box.style.width = `${w}px`;
    box.style.height = `${h}px`;
  }

  // Effect column: icon (blue = buff, red = debuff) plus a small remaining-seconds number
  renderEffects(el, mech) {
    const list = mech?.alive ? mech.effects : [];
    const key = list.map((e) => e.id + (e.until == null ? '' : Math.ceil(e.until - this.game.time))).join('|');
    if (el._key === key) return;
    el._key = key;
    el.innerHTML = list.map((e) => {
      const def = EFFECTS[e.id] || { name: e.id, good: true };
      const secs = e.until == null ? '' : `<small>${Math.max(0, Math.ceil(e.until - this.game.time))}s</small>`;
      return `<div class="fx ${def.good ? 'good' : 'bad'}" title="${def.name}">${fxSvg(e.id)}${secs}</div>`;
    }).join('');
  }

  updateLabels() {
    const game = this.game, me = this.pilot.mech;
    let n = 0;
    for (const m of game.mechs) {
      if (!m.alive || m === me) continue;
      const ally = m.team === this.pilot.team;
      if (!ally && m !== this.target && game.time - m.spotted[this.pilot.team] > 0.6) continue;
      _v.lerpVectors(m.prevPos, m.pos, 1);
      _v.y += m.height * 1.12;
      this.view.project(_v, _p);
      if (_p.z > 1 || _p.x < -50 || _p.y < -50 || _p.x > window.innerWidth + 50 || _p.y > window.innerHeight + 50) continue;
      let el = this.labelPool[n];
      if (!el) {
        el = document.createElement('div');
        el.className = 'mlabel';
        el.innerHTML = '<div class="n"></div><div class="s"><div></div></div><div class="b"><div></div><span></span></div>';
        this.el.labels.appendChild(el);
        this.labelPool.push(el);
      }
      n++;
      el.style.display = '';
      el.style.transform = `translate(${_p.x.toFixed(1)}px, ${_p.y.toFixed(1)}px) translate(-50%, -100%)`;
      el.firstChild.textContent = m.pilot.name;
      el.firstChild.style.color = CONFIG.teams[this.rel(m.team)].css;
      // the aimed-at / locked enemy gets a bigger bar with shield and hit points
      const tg = m === this.target;
      el.classList.toggle('targeted', tg);
      el.classList.toggle('locked', tg && m === this.locked);
      const sh = el.children[1];
      sh.style.display = tg && m.shieldMax ? '' : 'none';
      if (tg && m.shieldMax) sh.firstChild.style.width = `${(m.shield / m.shieldMax) * 100}%`;
      el.lastChild.lastChild.textContent = tg ? Math.ceil(Math.max(0, m.hp)) : '';
      const bar = el.lastChild.firstChild;
      bar.style.width = `${(m.hp / m.maxHp) * 100}%`;
      bar.style.background = CONFIG.teams[this.rel(m.team)].css;
    }
    for (let i = n; i < this.labelPool.length; i++) {
      const el = this.labelPool[i];
      el.style.display = 'none';
      el.classList.remove('targeted', 'locked');
    }
  }
}
