export const FIELD = { width: 1280, height: 720, margin: 51 };
export const RULES = {
  dashDuration: 0.18, dashCooldown: 2.2, dashSpeed: 740,
  enemyLimit: 105, firstUpgrade: 5, pickupRadius: 93, comboWindow: 2.5,
  threatNames: ['Scout', 'Grave', 'Ruin'],
  threatScale: [1, 1.28, 1.62],
};
export const CLASSES = [
  { id: 'warden', name: 'Warden', kit: 'Piercing bolts', color: '#a9ffb6', hp: 120, speed: 232, damage: 31, interval: 0.53, range: 420, pierce: 1 },
  { id: 'hexer', name: 'Hexer', kit: 'Arc volleys', color: '#d5a6ff', hp: 86, speed: 249, damage: 23, interval: 0.59, range: 415, pierce: 0 },
  { id: 'strider', name: 'Strider', kit: 'Rapid fire', color: '#ffd097', hp: 94, speed: 280, damage: 17, interval: 0.29, range: 375, pierce: 0 },
];
export const ENEMIES = {
  thrall: { name: 'Thrall', hp: 27, speed: 83, size: 13, color: '#d1af98', glow: '#f99a77', damage: 14, essence: 1 },
  stalker: { name: 'Stalker', hp: 23, speed: 139, size: 11, color: '#e69184', glow: '#ff635f', damage: 16, essence: 1 },
  husk: { name: 'Husk', hp: 108, speed: 59, size: 22, color: '#b39d84', glow: '#ffb760', damage: 24, essence: 2 },
  oracle: { name: 'Oracle', hp: 49, speed: 70, size: 16, color: '#b48bd4', glow: '#e899ff', damage: 15, essence: 2, cast: 2.5 },
  sentinel: { name: 'Sentinel', hp: 360, speed: 87, size: 29, color: '#f5a98b', glow: '#ff654f', damage: 32, essence: 5, cast: 1.8 },
};
// Spawn patterns rotate through the zones. Each zone introduces its own mix and pace.
export const ZONES = [
  { name: 'Ashgate', seconds: 48, pace: 1.06, pack: 1, tint: '#a1eec2', pattern: ['thrall', 'thrall', 'thrall', 'stalker'], hazard: 0, goal: 32 },
  { name: 'The Ossuary', seconds: 52, pace: 0.96, tint: '#edc491', pattern: ['thrall', 'husk', 'thrall', 'stalker'], hazard: 0, goal: 36 },
  { name: 'Blackwater', seconds: 56, pace: 0.91, tint: '#87cdea', pattern: ['stalker', 'thrall', 'stalker', 'oracle'], hazard: 12, goal: 40 },
  { name: 'Hex Chapel', seconds: 60, pace: 0.88, tint: '#c4a2ef', pattern: ['thrall', 'oracle', 'husk', 'oracle'], hazard: 11, goal: 44 },
  { name: 'Rust Vault', seconds: 64, pace: 0.83, tint: '#e59d72', pattern: ['husk', 'stalker', 'husk', 'thrall'], hazard: 10, goal: 50 },
  { name: 'Witchlight', seconds: 68, pace: 0.79, tint: '#b7e67d', pattern: ['oracle', 'stalker', 'oracle', 'thrall'], hazard: 9, goal: 54 },
  { name: 'The Bone Choir', seconds: 72, pace: 0.75, tint: '#ead8a3', pattern: ['husk', 'oracle', 'thrall', 'stalker', 'husk'], hazard: 8, goal: 60 },
  { name: 'Ember Court', seconds: 76, pace: 0.71, tint: '#ef9a87', pattern: ['stalker', 'husk', 'stalker', 'oracle'], hazard: 7, goal: 65 },
  { name: 'Hollow Crown', seconds: 82, pace: 0.66, tint: '#9db9f5', pattern: ['oracle', 'husk', 'stalker', 'oracle'], hazard: 6, goal: 70 },
  { name: 'Last Bastion', seconds: 90, pace: 0.61, tint: '#f2bd8c', pattern: ['husk', 'stalker', 'oracle', 'stalker', 'thrall'], hazard: 5, goal: 80 },
];
export const MODES = [
  { id: 'expedition', name: 'Expedition', detail: 'Clear zones and open the next gate.' },
  { id: 'endless', name: 'Endless', detail: 'Hold out as long as you can.' },
  { id: 'daily', name: 'Daily run', detail: 'A fixed zone, class and threat every UTC day.' },
];
export const MODULES = [
  { id: 'fang', name: 'Grave Fang', detail: '+35% shot damage and +1 pierce', glyph: 'fang', color: '#9af5b9' },
  { id: 'clock', name: 'Iron Clock', detail: 'Fire 22% faster', glyph: 'clock', color: '#efc595' },
  { id: 'orbit', name: 'Wisp Ring', detail: 'Orbiting blades cut through enemies', glyph: 'orbit', color: '#b994fc' },
  { id: 'nova', name: 'Ash Nova', detail: 'Release a damaging shockwave every 5s', glyph: 'nova', color: '#ff9c80' },
  { id: 'magnet', name: 'Soul Siphon', detail: '+42 pickup range and recover 18 health', glyph: 'magnet', color: '#87e0ef' },
  { id: 'stride', name: 'Ghost Step', detail: '+13% move speed and faster dash recovery', glyph: 'stride', color: '#f4e68e' },
];
export const RESEARCH = [
  { id: 'vitality', name: 'Forged Plate', detail: '+12 maximum health per rank', cost: 12 },
  { id: 'power', name: 'Black Powder', detail: '+8% shot damage per rank', cost: 16 },
  { id: 'swiftness', name: 'Fleet Soles', detail: '+5% movement speed per rank', cost: 14 },
];
export const ART = {
  ink: '#080e13', edge: '#57776a', moss: '#193631', gold: '#d7ad83', soul: '#9cf4bb',
};
export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const dayStamp = () => new Date().toISOString().slice(0, 10);

export function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

export function dailySetup(date = dayStamp()) {
  const seed = Number(date.replaceAll('-', ''));
  const random = seededRandom(Math.imul(seed ^ (seed >>> 16), 2654435761));
  return {
    date, seed, zone: Math.floor(random() * ZONES.length),
    classIndex: Math.floor(random() * CLASSES.length), threat: 1 + Math.floor(random() * 2),
  };
}
