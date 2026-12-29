export const FIELD = { width: 405, height: 720, turretX: 202.5, turretY: 629, gateY: 580, integrity: 6 };
export const RULES = {
  projectileSpeed: 820, shotDelay: .25, shotDamage: 2, comboTime: 2.8,
  coinLife: 9, coinRadius: 35, pulseCost: 100, chargePerHit: 9,
  pulseDamage: 4, chainRadius: 128, completionBonus: 18
};

export const SLIMES = {
  jelly: { hp: 3, speed: 31, radius: 23, sway: 15, points: 100, coins: 4, breach: 1,
    palette: ['#eaff87', '#96df37', '#3c961f', '#124d29'] },
  dart: { hp: 2, speed: 60, radius: 17, sway: 22, points: 140, coins: 5, breach: 1,
    palette: ['#d7fff4', '#5ee8d0', '#278ca6', '#183865'] },
  bramble: { hp: 10, speed: 23, radius: 33, sway: 10, points: 260, coins: 9, breach: 2,
    palette: ['#ffcaee', '#db76f4', '#8b399f', '#481963'] },
  ember: { hp: 6, speed: 42, radius: 24, sway: 27, points: 190, coins: 7, breach: 1,
    palette: ['#fff19c', '#ffaa4a', '#ce532c', '#70263a'] },
  crown: { hp: 63, speed: 19, radius: 47, sway: 16, points: 1600, coins: 25, breach: 3,
    palette: ['#f3ffa5', '#bddc3c', '#6e9431', '#354621'] }
};

export const UPGRADES = {
  rapid: { title: 'Rapid chamber', description: 'Fires 20% faster per upgrade', cost: 20, step: 14, max: 4 },
  power: { title: 'Heavy rounds', description: '+1 damage per shot', cost: 24, step: 16, max: 4 },
  chain: { title: 'Chain reactor', description: '+1 link and +1 pulse damage', cost: 22, step: 15, max: 4 }
};

// Groups are [slime type, count, seconds between spawns, lane order]. Each group starts after a short break.
export const LEVELS = [
  { name: 'Mossgate', region: 'THE RUINS', scale: 1, kit: [0, 0, 0], groups: [
    ['jelly', 5, 1.25, [2, 0, 4, 1, 3]], ['jelly', 6, .83, [0, 2, 4, 3, 1, 2]]
  ] },
  { name: 'Fern Run', region: 'THE RUINS', scale: 1, kit: [1, 0, 0], groups: [
    ['dart', 4, .87, [1, 3, 0, 4]], ['jelly', 6, .69, [4, 0, 3, 1, 2]], ['dart', 4, .65, [2, 1, 3]]
  ] },
  { name: 'Bramble Gate', region: 'THE RUINS', scale: 1.06, kit: [1, 1, 0], groups: [
    ['bramble', 2, 1.65, [1, 3]], ['jelly', 7, .57, [0, 4, 2, 3, 1]], ['bramble', 3, 1, [4, 2, 0]]
  ] },
  { name: 'Cinder Steps', region: 'THE WILDS', scale: 1.1, kit: [1, 1, 1], groups: [
    ['ember', 6, .81, [0, 1, 2, 3, 4]], ['dart', 5, .53, [4, 0, 4, 0, 2]], ['ember', 7, .68, [3, 1, 4, 0, 2]]
  ] },
  { name: 'Twin Hollows', region: 'THE WILDS', scale: 1.16, kit: [2, 2, 1], groups: [
    ['bramble', 4, .72, [0, 4]], ['dart', 8, .43, [4, 3, 1, 0]], ['ember', 6, .59, [1, 3, 2, 0, 4]]
  ] },
  { name: 'Spark Marsh', region: 'THE WILDS', scale: 1.2, kit: [3, 2, 1], groups: [
    ['dart', 9, .42, [2, 4, 0, 3, 1]], ['ember', 7, .56, [1, 2, 3]], ['bramble', 5, .68, [2, 1, 3, 0, 4]]
  ] },
  { name: 'Royal Approach', region: 'THE KEEP', scale: 1.25, kit: [3, 3, 2], groups: [
    ['crown', 1, 1, [2]], ['jelly', 8, .37, [1, 3, 0, 4]], ['ember', 8, .58, [4, 2, 0, 1, 3]]
  ] },
  { name: 'Amber Siege', region: 'THE KEEP', scale: 1.28, kit: [3, 3, 3], groups: [
    ['bramble', 6, .61, [0, 4, 2, 1, 3]], ['ember', 10, .41, [1, 0, 2, 4, 3]], ['dart', 8, .33, [4, 0, 2, 3, 1]]
  ] },
  { name: 'Crown Guard', region: 'THE KEEP', scale: 1.33, kit: [4, 3, 3], groups: [
    ['crown', 2, 2, [1, 3]], ['dart', 10, .37, [0, 4, 2]], ['bramble', 7, .55, [2, 3, 1, 4, 0]]
  ] },
  { name: 'Slime Sovereign', region: 'THE KEEP', scale: 1.42, kit: [4, 4, 4], groups: [
    ['crown', 2, 1.5, [0, 4]], ['ember', 10, .42, [2, 1, 3, 0, 4]], ['dart', 9, .31, [0, 4, 1, 3, 2]],
    ['crown', 1, 1, [2]], ['bramble', 5, .49, [2, 4, 0, 1, 3]]
  ] }
];
