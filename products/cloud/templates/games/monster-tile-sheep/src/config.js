export const TILE = 56;
export const PITCH = 60;
export const TRAY_SIZE = 6;
export const STREAK_LIMIT = 4;

export const ANIMALS = [
  { name: 'Fox', tint: '#ff9354', pale: '#ffe1b5' },
  { name: 'Frog', tint: '#81dc78', pale: '#e7f9b9' },
  { name: 'Rabbit', tint: '#e3a5ed', pale: '#ffe5f6' },
  { name: 'Cat', tint: '#f1bb5c', pale: '#fff0b3' },
  { name: 'Penguin', tint: '#79b4ef', pale: '#ddf4ff' },
  { name: 'Bear', tint: '#cc9a83', pale: '#ffe0bf' },
  { name: 'Mouse', tint: '#afa9ea', pale: '#ece5ff' },
];

export const BOSS_PALETTES = [
  ['#d590f7', '#8a4ec7', '#463178', '#ffc277'],
  ['#b3e789', '#60a751', '#285e59', '#ffdc77'],
  ['#ff9bb6', '#cc527f', '#73396f', '#abc4ff'],
  ['#83e6e7', '#4a94bc', '#374680', '#fff6a5'],
  ['#ffbe69', '#dd7148', '#853e65', '#f6e177'],
];

// Each layer is a five-column mask. Keep the total tile count divisible by three.
export const LAYERS = [[0, 0], [.46, .46], [.92, .92], [1.38, .3]];

export const STAGES = [
  { name: 'Clover Gate', boss: 'Bramble Grump', palette: 0, kinds: 3, seed: 319,
    masks: ['.###./#####/.####/.....', '.##../.###./..#..'] },
  { name: 'Mossy Bend', boss: 'Mossmunch', palette: 1, kinds: 4, seed: 543,
    masks: ['.###./#####/#####/..##.', '.###./####./.##..'] },
  { name: 'Thistle Trail', boss: 'Pricklepop', palette: 2, kinds: 4, seed: 102,
    masks: ['##.##/#####/#####/.###.', '###../.#.#./###../.##..', '..#../.##..'] },
  { name: 'Moonpool', boss: 'Puddlefang', palette: 3, kinds: 5, seed: 888,
    masks: ['.###./#####/#####/.###.', '####./##.#./.###./..#..', '.##../.##../.##..'] },
  { name: 'Amber Orchard', boss: 'Honeyhorn', palette: 4, kinds: 5, seed: 940,
    masks: ['#####/#####/#####/#####', '####./.###./.###.', '.###./##.../..#..'] },
  { name: 'Fern Hollow', boss: 'Bog Bonbon', palette: 1, kinds: 6, seed: 230,
    masks: ['#####/#####/#####/.####', '####./####./.###./..#..', '.###./.###./.#...', '..#../.###.'] },
  { name: 'Wildberry Ridge', boss: 'Berry Bruiser', palette: 2, kinds: 6, seed: 628,
    masks: ['#####/#####/#####/#####', '####./####./####./.##..', '.##../###../.##..', '.#.../##.../.#...'] },
  { name: 'Cloudstep', boss: 'Cirrus Chomp', palette: 3, kinds: 6, seed: 486,
    masks: ['#####/#####/#####/#####', '####./####./####./.###.', '###../.##../###..', '.#.../###../.#...'] },
  { name: 'Sunspore Keep', boss: 'Cinder Puff', palette: 4, kinds: 7, seed: 765,
    masks: ['#####/#####/#####/#####', '####./####./####./.###.', '###../###../###..', '##.../###../##...'] },
  { name: 'Bramble Crown', boss: 'King Grumble', palette: 0, kinds: 7, seed: 937,
    masks: ['#####/#####/#####/#####', '####./####./####./####.', '###../###../###..', '###../###../###..'] },
];
