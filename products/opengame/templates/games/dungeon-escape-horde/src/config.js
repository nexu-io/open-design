export const WIDTH = 390;
export const HEIGHT = WIDTH * 16 / 9;
export const HERO = { speed: 178, radius: 11, health: 100, castDelay: 0.54, damage: 26 };
export const FIELD = { left: 19, top: 114, right: WIDTH - 19, bottom: HEIGHT - 22 };
export const EXIT = { x: WIDTH / 2, y: FIELD.top + 30 };
export const PALETTE = {
  arc: '#7ff8de', frost: '#a5dfff', halo: '#eace81', hurt: '#ff897e',
  bone: '#e5d9b8', slime: '#8de390', wraith: '#d9a7ff', brute: '#edb388',
};
export const ENEMIES = {
  bone: { health: 26, speed: 45, radius: 12, xp: 2, score: 25, damage: 13 },
  slime: { health: 38, speed: 32, radius: 14, xp: 3, score: 35, damage: 16 },
  wraith: { health: 24, speed: 69, radius: 10, xp: 3, score: 45, damage: 14 },
  brute: { health: 85, speed: 28, radius: 17, xp: 5, score: 70, damage: 23 },
};
export const UPGRADES = {
  arc: { name: 'Crypt Spark', evolution: 'Grave Lightning', description: 'Stronger bolts with more targets.', evolved: 'Piercing volleys that arc to another foe.' },
  frost: { name: 'Gravefrost', evolution: 'Winter Wake', description: 'Release a frost wave that slows foes.', evolved: 'Wider frost waves pulse more often.' },
  halo: { name: 'Ash Halo', evolution: 'Sunwheel', description: 'Summon orbiting blades of ember.', evolved: 'Wider orbit and a third burning blade.' },
  haste: { name: 'Quick Channel', description: 'Cast Crypt Spark 16% faster per rank.' },
  mend: { name: 'Blood Tithe', description: 'Gain 15 max health and recover 35.' },
  stride: { name: 'Wraithstep', description: 'Move 12% faster per rank.' },
  magnet: { name: 'Soulglass', description: 'Gather souls from farther away.' },
};
export const STAGES = [
  { name: 'Lantern Crypt', boss: 'The Gatekeeper', guardian: 'bone', time: 34, pace: 1.67, hp: 290, tint: '#63c6a5', bands: ['bone bone slime', 'slime bone bone', 'bone slime wraith'], pattern: 'sides' },
  { name: 'The Ossuary', boss: 'Marrow Knight', guardian: 'bone', time: 38, pace: 1.57, hp: 340, tint: '#d1ab74', bands: ['bone bone', 'bone wraith', 'bone brute wraith'], pattern: 'corners' },
  { name: 'Flooded Cells', boss: 'The Mire Heart', guardian: 'slime', time: 40, pace: 1.53, hp: 375, tint: '#64ccbc', bands: ['slime slime bone', 'slime wraith', 'slime brute slime'], pattern: 'flanks' },
  { name: 'Chapel of Ash', boss: 'The Cinder Abbot', guardian: 'brute', time: 43, pace: 1.46, hp: 415, tint: '#d99471', bands: ['bone brute', 'bone bone brute', 'brute slime wraith'], pattern: 'sides' },
  { name: 'Whisper Vault', boss: 'The Veiled Choir', guardian: 'wraith', time: 45, pace: 1.42, hp: 455, tint: '#b5a2f3', bands: ['wraith bone', 'wraith slime', 'wraith wraith brute'], pattern: 'corners' },
  { name: 'The Old Cistern', boss: 'King of the Deep', guardian: 'slime', time: 48, pace: 1.36, hp: 495, tint: '#74b8e1', bands: ['slime brute', 'slime bone brute', 'slime wraith brute'], pattern: 'flanks' },
  { name: 'Ivory Labyrinth', boss: 'The Bone Regent', guardian: 'bone', time: 50, pace: 1.30, hp: 545, tint: '#dcc188', bands: ['bone wraith bone', 'bone brute', 'bone brute wraith'], pattern: 'corners' },
  { name: 'Hollow Furnace', boss: 'The Iron Revenant', guardian: 'brute', time: 53, pace: 1.24, hp: 600, tint: '#ef9b7e', bands: ['brute slime', 'brute bone wraith', 'brute brute wraith'], pattern: 'sides' },
  { name: 'Black Reliquary', boss: 'The Grief Eater', guardian: 'wraith', time: 56, pace: 1.19, hp: 650, tint: '#cf91dc', bands: ['wraith bone slime', 'wraith wraith brute', 'brute slime wraith'], pattern: 'flanks' },
  { name: 'The Last Gate', boss: 'The Hollow Crown', guardian: 'brute', time: 60, pace: 1.13, hp: 730, tint: '#f1bd70', bands: ['bone wraith brute', 'slime brute wraith', 'brute wraith bone slime'], pattern: 'corners' },
];
