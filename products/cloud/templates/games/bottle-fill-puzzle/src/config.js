export const FIELD = { width: 390, height: 694, spawn: 223, rim: 321, floor: 553 };
export const PHYSICS = { step: 1 / 120, gravity: 890, passes: 5, quiet: 0.24, settleLimit: 3.2 };

export const INK = {
  dark: '#163f35', medium: '#3f6a5e', pearl: '#f7fff3', lime: '#e4ff99',
  mint: '#a6f3cf', glass: '#63beab', gold: '#ffcc76', coral: '#f3877e',
};

export const PIECES = {
  berry:  { name: 'Blueberry', art: 'berry', hues: ['#becdff', '#7384eb', '#353486'], circles: [[0, 0, 15]], bounce: 0.33 },
  lime:   { name: 'Lime', art: 'lime', hues: ['#edff9c', '#a2d539', '#40863d'], circles: [[0, 0, 21]], bounce: 0.26 },
  peach:  { name: 'Peach', art: 'peach', hues: ['#fff2ae', '#ff9b77', '#c34b66'], circles: [[0, 0, 26]], bounce: 0.28 },
  plum:   { name: 'Plum', art: 'plum', hues: ['#f9caff', '#b964c5', '#65338d'], circles: [[0, 0, 30]], bounce: 0.25 },
  orange: { name: 'Orange', art: 'orange', hues: ['#ffef9c', '#ffb03e', '#c4652a'], circles: [[0, 0, 35]], bounce: 0.31 },
  bar:    { name: 'Lemon Twist', art: 'bar', hues: ['#fff8b9', '#ffc653', '#d77b32'], circles: [[-19, 0, 16], [0, 0, 16], [19, 0, 16]], bounce: 0.22 },
  bean:   { name: 'Mint Domino', art: 'bean', hues: ['#e2ffcf', '#79e0ae', '#31a18f'], circles: [[-20, 2, 17], [0, -4, 19], [19, 2, 17]], bounce: 0.19 },
  bloom:  { name: 'Raspberry Bloom', art: 'bloom', hues: ['#ffd4cf', '#f1688c', '#a32b68'], circles: [[-11, 6, 17], [11, 6, 17], [0, -11, 17]], bounce: 0.23 },
};

const stages = [
  ['First Harvest', 224, 250, 203, 'b l p b o l p a m b p'],
  ['Citrus Stack', 219, 233, 174, 'o o l p a o b p o m l a'],
  ['Mint to Fit', 196, 220, 151, 'm p m a o l m p a u b m l'],
  ['Purple Patch', 205, 232, 157, 'u p u b a u l r o u p r l u'],
  ['The Squeeze', 190, 210, 153, 'o m u p r a o l p u a m r l'],
  ['Twist & Tuck', 178, 215, 143, 'a m o r a l u m o r p a u m l'],
  ['Jam Session', 206, 225, 158, 'r u r p o u r a p m u o r p a'],
  ['Narrow Escape', 162, 225, 160, 'u o m a r o p u b a m r p u a p'],
  ['Pantry Pack', 195, 233, 159, 'o r m u a o p u m r p a o u r l'],
  ['Full to the Rim', 179, 226, 158, 'u o r a u m o l r a u p m p b u l'],
];

const codes = { b: 'berry', l: 'lime', p: 'peach', u: 'plum', o: 'orange', a: 'bar', m: 'bean', r: 'bloom' };

export const LEVELS = stages.map(([name, mouth, belly, base, sequence], index) => ({
  name,
  widths: [
    [FIELD.rim, mouth], [FIELD.rim + 25, mouth], [FIELD.rim + 58, belly],
    [FIELD.floor - 58, belly], [FIELD.floor - 15, base], [FIELD.floor, base - 18],
  ],
  queue: sequence.split(' ').map(code => codes[code]),
  label: String(index + 1).padStart(2, '0'),
}));

export const SHOWCASE = [
  ['orange', 142, 514, -0.1], ['plum', 209, 519, 0.25], ['lime', 257, 529, 0.2],
  ['peach', 242, 474, -0.2], ['bar', 163, 453, -0.55], ['bean', 113, 481, 1.03],
  ['berry', 191, 478, 0.4], ['lime', 205, 437, -0.3], ['bloom', 261, 420, -0.28],
  ['peach', 141, 411, 0.17], ['berry', 179, 405, -0.4], ['berry', 98, 516, 0],
];
