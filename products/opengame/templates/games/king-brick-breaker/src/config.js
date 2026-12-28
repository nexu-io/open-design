export const FIELD = {
  width: 390, height: 693, left: 28, right: 362, ceiling: 107, floor: 602,
  radius: 3.4, speed: 665, spacing: 0.031, descent: 32, danger: 550,
  shotLimit: 10, maxAngle: 1.40,
};

export const GRID = { x: 38, y: 165, column: 46, row: 40, width: 38, height: 33 };

export const GEMS = [
  ['#abfff1', '#46dfbd', '#147d86', '#124a60'],
  ['#b5e5ff', '#55b5ff', '#365ab4', '#263876'],
  ['#e9d3ff', '#b087fe', '#6644ba', '#482b7c'],
  ['#ffd59f', '#ffc06c', '#bd623d', '#763747'],
  ['#ffc6d4', '#ff809e', '#ba406e', '#732c62'],
];

export const STAGES = [
  { name: 'First Light', balls: 20, armor: 2, rows: ['..121..', '.12.21.', '1.....1'] },
  { name: 'Twin Gates', balls: 26, armor: 3, rows: ['12...21', '23...32', '.1...1.', '..2.2..'] },
  { name: 'The Crown', balls: 32, armor: 4, rows: ['2..3..2', '31.2.13', '.23.32.', '..121..'] },
  { name: 'Switchback', balls: 37, armor: 5, rows: ['.1234..', '....21.', '..4321.', '.12....', '..134..'] },
  { name: 'Prism Vault', balls: 42, armor: 6, rows: ['..232..', '.2...2.', '34.5.43', '.2...2.', '..232..'] },
  { name: 'Afterimage', balls: 48, armor: 7, rows: ['1.232.1', '.4...4.', '23.5.32', '..4.4..', '12...21'] },
  { name: 'Deep Orbit', balls: 52, armor: 8, rows: ['.23432.', '2.....2', '3.5.5.3', '2.....2', '.23432.', '1..3..1'] },
  { name: 'Glass Citadel', balls: 56, armor: 9, spacing: .021, rows: ['34...43', '2.444.2', '3.5.5.3', '2..6..2', '.2...2.', '..232..'] },
  { name: 'Black Meridian', balls: 60, armor: 10, spacing: .019, rows: ['2..6..2', '.35.53.', '4.....4', '.6.5.6.', '4.....4', '234.432'] },
  { name: 'King’s Keep', balls: 64, armor: 11, spacing: .016, offset: 20, rows: ['.24642.', '.35.53.', '..5.5..', '.6.5.6.', '.4...4.', '..4.4..'] },
];
