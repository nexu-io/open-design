export const VIEW = { width: 390, height: 693.333 };
export const FIELD = { left: 24, right: 366, top: 119, bottom: 589 };
export const RULES = {
  speed: 222,
  health: 100,
  damage: 24,
  cadence: .52,
  projectileSpeed: 610,
  focusDelay: .12,
  comboTime: 2.8,
  spawnCadence: .43,
  waveDelay: 1.25,
  ultimateDamage: 82,
  ultimateRadius: 172,
  ultimateCharge: 100,
};

export const INK = {
  gold: '#ffc777',
  pearl: '#fff1c9',
  jade: '#79e2cb',
  coral: '#ff827f',
  violet: '#b696ff',
  dusk: '#1d1329',
};

export const RIVALS = {
  monk: { hp: 31, speed: 61, radius: 13, reach: 33, windup: .52, damage: 11, coat: '#a94857', light: '#ff9a84' },
  rush: { hp: 27, speed: 104, radius: 12, reach: 65, windup: .56, damage: 13, coat: '#aa652f', light: '#ffd18f' },
  sage: { hp: 37, speed: 48, radius: 14, reach: 157, windup: .75, damage: 14, coat: '#65458e', light: '#d7b7ff' },
  guard: { hp: 75, speed: 49, radius: 18, reach: 43, windup: .72, damage: 18, coat: '#317b7a', light: '#95ebd7' },
  master: { hp: 190, speed: 62, radius: 23, reach: 97, windup: .82, damage: 23, coat: '#97504f', light: '#ffe6a4' },
};

// Each entry is one lane-balanced spawn queue. Later queues mix close-range and ranged pressure.
export const STAGES = [
  { name: 'Ember Gate', hint: 'Learn the rhythm of the strike', tint: '#f5a465', scale: 1, waves: ['mmm', 'mrmrm', 'gmmrrm'] },
  { name: 'Lantern Court', hint: 'Quick feet beat rush attacks', tint: '#fb8177', scale: 1.07, waves: ['mrrmr', 'smrmrm', 'grrssm'] },
  { name: 'Jade Steps', hint: 'Break the armored vanguard', tint: '#6ed6bd', scale: 1.14, waves: ['gmrmms', 'grmgrms', 'ggmrsrm'] },
  { name: 'Violet Crossing', hint: 'Dodge volleys from the sages', tint: '#be9bff', scale: 1.20, waves: ['smrssm', 'ssgrssm', 'gsrsgssr'] },
  { name: 'Iron Summit', hint: 'Face your first rival master', tint: '#f3c18a', scale: 1.27, waves: ['grgsmrr', 'sgrrgsrm', 'bgrssr'] },
  { name: 'Crimson Ring', hint: 'Survive a two-sided assault', tint: '#f58699', scale: 1.34, waves: ['rrsrmrrg', 'gsrrssrg', 'rbgssgrr'] },
  { name: 'Moonlit Keep', hint: 'Keep moving through the siege', tint: '#92b8ff', scale: 1.41, waves: ['sggssrrg', 'rgssgssrr', 'sgbsrgssg'] },
  { name: 'Celestial Stair', hint: 'Outlast the twin masters', tint: '#adf1dd', scale: 1.48, waves: ['grsgrssgr', 'srgrsgsrgr', 'bgrssbrg'] },
  { name: 'Crown of Ash', hint: 'Overcome the final gauntlet', tint: '#ffd681', scale: 1.55, waves: ['rggsrrgssg', 'bssgrrggsr', 'brgssbgrsgb'] },
];
export const CAST = { m: 'monk', r: 'rush', s: 'sage', g: 'guard', b: 'master' };
export const SCROLLS = [
  { id: 'tiger', name: 'Tiger Palm', mark: '虎', detail: 'Your strikes deal 35% more damage.', color: INK.gold },
  { id: 'crane', name: 'Crane Step', mark: '鶴', detail: 'Move 18% faster and strike 15% more often.', color: INK.jade },
  { id: 'echo', name: 'Moon Echo', mark: '月', detail: 'Fire an extra piercing strike.', color: INK.violet },
  { id: 'iron', name: 'Iron Body', mark: '山', detail: 'Gain 22 max health and recover 36 health.', color: INK.coral },
  { id: 'storm', name: 'Storm Seal', mark: '雷', detail: 'Charge your Ultimate 35% faster.', color: INK.jade },
  { id: 'sun', name: 'Sun Wheel', mark: '日', detail: 'Widen your Ultimate and add 30 damage.', color: INK.gold },
];
