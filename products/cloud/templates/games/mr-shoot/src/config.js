export const FIELD = { width: 1280, height: 720, left: 54, right: 1226, top: 138, bottom: 606 };

export const PULSE = {
  speed: 1140, radius: 4, reach: 3180, maxBounces: 4, muzzle: 31, aimSpeed: 1.75,
};

export const PALETTE = {
  ink: '#10171f', cream: '#fcf0d6', brass: '#ffc477', copper: '#a75e36',
  mint: '#89f9db', teal: '#368d89', steel: '#22343f', danger: '#ff8476',
};

export const MODES = {
  guided: { label: 'Guided', guide: 1530 },
  precision: { label: 'Precision', guide: 430 },
};

// Target tuples are [x, y, required bounces]. Wall tuples are [x, y, width, height].
export const LEVELS = [
  {
    name: 'First Contact', shots: 3, start: [173, 394], angle: -0.22,
    hint: 'Clear both relay cores. One pulse can hit several.',
    targets: [[784, 262], [1004, 475]], walls: [[540, 380, 155, 36]],
  },
  {
    name: 'High Side', shots: 3, start: [165, 457], angle: -0.63,
    hint: 'Amber cores open after your pulse bounces.',
    targets: [[735, 257, 1], [1034, 462]], walls: [[486, 340, 184, 36]],
  },
  {
    name: 'Split Current', shots: 3, start: [173, 352], angle: 0.16,
    hint: 'Use the lower rail to get behind the central block.',
    targets: [[737, 235], [869, 464, 1], [1050, 484]], walls: [[455, 294, 242, 108], [788, 318, 174, 35]],
  },
  {
    name: 'Long Return', shots: 3, start: [185, 418], angle: -0.34,
    hint: 'The far rail can send your pulse back through the cores.',
    targets: [[735, 275, 1], [978, 230], [1006, 494, 1]], walls: [[503, 319, 184, 45], [801, 387, 310, 34]],
  },
  {
    name: 'Switchback', shots: 4, start: [163, 407], angle: 0.38,
    hint: 'Bank off the short plates or use the outside rails.',
    targets: [[425, 513], [694, 239, 1], [894, 377], [1127, 514, 1]],
    walls: [[375, 276, 70, 154], [606, 362, 110, 34], [947, 279, 52, 166]],
  },
  {
    name: 'Double Tap', shots: 3, start: [178, 376], angle: -0.59,
    hint: 'The rose core opens after two bounces.',
    targets: [[767, 429, 2], [935, 250, 1], [1092, 524]], walls: [[525, 295, 44, 166], [827, 311, 236, 34]],
  },
  {
    name: 'Dead Letter', shots: 4, start: [168, 478], angle: -0.54,
    hint: 'Find a route around the staggered plates.',
    targets: [[529, 225], [836, 481, 1], [987, 368, 2], [1147, 224, 1]],
    walls: [[369, 349, 166, 44], [642, 233, 49, 184], [834, 324, 75, 44], [1031, 429, 114, 37]],
  },
  {
    name: 'Narrow Window', shots: 4, start: [168, 367], angle: -0.26,
    hint: 'Small changes in aim open routes through the gaps.',
    targets: [[525, 470, 1], [744, 262, 2], [975, 490, 1], [1137, 249]],
    walls: [[365, 241, 47, 83], [365, 408, 47, 89], [610, 327, 299, 53], [1003, 301, 48, 131]],
  },
  {
    name: 'Cross Traffic', shots: 4, start: [164, 421], angle: 0.54,
    hint: 'Line up multiple cores with the same pulse.',
    targets: [[497, 242, 1], [651, 488, 1], [840, 367, 2], [1040, 235], [1128, 479, 1]],
    walls: [[349, 271, 57, 119], [542, 308, 166, 34], [925, 445, 57, 94], [1020, 313, 151, 37]],
  },
  {
    name: 'Final Relay', shots: 5, start: [172, 420], angle: -0.48,
    hint: 'Chain your rebounds and clear the last five cores.',
    targets: [[427, 238, 1], [684, 438, 2], [874, 225, 1], [1033, 531, 2], [1141, 298, 1]],
    walls: [[329, 348, 225, 46], [592, 262, 55, 94], [760, 329, 54, 156], [918, 302, 150, 38], [1063, 403, 60, 60]],
  },
];
