export const WIDTH = 960;
export const HEIGHT = 540;
export const FLOOR = 454;
export const STEP = 1 / 120;
export const HERO = { width: 28, height: 38, speed: 253, acceleration: 2500, jump: 500, gravity: 1230 };
export const COLORS = {
  fire: { light: '#ffd9a2', glow: '#ff9057', mid: '#e34b39', dark: '#642538', ink: '#341d32' },
  water: { light: '#c5fbff', glow: '#55dcff', mid: '#2498db', dark: '#234473', ink: '#172d48' },
  void: { light: '#edd9ff', glow: '#bb86fa', mid: '#784fa3', dark: '#332545' },
  gold: { light: '#fff0be', glow: '#edc47d', mid: '#997044', dark: '#483748' },
};

// Geometry uses stage pixels. Platforms list their top edge; pools replace spans of the floor.
const pool = (x, width, element) => ({ x, width, element });
const ledge = (x, y, width) => ({ x, y, width, height: 17 });
const lever = (id, element, x, y = FLOOR, plate = false) => ({ id, element, x, y, plate });
const gate = (id, x, relay, relayY = FLOOR) => ({ id, x, relay, relayY, y: 143, width: 24 });
const gem = (element, x, y) => ({ element, x, y });
const exits = (fireX, fireY = FLOOR, waterX = fireX + 58, waterY = FLOOR) => ({
  fire: { x: fireX, y: fireY }, water: { x: waterX, y: waterY },
});

export const LEVELS = [
  {
    name: 'The Twin Oaths', hint: 'Touch your matching lever. Jump over the other hero’s pool.',
    pools: [pool(280, 82, 'fire'), pool(520, 86, 'water')],
    ledges: [ledge(122, 374, 96), ledge(404, 359, 82), ledge(650, 365, 98)],
    levers: [lever('a', 'fire', 224), lever('b', 'water', 457)],
    gates: [gate('a', 384), gate('b', 627)],
    gems: [gem('fire', 321, 410), gem('water', 563, 410), gem('fire', 697, 336)],
    doors: exits(818),
  },
  {
    name: 'Flooded Cloister', hint: 'Water can walk through blue pools. Fire needs a running jump.',
    pools: [pool(176, 94, 'water'), pool(370, 91, 'fire'), pool(665, 101, 'water')],
    ledges: [ledge(292, 381, 59), ledge(491, 372, 98), ledge(789, 371, 123)],
    levers: [lever('a', 'water', 320, 381), lever('b', 'fire', 542, 372)],
    gates: [gate('a', 346), gate('b', 621)],
    gems: [gem('water', 229, 414), gem('fire', 417, 414), gem('water', 715, 414)],
    doors: exits(821, 371, 880, 371),
  },
  {
    name: 'Ember Steps', hint: 'Climb the lower steps to reach the high levers.',
    pools: [pool(260, 103, 'fire'), pool(553, 94, 'water')],
    ledges: [ledge(129, 387, 60), ledge(190, 313, 70), ledge(403, 384, 60), ledge(464, 310, 77), ledge(713, 386, 66), ledge(776, 318, 142)],
    levers: [lever('a', 'fire', 228, 313), lever('b', 'water', 502, 310)],
    gates: [gate('a', 371), gate('b', 658)],
    gems: [gem('fire', 308, 410), gem('water', 606, 409), gem('water', 806, 280)],
    doors: exits(837, 318, 889, 318),
  },
  {
    name: 'Violet Fault', hint: 'Violet pools hurt both heroes. Land on stone between jumps.',
    pools: [pool(173, 107, 'void'), pool(343, 101, 'fire'), pool(518, 115, 'void'), pool(702, 98, 'water')],
    ledges: [ledge(106, 375, 76), ledge(298, 374, 67), ledge(459, 373, 78), ledge(657, 372, 66), ledge(817, 380, 103)],
    levers: [lever('a', 'water', 327, 374), lever('b', 'fire', 685, 372)],
    gates: [gate('a', 450), gate('b', 804)],
    gems: [gem('fire', 225, 359), gem('water', 577, 357), gem('fire', 850, 345)],
    doors: exits(835, 380, 890, 380),
  },
  {
    name: 'The Long Relay', hint: 'Fire holds the plate. Send Water through to light the far-side relay.',
    pools: [pool(174, 94, 'fire'), pool(510, 105, 'water'), pool(690, 79, 'void')],
    ledges: [ledge(273, 381, 71), ledge(639, 383, 66), ledge(795, 369, 116)],
    levers: [lever('a', 'fire', 326, 381, true), lever('b', 'water', 653)],
    gates: [gate('a', 386, 460), gate('b', 778)],
    gems: [gem('fire', 220, 411), gem('water', 566, 409), gem('fire', 728, 370)],
    doors: exits(819, 369, 879, 369),
  },
  {
    name: 'Counterweight Hall', hint: 'Pass the first gate with Fire, then let Fire hold the second plate.',
    pools: [pool(241, 101, 'void'), pool(493, 91, 'fire'), pool(745, 82, 'water')],
    ledges: [ledge(124, 386, 67), ledge(173, 312, 68), ledge(425, 379, 70), ledge(585, 377, 73), ledge(830, 380, 92)],
    levers: [lever('a', 'water', 206, 312, true), lever('b', 'fire', 618, 377, true)],
    gates: [gate('a', 356, 423), gate('b', 688, 735)],
    gems: [gem('water', 298, 363), gem('fire', 533, 410), gem('water', 783, 413)],
    doors: exits(844, 380, 898, 380),
  },
  {
    name: 'The Split Crown', hint: 'Fire takes the high door. Water’s door is underneath its balcony.',
    pools: [pool(140, 105, 'fire'), pool(315, 110, 'void'), pool(524, 119, 'water'), pool(701, 99, 'void')],
    ledges: [ledge(250, 373, 65), ledge(432, 383, 74), ledge(492, 304, 69), ledge(651, 383, 76), ledge(741, 320, 76), ledge(814, 273, 106)],
    levers: [lever('a', 'fire', 282, 373), lever('b', 'water', 532, 304)],
    gates: [gate('a', 435), gate('b', 667)],
    gems: [gem('fire', 188, 410), gem('water', 585, 410), gem('fire', 778, 281)],
    doors: exits(880, 273, 882),
  },
  {
    name: 'Sunken Observatory', hint: 'Open the high latch, then trade places at the lower plate.',
    pools: [pool(196, 103, 'water'), pool(376, 117, 'void'), pool(654, 117, 'fire')],
    ledges: [ledge(119, 377, 68), ledge(182, 298, 64), ledge(255, 330, 83), ledge(500, 383, 70), ledge(570, 307, 70), ledge(784, 378, 127)],
    levers: [lever('a', 'water', 291, 330), lever('b', 'fire', 539, 383, true), lever('c', 'water', 815, 378)],
    gates: [gate('a', 349), gate('b', 637, 780), gate('c', 842)],
    gems: [gem('water', 253, 412), gem('fire', 435, 356), gem('fire', 713, 413), gem('water', 801, 337)],
    doors: exits(862, FLOOR, 903, 378),
  },
  {
    name: 'The Crucible', hint: 'Trade plate duty twice. Climb the last stair to Fire’s lever.',
    pools: [pool(155, 107, 'void'), pool(365, 99, 'fire'), pool(581, 110, 'water'), pool(770, 100, 'void')],
    ledges: [ledge(91, 384, 63), ledge(270, 381, 71), ledge(470, 382, 68), ledge(612, 374, 58), ledge(699, 375, 70), ledge(749, 300, 74), ledge(862, 365, 69)],
    levers: [lever('a', 'fire', 305, 381, true), lever('b', 'water', 505, 382, true), lever('c', 'fire', 794, 300)],
    gates: [gate('a', 350, 483, 382), gate('b', 550, 637, 374), gate('c', 838)],
    gems: [gem('fire', 415, 413), gem('water', 637, 413), gem('fire', 820, 259), gem('water', 209, 353)],
    doors: exits(878, 365, 922, 365),
  },
  {
    name: 'Heart of the Temple', hint: 'Reach the three seals in order. The final doors sit on separate tiers.',
    pools: [pool(180, 114, 'fire'), pool(410, 116, 'void'), pool(613, 112, 'water'), pool(791, 113, 'fire')],
    ledges: [ledge(119, 380, 66), ledge(177, 299, 87), ledge(296, 355, 80), ledge(536, 381, 67), ledge(585, 305, 75), ledge(681, 331, 77), ledge(751, 258, 89), ledge(862, 331, 63)],
    levers: [lever('a', 'fire', 222, 299, true), lever('b', 'water', 625, 305), lever('c', 'fire', 809, 258)],
    gates: [gate('a', 379, 399), gate('b', 668), gate('c', 844)],
    gems: [gem('fire', 236, 414), gem('water', 465, 352), gem('water', 674, 412), gem('fire', 898, 292)],
    doors: exits(904, 331, 930),
  },
];
