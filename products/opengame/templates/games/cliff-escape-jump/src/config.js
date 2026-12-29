export const PHYSICS = {
  tapWindow: 0.23,
  perfectWindow: 0.095,
  jumpRise: 1.08,
  finishLength: 4.9,
  maxFrame: 1 / 30,
  step: 1 / 120,
  endlessRamp: 0.13,
  endlessMax: 1.9,
};

// Each beat is [run length, edge type, direction or gap length].
// Turns alternate between depth and sideways. Direction is used on sideways exits.
export const STAGES = [
  {
    name: 'Ember Trail', speed: 3.3, width: 1.36,
    beats: [
      [5.7, 'turn', -1], [2.7, 'turn'], [4.4, 'jump', 1.6],
      [4.7, 'turn', 1], [2.8, 'turn'], [4.2, 'jump', 1.7],
    ],
  },
  {
    name: 'Sundial Bend', speed: 3.65, width: 1.24,
    beats: [
      [5.2, 'jump', 1.9], [3.4, 'turn', 1], [2.8, 'turn'],
      [3.7, 'turn', -1], [3.3, 'jump', 1.7], [2.1, 'turn'],
      [4.4, 'jump', 2.1],
    ],
  },
  {
    name: 'Ochre Switchbacks', speed: 3.95, width: 1.18,
    beats: [
      [4.3, 'turn', 1], [3.1, 'jump', 1.8], [2.1, 'turn'],
      [3.8, 'turn', -1], [4, 'turn'], [3.7, 'jump', 2.3],
      [3.4, 'jump', 1.9],
    ],
  },
  {
    name: 'Split Mesa', speed: 4.2, width: 1.12,
    beats: [
      [5.1, 'jump', 2.2], [3.1, 'jump', 2.5], [3.5, 'turn', -1],
      [3.3, 'turn'], [3.2, 'turn', 1], [3.3, 'jump', 2.1],
      [2.5, 'turn'], [4, 'jump', 2.3],
    ],
  },
  {
    name: 'Glass Gorge', speed: 4.48, width: 1.04,
    beats: [
      [4.9, 'turn', -1], [2.5, 'turn'], [2.8, 'turn', 1],
      [3.2, 'jump', 2.1], [2.4, 'turn'], [3.9, 'jump', 2.4],
      [3, 'turn', -1], [3.1, 'turn'], [3.9, 'jump', 2.6],
    ],
  },
  {
    name: 'Cinder Stair', speed: 4.75, width: 1,
    beats: [
      [4.6, 'jump', 2.5], [3.3, 'turn', 1], [2.6, 'turn'],
      [3.5, 'jump', 2.6], [3.5, 'turn', -1], [2.8, 'jump', 2.3],
      [2.4, 'turn'], [3.1, 'jump', 2.7],
    ],
  },
  {
    name: 'The Knife Edge', speed: 5.05, width: .91,
    beats: [
      [4.9, 'turn', 1], [2.5, 'turn'], [3.4, 'jump', 2.8],
      [3.1, 'turn', -1], [2.4, 'turn'], [3.1, 'turn', 1],
      [2.8, 'jump', 2.4], [2.3, 'turn'], [3.3, 'jump', 2.7],
      [3.1, 'jump', 2.3],
    ],
  },
  {
    name: 'Vesper Chasm', speed: 5.4, width: .84,
    beats: [
      [5.1, 'jump', 2.7], [3.1, 'turn', -1], [2.6, 'jump', 2.6],
      [2.3, 'turn'], [3.3, 'turn', 1], [2.3, 'turn'],
      [3.2, 'jump', 2.9], [2.7, 'turn', -1], [3.1, 'turn'],
      [3.5, 'jump', 3],
    ],
  },
  {
    name: 'Last Light', speed: 5.72, width: .78,
    beats: [
      [4.7, 'turn', 1], [3.1, 'jump', 2.8], [2.4, 'turn'],
      [3.2, 'jump', 3.1], [2.9, 'turn', -1], [2.6, 'turn'],
      [3, 'turn', 1], [3, 'jump', 2.7], [2.4, 'turn'],
      [3.2, 'jump', 3.2], [2.9, 'jump', 3],
    ],
  },
];

export const PALETTE = {
  sky: ['#55405c', '#dd9274', '#392840'],
  fog: '#efac87',
  ridge: ['#b27075', '#865563', '#5f3c56', '#392b46'],
  rock: ['#ac6651', '#683d47', '#33243a'],
  trail: ['#7bada0', '#405f67'],
  gold: '#ffd489',
  mint: '#b8ffe0',
  fault: '#ff927a',
};

export const STORAGE_SLOT = 'cliff-escape-run:v2';
