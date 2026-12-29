export const RULES = Object.freeze({
  matchSize: 3,
  pointsPerTriple: 120,
  maxCombo: 5,
  spacing: 1.06,
});

export const TILES = [
  { name: 'Solar', mark: 'sun', color: '#f2a44e', ink: '#78351f' },
  { name: 'Bloom', mark: 'flower', color: '#e97f9d', ink: '#82294e' },
  { name: 'Current', mark: 'waves', color: '#56c8cb', ink: '#14546b' },
  { name: 'Orbit', mark: 'orbit', color: '#a290ed', ink: '#42337d' },
  { name: 'Sprout', mark: 'leaf', color: '#a6cf65', ink: '#395726' },
  { name: 'Glint', mark: 'star', color: '#67a8ec', ink: '#244981' },
  { name: 'Ember', mark: 'flame', color: '#ec806b', ink: '#782b35' },
  { name: 'Pearl', mark: 'diamond', color: '#ece0a3', ink: '#645526' },
];

// Floors run bottom to top. Each row runs front to back; # places a cube.
export const STAGES = [
  { name: 'First Light', note: 'Learn the rhythm', slots: 7, kinds: 4, weave: 2, seed: 83,
    floors: ['###/###/###', '.../###/...'] },
  { name: 'Tidepool', note: 'Look around the back', slots: 7, kinds: 5, weave: 2, seed: 121,
    floors: ['####/####/####', '.##./####/.##.', '..../..#./....'] },
  { name: 'Crosswind', note: 'Follow the arms', slots: 7, kinds: 5, weave: 3, seed: 72,
    floors: ['.##./####/####/.##.', '.##./####/####/.##.', '..../.##./..#./....'] },
  { name: 'The Kiln', note: 'Open up the core', slots: 7, kinds: 6, weave: 3, seed: 241,
    floors: ['###/###/###', '###/###/###', '###/###/###'] },
  { name: 'Terraces', note: 'Peel the upper steps', slots: 6, kinds: 6, weave: 3, seed: 92,
    floors: ['####/####/####/####', '###./###./###./....', '##../##../..../....', '.#../..../..../....'] },
  { name: 'Two Towers', note: 'Work both columns', slots: 6, kinds: 7, weave: 3, seed: 154,
    floors: ['####/####/####', '####/#..#/####', '##../#..#/..##', '##../...#/..##'] },
  { name: 'The Vault', note: 'Make room for the center', slots: 6, kinds: 7, weave: 3, seed: 109,
    floors: ['####/####/####/####', '####/####/####/####', '####/####/####/####', '..../.##./..#./....'] },
  { name: 'Pinwheel', note: 'Chase matches around the stack', slots: 6, kinds: 8, weave: 3, seed: 311,
    floors: ['.###/.###/###./###.', '.###/####/####/###.', '###./####/####/.###', '##../.##./.##./..##'] },
  { name: 'Deep Cut', note: 'Keep an escape slot open', slots: 5, kinds: 8, weave: 2, seed: 110,
    floors: ['#####/#####/#####/#####', '#####/#####/#####/#####', '.###./#####/#####/.###.', '..#../.###./.###./.....'] },
  { name: 'Crown Jewel', note: 'Clear the whole crown', slots: 5, kinds: 8, weave: 2, seed: 477,
    floors: ['.###./#####/#####/#####/.###.', '#####/#####/#####/#####/#####',
      '#####/#####/#####/#####/#####', '#.#.#/.###./#####/.###./#.#..'] },
];
