export const FIELD = {
  width: 420,
  height: 760,
  lanes: [105, 210, 315],
  gates: [157, 525],
  maxOrders: 10,
  initialOrders: 6,
  recovery: 0.93,
  playerWall: 250,
  gateDamage: [0.54, 0.68],
};

export const COLORS = {
  gold: '#edca83',
  ivory: '#f6e6c6',
  ink: '#12131b',
  ally: ['#d5ffeb', '#459f86', '#153c3d'],
  foe: ['#ffe0a8', '#c3583e', '#542337'],
};

export const TROOPS = {
  cavalry: { name: 'Cavalry', cost: 3, hp: 54, speed: 80, range: 22, damage: 20, rate: 0.72, beats: 'archers', hint: 'Counters archers' },
  archers: { name: 'Archers', cost: 2, hp: 32, speed: 47, range: 97, damage: 11, rate: 0.69, beats: 'siege', hint: 'Counters siege' },
  siege: { name: 'Siege', cost: 4, hp: 88, speed: 31, range: 33, damage: 19, rate: 1.14, beats: 'cavalry', hint: 'Counters cavalry · 2× vs gates' },
};

export const SKILLS = {
  guan: { name: 'Guan Yu', move: 'Jade Cleave', cost: 3, cooldown: 11, damage: 34 },
  zhao: { name: 'Zhao Yun', move: 'Silver Rally', cost: 2, cooldown: 13, healing: 28, duration: 6 },
};

// Waves are [seconds, lane (0–2), troop]. The later pattern repeats after the opening.
export const STAGES = [
  { name: 'Yellow Turban Gate', region: 'Julu', wall: 150, strength: 0.77, interval: 4.4, waves: [[4,1,'archers'],[9,0,'cavalry'],[14,2,'siege']], loop: [[1,'archers'],[0,'cavalry'],[2,'siege']] },
  { name: 'Sishui Crossing', region: 'Sishui', wall: 165, strength: 0.83, interval: 4.1, waves: [[3,0,'cavalry'],[4.5,2,'archers'],[10,1,'siege']], loop: [[0,'cavalry'],[2,'archers'],[1,'siege']] },
  { name: 'Tiger Prison Pass', region: 'Hulao', wall: 185, strength: 0.88, interval: 3.9, waves: [[3,1,'siege'],[5,1,'archers'],[10,2,'cavalry']], loop: [[1,'siege'],[1,'archers'],[2,'cavalry'],[0,'archers']] },
  { name: 'Ashes of Luoyang', region: 'Luoyang', wall: 195, strength: 0.94, interval: 3.7, waves: [[2.5,0,'archers'],[3.5,2,'archers'],[8,1,'cavalry'],[12,0,'siege']], loop: [[2,'archers'],[0,'siege'],[1,'cavalry']] },
  { name: 'Siege of Xiapi', region: 'Xiapi', wall: 215, strength: 1, interval: 3.55, waves: [[2,1,'cavalry'],[4,0,'siege'],[6,2,'siege']], loop: [[1,'cavalry'],[2,'archers'],[0,'siege'],[2,'siege']] },
  { name: 'Grain Road of Guandu', region: 'Guandu', wall: 230, strength: 1.05, interval: 3.45, waves: [[2,0,'siege'],[3.5,0,'archers'],[6,2,'cavalry'],[9,1,'cavalry']], loop: [[0,'archers'],[1,'cavalry'],[2,'siege'],[0,'siege']] },
  { name: 'Flight at Changban', region: 'Changban', wall: 245, strength: 1.1, interval: 3.3, waves: [[2,0,'cavalry'],[3,1,'cavalry'],[4,2,'cavalry'],[8,1,'archers']], loop: [[0,'cavalry'],[2,'cavalry'],[1,'archers'],[2,'siege']] },
  { name: 'Fire at Red Cliffs', region: 'Chibi', wall: 255, strength: 1.14, interval: 3.15, waves: [[2,0,'archers'],[3,2,'archers'],[5,1,'siege'],[8,1,'archers']], loop: [[1,'siege'],[2,'archers'],[0,'archers'],[1,'cavalry']] },
  { name: 'Iron Wall of Fan', region: 'Fancheng', wall: 280, strength: 1.18, interval: 3, waves: [[2,0,'siege'],[3,2,'siege'],[5,0,'archers'],[7,2,'archers'],[10,1,'cavalry']], loop: [[2,'siege'],[0,'archers'],[1,'cavalry'],[0,'siege'],[2,'archers']] },
  { name: 'Wuzhang Last Stand', region: 'Wuzhang', wall: 305, strength: 1.23, interval: 2.8, waves: [[1.5,1,'siege'],[2.5,0,'cavalry'],[3.5,2,'cavalry'],[6,1,'archers'],[8,2,'siege']], loop: [[1,'siege'],[0,'archers'],[2,'cavalry'],[1,'archers'],[0,'siege'],[2,'archers']] },
];
