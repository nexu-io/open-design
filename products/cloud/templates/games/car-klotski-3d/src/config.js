export const SIZE = 6;
export const EXIT_ROW = 2;
export const EXIT_POSITION = SIZE + 0.35;
export const MAX_FRAME = 0.05;
export const STORAGE_SLOT = 'car-klotski-3d.v2';

export const PALETTE = {
  hero: 0xff4c49, sedan: [0x57d1c9, 0x719cff, 0xf5b249, 0xb5a0f2],
  truck: [0x4c9bac, 0xed873f], bus: [0xf4c64d, 0x7ba5fa],
  asphalt: 0x263048, concrete: 0x413d57, dark: 0x14192b, paint: 0x8a95af,
  exit: 0x89f2be, accent: 0xffbd64,
};

// Each vehicle is [axis, fixed lane, starting cell, length, optional body style].
// X runs across a row. Z runs down a column. The first vehicle is always the hero.
const layouts = [
  ['First Shift', 2, [
    ['x',2,0,2], ['z',3,1,2], ['x',0,0,2], ['x',4,4,2],
    ['z',0,3,3,'truck'], ['x',5,2,2], ['z',5,0,2], ['x',3,1,2],
  ]],
  ['Double Parked', 3, [
    ['x',2,0,2], ['z',3,0,3], ['z',5,1,2], ['x',4,0,2],
    ['x',5,0,3,'truck'], ['z',0,0,2], ['x',3,0,2],
  ]],
  ['Loading Zone', 4, [
    ['x',2,0,2], ['z',2,0,3,'truck'], ['z',4,2,2], ['x',4,1,2],
    ['x',5,3,3], ['x',0,3,2],
  ]],
  ['Back Lot', 5, [
    ['x',2,0,2], ['x',0,1,3], ['x',1,0,2], ['z',5,0,3,'truck'],
    ['x',1,3,2], ['z',4,2,2], ['z',2,1,2], ['x',3,2,2],
  ]],
  ['Bus Stop', 7, [
    ['x',2,0,2], ['x',3,0,2], ['z',2,3,2], ['z',3,0,2], ['z',5,0,3],
    ['x',1,1,2], ['z',3,4,2], ['x',5,0,3,'truck'], ['x',4,4,2],
  ]],
  ['Rush Hour', 9, [
    ['x',2,0,2], ['x',4,4,2], ['z',2,1,2], ['z',3,4,2], ['z',2,3,2],
    ['z',5,0,2], ['z',4,2,2], ['z',0,0,2], ['x',0,2,2], ['x',3,0,2],
  ]],
  ['Valet’s Dilemma', 11, [
    ['x',2,0,2], ['z',0,0,2], ['x',3,1,2], ['x',1,1,3], ['x',3,3,2],
    ['z',5,1,3,'truck'], ['x',4,0,2], ['x',4,4,2], ['z',3,4,2], ['x',0,4,2],
  ]],
  ['Gridlock', 14, [
    ['x',2,0,2], ['x',3,2,2], ['x',4,1,3,'truck'], ['z',2,1,2], ['z',3,1,2],
    ['x',0,2,2], ['z',4,2,2], ['z',0,0,2], ['z',5,0,2], ['z',4,0,2], ['z',5,2,2],
  ]],
  ['Last Car Out', 21, [
    ['x',2,0,2], ['z',5,2,2], ['z',0,4,2], ['z',4,2,2], ['x',0,2,3,'truck'],
    ['z',2,3,2], ['x',4,4,2], ['x',5,1,2], ['z',2,1,2], ['z',5,0,2],
    ['x',3,0,2], ['z',1,0,2],
  ]],
];

export const LEVELS = layouts.map(([name, par, vehicles]) => ({
  name, par, vehicles: vehicles.map(([axis, lane, start, length, body], index) => ({
    id: index === 0 ? 'hero' : `car-${index}`, axis, lane, start, length,
    body: body ?? (length === 3 ? 'bus' : 'sedan'),
  })),
}));
