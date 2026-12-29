export const RULES = {
  traySize: 7,
  tileSize: 62,
  columnStep: 62,
  rowStep: 64,
  layerOffset: 23,
  matchPoints: 100,
  pickPoints: 10,
  comboTime: 5,
  maxDelta: 0.05,
};

export const OBJECTS = [
  { name: 'Disco Banana', face: '#fff0a1', rim: '#d8a23f', ink: '#46264d' },
  { name: 'Toast Boss', face: '#ffccae', rim: '#d47a58', ink: '#522f3b' },
  { name: 'Space Pigeon', face: '#d9caff', rim: '#a187d1', ink: '#3d325f' },
  { name: 'Fizzy Goblin', face: '#bbf1d3', rim: '#64b69a', ink: '#284d48' },
  { name: 'Tiny UFO', face: '#bce9ff', rim: '#6ba6cf', ink: '#2d426b' },
  { name: 'Office Ghost', face: '#fbd4ee', rim: '#c984b2', ink: '#543759' },
  { name: 'Frog Prince', face: '#e6f5aa', rim: '#a5b95e', ink: '#354934' },
  { name: 'Cowboy Boot', face: '#ffc9d2', rim: '#d98094', ink: '#562d4c' },
];

// The first two entries are grid offsets. Each # places one tile.
export const LEVELS = [
  { name: 'Snack Break', seed: 19, kinds: 3, weave: 1, boosts: 2, layers: [
    [0, 0, '.###.', '#####', '.###.'],
    [0.25, 0.25, '..##.', '.###.', '..##.'],
  ] },
  { name: 'Desk Drawer', seed: 43, kinds: 4, weave: 2, boosts: 2, layers: [
    [0, 0, '#####', '#.#.#', '#####', '.###.'],
    [-0.25, 0.25, '.###.', '.##..', '.###.'],
  ] },
  { name: 'Odd Parade', seed: 73, kinds: 5, weave: 2, boosts: 2, layers: [
    [0, 0, '#####', '#####', '#####', '.###.'],
    [0.25, -0.25, '.###.', '.###.', '.###.'],
    [-0.25, 0.25, '..#..', '..##.'],
  ] },
  { name: 'Midnight Fridge', seed: 101, kinds: 5, weave: 3, boosts: 2, layers: [
    [0, 0, '#.###', '#####', '#####', '###.#'],
    [-0.25, 0.25, '.###.', '.###.', '.###.'],
    [0.25, -0.25, '..##.', '.##..', '..##.'],
  ] },
  { name: 'Lost & Found', seed: 144, kinds: 6, weave: 3, boosts: 2, layers: [
    [0, 0, '.####', '#####', '#####', '####.'],
    [0.25, 0.25, '####.', '.###.', '.####'],
    [-0.25, -0.25, '.###.', '.###.', '..#..'],
    [0.25, 0.25, '..#..', '.##..'],
  ] },
  { name: 'Goblin Market', seed: 208, kinds: 6, weave: 3, boosts: 2, layers: [
    [0, 0, '#####', '#####', '#####', '.###.', '.###.'],
    [-0.25, -0.25, '.###.', '#####', '.###.'],
    [0.25, 0.25, '..##.', '.###.', '.##..'],
    [-0.25, 0.25, '..###'],
  ] },
  { name: 'Frog Hotel', seed: 313, kinds: 7, weave: 3, boosts: 1, layers: [
    [0, 0, '#####', '#####', '##.##', '#####', '#####'],
    [0.25, 0.25, '.###.', '####.', '.####', '.###.'],
    [-0.25, -0.25, '.###.', '.###.', '.###.'],
    [0.25, 0.25, '..##.', '.##..'],
  ] },
  { name: 'UFO Laundromat', seed: 418, kinds: 7, weave: 4, boosts: 1, layers: [
    [0, 0, '.###.', '#####', '#####', '#####', '.###.'],
    [-0.25, 0.25, '#####', '.###.', '.###.', '#####'],
    [0.25, -0.25, '.###.', '#####', '.###.'],
    [-0.25, -0.25, '.##..', '.###.', '..##.'],
    [0.25, 0.25, '..##.'],
  ] },
  { name: 'Chaos Cabinet', seed: 505, kinds: 8, weave: 4, boosts: 1, layers: [
    [0, 0, '#####', '#####', '#####', '#####', '#####'],
    [0.25, -0.25, '.###.', '#####', '#####', '####.'],
    [-0.25, 0.25, '.###.', '#####', '.###.'],
    [0.25, 0.25, '.###.', '.###.', '.###.'],
    [-0.25, -0.25, '.##..', '..##.'],
  ] },
  { name: 'The Big Weird', seed: 629, kinds: 8, weave: 4, boosts: 1, layers: [
    [0, 0, '#####', '#####', '#####', '#####', '#####'],
    [-0.25, -0.25, '####.', '#####', '#####', '.####'],
    [0.25, 0.25, '.###.', '#####', '#####', '.###.'],
    [-0.25, 0.25, '.###.', '.###.', '.###.'],
    [0.25, -0.25, '.###.', '.###.'],
    [-0.25, -0.25, '.##..', '..##.'],
  ] },
];
