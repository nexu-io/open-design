export const TABLE = {
  halfX: 5.6,
  halfZ: 2.8,
  radius: 0.197,
  pocketRadius: 0.395,
  cornerRadius: 0.46,
  step: 1 / 240,
  shotSpeed: 19,
  rollingDrag: 0.76,
  brake: 0.29,
  stopSpeed: 0.065,
  cushion: 0.77,
  restitution: 0.94,
};

export const CLOTH = '#177966';
export const COLORS = [
  '#faf1d9', '#f8bd3f', '#416ee0', '#ed5448', '#9863c5', '#f88b40', '#56a85d', '#b64157',
  '#191c20', '#f8bd3f', '#416ee0', '#ed5448', '#9863c5', '#f88b40', '#56a85d', '#b64157',
];

export const POCKETS = [-TABLE.halfZ, TABLE.halfZ].flatMap(z =>
  [-TABLE.halfX, 0, TABLE.halfX].map(x => ({
    x, z, radius: x === 0 ? TABLE.pocketRadius : TABLE.cornerRadius,
  }))
);

// Positions use [number, x, z]. Cue and aim are [x, z] on the cloth.
export const LEVELS = [
  { name: 'First Drop', shots: 3, cue: [-1.5, 1.35], aim: [0, -2.8], balls: [[1, -0.65, -1.002]], tip: 'Follow the guide to the middle pocket.' },
  { name: 'The Cut', shots: 4, cue: [0.2, 0.95], aim: [3.1, -0.85], balls: [[3, 3.4, -0.95], [10, -3.25, -0.9]], tip: 'Aim at the edge of a ball to change its angle.' },
  { name: 'Across the Felt', shots: 5, cue: [-4, 1], aim: [0.85, -0.7], balls: [[2, 1.2, -0.85], [11, 3.7, 1.2], [5, -0.85, -1.4]], tip: 'Long shots need a clean line and a little more power.' },
  { name: 'One Rail', shots: 5, cue: [-3.67, 1.11], aim: [-2.74, 0.51], balls: [[4, -2.35, 0.25]], bank: true, tip: 'Bounce the purple ball off a cushion before it drops.' },
  { name: 'Traffic Control', shots: 6, cue: [-3.8, -1.15], aim: [-0.6, 0.15], balls: [[6, -0.38, 0.23], [12, 0.38, -0.17], [9, 0.9, 0.44], [3, 3.6, -1.4]], tip: 'Open up the cluster before chasing the far corner.' },
  { name: 'Corner Office', shots: 6, cue: [0.25, 0.1], aim: [3.2, -1.7], balls: [[5, 3.6, -1.9], [10, -3.6, -1.9], [7, -3.6, 1.9], [13, 3.6, 1.9]], tip: 'Leave the cue ball near the center for your next shot.' },
  { name: 'Side Hustle', shots: 7, cue: [-3.9, 1.43], aim: [-1.35, 0.5], balls: [[1, -1.06, 0.39], [11, -2.2, -1.1], [4, 2.1, 0.7], [14, 2.6, -1.4], [8, 4.43, 1.8]], tip: 'Look for a lane to a side pocket.' },
  { name: 'Rail Riders', shots: 8, cue: [-3.2, 0.6], aim: [-2.5, -2.31], balls: [[2, -2.46, -2.52], [13, 2.7, -2.49], [15, 4.95, 0.95], [3, -4.88, -0.65], [6, 1.2, 2.36]], tip: 'Use gentle strokes to send balls along the cushions.' },
  { name: 'Combo Club', shots: 8, cue: [-4.22, 0.25], aim: [-0.7, 0.18], balls: [[1, -0.4, 0.18], [9, 0, 0.18], [3, 0.4, 0.18], [12, 0.2, -0.17], [6, 0.6, -0.17], [14, 1.21, 1.08]], tip: 'Drop several balls in one shot to build a combo.' },
  { name: 'The House Table', shots: 10, cue: [-4, 0], aim: [0.55, 0], balls: [[1, 0.77, 0], [10, 1.13, -0.21], [3, 1.13, 0.21], [12, 1.5, -0.42], [8, 1.5, 0], [14, 1.5, 0.42], [6, 1.86, -0.21], [15, 1.86, 0.21]], tip: 'Break the rack, then clear the table in ten shots.' },
];

export const SHOWCASE = {
  cue: [-2.75, 1.40], aim: [0.7, -0.75],
  balls: [[8, 0.56, -0.66], [1, 1.28, -0.91], [10, 2.72, -0.65], [3, 1.75, 0.53],
    [14, 0.51, 1.53], [5, -0.62, -1.62], [11, 3.45, 1.35], [7, 3.44, -1.72]],
};
