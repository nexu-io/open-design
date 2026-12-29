export const RANGE = {
  halfWidth: 3.35,
  lanes: [6.25, .1, -6.1],
  targetHeight: .92,
  shotCooldown: .19,
  respawnTime: .64,
  points: 100,
  bullseyeBonus: 75,
  streakStep: 25,
  maxStreakBonus: 150,
  fixedStep: 1 / 120
};

export const PALETTES = {
  pine: { turf: '#869e4b', track: '#ceaa72', pine: '#356647', leaf: '#7faa4b', rock: '#8d8b72', ridge: '#5f8f86', fog: '#b7cbb4', sun: '#fff2c6' },
  amber: { turf: '#ad9b55', track: '#d5ab76', pine: '#765735', leaf: '#b79949', rock: '#9b806e', ridge: '#8f8e83', fog: '#d7c3a4', sun: '#ffdfa3' },
  alpine: { turf: '#748d69', track: '#b6ad91', pine: '#365c54', leaf: '#638473', rock: '#8c948c', ridge: '#739294', fog: '#c4d6cf', sun: '#fff3d4' }
};

function stage(name, palette, seconds, quota, lanes, speed, radius, pattern, note) {
  return { name, palette, seconds, quota, lanes, speed, radius, pattern, note };
}

export const STAGES = [
  stage('Pine Basin',     'pine',   36,  7, [0, 1],    1.60, .62, 'sweep',  'Wide targets on two open tracks.'),
  stage('Alder Crossing', 'pine',   35,  8, [0, 2],    1.95, .60, 'wave',   'Follow targets as they rise and fall.'),
  stage('Sunstone Run',   'amber',  34,  9, [0, 1, 2], 2.20, .56, 'sweep',  'Three lanes with alternating directions.'),
  stage('Juniper Break',  'pine',   33,  9, [1, 2],    2.40, .54, 'surge',  'Targets pick up speed midway across.'),
  stage('Copper Glade',   'amber',  32, 10, [0, 1, 2], 2.60, .52, 'wave',   'Smaller targets bob across the glade.'),
  stage('Frostline',      'alpine', 31, 10, [0, 2],    2.90, .50, 'hop',    'Watch for quick hops and landings.'),
  stage('Ridge Runner',   'alpine', 30, 11, [0, 1, 2], 3.10, .48, 'surge',  'Fast bursts across three levels of depth.'),
  stage('Red Bluff',      'amber',  29, 11, [0, 1, 2], 3.30, .46, 'switch', 'Targets reverse sharply near the edge.'),
  stage('Silver Pass',    'alpine', 28, 12, [0, 1, 2], 3.50, .44, 'hop',    'Tight targets with staggered jumps.'),
  stage('Summit Trial',   'alpine', 27, 13, [0, 1, 2], 3.70, .41, 'mixed',  'Every movement pattern in one final run.')
];
