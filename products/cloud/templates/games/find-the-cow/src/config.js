export const SETTINGS = {
  maxFrameStep: 0.05,
  maxPixelRatio: 2,
  hintLimit: 3,
  strikeLimit: 3,
  cowPoints: 100,
  clearBonus: 300,
  hintCost: 50,
  background: './assets/bg.jpg',
};

export const MODES = {
  meadow: { label: 'Meadow', strikes: false },
  rodeo: { label: 'Three strikes', strikes: true },
};

// Each digit identifies a contiguous region. The same digit keeps its color across stages.
const maps = [
  ['First Pasture', ['1102', '1122', '3322', '3332']],
  ['Clover Gate', ['22000', '21110', '22233', '33333', '44433']],
  ['Honey Hill', ['00001', '00311', '22331', '33334', '33444']],
  ['Berry Bend', ['000000', '110022', '110022', '332222', '332444', '334455']],
  ['Fern Hollow', ['111000', '111000', '114222', '444332', '445522', '445555']],
  ['Willow Creek', ['0000111', '0001111', '2222211', '2232221', '2336451', '3336455', '3366665']],
  ['Copper Ridge', ['0221111', '2221111', '2211141', '2213346', '2254446', '5555566', '5555566']],
  ['Cloud Farm', ['01111444', '11111444', '11112444', '13336644', '77336646', '77556666', '77557666', '77777766']],
  ['Moonrise Meadow', ['302222211', '332222221', '333322222', '333324444', '333444444', '333844555', '677885555', '877885555', '888888555']],
];

export const LEVELS = maps.map(([name, rows]) => ({
  name,
  size: rows.length,
  regions: rows.join('').split('').map(Number),
}));

// Light, shadow and ink for each field. Watermark shapes also distinguish neighboring regions.
export const FIELDS = [
  ['#ffe6a0', '#efb957', '#623e19'],
  ['#c7e7ab', '#83bd7c', '#28553d'],
  ['#ffd0b1', '#e9987c', '#773e36'],
  ['#b9dfef', '#75b9da', '#234e69'],
  ['#e7c9f3', '#bc9de1', '#554175'],
  ['#a7ebd5', '#66c6b5', '#21564f'],
  ['#f8cadb', '#df91b4', '#74384f'],
  ['#daddff', '#a4aeea', '#3b4c78'],
  ['#edd0b8', '#bd9576', '#5b3e2e'],
];
