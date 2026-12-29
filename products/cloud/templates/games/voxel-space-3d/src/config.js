export const COLORS = {
  rose: { name: 'Guava', hex: '#fb6489' },
  honey: { name: 'Sunbeam', hex: '#ffc956' },
  mint: { name: 'Mint', hex: '#62dab1' },
  sky: { name: 'Lagoon', hex: '#66baef' },
  lilac: { name: 'Orchid', hex: '#a58bf5' },
  pearl: { name: 'Pearl', hex: '#fff4d9' },
  leaf: { name: 'Fern', hex: '#59ae78' },
  coral: { name: 'Papaya', hex: '#f99560' },
  soil: { name: 'Clay', hex: '#b47c70' },
  dusk: { name: 'Shale', hex: '#766a9c' },
};

export const PALETTE = ['rose', 'honey', 'mint', 'sky', 'lilac', 'pearl'];
export const BOUNDS = { x: 3, z: 2, height: 6 };
export const VIEWS = { azimuth: 0.54, elevation: 0.49, minZoom: 0.72, maxZoom: 1.38 };

const symbols = { R: 'rose', Y: 'honey', G: 'mint', B: 'sky', V: 'lilac', W: 'pearl', O: 'coral' };

export const cellId = (x, y, z) => [x, y, z].join(',');
export const voxel = (x, y, z, color) => ({ x, y, z, color, id: cellId(x, y, z) });

// Art is drawn front-on, from the highest row down. Repairs are numbered left to right.
function stage(name, setting, rows, repairs, extras = [], debris = [], ground = 'mint') {
  const target = rows.flatMap((row, index) => [...row].flatMap((symbol, column) =>
    symbols[symbol] ? [voxel(column - Math.floor(row.length / 2), rows.length - index - 1, 0, symbols[symbol])] : [],
  ));
  target.push(...extras.map((args) => voxel(...args)));
  return {
    name, setting, target, ground,
    missing: repairs.map((index) => target[index].id),
    debris: debris.map((args) => voxel(...args, 'dusk')),
  };
}

export const STAGES = [
  stage('Heartbloom', 'Cloud Garden', ['.RR.RR.', 'RRRRRRR', '.RRRRR.', '..RRR..', '...R...'], [2, 3, 10]),
  stage('Daybreak', 'Sunbeam Terrace', ['...Y...', '..YYY..', '.YYWYY.', '..YYY..', '...Y...'], [0, 1, 3, 6], [], [], 'honey'),
  stage('Tidepool', 'Lagoon Drift', ['.....B.', '...BB..', '.BBWBBB', 'B.BBBBB', '...BBB.'], [0, 2, 5, 7], [[0, 0, 1, 'sky'], [1, 0, 1, 'mint']], [[2, 2, 1]], 'sky'),
  stage('Jam Stack', 'Peach Orchard', ['..R.R..', '..RRR..', '.WWWWW.', '.OOOOO.', '.YYYYY.'], [0, 1, 4, 5, 7], [[0, 0, 1, 'honey'], [0, 1, 1, 'pearl']], [[-2, 2, 1]], 'coral'),
  stage('Moon Moth', 'Orchid Hollow', ['VV...VV', 'VVV.VVV', '.VVBVV.', '..VBV..', '...B...'], [0, 3, 6, 9, 12], [[0, 1, 1, 'sky']], [[1, 3, 1]], 'lilac'),
  stage('Sprout House', 'Fernbank', ['...G...', '..GGG..', '.GGGGG.', '.WYWYW.', '.WWRWW.'], [0, 2, 4, 7, 9, 11], [[-1, 0, 1, 'pearl'], [1, 0, 1, 'pearl']], [[2, 3, -1], [-2, 2, 1]], 'mint'),
  stage('Star Compass', 'Honey Dunes', ['...W...', '...Y...', 'YYYWYYY', '..YYY..', '..Y.Y..'], [0, 1, 2, 3, 6, 8, 13], [[0, 2, 1, 'pearl'], [0, 2, -1, 'honey']], [[-2, 2, 1], [2, 2, -1]], 'honey'),
  stage('Kite Signal', 'High Clouds', ['..BB...', '.BBWB..', '..WWB..', '...V...', '..V....', '...R...'], [0, 1, 3, 4, 6, 8, 10], [[0, 3, -1, 'sky'], [0, 2, 1, 'pearl']], [[-1, 4, 1], [1, 3, -1], [-1, 1, 1]], 'sky'),
  stage('Crown Reef', 'Coral Crown', ['R..Y..R', 'RRYYYRR', '.YWRWY.', '.YYYYY.', '..OOO..'], [0, 1, 2, 3, 6, 8, 10, 12], [[0, 1, 1, 'coral'], [0, 2, -1, 'rose']], [[-2, 2, 1], [2, 2, 1], [2, 3, -1]], 'coral'),
  stage('Nova Gate', 'Starlight Atoll', ['..VBV..', '.VWBWV.', 'VV...VV', 'VY...YV', 'WW...WW'], [0, 1, 2, 3, 4, 6, 8, 9, 12, 22], [[-2, 0, 1, 'pearl'], [2, 0, 1, 'pearl'], [0, 4, -1, 'sky'], [0, 4, 1, 'sky']], [[-2, 3, 1], [2, 3, 1], [-2, 2, -1], [2, 2, -1]], 'lilac'),
];
