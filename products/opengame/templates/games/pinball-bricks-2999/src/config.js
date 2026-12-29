export const BOARD = {
  width: 400, height: 720, left: 22, right: 378, ceiling: 104, floor: 641,
  radius: 3.6, speed: 690, interval: 0.036, maxVolley: 16, maxBalls: 240,
  columns: 9, gridX: 30, gridY: 119, columnStep: 38, rowStep: 34,
  brickWidth: 35, brickHeight: 29, danger: 616,
};

export const STAGE_COUNT = 2999;
export const RELAY_START = 2500;
export const STORAGE_SLOT = 'pinball-bricks-2999.v2';

export const PALETTE = [
  { light: '#70f9ff', face: '#29b8d5', base: '#135a8e', glow: '#36e6ff' },
  { light: '#91adff', face: '#5c73ee', base: '#373aa5', glow: '#7e8dff' },
  { light: '#e6a5ff', face: '#a050e8', base: '#552797', glow: '#cc85ff' },
  { light: '#ffa6e0', face: '#df53a2', base: '#8e295c', glow: '#fc80ca' },
  { light: '#ffd4a0', face: '#f28965', base: '#a9424b', glow: '#ffad74' },
];

// A digit is a brick strength tier. "+" grants balls on contact and "." leaves a lane.
export const STAGES = [
  { name: 'First Light', balls: 18, power: 2, rows: [
    '.112.211.', '12..+..21', '.1222221.', '...1.1...',
  ], reserve: ['.1..2..1.', '..1.+.1..', '.1.222.1.'] },
  { name: 'Glass Circuit', balls: 21, power: 2, rows: [
    '22.111.22', '2..2+2..2', '..3...3..', '12..2..21', '.2.....2.',
  ], reserve: ['2..121..2', '.1..+..1.', '..22322..'] },
  { name: 'Split Signal', balls: 24, power: 3, rows: [
    '321...123', '21.2.2.12', '1..3+3..1', '...2.2...', '12.....21',
  ], reserve: ['.22...22.', '23..+..32', '..2.3.2..', '...2.2...'] },
  { name: 'Top Spin', balls: 27, power: 3, rows: [
    '2.34443.2', '2.3...3.2', '2.+.4.+.2', '2.3...3.2', '2..333..2',
  ], reserve: ['.2.3.3.2.', '...343...', '.22.+.22.', '2.......2'] },
  { name: 'Prism Gate', balls: 30, power: 4, rows: [
    '443...344', '.34.5.43.', '..3.4.3..', '2..+++..2', '.23...32.', '..23332..',
  ], reserve: ['.3.....3.', '33.4.4.33', '2...+...2', '..23.32..', '...343...'] },
  { name: 'Cross Current', balls: 33, power: 4, rows: [
    '5...3...5', '.54.3.45.', '..4.+.4..', '33.454.33', '..4.+.4..', '.43...34.',
  ], reserve: ['..33.33..', '34..+..43', '.3.454.3.', '43.....34', '...323...'] },
  { name: 'Pink Matter', balls: 37, power: 5, rows: [
    '444.6.444', '5.5.6.5.5', '4.+...+.4', '43.5.5.34', '.4.5.5.4.', '..2.+.2..',
  ], reserve: ['..3.3.3..', '.44.5.44.', '3..5+5..3', '.3.....3.', '4..343..4', '..33333..'] },
  { name: 'Mirror Storm', balls: 42, power: 5, rows: [
    '65.444.56', '5.+...+.5', '..55655..', '4.4.6.4.4', '.4.575.4.', '3.3...3.3', '...3+3...',
  ], reserve: ['..4.5.4..', '3.3...3.3', '45..+..54', '.4.565.4.', '43.....34', '..4.4.4..'] },
  { name: 'Heat Bloom', balls: 47, power: 6, rows: [
    '6.6.8.6.6', '.6.777.6.', '5.6.+.6.5', '.5.686.5.', '5.+...+.5', '.54.6.45.', '..4...4..',
  ], reserve: ['4.4.5.4.4', '.54...45.', '4..5+5..4', '..56765..', '5.......5', '.44.5.44.', '...555...'] },
  { name: 'Crown Chamber', balls: 54, power: 6, rows: [
    '7.78887.7', '7.6...6.7', '65.+8+.56', '6.6.8.6.6', '.6..+..6.', '..56665..', '5..4.4..5',
  ], reserve: ['..65.56..', '5..6+6..5', '.5.787.5.', '56.....65', '..55655..', '5...+...5', '.5.666.5.', '...565...'] },
];

export function stageFor(number) {
  if (number <= STAGES.length) return STAGES[number - 1];
  const cycle = number - STAGES.length;
  const base = STAGES[cycle % STAGES.length];
  let seed = (number * 2654435761) >>> 0;
  const roll = limit => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 4294967296 * limit);
  };
  const reshape = (line, index) => {
    const shift = roll(line.length);
    const shifted = line.slice(shift) + line.slice(0, shift);
    return [...shifted].map((cell, column) =>
      cell === '.' && (index + column + roll(4)) % 7 === 0 ? String(2 + roll(4)) : cell,
    ).join('');
  };
  const reserveCount = Math.min(34, 6 + Math.floor(cycle / 24));
  if (number >= RELAY_START) {
    // The center lane leads to a roof relay. The gaps elsewhere vary by stage.
    const vaultRow = () => {
      const gap = roll(8);
      return Array.from({ length: BOARD.columns }, (_, col) =>
        col === 4 || col === gap + Number(gap >= 4) ? '.' : '1').join('');
    };
    return {
      name: 'Relay Vault', balls: Math.min(185, 142 + Math.floor((number - RELAY_START) / 10)),
      power: 1, rows: Array.from({ length: 6 }, vaultRow),
      reserve: Array.from({ length: reserveCount }, vaultRow), relay: true,
    };
  }
  return {
    name: base.name + ' / Remix',
    balls: Math.min(180, 35 + Math.floor(cycle / 13)),
    power: Math.min(16, 4 + Math.floor(cycle / 120)),
    rows: base.rows.map(reshape),
    reserve: Array.from({ length: reserveCount }, (_, i) => reshape(base.reserve[i % base.reserve.length], i)),
  };
}
