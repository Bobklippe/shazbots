import { CONFIG } from '../config.js';

// Placeholder content. Real weapons, damage types and the hangar will be designed later.
export const WEAPON_TYPES = {
  placeholderCannon: {
    name: 'Platzhalter-Kanone',
    damage: 55,
    rate: 6,          // shots per second
    speed: 420,       // projectile speed m/s
    range: 500,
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
    range: 500,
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

// Drones: a small companion that hovers at the robot's shoulder. Exchangeable like weapons.
// Levels 1-12; abilities unlock at fixed levels. The gun gains +10 % of its base damage per level.
export const DRONE_TYPES = {
  warden: {
    id: 'warden',
    name: 'Wächter-Drohne',
    maxLevel: 12,
    gun: {
      name: 'Drohnen-Laser',
      damage: 5.5,        // level 1, per shot (10 % of the placeholder cannon)
      perLevel: 0.1,      // +10 % of the base damage per level above 1
      rate: 10,
      speed: 650,
      range: 500,
      spread: 0.012,
      tracerColor: 0x4dff70,
      tracerLength: 6,
      tracerWidth: 0.22,
      laser: true,
    },
    // level: ability unlocked at that level
    abilities: [
      { level: 1, id: 'gun' },
      { level: 3, id: 'speed', value: 0.05 },       // +5 % walking and jumping speed
      { level: 6, id: 'shield', value: 0.1, delay: 5, regenTime: 4 }, // 10 % of max HP
      { level: 9, id: 'lifesteal', value: 0.1 },    // 10 % of drone damage heals the robot
      { level: 12, id: 'slamHeal' },                // landing area damage heals the robot
    ],
  },
};

// Status effects on robots. good: shown blue (buff), otherwise red (debuff).
// Robots carry a list of { id, until } (until = game time, null = permanent).
export const EFFECTS = {
  speed:     { name: 'Tempo',            good: true },
  shield:    { name: 'Schild',           good: true },
  lifesteal: { name: 'Lebensraub',       good: true },
  slamHeal:  { name: 'Aufprall-Heilung', good: true },
  slow:      { name: 'Verlangsamt',      good: false },
  frozen:    { name: 'Eingefroren',      good: false },
  rust:      { name: 'Verrostet',        good: false },
  poison:    { name: 'Vergiftet',        good: false },
};
