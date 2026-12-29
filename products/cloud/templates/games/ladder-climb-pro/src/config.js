export const RULES = {
  maxFrame: 0.05,
  comboWindow: 0.72,
  comboLimit: 24,
  stepPoints: 10,
  turnPoints: 5,
  milestone: 8,
  lookAhead: 16,
  keepBehind: 7,
  endlessSeed: 44971,
};

// Each number gives the length of an uphill run before the staircase reverses.
export const STAGES = [
  { name: 'Meadow Gate', runs: [4, 4, 3, 5, 4], air: 6.0, gain: 0.94 },
  { name: 'Sunbeam Rise', runs: [3, 5, 5, 3, 4, 4], air: 5.6, gain: 0.87 },
  { name: 'Kite Crossing', runs: [5, 2, 2, 6, 3, 2, 4, 4], air: 5.2, gain: 0.79 },
  { name: 'Cloud Garden', runs: [4, 6, 2, 2, 5, 1, 2, 4, 5], air: 4.9, gain: 0.72 },
  { name: 'Windglass Pass', runs: [2, 3, 6, 2, 1, 5, 4, 5, 3, 2, 3], air: 4.6, gain: 0.66 },
  { name: 'Golden Switchbacks', runs: [5, 6, 1, 1, 5, 4, 1, 4, 2, 3, 4, 4, 2], air: 4.3, gain: 0.59 },
  { name: 'Cirrus Run', runs: [3, 1, 1, 6, 2, 2, 6, 5, 1, 1, 1, 4, 5, 3, 3], air: 4.0, gain: 0.54 },
  { name: 'Sundown Spire', runs: [6, 4, 1, 6, 1, 1, 3, 2, 5, 5, 1, 6, 5, 1, 4], air: 3.7, gain: 0.49 },
  { name: 'Aurora Traverse', runs: [2, 1, 1, 1, 2, 6, 6, 1, 1, 6, 3, 1, 2, 2, 6, 5, 1, 1, 4, 4], air: 3.4, gain: 0.44 },
  { name: 'Crown of the Sky', runs: [6, 1, 1, 6, 1, 1, 1, 1, 1, 4, 5, 1, 2, 5, 4, 1, 1, 6, 6, 4, 1, 1, 3, 4], air: 3.1, gain: 0.39 },
];

export const ENDLESS = { name: 'Endless Ascent', air: 4.5, gain: 0.65 };

export const ART = {
  width: 432,
  height: 768,
  stride: 34,
  rise: 39,
  hop: 0.19,
  fall: 0.75,
  skyTop: '#9bd1ed',
  skyBottom: '#eaf3c6',
  ink: '#123a40',
  jade: '#00ad8c',
  mint: '#adffe2',
  gold: '#ffc160',
  cream: '#ffedb2',
  coral: '#ff725f',
  atmospheres: ['#73d6c1', '#ffcc83', '#8bcfff', '#c3a4e9', '#8ed5e7', '#fbc186', '#8db8f8', '#f4a69b', '#c4b1ef', '#ffce86'],
};
