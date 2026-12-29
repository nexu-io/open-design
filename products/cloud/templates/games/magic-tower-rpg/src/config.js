// Maps are read top to bottom. Every character is one tile.
// # wall, . floor, @ spawn, ^ stairs, g/b/r keys, G/B/R doors,
// + ruby potion, / blade, ] shield, $ treasure, m/e/k enemies.
export const FLOORS = [
  { name: 'Lantern Gate', tint: '#69dfbc', rows: [
    '#########', '#..^...$#', '####m####', '#.+.../.#', '#.#...#.#',
    '####G####', '#g......#', '#..@...+#', '#########',
  ] },
  { name: 'The Cistern', tint: '#70c9f4', rows: [
    '#########', '#^.....$#', '#e#######', '#...+...#', '#.#.#.#/#',
    '#######B#', '#b..m...#', '#..@.+..#', '#########',
  ] },
  { name: 'Ruby Reliquary', tint: '#fc849c', rows: [
    '#########', '#$.^...+#', '###e#####', '#.../..]#', '#.#####.#',
    '#R#####G#', '#r..m..g#', '#.+.@...#', '#########',
  ] },
  { name: 'The Gilded Vault', tint: '#f5ca7e', rows: [
    '#########', '#$.....^#', '#######k#', '#....+..#', '#.###.#.#',
    '#B#G#####', '#b...g..#', '#].m@./.#', '#########',
  ] },
  { name: 'Moth Archive', tint: '#c1a5ff', rows: [
    '#########', '#^.....$#', '#e###k###', '#..B...+#', '#.###.#/#',
    '#G#####R#', '#..r.g..#', '#b.e@..]#', '#########',
  ] },
  { name: 'Mirror Cells', tint: '#83eedb', rows: [
    '#########', '#$..^...#', '###k#e###', '#...#...#', '#+/.#.]$#',
    '#B#####R#', '#...m.r.#', '#.b.@...#', '#########',
  ] },
  { name: 'Ember Foundry', tint: '#ff9b69', rows: [
    '#########', '#...^...#', '#k#####e#', '#.+.../$#', '#.#.###.#',
    '#R#G#####', '#.e..g..#', '#r..@+.]#', '#########',
  ] },
  { name: 'The Bell Crypt', tint: '#99aaff', rows: [
    '#########', '#$.....^#', '#####k###', '#.e.+...#', '#.###B#]#',
    '#G#####R#', '#g..m..r#', '#./.@.b.#', '#########',
  ] },
  { name: 'The Crown Stair', tint: '#f4a2cf', rows: [
    '#########', '#^..$...#', '#k#######', '#...+B..#', '#.####e.#',
    '#R#####G#', '#..m.r.g#', '#].b@./.#', '#########',
  ] },
  { name: 'Throne of Glass', tint: '#ffe49b', rows: [
    '#########', '#$..^..$#', '####k####', '#./...+.#', '#.#e#e#]#',
    '#R#####B#', '#.g..r..#', '#+/m@b..#', '#########',
  ] },
];

export const GRID = 9;
export const STEP_SECONDS = .135;
export const COMBO_SECONDS = 4;
export const DIRECTIONS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };

export const COLORS = {
  ink: '#131220', plum: '#251d3a', gold: '#f6cf83', ivory: '#fff0cb',
  ruby: '#ff6f89', teal: '#7ee3cc', violet: '#ae91fb', stone: '#746681',
};
export const LOCKS = {
  g: { name: 'Amber', color: COLORS.gold, shape: 'diamond' },
  b: { name: 'Azure', color: '#6bcbff', shape: 'circle' },
  r: { name: 'Crimson', color: COLORS.ruby, shape: 'triangle' },
};

export const LOOT = {
  '+': { name: 'Ruby potion', stat: 'hp', amount: 26, points: 20, color: COLORS.ruby },
  '/': { name: 'Silver blade', stat: 'attack', amount: 5, points: 45, color: COLORS.teal },
  ']': { name: 'Aegis shield', stat: 'guard', amount: 3, points: 45, color: COLORS.violet },
  '$': { name: 'Crown cache', points: 125, color: COLORS.gold },
};
export const ENEMIES = {
  m: { name: 'Wisp', hp: 16, attack: 8, guard: 2, points: 50, color: '#84edca' },
  e: { name: 'Hollow', hp: 27, attack: 13, guard: 5, points: 80, color: '#cbb0ff' },
  k: { name: 'Sentinel', hp: 40, attack: 18, guard: 7, points: 135, color: '#ffae83' },
};

export function checkpoint(stage) {
  return { hp: 39 + stage * 3, attack: 10 + stage * 2, guard: 3 + stage };
}

export function enemyAt(tile, stage) {
  const enemy = ENEMIES[tile];
  return { ...enemy, hp: enemy.hp + stage * 5,
    attack: enemy.attack + stage * 2, guard: enemy.guard + stage };
}
