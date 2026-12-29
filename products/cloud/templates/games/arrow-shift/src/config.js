export const DIRECTIONS = {
  R: { x: 1, y: 0, angle: 0, name: 'Right', light: '#75bdff', mid: '#3684ef', dark: '#1c51b0' },
  D: { x: 0, y: 1, angle: Math.PI / 2, name: 'Down', light: '#c0a8ff', mid: '#8a62e7', dark: '#6040a7' },
  L: { x: -1, y: 0, angle: Math.PI, name: 'Left', light: '#68e6d4', mid: '#22ae9c', dark: '#107a75' },
  U: { x: 0, y: -1, angle: -Math.PI / 2, name: 'Up', light: '#ffd890', mid: '#ec9b42', dark: '#a55f23' },
};

export const SETTINGS = {
  maxFrame: 0.05,
  slideTime: 0.27,
  swipeDistance: 18,
  maxPixelRatio: 2,
  storageSlot: 'arrow-shift.progress.v2',
  matchPoints: 100,
  clearPoints: 500,
};

// A shift is a direction followed by a one-based row or column number.
// The authored scramble is reversed to verify that every stage can be solved.
export const LEVELS = [
  { name: 'First Shift', target: ['RUR', 'DLL', 'URD'], scramble: 'R2', par: 1, budget: 8 },
  { name: 'Cross Current', target: ['URL', 'DUR', 'LDR'], scramble: 'L1 U2', par: 2, budget: 9 },
  { name: 'Switchback', target: ['RRU', 'LDU', 'LDD'], scramble: 'U1 R3 D2', par: 3, budget: 10 },
  { name: 'Side Street', target: ['URLD', 'RUUL', 'DLDR', 'LRDU'], scramble: 'R2 U3 L4 D1', par: 4, budget: 13 },
  { name: 'Traffic Loop', target: ['RRDD', 'RULD', 'ULDR', 'ULRL'], scramble: 'L3 U1 R1 D4 R4', par: 5, budget: 15 },
  { name: 'Double Take', target: ['ULUR', 'RDDR', 'DLUL', 'LRDU'], scramble: 'D3 R2 U4 L3 D1 R1', par: 6, budget: 16 },
  { name: 'Slipstream', target: ['RDLU', 'URDL', 'LURD', 'DLUR'], scramble: 'U2 R4 D1 L3 U4 R1 D3', par: 7, budget: 18 },
  { name: 'Gridlock', target: ['URRDL', 'LUDLR', 'DLRRU', 'RUDDL', 'LDRUU'], scramble: 'D4 L2 U1 R3 U3 L5 D2 R1', par: 8, budget: 21 },
  { name: 'Counterflow', target: ['UDLRD', 'ULDRR', 'RRUDL', 'DLLUR', 'DRLUU'], scramble: 'R4 U2 L1 D5 L3 D4 R2 U1 L5 R4', par: 10, budget: 24 },
  { name: 'Final Pattern', target: ['URLDU', 'DULRR', 'RDLUL', 'LRUDD', 'DLRUR'], scramble: 'U3 R2 D1 L4 U5 R5 D2 R3 U4 L1 U1 R4', par: 12, budget: 27 },
];
