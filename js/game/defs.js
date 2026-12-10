import { CONFIG } from '../config.js';

// Placeholder content. Real weapons, damage types and the hangar will be designed later.
export const WEAPON_TYPES = {
  placeholderCannon: {
    name: 'Platzhalter-Kanone',
    damage: 55,
    rate: 6,          // shots per second
    speed: 420,       // projectile speed m/s
    range: 550,
    spread: 0.008,    // radians
    magazine: 40,
    reload: 3,
    tracerColor: 0xffd27a,
    tracerLength: 7,
    tracerWidth: 0.35,
  },
  placeholderHeavy: {
    name: 'Platzhalter-Schwerkanone',
    damage: 210,
    rate: 2.5,
    speed: 380,
    range: 600,
    spread: 0.004,
    magazine: 20,
    reload: 3.5,
    tracerColor: 0x9fe8ff,
    tracerLength: 10,
    tracerWidth: 0.7,
  },
};

const H = CONFIG.mechHeight;

// Mounts are given in model units (robot height 10) and scaled with the robot height.
export const MECH_TYPES = {
  strider: {
    id: 'strider',
    name: 'Strider',
    titan: false,
    height: H,
    radius: 0.32 * H,
    hp: 4200,
    speed: 11,
    accel: 28,
    weapons: [
      { weapon: 'placeholderCannon', group: 0, mount: [-2.9, 7.3, -4.4] },
      { weapon: 'placeholderCannon', group: 1, mount: [2.9, 7.3, -4.4] },
    ],
  },
  colossus: {
    id: 'colossus',
    name: 'Colossus',
    titan: true,
    height: H * CONFIG.titanScale,
    radius: 0.32 * H * CONFIG.titanScale,
    hp: 16000,
    speed: 8.5,
    accel: 18,
    weapons: [
      { weapon: 'placeholderHeavy', group: 0, mount: [-2.9, 7.3, -4.4] },
      { weapon: 'placeholderHeavy', group: 1, mount: [2.9, 7.3, -4.4] },
    ],
  },
};
