export const FIELD = Object.freeze({ width: 396, height: 704, left: 15, right: 381, top: 90 });
export const RULES = Object.freeze({
  paddleY: 612,
  paddleWidth: 92,
  wideWidth: 138,
  paddleSpeed: 780,
  lives: 3,
  radius: 6,
  rowY: 123,
  brickWidth: 43,
  brickHeight: 21,
  brickGap: 5,
  scrollSpeed: 106,
  powerDuration: 13,
  step: 1 / 120,
});

export const COLORS = {
  R: ['#ffc1a0', '#e55d71', '#7e2a55'],
  J: ['#b3ffe2', '#46b8a6', '#215474'],
  V: ['#e8ceff', '#a48add', '#563d91'],
  G: ['#ffe6a1', '#e8a451', '#875242'],
  A: ['#fff0c7', '#bd9777', '#624973'],
};

export const POWERS = {
  cloud: { name: 'Cloud Stretch', color: '#9df8d8' },
  echo: { name: 'Mirror Orbs', color: '#f4c7ff' },
  ward: { name: 'Jade Ward', color: '#ffe6a0' },
};

export const DROPS = { r: 'echo', j: 'cloud', v: 'echo', g: 'ward' };

// R, J, V and G are single-hit seals. A is armored. Use DROPS for scroll-bearing seals.
export const LEVELS = [
  { name: 'Cloudfall Gate', speed: 282, rows: [
    '..GGG..', '.GJJJG.', 'RRJjJRR', '.vVRVV.', '..VVV..',
  ] },
  { name: 'Peach Grove', speed: 296, rows: [
    '.RR.RR.', 'RrRGRRR', 'RRJgJRR', '.JJJJJ.', '..J.J..', '.V...V.',
  ] },
  { name: 'White Bone Ridge', speed: 310, rows: [
    'A.VvV.A', 'AVVVVVA', '.RGRGR.', '.RRRRR.', '..R.R..', '..AAA..',
  ] },
  { name: 'Silken Hollow', speed: 321, rows: [
    'V..J..V', 'VV.J.VV', '.VJjJV.', 'JJRARJJ', '.VJRJV.', 'VV.J.VV', 'V..J..V',
  ] },
  { name: 'Lotus River', speed: 332, rows: [
    'G.....G', 'JR...RJ', 'JVR.RVJ', '.JAAAJ.', '..JgJ..', '.JV.VJ.', 'VV...VV',
  ] },
  { name: 'Windfire Pass', speed: 343, rows: [
    'RRRA...', '.RRAG..', '..RAGG.', '...AgGG', '.AVAVA.', '..VJV..', '.JJ.JJ.',
  ] },
  { name: 'Jade Citadel', speed: 354, rows: [
    'AA.A.AA', 'AJJAJJA', 'AJVAVJA', 'A.VgV.A', 'AAjVJAA', '.JRARJ.', '..AAA..',
  ] },
  { name: 'Crescent Palace', speed: 365, rows: [
    '..GGGG.', '.GAA...', 'GAj....', 'GAV...V', 'GAVV.VV', '.GAAAV.', '..GgG..',
  ] },
  { name: 'Thunder Summit', speed: 377, rows: [
    'VVRARVV', 'VRAgARV', 'RAAR.VR', 'AARRJRA', '.RJJRA.', 'RVjRAAR', '.VVAVV.',
  ] },
  { name: 'Western Heaven', speed: 390, rows: [
    'A.GAG.A', 'GAVAVAG', 'AVJgJVA', 'AJARAJA', 'GJArAJG', '.AjVJA.', 'AAVAVAA', '..GGG..',
  ] },
];
