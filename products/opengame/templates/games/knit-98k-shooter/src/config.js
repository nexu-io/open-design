export const WIDTH = 390;
export const HEIGHT = 693;
export const GRID = { x: 35, y: 298, step: 81, size: 76, columns: 4, rows: 3 };
export const COLORS = {
  ink: '#151719', cream: '#fff3d9', muted: '#c8bba8', lime: '#def68f',
  coral: '#ff8861', gold: '#ffce80', dark: '#101419',
};
export const YARNS = [
  ['#ffe7ad', '#edaa58', '#973f30'],
  ['#ffcaad', '#f37854', '#9c333d'],
  ['#f0ffb2', '#a5c765', '#48633d'],
  ['#d9f0fe', '#7baed4', '#48477f'],
  ['#f7c9fc', '#b982cc', '#643d77'],
];
export const PARTS = ['Yarn', 'Cord', 'Braid', 'Weave', 'Masterpiece'];

const target = (x, y, radius, drift = 0, speed = 1, layers = 1, swing = 0) =>
  ({ x, y, radius, drift, speed, layers, swing });

export const LEVELS = [
  { name: 'First Stitch', tool: 'Pocket Slingshot', recipe: [2], reserve: 4, shots: 4,
    board: [1], targets: [target(112, 336, 38), target(271, 400, 35), target(195, 263, 36)] },
  { name: 'Loose Ends', tool: 'Button Popper', recipe: [2, 2], reserve: 4, shots: 5,
    board: [2, 0, 1], targets: [target(86, 340, 33), target(196, 264, 31), target(299, 411, 34), target(201, 468, 29)] },
  { name: 'Warp Speed', tool: 'Wool Whistler', recipe: [3], reserve: 4, shots: 5,
    board: [2, 1], targets: [target(103, 281, 30, 34), target(266, 351, 29, 40), target(128, 448, 29), target(309, 474, 27)] },
  { name: 'Double Stitch', tool: 'Pom-Pom Piper', recipe: [3, 2], reserve: 5, shots: 6,
    board: [2, 0, 1, 0, 1, 0, 1], targets: [target(107, 293, 30, 40), target(279, 296, 28), target(198, 386, 37, 32, 1.2, 2), target(260, 482, 27)] },
  { name: 'Tangled Lines', tool: 'Patchwork Popper', recipe: [3, 3], reserve: 6, shots: 6,
    board: [2, 2, 0, 1, 0, 1, 1], targets: [target(109, 270, 29, 45, 1.4), target(274, 291, 26, 23, 1.5, 1, 20), target(141, 406, 29, 55), target(280, 460, 27, 41)] },
  { name: 'Heavy Knit', tool: 'Velvet Scatter', recipe: [4, 2], reserve: 6, shots: 7,
    board: [2, 1, 2, 1, 0, 2, 0, 1], targets: [target(96, 278, 26, 26), target(277, 268, 25, 31), target(190, 370, 32, 47, 1.4, 2), target(105, 469, 29), target(291, 471, 26)] },
  { name: 'Cross Thread', tool: 'Bobbin Blitzer', recipe: [4, 3], reserve: 8, shots: 7,
    board: [3, 2, 0, 0, 0, 1, 0, 2, 1, 0, 1], targets: [target(104, 278, 26, 41, 1.5, 1, 23), target(273, 278, 29, 43, 1, 2), target(176, 371, 26, 60, 1.8), target(99, 474, 25, 32), target(286, 474, 24, 42)] },
  { name: 'Night Loom', tool: 'Moonlight Needle', recipe: [4, 4], reserve: 9, shots: 8,
    board: [4, 2, 0, 1, 1, 0, 0, 1, 0, 1], targets: [target(89, 270, 26, 34, 1.8, 2), target(265, 276, 24, 58, 1.5), target(187, 368, 25, 83, 2, 1, 20), target(99, 474, 27, 36, 1.4, 2), target(281, 474, 23, 52)] },
  { name: 'Fine Gauge', tool: 'Merino Longshot', recipe: [5, 2], reserve: 10, shots: 8,
    board: [4, 3, 0, 2, 1, 0, 0, 0, 0, 1, 0, 1], targets: [target(93, 269, 24, 39, 1.8), target(291, 270, 24, 40, 2, 2), target(195, 348, 24, 66, 2.3), target(112, 443, 25, 49, 1.4, 2, 25), target(288, 472, 23, 47, 1.8)] },
  { name: 'The Final Stitch', tool: 'Quilted 98K', recipe: [5, 3, 2], reserve: 7, shots: 9,
    board: [4, 2, 0, 0, 3, 0, 1, 0, 0, 0, 0, 2], targets: [target(95, 260, 25, 42, 2.1, 2), target(286, 270, 23, 48, 2.2, 1, 17), target(176, 338, 24, 71, 2.4, 2), target(107, 422, 22, 58, 2.5), target(286, 439, 24, 50, 2, 2, 16), target(201, 508, 21, 81, 2.6)] },
];
