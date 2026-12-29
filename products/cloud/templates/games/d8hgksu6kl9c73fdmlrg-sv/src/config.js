export const FIELD = { width: 432, height: 768, left: 25, right: 407, top: 135, bottom: 674 };

export const RULES = {
  speed: 266,
  hull: 3,
  charge: 3,
  shieldTime: 2.4,
  shockRadius: 245,
  immunity: 1.35,
  orbScore: 100,
  comboWindow: 5,
  stageScore: 400,
};

export const COLORS = {
  ink: '#080c18',
  white: '#eff7ff',
  lime: '#d8ff64',
  cyan: '#70f3ff',
  violet: '#ad91ff',
  rose: '#ff6e9f',
  amber: '#ffbf76',
};

export const MODES = [
  { name: 'Full run', single: false },
  { name: 'Single stage', single: true },
];

// Each stage has its own encounter sequence. Boss stages cycle patterns underneath the boss.
export const STAGES = [
  { name: 'Neon Wake', time: 22, spawn: 1.85, orb: 2.4, pace: 1, waves: ['seeker', 'seeker', 'lancer'] },
  { name: 'Cross Traffic', time: 25, spawn: 1.52, orb: 2.35, pace: 1.08, waves: ['lancer', 'seeker', 'pair', 'lancer'] },
  { name: 'Ghost Circuit', time: 28, spawn: 1.32, orb: 2.2, pace: 1.16, waves: ['sweeper', 'lancer', 'pair', 'seeker'] },
  { name: 'The Warden', time: 35, spawn: 2.35, orb: 1.95, pace: 1.18, waves: ['seeker', 'lancer', 'sweeper'], boss: { hull: 3, salvo: 2.7, fan: 3, drift: 64 } },
  { name: 'Hard Vacuum', time: 28, spawn: 1.16, orb: 2.15, pace: 1.28, waves: ['lancer', 'pair', 'sweeper', 'lancer', 'seeker'] },
  { name: 'Dead Signal', time: 30, spawn: 1.04, orb: 2.1, pace: 1.36, waves: ['sweeper', 'pair', 'lancer', 'sweeper'] },
  { name: 'Redline', time: 32, spawn: 0.88, orb: 2, pace: 1.43, waves: ['pair', 'lancer', 'sweeper', 'pair', 'lancer'] },
  { name: 'The Overmind', time: 42, spawn: 1.75, orb: 1.65, pace: 1.48, waves: ['sweeper', 'pair', 'lancer', 'pair'], boss: { hull: 5, salvo: 2.2, fan: 5, drift: 115 } },
];
