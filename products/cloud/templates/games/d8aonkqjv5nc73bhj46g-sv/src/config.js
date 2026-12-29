export const FIELD = { width: 450, height: 800, left: 26, right: 424, top: 110, bottom: 757 };
export const PILOT = { hp: 100, speed: 174, radius: 16, damage: 17, interval: .37, shotSpeed: 660, magnet: 90 };
export const PALETTE = { gold: '#ffd474', light: '#fff5cb', amber: '#ef9133', cyan: '#79fff1', ink: '#161019' };

export const ENEMIES = {
  mite:    { radius: 13, hp: 21, speed: 67, damage: 12, score: 100, xp: 2, light: '#fac2ff', mid: '#ac57d7', dark: '#3e174e' },
  dart:    { radius: 10, hp: 15, speed: 111, damage: 10, score: 140, xp: 2, light: '#ffc9ab', mid: '#e46171', dark: '#621e49' },
  husk:    { radius: 20, hp: 64, speed: 48, damage: 20, score: 260, xp: 4, light: '#e9ffc4', mid: '#77aa71', dark: '#213b3a' },
  hornet:  { radius: 16, hp: 40, speed: 73, damage: 18, score: 320, xp: 5, light: '#ffe0a5', mid: '#dc7145', dark: '#632441', dash: true },
  monarch: { radius: 31, hp: 165, speed: 60, damage: 28, score: 850, xp: 10, light: '#fff1bc', mid: '#f15da1', dark: '#542047', dash: true },
};

// Waves specify spawn cadence, entry pattern, and a repeating enemy roster.
const wave = (count, interval, entry, ...roster) => ({ count, interval, entry, roster });
export const STAGES = [
  { name: 'Sunset Apiary', accent: '#ffc278', waves: [
    wave(6, .76, 'north', 'mite'), wave(9, .59, 'sides', 'mite', 'mite', 'dart'), wave(11, .49, 'ring', 'mite', 'dart', 'mite', 'husk'),
  ] },
  { name: 'Clover Run', accent: '#a8df9c', waves: [
    wave(9, .56, 'sides', 'dart', 'mite'), wave(12, .48, 'north', 'dart', 'dart', 'husk'), wave(14, .42, 'ring', 'dart', 'mite', 'husk'),
  ] },
  { name: 'Bramble Gate', accent: '#e7adf3', waves: [
    wave(9, .63, 'north', 'husk', 'mite'), wave(13, .48, 'sides', 'husk', 'dart', 'mite'), wave(16, .39, 'cross', 'mite', 'husk', 'husk', 'dart'),
  ] },
  { name: 'Amber Crossing', accent: '#ff9b72', waves: [
    wave(11, .52, 'cross', 'mite', 'hornet', 'dart'), wave(15, .44, 'sides', 'dart', 'husk', 'hornet'), wave(17, .38, 'ring', 'hornet', 'dart', 'mite'),
  ] },
  { name: 'Mooncomb', accent: '#a6b9ff', waves: [
    wave(12, .49, 'ring', 'dart', 'husk', 'hornet'), wave(17, .39, 'cross', 'dart', 'dart', 'hornet', 'husk'), wave(18, .42, 'north', 'mite', 'hornet', 'husk', 'dart', 'monarch'),
  ] },
  { name: 'Thorn Orchard', accent: '#e6eb8b', waves: [
    wave(14, .45, 'sides', 'husk', 'dart', 'hornet'), wave(18, .39, 'ring', 'husk', 'husk', 'dart', 'hornet'), wave(20, .34, 'cross', 'husk', 'hornet', 'dart', 'monarch', 'mite'),
  ] },
  { name: 'Crimson Draft', accent: '#ff8fad', waves: [
    wave(16, .38, 'cross', 'dart', 'hornet', 'dart'), wave(19, .33, 'sides', 'hornet', 'dart', 'husk'), wave(23, .32, 'ring', 'hornet', 'hornet', 'dart', 'mite', 'monarch', 'husk'),
  ] },
  { name: 'Night Nectar', accent: '#c996ff', waves: [
    wave(16, .40, 'ring', 'hornet', 'husk', 'dart'), wave(21, .34, 'north', 'monarch', 'dart', 'husk', 'hornet', 'mite', 'dart', 'hornet'), wave(24, .30, 'cross', 'dart', 'husk', 'hornet', 'hornet'),
  ] },
  { name: 'Gilded Siege', accent: '#ffe39a', waves: [
    wave(18, .36, 'cross', 'husk', 'hornet', 'dart'), wave(23, .32, 'ring', 'monarch', 'dart', 'hornet', 'husk', 'dart', 'hornet'), wave(27, .28, 'sides', 'hornet', 'husk', 'dart', 'monarch', 'dart', 'mite', 'husk', 'hornet'),
  ] },
  { name: 'The Last Hive', accent: '#ffa4d3', waves: [
    wave(20, .34, 'ring', 'hornet', 'dart', 'monarch', 'husk', 'dart', 'hornet'), wave(25, .28, 'cross', 'monarch', 'husk', 'hornet', 'dart', 'dart', 'hornet'), wave(30, .27, 'ring', 'monarch', 'dart', 'hornet', 'husk', 'monarch', 'dart', 'hornet'),
  ] },
];

export const UPGRADES = [
  { id: 'damage', icon: 'sting', name: 'Royal Sting', description: '+8 shot damage', apply: p => { p.damage += 8; } },
  { id: 'speed', icon: 'bolt', name: 'Quick Draw', description: '20% faster firing', apply: p => { p.interval /= 1.2; } },
  { id: 'multi', icon: 'split', name: 'Split Stinger', description: '+2 shots per volley', available: p => p.shots < 5, apply: p => { p.shots += 2; } },
  { id: 'size', icon: 'sun', name: 'Heavy Pollen', description: '+45% shot size', apply: p => { p.size *= 1.45; } },
  { id: 'health', icon: 'heart', name: 'Honey Armor', description: '+22 max health and heal 36', apply: p => { p.maxHp += 22; p.hp = Math.min(p.maxHp, p.hp + 36); } },
  { id: 'move', icon: 'wing', name: 'Swift Wings', description: '+14% movement speed', apply: p => { p.speed *= 1.14; } },
];
