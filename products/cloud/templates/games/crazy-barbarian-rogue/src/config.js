export const WORLD = { width: 390, height: 693, left: 23, right: 367, top: 129, bottom: 590 };

export const RULES = {
  health: 100, speed: 172, attackDamage: 34, attackRange: 94, attackArc: 1.08,
  attackCooldown: .37, dashCooldown: 1.8, dashDuration: .19, dashSpeed: 550,
  maxEnemies: 26, waveBreak: 1.55, comboTime: 2.4, pickupLife: 13,
};

export const PALETTE = {
  iron: '#142328', ember: '#ffc05e', mint: '#8bf0b7', ruby: '#fa736d',
  violet: '#c8a1ff', ice: '#84e0fc', shadow: '#091112',
};

export const ENEMIES = {
  scout: { health: 29, speed: 76, radius: 13, damage: 10, score: 100, xp: 3, color: '#83b25a', trim: '#d2de72' },
  raider: { health: 52, speed: 60, radius: 17, damage: 15, score: 160, xp: 4, color: '#bc6754', trim: '#f4af68' },
  slinger: { health: 32, speed: 66, radius: 13, damage: 12, score: 140, xp: 4, color: '#8f75be', trim: '#e7a5e6' },
  brute: { health: 112, speed: 41, radius: 23, damage: 22, score: 240, xp: 6, color: '#5e8f88', trim: '#a8e1ae' },
  chief: { health: 265, speed: 53, radius: 30, damage: 27, score: 640, xp: 10, color: '#a45143', trim: '#ffc66e' },
};

export const LOOT = {
  ember: { color: PALETTE.ember, label: 'FURY' },
  mend: { color: PALETTE.mint, label: '+25 HP' },
  ward: { color: PALETTE.ice, label: 'WARD' },
};

export const UPGRADES = {
  edge: { name: 'Razor Edge', description: '+13 axe damage', mark: 'I', apply: p => { p.damage += 13; } },
  reach: { name: 'Iron Reach', description: '+20 swing reach', mark: 'II', apply: p => { p.range += 20; } },
  fleet: { name: 'Wolfstep', description: '+20 run speed · faster dash recovery', mark: 'III', apply: p => { p.speed += 20; p.dashRate += .22; } },
  heart: { name: 'Boar Heart', description: '+24 max vitality · heal 34', mark: 'IV', apply: p => { p.maxHealth += 24; p.hp = Math.min(p.maxHealth, p.hp + 34); } },
  echo: { name: 'Blade Echo', description: 'Throw a spectral axe with every swing', mark: 'V', apply: p => { p.echo += 1; } },
  tempo: { name: 'Blood Tempo', description: 'Swing faster · widen the arc', mark: 'VI', apply: p => { p.attackRate += .18; p.arc += .12; } },
};

// Wave strings encode the spawn order. A slash sends the next group from a new flank.
const units = { s: 'scout', r: 'raider', l: 'slinger', b: 'brute', c: 'chief' };
const stage = (name, color, cadence, routes, waves) => ({
  name, color, cadence, routes,
  waves: waves.map(wave => wave.split('/').flatMap((group, flank) =>
    Array.from(group, unit => ({ type: units[unit], flank })))),
});

export const STAGES = [
  stage('Mossgate Ruins', '#83cf93', .53, ['north', 'west', 'east'], ['sss/ssss', 'sssr/ssrsr']),
  stage('Briar Crossing', '#b1d56b', .49, ['west', 'east', 'north'], ['ssss/rssr', 'slsr/ssrss']),
  stage('Cinder Watch', '#eebb71', .45, ['north', 'south', 'west'], ['ssrs/rlss', 'srsr/ssb/lsr']),
  stage('Sable Causeway', '#ad9fed', .43, ['east', 'west', 'south'], ['lsss/slsr', 'brs/lsrs/slsr']),
  stage('Boarstone Keep', '#dfa36e', .44, ['south', 'east', 'north'], ['srb/slsr', 'rss/rbls', 'sls/c/ssr']),
  stage('Moonfen Hollow', '#7ed8cf', .39, ['west', 'south', 'east'], ['slsl/rrs', 'bls/ssrrl', 'rsbl/slrs/bss']),
  stage('Frostfang Pass', '#8fcffe', .37, ['north', 'east', 'south', 'west'], ['ssls/rslr', 'brss/lslb', 'lsr/bss/lsrb']),
  stage('Embervault', '#f59a67', .36, ['south', 'west', 'north', 'east'], ['rrss/slbr', 'bsls/rrsl', 'bss/lc/ssr']),
  stage('Thorn Throne', '#e895ba', .34, ['east', 'south', 'west', 'north'], ['sbrl/llss', 'bsrr/lbsls', 'blrs/slbs/csr']),
  stage('The Iron Crown', '#ffce75', .32, ['north', 'south', 'east', 'west'], ['brsl/ssbr', 'lrrb/lsbb/ssl', 'blrs/cslb/rsls']),
];

export const MODES = {
  trial: { name: 'Stage Trial', healthScale: 1, speedScale: 1 },
  frenzy: { name: 'Frenzy', healthScale: 1.2, speedScale: 1.13 },
};
