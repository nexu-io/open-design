export const FIELD = { width: 420, height: 780, inset: 18, ceiling: 142, floor: 725 };
export const PALETTE = {
  amber: '#ffc780', mint: '#8df3cc', ice: '#aff2ff', danger: '#ff8275', gold: '#ffe29a'
};

export const RULES = {
  speed: 180, health: 100, fireInterval: .34, bulletSpeed: 570,
  damage: 15, pickupRadius: 48, magnetDuration: 5, bombRadius: 210,
  bombDamage: 65, enemyLimit: 82, pickupLimit: 140, comboWindow: 2.4
};

export const ENEMIES = {
  walker: { life: 23, speed: 49, radius: 12, damage: 12, score: 10, xp: 2, shell: '#55644c', skin: '#b7c483' },
  runner: { life: 15, speed: 92, radius: 10, damage: 10, score: 15, xp: 2, shell: '#855447', skin: '#eb9e77' },
  brute: { life: 69, speed: 36, radius: 17, damage: 19, score: 30, xp: 4, shell: '#65516b', skin: '#c7a4cb' },
  boss: { life: 250, speed: 43, radius: 25, damage: 26, score: 120, xp: 8, shell: '#805247', skin: '#ffb07d' }
};

// A wave tuple describes its starting second, seconds between groups, entry edge and squad.
export const STAGES = [
  { name: 'Ashfall Avenue', seconds: 43, accent: '#eb9f69', boss: 'The Blocker', waves: [[0, 1.4, 'north', 'ww'], [13, 1.15, 'ring', 'wwr'], [28, 1.05, 'cross', 'wrw']] },
  { name: 'Neon Underpass', seconds: 48, accent: '#7ac8b7', boss: 'Tunnel King', waves: [[0, 1.35, 'cross', 'wr'], [14, 1, 'west', 'rrw'], [32, 1.05, 'east', 'wbr']] },
  { name: 'Dead Line Station', seconds: 51, accent: '#bfadf3', boss: 'Gatekeeper', waves: [[0, 1.25, 'west', 'wwr'], [16, 1.05, 'east', 'wbw'], [34, .95, 'north', 'rrwb']] },
  { name: 'Quarantine Market', seconds: 55, accent: '#e7bc73', boss: 'The Butcher', waves: [[0, 1.2, 'ring', 'wwr'], [16, 1.15, 'south', 'bbw'], [37, .86, 'cross', 'rrrr']] },
  { name: 'Floodgate 6', seconds: 59, accent: '#80c8ff', boss: 'The Undertow', waves: [[0, 1.15, 'south', 'wrw'], [18, 1.05, 'cross', 'wbbr'], [39, .85, 'ring', 'wwrr']] },
  { name: 'Signal Lost', seconds: 63, accent: '#efa687', boss: 'Dead Signal', waves: [[0, 1.1, 'east', 'wrr'], [20, .92, 'west', 'wrrb'], [42, .82, 'ring', 'wrbwr']] },
  { name: 'Glass Quarter', seconds: 67, accent: '#93e0d0', boss: 'Shardback', waves: [[0, 1.1, 'cross', 'wrrw'], [21, .87, 'north', 'bbrr'], [45, .77, 'south', 'rrrrw']] },
  { name: 'Blackout Bridge', seconds: 71, accent: '#a2b3fd', boss: 'The Tollman', waves: [[0, 1.08, 'north', 'wbrw'], [23, .85, 'south', 'brrwr'], [47, .76, 'cross', 'bbwwr']] },
  { name: 'Ember District', seconds: 76, accent: '#ff986b', boss: 'Cinderheart', waves: [[0, 1, 'ring', 'wrbr'], [25, .83, 'east', 'rrbbr'], [50, .70, 'west', 'wbbrr']] },
  { name: 'Last Light Tower', seconds: 82, accent: '#ffd180', boss: 'Patient Zero', waves: [[0, .95, 'ring', 'rwrb'], [26, .77, 'cross', 'brrbr'], [54, .66, 'ring', 'bbrrwr']] }
];

export const UPGRADES = [
  { id: 'spread', name: 'Split Chamber', text: 'Add side shots. At rank 2 they pierce.', max: 2 },
  { id: 'tempo', name: 'Overclock', text: 'Fire 22% faster.', max: 3 },
  { id: 'power', name: 'Hot Rounds', text: 'Deal 9 more damage per shot.', max: 4 },
  { id: 'orbit', name: 'Arc Drone', text: 'An orbiting drone burns nearby targets. Add one per rank.', max: 3 },
  { id: 'magnet', name: 'Flux Magnet', text: 'Widen pickup range and pull in all drops now.', max: 3 },
  { id: 'armor', name: 'Field Plating', text: 'Gain 20 max health and restore 30 HP.', max: 3 },
  { id: 'boots', name: 'Sprint Rig', text: 'Move 14% faster.', max: 3 },
  { id: 'bomb', name: 'Pulse Cache', text: 'Gain two pulse bombs. Future bombs deal more damage.', max: 3 }
];

export const RECOVERY = { id: 'recover', name: 'Trauma Kit', text: 'Restore 35 HP and gain one pulse bomb.' };
export const xpNeeded = level => 5 + level * 3 + Math.floor((level - 1) ** 1.45);
