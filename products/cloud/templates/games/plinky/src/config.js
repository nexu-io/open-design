export const FIELD = {
  width: 720,
  height: 500,
  left: 36,
  right: 684,
  gate: 403,
  floor: 470,
  ballRadius: 7,
  pegRadius: 5.6,
  gravity: 790,
  step: 1 / 120,
  maxBalls: 64,
  dropInterval: 0.19,
};

export const PALETTE = {
  ink: '#f5edff',
  muted: '#a59aba',
  lavender: '#b696ff',
  mint: '#83f3d2',
  amber: '#ffd589',
  pink: '#f698d9',
};

export const LEVELS = [
  { name: 'First Bounce', goal: 220, seconds: 26, rows: 7, spacing: 52, pattern: 'classic', slots: [48, 27, 16, 10, 33, 10, 16, 27, 48] },
  { name: 'Lilac Lanes', goal: 560, seconds: 28, rows: 8, spacing: 48, pattern: 'wave', slots: [65, 20, 34, 13, 24, 13, 34, 20, 65] },
  { name: 'Mint Drift', goal: 1100, seconds: 30, rows: 8, spacing: 53, pattern: 'split', slots: [44, 76, 25, 15, 29, 15, 25, 76, 44] },
  { name: 'Prism Steps', goal: 2100, seconds: 32, rows: 9, spacing: 49, pattern: 'steps', slots: [105, 31, 18, 43, 28, 43, 18, 31, 105] },
  { name: 'Twin Peaks', goal: 3600, seconds: 34, rows: 8, spacing: 46, pattern: 'arch', slots: [75, 35, 115, 22, 40, 22, 115, 35, 75] },
  { name: 'Velvet Switch', goal: 5900, seconds: 36, rows: 9, spacing: 52, pattern: 'switch', slots: [138, 44, 27, 64, 41, 64, 27, 44, 138] },
  { name: 'Golden Orbit', goal: 9100, seconds: 38, rows: 9, spacing: 47, pattern: 'orbit', slots: [116, 54, 33, 45, 175, 45, 33, 54, 116] },
  { name: 'After Hours', goal: 14300, seconds: 40, rows: 10, spacing: 48, pattern: 'wave', slots: [186, 65, 90, 35, 55, 35, 90, 65, 186] },
  { name: 'Diamond Rain', goal: 21100, seconds: 42, rows: 10, spacing: 46, pattern: 'split', slots: [218, 109, 42, 66, 145, 66, 42, 109, 218] },
  { name: 'Grand Jackpot', goal: 32000, seconds: 45, rows: 10, spacing: 50, pattern: 'orbit', slots: [265, 110, 50, 158, 295, 158, 50, 110, 265] },
];

export const UPGRADES = {
  value: [55, 145, 330, 680],
  split: [95, 245, 560],
  auto: [80, 200, 440, 860],
};

export const AUTO_INTERVALS = [0, 2.8, 1.85, 1.15, 0.68];
export const payoutMultiplier = rank => 1 + rank * 0.5;
export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

export function makePegs(level) {
  const pegs = [];
  const { left, right } = FIELD;
  const center = FIELD.width / 2;
  for (let row = 0; row < level.rows; row++) {
    const y = 97 + row * (273 / (level.rows - 1));
    const offset = row % 2 ? level.spacing / 2 : 0;
    const first = center - Math.floor((center - left) / level.spacing) * level.spacing;
    for (let x = first + offset; x < right; x += level.spacing) {
      const distance = Math.abs(x - center);
      let bump = 0;
      switch (level.pattern) {
        case 'wave': bump = Math.sin(x / 82 + row * 0.58) * 10; break;
        case 'split': if (distance < 35 && row % 3 !== 0) continue; break;
        case 'steps': bump = (Math.floor(x / 105) % 3 - 1) * 8; break;
        case 'arch': bump = distance / 15 - 12; break;
        case 'switch': if ((x < center) === (row % 4 < 2) && distance < 100) continue; break;
        case 'orbit': bump = Math.cos(distance / 52 - row * 0.7) * 10; break;
      }
      if (x > left + 13 && x < right - 13) pegs.push({ x, y: y + bump, row, flash: 0 });
    }
  }
  return pegs;
}
