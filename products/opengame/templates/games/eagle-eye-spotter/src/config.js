// Scene coordinates are relative to this artwork size. A clue replaces a normal prop at its position.
export const SCENE = { width: 360, height: 460, cursorSpeed: 220 };
export const RULES = { missSeconds: 3, basePoints: 100, comboPoints: 25, comboWindow: 5 };

export const MODES = {
  timed: { label: 'Timed', multiplier: 1 },
  relaxed: { label: 'Untimed', multiplier: 0 }
};

// Prop placement tuples contain the art name, x, y, optional scale and optional rotation in degrees.
const prop = ([art, x, y, scale = 1, angle = 0]) => ({ art, x, y, scale, angle });
const clue = ([name, art, x, y, scale = 1, angle = 0]) => ({
  name, ...prop([art, x, y, scale, angle]), radius: 19 * scale
});

export const LEVELS = [
  {
    name: 'Sunset Market', era: 'Tuscany · 1472', setting: 'market', seconds: 62,
    colors: ['#f8ad7e', '#8e5563', '#f4bd7a', '#c47058', '#743f49'],
    props: [
      ['jug', 43, 137, .95], ['fruit', 95, 145], ['basket', 198, 137], ['bread', 264, 146], ['bottle', 317, 136],
      ['flowers', 36, 211], ['pot', 116, 215], ['fish', 171, 220], ['fruit', 229, 214], ['jug', 322, 212],
      ['bottle', 58, 291], ['bread', 108, 300], ['cloth', 174, 286], ['basket', 223, 298], ['crate', 270, 294],
      ['crate', 41, 376, 1.2], ['scale', 100, 386], ['pot', 157, 390], ['bread', 265, 389], ['flowers', 318, 378]
    ],
    clues: [
      ['Neon smartwatch', 'watch', 145, 139, 1.14, -16], ['Takeaway coffee', 'coffee', 285, 218, 1.1, 9],
      ['Pocket radio', 'radio', 323, 292, 1.1, 7], ['Rubber duck', 'duck', 216, 386, 1.18, -7]
    ]
  },
  {
    name: 'Midnight Docks', era: 'Lisbon · 1684', setting: 'harbor', seconds: 58,
    colors: ['#789ed2', '#374e7b', '#b3c9bb', '#65738b', '#3e496a'],
    props: [
      ['lamp', 40, 147], ['rope', 91, 145], ['bottle', 147, 139], ['fish', 250, 142], ['barrel', 311, 145],
      ['crate', 45, 219], ['fish', 158, 220], ['anchor', 222, 214], ['rope', 273, 220], ['jug', 322, 220],
      ['barrel', 45, 296], ['book', 98, 299], ['compass', 151, 291], ['lamp', 263, 293], ['crate', 319, 295],
      ['rope', 36, 387], ['bottle', 92, 378], ['fish', 195, 389], ['barrel', 255, 383], ['compass', 316, 385]
    ],
    clues: [
      ['Toy rocket', 'rocket', 199, 139, .94, 17], ['Traffic cone', 'cone', 105, 215, 1.06],
      ['Camcorder', 'camera', 208, 297, .97, -7], ['Soda can', 'soda', 143, 384, .96, 13]
    ]
  },
  {
    name: 'Clockmaker’s Loft', era: 'Prague · 1741', setting: 'workshop', seconds: 56,
    colors: ['#d5b5a4', '#8a5559', '#deb988', '#a66c59', '#5b3d4f'],
    props: [
      ['clock', 49, 139], ['gear', 109, 149], ['book', 159, 146], ['lamp', 269, 137], ['clock', 319, 141, .78],
      ['gear', 43, 216], ['compass', 99, 220], ['clock', 161, 219], ['bottle', 212, 215], ['book', 319, 218],
      ['pot', 50, 297], ['gear', 151, 292], ['scale', 211, 296], ['clock', 267, 292], ['gear', 316, 298],
      ['crate', 42, 382], ['rope', 98, 388], ['lamp', 152, 379], ['book', 217, 386], ['gear', 267, 387]
    ],
    clues: [
      ['Game controller', 'pad', 215, 141, .92, 12], ['Plastic dinosaur', 'dino', 262, 219, .96, -12],
      ['LED torch', 'torch', 105, 294, .92, 25], ['Cassette tape', 'tape', 322, 382, .93, -16],
      ['Wi-Fi sign', 'wifi', 175, 76, .78, -3]
    ]
  },
  {
    name: 'Festival Courtyard', era: 'Kyoto · 1828', setting: 'garden', seconds: 53,
    colors: ['#e8aeb2', '#845e8b', '#ffc39f', '#c47d80', '#62445e'],
    props: [
      ['lantern', 42, 138], ['fan', 93, 144], ['flowers', 153, 143], ['mask', 260, 143], ['lantern', 315, 137],
      ['pot', 43, 214], ['cloth', 147, 216], ['fan', 208, 219], ['flowers', 265, 210], ['pot', 318, 219],
      ['lantern', 42, 292], ['mask', 98, 296], ['fan', 149, 289], ['lantern', 258, 291], ['basket', 320, 297],
      ['cloth', 46, 380], ['flowers', 103, 383], ['fan', 170, 387], ['pot', 223, 380], ['lantern', 318, 379]
    ],
    clues: [
      ['Roller skate', 'skate', 211, 144, .98, 9], ['Wireless speaker', 'radio', 97, 216, .94, -8],
      ['Blue light bulb', 'bulb', 204, 296, .9, 12], ['Pizza slice', 'pizza', 271, 384, .91, -16],
      ['Traffic cone', 'cone', 307, 84, .68]
    ]
  },
  {
    name: 'The Polar Camp', era: 'Svalbard · 1896', setting: 'polar', seconds: 50,
    colors: ['#b6e0e1', '#587698', '#d8e2e7', '#7996a6', '#445c74'],
    props: [
      ['compass', 43, 142], ['rope', 95, 146], ['lamp', 198, 139], ['crate', 262, 144], ['pot', 318, 141],
      ['bottle', 41, 216], ['cloth', 98, 216], ['crate', 155, 216], ['rope', 210, 218], ['lamp', 315, 213],
      ['rope', 96, 302], ['barrel', 145, 293], ['compass', 205, 292], ['fish', 270, 296], ['bottle', 316, 293],
      ['crate', 43, 386], ['cloth', 92, 379], ['bottle', 208, 385], ['rope', 265, 384], ['compass', 318, 383]
    ],
    clues: [
      ['Beach ball', 'ball', 143, 143, .96], ['Popsicle', 'ice', 263, 218, .9, -19],
      ['Digital stopwatch', 'watch', 48, 297, .89, 18], ['Headphones', 'phones', 149, 383, .85, -13],
      ['Space helmet', 'helmet', 233, 89, .7, 9]
    ]
  },
  {
    name: 'Velvet Express', era: 'Vienna · 1908', setting: 'train', seconds: 48,
    colors: ['#ebbe91', '#685d82', '#deaa8d', '#965965', '#544863'],
    props: [
      ['case', 43, 145], ['bottle', 98, 139], ['book', 152, 142], ['compass', 213, 140], ['lamp', 316, 140],
      ['book', 49, 217], ['clock', 140, 214], ['case', 204, 218], ['flowers', 260, 213], ['bottle', 316, 218],
      ['case', 43, 296], ['lamp', 95, 291], ['cloth', 147, 299], ['bread', 256, 295], ['clock', 316, 291],
      ['bottle', 44, 383], ['book', 101, 389], ['case', 161, 382], ['pot', 251, 387], ['lamp', 315, 379]
    ],
    clues: [
      ['Charging brick', 'charger', 261, 142, .85, -10], ['Bubble tea', 'tea', 92, 214, .86, 8],
      ['Handheld console', 'pad', 203, 292, .87, -12], ['Flying saucer', 'ufo', 204, 385, .85, -9],
      ['Soda can', 'soda', 309, 84, .72, 10], ['Camera drone', 'drone', 78, 76, .8, 8]
    ]
  },
  {
    name: 'Backlot Mystery', era: 'Hollywood · 1926', setting: 'cinema', seconds: 46,
    colors: ['#e5b78c', '#785779', '#e7bd95', '#ae7566', '#664453'],
    props: [
      ['reel', 44, 141], ['mask', 103, 148], ['camera', 204, 147], ['case', 270, 142], ['bottle', 322, 141],
      ['clock', 43, 214], ['case', 98, 219], ['reel', 150, 217], ['lamp', 209, 215], ['book', 316, 217],
      ['lamp', 45, 294], ['reel', 142, 294], ['mask', 201, 296], ['case', 260, 294], ['flowers', 318, 289],
      ['book', 45, 381], ['reel', 105, 387], ['case', 174, 385], ['mask', 267, 389], ['camera', 316, 382]
    ],
    clues: [
      ['Video cassette', 'tape', 153, 141, .9, 11], ['Computer mouse', 'mouse', 266, 218, .92, -15],
      ['Digital Wi-Fi sign', 'wifi', 94, 295, .85, -6], ['Pineapple pizza', 'pizza', 224, 386, .86, 13],
      ['VR goggles', 'vr', 240, 78, .73, 9], ['Plastic flamingo', 'flamingo', 44, 81, .75, -4]
    ]
  },
  {
    name: 'Desert Relay', era: 'Nevada · 1948', setting: 'desert', seconds: 44,
    colors: ['#f3ad75', '#836781', '#ebbe86', '#b8795d', '#644b57'],
    props: [
      ['compass', 45, 143], ['lamp', 92, 141], ['rope', 149, 146], ['gear', 262, 146], ['pot', 315, 139],
      ['case', 45, 217], ['gear', 106, 215], ['radio', 167, 219], ['crate', 217, 217], ['lamp', 317, 216],
      ['rope', 91, 294], ['clock', 144, 294], ['barrel', 207, 300], ['book', 264, 296], ['compass', 315, 296],
      ['lamp', 45, 382], ['rope', 96, 390], ['case', 149, 382], ['pot', 202, 387], ['book', 315, 389]
    ],
    clues: [
      ['Bluetooth headphones', 'phones', 211, 143, .87, -14], ['Inkjet cartridge', 'charger', 264, 218, .82, 10],
      ['Toy rover', 'skate', 46, 293, .86, -12], ['Juice pouch', 'tea', 263, 382, .86, 12],
      ['Satellite drone', 'drone', 302, 85, .73, -4], ['Mini lava lamp', 'bulb', 109, 94, .75, 12]
    ]
  },
  {
    name: 'Orbit Expo', era: 'Seattle · 1962', setting: 'expo', seconds: 42,
    colors: ['#9dd7d4', '#56769d', '#b8d8dc', '#698caa', '#3e536d'],
    props: [
      ['rocket', 42, 139], ['reel', 98, 145], ['gear', 151, 146], ['clock', 267, 142], ['helmet', 323, 141],
      ['gear', 45, 215], ['case', 98, 221], ['lamp', 206, 212], ['helmet', 261, 218], ['book', 316, 219],
      ['radio', 45, 295], ['rocket', 105, 292], ['clock', 158, 290], ['reel', 212, 294], ['gear', 315, 295],
      ['case', 44, 387], ['book', 156, 385], ['helmet', 209, 385], ['case', 265, 381], ['bottle', 319, 382]
    ],
    clues: [
      ['Optical mouse', 'mouse', 208, 143, .82, 14], ['Sushi roll', 'sushi', 153, 217, .81, -13],
      ['Modern VR visor', 'vr', 265, 295, .84, 6], ['Medieval hourglass', 'hourglass', 103, 383, .86, 12],
      ['Glazed doughnut', 'donut', 270, 81, .72, 10], ['Ancient amphora', 'jug', 71, 83, .76]
    ]
  },
  {
    name: 'Time Vault', era: 'Bureau HQ · 2091', setting: 'vault', seconds: 40,
    colors: ['#a3aee5', '#604f89', '#b6b5e1', '#7e71a7', '#473f6a'],
    props: [
      ['helmet', 42, 143], ['bulb', 98, 140], ['vr', 147, 145], ['rocket', 209, 142], ['drone', 314, 140],
      ['drone', 47, 218], ['helmet', 146, 213], ['charger', 204, 217], ['vr', 257, 218], ['mouse', 315, 219],
      ['ufo', 47, 298], ['bulb', 103, 290], ['vr', 158, 297], ['helmet', 264, 295], ['ufo', 313, 297],
      ['vr', 91, 387], ['helmet', 149, 384], ['drone', 204, 385], ['charger', 264, 383]
    ],
    clues: [
      ['Old film reel', 'reel', 261, 143, .77, 12], ['Paper lantern', 'lantern', 97, 216, .82],
      ['Wind-up clock', 'clock', 210, 294, .83, -12], ['Clay jug', 'jug', 47, 384, .82, 8],
      ['Brass compass', 'compass', 313, 386, .79, 17], ['Wooden anchor', 'anchor', 285, 83, .71, 14],
      ['Market basket', 'basket', 83, 80, .73, -10]
    ]
  }
].map(level => ({ ...level, props: level.props.map(prop), clues: level.clues.map(clue) }));
