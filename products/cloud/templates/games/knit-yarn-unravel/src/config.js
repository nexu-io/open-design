export const VIEW = { width: 390, height: 744 };
export const RULES = { tray: 4, bays: 2, turns: 3, maxStep: 0.05 };
export const STORAGE_SLOT = 'knit-yarn-unravel.v2';

export const YARN = {
  r: { name: 'Coral', light: '#ffb5a6', mid: '#ee705b', dark: '#963b42', symbol: 'circle', note: 329.63 },
  g: { name: 'Honey', light: '#ffdf87', mid: '#eeaa42', dark: '#9e5b2b', symbol: 'diamond', note: 392 },
  t: { name: 'Mint', light: '#baf2c7', mid: '#67ba99', dark: '#326769', symbol: 'leaf', note: 440 },
  v: { name: 'Lilac', light: '#ead9ff', mid: '#ac8ad6', dark: '#634989', symbol: 'cross', note: 523.25 },
  c: { name: 'Sky', light: '#c5ebff', mid: '#73addc', dark: '#3c648d', symbol: 'bars', note: 587.33 },
  o: { name: 'Peach', light: '#ffd1a4', mid: '#e58d56', dark: '#9d4f37', symbol: 'arc', note: 659.25 },
};

// Each lane starts at its loose end. The spool order feeds two bays, three turns per spool.
const stage = (name, lanes, spools, solution) => ({ name, lanes, spools, solution });

export const LEVELS = [
  stage('First Swatch', ['rtv', 'rgv', 'rgt', 'gtv'], 'rgtv', '011202230133'),
  stage('Berry Patch', ['rgt', 'grr', 'rvr', 'vgt', 'vrt'], 'rvgrt', '022201331140344'),
  stage('Honeycomb', ['ggt', 'grtt', 'ggtv', 'trv', 'rgvt'], 'grgtvt', '001122440114223334'),
  stage('Tea Cozy', ['vrtc', 'rtgv', 'vtgv', 'tvcg', 'rttcv'], 'tvrgtcv', '022330012411440331244'),
  stage('Tidal Bloom', ['vctv', 'gtrv', 'ctvr', 'tcct', 'gctv', 'vgrc'], 'tcgvtrcv', '223331102453512500440145'),
  stage('Fox Mitts', ['oorgc', 'rgvtc', 'gogvc', 'rotv', 'gort', 'rogr'], 'orgovrgtc', '000130122130445545521233124'),
  stage('Moon Moth', ['cvtc', 'cvrvg', 'tvgrog', 'ttccg', 'gvvoc', 'tgrto'], 'vtcgvtrcgo', '223300112344400111252553523445'),
  stage('Star Quilt', ['vtcv', 'rgvgcv', 'ogvogcr', 'ogocc', 'ogrtrv', 'rctro'], 'gorvcgtovcr', '223331101233551004444522011442255'),
  stage('Wild Weave', ['grvvo', 'orgtcg', 'trrtcvc', 'trvcvo', 'togvgoc', 'rotcg'], 'rtorgcvtogvc', '222231135500100021112244543444553334'),
  stage('Heirloom', ['cogvcr', 'rvcrtor', 'gvorttvg', 'gvgtvcg', 'rcggoctr', 'rortog'], 'vgroctgrcovtgr', '223331122400142230441445000511332412553545'),
];
