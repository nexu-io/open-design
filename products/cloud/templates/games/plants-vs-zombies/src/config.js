export const WIDTH = 1280;
export const HEIGHT = 720;
export const ROWS = 5;
export const COLS = 9;

// Horizontal coordinates are measured along a lane. The renderer maps them to the garden.
export const TILE = 100;
export const EDGE = COLS * TILE;
export const SUN_VALUE = 25;

export const SEEDS = {
  lantern: { name: 'Lantern Lily', cost: 50, cooldown: 4, hp: 105, interval: 7, color: '#ffc85a', tip: 'Grows sunlight' },
  thorn: { name: 'Thorn Pod', cost: 100, cooldown: 2.8, hp: 120, interval: 1.12, damage: 32, color: '#c5f76e', tip: 'Throws sharp seeds' },
  bramble: { name: 'Bramble Gate', cost: 50, cooldown: 5, hp: 490, reflect: 9, color: '#efa875', tip: 'Blocks and pricks' },
  mist: { name: 'Mist Bell', cost: 175, cooldown: 4, hp: 110, interval: 1.4, damage: 33, slow: 2.7, color: '#8ceeff', tip: 'Slows on impact' },
  clover: { name: 'Clover Coil', cost: 200, cooldown: 4.5, hp: 125, interval: 1.55, damage: 29, burst: true, color: '#eea9ff', tip: 'Fires in pairs' },
  poppy: { name: 'Pop Poppy', cost: 150, cooldown: 9, hp: 180, fuse: 0.85, damage: 285, color: '#ff7969', tip: 'Blasts nearby beds' },
};

export const ENEMIES = {
  scout: { hp: 109, speed: 40, bite: 26, score: 50, color: '#ffaf68' },
  visor: { hp: 195, speed: 36, bite: 33, score: 80, color: '#67d8bc' },
  tank: { hp: 345, speed: 27, bite: 49, score: 130, color: '#b4bce5' },
  dash: { hp: 91, speed: 75, bite: 23, score: 80, color: '#f58fc0' },
  beacon: { hp: 250, speed: 34, bite: 35, score: 150, color: '#ffd170' },
};

// Each wave lists [seconds after wave starts, lane (1–5), invader].
export const STAGES = [
  { name: 'First Light', stock: 250, hue: '#ffe797', waves: [
    [[0, 3, 'scout'], [6, 2, 'scout'], [10, 4, 'scout']],
    [[0, 3, 'scout'], [2, 1, 'scout'], [4, 5, 'scout'], [6, 3, 'visor'], [8, 2, 'scout']],
  ] },
  { name: 'Side Gate', stock: 275, hue: '#ffcb81', waves: [
    [[0, 1, 'scout'], [3, 5, 'scout'], [6, 1, 'visor'], [8, 4, 'scout']],
    [[0, 5, 'visor'], [0, 2, 'scout'], [3, 3, 'dash'], [6, 4, 'scout'], [7, 1, 'dash']],
  ] },
  { name: 'Rain Barrels', stock: 300, hue: '#adf0df', waves: [
    [[0, 2, 'visor'], [0, 4, 'scout'], [5, 3, 'visor'], [7, 2, 'scout']],
    [[0, 1, 'tank'], [2, 5, 'visor'], [3, 4, 'dash'], [5, 3, 'scout']],
    [[0, 2, 'visor'], [1, 4, 'tank'], [3, 2, 'dash'], [5, 5, 'scout']],
  ] },
  { name: 'Crosswind', stock: 325, hue: '#bcf9a2', waves: [
    [[0, 4, 'dash'], [3, 2, 'dash'], [6, 1, 'scout'], [7, 5, 'scout']],
    [[0, 3, 'visor'], [1, 1, 'dash'], [2, 5, 'dash'], [6, 3, 'dash']],
    [[0, 2, 'beacon'], [0, 4, 'beacon'], [3, 1, 'dash'], [3, 5, 'dash'], [5, 3, 'visor']],
  ] },
  { name: 'Tin Parade', stock: 350, hue: '#ffd0a4', waves: [
    [[0, 3, 'tank'], [3, 2, 'visor'], [5, 4, 'visor'], [8, 1, 'dash'], [8, 5, 'dash']],
    [[0, 1, 'beacon'], [0, 5, 'beacon'], [3, 2, 'tank'], [3, 4, 'tank']],
    [[0, 3, 'tank'], [2, 3, 'visor'], [4, 1, 'visor'], [4, 5, 'visor'], [6, 2, 'dash'], [6, 4, 'dash']],
  ] },
  { name: 'Amber Hour', stock: 375, hue: '#ffad85', waves: [
    [[0, 2, 'dash'], [2, 3, 'dash'], [4, 4, 'dash'], [5, 5, 'tank'], [7, 1, 'tank']],
    [[0, 2, 'beacon'], [1, 4, 'tank'], [3, 3, 'visor'], [4, 2, 'dash'], [5, 5, 'visor']],
    [[0, 1, 'tank'], [0, 5, 'tank'], [1, 3, 'beacon'], [3, 2, 'visor'], [3, 4, 'visor'], [6, 3, 'dash']],
  ] },
  { name: 'Blue Hour', stock: 400, hue: '#99b9ff', waves: [
    [[0, 1, 'dash'], [0, 5, 'dash'], [2, 3, 'tank'], [5, 4, 'visor'], [7, 2, 'tank']],
    [[0, 4, 'beacon'], [0, 2, 'beacon'], [2, 3, 'tank'], [4, 1, 'dash'], [4, 5, 'dash'], [5, 4, 'dash']],
    [[0, 1, 'tank'], [0, 5, 'tank'], [2, 3, 'beacon'], [4, 2, 'tank'], [4, 4, 'tank'], [6, 3, 'visor']],
  ] },
  { name: 'The Long Night', stock: 425, hue: '#d1aaff', waves: [
    [[0, 3, 'beacon'], [0, 2, 'visor'], [0, 4, 'visor'], [2, 1, 'dash'], [2, 5, 'dash'], [6, 3, 'tank']],
    [[0, 1, 'tank'], [0, 5, 'tank'], [2, 2, 'beacon'], [2, 4, 'beacon'], [4, 3, 'dash'], [5, 3, 'dash']],
    [[0, 2, 'tank'], [0, 3, 'beacon'], [0, 4, 'tank'], [2, 1, 'tank'], [2, 5, 'tank'], [4, 3, 'tank'], [5, 2, 'dash'], [5, 4, 'dash'], [7, 3, 'dash']],
  ] },
];

export const PALETTE = {
  ink: '#172e2b', cream: '#fff4d6', leaf: '#8fe058', deepLeaf: '#225b3f', sun: '#ffd06b',
  grass: ['#478142', '#659b48'], shadow: '#132c2b', coral: '#ff8a74', mint: '#a9f2ce',
};
