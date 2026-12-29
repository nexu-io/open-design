// Coordinates are row-major cell indices. Each route lists carton to kitten.
export const LEVELS = [
  { name: 'First Pour', size: 4, routes: [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11], [12, 13, 14, 15]] },
  { name: 'Flower Lane', size: 4, routes: [[5, 6, 7, 3, 2], [1, 0, 4, 8, 12, 13], [9, 10, 14, 15, 11]] },
  { name: 'Honey Hill', size: 5, routes: [[12, 11, 10, 5, 0, 1], [6, 7, 2, 3, 4, 9, 8], [13, 14, 19, 24, 23, 18, 17], [22, 21, 20, 15, 16]] },
  { name: 'Sage Garden', size: 5, routes: [[6, 7, 8, 3], [4, 9, 14, 19], [24, 23, 22], [21, 20, 15, 16, 17, 18], [13, 12, 11, 10, 5, 0, 1, 2]] },
  { name: 'Brook Bend', size: 5, routes: [[18, 13, 12, 17, 16, 21], [20, 15, 10, 11, 6, 5, 0, 1, 2, 7], [8, 3, 4, 9, 14, 19, 24, 23, 22]] },
  { name: 'Clover Ridge', size: 6, routes: [[10, 11, 5, 4, 3, 2, 1, 0, 6], [12, 18, 19, 25, 24, 30, 31, 32, 26], [20, 21, 27, 33, 34, 35, 29], [28, 22, 23, 17, 16, 15], [14, 13, 7, 8, 9]] },
  { name: 'Fern Hollow', size: 6, routes: [[8, 2, 3, 9, 15], [14, 20, 21, 22, 16, 10, 4, 5], [11, 17, 23, 29, 28, 27, 26], [25, 19, 13, 7], [1, 0, 6, 12, 18], [24, 30, 31, 32, 33, 34, 35]] },
  { name: 'Orchard Loop', size: 6, routes: [[23, 17, 11, 5, 4, 3, 2], [8, 9, 10, 16, 22, 28, 29, 35, 34, 33, 27, 26], [32, 31, 30, 24, 25, 19, 20], [21, 15, 14, 13, 7, 1, 0, 6, 12, 18]] },
  { name: 'Sunset Track', size: 7, routes: [[36, 29, 30, 31, 32], [25, 26, 33, 40, 39, 38], [12, 13, 6, 5, 4, 3, 2], [23, 22, 21, 28, 35, 42, 43], [37, 44, 45, 46, 47, 48, 41], [1, 0, 7, 14, 15, 16, 17, 24], [34, 27, 20, 19, 18, 11, 10, 9, 8]] },
  { name: 'Home Stretch', size: 7, routes: [[26, 33, 34, 41, 48], [17, 24, 23, 30, 29, 22], [47, 40, 39, 46, 45, 44, 37], [36, 43, 42, 35, 28, 21, 14], [12, 11, 10, 9, 8, 15, 16], [38, 31, 32, 25, 18, 19, 20, 27], [7, 0, 1, 2, 3, 4, 5, 6, 13]] },
];

// Pair marks distinguish routes even when hue is hard to tell apart.
export const PALETTES = [
  { light: '#ffe1b8', mid: '#ec9564', dark: '#a44b31', mark: 'drop' },
  { light: '#d7efff', mid: '#75b5de', dark: '#346b9c', mark: 'diamond' },
  { light: '#e0f5be', mid: '#a7c970', dark: '#4c773d', mark: 'leaf' },
  { light: '#fbdef5', mid: '#d99fce', dark: '#945981', mark: 'heart' },
  { light: '#fff0ae', mid: '#e5bf55', dark: '#917021', mark: 'sun' },
  { light: '#e4dbff', mid: '#aa9cdd', dark: '#6c559b', mark: 'moon' },
  { light: '#cef8ec', mid: '#6fc6b6', dark: '#287d73', mark: 'flower' },
];

export const VIEW = { width: 390, height: 800 };
export const BOARD = { x: 32, y: 226, size: 326 };
export const TUNING = {
  maxDelta: 0.05,
  pointsPerDelivery: 100,
  clearBonusPerTile: 10,
  hintSeconds: 4,
  undoLimit: 35,
};
