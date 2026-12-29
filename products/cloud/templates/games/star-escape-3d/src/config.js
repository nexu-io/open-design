export const TRACK = {
  lanes: 5,
  laneWidth: 2.45,
  limit: 5.55,
  steering: 13,
  hull: 3,
  grace: 1.1,
  boostTime: 1.8,
  boostSpeed: 1.28,
  firstRow: 70,
  lookAhead: 190,
  sectorTail: 44,
};

export const PALETTES = {
  violet: { rail: 0x9c76ff, secondary: 0x54eaff, fog: 0x231746 },
  cobalt: { rail: 0x568bff, secondary: 0x60fff1, fog: 0x13284d },
  solar: { rail: 0xff9774, secondary: 0xffda84, fog: 0x412040 },
  jade: { rail: 0x41ffd1, secondary: 0x80adff, fog: 0x103a43 },
  nova: { rail: 0xf57cff, secondary: 0x8d96ff, fog: 0x31174d },
};

// Read each row left to right. R is rock, X is barrier, + is charge, . is open.
// Wave spacing, cruise speed, and hardware density change independently per sector.
export const LEVELS = [
  { name: 'Violet Belt', palette: 'violet', speed: 32, gap: 50, rows: [
    'R.+.R', '..R+.', '.+..R', 'RX.+.', '..+XR', '.+R..', 'R..+R', '..X.+', '.+..R', 'X.+.X',
  ] },
  { name: 'Cobalt Drift', palette: 'cobalt', speed: 35, gap: 49, rows: [
    '..+RR', '.R+..', 'RR.+.', 'X..+R', '..X.+', '.+X.R', 'R.+XX', 'R..+.', '.+..X', 'XR+RX',
  ] },
  { name: 'Solar Chicane', palette: 'solar', speed: 38, gap: 49, rows: [
    'X.+.X', 'XX.+.', 'R.R+X', '..+RR', '.+XX.', 'R.+.R', 'XX..+', 'R..+X', '.+X.X', 'X.+XR',
  ] },
  { name: 'Jade Narrows', palette: 'jade', speed: 41, gap: 48, rows: [
    'R.+.X', 'XX.+R', 'R.X.+', '.+X.X', '.+RXR', 'X.+RX', 'XX.+R', 'R.+.X', 'X+.XR', 'RX+XR',
  ] },
  { name: 'Mirror Relay', palette: 'nova', speed: 44, gap: 47, rows: [
    '.+R.X', 'X.+XR', 'RR.+X', 'X.X.+', 'R..+X', 'XR+.X', '.+XXR', 'RX+.X', 'XR.+R', 'RX+XR',
  ] },
  { name: 'Ion Weave', palette: 'cobalt', speed: 47, gap: 46, rows: [
    'RX+.X', 'XR.+X', 'XXX.+', 'XR.+R', 'X.+RX', '.+XXX', 'R.+XR', 'XR.+X', 'XX+RX', 'X+.XX', 'RX+XR',
  ] },
  { name: 'Ember Spires', palette: 'solar', speed: 50, gap: 45, rows: [
    'XR+XR', 'X+XRR', '+.XRX', '.+XRX', 'XR+.X', 'RX.+X', 'XRXX+', 'XX.+X', 'X.+RX', '.+XRX', 'RX+XR',
  ] },
  { name: 'Ghost Circuit', palette: 'jade', speed: 53, gap: 44, rows: [
    'XX+XX', 'X+.RX', '+.RRX', 'RX+XX', 'XX.+R', 'RX.X+', 'XX.+X', 'X.+XR', 'X+XRX', 'XR+XX', 'XX.+R',
  ] },
  { name: 'Nova Funnel', palette: 'nova', speed: 55, gap: 42, rows: [
    'XX+XX', 'X+.XX', 'XX+RX', 'XR.+X', 'XXXX+', 'XR.+X', 'XX+XX', 'X+.RX', '+XXRX', 'X+.XX', 'XX+XX', 'RX.+X',
  ] },
  { name: 'Event Horizon', palette: 'violet', speed: 58, gap: 41, rows: [
    'XX+XX', 'XXR+X', 'XXX.+', 'XXX+X', 'XX+XX', 'X+XXX', '+XXXX', 'X+XXX', 'XX+XX', 'XXX+X', 'XX+XX', 'X+XXX', 'XX+XX',
  ] },
];

export function laneX(lane) {
  return (lane - (TRACK.lanes - 1) / 2) * TRACK.laneWidth;
}

export function sectorLength(level) {
  return TRACK.firstRow + (level.rows.length - 1) * level.gap + TRACK.sectorTail;
}
