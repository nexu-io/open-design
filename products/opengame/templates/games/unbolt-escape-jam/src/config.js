// Board addresses run A–E left to right and 1–5 top to bottom.
// Plate order runs back to front. A shared address is a through-bolt.
export const COLORS = {
  mint: { name: 'Jade', light: '#d2ffe5', face: '#63d7ad', shade: '#187965', dark: '#104b43', mark: 'dot' },
  brass: { name: 'Amber', light: '#fff0b4', face: '#f4b957', shade: '#a85b23', dark: '#653719', mark: 'line' },
  coral: { name: 'Coral', light: '#ffd7cc', face: '#f08d79', shade: '#ae4d4a', dark: '#6a3339', mark: 'cross' },
  ice: { name: 'Blue', light: '#e2f1ff', face: '#89b7ed', shade: '#415e9f', dark: '#293750', mark: 'diamond' },
};

export const RULES = {
  boltRadius: 15,
  moveSeconds: .24,
  dropSeconds: .57,
  boltPoints: 100,
  platePoints: 250,
  chainPoints: 125,
  storageSlot: 'unbolt-escape-jam.v2',
};

const plate = (color, ...pins) => ({ color, pins });
const stage = (name, bays, plates, colors = {}) => ({ name, bays, plates, colors });

export const LEVELS = [
  stage('First Turn', ['any', 'any', 'any'], [
    plate('mint', 'A2', 'C2', 'E2'),
    plate('brass', 'B4', 'D4'),
  ], { C2: 'brass' }),
  stage('Cross Slide', ['any', 'mint', 'brass'], [
    plate('ice', 'A3', 'E3'),
    plate('mint', 'B1', 'B3', 'B5'),
    plate('brass', 'D2', 'D4'),
  ], { B3: 'brass', E3: 'mint' }),
  stage('Split Pins', ['any', 'mint', 'brass'], [
    plate('mint', 'A2', 'C2', 'E2'),
    plate('brass', 'C2', 'C4'),
    plate('mint', 'A4', 'C4', 'E4'),
  ], { C2: 'brass', C4: 'brass', E2: 'brass', E4: 'brass' }),
  stage('Cross Brace', ['mint', 'any', 'brass'], [
    plate('mint', 'C1', 'C3', 'C5'),
    plate('brass', 'A3', 'E3'),
    plate('mint', 'A1', 'B2'),
    plate('brass', 'D4', 'E5'),
  ], { E3: 'mint', C3: 'brass' }),
  stage('Double Catch', ['any', 'mint', 'brass', 'coral'], [
    plate('mint', 'A2', 'C2', 'E2'),
    plate('coral', 'A4', 'C4', 'E4'),
    plate('brass', 'C2', 'C4'),
    plate('coral', 'A1', 'E5'),
  ], { C2: 'mint', C4: 'coral', E5: 'brass', A4: 'brass', E2: 'brass' }),
  stage('Sidewinder', ['coral', 'any', 'ice', 'brass'], [
    plate('ice', 'A3', 'C3', 'E3'),
    plate('coral', 'B1', 'B3', 'B5'),
    plate('brass', 'B5', 'D5'),
    plate('ice', 'D2', 'D4'),
  ], { C3: 'brass', E3: 'ice', B3: 'brass', B5: 'coral', D5: 'ice', D4: 'ice' }),
  stage('Lockstep', ['any', 'mint', 'ice', 'coral'], [
    plate('mint', 'A2', 'C2', 'E2'),
    plate('ice', 'A4', 'C4', 'E4'),
    plate('mint', 'A2', 'A4'),
    plate('ice', 'E2', 'E4'),
    plate('coral', 'B1', 'D3'),
  ], { C2: 'coral', C4: 'coral', E2: 'ice', E4: 'mint' }),
  stage('Counterweight', ['ice', 'any', 'coral', 'brass'], [
    plate('ice', 'A1', 'C3', 'E5'),
    plate('coral', 'E1', 'C3', 'A5'),
    plate('brass', 'A3', 'E3'),
    plate('ice', 'B2', 'B4'),
    plate('coral', 'D2', 'D4'),
  ], { C3: 'ice', E5: 'brass', E1: 'brass', B4: 'brass', D2: 'ice' }),
  stage('Interlock', ['any', 'mint', 'ice', 'coral', 'brass'], [
    plate('brass', 'A1', 'C1', 'E1'),
    plate('ice', 'A5', 'C5', 'E5'),
    plate('mint', 'A1', 'A3', 'A5'),
    plate('ice', 'E1', 'E3', 'E5'),
    plate('coral', 'A3', 'C3', 'E3'),
    plate('brass', 'B2', 'D4'),
  ], { A5: 'ice', E1: 'coral', E5: 'mint', A3: 'brass', E3: 'ice', D4: 'mint' }),
  stage('The Last Seal', ['coral', 'ice', 'any', 'brass', 'mint'], [
    plate('mint', 'A1', 'C1', 'E1'),
    plate('ice', 'A5', 'C5', 'E5'),
    plate('coral', 'A1', 'C3', 'E5'),
    plate('brass', 'E1', 'C3', 'A5'),
    plate('ice', 'A2', 'E2'),
    plate('brass', 'A4', 'E4'),
    plate('coral', 'B3', 'D3'),
  ], { C1: 'ice', C5: 'mint', A1: 'coral', E5: 'brass', C3: 'coral', A5: 'brass', E1: 'mint', A2: 'coral', E4: 'ice', B3: 'brass' }),
];

export const BOARD = { width: 360, height: 440 };
export const pinPoint = id => ({
  x: 56 + (id.charCodeAt(0) - 65) * 62,
  y: 70 + (Number(id[1]) - 1) * 60,
});
export const bayPoint = (index, length) => ({ x: 180 + (index - (length - 1) / 2) * 58, y: 383 });

export const getPins = level => {
  const pins = new Map();
  for (const { color, pins: addresses } of level.plates) {
    for (const id of addresses) pins.set(id, level.colors[id] ?? pins.get(id) ?? color);
  }
  return pins;
};
