// Playfield geometry is expressed in logical pixels on a 9:16 canvas.
export const FIELD = {
  width: 396, height: 704, left: 31, right: 365, top: 104,
  paddleY: 629, paddleHeight: 12, paddleWidth: 79, wideWidth: 121,
  brickY: 117, brickHeight: 17, brickGap: 5, ballRadius: 5.2,
};

export const RULES = {
  lives: 3, baseSpeed: 275, stageSpeed: 13, maxSpeed: 470,
  paddleSpeed: 1700, keyboardSpeed: 480, comboSeconds: 2.4,
  dropSpeed: 133, wideSeconds: 12, maxBalls: 5,
  step: 1 / 240, maxFrame: 0.04, serveDelay: 0.65,
};

export const PALETTE = [
  { light: '#ffa4f4', face: '#e34bc9', shade: '#85196c' },
  { light: '#e1b5ff', face: '#a773f6', shade: '#5023a6' },
  { light: '#b2c6ff', face: '#6988fa', shade: '#283ca9' },
  { light: '#a6ffff', face: '#42cbe3', shade: '#14758e' },
  { light: '#c5ffe1', face: '#53dfa5', shade: '#208961' },
  { light: '#ffe6b3', face: '#f0a75b', shade: '#9d4b39' },
  { light: '#ffc5d3', face: '#ed6d98', shade: '#a43062' },
];

// Each string is a row from left to right. Dots are gaps, 1–3 are hit points,
// M releases multiball, and W releases a temporary wide paddle.
export const LEVELS = [
  { name: 'First Light', colors: [0, 1, 2, 3, 4], rows: [
    '..1111..', '.111111.', '111M1111', '.1111W1.', '..1111..',
  ] },
  { name: 'Split Circuit', colors: [2, 3, 3, 4, 5], rows: [
    '111..111', '1W1..1M1', '111..111', '.111111.', '..1111..',
  ] },
  { name: 'Pink Voltage', colors: [6, 0, 1, 2, 3, 0], rows: [
    '.221122.', '21111112', '111MM111', '.111111.', '..1W11..', '...11...',
  ] },
  { name: 'Switchback', colors: [5, 6, 0, 1, 2, 3, 4], rows: [
    '2111111W', '11......', '112211..', '...11...', '..11M211', '......11', 'W1111112',
  ] },
  { name: 'Prism Gate', colors: [2, 1, 0, 6, 5, 3, 2], rows: [
    '22222222', '21....12', '21.11.12', '21.MW.12', '21.11.12', '21....12', '222..222',
  ] },
  { name: 'Crossfire', colors: [6, 5, 4, 3, 2, 1, 0], rows: [
    '22....22', '.22..22.', '..2112..', '11W11M11', '..2112..', '.22..22.', '22....22',
  ] },
  { name: 'Twin Reactors', colors: [4, 3, 2, 1, 0, 6, 5], rows: [
    '222..222', '2M2..2W2', '232..232', '11111111', '232..232', '2W2..2M2', '222..222',
  ] },
  { name: 'Ion Spiral', colors: [1, 2, 3, 4, 5, 6, 0, 1], rows: [
    '33333333', '3M.....2', '3.2222.2', '3.2..2.2', '3.2W.2.2', '3.2112.2', '3......2', '33332222',
  ] },
  { name: 'Laser Cathedral', colors: [5, 5, 6, 6, 0, 0, 1, 2], rows: [
    '...33...', '..3223..', '.32MM23.', '32111123', '32.22.23', '32W..W23', '32.22.23', '32111123',
  ] },
  { name: 'Neon Core', colors: [0, 6, 5, 4, 3, 2, 1, 0], rows: [
    '33333333', '32222223', '32M22M23', '32233223', '32233223', '32W22W23', '32222223', '333..333',
  ] },
];

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
