export const WIDTH = 1280;
export const HEIGHT = 720;
export const FIELD = { left: 68, top: 133, right: 1212, bottom: 612 };

export const WATER = {
  gravity: 940,
  interval: 0.05,
  step: 1 / 120,
  speedOnRail: 445,
  drawSpacing: 5,
};

export const PALETTE = {
  ink: '#123e49',
  muted: '#457680',
  rail: '#086a73',
  light: '#b8fff0',
  aqua: '#17d9c7',
  blue: '#27afd0',
  lime: '#b8fa80',
  coral: '#f79882',
};

// Faucets and cup use mouth coordinates. Rails and hints are polylines.
// Drains are horizontal intake slots [left, height, right].
export const LEVELS = [
  {
    name: 'First Splash', tip: 'Trace the dotted ramp, then press Pour.',
    sources: [[397, 217]], cup: [823, 518, 146], ink: 555, goal: 35, supply: 66,
    hint: [[[335, 267], [523, 344], [775, 444]]],
  },
  {
    name: 'Reverse Flow', tip: 'Build a ramp that slopes down to the left.',
    sources: [[891, 214]], cup: [472, 515, 138], ink: 530, goal: 37, supply: 69,
    hint: [[[947, 258], [750, 329], [511, 428]]],
  },
  {
    name: 'The Catch', tip: 'Let the steel rail do the first half of the work.',
    sources: [[316, 177]], cup: [878, 530, 128], ink: 413, goal: 39, supply: 72,
    rails: [[[262, 232], [555, 318]]],
    hint: [[[543, 372], [659, 406], [839, 459]]],
  },
  {
    name: 'Drain Escape', tip: 'Catch the stream before it reaches the drain.',
    sources: [[465, 190]], cup: [810, 538, 122], ink: 460, goal: 41, supply: 72,
    drains: [[353, 401, 615]],
    hint: [[[420, 252], [610, 329], [768, 456]]],
  },
  {
    name: 'Over the Slot', tip: 'Cross the drain before dipping toward the glass.',
    sources: [[299, 201]], cup: [868, 514, 120], ink: 660, goal: 44, supply: 74,
    drains: [[420, 370, 728]],
    hint: [[[253, 264], [756, 342], [830, 424]]],
  },
  {
    name: 'Switchback', tip: 'Send water right, then catch it on a ramp back left.',
    sources: [[610, 174]], cup: [507, 532, 122], ink: 565, goal: 45, supply: 77,
    drains: [[530, 325, 710], [736, 505, 956]],
    hint: [[[561, 221], [752, 300]], [[836, 366], [550, 461]]],
  },
  {
    name: 'Double Tap', tip: 'Draw one ramp for each stream.',
    sources: [[342, 185], [942, 185]], cup: [642, 526, 142], ink: 805, goal: 55, supply: 82,
    drains: [[268, 414, 479], [817, 414, 1010]],
    hint: [[[294, 250], [599, 447]], [[989, 250], [690, 444]]],
  },
  {
    name: 'Low Clearance', tip: 'Use two strokes to drop around the edge of the drain.',
    sources: [[823, 162]], cup: [381, 534, 114], ink: 355, goal: 50, supply: 80,
    rails: [[[887, 228], [674, 291]]],
    drains: [[680, 352, 934], [432, 460, 573]],
    hint: [[[690, 347], [597, 379]], [[594, 411], [502, 433], [421, 448]]],
  },
  {
    name: 'Confluence', tip: 'Catch both streams on one long descending path.',
    sources: [[315, 174], [497, 203]], cup: [893, 523, 112], ink: 686, goal: 60, supply: 88,
    drains: [[274, 388, 649], [650, 441, 790]],
    hint: [[[264, 238], [651, 330], [848, 438]]],
  },
  {
    name: 'Final Cascade', tip: 'Catch both streams. The steel rail carries the right one partway.',
    sources: [[312, 178], [1032, 183]], cup: [641, 526, 104], ink: 615, goal: 69, supply: 94,
    rails: [[[1080, 239], [837, 310]]],
    drains: [[262, 385, 477], [818, 390, 1029], [485, 508, 559], [729, 508, 800]],
    hint: [[[270, 244], [604, 454]], [[834, 365], [680, 447]]],
  },
];
