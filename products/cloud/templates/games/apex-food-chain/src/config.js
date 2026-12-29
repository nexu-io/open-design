export const WIDTH = 400;
export const HEIGHT = WIDTH * 16 / 9;
export const SAVE_SLOT = 'apex-food-chain-v2';

export const RULES = {
  health: 3,
  cruise: 194,
  boostSpeed: 420,
  boostTime: 0.37,
  boostCooldown: 2.5,
  respawnTime: 0.48,
  pickupTime: 8.5,
  magnetTime: 7,
  damageGrace: 1.35,
  threatGrace: 2.4,
};

export const TIERS = [
  { name: 'Plankton', radius: 7, light: '#eaefe1', body: '#a8dda2', shade: '#319882' },
  { name: 'Reef Fry', radius: 12, light: '#eaffba', body: '#98ef75', shade: '#198f73' },
  { name: 'Glass Darter', radius: 15, light: '#dcfff6', body: '#62f5da', shade: '#2281a3' },
  { name: 'Fanfin', radius: 18, light: '#ffe9a1', body: '#ffc257', shade: '#d35458' },
  { name: 'Spineback', radius: 21, light: '#ffedc9', body: '#ff936d', shade: '#9b3e70' },
  { name: 'Ribbon Eel', radius: 24, light: '#c8fcff', body: '#7aa7ff', shade: '#5839a2' },
  { name: 'Moon Ray', radius: 27, light: '#f4e6ff', body: '#c29dff', shade: '#4d50a2' },
  { name: 'Tide Shark', radius: 30, light: '#e0f9f4', body: '#72c7e3', shade: '#205179' },
  { name: 'Apex King', radius: 34, light: '#fff7c2', body: '#ffcd67', shade: '#bf5a37' },
];

export const BIOMES = [
  { id: 'reef', name: 'Coral Reef', accent: '#bffa8b',
    top: '#087e89', bottom: '#032f43', tint: '#005b60', filter: 'none',
    motes: '#b3fff0', flora: '#368c87' },
  { id: 'river', name: 'Jungle River', accent: '#f4df84',
    top: '#4b8946', bottom: '#0e362c', tint: '#326119', filter: 'hue-rotate(306deg) saturate(.72)',
    motes: '#f4edaa', flora: '#789a43' },
  { id: 'abyss', name: 'Deep Abyss', accent: '#c6b4ff',
    top: '#313a81', bottom: '#101836', tint: '#22245d', filter: 'hue-rotate(45deg) saturate(.82) brightness(.8)',
    motes: '#c4c2ff', flora: '#6758a6' },
];

export const STAGES = [
  { name: 'First Bite', goal: 35, prey: 18, hunters: 2, aggression: .66 },
  { name: 'The Shoal', goal: 56, prey: 19, hunters: 2, aggression: .76 },
  { name: 'Amber Ambush', goal: 78, prey: 20, hunters: 2, aggression: .82,
    boss: { name: 'Amber Maw', tier: 5, marks: 1, charge: 216 } },
  { name: 'Open Water', goal: 113, prey: 21, hunters: 3, aggression: .88 },
  { name: 'The Rift', goal: 142, prey: 22, hunters: 3, aggression: .94,
    boss: { name: 'Rift Warden', tier: 7, marks: 2, charge: 227 } },
  { name: 'The Gauntlet', goal: 180, prey: 22, hunters: 4, aggression: 1.0 },
  { name: 'King’s Approach', goal: 218, prey: 23, hunters: 4, aggression: 1.04,
    boss: { name: 'Crown Hunter', tier: 8, marks: 2, charge: 238 } },
  { name: 'Crown of Tides', goal: 260, prey: 23, hunters: 3, aggression: 1.09,
    boss: { name: 'The Leviathan', tier: 8, marks: 3, charge: 254 } },
];

export const PICKUPS = {
  speed: { name: 'Speed Boost', color: '#ffe780' },
  magnet: { name: 'Magnet', color: '#ecadff' },
  shield: { name: 'Shield', color: '#8eeeff' },
};

export const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
