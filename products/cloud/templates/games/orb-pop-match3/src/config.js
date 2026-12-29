export const BOARD_SIZE = 7;
export const MIN_CHAIN = 3;
export const POINTS_PER_ORB = 10;

export const TIMING = {
  pop: 0.14,
  fall: 0.32,
  shuffle: 0.42,
  hint: 7,
};

export const PALETTE = [
  { name: 'Aqua', light: '#d0fff9', glow: '#2fffe0', body: '#078d99', shade: '#06394e', shape: 'diamond', note: 523.25 },
  { name: 'Violet', light: '#efdbff', glow: '#ba82ff', body: '#783ed6', shade: '#321b6d', shape: 'rings', note: 622.25 },
  { name: 'Rose', light: '#ffdfeb', glow: '#ff719e', body: '#da3a6d', shade: '#6b173f', shape: 'triangle', note: 659.25 },
  { name: 'Amber', light: '#fff0c9', glow: '#ffc063', body: '#c97325', shade: '#68371c', shape: 'sun', note: 783.99 },
  { name: 'Lime', light: '#eeffc7', glow: '#c0f973', body: '#6eaa2c', shade: '#29491d', shape: 'leaf', note: 880 },
  { name: 'Azure', light: '#dce9ff', glow: '#78aaff', body: '#396bd6', shade: '#172960', shape: 'cross', note: 1046.5 },
];

// Each row is a fixed opening pattern. Digits are indexes into PALETTE.
// Refill seeds keep a stage replayable when you repeat the same moves.
export const STAGES = [
  { name: 'First Spark', colors: 4, moves: 15, target: 420, seed: 1657,
    opening: ['0123012','1202130','2003201','2131023','0322310','1020131','2313202'] },
  { name: 'Afterglow', colors: 4, moves: 15, target: 560, seed: 2431,
    opening: ['1230123','2031201','3112302','0211322','2302031','2303120','1120312'] },
  { name: 'Prism Drift', colors: 4, moves: 14, target: 640, seed: 3119,
    opening: ['0132013','1302133','2023101','3220213','0311320','1032131','2313202'] },
  { name: 'Ion Garden', colors: 5, moves: 15, target: 680, seed: 4229,
    opening: ['0423102','1430113','2143204','3100231','4332402','0234120','2410324'] },
  { name: 'Pulse Chamber', colors: 5, moves: 14, target: 730, seed: 5519,
    opening: ['3142113','4203124','1120340','2034201','3342011','1420324','2401430'] },
  { name: 'Spectrum', colors: 5, moves: 14, target: 800, seed: 6479,
    opening: ['2430124','3044130','0143241','1230342','4324013','3031424','2411340'] },
  { name: 'Blue Shift', colors: 6, moves: 15, target: 810, seed: 7591,
    opening: ['5001435','1505202','2355310','3142053','0414452','5231034','1320545'] },
  { name: 'Night Current', colors: 6, moves: 14, target: 860, seed: 8161,
    opening: ['3540124','4035230','1354205','2200314','2401452','5034123','0513035'] },
  { name: 'Dark Matter', colors: 6, moves: 14, target: 940, seed: 9311,
    opening: ['4501254','5132403','3255051','2050034','0413540','1044132','3512045'] },
  { name: 'Supernova', colors: 6, moves: 13, target: 990, seed: 10429,
    opening: ['5314023','0431524','3502435','0105231','2053540','2551103','3401254'] },
];
