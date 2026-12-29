export const BOARD = { width: 400, height: 460, maxZoom: 3, tapSlop: 7 };
export const RULES = { missSeconds: 3, hints: 2, baseScore: 100, comboSeconds: 6, maxCombo: 4, maxDt: 0.05 };

const prop = (kind, x, y, size, color, tilt = 0) => ({ kind, x, y, size, color, tilt });
const odd = (kind, label, x, y, size, color, tilt = 0) => ({
  ...prop(kind, x, y, size, color, tilt), label,
});

// Coordinates are in board pixels. Objects are drawn in the order listed in each row.
export const LEVELS = [
  {
    name: 'Midnight Market', sign: 'NOODLE CLUB', setting: 'Night market', seconds: 72,
    palette: ['#101a48', '#804d9e', '#222454', '#e75a78', '#ffca6e', '#52dcca'],
    rows: [
      [prop('tower', 42, 112, 76, '#50477f'), prop('tower', 358, 98, 88, '#554582'), prop('lantern', 36, 77, 28, '#ff8979'), prop('lantern', 368, 64, 32, '#ffc373')],
      [prop('plant', 53, 265, 50, '#63b9a1'), prop('cat', 180, 220, 88, '#f5a665', -.06), odd('glasses', 'Cat in shades', 180, 205, 34, '#202342', -.06), odd('ufo', 'Takeout UFO', 332, 99, 31, '#68e5d3', .15)],
      [prop('bowl', 112, 306, 61, '#ed8eae'), prop('drink', 285, 296, 45, '#9e78d9'), odd('phone', 'Phone in the noodles', 212, 309, 34, '#7cedcf', .32)],
      [prop('crate', 53, 386, 50, '#8b5ea7'), prop('fish', 320, 386, 48, '#8acfdc', -.2), odd('duck', 'Rubber duck delivery', 63, 378, 34, '#ffd266', -.16)],
    ],
  },
  {
    name: 'Jurassic Diner', sign: 'FOSSIL FUEL', setting: 'Prehistoric diner', seconds: 69,
    palette: ['#4c2958', '#ed9666', '#62394b', '#e46f54', '#ffe28f', '#91d98e'],
    rows: [
      [prop('mountain', 75, 110, 134, '#995367'), prop('mountain', 323, 102, 155, '#8f4b62'), prop('plant', 346, 242, 78, '#80b884')],
      [prop('dino', 148, 235, 104, '#96c96a', -.08), odd('crown', 'Dino royalty', 135, 185, 28, '#ffc56c', -.18), prop('egg', 298, 268, 47, '#f2bd86'), odd('antenna', 'Wi-Fi egg', 300, 239, 33, '#7de0cb')],
      [prop('bowl', 124, 310, 58, '#f0a36d'), prop('drink', 332, 302, 43, '#a7ba64'), odd('burger', 'Cretaceous cheeseburger', 219, 309, 43, '#f4ac63')],
      [prop('crate', 58, 387, 52, '#9b6b73'), prop('egg', 177, 388, 38, '#f9d384'), odd('wheel', 'Prehistoric roller skate', 304, 385, 37, '#ec90a1', .15)],
    ],
  },
  {
    name: 'Moon Laundromat', sign: 'LUNAR SPIN', setting: 'Orbital laundry', seconds: 67,
    palette: ['#101b49', '#5252a7', '#202957', '#7761ba', '#f7ca99', '#71e8e7'],
    rows: [
      [prop('planet', 322, 95, 95, '#8782cd', -.24), prop('mountain', 67, 154, 126, '#464787'), prop('mountain', 351, 178, 125, '#505399'), odd('fish', 'Fish in orbit', 66, 86, 31, '#79dfdf', -.3)],
      [prop('washer', 86, 253, 66, '#9aa9e4'), prop('washer', 202, 253, 66, '#b497e5'), prop('robot', 314, 237, 73, '#75c4d1'), odd('duck', 'Duck in the wash', 202, 258, 23, '#f9ce7a'), odd('crown', 'Laundry monarch', 313, 198, 26, '#f9d07e', .1)],
      [prop('crate', 88, 378, 58, '#7d70a9'), prop('drink', 205, 312, 40, '#e68bc6'), odd('phone', 'Selfie stick in space', 281, 320, 32, '#70e5dc', -.39), odd('toast', 'Toast with a crater face', 321, 385, 34, '#e7b477', .12)],
    ],
  },
  {
    name: 'Pirate Post Office', sign: 'DEAD MAIL', setting: 'Dockside dispatch', seconds: 65,
    palette: ['#134a63', '#79bfa3', '#244e6b', '#3f8c8a', '#ffd28a', '#f5a0ac'],
    rows: [
      [prop('boat', 57, 123, 83, '#c1907b'), prop('boat', 345, 149, 104, '#af7d79'), odd('antenna', 'Shipboard Wi-Fi', 346, 102, 25, '#b1f3d0')],
      [prop('plant', 61, 265, 53, '#7bb78a'), prop('cat', 211, 221, 81, '#c3b8aa'), odd('crown', 'Self-appointed postmaster', 210, 181, 25, '#f8bf73'), prop('crate', 323, 267, 50, '#c69773')],
      [prop('bottle', 113, 312, 46, '#8bcab0'), odd('ufo', 'Flying mail saucer', 65, 191, 29, '#f0a6b3', -.12), odd('burger', 'Priority cheeseburger', 195, 312, 31, '#edaa68'), prop('fish', 287, 312, 52, '#9bd2b5')],
      [prop('crate', 60, 391, 47, '#8a7282'), prop('crate', 331, 389, 58, '#a67778'), odd('mouse', 'Computer mouse at sea', 273, 385, 34, '#eeb2b5', -.23)],
    ],
  },
  {
    name: 'Castle Cafeteria', sign: 'YE OLDE LUNCH', setting: 'Medieval kitchen', seconds: 63,
    palette: ['#34204d', '#bc7295', '#483357', '#9a5c84', '#ffd78c', '#a4e1b0'],
    rows: [
      [prop('tower', 56, 125, 103, '#74567f'), prop('tower', 342, 121, 112, '#785579'), odd('wheel', 'Car tire on the battlements', 340, 80, 28, '#a891c9', -.08)],
      [prop('plant', 54, 267, 64, '#81b09c'), prop('dino', 200, 231, 83, '#9db883'), odd('glasses', 'Dragon with reading glasses', 184, 214, 26, '#62475f'), prop('lantern', 326, 222, 38, '#f9bc82')],
      [odd('drink', 'Royal bubble tea', 118, 309, 38, '#d998bf'), prop('bowl', 223, 312, 59, '#e8ac84'), odd('phone', 'Knight texting at lunch', 309, 309, 32, '#b2e8b1', .24)],
      [prop('crate', 65, 389, 67, '#9c7791'), odd('toast', 'Screaming toast', 172, 385, 29, '#ecb47a', -.08), prop('bottle', 327, 384, 45, '#9fadc0')],
    ],
  },
  {
    name: 'Ghost Arcade', sign: 'BOO-NUS ROUND', setting: 'Haunted arcade', seconds: 61,
    palette: ['#221942', '#744b98', '#382957', '#b766ac', '#ffc5a3', '#7ceac2'],
    rows: [
      [prop('tower', 59, 137, 114, '#5b4788'), prop('tower', 336, 123, 122, '#624885'), odd('duck', 'Duck on the marquee', 67, 78, 24, '#e9ba73')],
      [prop('cabinet', 88, 250, 74, '#8560bc'), prop('ghost', 206, 224, 64, '#ddd0e4', .07), prop('cabinet', 324, 250, 72, '#a36bb9'), odd('crown', 'Ghost with a plastic crown', 207, 190, 25, '#e4b780'), odd('burger', 'Burger on the start screen', 325, 233, 25, '#dc976c')],
      [prop('drink', 143, 316, 41, '#b68bd3'), prop('bottle', 254, 312, 41, '#76c4ac'), odd('fish', 'Fish for tokens', 56, 320, 27, '#89d8c1', -.3)],
      [prop('crate', 315, 389, 71, '#8a609d'), odd('mouse', 'Mouse with no console', 236, 384, 31, '#c7a2d4', .14), odd('egg', 'Fossil in the prize bin', 76, 385, 26, '#e8a3ae', -.18)],
    ],
  },
  {
    name: 'Cloud Car Wash', sign: 'CLOUD NINE', setting: 'Sky garage', seconds: 59,
    palette: ['#234d7a', '#a48fbd', '#384c78', '#637fc4', '#ffe0ac', '#91ead9'],
    rows: [
      [prop('cloud', 73, 97, 85, '#c4b4d2'), prop('cloud', 321, 113, 102, '#ccb5d2'), odd('boat', 'Sailing a cloud', 323, 93, 37, '#e5b2a6', -.1)],
      [prop('washer', 78, 250, 65, '#8fb1da'), prop('robot', 201, 223, 77, '#b0cddc'), prop('plant', 332, 255, 61, '#8ec5b4'), odd('toast', 'Toast for a face', 201, 214, 24, '#eab981'), odd('antenna', 'Plant with free Wi-Fi', 334, 218, 24, '#a4eedc')],
      [prop('crate', 323, 318, 56, '#8d9bc7'), odd('phone', 'Phone in the suds', 111, 319, 29, '#90e3dd', -.28), prop('cloud', 64, 329, 69, '#adc8e0'), odd('fish', 'Fish in the car wash', 249, 313, 27, '#8ce2ca', .19)],
      [prop('cloud', 283, 391, 125, '#a9b4d5'), odd('wheel', 'Roller skate for clouds', 169, 390, 29, '#bdaadc', -.2)],
    ],
  },
  {
    name: 'Museum After Hours', sign: 'PLEASE TOUCH', setting: 'Natural history museum', seconds: 57,
    palette: ['#342553', '#a47193', '#443056', '#92648f', '#ffcf93', '#88dfc4'],
    rows: [
      [prop('tower', 55, 125, 91, '#745579'), prop('tower', 346, 123, 99, '#6f507c'), odd('drink', 'Bubble tea on display', 345, 84, 26, '#c69cbf', .1)],
      [prop('egg', 75, 253, 47, '#e7bb9c'), prop('dino', 203, 226, 91, '#bdc186'), prop('ghost', 331, 246, 57, '#d6b5cc'), odd('glasses', 'Fossil in sunglasses', 186, 207, 28, '#6e547d', -.1), odd('crown', 'Ghost in the crown jewels', 333, 215, 23, '#efbb7e')],
      [prop('crate', 76, 314, 51, '#a481a4'), prop('bowl', 207, 314, 52, '#c098a6'), odd('ufo', 'Uncatalogued flying saucer', 284, 305, 25, '#8edcca', -.24)],
      [prop('plant', 318, 386, 68, '#83ac9b'), odd('burger', 'Artifact with extra cheese', 73, 385, 27, '#e5aa83'), odd('mouse', 'Mouse in the fossil archive', 223, 391, 28, '#b68bb1', .2)],
    ],
  },
  {
    name: 'Seafloor Cinema', sign: 'THE REEL DEEP', setting: 'Underwater theater', seconds: 55,
    palette: ['#082c4a', '#3c948d', '#19425c', '#427b98', '#f5c58e', '#95f3ce'],
    rows: [
      [prop('plant', 45, 141, 69, '#459b96'), prop('fish', 344, 103, 55, '#82b4b7'), odd('phone', 'Fish shooting a vlog', 355, 118, 24, '#9fe1d7', .26)],
      [prop('cabinet', 78, 248, 59, '#7b9eb9'), prop('robot', 192, 229, 73, '#88c9c4'), prop('plant', 325, 252, 75, '#77b9a7'), odd('duck', 'Rubber duck concession', 320, 243, 25, '#d9ba72'), odd('antenna', 'Robot streaming underwater', 192, 189, 24, '#a0e2c8')],
      [prop('bottle', 101, 306, 41, '#75bcaf'), prop('bowl', 235, 310, 52, '#a9b0c4'), odd('toast', 'Soggy popcorn substitute', 198, 313, 24, '#d4ad85', -.11)],
      [prop('crate', 64, 391, 60, '#748eac'), prop('plant', 341, 387, 57, '#87a89e'), odd('wheel', 'Bicycle wheel at the seabed', 267, 387, 25, '#879ec3', .17), odd('ufo', 'Submersible saucer', 132, 379, 27, '#b2c9ac', -.12)],
    ],
  },
  {
    name: 'End of the Internet', sign: 'LAST GOOD BYTE', setting: 'Reality repair shop', seconds: 52,
    palette: ['#281840', '#aa578e', '#422951', '#a754a2', '#ffd49b', '#a6e5b8'],
    rows: [
      [prop('planet', 74, 107, 77, '#ac77b3', -.3), prop('tower', 349, 128, 99, '#7d4e89'), odd('toast', 'Toast eclipsing a planet', 78, 94, 23, '#e3ad83', -.18), odd('boat', 'Sailboat in a server rack', 348, 74, 27, '#cba4c4', .12)],
      [prop('cabinet', 68, 246, 61, '#9a6ebb'), prop('cat', 203, 228, 78, '#dfa594'), prop('washer', 330, 253, 62, '#b68cba'), odd('antenna', 'Cat broadcasting nonsense', 206, 189, 27, '#b8e8c7'), odd('fish', 'Fish stuck in a loading loop', 330, 257, 23, '#a6d6c2', -.13)],
      [prop('drink', 122, 312, 43, '#a589c5'), prop('bowl', 273, 311, 54, '#cf91a8'), odd('mouse', 'Mouse replacing a dumpling', 273, 305, 23, '#d5b4d4'), odd('egg', 'The actual Easter egg', 184, 319, 26, '#dc9cba', .26)],
      [prop('crate', 308, 390, 62, '#97719c'), prop('plant', 65, 391, 64, '#91b5a2'), odd('crown', 'Crown for the last lurker', 226, 382, 25, '#f0bb88')],
    ],
  },
];

LEVELS.forEach(level => {
  level.clues = level.rows.flat().filter(object => object.label);
});
