export const FIELD = { width: 1280, height: 720, left: 88, right: 1192, top: 116, bottom: 636 };
export const PLAYER = { speed: 245, radius: 16, health: 5, burstTime: 6, burstRange: 156 };
export const ENEMIES = {
  husk: { name: 'Husk', radius: 16, speed: 73, health: 2, points: 100, color: '#9acb9c' },
  vampire: { name: 'Vampire', radius: 13, speed: 133, health: 2, points: 150, color: '#ff707b' },
  wraith: { name: 'Wraith', radius: 19, speed: 83, health: 3, points: 200, color: '#98d7ff' },
  brute: { name: 'Boneguard', radius: 26, speed: 53, health: 8, points: 350, color: '#efbf78' },
};

export const WEAPONS = {
  flare: { name: 'Lantern', interval: .39, damage: 1, count: 1, spread: 0, color: '#89ffe4' },
  scatter: { name: 'Scatterflare', interval: .55, damage: 1, count: 5, spread: .17, color: '#ffd28a' },
  lance: { name: 'Moonlance', interval: .31, damage: 3, count: 1, spread: 0, color: '#b5baff' },
};

export const PALETTE = { ink: '#060b13', light: '#e8f4ed', mint: '#88f3d7', ember: '#ff775f' };
export const LEVELS = [
  { name: 'Last Light', call: 'Hold the ruined cemetery.', time: 35, interval: 1.8, pack: 1, mix: ['husk','husk','vampire'], tint: '#62c5b6' },
  { name: 'Red Chapel', call: 'Vampires hunt in pairs.', time: 40, interval: 1.62, pack: 2, mix: ['husk','vampire','vampire'], tint: '#ed7b77' },
  { name: 'Hollow Marsh', call: 'Watch for wraiths slipping through the crowd.', time: 45, interval: 1.45, pack: 2, mix: ['husk','wraith','wraith','vampire'], tint: '#80afef' },
  { name: 'Bone Orchard', call: 'Break through the Boneguard.', time: 46, interval: 1.37, pack: 2, mix: ['brute','husk','husk','vampire'], tint: '#e2b177' },
  { name: 'The Procession', call: 'Keep moving as the gates fill.', time: 48, interval: 1.24, pack: 3, mix: ['husk','brute','wraith','husk'], tint: '#a3cb8d' },
  { name: 'Bleeding Moon', call: 'Fast packs attack from both flanks.', time: 50, interval: 1.12, pack: 3, mix: ['vampire','vampire','wraith','brute'], tint: '#ea839a' },
  { name: 'Pale Crypt', call: 'Save your burst for the heavy ranks.', time: 52, interval: 1.05, pack: 3, mix: ['brute','wraith','wraith','husk'], tint: '#9fb5f0' },
  { name: 'No Dawn', call: 'Survive the last siege.', time: 60, interval: .92, pack: 4, mix: ['husk','vampire','wraith','brute'], tint: '#f09978' },
  { name: 'Endless Night', call: 'Hold out as long as you can.', time: 0, interval: 1.18, pack: 3, mix: ['husk','vampire','wraith','brute'], tint: '#bd9ced' },
];
