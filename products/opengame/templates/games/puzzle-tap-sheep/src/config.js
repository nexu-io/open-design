export const VIEW = { width: 390, height: 844 };
export const RULES = {
  traySize: 7, matchSize: 3, pickPoints: 10, matchPoints: 90,
  streakPoints: 30, stagePoints: 250, maxStep: 0.05,
};
export const BOARD = { x: 195, y: 382, pitch: 28, width: 49, height: 52 };
export const TRAY = { x: 45, y: 682, pitch: 50, width: 44, height: 45 };

export const COLORS = {
  night: '#071b21', pine: '#103b3b', cream: '#fff6db',
  mint: '#a7e3cc', gold: '#ffcf77', danger: '#ff9278',
  muted: '#b1c9be', ink: '#142e30',
};
export const ICONS = [
  { name: 'Leaf', light: '#8ee791', dark: '#288559' },
  { name: 'Pearl', light: '#79e7fc', dark: '#287ca9' },
  { name: 'Sun', light: '#ffdc7a', dark: '#db772d' },
  { name: 'Bloom', light: '#ffabba', dark: '#b33d69' },
  { name: 'Berry', light: '#c7aaff', dark: '#7049a9' },
  { name: 'Sheep', light: '#fff8e9', dark: '#8b7770' },
  { name: 'Drop', light: '#8ef2da', dark: '#168483' },
  { name: 'Acorn', light: '#f9b56e', dark: '#a35137' },
  { name: 'Moon', light: '#a6c3ff', dark: '#4b69b5' },
];

// Each column and row is a full tile step. Layer offsets use half steps.
// Layers are listed bottom to top. Deal groups are woven more tightly later on.
export const STAGES = [
  { name: 'First Light', tier: 'Gentle', kinds: 3, weave: 1, layers: [
    [0, 0, ['.##.', '####', '.##.']],
    [0, 0, ['##.', '.##']],
  ] },
  { name: 'Clover Bend', tier: 'Gentle', kinds: 4, weave: 2, layers: [
    [0, 0, ['.###.', '#####', '.###.']],
    [-1, 0, ['.###', '####']],
  ] },
  { name: 'Dewfall', tier: 'Gentle', kinds: 5, weave: 2, layers: [
    [0, 0, ['..#..', '.###.', '#####', '.###.', '..#..']],
    [1, -1, ['.##.', '####', '.##.']],
    [0, 0, ['###']],
  ] },
  { name: 'Bloom Terrace', tier: 'Steady', kinds: 5, weave: 2, layers: [
    [0, 0, ['##..##', '######', '.####.', '######', '##..##']],
    [1, 1, ['#...#', '.###.', '#...#']],
    [0, -1, ['###', '.##']],
  ] },
  { name: 'Berry Lanterns', tier: 'Steady', kinds: 6, weave: 3, layers: [
    [0, 0, ['.####.', '##..##', '######', '##..##', '.####.']],
    [-1, 1, ['.####.', '.#..#.', '.####.']],
    [0, -1, ['####']],
  ] },
  { name: 'Cloud Flock', tier: 'Steady', kinds: 6, weave: 3, layers: [
    [0, 0, ['..##..', '.####.', '######', '######', '.####.', '..##..']],
    [1, 1, ['#..#', '####', '####', '#..#']],
    [-1, -1, ['.##', '##.', '##.']],
  ] },
  { name: 'Rain Garden', tier: 'Steady', kinds: 7, weave: 3, layers: [
    [0, 0, ['###...', '####..', '######', '..####', '...###']],
    [0, -1, ['.###.', '#####', '#####', '.###.']],
    [-1, 1, ['.##.', '.##.', '.##.']],
    [1, 0, ['#', '#', '#']],
  ] },
  { name: 'Copper Canopy', tier: 'Tricky', kinds: 8, weave: 3, layers: [
    [0, 0, ['.####.', '######', '##..##', '##..##', '######', '.####.']],
    [0, 1, ['.###.', '#####', '#...#', '#####', '.###.']],
    [-1, 0, ['###', '.##', '###']],
  ] },
  { name: 'Moonspill', tier: 'Tricky', kinds: 9, weave: 3, layers: [
    [0, 0, ['..##..', '.####.', '######', '######', '.####.', '..##..']],
    [0, 1, ['.###.', '###..', '##.##', '..###', '.###.']],
    [1, -1, ['.##.', '####', '####', '.##.']],
    [-1, 0, ['.#.', '###', '.#.']],
  ] },
  { name: 'Midnight Summit', tier: 'Tricky', kinds: 9, weave: 3, layers: [
    [0, 0, ['.####.', '######', '######', '######', '######', '.####.']],
    [0, 1, ['#####', '#...#', '#####', '#...#', '#####']],
    [-1, -1, ['.##.', '####', '####', '.##.']],
    [0, 1, ['.#.', '###', '.#.']],
    [1, -1, ['##', '##']],
  ] },
];
