import { CONFIG } from '../config.js';
import { MECH_TYPES } from '../game/defs.js';
import { QUALITY_LEVELS, GFX_OPTIONS, presetGfx, matchPreset } from '../render/view.js';
import { lookFactor } from '../input/input.js';
import { enhanceSliders } from './sliders.js';

const $ = (id) => document.getElementById(id);

// Readout for the look sensitivity scale, e.g. "×2.5" or "÷3.0"
function factorText(v) {
  const f = lookFactor(v);
  return f >= 1 ? `×${f.toFixed(1)}` : `÷${(1 / f).toFixed(1)}`;
}

// Robot selection, pause menu and end screen.
export class Screens {
  constructor({ settings, saveSettings, view, onNewMatch, onSelfDestruct, onMenuChange, onPicked, onEditLayout }) {
    this.onPicked = onPicked;
    this.settings = settings;
    this.saveSettings = saveSettings;
    this.view = view;
    this.onNewMatch = onNewMatch;
    this.onSelfDestruct = onSelfDestruct;
    this.onMenuChange = onMenuChange;
    this.menuOpen = false;
    this.refreshT = 0;

    $('menu-btn').addEventListener('click', () => this.openMenu());
    $('btn-resume').addEventListener('click', () => this.closeMenu());
    $('menu-close').addEventListener('click', () => this.closeMenu());
    $('btn-layout').addEventListener('click', () => onEditLayout());
    $('btn-selfdestruct').addEventListener('click', () => { this.onSelfDestruct(); this.closeMenu(); });
    $('btn-newmatch').addEventListener('click', () => { this.closeMenu(); this.onNewMatch(); });
    $('btn-again').addEventListener('click', () => this.onNewMatch());

    // Graphics: presets fill in every option; each option can then be changed on its own
    const applyGfx = () => {
      settings.quality = matchPreset(settings.gfx) ?? 'custom';
      view.setGraphics(settings.gfx);
      saveSettings();
      this.syncMenu();
    };
    const segButton = (box, text, data, onClick) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.dataset.v = data;
      b.addEventListener('click', onClick);
      box.appendChild(b);
    };
    const qbox = $('quality-options');
    for (const q of QUALITY_LEVELS) {
      segButton(qbox, q.label, q.id, () => { settings.gfx = presetGfx(q.id); applyGfx(); });
    }
    const details = $('gfx-details');
    for (const o of GFX_OPTIONS) {
      const label = document.createElement('label');
      label.textContent = o.label;
      const box = document.createElement('div');
      box.className = 'seg';
      box.dataset.key = o.key;
      for (const [v, text] of o.opts) segButton(box, text, String(v), () => { settings.gfx[o.key] = v; applyGfx(); });
      details.append(label, box);
    }
    $('gfx-toggle').addEventListener('click', () => {
      details.classList.toggle('hidden');
      this.syncMenu();
    });
    for (const [v, text] of [[0, 'Unbegrenzt'], [60, '60'], [30, '30']]) {
      segButton($('fps-options'), text, String(v), () => {
        settings.fpsCap = v;
        view.setAutoRes(settings.autoRes, v || 60);
        saveSettings();
        this.syncMenu();
      });
    }
    // Auto resolution aims at the frame-rate cap (60 when unlimited)
    for (const [v, text] of [[false, 'Aus'], [true, 'An']]) {
      segButton($('autores-options'), text, String(v), () => {
        settings.autoRes = v;
        view.setAutoRes(v, settings.fpsCap || 60);
        saveSettings();
        this.syncMenu();
      });
    }
    const bindSlider = (id, key, base) => {
      const el = $(id);
      el.addEventListener('input', () => {
        settings[key] = base * Number(el.value);
        saveSettings();
      });
    };
    // Touch look sliders; when linked, both axes move together
    const looks = [['look-x', 'touchLookX'], ['look-y', 'touchLookY']];
    looks.forEach(([id, key], i) => {
      $(id).addEventListener('input', (e) => {
        const v = Number(e.target.value);
        settings[key] = v;
        if (settings.touchLookLinked) settings[looks[1 - i][1]] = v;
        saveSettings();
        this.syncLook();
      });
    });
    $('look-link').addEventListener('click', () => {
      settings.touchLookLinked = !settings.touchLookLinked;
      if (settings.touchLookLinked) settings.touchLookY = settings.touchLookX;
      saveSettings();
      this.syncLook();
    });
    enhanceSliders();
    bindSlider('sens-mouse', 'lookSensitivityMouse', CONFIG.lookSensitivityMouse);
    bindSlider('volume', 'volume', 1);
  }

  attach(game, pilot) {
    this.game = game;
    this.pilot = pilot;
    this.firstSelect = true;
    this.shownState = null;
    $('end-screen').classList.add('hidden');
    $('select-screen').classList.add('hidden');
    game.on('matchOver', (winner) => this.showEnd(winner));
  }

  get blocking() {
    return this.menuOpen || !$('select-screen').classList.contains('hidden') || !$('end-screen').classList.contains('hidden');
  }

  openMenu() {
    if (this.menuOpen) return;
    this.menuOpen = true;
    this.syncMenu();
    $('menu-screen').classList.remove('hidden');
    this.onMenuChange(true);
  }

  closeMenu() {
    if (!this.menuOpen) return;
    this.menuOpen = false;
    $('menu-screen').classList.add('hidden');
    this.onMenuChange(false);
  }

  syncMenu() {
    $('gpu-info').textContent = `Grafikchip: ${this.view.gpuName()}`;
    const s = this.settings;
    for (const b of $('quality-options').children) b.classList.toggle('active', b.dataset.v === s.quality);
    for (const box of $('gfx-details').querySelectorAll('.seg')) {
      for (const b of box.children) b.classList.toggle('active', b.dataset.v === String(s.gfx[box.dataset.key]));
    }
    const open = !$('gfx-details').classList.contains('hidden');
    $('gfx-toggle').textContent = `Grafik im Detail ${open ? '▴' : '▾'}${s.quality === 'custom' ? ' (eigene Einstellung)' : ''}`;
    for (const b of $('fps-options').children) b.classList.toggle('active', b.dataset.v === String(s.fpsCap));
    for (const b of $('autores-options').children) b.classList.toggle('active', b.dataset.v === String(s.autoRes));
    this.syncLook();
    $('sens-mouse').value = (this.settings.lookSensitivityMouse / CONFIG.lookSensitivityMouse).toFixed(2);
    $('volume').value = this.settings.volume;
    $('btn-selfdestruct').disabled = !(this.pilot && this.pilot.state === 'alive');
  }

  syncLook() {
    const s = this.settings;
    for (const [id, key] of [['look-x', 'touchLookX'], ['look-y', 'touchLookY']]) {
      $(id).value = s[key];
      $(`${id}-val`).textContent = factorText(s[key]);
    }
    $('look-link').classList.toggle('active', !!s.touchLookLinked);
    $('look-link').textContent = s.touchLookLinked ? '🔗 Achsen gekoppelt' : '⛓︎ Achsen getrennt';
  }

  update(dt) {
    const p = this.pilot;
    if (!p || this.game.over) return;
    const selecting = p.state === 'selecting';
    const screen = $('select-screen');
    if (selecting && this.shownState !== 'selecting') {
      this.shownState = 'selecting';
      $('select-title').textContent = this.firstSelect ? 'Wähle deinen Roboter' : 'Roboter zerstört – wähle den nächsten';
      this.firstSelect = false;
      this.renderCards();
      screen.classList.remove('hidden');
    } else if (!selecting && this.shownState === 'selecting') {
      this.shownState = p.state;
      screen.classList.add('hidden');
    } else if (!selecting) {
      this.shownState = p.state;
    }
    if (selecting) {
      this.refreshT -= dt;
      if (this.refreshT <= 0) { this.refreshT = 0.5; this.refreshTitanCard(); }
    }
    $('spectate').classList.toggle('hidden', p.state !== 'out');
  }

  renderCards() {
    const p = this.pilot;
    const box = $('robot-cards');
    box.innerHTML = '';
    p.hangar.forEach((h, i) => {
      const type = MECH_TYPES[h.type];
      box.appendChild(this.card(`${i + 1}`, type, h.alive ? 'Bereit' : 'Zerstört', h.alive, () => this.game.requestSpawn(p, i)));
    });
    const c = this.card('T', MECH_TYPES[p.titanType], '', false, () => this.game.requestSpawn(p, 'titan'));
    c.classList.add('titan');
    box.appendChild(c);
    this.titanCard = c;
    this.refreshTitanCard();
  }

  // Updates the titan card in place; rebuilding the cards would swallow taps in progress.
  refreshTitanCard() {
    const p = this.pilot, c = this.titanCard;
    if (!c) return;
    c.querySelector('.status').textContent = p.titanReady() ? 'Bereit!' : p.titanUsed ? 'Eingesetzt' : `Lädt ${Math.floor(p.titanCharge * 100)}%`;
    c.disabled = !p.titanReady();
  }

  card(slot, type, status, enabled, onPick) {
    const d = document.createElement('button');
    d.className = 'rcard';
    d.disabled = !enabled;
    d.innerHTML = `
      <div class="slot">${slot}</div>
      <div class="silhouette${type.titan ? ' big' : ''}"></div>
      <div class="name">${type.name}</div>
      <div class="stats">${type.hp} HP · ${Math.round(type.speed * 3.6)} km/h</div>
      <div class="status">${status}</div>`;
    d.addEventListener('click', () => {
      if (!onPick()) return;
      $('select-screen').classList.add('hidden');
      this.onPicked?.();
    });
    return d;
  }

  showEnd(winner) {
    const p = this.pilot, g = this.game;
    $('select-screen').classList.add('hidden');
    this.closeMenu();
    const title = winner === 2 ? 'Unentschieden' : winner === p.team ? 'Sieg!' : 'Niederlage';
    $('end-title').textContent = title;
    $('end-title').style.color = winner === 2 ? '#fff' : CONFIG.teams[winner === p.team ? 0 : 1].css;
    $('end-stats').innerHTML = `
      <div>Teampunkte: <span style="color:${CONFIG.teams[0].css}">Wir ${Math.ceil(g.teamPoints[p.team])}</span> : <span style="color:${CONFIG.teams[1].css}">${Math.ceil(g.teamPoints[1 - p.team])} Gegner</span></div>
      <div>Abschüsse: ${p.kills} · Verlorene Roboter: ${p.deaths}</div>`;
    $('end-screen').classList.remove('hidden');
  }
}
