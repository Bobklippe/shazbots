import { CONFIG, TICK } from './config.js';
import { createCityMap } from './game/cityMap.js';
import { Game } from './game/game.js';
import { View, presetGfx } from './render/view.js';
import { InputManager } from './input/input.js';
import { setupTouch } from './input/touch.js';
import { setupDesktop } from './input/desktop.js';
import { PlayerController } from './input/player.js';
import { BotController } from './ai/bot.js';
import { Hud } from './ui/hud.js';
import { Screens } from './ui/screens.js';
import { installAutoFullscreen } from './ui/fullscreen.js';
import { applyLayout, sanitizeLayout, DEFAULT_OPACITY } from './ui/touchLayout.js';
import { LayoutEditor } from './ui/layoutEditor.js';
import { AudioSystem } from './render/audio.js';

const BOT_NAMES = ['Kestrel', 'Ironbark', 'Vesper', 'Talon', 'Rook', 'Quill', 'Brakka', 'Moth', 'Cinder', 'Juno', 'Pike', 'Sable'];
const SETTINGS_KEY = 'shazbots.settings';
const DEFAULTS_REV = 1; // raise when changed defaults should replace saved values once

const canvas = document.getElementById('game');
const isTouch = matchMedia('(pointer: coarse)').matches;

function loadSettings() {
  const s = {
    quality: 'hd',
    touchLookX: 4,
    touchLookY: 3,
    touchLookLinked: false,
    lookSensitivityMouse: CONFIG.lookSensitivityMouse,
    volume: 0.7,
  };
  const defaults = { quality: s.quality, touchLookX: s.touchLookX, touchLookY: s.touchLookY };
  try { Object.assign(s, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); } catch { /* ignore */ }
  // New default values take over once from older saved settings; later changes are kept
  if ((s.defaultsRev ?? 0) < DEFAULTS_REV) Object.assign(s, defaults, { defaultsRev: DEFAULTS_REV });
  // Graphics: individual options, filled from the chosen preset where missing
  s.gfx = { ...presetGfx(s.quality), ...(s.gfx || {}) };
  if (![0, 30, 60].includes(s.fpsCap)) s.fpsCap = 0;
  if (typeof s.autoRes !== 'boolean') s.autoRes = true;
  s.touchLayout = sanitizeLayout(s.touchLayout);
  if (!Number.isFinite(s.touchOpacity)) s.touchOpacity = DEFAULT_OPACITY;
  return s;
}
const settings = loadSettings();
const saveSettings = () => {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* ignore */ }
};

installAutoFullscreen();
// block page gestures, except native scrolling inside menus (sliders block their own)
document.addEventListener('touchmove', (e) => { if (!e.target.closest?.('.screen')) e.preventDefault(); }, { passive: false });
document.addEventListener('gesturestart', (e) => e.preventDefault());

const map = createCityMap();
const view = new View(canvas, map);
view.setGraphics(settings.gfx);
view.setAutoRes(settings.autoRes, settings.fpsCap || 60);

const input = new InputManager(settings);
input.onTouchMode = (on) => document.body.classList.toggle('touch', on);
input.setTouchMode(isTouch);
const touch = setupTouch(input);
const relayout = () => applyLayout(settings.touchLayout, settings.touchOpacity);
relayout();
window.addEventListener('resize', relayout);
window.visualViewport?.addEventListener('resize', relayout);

const hud = new Hud(view, map);
const audio = new AudioSystem(settings);
let game, player, local;
let paused = false;

const desktop = setupDesktop(input, canvas, {
  onUnlock: () => {
    if (!input.touchMode && local && local.state === 'alive' && !screens.blocking && !game.over) screens.openMenu();
  },
  onSelfDestruct: () => player.requestSelfDestruct(),
  canLock: () => !screens.blocking,
});

const lockIfDesktop = () => {
  if (!input.touchMode) canvas.requestPointerLock?.()?.catch?.(() => {});
};

const editor = new LayoutEditor({ settings, save: saveSettings, onClose: () => touch.reset() });

const screens = new Screens({
  onEditLayout: () => { touch.reset(); editor.open(); },
  settings,
  saveSettings,
  view,
  onNewMatch: () => newMatch(),
  onSelfDestruct: () => player.requestSelfDestruct(),
  onMenuChange: (open) => {
    paused = open;
    input.releaseAll();
    touch.reset();
    if (open) desktop.unlock();
    else lockIfDesktop();
  },
  onPicked: lockIfDesktop,
});

function newMatch() {
  game = new Game(map);
  player = new PlayerController(input);
  local = game.addPilot({ name: 'Du', team: 0, controller: player, hangar: CONFIG.playerHangar, drone: CONFIG.playerDrone, isLocal: true });
  const names = [...BOT_NAMES].sort(() => Math.random() - 0.5);
  for (let i = 1; i < CONFIG.teamSize; i++) {
    game.addPilot({ name: names.pop(), team: 0, controller: new BotController(0.45 + Math.random() * 0.35), hangar: CONFIG.botHangar, drone: CONFIG.botDrone, isBot: true });
  }
  for (let i = 0; i < CONFIG.teamSize; i++) {
    game.addPilot({ name: names.pop(), team: 1, controller: new BotController(0.45 + Math.random() * 0.35), hangar: CONFIG.botHangar, drone: CONFIG.botDrone, isBot: true });
  }
  view.attachGame(game, local, player);
  audio.attachGame(game, local);
  hud.attach(game, local);
  screens.attach(game, local);
  input.releaseAll();
  touch.reset();
  paused = false;
  acc = 0;
}

let last = performance.now();
let acc = 0;

function frame(now) {
  requestAnimationFrame(frame);
  // optional frame-rate cap (steadier and cooler on weak phones); 1 ms slack for vsync jitter
  if (settings.fpsCap && now - last < 1000 / settings.fpsCap - 1) return;
  let dt = (now - last) / 1000;
  last = now;
  if (dt > 0.1) dt = 0.1;

  const playing = local.state === 'alive' && !paused && !screens.blocking && !game.over;
  input.enabled = playing;
  document.body.classList.toggle('playing', playing);
  if (!playing && desktop.locked() && screens.blocking) desktop.unlock();

  if (!paused) {
    if (playing) player.frame();
    else input.consumeLook();
    acc += dt;
    let steps = 0;
    while (acc >= TICK && steps++ < 8) {
      game.step(TICK);
      acc -= TICK;
    }
    if (acc > TICK) acc = 0;
  }

  view.render(acc / TICK, dt);
  audio.update(view.camera);
  hud.update(dt);
  screens.update(dt);
}

newMatch();
// Debug handle for the browser console
window.shazbots = { get game() { return game; }, get local() { return local; }, view, audio };
document.getElementById('loading').remove();
document.getElementById('hud').classList.remove('hidden');
requestAnimationFrame(frame);
