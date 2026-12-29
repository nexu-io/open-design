export const PALETTE = {
  A: { name: 'Ruby', body: 0xe23665, light: 0xff9dae, deep: 0x690d37, mark: 'diamond' },
  B: { name: 'Jade', body: 0x19baa0, light: 0xa1ffe3, deep: 0x075b55, mark: 'ring' },
  C: { name: 'Amber', body: 0xf8a53c, light: 0xffe29b, deep: 0x8d4011, mark: 'triangle' },
  D: { name: 'Sapphire', body: 0x4f91ff, light: 0xc1ddff, deep: 0x24377f, mark: 'square' },
  E: { name: 'Amethyst', body: 0xaf6af0, light: 0xefd1ff, deep: 0x552483, mark: 'cross' },
  F: { name: 'Peridot', body: 0x9acc36, light: 0xeaffab, deep: 0x435c16, mark: 'hex' },
};

export const DIRECTIONS = {
  up: { x: 0, z: -1 },
  down: { x: 0, z: 1 },
  left: { x: -1, z: 0 },
  right: { x: 1, z: 0 },
};

export const TUNING = {
  dragDeadZone: 0.17,
  snapDistance: 0.45,
  lowMoves: 3,
  pointsPerTile: 100,
  comboPoints: 50,
  bonusPerMove: 25,
  maxDelta: 0.05,
};

// Letters form rigid jewels. Dots are vacant, and hashes are fixed pillars.
// Gate positions are zero-based from left to right or top to bottom.
// Solution strings encode jewel, direction initial, and distance for regression checks.

export const STAGES = [
  {
    name: 'First Light', moves: 5,
    grid: ['.....', '.....', '.AA..', '.....', '...B.'],
    gates: [['A', 'left', 2], ['B', 'right', 4]],
    solution: 'Br1 Al1',
  },
  {
    name: 'Borrowed Lane', moves: 7,
    grid: ['.....', '..C..', '..B..', '.AA..', '.....'],
    gates: [['A', 'right', 3], ['B', 'up', 2], ['C', 'left', 1]],
    solution: 'Ar2 Cl2 Bu2',
  },
  {
    name: 'Stone Teeth', moves: 10,
    grid: ['..#..', 'DD...', '.BB#.', '.C.A.', '...A.'],
    gates: [['A', 'right', 3, 2], ['B', 'up', 0, 2], ['C', 'down', 2], ['D', 'left', 0]],
    solution: 'Ar1 Cr1 Cd1 Bl1 Du1 Bu2',
  },
  {
    name: 'The Crooked Key', moves: 11,
    grid: ['..#...', '.BB.C.', '..B.C.', '....A.', '.DD.A.', '...##.'],
    gates: [['A', 'left', 2, 2], ['B', 'right', 1, 2], ['C', 'up', 5], ['D', 'down', 0, 2]],
    solution: 'Dl1 Dd1 Al4 Au1 Cr1 Cu1 Br3',
  },
  {
    name: 'Jade Crossing', moves: 13,
    grid: ['.....#', '.BBA..', '..AAE.', '.DD.E.', '..C...', '#.....'],
    gates: [['A', 'down', 3, 2], ['B', 'right', 1], ['C', 'up', 0], ['D', 'up', 2, 2], ['E', 'left', 1, 2]],
    solution: 'Cl2 Cu4 Dl1 Ad3 Dr2 Ar1 Br3 Du3 El4 Eu1',
  },
  {
    name: 'Twin Pillars', moves: 14,
    grid: ['......', '.AA#B.', '.A..B.', '.CC#..', '.DEE..', '.D....'],
    gates: [['A', 'right', 3, 2], ['B', 'left', 2, 2], ['C', 'right', 5, 1], ['D', 'down', 2, 1], ['E', 'down', 4, 2]],
    solution: 'Er2 Ed1 Dr1 Cd2 Cr3 Bd3 Bl4 Bu2 Ad3 Ar3 Au1',
  },
  {
    name: 'The Narrow Stair', moves: 17,
    grid: ['.#....', '.AAB..', '..AB..', '...#EE', '..CC.D', '.F...D'],
    gates: [['A', 'down', 4, 2], ['B', 'left', 1, 2], ['E', 'left', 3, 1], ['C', 'right', 1, 1], ['D', 'left', 4, 2], ['F', 'right', 0, 1]],
    solution: 'Eu2 Du2 Cr2 Ad3 Bl3 El4 Ed2 Du1 Dl5 Dd3 Cu3 Ar3 Fr4 Fu5',
  },
  {
    name: 'Sapphire Vault', moves: 18,
    grid: ['..#...', '.BBEE.', '.B..E.', '..AC..', '..ACD.', '#F..D.'],
    gates: [['B', 'right', 0, 2], ['E', 'down', 3, 2], ['A', 'up', 5, 1], ['C', 'up', 4, 1], ['D', 'up', 0, 1], ['F', 'right', 2, 1]],
    solution: 'Er1 Cu3 Dl1 Ed3 Cr1 Br3 Fu3 Bu1 Fr4 Du3 Dl3 Du1 El1 Ar3 Au3',
  },
  {
    name: 'The Interlock', moves: 19,
    grid: ['..#..#', '.AABB.', '.A.CB.', '..DC.#', '.ED.FF', '#E....'],
    gates: [['A', 'up', 3, 2], ['B', 'right', 4, 2], ['C', 'down', 1, 1], ['D', 'left', 2, 2], ['E', 'down', 5, 1], ['F', 'left', 0, 1]],
    solution: 'Cd2 Bd1 Ar1 Eu3 Dl2 Du1 Cl2 Fl4 Bd2 Ar1 Au1 Er3 Fu4 Br1 Ed3 Er1',
  },
  {
    name: 'Crown Chamber', moves: 21,
    grid: ['.#.....', '.AABCC.', '.A.B.C.', '#.D.E..', '..D#EF.', '...EEF.', '.#...#.'],
    gates: [['A', 'up', 5, 2], ['B', 'down', 3, 1], ['C', 'right', 4, 2], ['D', 'down', 0, 1], ['E', 'right', 0, 3], ['F', 'up', 0, 1]],
    solution: 'Dd1 Cr1 Bd1 Bl1 Dl2 Bd3 Cd2 Ar4 Au1 Cu3 Fu3 Fl5 Fu1 Dd1 Cd4 Er2 Eu3 Br1',
  },
];
