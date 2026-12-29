export const FIELD = { width: 450, height: 800 };
export const RULES = {
  magazine: 6,
  reloadTime: 1.18,
  sweetStart: 0.56,
  sweetEnd: 0.83,
  cleanBonus: 25,
  comboTime: 1.65,
  maxMultiplier: 5,
  shotGap: 0.09,
  openingTime: 0.95,
  waveGap: 1.0,
  maxStep: 0.05
};

export const CROWS = {
  scout: { radius: 28, health: 1, points: 100, speed: 1, feathers: ['#586b94', '#354466', '#182438'], rim: '#f7bc7c' },
  swift: { radius: 24, health: 1, points: 160, speed: 1.24, feathers: ['#618f89', '#305a5c', '#183540'], rim: '#96ead2' },
  guard: { radius: 33, health: 2, points: 220, speed: 0.88, feathers: ['#82678c', '#513956', '#291f3c'], rim: '#ffad72' },
  gold: { radius: 25, health: 1, points: 300, speed: 1.16, feathers: ['#a78151', '#79503c', '#3f2930'], rim: '#fff1a0' }
};

export const PALETTE = {
  skyTop: '#263847',
  skyMiddle: '#a16d64',
  skyHorizon: '#f6b875',
  ground: '#203b36',
  flare: '#fff1af',
  miss: '#ffd5a8',
  shade: '#13192a'
};

// A wave is a timed sequence of flight routes. Each entry is type, route, delay after the previous entry.
const s = (route, delay = 0.53) => ['scout', route, delay];
const f = (route, delay = 0.44) => ['swift', route, delay];
const g = (route, delay = 0.6) => ['guard', route, delay];
const b = (route, delay = 0.42) => ['gold', route, delay];

export const ROUTES = {
  rise: { from: [-64, 490], to: [514, 245], arc: -95, sway: 13 },
  skim: { from: [514, 445], to: [-64, 465], arc: -75, sway: 16 },
  dive: { from: [510, 205], to: [-63, 485], arc: 110, sway: 19 },
  crest: { from: [-64, 415], to: [514, 405], arc: -258, sway: 14 },
  dip: { from: [-64, 235], to: [514, 297], arc: 196, sway: 24 },
  glide: { from: [514, 300], to: [-64, 191], arc: -26, sway: 32 }
};

export const LEVELS = [
  { name: 'First Flight', speed: 0.88, escapes: 5, waves: [
    [s('rise', 0), s('skim', 0.86), s('crest', 0.76)],
    [s('dive', 0), s('rise', 0.68), s('skim', 0.68)],
    [s('crest', 0), s('dip'), s('glide', 0.72), b('skim', 0.74)]
  ] },
  { name: 'Low Branches', speed: 0.97, escapes: 5, waves: [
    [s('skim', 0), s('dive', 0.65), s('dip', 0.63), s('skim')],
    [s('dip', 0), s('rise', 0.4), s('crest'), f('skim', 0.66)],
    [s('skim', 0), f('dive'), s('dip'), s('rise'), b('glide')]
  ] },
  { name: 'Crosswind', speed: 1.04, escapes: 5, waves: [
    [s('crest', 0), f('glide'), s('dive'), f('rise')],
    [f('dip', 0), s('skim'), f('crest'), s('glide')],
    [s('dive', 0), f('rise'), s('dip'), f('skim'), b('crest')]
  ] },
  { name: 'The Bluff', speed: 1.09, escapes: 5, waves: [
    [g('skim', 0), s('rise'), g('dip'), s('crest')],
    [s('dive', 0), g('glide'), f('skim'), s('rise')],
    [g('crest', 0), f('dip'), g('dive'), f('glide'), b('skim')]
  ] },
  { name: 'Golden Hour', speed: 1.13, escapes: 5, waves: [
    [s('rise', 0), b('crest'), f('skim'), s('dive')],
    [g('dip', 0), b('glide', 0.35), s('skim'), f('rise')],
    [f('crest', 0), b('dive'), g('glide'), f('dip')],
    [g('rise', 0), b('skim'), s('crest'), f('dive'), b('glide')]
  ] },
  { name: 'Featherstorm', speed: 1.19, escapes: 5, waves: [
    [f('glide', 0), f('crest', 0.27), s('dive'), f('skim')],
    [g('dip', 0), f('rise', 0.32), f('glide'), g('skim')],
    [f('dive', 0), s('crest', 0.28), f('dip', 0.31), b('rise')],
    [g('skim', 0), f('crest', 0.28), f('dive'), g('glide'), b('dip')]
  ] },
  { name: 'Bramble Run', speed: 1.24, escapes: 5, waves: [
    [g('skim', 0), f('dip', 0.29), g('dive'), f('rise')],
    [f('crest', 0), g('glide', 0.37), s('dip'), g('skim'), b('rise')],
    [g('dip', 0), f('dive', 0.26), g('crest'), f('skim')],
    [f('rise', 0), g('dive', 0.3), f('dip', 0.37), g('glide'), b('crest')]
  ] },
  { name: 'Rush at Dusk', speed: 1.30, escapes: 5, waves: [
    [f('crest', 0), f('glide', 0.29), f('skim', 0.39), g('dip')],
    [g('rise', 0), f('dive', 0.25), b('glide'), f('crest', 0.31), s('skim')],
    [f('dip', 0), g('crest', 0.28), f('rise', 0.38), g('dive')],
    [g('skim', 0), b('crest', 0.28), f('dive', 0.29), f('glide', 0.33), g('rise'), b('dip')]
  ] },
  { name: 'Rook’s Gambit', speed: 1.35, escapes: 5, waves: [
    [g('crest', 0), g('dive', 0.36), f('skim', 0.27), f('rise')],
    [f('glide', 0), g('dip', 0.25), f('crest', 0.32), b('skim'), g('rise')],
    [g('skim', 0), f('dip', 0.24), g('glide', 0.41), f('crest', 0.26), b('dive')],
    [f('rise', 0), g('dip', 0.26), g('dive', 0.47), f('skim', 0.31), b('crest'), g('glide')]
  ] },
  { name: 'Last Light', speed: 1.42, escapes: 5, waves: [
    [f('glide', 0), g('crest', 0.22), f('dip', 0.33), g('skim', 0.43), b('dive')],
    [g('rise', 0), b('glide', 0.25), f('skim', 0.25), g('dip', 0.35), f('crest', 0.29)],
    [f('dive', 0), g('glide', 0.26), f('crest', 0.27), g('skim', 0.42), b('rise')],
    [g('dip', 0), f('rise', 0.22), g('dive', 0.35), b('crest', 0.25), f('glide', 0.29), g('skim', 0.37), b('dive')]
  ] }
];
