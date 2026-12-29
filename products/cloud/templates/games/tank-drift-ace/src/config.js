export const FIELD = { width: 390, height: 694, left: 18, right: 372, top: 110, bottom: 615 };
export const PLAYER = { x: 195, y: 569, radius: 15, hp: 5, speed: 216, grip: 8, reload: .31 };
export const STORAGE_SLOT = 'tank-drift-ace-settings-v2';

export const PALETTE = {
  player: ['#163d36', '#55ac83', '#a9e9b0'],
  scout: ['#48262f', '#b64750', '#ff9984'],
  turret: ['#40313a', '#ab5962', '#ffd0a8'],
  mortar: ['#382c53', '#7c5ca5', '#e4a9ff'],
  heavy: ['#543226', '#d48043', '#ffce79'],
  steel: ['#252731', '#595561', '#a39aa8'],
  cover: ['#3b3028', '#74634c', '#b5a17b'],
};

export const ARMOR = {
  scout: { hp: 4, radius: 14, speed: 61, range: 145, reload: 2.35, value: 150, label: 'Raider' },
  turret: { hp: 5, radius: 16, speed: 0, range: 440, reload: 2.6, value: 220, label: 'Sentry' },
  mortar: { hp: 6, radius: 16, speed: 0, range: 530, reload: 3.35, value: 320, label: 'Mortar' },
  heavy: { hp: 13, radius: 22, speed: 42, range: 215, reload: 2.15, value: 520, label: 'Bulwark' },
};

// Cover entries are [center x, center y, width, height, durability].
// Enemy waves are [armor type, x, y]. All waves in a sector must be cleared.
export const LEVELS = [
  {
    name: 'Cinder Yard', brief: 'Break through the freight yard.', accent: '#ffad61',
    cover: [[90, 339, 84, 29, 4], [301, 339, 84, 29, 4], [195, 234, 56, 30, 3]],
    waves: [[['turret', 88, 184], ['scout', 276, 208]], [['scout', 108, 200], ['scout', 281, 200]]],
  },
  {
    name: 'Switchback', brief: 'Thread the barricades.', accent: '#ffca71',
    cover: [[118, 278, 132, 25, 4], [272, 407, 132, 25, 4], [49, 482, 39, 45, 3]],
    waves: [[['scout', 80, 180], ['turret', 298, 201], ['scout', 236, 277]],
      [['turret', 77, 208], ['scout', 310, 262], ['scout', 167, 176]]],
  },
  {
    name: 'Hollow Signal', brief: 'Watch for incoming mortar fire.', accent: '#dda0ff',
    cover: [[192, 355, 126, 28, 5], [71, 255, 38, 86, 4], [318, 255, 38, 86, 4]],
    waves: [[['mortar', 195, 160], ['scout', 121, 242], ['scout', 269, 242]],
      [['mortar', 292, 174], ['turret', 87, 189], ['scout', 195, 247]]],
  },
  {
    name: 'Iron Viaduct', brief: 'Flank the first Bulwark.', accent: '#ef9d66',
    cover: [[102, 331, 45, 111, 5], [289, 331, 45, 111, 5], [192, 430, 65, 30, 4]],
    waves: [[['heavy', 195, 182], ['turret', 64, 224], ['turret', 325, 224]],
      [['heavy', 95, 190], ['mortar', 289, 175], ['scout', 214, 247]]],
  },
  {
    name: 'Glass Basin', brief: 'Keep moving across open ground.', accent: '#ffe08e',
    cover: [[76, 418, 78, 28, 4], [316, 418, 78, 28, 4], [195, 277, 73, 33, 5]],
    waves: [[['mortar', 80, 176], ['mortar', 310, 176], ['scout', 194, 191]],
      [['scout', 59, 240], ['heavy', 195, 175], ['scout', 331, 240], ['turret', 244, 228]]],
  },
  {
    name: 'Red Relay', brief: 'Clear three waves at the relay.', accent: '#ff8377',
    cover: [[94, 294, 101, 28, 5], [280, 367, 101, 28, 5], [120, 451, 83, 30, 4]],
    waves: [[['scout', 68, 185], ['turret', 207, 164], ['mortar', 319, 171]],
      [['scout', 319, 210], ['scout', 95, 204], ['heavy', 195, 231]],
      [['mortar', 89, 169], ['heavy', 285, 199], ['turret', 187, 174]]],
  },
  {
    name: 'Blind Corner', brief: 'Open a route through the crossfire.', accent: '#f9ad83',
    cover: [[130, 263, 145, 29, 6], [255, 376, 145, 29, 6], [57, 438, 42, 75, 4], [333, 489, 42, 75, 4]],
    waves: [[['turret', 64, 177], ['mortar', 195, 165], ['turret', 324, 177]],
      [['heavy', 70, 321], ['heavy', 316, 251], ['scout', 192, 219]],
      [['mortar', 85, 163], ['mortar', 306, 163], ['scout', 203, 222], ['scout', 275, 301]]],
  },
  {
    name: 'Night Furnace', brief: 'Face twin Bulwarks under mortar fire.', accent: '#be9cff',
    cover: [[102, 309, 54, 114, 6], [287, 309, 54, 114, 6], [195, 469, 93, 25, 5]],
    waves: [[['heavy', 79, 182], ['heavy', 311, 182], ['mortar', 195, 155]],
      [['scout', 61, 353], ['turret', 195, 221], ['scout', 329, 353], ['mortar', 274, 160]],
      [['heavy', 195, 200], ['mortar', 76, 177], ['mortar', 314, 177], ['scout', 145, 239]]],
  },
  {
    name: 'Faultline', brief: 'Take the flanks before they close in.', accent: '#f1b26e',
    cover: [[69, 275, 47, 81, 5], [321, 275, 47, 81, 5], [195, 323, 111, 27, 6], [195, 415, 45, 53, 5]],
    waves: [[['turret', 73, 169], ['heavy', 195, 187], ['turret', 317, 169], ['mortar', 255, 218]],
      [['scout', 55, 352], ['scout', 334, 352], ['heavy', 128, 214], ['heavy', 263, 214]],
      [['mortar', 68, 156], ['mortar', 194, 156], ['mortar', 322, 156], ['heavy', 193, 221]]],
  },
  {
    name: 'Last Citadel', brief: 'Break the final armor line.', accent: '#ff946c',
    cover: [[100, 278, 111, 27, 6], [289, 278, 111, 27, 6], [76, 433, 44, 80, 6], [314, 433, 44, 80, 6]],
    waves: [[['heavy', 93, 174], ['mortar', 195, 158], ['heavy', 297, 174], ['turret', 195, 252]],
      [['scout', 64, 331], ['scout', 326, 331], ['mortar', 70, 160], ['mortar', 320, 160], ['heavy', 195, 218]],
      [['heavy', 72, 174], ['heavy', 195, 237], ['heavy', 318, 174], ['mortar', 195, 151], ['turret', 274, 219]]],
  },
];
