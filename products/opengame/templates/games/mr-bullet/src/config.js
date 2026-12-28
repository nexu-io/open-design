export const WORLD = { width: 1280, height: 720 };
export const BOARD = { left: 68, right: 1212, top: 146, bottom: 610 };
export const ORB = { radius: 7, speed: 1050, range: 3170, banks: 4 };
export const CELL_RADIUS = 23;
export const PALETTE = {
  amber: '#ffbb69',
  ivory: '#fff0d0',
  steel: '#6accc8',
  cyan: '#73ffe2',
  rose: '#f68c7d',
};

// Cells are [x, y, minimum banks]. Blocks are [x, y, width, height, reflective?].
// Solutions are aim points in world coordinates, one per launch.
export const LEVELS = [
  { name: 'First light', orbs: 3, origin: [180, 378], cells: [[966, 378, 0]], blocks: [],
    hint: 'Tap a cell, or drag to aim and release.',
    solution: [[966, 378]] },
  { name: 'Split circuit', orbs: 3, origin: [178, 378], cells: [[744, 251, 0], [1005, 491, 0]],
    blocks: [[494, 324, 94, 68]],
    hint: 'Charge both cells. The dark block absorbs orbs.',
    solution: [[744, 251], [1005, 491]] },
  { name: 'High line', orbs: 4, origin: [166, 380], cells: [[1000, 378, 1]],
    blocks: [[528, 303, 140, 188]],
    hint: 'The ring needs one bank. Try the upper rail.',
    solution: [[580, 153]] },
  { name: 'Opposite ends', orbs: 4, origin: [175, 378], cells: [[886, 293, 1], [1040, 461, 1]],
    blocks: [[535, 320, 104, 116], [779, 351, 93, 61]],
    hint: 'Use the upper and lower rails to reach both cells.',
    solution: [[606, 153], [704, 603]] },
  { name: 'Chain reaction', orbs: 3, origin: [171, 395], cells: [[581, 344, 0], [937, 299, 0], [1107, 278, 0]],
    blocks: [[464, 432, 210, 45], [782, 172, 59, 82], [910, 415, 139, 56]],
    hint: 'An orb passes through charged cells. Line up a combo.',
    solution: [[1107, 278]] },
  { name: 'Mirror return', orbs: 4, origin: [184, 407], cells: [[472, 237, 1], [1030, 507, 0]],
    blocks: [[869, 189, 36, 170, true], [617, 350, 68, 65]],
    hint: 'Teal bumpers reflect orbs just like the outer rails.',
    solution: [[862, 300], [1030, 507]] },
  { name: 'Cross current', orbs: 4, origin: [202, 377], cells: [[679, 460, 1], [972, 271, 1], [1118, 566, 0]],
    blocks: [[464, 288, 75, 130], [759, 338, 51, 70], [902, 405, 34, 56, true]],
    hint: 'Use both rails, then follow the open lane.',
    solution: [[496, 603], [707, 153], [1118, 566]] },
  { name: 'The aperture', orbs: 4, origin: [168, 374], cells: [[737, 277, 0], [1074, 252, 0], [1007, 510, 1]],
    blocks: [[443, 163, 46, 125], [443, 363, 46, 135], [637, 375, 55, 126], [851, 358, 51, 62, true]],
    hint: 'Thread the upper gap, then use the bottom rail.',
    solution: [[1074, 252], [567, 603]] },
  { name: 'Double bank', orbs: 5, origin: [198, 380], cells: [[1168, 521, 2], [991, 311, 0]],
    blocks: [[561, 405, 61, 70], [797, 172, 64, 90], [870, 502, 47, 90]],
    hint: 'Two rings need two banks. Start with the upper rail.',
    solution: [[488, 153], [991, 311]] },
  { name: 'Prism vault', orbs: 5, origin: [185, 369], cells: [[682, 476, 1], [1034, 365, 2], [1034, 202, 0]],
    blocks: [[426, 355, 108, 74], [704, 394, 53, 63, true], [851, 262, 49, 68], [966, 525, 133, 41]],
    hint: 'Read the rings. The vault needs three different paths.',
    solution: [[501, 603], [388, 153], [1034, 202]] },
];
