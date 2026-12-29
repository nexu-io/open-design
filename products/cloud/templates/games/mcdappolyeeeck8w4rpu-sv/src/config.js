export const CAMERA = {
  yaw: .23,
  pitch: .17,
  zoom: 1,
  minZoom: .72,
  maxZoom: 1.72,
  yawLimit: .94,
  minPitch: -.13,
  maxPitch: .61,
};

export const PLAY = {
  comboWindow: 2.6,
  maxCombo: 8,
  koiPoints: 25,
  crtPoints: 15,
  maxDrag: 2.5,
  interactionDelay: .32,
};

export const PALETTES = {
  petal: { fog: 0xb688ad, wall: 0xb488b3, tile: 0x966d99, accent: 0xffafd0, rim: 0xbfcfff, dusk: 0x573755 },
  tide: { fog: 0x7490ac, wall: 0x7886ab, tile: 0x536a8a, accent: 0x94ffe7, rim: 0x94cfff, dusk: 0x344564 },
  honey: { fog: 0xce8da4, wall: 0xca8b9f, tile: 0x9a647e, accent: 0xffc990, rim: 0xffa6cb, dusk: 0x62354e },
  lilac: { fog: 0x897cae, wall: 0x8276ad, tile: 0x685891, accent: 0xe6b5ff, rim: 0xa9caff, dusk: 0x3e315d },
  midnight: { fog: 0x615878, wall: 0x665782, tile: 0x493d68, accent: 0xffa6cb, rim: 0x93adff, dusk: 0x302641 },
};

export const KOI = {
  pearl: [0xffe6ec, 0xff786f, 0xd04e76],
  rose: [0xffc2d8, 0xd94f89, 0xffa984],
  gold: [0xffe9b5, 0xff865e, 0xffc990],
  moon: [0xd5efff, 0xaf8ded, 0x74bfeb],
};

export const LEVELS = [
  { name: 'Soft Signal', palette: 'petal', koi: ['pearl', 'rose', 'moon'], screens: [2, 0, 1], speed: .65, dust: 56, rhythm: 0 },
  { name: 'Cloud Archive', palette: 'lilac', koi: ['moon', 'pearl', 'moon'], screens: [0, 0, 2], speed: .76, dust: 70, rhythm: 1 },
  { name: 'Low Tide', palette: 'tide', koi: ['gold', 'moon', 'pearl', 'moon'], screens: [1, 0, 1], speed: .88, dust: 82, rhythm: 2 },
  { name: 'Apricot Hour', palette: 'honey', koi: ['gold', 'rose', 'pearl', 'gold'], screens: [2, 2, 0], speed: 1, dust: 92, rhythm: 3 },
  { name: 'Violet Static', palette: 'lilac', koi: ['rose', 'moon', 'gold', 'rose', 'pearl'], screens: [0, 1, 2], speed: 1.12, dust: 104, rhythm: 4 },
  { name: 'Pink Current', palette: 'petal', koi: ['pearl', 'rose', 'rose', 'gold', 'moon'], screens: [1, 2, 1], speed: 1.24, dust: 118, rhythm: 5 },
  { name: 'Blue Reverie', palette: 'tide', koi: ['moon', 'gold', 'pearl', 'moon', 'rose', 'moon'], screens: [1, 1, 0], speed: 1.36, dust: 130, rhythm: 6 },
  { name: 'Afterglow', palette: 'honey', koi: ['gold', 'pearl', 'rose', 'gold', 'moon', 'rose'], screens: [2, 0, 2], speed: 1.5, dust: 144, rhythm: 7 },
  { name: 'Midnight Bloom', palette: 'midnight', koi: ['rose', 'moon', 'pearl', 'gold', 'moon', 'rose', 'pearl'], screens: [0, 2, 1], speed: 1.62, dust: 156, rhythm: 8 },
  { name: 'Deep Dream', palette: 'midnight', koi: ['gold', 'pearl', 'moon', 'rose', 'gold', 'moon', 'rose', 'pearl'], screens: [2, 1, 0], speed: 1.78, dust: 170, rhythm: 9 },
];
