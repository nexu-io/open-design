export const SETTINGS = {
  arms: 4,
  fadeTime: 1.35,
  inputInterval: 0.085,
  swipeStep: 24,
  comboWindow: 0.55,
  maxCombo: 8,
  maxPixelRatio: 2,
};

export const PALETTES = {
  mint: { root: '#56d8a7', tip: '#c2fff1', flare: '#59f7bb', haze: '#116251' },
  sky: { root: '#51aaf6', tip: '#c9f8ff', flare: '#69dbff', haze: '#143d74' },
  gold: { root: '#d69145', tip: '#fff2c4', flare: '#ffcd72', haze: '#714525' },
  rose: { root: '#e45eab', tip: '#ffe2f3', flare: '#ff97cd', haze: '#702a5b' },
  ultraviolet: { root: '#926bfa', tip: '#f2daff', flare: '#bd9aff', haze: '#46277b' },
};

// Each stage defines its bloom count, time limit and branch geometry.
export const STAGES = [
  { name: 'First Light', palette: 'mint',     beats: 12, blooms: 1, time: 42, fork: .49, taper: .72, twist: .04, root: 48 },
  { name: 'Blue Fern',   palette: 'sky',      beats: 14, blooms: 1, time: 38, fork: .62, taper: .70, twist: -.1, root: 50 },
  { name: 'Amber Moss',  palette: 'gold',     beats: 15, blooms: 1, time: 32, fork: .75, taper: .73, twist: .12, root: 52 },
  { name: 'Night Orchid', palette: 'rose',    beats: 11, blooms: 2, time: 40, fork: .50, taper: .75, twist: -.16, root: 53 },
  { name: 'Violet Tide', palette: 'ultraviolet', beats: 13, blooms: 2, time: 38, fork: .67, taper: .72, twist: .23, root: 55 },
  { name: 'Glass Canopy', palette: 'sky',     beats: 15, blooms: 2, time: 34, fork: .82, taper: .76, twist: -.18, root: 57 },
  { name: 'Wild Ember',   palette: 'gold',    beats: 12, blooms: 3, time: 37, fork: .58, taper: .74, twist: .28, root: 58 },
  { name: 'Coral Echo',   palette: 'rose',    beats: 14, blooms: 3, time: 34, fork: .88, taper: .73, twist: -.22, root: 60 },
  { name: 'Ghost Circuit', palette: 'ultraviolet', beats: 16, blooms: 3, time: 31, fork: .66, taper: .77, twist: .32, root: 62 },
  { name: 'Evergarden',   palette: 'mint',    beats: 17, blooms: 4, time: 35, fork: .77, taper: .76, twist: -.30, root: 65 },
];
