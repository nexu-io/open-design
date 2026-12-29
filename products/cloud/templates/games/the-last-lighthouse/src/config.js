export const FIELD = { width: 1280, height: 720, x: 872, y: 422, rx: 201, ry: 119 };
export const BEACON = { x: 881, y: 393, radius: 33, health: 100 };
export const KEEPER = {
  x: 848, y: 472, radius: 12, health: 100, speed: 222,
  fireDelay: 0.19, shotSpeed: 720, dashTime: 0.18, dashDelay: 2.2,
};
export const PALETTE = {
  foam: '#9ce4d8', gold: '#ffcb82', light: '#fff3ca', keeper: '#7ce7d9',
  hit: '#ff896a', water: '#193e50', ink: '#061720',
};

export const CREATURES = {
  skulk: { health: 2, speed: 69, radius: 18, power: 7, worth: 100, color: '#70ceb5', dark: '#174e56' },
  razor: { health: 1, speed: 112, radius: 14, power: 9, worth: 150, color: '#ffaf83', dark: '#723e4c' },
  shell: { health: 6, speed: 49, radius: 27, power: 13, worth: 260, color: '#b99cd7', dark: '#444369' },
  spitter: { health: 3, speed: 64, radius: 20, power: 12, worth: 220, color: '#cde986', dark: '#345b56', range: 208 },
  leviathan: { health: 24, speed: 43, radius: 46, power: 20, worth: 1200, color: '#ff987f', dark: '#593c63', range: 158 },
};

// Each wave is a spawn interval, an approach pattern, and an ordered creature roster.
export const LEVELS = [
  { name: 'First Light', tide: '#204c58', waves: [
    [1.28, 'west', 'skulk skulk skulk skulk'],
    [1.04, 'cross', 'skulk razor skulk skulk razor skulk'],
  ] },
  { name: 'Riptide', tide: '#244b67', waves: [
    [0.92, 'south', 'razor razor skulk razor skulk razor'],
    [0.82, 'cross', 'skulk razor razor skulk razor razor skulk'],
  ] },
  { name: 'The Breakwater', tide: '#305365', waves: [
    [1.10, 'west', 'shell skulk skulk shell razor'],
    [0.90, 'north', 'skulk shell razor skulk shell razor'],
    [0.86, 'cross', 'razor shell skulk razor shell skulk razor'],
  ] },
  { name: 'Bitter Spray', tide: '#32595d', waves: [
    [1.06, 'north', 'spitter skulk skulk spitter razor'],
    [0.88, 'south', 'razor spitter razor skulk spitter shell'],
    [0.79, 'cross', 'spitter razor skulk spitter razor shell skulk razor'],
  ] },
  { name: 'Black Squall', tide: '#333e63', waves: [
    [0.75, 'surround', 'razor skulk razor shell spitter razor'],
    [0.71, 'cross', 'shell razor spitter razor shell skulk razor'],
    [0.68, 'surround', 'skulk spitter razor shell razor spitter shell razor'],
  ] },
  { name: 'Moonless Watch', tide: '#29375a', waves: [
    [0.83, 'west', 'shell spitter shell razor razor skulk'],
    [0.70, 'south', 'razor razor spitter razor shell spitter razor'],
    [0.64, 'surround', 'shell spitter razor razor shell spitter skulk shell razor'],
  ] },
  { name: 'Teeth in the Fog', tide: '#43536b', waves: [
    [0.60, 'cross', 'razor razor skulk razor spitter razor shell razor'],
    [0.77, 'north', 'spitter shell spitter shell razor spitter shell'],
    [0.63, 'surround', 'razor shell spitter razor shell razor spitter razor shell'],
  ] },
  { name: 'The Deep Stirs', tide: '#404469', waves: [
    [0.68, 'cross', 'shell razor spitter shell razor spitter razor shell'],
    [0.61, 'surround', 'razor spitter shell razor spitter razor shell spitter razor'],
    [0.76, 'north', 'leviathan skulk razor shell spitter razor'],
  ] },
  { name: 'Dead Water', tide: '#3d3d62', waves: [
    [0.61, 'south', 'razor razor spitter shell spitter razor razor shell spitter'],
    [0.59, 'cross', 'shell spitter razor shell razor razor spitter shell razor'],
    [0.66, 'surround', 'leviathan razor spitter shell razor shell spitter razor'],
  ] },
  { name: 'The Last Light', tide: '#503d5c', waves: [
    [0.58, 'surround', 'shell razor spitter razor shell spitter razor shell razor spitter'],
    [0.55, 'cross', 'spitter razor shell spitter razor shell razor spitter shell razor'],
    [0.63, 'south', 'leviathan razor shell spitter razor shell spitter razor shell'],
    [0.56, 'surround', 'leviathan spitter razor shell razor spitter shell leviathan'],
  ] },
].map(level => ({
  ...level,
  waves: level.waves.map(([interval, pattern, roster]) => ({ interval, pattern, roster: roster.split(' ') })),
}));

export const ENDLESS = LEVELS.length;

export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
