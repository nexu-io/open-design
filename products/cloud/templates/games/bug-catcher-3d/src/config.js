export const FIELD = { x: 2.95, z: 3.55 };
export const COMBO_WINDOW = 2.35;
export const FEVER_LENGTH = 5;
export const FEVER_CHAIN = 5;
export const WASP_PENALTY = 3;

export const BUGS = {
  ladybug:   { name: 'Ladybug',       points: 100, speed: 1.48, color: 0xef443d },
  beetle:    { name: 'Golden Beetle', points: 160, speed: 1.12, color: 0xffba29 },
  scarab:    { name: 'Jewel Scarab',  points: 200, speed: 1.92, color: 0x15cc9f },
  dragonfly: { name: 'Dragonfly',     points: 230, speed: 2.42, color: 0x28c6f7, airborne: true },
  ant:       { name: 'Fast Ant',      points: 140, speed: 2.92, color: 0xc65b58 },
  wasp:      { name: 'Wasp',          points: 0, speed: 2.12, color: 0xffcf3b, airborne: true, hazard: true },
};

export const HABITATS = {
  stump:    { name: 'The Old Stump', top: '#f4bb73', edge: '#844528', accent: '#f09847', leaf: '#599943', flower: '#fff0a7' },
  fungi:    { name: 'Mushroom Grove', top: '#c1db83', edge: '#715440', accent: '#8962bd', leaf: '#6fa042', flower: '#ffc4e7' },
  pond:     { name: 'Lily-Pad Pond', top: '#79d7be', edge: '#2d7767', accent: '#32b8a9', leaf: '#61a846', flower: '#ffd0e5' },
  meadow:   { name: 'Sunlit Meadow', top: '#cde77a', edge: '#827235', accent: '#e5a537', leaf: '#76a945', flower: '#fff5bd' },
};

export const STAGES = [
  { name: 'Stump Scouts',   habitat: 'stump',  time: 34, goal: 800,  quota: 3, crowd: 4, pace: 0.80, waves: [['ladybug', 'beetle', 'ladybug'], ['beetle', 'ladybug', 'ant']] },
  { name: 'Barkside Dash',  habitat: 'stump',  time: 32, goal: 1250, quota: 4, crowd: 4, pace: 0.92, waves: [['ladybug', 'ant', 'beetle'], ['scarab', 'ant', 'wasp', 'ladybug']] },
  { name: 'Cap Parade',     habitat: 'fungi',  time: 32, goal: 1500, quota: 4, crowd: 5, pace: 1.00, waves: [['scarab', 'ladybug', 'beetle'], ['ant', 'scarab', 'wasp', 'beetle']] },
  { name: 'Spore Sprint',   habitat: 'fungi',  time: 31, goal: 1850, quota: 5, crowd: 5, pace: 1.08, waves: [['ant', 'beetle', 'scarab', 'wasp'], ['dragonfly', 'scarab', 'ant', 'wasp']] },
  { name: 'Pond Hoppers',   habitat: 'pond',   time: 30, goal: 2150, quota: 5, crowd: 5, pace: 1.14, waves: [['dragonfly', 'beetle', 'scarab', 'ladybug'], ['dragonfly', 'ant', 'wasp', 'scarab']] },
  { name: 'Ripple Rush',    habitat: 'pond',   time: 29, goal: 2550, quota: 6, crowd: 6, pace: 1.23, waves: [['dragonfly', 'scarab', 'wasp', 'ant'], ['ant', 'dragonfly', 'wasp', 'beetle', 'wasp']] },
  { name: 'Clover Chase',   habitat: 'meadow', time: 28, goal: 2950, quota: 6, crowd: 6, pace: 1.32, waves: [['ant', 'scarab', 'wasp', 'ladybug'], ['dragonfly', 'wasp', 'ant', 'scarab', 'wasp']] },
  { name: 'Garden Stampede',habitat: 'meadow', time: 27, goal: 3400, quota: 7, crowd: 6, pace: 1.43, waves: [['dragonfly', 'ant', 'wasp', 'scarab', 'beetle'], ['wasp', 'dragonfly', 'ant', 'scarab', 'wasp', 'beetle']] },
];

export const COURSES = [
  { name: 'Full Garden', first: 0, last: 7 },
  { name: 'Stump Trail', first: 0, last: 1 },
  { name: 'Mushroom Grove', first: 2, last: 3 },
  { name: 'Lily-Pad Pond', first: 4, last: 5 },
  { name: 'Sunlit Meadow', first: 6, last: 7 },
];

export const MODES = [
  { name: 'Classic', time: 1, pace: 1 },
  { name: 'Blitz', time: 0.76, pace: 1.19 },
];
