export const RULES = {
  maxFrame: 0.05,
  wrongPenalty: 2,
  basePoints: 100,
  pointsPerSecond: 12,
  streakBonus: 30,
  retryDelay: 0.22,
  revealDelay: 0.53,
};

export const PALETTE = {
  canopy: '#173c31',
  deep: '#102b25',
  shadow: '#091d18',
  frame: '#31584a',
  mint: '#b9d5aa',
  paper: '#f9edc8',
  cream: '#fff8dc',
  gold: '#ffc96c',
  amber: '#ee9751',
  hit: '#abec9f',
  miss: '#ff927a',
};

export const LEVELS = [
  { name: 'Warm Eyes',      rows: 4, cols: 4, time: 15, common: '大', odd: '太' },
  { name: 'Double Take',   rows: 4, cols: 5, time: 14, common: '王', odd: '玉' },
  { name: 'Fine Print',    rows: 5, cols: 5, time: 13, common: '日', odd: '目' },
  { name: 'Switchback',    rows: 5, cols: 5, time: 12, common: '土', odd: '士' },
  { name: 'Forest Floor',  rows: 6, cols: 6, time: 11, common: '木', odd: '本' },
  { name: 'Stroke Trick',  rows: 6, cols: 6, time: 10, common: '刀', odd: '刃' },
  { name: 'Hidden Thread', rows: 7, cols: 7, time: 10, common: '未', odd: '末' },
  { name: 'Tight Corner',  rows: 7, cols: 7, time: 9,  common: '己', odd: '已' },
  { name: 'Crowd Work',    rows: 8, cols: 8, time: 9,  common: '晴', odd: '睛' },
  { name: 'Hawk’s Trial',  rows: 8, cols: 8, time: 8,  common: '祇', odd: '祗' },
];

export const GLYPH_FONT = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "SimSun", "Noto Sans CJK SC", system-ui, sans-serif';
