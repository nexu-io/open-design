export const W = 1280;
export const H = 720;
export const FIELD = { left: 116, right: 1164, top: 112, bottom: 608 };

export const PALETTE = {
  ink: '#0b141a', concrete: '#283943', floor: '#3a4b53', white: '#edf7f6',
  player: '#63f5dd', enemy: '#ff7858', brass: '#f9cc86', gold: '#ffd38c',
  armor: '#71c6ff', med: '#87f7b1', cover: '#9eaaab',
};

export const GEAR = {
  burst: { label: 'Burst rifle', cadence: 0.47, shots: 3, speed: 1050, damage: 20, spread: 0.025, range: 950 },
  scatter: { label: 'Scattergun', cadence: 0.94, pellets: 7, speed: 830, damage: 17, spread: 0.36, range: 400 },
  repeater: { label: 'Repeater', cadence: 0.22, speed: 760, damage: 9, spread: 0.13, range: 560 },
  rail: { label: 'Pulse lance', cadence: 1.18, speed: 1080, damage: 22, spread: 0.035, range: 1040 },
  lob: { label: 'Arc launcher', cadence: 1.8, range: 730 },
};

export const TUNING = {
  playerSpeed: 287, playerRadius: 17, health: 100, armor: 50,
  dashSpeed: 720, dashTime: 0.17, dashCooldown: 1.1,
  grenadeCooldown: 4.5, grenadeRadius: 106, grenadeDamage: 105,
  coverHealth: 108, hitstop: 0.047, repair: 22,
};

export const UNITS = {
  scout: { name: 'Scout', gear: 'repeater', hp: 53, speed: 155, band: 335, color: '#ff9972' },
  breach: { name: 'Breacher', gear: 'scatter', hp: 79, speed: 156, band: 194, color: '#ffc17b' },
  guard: { name: 'Sentinel', gear: 'burst', hp: 94, speed: 115, band: 375, color: '#ff7b60' },
  marks: { name: 'Lancer', gear: 'rail', hp: 70, speed: 107, band: 495, color: '#e5a5ff' },
  arc: { name: 'Sapper', gear: 'lob', hp: 87, speed: 105, band: 400, color: '#ffc96b' },
  ace: { name: 'Vanguard', gear: 'burst', hp: 174, speed: 163, band: 320, color: '#ff6066' },
};

// Cover uses center X/Y, width and height. Opponents enter from the right.
export const STAGES = [
  { name: 'Checkline', cover: [[445, 228, 142, 49], [650, 365, 84, 128], [820, 501, 153, 47]], squad: ['scout'] },
  { name: 'Crosscut', cover: [[420, 370, 155, 49], [638, 212, 140, 45], [638, 520, 140, 45], [848, 365, 64, 128]], squad: ['breach', 'scout'] },
  { name: 'Dead Angle', cover: [[404, 225, 91, 65], [450, 480, 160, 42], [681, 340, 166, 45], [884, 490, 66, 85]], squad: ['marks', 'breach'] },
  { name: 'Switchyard', cover: [[461, 187, 151, 43], [448, 466, 60, 120], [697, 304, 158, 48], [814, 515, 167, 44]], squad: ['guard', 'scout', 'breach'] },
  { name: 'Aftershock', cover: [[371, 310, 66, 115], [589, 510, 152, 48], [660, 188, 170, 47], [862, 373, 145, 48]], squad: ['arc', 'guard', 'scout'] },
  { name: 'Long Sight', cover: [[395, 212, 138, 45], [546, 410, 68, 126], [749, 254, 64, 122], [903, 479, 181, 45]], squad: ['marks', 'marks', 'breach'] },
  { name: 'Interlock', cover: [[423, 318, 65, 145], [574, 200, 135, 45], [722, 468, 165, 47], [908, 291, 67, 125]], squad: ['breach', 'arc', 'guard', 'breach'] },
  { name: 'Night Run', cover: [[405, 474, 149, 45], [527, 253, 170, 49], [755, 388, 81, 129], [930, 516, 114, 46]], squad: ['ace', 'scout', 'marks', 'arc'] },
  { name: 'Hard Exit', cover: [[411, 209, 148, 48], [440, 449, 64, 120], [666, 348, 158, 44], [911, 214, 90, 55], [861, 505, 134, 48]], squad: ['guard', 'breach', 'arc', 'marks', 'scout'] },
  { name: 'Last Stand', cover: [[425, 505, 140, 44], [461, 258, 66, 118], [658, 380, 110, 55], [827, 221, 159, 46], [917, 492, 63, 122]], squad: ['ace', 'breach', 'arc', 'marks', 'ace'] },
];
