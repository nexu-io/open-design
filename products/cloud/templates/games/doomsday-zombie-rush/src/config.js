export const FIELD = {
  halfWidth: 5.4, spawnZ: -16, barricadeZ: 8, front: -5.3, expandedFront: -10.6,
};

export const SURVIVOR = {
  speed: 6.3, health: 100, barricade: 110, range: 10.8, cadence: .25,
  damage: 34, pickup: 2.2, hitCooldown: .72, comboWindow: 2.4,
};

export const PALETTE = {
  amber: 0xffb15d, mint: 0x70f5d1, road: 0x333941, shoulder: 0x202129,
  steel: 0x687780, concrete: 0x646269, ember: 0xff673d, sky: 0x7a5960,
};

export const ENEMIES = {
  walker: { health: 60, speed: 1.9, damage: 8, cash: 16, points: 100, scale: 1, coat: 0x7c6a52, skin: 0x91a273 },
  runner: { health: 35, speed: 3.2, damage: 7, cash: 18, points: 140, scale: .92, coat: 0x9f5145, skin: 0xafae6f },
  brute: { health: 145, speed: 1.27, damage: 16, cash: 32, points: 260, scale: 1.35, coat: 0x555573, skin: 0x809475 },
};

// Rows are the actual dispatch order for each wave. W = walker, R = runner, B = brute.
const roster = { W: 'walker', R: 'runner', B: 'brute' };
const stage = (name, briefing, cadence, cash, rows) => ({
  name, briefing, cadence, cash, waves: rows.map(row => Array.from(row, letter => roster[letter])),
});

export const STAGES = [
  stage('Last Light', 'Hold the checkpoint through two waves.', .72, 60, ['WWWWWWWW', 'WWRWWRWWWW']),
  stage('Fast Lane', 'Runners are slipping through the wrecks.', .64, 75, ['WRWRWWRWWW', 'RWWRRWWRWWRW']),
  stage('Dead Weight', 'Heavy infected are approaching the barricade.', .63, 90, ['WWBWWRWWWW', 'WRBWRWWBWWRW']),
  stage('Split Convoy', 'Three mixed packs hit the checkpoint.', .59, 105, ['WRWWRWWR', 'BWRWRWBWRW', 'RWBWRWRBBWWR']),
  stage('Aftershock', 'Runners surge behind the heavy front.', .55, 115, ['BWWBWRRWRW', 'WRRRWWBRRRWW', 'BBRWWRRBWRRWW']),
  stage('Gridlock', 'Build early. The highway fills quickly.', .51, 130, ['WRWWRRWBWRWW', 'BRRWRBWRRWRWW', 'RWBWRRBBRWWRWW']),
  stage('Black Signal', 'A fast opening gives way to a heavy assault.', .48, 145, ['RRWRRWWRRWW', 'BWWRBBWWRWRBW', 'RRBWRBBRWRRBWWR']),
  stage('Redline', 'Four waves push deep into the checkpoint.', .46, 160, ['WRRWRWRRBW', 'BRRWWBRRWRW', 'RRBWRRBBWRRWR', 'BBRRWRWBRRBRWR']),
  stage('Broken Mile', 'Reinforce the perimeter before the final rush.', .43, 175, ['BBWWRWRRRWW', 'WRBRRBBWRRWBR', 'RRWRBBRRBWRRWR', 'BBRWRRBBRRBRWRR']),
  stage('Zero Hour', 'Survive the biggest horde on the highway.', .39, 190, ['RWRBRRWWBRRW', 'BBWRRBRRWWBRRW', 'RRBBRWRBRRBBWRRW', 'BBRRBRRBBWRRBBRRW']),
];

export const PADS = [
  { id: 'west', label: 'WEST TURRET', x: -3.8, z: 2.7, cost: 55, kind: 'turret' },
  { id: 'east', label: 'EAST TURRET', x: 3.8, z: 2.7, cost: 85, kind: 'turret' },
  { id: 'armory', label: 'RIFLE UPGRADE', x: 3.8, z: 5.9, cost: 65, kind: 'weapon' },
  { id: 'gate', label: 'EXPAND ZONE', x: -3.8, z: 5.9, cost: 75, kind: 'zone' },
];

export const BUILD = {
  radius: 1.03, duration: .6, turretRange: 12.4, turretCadence: .42, turretDamage: 27,
};
