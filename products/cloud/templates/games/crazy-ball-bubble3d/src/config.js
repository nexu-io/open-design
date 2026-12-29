export const COLORS = {
  R: { name: 'Cherry', tint: 0xff416b, tone: 523.25 },
  O: { name: 'Tangerine', tint: 0xff823c, tone: 587.33 },
  Y: { name: 'Lemon', tint: 0xffce42, tone: 659.25 },
  G: { name: 'Mint', tint: 0x4de8a0, tone: 783.99 },
  B: { name: 'Glacier', tint: 0x36c9ff, tone: 880 },
  V: { name: 'Grape', tint: 0x9e65ff, tone: 987.77 },
};

export const BOARD = {
  columns: 9,
  spacing: 0.97,
  rowStep: 0.84,
  radius: 0.455,
  top: 5.32,
  launchY: -5.8,
  dangerY: -3.8,
  maxAngle: Math.PI * 0.405,
  shotSpeed: 22,
  ceilingStep: 0.52,
  matchSize: 3,
};

const stage = (name, shots, missLimit, opening, rows) => ({ name, shots, missLimit, opening, rows });

// Rows alternate between nine and eight sockets. A dot leaves a socket empty.
export const LEVELS = [
  stage('First Crush', 21, 6, 'BRYGV', [
    'RRYYBBGGV', 'RRYYBBGV', '.R.YB.GV.', '..RBBG..', '...BB....',
  ]),
  stage('Neon Steps', 23, 6, 'GYRBV', [
    'BBGGRRYYV', 'BBGGRYVV', '.BG.RY.VV', '.GG.RYV.', '..G.RY...', '...RR...',
  ]),
  stage('Sugar Bridge', 24, 6, 'VBGRO', [
    'RRRBBBGGG', 'RR.BB.GG', '.OO.V.OO.', 'OO.VV.OO', 'OO.VVV.OO', '...VV...',
  ]),
  stage('Twin Peaks', 25, 5, 'OGRBY', [
    'BB.YYY.BB', 'BBY..YBB', '.RGG.GGR.', 'RRG.GGRR', '.ROO.OOR.', '..OO.OO.', '...O.O...',
  ]),
  stage('Bank Shot', 27, 5, 'BRVGYO', [
    'YYRGVGRYY', 'Y.RGGR.Y', 'OORG.GROO', 'ORV..VRO', 'BBV..V.BB', 'BB.BB.BB', '...BB....',
  ]),
  stage('Gummy Spiral', 29, 5, 'YGBVRO', [
    'GGGBBBVVV', 'G.BVVV.V', 'GRRR..VVO', 'RR.YY.OO', 'R.YYYG.OO', 'RR.YGG.O', '.RRBGG.OO',
  ]),
  stage('Crystal Locks', 31, 5, 'VOYGBR', [
    'BBRYYYRBB', 'BR..Y.RB', 'VVRGYGRVV', 'V.RGGR.V', 'OOB.G.BOO', '.OBV.VBO', '..BVVVB..', '...VV...',
  ]),
  stage('Double Drop', 32, 4, 'GBRVYO', [
    'RRBBYBBRR', 'R.BYYB.R', 'VOYRYRYOV', 'VOYRRYOV', 'V.O.B.O.V', 'GGOBBOGG', 'GG..B..GG', '.G.BB.G.',
  ]),
  stage('Prism Vault', 34, 4, 'YVOBGR', [
    'VVRGGGRVV', 'VVRGGRVV', '.RBOYOBR.', 'R.BOOB.R', 'YYBR.RBYY', 'YVGRRGVY', '.VGOOOGV.', '..GGGG..', '...YY....',
  ]),
  stage('Crash Crown', 36, 4, 'OGVBRY', [
    'RRYBVBYRR', 'RYBVVBYR', 'OYBGRGBYO', 'O.GRRG.O', 'VVGOROGVV', 'V.OYYO.V', 'BBGYYYGBB', 'BBOGOGBB', '...OOO...',
  ]),
];

export const STORAGE_SLOT = 'crash-ball-pop-3d-progress-v2';
