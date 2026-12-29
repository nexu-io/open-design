export const FIELD = { width: 390, height: 693, drawTop: 151, drawBottom: 613 };
export const WATER = {
  gravity: 630,
  radius: 3.3,
  rate: 38,
  supply: 72,
  goal: 49,
  deadline: 8,
  step: 1 / 120,
};
export const PENCIL = { radius: 4.5, spacing: 9, minimum: 16 };
export const SCORING = { drop: 10, star: 250, milestone: 12 };
export const COLORS = {
  ink: '#183c4b',
  navy: '#164b5b',
  aqua: '#53eadb',
  water: '#28c9e9',
  deepWater: '#1395ce',
  coral: '#ff9d89',
  gold: '#ffc363',
  pencil: '#7757b4',
  pencilShine: '#d7bdff',
};

const rail = (x1, y1, x2, y2) => ({ x1, y1, x2, y2, radius: 8 });
const nozzle = (x, y = 188, velocity = 0) => ({ x, y, velocity });
const glass = (x, y, width = 100) => ({ x, y, width, height: Math.min(106, 615 - y) });

// Positions use the portrait field. Glass coordinates mark the center of the open rim.
// Reference strokes are used by the course validation. Only the first is displayed.
export const LEVELS = [
  {
    name: 'First Pour', tip: 'Trace the dotted path, then lift to pour.',
    sources: [nozzle(98)], cup: glass(258, 486), rails: [],
    ink: 300, gold: 225,
    reference: [[62, 257], [153, 382]],
  },
  {
    name: 'Cross Current', tip: 'Start right of the tap and slope toward the glass.',
    sources: [nozzle(283)], cup: glass(121, 491), rails: [],
    ink: 285, gold: 218,
    reference: [[311, 270], [228, 386]],
  },
  {
    name: 'Low Bridge', tip: 'Catch the water above the coral rail.',
    sources: [nozzle(85)], cup: glass(258, 497), rails: [rail(41, 415, 151, 415)],
    ink: 282, gold: 225,
    reference: [[53, 272], [148, 390]],
  },
  {
    name: 'Over the Ledge', tip: 'Get the water past the ledge before it drops.',
    sources: [nozzle(298)], cup: glass(114, 499), rails: [rail(202, 402, 355, 402)],
    ink: 280, gold: 228,
    reference: [[316, 215], [233, 326]],
  },
  {
    name: 'Sidewinder', tip: 'Catch the angled stream where it lands.',
    sources: [nozzle(78, 192, 150)], cup: glass(266, 501, 88), rails: [rail(137, 361, 184, 376)],
    ink: 266, gold: 190,
    reference: [[113, 277], [184, 362]],
  },
  {
    name: 'The Switchback', tip: 'Use the tilted rail to turn the water back.',
    sources: [nozzle(89)], cup: glass(120, 512, 90), rails: [rail(52, 340, 174, 406)],
    ink: 220, gold: 160,
    reference: [[228, 380], [170, 490]],
  },
  {
    name: 'Underpass', tip: 'Catch the water and guide it under the high rail.',
    sources: [nozzle(310)], cup: glass(117, 518, 89),
    rails: [rail(91, 324, 250, 324), rail(273, 426, 357, 426)],
    ink: 252, gold: 213,
    reference: [[351, 295], [212, 448]],
  },
  {
    name: 'Twin Taps', tip: 'Catch both streams with one stroke.',
    sources: [nozzle(78, 188), nozzle(143, 207)], cup: glass(263, 499, 92),
    rails: [rail(34, 407, 157, 407)], ink: 259, gold: 222,
    reference: [[56, 234], [173, 411]],
  },
  {
    name: 'Needle Drop', tip: 'Aim through the gap between the two rails.',
    sources: [nozzle(297, 180)], cup: glass(120, 519, 82),
    rails: [rail(23, 450, 108, 450), rail(182, 450, 352, 450)], ink: 251, gold: 216,
    reference: [[314, 229], [223, 358]],
  },
  {
    name: 'The Spillway', tip: 'Merge the streams and clear the last ledge.',
    sources: [nozzle(297, 180, -106), nozzle(322, 218, -60)], cup: glass(107, 518, 80),
    rails: [rail(244, 376, 350, 376), rail(147, 447, 214, 447)], ink: 244, gold: 207,
    reference: [[334, 221], [206, 342]],
  },
];
