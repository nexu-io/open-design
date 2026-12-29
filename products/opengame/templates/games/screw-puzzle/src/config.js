export const WIDTH = 390;
export const HEIGHT = WIDTH * 16 / 9;
export const BUFFER_SIZE = 5;
export const BOX_SIZE = 3;
export const BOLT_RADIUS = 11;
export const COLORS = {
  red:    { label: 'Red',    ink: '#792735', base: '#cf4853', light: '#ffb3a7', glass: '#ff667e' },
  blue:   { label: 'Blue',   ink: '#174c86', base: '#347eca', light: '#a9e6ff', glass: '#49baf1' },
  yellow: { label: 'Yellow', ink: '#754313', base: '#d89524', light: '#fff1a2', glass: '#ffcb54' },
  green:  { label: 'Green',  ink: '#245e4b', base: '#439771', light: '#b9f4c4', glass: '#7cddb0' },
  purple: { label: 'Purple', ink: '#573579', base: '#9160bd', light: '#edd1ff', glass: '#c699ed' },
};

export const BOX_X = [28, 203];
export const BOX_Y = 75;
export const BOX_WIDTH = 159;
export const BOX_HEIGHT = 65;
export const boxSlot = (column, slot) => ({ x: BOX_X[column] + 39 + slot * 40, y: BOX_Y + 43 });
export const bufferSlot = (slot) => ({ x: 85 + slot * 44, y: 203 });

const R = 'red', B = 'blue', Y = 'yellow', G = 'green', P = 'purple';

// Plates are listed from the pegboard outward. Pins and cut corners use local coordinates.
function plate(x, y, angle, width, height, tint, layout = 'bar') {
  const w = width / 2;
  const h = height / 2;
  const corner = Math.min(17, h * 0.55);
  const outline = [
    [-w + corner, -h], [w - corner, -h], [w, -h + corner], [w, h - corner],
    [w - corner, h], [-w + corner, h], [-w, h - corner], [-w, -h + corner],
  ];
  const pins = layout === 'triangle'
    ? [[-w + 24, h * 0.35], [0, -h * 0.48], [w - 24, h * 0.35]]
    : layout === 'zigzag'
      ? [[-w + 24, -h * 0.24], [0, h * 0.32], [w - 24, -h * 0.24]]
      : [[-w + 24, 0], [0, 0], [w - 24, 0]];
  return { x, y, angle: angle * Math.PI / 180, width, height, tint, outline, pins };
}

// Each three consecutive moves in a solution pack the corresponding box.
// A pin ID is its plate index multiplied by three plus its pin index, starting at zero.
function stage(name, boxes, plates, solution) {
  const colors = [];
  solution.forEach((id, index) => { colors[id] = boxes[Math.floor(index / BOX_SIZE)]; });
  return { name, boxes, plates, solution, colors };
}

export const STAGES = [
  stage('First Shift', [B, R, Y], [
    plate(194, 449, -14, 260, 87, B, 'triangle'),
    plate(178, 391, 19, 235, 72, Y, 'zigzag'),
    plate(204, 363, -22, 228, 67, R),
  ], [6, 7, 8, 3, 5, 4, 0, 2, 1]),
  stage('Cross Cut', [G, P, B, Y], [
    plate(194, 443, 20, 282, 80, G),
    plate(196, 413, -45, 270, 73, B),
    plate(179, 403, 24, 271, 66, P, 'zigzag'),
    plate(200, 365, -17, 203, 65, Y),
  ], [2, 10, 0, 3, 7, 9, 8, 11, 5, 6, 4, 1]),
  stage('Double Deck', [R, B, P, Y, G], [
    plate(195, 378, 0, 288, 83, P, 'zigzag'),
    plate(193, 469, -4, 274, 81, G, 'triangle'),
    plate(121, 419, 72, 240, 61, R),
    plate(258, 419, -68, 240, 63, B),
    plate(196, 420, -10, 236, 72, Y),
  ], [3, 14, 5, 8, 9, 6, 0, 13, 10, 1, 11, 12, 4, 7, 2]),
  stage('Pinwheel', [P, R, G, B, Y, P], [
    plate(193, 420, 71, 296, 78, P),
    plate(193, 429, -65, 292, 75, B, 'zigzag'),
    plate(194, 431, -5, 304, 69, G),
    plate(191, 401, 27, 262, 69, R),
    plate(197, 456, -25, 250, 66, Y, 'zigzag'),
    plate(199, 404, 92, 185, 66, P),
  ], [5, 15, 6, 0, 12, 17, 9, 3, 16, 2, 13, 10, 14, 11, 8, 7, 4, 1]),
  stage('Wide Load', [Y, G, R, P, B, G], [
    plate(193, 449, 3, 310, 84, Y, 'triangle'),
    plate(119, 429, 77, 234, 69, G),
    plate(270, 435, -73, 228, 69, R),
    plate(196, 393, 28, 278, 71, B),
    plate(197, 449, -34, 267, 73, P),
    plate(193, 415, 9, 192, 66, Y, 'zigzag'),
  ], [12, 17, 11, 15, 9, 16, 14, 2, 4, 13, 0, 8, 6, 10, 7, 1, 5, 3]),
  stage('Switchback', [G, P, Y, B, R, B, Y], [
    plate(196, 423, -5, 308, 77, R),
    plate(130, 412, 58, 250, 68, B),
    plate(252, 414, -57, 245, 67, P),
    plate(193, 363, 18, 272, 68, Y),
    plate(192, 459, -17, 266, 65, G),
    plate(194, 410, 15, 168, 71, P, 'triangle'),
    plate(194, 407, -81, 192, 58, B),
  ], [18, 15, 17, 8, 0, 19, 12, 2, 9, 20, 10, 3, 16, 13, 14, 11, 6, 4, 7, 1, 5]),
  stage('Overtime', [R, P, B, G, Y, R, G], [
    plate(194, 421, 88, 295, 77, Y),
    plate(190, 429, 19, 293, 71, G, 'zigzag'),
    plate(194, 421, -23, 291, 71, R),
    plate(137, 397, 54, 229, 69, P),
    plate(250, 429, -56, 239, 66, B, 'triangle'),
    plate(190, 448, 12, 224, 69, P),
    plate(194, 389, -7, 237, 66, R, 'zigzag'),
  ], [2, 0, 19, 12, 16, 9, 5, 17, 6, 18, 15, 20, 10, 13, 14, 8, 11, 3, 7, 4, 1]),
  stage('Lattice', [B, Y, G, R, P, R, B, G], [
    plate(195, 467, -5, 302, 75, B),
    plate(195, 366, 5, 302, 75, P),
    plate(116, 419, 74, 241, 64, G),
    plate(274, 419, -74, 241, 64, R),
    plate(192, 428, 31, 274, 69, Y),
    plate(197, 428, -31, 274, 69, B),
    plate(193, 392, 3, 211, 66, P, 'zigzag'),
    plate(193, 454, -7, 211, 66, G, 'zigzag'),
  ], [21, 14, 18, 6, 8, 20, 3, 2, 9, 17, 11, 22, 15, 23, 19, 12, 16, 10, 13, 4, 7, 5, 0, 1]),
  stage('Heavy Acrylic', [P, G, R, Y, B, P, G, R], [
    plate(195, 421, 82, 305, 87, P),
    plate(195, 421, -53, 303, 80, R),
    plate(195, 415, 29, 304, 74, Y),
    plate(119, 417, 76, 224, 63, G),
    plate(269, 420, -76, 229, 63, B),
    plate(196, 450, 5, 258, 72, R, 'zigzag'),
    plate(196, 400, -9, 251, 67, P),
    plate(196, 412, 50, 176, 64, Y, 'triangle'),
  ], [9, 23, 2, 18, 21, 12, 17, 20, 0, 14, 16, 22, 8, 5, 19, 7, 13, 4, 1, 15, 10, 11, 6, 3]),
  stage('Final Assembly', [Y, B, P, G, R, P, Y, R, B], [
    plate(194, 426, 84, 302, 79, G),
    plate(192, 426, 49, 306, 75, R),
    plate(196, 426, -49, 306, 75, B),
    plate(194, 423, -3, 308, 71, Y),
    plate(127, 426, 70, 233, 64, P, 'zigzag'),
    plate(259, 426, -70, 233, 64, G, 'zigzag'),
    plate(195, 380, 13, 258, 65, B),
    plate(195, 462, -13, 258, 65, R),
    plate(195, 419, -4, 187, 75, P, 'triangle'),
  ], [15, 14, 9, 23, 24, 6, 18, 2, 22, 21, 20, 5, 17, 0, 11, 26, 25, 13, 19, 16, 12, 10, 3, 8, 7, 4, 1]),
];
