export const VIEW = { width: 1280, height: 720 };

export const RULES = {
  gravity: 2050,
  jump: 670,
  airJump: 610,
  bounce: 880,
  dashDuration: 0.34,
  dashCooldown: 1.25,
  dashBonus: 305,
  coyoteTime: 0.09,
  jumpBuffer: 0.12,
  health: 3,
  playerRadius: 20,
};

export const PALETTES = {
  garden: { sky: '#89bc73', haze: '#e6efac', far: '#3c7448', near: '#0c3028', leaf: '#9edc53', vein: '#e2f58c', bark: '#305531', glow: '#ffe39a' },
  bloom: { sky: '#be8dae', haze: '#ffe3ae', far: '#69637c', near: '#312235', leaf: '#e59ba6', vein: '#ffe4ab', bark: '#633854', glow: '#ffc69b' },
  fern: { sky: '#5bb4a1', haze: '#c2eed0', far: '#316c6c', near: '#102e39', leaf: '#61c7a1', vein: '#c8f990', bark: '#26565b', glow: '#b7fff0' },
  amber: { sky: '#bb8957', haze: '#ffe0a6', far: '#815b53', near: '#382627', leaf: '#f1ad50', vein: '#ffe498', bark: '#73442e', glow: '#ffdd92' },
  dusk: { sky: '#7587ac', haze: '#d5d2fa', far: '#4d517f', near: '#232443', leaf: '#a49aea', vein: '#eee0ff', bark: '#473c6a', glow: '#d8beff' },
};

// Each row defines [gap before, length, surface height, features].
// Features are [offset, kind, optional height above the surface].
export const STAGES = [
  { name: 'Dewdrop Run', area: 'The garden', theme: 'garden', speed: 273, rows: [
    [0, 580, 548, [[360, 'trail']]], [124, 420, 530, [[275, 'spring']]], [154, 390, 462, [[95, 'trail', 88]]], [131, 460, 535, [[255, 'crawler']]], [140, 525, 515, [[140, 'trail']]],
  ] },
  { name: 'Petal Hops', area: 'The garden', theme: 'bloom', speed: 285, rows: [
    [0, 490, 550, [[285, 'trail']]], [115, 340, 484, [[130, 'trail']]], [154, 340, 438, [[175, 'crawler']]], [129, 330, 516, [[196, 'spring']]], [170, 350, 458, [[136, 'trail', 96]]], [140, 470, 535, []],
  ] },
  { name: 'Fern Hollow', area: 'The understory', theme: 'fern', speed: 297, rows: [
    [0, 500, 550, [[320, 'crawler']]], [153, 330, 580, [[140, 'trail']]], [168, 340, 510, [[170, 'spring']]], [184, 330, 434, [[105, 'trail', 92]]], [150, 395, 507, [[240, 'wasp', 87]]], [180, 490, 535, [[140, 'trail']]],
  ] },
  { name: 'Bramble Bend', area: 'The understory', theme: 'garden', speed: 307, rows: [
    [0, 520, 530, [[295, 'wasp', 88]]], [172, 360, 492, [[120, 'trail']]], [191, 350, 560, [[180, 'crawler']]], [148, 308, 482, [[165, 'spring']]], [210, 335, 392, [[100, 'trail', 84]]], [153, 280, 470, [[150, 'crawler']]], [168, 430, 522, []],
  ] },
  { name: 'Honeywood', area: 'The canopy', theme: 'amber', speed: 320, rows: [
    [0, 530, 560, [[305, 'trail']]], [175, 340, 493, [[185, 'crawler']]], [219, 347, 437, [[170, 'wasp', 90]]], [155, 330, 505, [[190, 'spring']]], [248, 316, 413, [[116, 'trail', 84]]], [163, 340, 487, [[206, 'crawler']]], [199, 500, 530, [[140, 'trail']]],
  ] },
  { name: 'Orchid Overlook', area: 'The canopy', theme: 'bloom', speed: 333, rows: [
    [0, 490, 545, [[295, 'crawler']]], [193, 315, 474, [[150, 'trail']]], [203, 310, 414, [[155, 'wasp', 80]]], [177, 303, 495, [[185, 'spring']]], [259, 321, 393, [[115, 'trail', 96]]], [195, 310, 470, [[155, 'wasp', 76]]], [205, 300, 536, [[160, 'crawler']]], [188, 470, 505, []],
  ] },
  { name: 'Lichen Ladder', area: 'The canopy', theme: 'fern', speed: 345, rows: [
    [0, 510, 560, [[325, 'wasp', 78]]], [212, 305, 488, [[140, 'crawler']]], [231, 285, 413, [[145, 'trail']]], [216, 305, 353, [[155, 'wasp', 82]]], [165, 305, 458, [[144, 'spring']]], [276, 295, 377, [[100, 'trail', 93]]], [194, 310, 443, [[164, 'crawler']]], [211, 500, 510, []],
  ] },
  { name: 'Firefly Crossing', area: 'The last light', theme: 'dusk', speed: 355, rows: [
    [0, 475, 546, [[280, 'crawler']]], [215, 320, 462, [[133, 'wasp', 76]]], [229, 283, 535, [[161, 'spring']]], [285, 294, 412, [[97, 'trail', 109]]], [184, 280, 482, [[135, 'crawler']]], [247, 286, 424, [[138, 'wasp', 83]]], [229, 284, 517, [[140, 'trail']]], [244, 486, 482, [[142, 'trail']]],
  ] },
  { name: 'Copper Crown', area: 'The last light', theme: 'amber', speed: 366, rows: [
    [0, 489, 559, [[290, 'trail']]], [223, 310, 483, [[145, 'crawler']]], [257, 289, 416, [[137, 'wasp', 86]]], [223, 275, 502, [[154, 'spring']]], [324, 268, 391, [[94, 'trail', 96]]], [206, 277, 457, [[144, 'crawler']]], [258, 288, 402, [[157, 'wasp', 76]]], [256, 281, 485, [[126, 'crawler']]], [231, 490, 518, []],
  ] },
  { name: 'Moonleaf Summit', area: 'The last light', theme: 'dusk', speed: 378, rows: [
    [0, 473, 555, [[296, 'wasp', 80]]], [247, 286, 488, [[140, 'crawler']]], [282, 284, 420, [[143, 'trail']]], [237, 266, 505, [[147, 'spring']]], [338, 268, 385, [[97, 'trail', 110]]], [230, 267, 466, [[125, 'wasp', 79]]], [274, 258, 402, [[134, 'crawler']]], [266, 260, 461, [[135, 'wasp', 75]]], [282, 510, 510, [[170, 'trail']]],
  ] },
];
