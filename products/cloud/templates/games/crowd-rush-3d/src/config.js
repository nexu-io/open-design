// Distances are in world units. Positive distance runs forward down the track.
export const RULES = {
  trackWidth: 14,
  lane: 3.45,
  steerLimit: 5.65,
  steerSpeed: 7,
  maxSquad: 180,
  gateScore: 25,
  clashTime: 0.66,
  siegeBeat: 0.48,
};

export const COLORS = {
  sky: 0xb5e5ee, deck: 0xffeacb, inset: 0xf7d7aa, side: 0x2a6675,
  dark: 0x153c55, gold: 0xffc759, team: 0x13aac6, visor: 0x12384d,
  trim: 0xe5feff, foe: 0xf45a47, foeTrim: 0xffc071, mint: 0x34d9ac,
  blue: 0x56a0fb, rock: 0x6a9db7, grass: 0x69c8ac,
};

const gate = (at, left, right) => ({ kind: 'gate', at, left, right });
const sweep = (at, x, span, rate = 2, offset = 0) => ({ kind: 'sweep', at, x, span, rate, offset });
const spikes = (at, x, width) => ({ kind: 'spikes', at, x, width });
const rival = (at, x, strength) => ({ kind: 'rival', at, x, strength });

export const LEVELS = [
  { name: 'Sunrise Causeway', zone: 'First light', sky: 0xa7dfec, start: 9, speed: 8.3, finish: 158, armor: 32, route: [
    gate(26, 2, 3), spikes(48, 3.4, 4.4), rival(71, -1.7, 12),
    gate(94, 3, 2), sweep(115, 0, 3, 1.5), rival(137, 1.5, 14),
  ] },
  { name: 'Switchback Docks', zone: 'Outer harbor', sky: 0xa7ddd9, start: 11, speed: 8.7, finish: 180, armor: 38, route: [
    gate(24, 3, 2), sweep(45, -1.7, 2.7), spikes(63, -3.5, 4.4),
    rival(82, 2, 17), gate(104, 2, 3), spikes(124, 3.5, 4.5), rival(150, -2, 20),
  ] },
  { name: 'Copper Narrows', zone: 'Copper belt', sky: 0xf5cda4, start: 11, speed: 9, finish: 192, armor: 46, route: [
    gate(24, 2, 3), spikes(44, 0, 5.1), rival(65, 2.4, 20), gate(88, 4, 2),
    sweep(108, 1.8, 2.8, 2.1), sweep(125, -1.7, 2.8, 2.2, 2), rival(155, -2.8, 26),
  ] },
  { name: 'Twin Windmills', zone: 'Crosswinds', sky: 0xc9d9f7, start: 12, speed: 9.2, finish: 208, armor: 56, route: [
    gate(26, 4, 2), sweep(46, -2.2, 2.8, 2.4), sweep(65, 2.2, 2.8, 2, 1),
    rival(85, -3, 26), gate(111, 2, 3), spikes(132, 3.5, 5.1), rival(164, -1.5, 29),
  ] },
  { name: 'Coral Battery', zone: 'Ember coast', sky: 0xf4c2ba, start: 9, speed: 9.5, finish: 225, armor: 67, route: [
    gate(26, 2, 4), rival(48, 2.8, 22), spikes(68, -3.4, 5.3), gate(89, 3, 2),
    sweep(108, 0, 3.8, 2.2), rival(132, -2.5, 30), gate(154, 2, 3), rival(194, 2.8, 34),
  ] },
  { name: 'Jade Bastion', zone: 'High garden', sky: 0xade5cc, start: 10, speed: 9.7, finish: 237, armor: 78, route: [
    gate(25, 4, 2), spikes(44, -3.1, 5.2), sweep(61, 2, 3, 2.7), rival(82, -2.8, 33),
    gate(108, 2, 4), spikes(130, 0, 6.5), rival(151, 2.8, 36), gate(175, 3, 2), sweep(201, -1, 4, 2.5),
  ] },
  { name: 'Storm Ladder', zone: 'Thunderline', sky: 0xb6c6f3, start: 11, speed: 10.1, finish: 252, armor: 89, route: [
    gate(27, 2, 4), sweep(47, 2, 3, 2.9), rival(70, -2.6, 34), gate(93, 3, 2),
    spikes(115, 3.1, 5.5), sweep(132, -2, 3.4, 2.2), rival(156, -2.5, 42),
    gate(180, 2, 4), spikes(200, 0, 6.6), rival(224, 2.5, 33),
  ] },
  { name: 'Gilded Gauntlet', zone: 'Late sun', sky: 0xf3cf9c, start: 11, speed: 10.4, finish: 271, armor: 102, route: [
    gate(27, 4, 2), rival(50, -3.5, 38), sweep(71, 0, 4.7, 3), gate(94, 2, 4),
    spikes(118, 3.5, 5), rival(140, 2.6, 44), sweep(161, -1.5, 3.5, 2.8, 3),
    gate(183, 4, 2), spikes(206, -3.5, 5), rival(235, -2.8, 44),
  ] },
  { name: 'Violet Watch', zone: 'Dusk frontier', sky: 0xdbcbef, start: 11, speed: 10.7, finish: 290, armor: 115, route: [
    gate(28, 2, 4), spikes(49, 3.4, 5.6), rival(72, -2.9, 41), gate(96, 4, 2),
    sweep(118, -1.6, 3.3, 3.2), rival(140, 2.8, 43), sweep(160, 1.6, 3.5, 3, 2),
    gate(182, 2, 4), spikes(205, 0, 6.8), rival(231, 2.9, 40), sweep(254, -1, 4.4, 3),
  ] },
  { name: 'Crown of the Sky', zone: 'The summit', sky: 0xf2bfb7, start: 12, speed: 11, finish: 311, armor: 128, route: [
    gate(27, 4, 2), sweep(48, -1.8, 3.5, 3.1), rival(72, -3.1, 47), gate(96, 2, 4),
    spikes(117, 3.3, 5.8), rival(139, 2.9, 52), sweep(159, 0, 4.7, 3.3),
    gate(184, 4, 2), spikes(205, -3.4, 5.9), rival(228, -2.9, 48),
    gate(249, 2, 3), sweep(272, 1, 4.1, 2.8), rival(290, 2.8, 45),
  ] },
];

export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
export const sweepX = (event, time) => event.x + Math.sin(time * event.rate + event.offset) * event.span;
