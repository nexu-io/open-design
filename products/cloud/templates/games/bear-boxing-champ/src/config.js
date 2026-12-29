export const WORLD = { width: 420, height: 746 };

export const RULES = {
  health: 100, chargeMax: 100, jabDamage: 8, counterDamage: 14,
  jabCharge: 13, counterCharge: 20, dodgeCharge: 18,
  jabDelay: 0.27, jabWindow: 0.78, dodgeWindow: 0.28, opening: 1.05,
  comboDamage: 30, comboBeat: 0.14, comboLength: 0.62, maxFrame: 0.05,
  maxParticles: 160
};

export const HERO = {
  fur: ['#ffcd85', '#b96c39', '#66351f'],
  glove: ['#ff7855', '#ce352b', '#721925'],
  muzzle: ['#fff0c2', '#e5a76e']
};

const honey = { fur: ['#f6c262', '#ae642e', '#5d382b'], glove: ['#89f4d1', '#1e9d89', '#16495b'] };
const plum = { fur: ['#dec2ea', '#87609b', '#573755'], glove: ['#85c3ff', '#4164cc', '#282857'] };
const moss = { fur: ['#e2dd93', '#7f9150', '#3e523a'], glove: ['#f9cd67', '#ce702f', '#653e3a'] };
const frost = { fur: ['#ffeddd', '#baaaba', '#625671'], glove: ['#b2edff', '#488db8', '#284268'] };
const dusk = { fur: ['#b89ebc', '#665474', '#352b45'], glove: ['#ffc28a', '#d95258', '#742b63'] };

export const STAGES = [
  { name: 'Clover Clearing', rival: 'Honey Cub', palette: honey, tint: '#ffd58c', hp: 44, damage: 13, windup: 0.99, rest: 1.22, pattern: [-1, 1] },
  { name: 'Fern Hollow', rival: 'Bramble', palette: moss, tint: '#d8e886', hp: 56, damage: 14, windup: 0.94, rest: 1.12, pattern: [1, 1, -1] },
  { name: 'Orchard Ring', rival: 'Plum Paw', palette: plum, tint: '#ffd2c5', hp: 64, damage: 15, windup: 0.88, rest: 1.02, pattern: [-1, -1, 1, -1] },
  { name: 'Cedar Rise', rival: 'Cedar Jack', palette: honey, tint: '#ffbf86', hp: 72, damage: 16, windup: 0.83, rest: 0.94, pattern: [1, -1, -1, 1] },
  { name: 'Bluebell Pass', rival: 'Bluebell', palette: frost, tint: '#b4dffd', hp: 80, damage: 17, windup: 0.77, rest: 0.88, pattern: [-1, 1, 1, -1, 1] },
  { name: 'Amber Ridge', rival: 'Maple Mack', palette: moss, tint: '#ffa86d', hp: 88, damage: 18, windup: 0.72, rest: 0.82, pattern: [1, 1, -1, 1, -1, -1] },
  { name: 'Twilight Pines', rival: 'Dusky', palette: dusk, tint: '#c4a2ed', hp: 96, damage: 19, windup: 0.67, rest: 0.76, pattern: [-1, 1, -1, -1, 1, 1] },
  { name: 'Moonlit Grove', rival: 'Silver Mitts', palette: frost, tint: '#8dcdf2', hp: 104, damage: 20, windup: 0.62, rest: 0.70, pattern: [1, -1, 1, 1, -1, 1] },
  { name: 'Crown Summit', rival: 'King Bramble', palette: dusk, tint: '#ffcd78', hp: 116, damage: 22, windup: 0.57, rest: 0.63, pattern: [-1, -1, 1, -1, 1, 1, -1] }
];
