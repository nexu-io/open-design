export const TUNING = Object.freeze({
  maxFrame: 0.05,
  attackTime: 0.76,
  patrolSize: 3,
  orderMax: 100,
  startingGold: 92,
  startingOre: 4,
  maxOfflineSeconds: 7200,
  storageSlot: 'idle-kingdoms.campaign.v2',
});

export const GENERALS = [
  { name: 'Liu Bei', mark: '仁', role: 'Vanguard', color: '#67ceb0', dark: '#20584f', weapon: 'sword', attack: 18, cost: 0 },
  { name: 'Guan Yu', mark: '義', role: 'Striker', color: '#eabb72', dark: '#813b36', weapon: 'glaive', attack: 26, cost: 55 },
  { name: 'Zhang Fei', mark: '勇', role: 'Guardian', color: '#d7a2df', dark: '#453455', weapon: 'spear', attack: 24, cost: 115 },
  { name: 'Zhao Yun', mark: '龍', role: 'Lancer', color: '#9cd8ed', dark: '#244972', weapon: 'spear', attack: 32, cost: 185 },
];

export const BOSS_STYLES = {
  command: { label: 'Boss duel', guard: 1, cadence: 2, damage: 1.55 },
  charge: { label: 'Rapid strikes', guard: 1, cadence: 1, damage: 1.03 },
  guard: { label: 'Iron guard', guard: .73, cadence: 2, damage: 1.42 },
  siege: { label: 'Heavy strikes', guard: .86, cadence: 3, damage: 2.35 },
};

export const CHAPTERS = [
  { name: 'Peach Garden', province: 'YOU PROVINCE', boss: 'Zhang Jiao', style: 'command', foe: 'Yellow Turban', hp: 142, damage: 8, pay: 23, sky: '#31537b', glow: '#f4ba80', weapon: 'spear', story: 'Stand together where the oath was sworn.' },
  { name: 'Sishui Pass', province: 'SI PROVINCE', boss: 'Hua Xiong', style: 'charge', foe: 'Pass Defender', hp: 225, damage: 11, pay: 29, sky: '#494165', glow: '#e8a47c', weapon: 'glaive', story: 'Break the pass before the war drums fall silent.' },
  { name: 'Hulao Gate', province: 'HENAN', boss: 'Lü Bu', style: 'siege', foe: 'Flying Rider', hp: 355, damage: 15, pay: 36, sky: '#573853', glow: '#f49a6b', weapon: 'glaive', story: 'Face the warrior who stopped three armies.' },
  { name: 'Siege of Xiapi', province: 'XU PROVINCE', boss: 'Gao Shun', style: 'guard', foe: 'Trapbreaker', hp: 520, damage: 20, pay: 44, sky: '#294460', glow: '#aee1dc', weapon: 'sword', story: 'Cross the floodwaters and breach the outer wall.' },
  { name: 'Fields of Guandu', province: 'JI PROVINCE', boss: 'Yuan Shao', style: 'command', foe: 'Hebei Guard', hp: 690, damage: 25, pay: 53, sky: '#454352', glow: '#fbd177', weapon: 'sword', story: 'Strike the grain stores before the lines close.' },
  { name: 'Changban Ford', province: 'JING PROVINCE', boss: 'Cao Ren', style: 'guard', foe: 'Tiger Cavalry', hp: 885, damage: 30, pay: 63, sky: '#365975', glow: '#c0def6', weapon: 'spear', story: 'Hold the crossing while the refugees escape.' },
  { name: 'Red Cliffs', province: 'YANGTZE RIVER', boss: 'Cao Cao', style: 'charge', foe: 'Fleet Captain', hp: 1120, damage: 37, pay: 74, sky: '#692d45', glow: '#ffb575', weapon: 'sword', story: 'Ride the east wind into the chained fleet.' },
  { name: 'Road to Hanzhong', province: 'YI PROVINCE', boss: 'Xiahou Yuan', style: 'siege', foe: 'Mountain Guard', hp: 1410, damage: 44, pay: 86, sky: '#325a5c', glow: '#cbdf9a', weapon: 'spear', story: 'Take the high ridges before the enemy regroups.' },
  { name: 'Flames of Yiling', province: 'WU FRONTIER', boss: 'Lu Xun', style: 'charge', foe: 'Wu Fireguard', hp: 1740, damage: 52, pay: 99, sky: '#623947', glow: '#ffa17c', weapon: 'sword', story: 'Fight through the fire to reopen the river road.' },
  { name: 'Wuzhang Plains', province: 'LIANG FRONTIER', boss: 'Sima Yi', style: 'guard', foe: 'Wei Shieldguard', hp: 2120, damage: 61, pay: 113, sky: '#353953', glow: '#e7c4fc', weapon: 'glaive', story: 'Settle the last campaign beneath the autumn stars.' },
];

export const RELICS = [
  { name: 'Peachwood Blade', power: 7 },
  { name: 'Jade Serpent Spear', power: 17 },
  { name: 'Mooncrest Halberd', power: 33 },
  { name: 'Vermilion Edge', power: 55 },
  { name: 'Celestial Oathblade', power: 83 },
];

export const formatNumber = value => Math.floor(value).toLocaleString('en-US');
