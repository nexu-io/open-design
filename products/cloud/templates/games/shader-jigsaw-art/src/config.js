export const VIEW = { width: 420, height: 420 * 16 / 9 };
export const BOARD = { x: 46, y: 166, width: 328, height: 292 };
export const TRAY = { x: 32, y: 517, width: 356, height: 157, gap: 7 };

export const RULES = {
  maxDelta: 1 / 30,
  comboSeconds: 12,
  piecePoints: 100,
  comboPoints: 25,
  clearPoints: 300,
  edgeDepth: 0.22,
};

// Each entry sets an original painting's composition, ink palette and puzzle cut.
export const LEVELS = [
  { name: 'First Light', cols: 2, rows: 2, seed: 31, scene: 'ridge', sky: '#17285c', horizon: '#b15382', light: '#ffdc9e', shade: '#502861', ink: '#101f45', orb: [.63, .34, .19], flow: -.3, snap: .34 },
  { name: 'Verdant Veil', cols: 3, rows: 2, seed: 92, scene: 'forest', sky: '#09273e', horizon: '#215f6d', light: '#c7ffd1', shade: '#1b6870', ink: '#102b3f', orb: [.34, .29, .12], flow: .6, snap: .32 },
  { name: 'Saffron Dunes', cols: 3, rows: 3, seed: 126, scene: 'dunes', sky: '#351d4d', horizon: '#de7260', light: '#ffe0a2', shade: '#b3444b', ink: '#432041', orb: [.68, .37, .17], flow: -.65, snap: .31 },
  { name: 'Blue Current', cols: 4, rows: 3, seed: 187, scene: 'reef', sky: '#0a244b', horizon: '#198599', light: '#9ef8e7', shade: '#284ba0', ink: '#101f53', orb: [.38, .23, .21], flow: .9, snap: .30 },
  { name: 'Violet Hours', cols: 5, rows: 3, seed: 249, scene: 'city', sky: '#1e1748', horizon: '#9d5087', light: '#ffc5f2', shade: '#75479b', ink: '#21183e', orb: [.56, .33, .20], flow: -.28, snap: .29 },
  { name: 'Ember Coast', cols: 4, rows: 4, seed: 304, scene: 'coast', sky: '#25264e', horizon: '#a4555c', light: '#ffc67e', shade: '#69324e', ink: '#192344', orb: [.31, .40, .18], flow: .52, snap: .28 },
  { name: 'Jade Tempest', cols: 5, rows: 4, seed: 408, scene: 'ridge', sky: '#102f48', horizon: '#387f79', light: '#daf8a6', shade: '#426662', ink: '#173044', orb: [.68, .25, .13], flow: -1.02, snap: .27 },
  { name: 'Rosewater', cols: 5, rows: 5, seed: 491, scene: 'reef', sky: '#371d51', horizon: '#a24f83', light: '#ffd7ad', shade: '#743e87', ink: '#331b4c', orb: [.45, .24, .22], flow: .3, snap: .26 },
  { name: 'Solar Ring', cols: 6, rows: 5, seed: 527, scene: 'orbit', sky: '#191944', horizon: '#9e526f', light: '#ffd79a', shade: '#7756a0', ink: '#201946', orb: [.52, .43, .27], flow: -.45, snap: .25 },
  { name: 'Midnight Bloom', cols: 6, rows: 6, seed: 615, scene: 'forest', sky: '#211946', horizon: '#464989', light: '#d5caff', shade: '#665b99', ink: '#151a3d', orb: [.53, .31, .19], flow: .73, snap: .24 },
];

export const number = value => String(value).padStart(2, '0');

export function randomFrom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
