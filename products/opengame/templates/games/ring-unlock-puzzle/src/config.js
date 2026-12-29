export const TAU = Math.PI * 2;
export const COMBO_WINDOW = 5.5;
export const SLIDE_TIME = 0.52;
export const HINT_TIME = 3.2;
export const STEP = Math.PI / 36;

export const metals = [
  { edge: '#10216e', low: '#1b36ad', mid: '#465df1', high: '#adbbff', glint: '#edf0ff' },
  { edge: '#005262', low: '#007d89', mid: '#26bbc0', high: '#a1f4ee', glint: '#eefffb' },
  { edge: '#81400e', low: '#b87618', mid: '#edaa42', high: '#ffe5a3', glint: '#fff6dc' },
  { edge: '#78152e', low: '#b7224d', mid: '#ec5b70', high: '#ffc1c7', glint: '#fff0ec' },
  { edge: '#423178', low: '#633ca6', mid: '#9775df', high: '#ddc6ff', glint: '#f7edff' },
  { edge: '#1a4c38', low: '#267253', mid: '#50a57d', high: '#abe5bc', glint: '#eaffe9' },
];

// Rings are listed from the outside in. Angles are clockwise from three o'clock.
// Each exit lists its angle and any ring indices that cover its retaining pin.
export const stages = [
  {
    name: 'First Release', time: 30, tolerance: 14, gap: 51, colors: [0, 1, 2],
    angles: [224, 89, 313], exits: [[[270]], [[162, 0]], [[30, 1]]],
  },
  {
    name: 'Crossing Pins', time: 32, tolerance: 13, gap: 47, colors: [3, 0, 1],
    angles: [142, 257, 9], exits: [[[34, 1]], [[180]], [[294, 0]]],
  },
  {
    name: 'Twinlatch', time: 39, tolerance: 12, gap: 45, colors: [0, 2, 1, 4],
    angles: [46, 268, 161, 299], exits: [[[280]], [[76, 0]], [[238]], [[125, 1, 2]]],
  },
  {
    name: 'Bypass', time: 40, tolerance: 11, gap: 42, colors: [1, 0, 3, 2],
    angles: [303, 154, 70, 230], exits: [[[108, 2], [15, 1]], [[230]], [[317]], [[160, 0, 1]]],
  },
  {
    name: 'Pinwheel', time: 45, tolerance: 10, gap: 39, colors: [4, 1, 2, 0, 3],
    angles: [106, 189, 279, 12, 138], exits: [[[260, 3]], [[15, 4]], [[191, 0, 1]], [[124]], [[318]]],
  },
  {
    name: 'Double Track', time: 44, tolerance: 9, gap: 37, colors: [0, 3, 1, 4, 2],
    angles: [253, 14, 111, 202, 324], exits: [[[56, 1, 2], [160, 4]], [[300]], [[82, 3]], [[215]], [[342, 2]]],
  },
  {
    name: 'Switchback', time: 47, tolerance: 8, gap: 34, colors: [2, 0, 4, 1, 3],
    angles: [320, 237, 63, 154, 272], exits: [[[132, 2, 4]], [[42, 0], [196, 3]], [[280]], [[345, 2]], [[105, 1]]],
  },
  {
    name: 'Crown Lock', time: 54, tolerance: 8, gap: 32, colors: [0, 5, 2, 3, 1, 4],
    angles: [49, 124, 212, 302, 27, 166], exits: [[[275, 1, 5]], [[60, 3]], [[15, 0], [192, 4]], [[254]], [[145, 1]], [[325, 2, 4]]],
  },
  {
    name: 'Counterpoint', time: 54, tolerance: 7, gap: 30, colors: [3, 4, 0, 2, 5, 1],
    angles: [81, 222, 142, 304, 252, 15], exits: [[[310, 2], [130, 3, 4]], [[225, 0]], [[10, 5]], [[164]], [[278, 3]], [[64, 4], [344, 1]]],
  },
  {
    name: 'Master Assembly', time: 50, tolerance: 6, gap: 27, colors: [0, 1, 3, 2, 4, 5],
    angles: [197, 65, 287, 130, 34, 235], exits: [[[11, 1, 4], [154, 2, 5]], [[286, 2]], [[63]], [[232, 0, 5]], [[192, 3], [318, 1, 5]], [[101, 1]]],
  },
];
