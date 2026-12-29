export const TUNING = {
  viewDistance: 210,
  laneResponse: 14,
  boostSpeed: 13,
  boostSeconds: 2.7,
  coinPoints: 75,
  dodgePoints: 40,
  maxFrame: 1 / 30,
  swipePixels: 25,
  firstRow: 122,
};

export const PALETTE = {
  asphalt: ['#58445c', '#242039'],
  verge: ['#7b475c', '#33253f'],
  peaks: ['#864c68', '#55395b', '#332843'],
  traffic: ['#ea6369', '#5cc4ba', '#e6a656', '#8297eb', '#d299c8'],
  coin: '#ffce62',
  boost: '#7af5f1',
  bike: ['#ffd583', '#ff9a55', '#e7504b'],
};

// Rows run left to right. C = car, T = truck, o = coin, + = turbo.
export const STAGES = [
  { name: 'Golden Mile',    length: 820,  speed: 26, gap: 88, rows: ['Coo', 'ooC', 'oCo', 'C+o', 'ooT', 'oCo', 'Coo'] },
  { name: 'Mesa Run',       length: 960,  speed: 28, gap: 86, rows: ['ooC', 'Coo', 'oTo', 'T+o', 'CoC', 'oCo', 'ooT'] },
  { name: 'Copper Pass',    length: 1080, speed: 30, gap: 84, rows: ['oCo', 'CoC', 'T+o', 'oTC', 'ooT', 'Coo', 'o+T'] },
  { name: 'Mirage Flats',   length: 1210, speed: 32, gap: 83, rows: ['TCo', 'oCC', 'o+T', 'CoT', 'oTo', 'CCo', 'o+o'] },
  { name: 'Redline Ridge',  length: 1350, speed: 34, gap: 81, rows: ['CoT', 'oTC', 'C+o', 'ToC', 'CCo', 'oCC', 'o+T'] },
  { name: 'Cinder Valley',  length: 1490, speed: 36, gap: 80, rows: ['oCT', 'CCo', 'T+o', 'oTT', 'ToC', 'CTo', 'o+C'] },
  { name: 'Last Light',     length: 1630, speed: 38, gap: 79, rows: ['CTo', 'ToC', '+CC', 'CTo', 'oCT', 'T+T', 'CCo'] },
  { name: 'Violet Divide',  length: 1770, speed: 40, gap: 77, rows: ['oTT', 'TCo', 'oCC', 'T+T', 'CCo', 'CoT', '+TT'] },
  { name: 'Midnight Cut',   length: 1920, speed: 42, gap: 75, rows: ['TTo', 'oTT', 'T+T', 'CTo', 'oTC', 'ToT', '+CT'] },
  { name: 'Horizon Line',   length: 2100, speed: 44, gap: 74, rows: ['oTT', 'TTo', 'T+T', 'TCo', '+TT', 'ToT', 'CCo'] },
];
