export const FIELD = Object.freeze({
  width: 390, height: 760, playerY: 608, minX: 43, maxX: 347,
  speed: 550, hp: 100, shotSpeed: 720, shotDelay: 0.295,
  damage: 13, skillEvery: 10, mergeSize: 2, comboWindow: 2.7, maxBarrels: 7,
  mergeHealth: 7
})

const amber = { glow: '#ffbd69', sky: '#1d2b3d', road: '#263343', threat: '#ff786b' }
const jade = { glow: '#63edca', sky: '#153138', road: '#203d45', threat: '#ffb277' }
const violet = { glow: '#c4a4ff', sky: '#282441', road: '#34334a', threat: '#ff8bb0' }
const ice = { glow: '#90deff', sky: '#1b344a', road: '#263d50', threat: '#f698a0' }
const scarlet = { glow: '#ff967d', sky: '#392735', road: '#40313b', threat: '#ffd282' }

export const FOES = {
  scout: { hp: 21, speed: 115, radius: 15, damage: 13, score: 100 },
  skater: { hp: 25, speed: 141, radius: 16, damage: 17, score: 150 },
  armor: { hp: 61, speed: 78, radius: 21, damage: 25, score: 250 },
  core: { hp: 290, speed: 44, radius: 34, damage: 35, score: 1600 }
}

// Each row defines its own wave count, spawn rhythm, enemy rotation and attack lanes.
export const STAGES = [
  { name: 'Ember Crossing', region: 'The Outskirts', palette: amber, waves: 3, size: 6, pace: .69, force: 1, squad: ['scout', 'scout', 'skater'], lanes: [1, 2, 0, 1, 0, 2] },
  { name: 'Glass Docks', region: 'Flood District', palette: jade, waves: 3, size: 8, pace: .65, force: 1.08, squad: ['scout', 'skater', 'scout', 'armor'], lanes: [0, 2, 1, 2, 0, 1] },
  { name: 'Neon Divide', region: 'Lower City', palette: violet, waves: 4, size: 7, pace: .59, force: 1.16, squad: ['skater', 'scout', 'skater', 'armor'], lanes: [0, 1, 2, 2, 1, 0] },
  { name: 'White Relay', region: 'Polar Grid', palette: ice, waves: 4, size: 8, pace: .58, force: 1.25, squad: ['armor', 'scout', 'skater', 'scout'], lanes: [1, 1, 0, 2, 0, 2] },
  { name: 'Red Quarry', region: 'The Badlands', palette: scarlet, waves: 4, size: 9, pace: .55, force: 1.34, squad: ['scout', 'armor', 'skater', 'armor'], lanes: [2, 2, 0, 0, 1, 1] },
  { name: 'Ghost Canal', region: 'Flood District', palette: jade, waves: 4, size: 10, pace: .51, force: 1.41, squad: ['skater', 'skater', 'armor', 'scout'], lanes: [0, 2, 0, 2, 1, 1] },
  { name: 'Ion Vault', region: 'Lower City', palette: violet, waves: 5, size: 9, pace: .5, force: 1.49, squad: ['scout', 'skater', 'armor', 'skater', 'armor'], lanes: [1, 0, 1, 2, 1, 2] },
  { name: 'Cinder Crown', region: 'The Badlands', palette: amber, waves: 5, size: 10, pace: .47, force: 1.58, squad: ['skater', 'armor', 'scout', 'armor', 'skater'], lanes: [2, 1, 0, 2, 0, 1] },
  { name: 'Zero Meridian', region: 'Polar Grid', palette: ice, waves: 5, size: 11, pace: .44, force: 1.68, squad: ['armor', 'skater', 'skater', 'armor'], lanes: [0, 2, 2, 0, 2, 0, 1] },
  { name: 'Last Horizon', region: 'The Outskirts', palette: scarlet, waves: 6, size: 11, pace: .42, force: 1.8, squad: ['skater', 'armor', 'skater', 'armor', 'armor'], lanes: [2, 1, 0, 0, 1, 2, 0, 2] }
]

export const SKILLS = [
  { id: 'caliber', name: 'Heavy Rounds', description: '+6 damage per shot', glyph: '↑', color: '#ffbc73', apply: p => { p.damage += 6 } },
  { id: 'tempo', name: 'Overclock', description: 'Fire 22% faster', glyph: '»', color: '#8ce8ff', apply: p => { p.delay *= .78 } },
  { id: 'split', name: 'Split Shot', description: '+1 projectile each volley', glyph: '⋔', color: '#d3aaff', apply: p => { p.barrels++ } },
  { id: 'repair', name: 'Field Repair', description: 'Restore 40 HP and gain 15 max HP', glyph: '+', color: '#9de8be', apply: p => { p.maxHp += 15; p.hp = Math.min(p.maxHp, p.hp + 40) } },
  { id: 'pierce', name: 'Rail Rounds', description: 'Shots pierce one more target', glyph: '↗', color: '#f5da8d', apply: p => { p.pierce++ } },
  { id: 'reactor', name: 'Reactor Burst', description: '+3 damage and restore 22 HP', glyph: '✦', color: '#ff9f93', apply: p => { p.damage += 3; p.hp = Math.min(p.maxHp, p.hp + 22) } }
]

export const WEAPONS = ['Pulse Sidearm', 'Twin Pulse', 'Ion Carbine', 'Nova Cannon', 'Apex Rail']
