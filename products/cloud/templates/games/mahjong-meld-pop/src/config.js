export const TRAY_SIZE = 7;
export const CHAIN_SECONDS = 5;
export const BOOSTERS = { undo: 3, shuffle: 2 };

export const PALETTE = {
  ivory: '#fff2cf',
  edge: '#e1bb79',
  jade: '#218d66',
  darkJade: '#11604a',
  gold: '#ffe0a0',
  ruby: '#a92f32',
  ink: '#215278'
};

export const FACES = [
  { name: 'Red dragon', glyph: '中', color: PALETTE.ruby },
  { name: 'Four circles', pips: 4, color: PALETTE.ink },
  { name: 'Three bamboo', bamboo: 3, color: '#237b51' },
  { name: 'Green dragon', glyph: '發', color: '#237b51' },
  { name: 'One circle', pips: 1, color: PALETTE.ruby },
  { name: 'South wind', glyph: '南', color: PALETTE.ink },
  { name: 'Five circles', pips: 5, color: PALETTE.ink },
  { name: 'Two bamboo', bamboo: 2, color: '#237b51' },
  { name: 'East wind', glyph: '東', color: PALETTE.ruby },
  { name: 'Six circles', pips: 6, color: '#237b51' },
  { name: 'North wind', glyph: '北', color: PALETTE.ink },
  { name: 'White dragon', frame: true, color: PALETTE.ink }
];

// Each X is one tile. Layers share a centered grid and are listed bottom to top.
export const LEVELS = [
  { name: 'Tea Garden', seed: 21, mix: 1, kinds: 4, layers: [
    ['.XX.', 'XXXX', 'XXXX', '.XX.']
  ] },
  { name: 'Jade Steps', seed: 75, mix: 2, kinds: 5, layers: [
    ['.XXXX.', '.XXXX.', '.XXXX.'], ['......', '..XXX.', '......']
  ] },
  { name: 'Lotus Pond', seed: 34, mix: 2, kinds: 6, layers: [
    ['.XXXX.', 'XX..XX', 'XX..XX', '.XXXX.'], ['......', '..XX..', '......', '......']
  ] },
  { name: 'Lantern Walk', seed: 86, mix: 2, kinds: 7, layers: [
    ['X.XX.X', 'XXXXXX', 'XXXXXX', 'X.XX.X'], ['......', '..X...', '......', '......']
  ] },
  { name: 'Bamboo Gate', seed: 117, mix: 2, kinds: 8, layers: [
    ['XX..XX', 'XXXXXX', 'XXXXXX', 'XX..XX'], ['......', '.XXXX.', '......', '......']
  ] },
  { name: 'Red Pavilion', seed: 46, mix: 3, kinds: 9, layers: [
    ['.XXXX.', 'XXXXXX', 'XXXXXX', 'XXXXXX', '.XXXX.'], ['......', '..XX..', '..XX..', '......', '......']
  ] },
  { name: 'Moon Bridge', seed: 97, mix: 3, kinds: 10, layers: [
    ['XX..XX', 'XXXXXX', 'XXXXXX', 'XXXXXX', 'XX..XX'], ['......', '.X..X.', '..XX..', '.X..X.', '......'], ['......', '......', '..X...', '......', '......']
  ] },
  { name: 'Cloud Courtyard', seed: 58, mix: 3, kinds: 11, layers: [
    ['XXXXXX', 'XXXXXX', 'XX..XX', 'XXXXXX', 'XXXXXX'], ['......', '.XXXX.', '.XXXX.', '......', '......']
  ] },
  { name: 'Dragon Terrace', seed: 73, mix: 3, kinds: 12, layers: [
    ['.XXXX.', 'XXXXXX', 'XXXXXX', 'XXXXXX', '.XXXX.'], ['......', '.XXXX.', '.XXXX.', '.XXXX.', '......'], ['......', '......', '..X...', '......', '......']
  ] },
  { name: 'Golden Summit', seed: 42, mix: 3, kinds: 12, layers: [
    ['XXXXXX', 'XXXXXX', 'XXXXXX', 'XXXXXX', 'XXXXXX'], ['......', '.XXXX.', '.XXXX.', '.XXXX.', '......'], ['......', '..XX..', '..XX..', '..XX..', '......']
  ] }
];
