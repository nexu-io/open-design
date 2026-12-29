export const RULES = {
  lane: 3.2, edge: 4.38, road: 10.2, maxSquad: 18, maxWeapon: 4,
  startSquad: 4, speed: 8, steer: 13, visibility: 58, shotSpeed: 38,
  firstRow: 28, rowGap: 23, bossGap: 29,
};

export const PALETTE = {
  sky: 0x242d3c, haze: 0x555260, street: 0x2a3443, curb: 0x596371,
  amber: 0xffbd62, mint: 0x63ffcf, ice: 0x79d7ff, red: 0xff6e65,
  squad: 0x26828a, guard: 0xab4936, armor: 0x152939, glass: 0x8bffeb,
};

export const WEAPONS = ['Pulse', 'Burst', 'Repeater', 'Overdrive'];

const recruit = value => ({ kind: 'recruit', value });
const multiply = value => ({ kind: 'multiply', value });
const upgrade = () => ({ kind: 'upgrade' });
const foe = value => ({ kind: 'guard', value });
const wall = value => ({ kind: 'wall', value });
const tank = value => ({ kind: 'drone', value });

export const LEVELS = [
  { name: 'Ember Avenue', boss: 'Roadblock Prime', hp: 120, tempo: 1, rows: [
    [recruit(3), null, multiply(2)], [wall(20), foe(22), upgrade()],
    [upgrade(), wall(26), foe(27)], [foe(35), recruit(4), wall(36)],
  ] },
  { name: 'Neon Crossing', boss: 'Copper Jackal', hp: 165, tempo: 1.04, rows: [
    [multiply(2), null, recruit(4)], [foe(26), upgrade(), wall(34)],
    [wall(38), tank(44), recruit(5)], [upgrade(), foe(42), tank(40)],
  ] },
  { name: 'Foundry Lane', boss: 'The Smelter', hp: 205, tempo: 1.08, rows: [
    [wall(27), multiply(2), recruit(4)], [upgrade(), foe(36), tank(43)],
    [tank(51), recruit(5), wall(47)], [foe(43), wall(52), upgrade()],
    [multiply(2), tank(57), foe(58)],
  ] },
  { name: 'Overpass', boss: 'Span Breaker', hp: 250, tempo: 1.12, rows: [
    [recruit(4), tank(32), multiply(2)], [foe(34), upgrade(), wall(46)],
    [wall(52), tank(55), recruit(5)], [upgrade(), foe(50), tank(59)],
    [tank(67), multiply(2), wall(63)],
  ] },
  { name: 'Ash Market', boss: 'Market Warden', hp: 300, tempo: 1.16, rows: [
    [tank(35), recruit(5), multiply(2)], [upgrade(), wall(48), foe(43)],
    [foe(49), multiply(2), tank(55)], [wall(57), tank(65), upgrade()],
    [recruit(6), wall(67), foe(61)],
  ] },
  { name: 'Glass District', boss: 'Mirror Bastion', hp: 350, tempo: 1.2, rows: [
    [multiply(2), wall(42), recruit(5)], [tank(49), foe(48), upgrade()],
    [recruit(6), tank(59), wall(59)], [wall(65), upgrade(), foe(60)],
    [tank(75), wall(72), multiply(2)], [upgrade(), foe(74), tank(83)],
  ] },
  { name: 'Freight Line', boss: 'Iron Convoy', hp: 415, tempo: 1.24, rows: [
    [recruit(5), multiply(2), wall(50)], [wall(58), tank(58), upgrade()],
    [multiply(2), foe(55), tank(64)], [upgrade(), tank(73), wall(73)],
    [foe(73), recruit(7), tank(81)], [wall(85), upgrade(), tank(92)],
  ] },
  { name: 'Midnight Mile', boss: 'Nightcrawler', hp: 485, tempo: 1.28, rows: [
    [multiply(2), foe(49), recruit(6)], [tank(60), upgrade(), wall(58)],
    [wall(70), tank(68), multiply(2)], [upgrade(), wall(75), foe(74)],
    [tank(85), recruit(7), wall(81)], [multiply(2), tank(92), upgrade()],
  ] },
  { name: 'Citadel Approach', boss: 'Hex Fortress', hp: 555, tempo: 1.32, rows: [
    [wall(59), multiply(2), recruit(6)], [upgrade(), tank(67), foe(65)],
    [tank(74), wall(71), multiply(2)], [foe(76), upgrade(), tank(82)],
    [recruit(7), tank(93), wall(88)], [tank(101), foe(91), upgrade()],
    [wall(108), multiply(2), tank(112)],
  ] },
  { name: 'Last Light', boss: 'Solar Titan', hp: 650, tempo: 1.36, rows: [
    [multiply(2), tank(57), recruit(6)], [wall(68), upgrade(), tank(68)],
    [tank(78), multiply(2), wall(77)], [upgrade(), tank(86), foe(84)],
    [wall(95), tank(98), recruit(8)], [tank(108), upgrade(), wall(103)],
    [multiply(2), tank(122), upgrade()],
  ] },
];
