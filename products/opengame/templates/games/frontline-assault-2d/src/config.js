export const WIDTH = 390;
export const HEIGHT = WIDTH * 16 / 9;
export const GRID = { x: 23, y: 373, width: 344, row: 57, columns: 5, rows: 3, entry: 168, base: 552 };
export const TOTAL_WAVES = 20;
export const PREP_TIME = 10;
export const REGROUP_TIME = 5;
export const PALETTE = {
  cyan: '#80eee2', ice: '#d6fffa', ink: '#101c24', steel: '#3a6a73', amber: '#ffb969',
  coral: '#ff7864', cream: '#fff0d4', smoke: '#88a2aa', jade: '#58ad9c',
};

export const CARDS = {
  rifle: { name: 'Rifle squad', cost: 30, hp: 88, damage: 18, interval: .53, range: 275, instructions: 'Place a squad in an open tile' },
  gunner: { name: 'Gunner', cost: 55, hp: 125, damage: 13, interval: .22, range: 235, instructions: 'Place a gunner in an open tile' },
  grenade: { name: 'Grenade', cost: 27, cooldown: 6, damage: 75, radius: 74, instructions: 'Tap the field for a local blast' },
  airstrike: { name: 'Airstrike', cost: 56, cooldown: 13, damage: 115, instructions: 'Tap a lane to hit its full length' },
};

export const FOES = {
  s: { kind: 'scout', hp: 42, speed: 39, impact: 1, pressure: 14, value: 8, score: 100 },
  r: { kind: 'raider', hp: 67, speed: 29, impact: 1, pressure: 23, value: 10, score: 150 },
  h: { kind: 'heavy', hp: 155, speed: 19, impact: 2, pressure: 35, value: 17, score: 290 },
  c: { kind: 'carrier', hp: 330, speed: 15, impact: 3, pressure: 48, value: 28, score: 600 },
};

export const MODES = {
  standard: { armor: 1, speed: 1, supply: 8, base: 8 },
  veteran: { armor: 1.24, speed: 1.12, supply: 7, base: 6 },
};

// Each pair is a foe type followed by its lane number. Slashes separate timed arrival groups.
export const LEVELS = [
  { name: 'Ember Outpost', supply: 110, interval: 2.3, waves: ['s3/s2/s4/s3/s2s4', 's1/s5/r3/s2s4/r1r5/s3'] },
  { name: 'Floodgate', supply: 114, interval: 2.15, waves: ['r1r5/s1s5/s2s4/r2r4/s3s5', 'r3/s1s2/s4s5/h3/r2r4/s1s5'] },
  { name: 'Signal Ridge', supply: 119, interval: 2.05, waves: ['s2s4/r2r4/s2s4/h3/s1s5/r1r5', 'r1r3r5/s2s4/h2/s3r5/h4/s1s5'] },
  { name: 'Glass Depot', supply: 124, interval: 1.95, waves: ['r3r4/s1s2s5/h4/r1r5/s2s3/h3', 'h1h5/s2s4/r3r4/s1s5/r2r3/h2h4'] },
  { name: 'Dusk Junction', supply: 130, interval: 1.85, waves: ['s1s3s5/r2r4/h3/s2s4/r1r3r5/h1h5', 'r2r3r4/h2h4/s1s5/r1r5/c3/s2s4/r2r4'] },
  { name: 'Iron Viaduct', supply: 135, interval: 1.8, waves: ['h2h4/s1s3s5/r2r4/h3h5/s1s2/r3r4/h1', 'c1/r3r4/s2s5/h2h5/r1r3/c4/s2s3s5'] },
  { name: 'Ash Causeway', supply: 141, interval: 1.75, waves: ['r1r2r4r5/h1h5/s1s3s5/r2r3r4/h2h4/c3/s1s5', 'h3/s1s5/c2c4/r2r3r4/s1s2s4s5/h1h5/r3r5'] },
  { name: 'Blackline Works', supply: 147, interval: 1.7, waves: ['c1c5/r2r3r4/s1s5/h2h4/r1r5/c3/s2s4/h1h5', 'r1r3r5/c2/s1s3s5/h3h4/c4/r2r3r5/h1h5/s2s4'] },
  { name: 'Watchtower Zero', supply: 154, interval: 1.62, waves: ['h1h2h4h5/s1s3s5/c3/r2r4/h3/c1c5/s2s4/r1r3r5', 'c2c4/h1h5/r1r3r5/s2s4/c3/h2h4/r1r5/c1c5'] },
  { name: 'Last Rampart', supply: 160, interval: 1.55, waves: ['c1c3c5/s2s4/h2h4/r1r3r5/h1h3h5/c2c4/s1s3s5/h2h4', 'h1h2h3h4h5/c2c4/s1s3s5/r1r2r3r4r5/c1c5/h2h4/c3c3/s2s4/c1c3c5'] },
];

export const laneWidth = GRID.width / GRID.columns;
export const laneX = lane => GRID.x + (lane + .5) * laneWidth;
export const rowY = row => GRID.y + (row + .5) * GRID.row;
