export const FIELD = {
  width: 390, height: 694, fenceZ: 348, gravity: 540,
  launchHeight: 28, powerFloor: 0.12, chargeTime: 1.15,
  catX: 94, catZ: 517, catHealth: 100,
};

export const PALETTE = {
  ink: '#173831', cream: '#fff4ce', lime: '#ddea79',
  coral: '#ff7554', gold: '#ffd05e', mint: '#7ce4ba',
  cat: ['#ffcf7e', '#eb914b', '#9b5238'],
  dog: ['#c68b5a', '#986343', '#503d3b'],
};

export const ITEMS = {
  tin: { title: 'Fish Tin', hint: 'Boost your next hit', count: 2, icon: 'tin' },
  sock: { title: 'Wind Sock', hint: 'Calm the wind and trace your throw', count: 2, icon: 'sock' },
  milk: { title: 'Milk Break', hint: 'Recover 26 health', count: 1, icon: 'milk' },
};

export const LEVELS = [
  { name: 'Daisy Lane', dog: [275, 241], health: 74, winds: [0, 12, -10], fence: 49, damage: 16, spread: 0.29 },
  { name: 'Laundry Day', dog: [282, 229], health: 84, winds: [23, -14, 0], fence: 52, damage: 18, spread: 0.24 },
  { name: 'Picket Patch', dog: [253, 255], health: 92, winds: [-28, 12, 25], fence: 65, damage: 19, spread: 0.21 },
  { name: 'Biscuit Bend', dog: [298, 223], health: 100, winds: [35, 18, -27], fence: 52, damage: 20, spread: 0.19 },
  { name: 'Windmill Row', dog: [258, 211], health: 105, winds: [-38, 36, -20, 10], fence: 56, damage: 21, spread: 0.17 },
  { name: 'Tomato Terrace', dog: [286, 252], health: 114, winds: [22, -35, 33], fence: 76, damage: 22, spread: 0.15 },
  { name: 'Hedge Hollow', dog: [235, 223], health: 118, winds: [-42, -24, 18], fence: 63, damage: 23, spread: 0.13 },
  { name: 'Gusty Corner', dog: [301, 215], health: 124, winds: [40, -42, 31, -17], fence: 58, damage: 24, spread: 0.11 },
  { name: 'The Tall Pickets', dog: [270, 228], health: 132, winds: [-33, 42, -28], fence: 82, damage: 25, spread: 0.095 },
  { name: 'Top Dog Yard', dog: [286, 207], health: 140, winds: [-48, 42, -38, 34], fence: 77, damage: 26, spread: 0.08 },
];
