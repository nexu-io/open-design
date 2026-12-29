export const PALETTE = {
  blue: 0x267cff, blueLight: 0x8af4ff, red: 0xef5b52, redLight: 0xffad7e,
  grass: 0x7eaf58, darkGrass: 0x507f49, sand: 0xd9bd81, rock: 0x536d64,
  water: 0x297d80, ink: 0x253c48, cream: 0xffeed1,
};

export const FIELD = { x: 8.35, z: 13.65, startZ: 11.1, captureRadius: 2.65 };
export const RULES = { speed: 5.4, captureTime: 1.9, captureHeal: 0.52, maxSquad: 17, comboWindow: 19 };

export const UNITS = {
  commander: { hp: 145, damage: 10, range: 4.2, rate: 0.53, weight: 2 },
  infantry: { hp: 35, damage: 5, range: 3.8, rate: 0.65, weight: 1 },
  jeep: { hp: 64, damage: 9, range: 4.4, rate: 0.7, weight: 2 },
  tank: { hp: 95, damage: 17, range: 5.2, rate: 1.07, weight: 3 },
};

// Garrison entries count infantry, jeeps and tanks in order.
const flag = (x, z, infantry, jeeps = 0, tanks = 0) => ({ x, z, infantry, jeeps, tanks });
const supply = (x, z, units) => ({ x, z, units });
const boots = 'infantry';
const wheels = 'jeep';
const armor = 'tank';

export const LEVELS = [
  { name: 'First Landing', sector: 'Driftwood Cay', start: [boots, boots, boots],
    flags: [flag(-4.7, 0, 3), flag(3.8, -8.3, 3, 1)],
    supplies: [supply(-2.9, 6.1, [boots, boots, wheels]), supply(4.4, -2.6, [boots, armor])] },
  { name: 'Crosswind', sector: 'Needle Shoals', start: [boots, boots, boots, wheels],
    flags: [flag(4.7, 2, 4), flag(-4.1, -4.9, 3, 1), flag(2.4, -10.2, 3, 1)],
    supplies: [supply(3.1, 7.1, [boots, boots]), supply(-4.6, 1.2, [armor, boots])] },
  { name: 'Sandbar Sweep', sector: 'Saltbank Reach', start: [boots, boots, boots, wheels],
    flags: [flag(-5.2, 3.5, 3, 1), flag(5.1, -0.4, 4, 1), flag(-2.1, -9.5, 4, 0, 1)],
    supplies: [supply(-2.2, 7.6, [wheels, boots]), supply(0.5, -3.6, [armor, boots])] },
  { name: 'Twin Bastions', sector: 'Twin Palm Cay', start: [boots, boots, boots, wheels],
    flags: [flag(-5.4, -1.6, 4, 1), flag(5.4, -1.6, 4, 1), flag(0, -10.4, 5, 0, 1)],
    supplies: [supply(0, 6, [armor, boots]), supply(0, -5.1, [wheels, boots, boots])] },
  { name: 'Broken Convoy', sector: 'Copper Strand', start: [boots, boots, wheels, armor],
    flags: [flag(4.8, 5.1, 5), flag(-4.9, 0.2, 3, 2), flag(4.8, -4.4, 4, 0, 1), flag(-2, -10.5, 5, 1)],
    supplies: [supply(-3.3, 6.9, [wheels, boots, boots]), supply(-4.4, -6.7, [armor, boots])] },
  { name: 'Red Breakwater', sector: 'Ember Key', start: [boots, boots, boots, armor],
    flags: [flag(-4.9, 4.7, 4, 1), flag(4.6, 0.8, 5, 1), flag(-4.6, -4.8, 5, 0, 1), flag(4, -10, 4, 1, 1)],
    supplies: [supply(3, 7.5, [wheels, boots, boots]), supply(-1.3, -2.6, [armor, boots, boots]), supply(1.7, -7.9, [wheels, boots])] },
  { name: 'Hard Turn', sector: 'Hook Reef', start: [boots, boots, boots, wheels, wheels],
    flags: [flag(5.1, 5, 4, 1), flag(0, -0.9, 4, 1, 1), flag(-5.2, -5.5, 5, 1), flag(3.5, -10.1, 5, 0, 1)],
    supplies: [supply(-3.9, 6.1, [armor, boots]), supply(5.7, -4.5, [armor, boots, boots])] },
  { name: 'Armored Tide', sector: 'Iron Shoal', start: [boots, boots, wheels, armor],
    flags: [flag(-4.8, 4.7, 4, 0, 1), flag(4.6, 0.5, 4, 1, 1), flag(-4.8, -5.1, 4, 1, 1), flag(3, -10.7, 4, 0, 2)],
    supplies: [supply(3.5, 6.8, [armor, boots, boots]), supply(1.3, -4.7, [wheels, armor, boots])] },
  { name: 'Storm Point', sector: 'Thunder Atoll', start: [boots, boots, boots, wheels, armor],
    flags: [flag(-5, 5.7, 5, 0, 1), flag(5.2, 2, 4, 1, 1), flag(-4.8, -2.6, 5, 1, 1), flag(4.7, -6.3, 5, 0, 2), flag(-2.5, -10.6, 5, 1, 1)],
    supplies: [supply(0, 6.5, [wheels, boots, boots]), supply(-0.9, -0.3, [armor, wheels, boots]), supply(0.6, -5.3, [armor, armor, boots])] },
  { name: 'Last Stronghold', sector: 'Crown Island', start: [boots, boots, boots, wheels, armor],
    flags: [flag(5.3, 6.3, 5, 1, 1), flag(-5.3, 2.3, 5, 1, 1), flag(4.8, -2.2, 5, 1, 1), flag(-5.1, -7.1, 5, 0, 2), flag(2.4, -11, 6, 1, 2)],
    supplies: [supply(-1, 8.5, [armor, wheels, boots]), supply(-0.9, 3.6, [armor, boots]), supply(-0.5, -3.8, [armor, wheels, boots, boots])] },
];

export const MODES = {
  campaign: { name: 'Campaign', enemyHealth: 1, enemyDamage: 1, score: 1 },
  veteran: { name: 'Veteran', enemyHealth: 1.12, enemyDamage: 1.11, score: 1.5 },
};
