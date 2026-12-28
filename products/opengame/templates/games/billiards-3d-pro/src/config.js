export const TABLE = {
  x: 5, z: 2.5, radius: 0.145,
  corner: 0.33, side: 0.315,
  step: 1 / 240, rollingDrag: 0.44, rollingFriction: 0.22,
  stopSpeed: 0.045, ballRestitution: 0.96, railRestitution: 0.79,
  minSpeed: 1.45, maxSpeed: 13.4, pocketTime: 0.33,
};

export const POCKETS = [
  { x: -5, z: -2.5, radius: TABLE.corner }, { x: 0, z: -2.5, radius: TABLE.side },
  { x: 5, z: -2.5, radius: TABLE.corner }, { x: -5, z: 2.5, radius: TABLE.corner },
  { x: 0, z: 2.5, radius: TABLE.side }, { x: 5, z: 2.5, radius: TABLE.corner },
];

export const COLORS = [
  '#f5ebd7', '#f3bc30', '#3273c4', '#e95039', '#804ab8', '#ef822c',
  '#1c8d69', '#8d353b', '#181918', '#f3bc30', '#3273c4', '#e95039',
  '#804ab8', '#ef822c', '#1c8d69', '#8d353b',
];

export const PALETTE = {
  felt: '#16865c', cushion: '#085037', mahogany: '#6f3422', apron: '#422118',
  trim: '#cd9b57', leather: '#201512', pocket: '#090908', ivory: '#f6eed4',
  aim: '#f6efd5', guide: '#eec672',
};

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Ball tuples are [number, x, z]. The cue ball starts at the stage's cue coordinate.
export const STAGES = [
  { name: 'Opening Shot', cue: [-2.9, 0], shots: 4, hint: 'Send the 1 into the far-right corner.',
    balls: [[1, 2.85, -1.4]], aim: [2.85, -1.4] },
  { name: 'Soft Touch', cue: [-2.3, 0.85], shots: 4, hint: 'Cut the 2 into a middle pocket.',
    balls: [[2, -0.72, -1.17]], aim: [-0.72, -1.17] },
  { name: 'Two to Go', cue: [-2.8, 0.7], shots: 5, hint: 'Sink both solids in either order.',
    balls: [[3, 2.85, 1.37], [4, 2.45, -1.55]], aim: [2.85, 1.37] },
  { name: 'Off the Rail', cue: [-2.3, -1.9], shots: 6, bank: 5, hint: 'Use a cushion on the shot that sinks the 5.',
    balls: [[5, 0.8, -1.45]], aim: [0.8, -1.45] },
  { name: 'Traffic', cue: [-3.55, 1.33], shots: 6, hint: 'Find a lane through the stripes and sink the 6.',
    balls: [[6, 3.35, -1.5], [10, -0.65, 0.15], [12, 0.65, -1.2], [15, 1.85, 0.2]],
    targets: [6], aim: [3.35, -1.5] },
  { name: 'Cross Table', cue: [-3.2, -0.42], shots: 7, hint: 'Clear three balls spread across the felt.',
    balls: [[7, -2.95, -1.6], [9, 0.52, 1.63], [11, 3.17, -0.88]], aim: [3.17, -0.88] },
  { name: 'Bank & Run', cue: [-2.7, 1.85], shots: 7, bank: 13, hint: 'Bank the shot that sinks the 13. Clear the 14 too.',
    balls: [[13, 0.9, 1.45], [14, 3.6, 1.67]], aim: [0.9, 1.45] },
  { name: 'The Combination', cue: [-2.95, 0.75], shots: 8, hint: 'Drive the 3 into the 12 or find your own route.',
    balls: [[3, 0.18, -0.68], [12, 0.68, -1.70], [7, 3.52, 1.63], [10, -1.12, -1.46]],
    targets: [12, 7], aim: [0.18, -0.68] },
  { name: 'The Black Ball', cue: [-2.75, 0.05], shots: 9, eight: true, hint: 'Clear the four colors before sinking the 8.',
    balls: [[1, -1.15, -1.95], [3, 2.8, 1.37], [5, 2.9, -1.6], [7, -3.45, 1.5], [8, 0.42, -0.18]],
    aim: [2.9, -1.6] },
  { name: 'Championship Rack', cue: [-2.9, 0], shots: 14, eight: true, match: true,
    hint: 'Break the rack, claim a group, then clear it before the 8.', balls: rack(), aim: [1.15, 0] },
];

function rack() {
  const numbers = [[1], [9, 2], [3, 8, 10], [11, 4, 12, 5], [6, 13, 7, 14, 15]];
  const spacing = TABLE.radius * 2 + 0.003;
  return numbers.flatMap((row, column) => row.map((number, index) => [
    number, 1.15 + column * spacing * Math.sqrt(3) / 2, (index - column / 2) * spacing,
  ]));
}

export const MATCH = { ...STAGES.at(-1), name: 'Classic 8-Ball', shots: 18 };
