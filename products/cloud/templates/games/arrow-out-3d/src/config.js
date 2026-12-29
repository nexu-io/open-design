export const SETTINGS = {
  spacing: 1.05,
  lives: 5,
  points: 100,
  comboBonus: 25,
  tapSlop: 8,
  orbitSpeed: 0.008,
  launchSeconds: 0.58,
};

export const DIRECTIONS = [
  { vector: [1, 0, 0], color: '#ff8f6f', light: '#ffca9a' },
  { vector: [-1, 0, 0], color: '#ee7caf', light: '#ffc9e0' },
  { vector: [0, 1, 0], color: '#b4d958', light: '#eaff9f' },
  { vector: [0, -1, 0], color: '#9c8cf4', light: '#d8c8ff' },
  { vector: [0, 0, 1], color: '#4fcbd6', light: '#a7fbff' },
  { vector: [0, 0, -1], color: '#ffc368', light: '#ffe9aa' },
];

function voxelShape(width, height, depth, includes = () => true) {
  const cells = [];
  for (let y = 0; y < height; y++) {
    for (let z = 0; z < depth; z++) {
      for (let x = 0; x < width; x++) {
        if (includes(x, y, z)) cells.push([x, y, z]);
      }
    }
  }
  return cells;
}

const heart = ['..#..', '.###.', '#####', '##.##'];
const star = [
  '##...##',
  '.#...#.',
  '.#####.',
  '.#####.',
  '#######',
  '..###..',
  '...#...',
];

// The spiral climbs around its center in stair-shaped quarter turns.
const spiral = [
  [[0, 0], [1, 0], [2, 0]],
  [[2, 0], [3, 0], [4, 0], [4, 1]],
  [[4, 1], [4, 2], [4, 3], [4, 4]],
  [[4, 4], [3, 4], [2, 4], [1, 4], [0, 4]],
  [[0, 4], [0, 3], [0, 2], [1, 2], [2, 2]],
];

export const LEVELS = [
  { name: 'Cube', seed: 153, depth: 0.48, cells: voxelShape(2, 2, 2), openers: { '1,0,1': 4, '1,1,0': 0 } },
  { name: 'Cross', seed: 43, depth: 0.53, cells: voxelShape(5, 3, 3,
    (x, y, z) => (y === 1 && z === 1) || (x === 2 && (y === 1 || z === 1))) },
  { name: 'Arch', seed: 617, depth: 0.58, cells: voxelShape(4, 3, 2,
    (x, y) => x === 0 || x === 3 || y === 2) },
  { name: 'Twin Towers', seed: 552, depth: 0.63, cells: voxelShape(5, 4, 2,
    (x, y, z) => (x < 2 && (y < 3 || z === 0)) || (x > 2 && (y < 2 || x === 4)) || y === 0) },
  { name: 'Heart', seed: 154, depth: 0.69, cells: voxelShape(5, 4, 2,
    (x, y) => heart[y][x] === '#') },
  { name: 'Pyramid', seed: 799, depth: 0.74, cells: voxelShape(5, 3, 5,
    (x, y, z) => x >= y && x <= 4 - y && z >= y && z <= 4 - y) },
  { name: 'Hollow Frame', seed: 273, depth: 0.78, cells: voxelShape(4, 4, 4,
    (x, y, z) => [x, y, z].filter(n => n === 0 || n === 3).length >= 2) },
  { name: 'Spiral', seed: 1039, depth: 0.81, cells: voxelShape(5, 5, 5,
    (x, y, z) => spiral[y].some(([column, row]) => x === column && z === row)) },
  { name: 'Crown', seed: 901, depth: 0.84, cells: voxelShape(5, 3, 3,
    (x, y, z) => y === 0 || (y === 1 && z !== 1) || (y === 2 && x % 2 === 0 && z !== 1)) },
  { name: 'Bridge', seed: 378, depth: 0.87, cells: voxelShape(7, 4, 3,
    (x, y, z) => y === 1 || (y === 0 && (x === 1 || x === 5)) ||
      (y === 2 && (z !== 1 || x === 1 || x === 5)) || (y === 3 && z !== 1 && (x === 1 || x === 5))) },
  { name: 'Star', seed: 1171, depth: 0.91, cells: voxelShape(7, 7, 3,
    (x, y, z) => star[y][x] === '#' && (z === 1 || (x >= 2 && x <= 4 && y >= 2 && y <= 4))) },
  { name: 'Fortress', seed: 2017, depth: 0.96, cells: voxelShape(5, 5, 5, (x, y, z) => {
    const rim = x === 0 || x === 4 || z === 0 || z === 4;
    const turret = (x === 0 || x === 4) && (z === 0 || z === 4);
    return (rim && y < 3) || (rim && y === 3 && (x + z) % 2 === 0) ||
      (turret && y === 4) || (x === 2 && z === 2 && y < 4);
  }) },
];
