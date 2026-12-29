export const FIELD = Object.freeze({
  width: 396,
  height: 704,
  left: 23,
  right: 373,
  ceiling: 101,
  drain: 705,
  launchX: 198,
  launchY: 603,
  radius: 7,
  speed: 485,
  step: 1 / 120,
  shotLimit: 5.6,
  maxBalls: 12,
});

export const PALETTES = {
  pink: ['#ffe1f5', '#ff70be', '#c5237a', '#541849'],
  cyan: ['#dcffff', '#6ff8f1', '#0aa5b0', '#12425d'],
  violet: ['#f0e4ff', '#b493ff', '#694bd4', '#372763'],
  gold: ['#fff8c9', '#ffcf75', '#da863a', '#64452e'],
};

// Target tuples are [shape, x, y, size, color, hits, rotationRadians].
export const LEVELS = [
  { name: 'First Light', balls: 6, rings: [[198, 253]], targets: [
    ['disc', 198, 373, 32, 'pink'], ['diamond', 99, 302, 26, 'cyan'],
    ['diamond', 297, 302, 26, 'cyan'], ['hex', 198, 166, 32, 'violet'],
    ['triangle', 103, 210, 23, 'gold', 1, -.3], ['triangle', 293, 210, 23, 'gold', 1, .3],
  ] },
  { name: 'Twin Rails', balls: 6, rings: [[198, 334]], targets: [
    ['triangle', 103, 405, 30, 'cyan', 1, -.5], ['triangle', 293, 405, 30, 'pink', 1, .5],
    ['diamond', 115, 292, 29, 'violet', 2], ['diamond', 281, 292, 29, 'violet', 2],
    ['disc', 198, 235, 29, 'gold'], ['hex', 104, 160, 26, 'pink'], ['hex', 292, 160, 26, 'cyan'],
  ] },
  { name: 'Sugar Circuit', balls: 7, rings: [[92, 348], [305, 235]], targets: [
    ['disc', 195, 444, 30, 'gold', 2], ['triangle', 283, 380, 34, 'pink', 1, .65],
    ['hex', 175, 326, 30, 'cyan', 2], ['diamond', 103, 253, 31, 'violet'],
    ['diamond', 239, 243, 30, 'violet'], ['disc', 163, 159, 29, 'pink'], ['disc', 292, 156, 25, 'cyan'],
  ] },
  { name: 'Sidewinder', balls: 7, rings: [[71, 303], [325, 302]], targets: [
    ['triangle', 149, 454, 33, 'pink', 2, -.6], ['triangle', 250, 397, 32, 'cyan', 2, .6],
    ['diamond', 153, 338, 29, 'gold', 2], ['diamond', 243, 278, 29, 'gold', 2],
    ['disc', 94, 209, 26, 'violet'], ['disc', 297, 207, 26, 'violet'], ['hex', 198, 160, 28, 'pink'],
  ] },
  { name: 'Prism Stack', balls: 8, rings: [[198, 382], [198, 208]], targets: [
    ['diamond', 115, 443, 34, 'violet', 2], ['diamond', 281, 443, 34, 'pink', 2],
    ['triangle', 197, 318, 37, 'cyan', 2, Math.PI], ['hex', 101, 273, 28, 'gold', 2],
    ['hex', 295, 273, 28, 'gold', 2], ['disc', 117, 164, 26, 'cyan'], ['disc', 279, 164, 26, 'violet'],
  ] },
  { name: 'Neon Orbit', balls: 8, rings: [[198, 420], [198, 166]], targets: [
    ['disc', 101, 394, 28, 'pink', 2], ['disc', 295, 395, 28, 'cyan', 2],
    ['triangle', 99, 286, 30, 'gold', 2, -1], ['triangle', 297, 286, 30, 'gold', 2, 1],
    ['hex', 198, 307, 36, 'violet', 3], ['diamond', 102, 173, 28, 'cyan'], ['diamond', 294, 172, 28, 'pink'],
  ] },
  { name: 'Ricochet Club', balls: 9, rings: [[198, 475], [198, 220]], targets: [
    ['triangle', 103, 438, 36, 'violet', 2, -.6], ['triangle', 293, 438, 36, 'violet', 2, .6],
    ['disc', 198, 389, 32, 'pink', 3], ['diamond', 100, 314, 28, 'cyan', 2],
    ['diamond', 296, 314, 28, 'cyan', 2], ['hex', 113, 215, 31, 'gold', 2],
    ['hex', 283, 215, 31, 'gold', 2], ['disc', 198, 150, 26, 'pink'],
  ] },
  { name: 'After Hours', balls: 9, rings: [[91, 396], [306, 315]], targets: [
    ['hex', 259, 457, 35, 'gold', 3], ['diamond', 159, 389, 32, 'pink', 2],
    ['disc', 224, 322, 27, 'cyan', 2], ['triangle', 103, 303, 34, 'violet', 2, -.45],
    ['hex', 294, 226, 32, 'pink', 3], ['diamond', 169, 218, 33, 'gold', 2],
    ['disc', 91, 160, 26, 'cyan'], ['triangle', 220, 146, 28, 'violet', 2, .5],
  ] },
  { name: 'Hyperloop', balls: 10, rings: [[198, 423], [198, 267]], targets: [
    ['diamond', 92, 471, 33, 'cyan', 2], ['diamond', 304, 471, 33, 'pink', 2],
    ['hex', 120, 359, 37, 'violet', 3], ['hex', 276, 359, 37, 'violet', 3],
    ['triangle', 101, 253, 32, 'gold', 2, -.8], ['triangle', 295, 253, 32, 'gold', 2, .8],
    ['disc', 107, 158, 27, 'pink', 2], ['disc', 289, 158, 27, 'cyan', 2],
    ['diamond', 198, 173, 31, 'gold', 3],
  ] },
  { name: 'Midnight Pop', balls: 10, rings: [[95, 339], [301, 339], [198, 242]], targets: [
    ['disc', 198, 463, 32, 'pink', 3], ['triangle', 103, 430, 34, 'cyan', 2, -1],
    ['triangle', 293, 430, 34, 'cyan', 2, 1], ['hex', 198, 345, 38, 'violet', 3],
    ['diamond', 105, 257, 31, 'gold', 3], ['diamond', 291, 257, 31, 'gold', 3],
    ['hex', 102, 157, 29, 'violet', 2], ['hex', 294, 157, 29, 'violet', 2],
    ['disc', 198, 150, 29, 'pink', 3],
  ] },
];
