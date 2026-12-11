// Central tuning values. Everything gameplay-relevant that might need tweaking lives here.
export const CONFIG = {
  // Reference height of a standard robot in meters (guide value 8–12 m).
  mechHeight: 10,
  titanScale: 1.6,

  tickRate: 60,
  teamSize: 6,

  playerHangar: ['strider', 'strider', 'strider', 'strider', 'strider'],
  botHangar: ['strider', 'strider', 'strider', 'strider', 'strider'],
  titanType: 'colossus',
  // Testing aid: the human player can pick the titan at any time, as often as wanted.
  titanAlwaysAvailable: false,

  // Titan charge: fraction gained per point of damage dealt and per second alive.
  titanChargePerDamage: 1 / 9000,
  titanChargePerSecond: 1 / 240,

  // Team points: each team starts with teamPoints. Every point held by the enemy drains
  // drainPerPoint per second, every enemy capture costs captureLoss at once. 0 = defeat.
  teamPoints: 1000,
  drainPerPoint: 1,
  captureLoss: 40,
  respawnDelay: 2.5,
  captureRatePerMech: 1 / 7, // progress per second per robot (progress range -1..1)
  selfDestructDelay: 3,

  // High arc jump (all robots and titans): ~38 m apex, ~135 m range on flat ground.
  // airControl: steering acceleration in the air (m/s²), capped at airSpeed horizontally.
  // slam: downward speed (m/s) when the jump is cancelled with a second press.
  jump: { up: 40, forward: 36, gravity: 21, airControl: 10, airSpeed: 40, cooldown: 0.3, slam: 55 },
  // Landing after a jump damages enemies around: full damage in the centre, edge share at the
  // radius; titans deal titanMul times as much. cooldown: seconds between two landing blasts.
  landingBlast: { radius: 50, damage: 1200, edge: 0.4, titanMul: 2, cooldown: 4 },

  // Drones (type id from DRONE_TYPES and level 1-12)
  playerDrone: { type: 'warden', level: 12 },
  botDrone: { type: 'warden', level: 6 },

  mapSeed: 1337,

  teams: [
    { name: 'Blau', color: 0x3d8bff, css: '#3d8bff' },
    { name: 'Rot', color: 0xff5340, css: '#ff5340' },
  ],

  lookSensitivityTouch: 0.0055, // radians per CSS pixel
  lookSensitivityMouse: 0.0022,
};

export const TICK = 1 / CONFIG.tickRate;
