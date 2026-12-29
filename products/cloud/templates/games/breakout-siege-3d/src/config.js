export const ARENA = { x: 7.4, z: 11, spawnInterval: 0.76, pickupRadius: 1.18 };
export const PLAYER = { hp: 100, speed: 5.9, radius: 0.42, dashSpeed: 16, dashTime: 0.19, dashCooldown: 2 };
export const ZONES = [
  { name: 'Iron Yard', code: '01', label: 'Freight depot', floor: 0x263542, trim: 0x465464, light: 0x54d8ff, fog: 0x263849,
    covers: [[-4.1, -3.3, 1.65, 2.2], [4.1, 0.9, 1.6, 2.25], [-3.8, 5.6, 1.8, 1.45]] },
  { name: 'Ember Docks', code: '02', label: 'Industrial port', floor: 0x382e30, trim: 0x65504b, light: 0xff9959, fog: 0x3f303a,
    covers: [[-4, -5.1, 1.6, 2.7], [4, -4, 1.9, 1.6], [0, 2, 2.6, 1.4], [4.4, 5.9, 1.6, 1.6]] },
  { name: 'Frost Relay', code: '03', label: 'Mountain uplink', floor: 0x303e49, trim: 0x627684, light: 0x9cbdff, fog: 0x354653,
    covers: [[0, -4.6, 2.5, 1.5], [-4.7, 1.1, 1.45, 3], [4.7, 3.1, 1.5, 2.8]] },
];

export const ENEMIES = {
  rusher: { hp: 31, speed: 3.45, radius: 0.48, range: 0, damage: 11, score: 75, color: 0xff6350 },
  shield: { hp: 56, speed: 2.15, radius: 0.64, range: 5.9, damage: 9, score: 125, color: 0xb995ff },
  heavy: { hp: 108, speed: 1.52, radius: 0.82, range: 7.2, damage: 15, score: 220, color: 0xffa24f },
  boss: { hp: 470, speed: 1.72, radius: 1.19, range: 7.6, damage: 17, score: 1200, color: 0xff4d75 },
};

// Entries are in deployment order. Boss waves arrive at each third checkpoint.
export const WAVES = [
  { name: 'First Contact', units: ['rusher', 'rusher', 'rusher', 'shield', 'rusher', 'rusher'] },
  { name: 'Crossfire', units: ['rusher', 'shield', 'rusher', 'shield', 'rusher', 'heavy', 'rusher'] },
  { name: 'Gatekeeper', units: ['boss', 'rusher', 'rusher', 'shield', 'rusher'] },
  { name: 'Shock Column', units: ['heavy', 'rusher', 'shield', 'rusher', 'rusher', 'heavy', 'shield', 'rusher'] },
  { name: 'Drone Screen', units: ['shield', 'shield', 'rusher', 'heavy', 'shield', 'rusher', 'shield', 'heavy'] },
  { name: 'Iron Sentinel', units: ['boss', 'shield', 'heavy', 'rusher', 'shield', 'rusher'] },
  { name: 'Breach Force', units: ['heavy', 'rusher', 'heavy', 'shield', 'heavy', 'rusher', 'heavy', 'shield', 'rusher'] },
  { name: 'No Quarter', units: ['shield', 'heavy', 'rusher', 'shield', 'heavy', 'shield', 'rusher', 'heavy', 'rusher', 'shield'] },
  { name: 'Last Stand', units: ['boss', 'heavy', 'shield', 'rusher', 'heavy', 'shield', 'rusher', 'heavy'] },
];

export const WEAPONS = {
  rifle: { name: 'Pulse Rifle', interval: 0.28, damage: 20, range: 11, speed: 25, pellets: 1, spread: 0, color: 0x70e9ff },
  shotgun: { name: 'Scattergun', interval: 0.53, damage: 15, range: 7.2, speed: 23, pellets: 5, spread: 0.13, color: 0xffcf82 },
  plasma: { name: 'Plasma Carbine', interval: 0.42, damage: 40, range: 11.5, speed: 19, pellets: 1, spread: 0, blast: 1.65, color: 0xc59cff },
};

export const UPGRADES = [
  { id: 'spread', name: 'Spread Shot', detail: '+2 projectiles per volley', mark: 'spread' },
  { id: 'rapid', name: 'Rapid Fire', detail: '+25% fire rate', mark: 'rapid' },
  { id: 'drone', name: 'Orbit Drone', detail: 'Deploy an escort drone', mark: 'drone' },
  { id: 'blast', name: 'Blast Rounds', detail: 'Shots damage nearby foes', mark: 'blast' },
  { id: 'shield', name: 'Shield', detail: '+35 armor now and each wave', mark: 'shield' },
];

export const PICKUPS = {
  xp: { name: 'XP', color: 0x6cfbe4 },
  shotgun: { name: 'SCATTERGUN', color: 0xffcc78 },
  plasma: { name: 'PLASMA CARBINE', color: 0xb595ff },
  turret: { name: 'TURRET DEPLOYED', color: 0x7bdcff },
  medkit: { name: 'MEDKIT +32', color: 0x8effa0 },
};

export const PALETTE = { hero: 0x92bdd0, cyan: 0x67eaff, damage: 0xff5c73, metal: 0x273542, shadow: 0x111a25 };
