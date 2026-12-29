export const FIELD = { width: 450, height: 800 };
export const RULES = {
  speed: 198, health: 100, damage: 25, shotInterval: 0.41,
  maxFrame: 0.05, spawnCap: 94, pickup: 102, dashCooldown: 3.2,
};

export const ENEMIES = {
  mite: { hp: 25, speed: 72, radius: 13, damage: 10, xp: 2, score: 80, color: '#96dc79', dark: '#24494b' },
  fang: { hp: 44, speed: 112, radius: 14, damage: 12, xp: 3, score: 130, color: '#ffb175', dark: '#74354e' },
  wisp: { hp: 55, speed: 66, radius: 16, damage: 10, xp: 4, score: 170, color: '#c6a5ff', dark: '#49336d' },
  shell: { hp: 118, speed: 48, radius: 23, damage: 16, xp: 6, score: 225, color: '#73d4ed', dark: '#284268' },
  crown: { hp: 590, speed: 50, radius: 35, damage: 24, xp: 15, score: 1500, color: '#ff8e79', dark: '#742b52' },
};

const wave = (at, rate, edge, roster) => ({ at, rate, edge, roster: roster.split(' ') });
export const STAGES = [
  { name: 'The Moss Gate', brief: 'Thin packs and a single brood queen.', boss: 'Moss Queen', hue: '#b9f78c', time: 49, pressure: 1,
    waves: [wave(0, 1.5, 'north', 'mite mite'), wave(11, 1.02, 'sides', 'mite fang mite'), wave(25, 0.78, 'ring', 'mite fang shell')] },
  { name: 'Lantern Hollow', brief: 'Spellfire rolls through the ruins.', boss: 'Lantern Keeper', hue: '#e9baff', time: 54, pressure: 1.09,
    waves: [wave(0, 1.12, 'sides', 'mite wisp'), wave(13, 0.86, 'north', 'mite wisp fang'), wave(30, 0.7, 'ring', 'wisp fang mite')] },
  { name: 'Briar Crossing', brief: 'Fast hunters close from both flanks.', boss: 'Briar Matron', hue: '#ffc894', time: 57, pressure: 1.18,
    waves: [wave(0, 1.04, 'sides', 'fang mite'), wave(13, 0.78, 'ring', 'fang fang mite'), wave(31, 0.62, 'south', 'fang wisp mite')] },
  { name: 'The Drowned Vault', brief: 'Armored beasts screen distant casters.', boss: 'Vault Leviathan', hue: '#99e9f6', time: 60, pressure: 1.27,
    waves: [wave(0, 1.1, 'north', 'mite shell'), wave(15, 0.8, 'south', 'shell wisp mite'), wave(33, 0.68, 'sides', 'shell fang wisp')] },
  { name: 'Glass Shrine', brief: 'Crossfire from all four edges.', boss: 'Prism Seer', hue: '#c4b7ff', time: 63, pressure: 1.36,
    waves: [wave(0, 1.05, 'ring', 'wisp mite'), wave(15, 0.75, 'sides', 'wisp fang wisp'), wave(35, 0.61, 'ring', 'wisp shell fang')] },
  { name: 'Ember Causeway', brief: 'A chase through dense, staggered packs.', boss: 'Cinder Maw', hue: '#ffae87', time: 66, pressure: 1.45,
    waves: [wave(0, 0.98, 'south', 'fang mite fang'), wave(16, 0.69, 'north', 'shell mite fang'), wave(35, 0.56, 'sides', 'fang shell fang wisp')] },
  { name: 'The Split Keep', brief: 'Two fronts alternate pressure.', boss: 'Twin-Horn Regent', hue: '#ffe29b', time: 69, pressure: 1.54,
    waves: [wave(0, 0.92, 'sides', 'shell mite wisp'), wave(17, 0.67, 'south', 'fang wisp shell'), wave(37, 0.54, 'north', 'shell fang wisp mite')] },
  { name: 'Moonfen', brief: 'Wisp volleys leave little room to linger.', boss: 'Moonfen Oracle', hue: '#a2dfba', time: 72, pressure: 1.63,
    waves: [wave(0, 0.85, 'ring', 'wisp mite fang'), wave(18, 0.64, 'sides', 'wisp wisp shell'), wave(39, 0.52, 'ring', 'wisp fang shell wisp')] },
  { name: 'Throne of Teeth', brief: 'Brutes hold ground while hunters rush.', boss: 'The Ivory Tyrant', hue: '#ffb0b4', time: 75, pressure: 1.73,
    waves: [wave(0, 0.85, 'north', 'shell fang mite'), wave(19, 0.61, 'sides', 'fang shell fang'), wave(41, 0.49, 'ring', 'shell fang wisp fang')] },
  { name: 'The Last Breach', brief: 'Every brood converges on the Vanguard.', boss: 'The Hollow Crown', hue: '#f7eabb', time: 80, pressure: 1.83,
    waves: [wave(0, 0.8, 'ring', 'fang shell wisp mite'), wave(20, 0.58, 'ring', 'wisp shell fang'), wave(43, 0.46, 'ring', 'fang wisp shell fang')] },
];

export const UPGRADES = [
  { id: 'volley', name: 'Split Lance', color: '#cef492', cap: 4, copy: ['Fire a second lance in a spread.', 'Add another lance to each volley.'] },
  { id: 'orbit', name: 'Halo Blades', color: '#79e5d4', cap: 4, copy: ['Summon a blade that circles you.', 'Add an orbiting blade and raise its damage.'] },
  { id: 'nova', name: 'Briar Nova', color: '#ffbf90', cap: 4, copy: ['Periodically blast enemies around you.', 'Increase your nova radius and damage.'] },
  { id: 'arc', name: 'Storm Link', color: '#cdb0ff', cap: 4, copy: ['Chain lightning between nearby enemies.', 'Hit more targets and deal more damage.'] },
  { id: 'tempo', name: 'Quickdraw', color: '#fbdf97', cap: 4, copy: ['Fire your lances 14% faster.', 'Increase fire rate by another 14%.'] },
  { id: 'force', name: 'Prism Core', color: '#acf0ff', cap: 4, copy: ['Your lances deal 8 more damage.', 'Add 8 damage to each lance.'] },
  { id: 'mend', name: 'Field Graft', color: '#a0fbbe', cap: 4, copy: ['Gain 18 max health and restore 32 health.', 'Gain 18 max health and restore 32 health.'] },
  { id: 'magnet', name: 'Lodestone', color: '#f9b9df', cap: 4, copy: ['Draw in gems from 24 units farther away.', 'Increase your gem reach by 24 units.'] },
];

export const xpGoal = level => level === 1 ? 6 : 5 + level * 5;
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
