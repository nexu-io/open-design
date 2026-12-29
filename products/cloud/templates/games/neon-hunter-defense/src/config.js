export const FIELD = { width: 1280, height: 720, x: 640, y: 367, radius: 55 };
export const PALETTE = {
  mint: '#69fbd5', ice: '#82d8ff', violet: '#a989ff', amber: '#ffd085',
  rose: '#ff779c', ink: '#080b1e', white: '#efffff',
};

export const ENEMIES = {
  rock:    { radius: 22, speed: 94,  hp: 2, damage: 1, points: 75,  shards: 1, color: PALETTE.amber },
  scout:   { radius: 18, speed: 139, hp: 1, damage: 1, points: 100, shards: 1, color: PALETTE.rose },
  frigate: { radius: 27, speed: 79,  hp: 5, damage: 2, points: 220, shards: 2, color: PALETTE.violet },
  warden:  { radius: 45, speed: 62,  hp: 16, damage: 3, points: 700, shards: 5, color: PALETTE.ice },
};

// Wave strings define the exact order of incoming units. Bearings are in degrees.
export const STAGES = [
  { name: 'First Light',   waves: ['RRRSR', 'RSRRSRS', 'RRSRSRSF'],       bearings: [-145, -30, 150, 32, 209, 320], cadence: .87, speed: 1 },
  { name: 'Dust Belt',     waves: ['RRRSRRR', 'RSRFRRSR', 'FRRSRSRRF'],   bearings: [-8, 194, 26, 163, 342], cadence: .79, speed: 1.06 },
  { name: 'Ghost Relay',   waves: ['SSRRSRS', 'SRSFSRSRS', 'FSRSSRSSF'],  bearings: [211, 325, 30, 154, 270], cadence: .72, speed: 1.1 },
  { name: 'Iron Meridian',waves: ['FRRFSRSR', 'RFSRFRSFR', 'FFRSRFSRF'], bearings: [176, 202, 350, 19, 266], cadence: .71, speed: 1.14 },
  { name: 'Zero Horizon', waves: ['WRSRRSR', 'SFRSSFRSS', 'WSRFRSSRF'],  bearings: [8, 156, 324, 209, 48], cadence: .69, speed: 1.17 },
  { name: 'Afterburn',     waves: ['SSRSRSSSS', 'FSRSSRSRSF', 'SSWSSFRSSF'], bearings: [323, 154, 206, 33, 282, 98], cadence: .61, speed: 1.23 },
  { name: 'Violet Siege',  waves: ['FRFRSSFRF', 'SFFRSRFFSS', 'WFRFSFRFSW'], bearings: [160, 192, 12, 336, 228, 48], cadence: .63, speed: 1.26 },
  { name: 'Twin Signals',  waves: ['WFRSSRFSS', 'WSSFRFSRSW', 'WSSFRFWSSRF'], bearings: [7, 185, 39, 217, 319, 145], cadence: .59, speed: 1.29 },
  { name: 'Night Engine',  waves: ['WFFRSSFSRF', 'SRFWSSFRFSW', 'FWSSFRSRWSSF'], bearings: [210, 338, 160, 32, 280, 78], cadence: .55, speed: 1.33 },
  { name: 'Event Horizon', waves: ['WRWFRSSRSRF', 'SSWFRWSSFRFW', 'WSFRWSSFRSWW'], bearings: [191, 327, 147, 18, 224, 49, 275], cadence: .49, speed: 1.38 },
];

export const UNIT = { R: 'rock', S: 'scout', F: 'frigate', W: 'warden' };

export const TREE = [
  { id: 'hull', name: 'Core Plating', description: '+1 starting integrity per rank', cost: 8, cap: 3 },
  { id: 'drive', name: 'Pulse Drive', description: 'Fires 9% faster per rank', cost: 12, cap: 3, requires: 'hull' },
  { id: 'force', name: 'Photon Forge', description: '+1 pulse damage per rank', cost: 18, cap: 2, requires: 'drive' },
];

export const MODS = [
  { id: 'focus', name: 'Photon Lance', description: '+1 damage and pierce 1 more target', color: PALETTE.ice },
  { id: 'spread', name: 'Prism Split', description: 'Fire 2 angled pulses with each shot', color: PALETTE.violet },
  { id: 'repair', name: 'Field Repair', description: 'Repair up to 3 integrity', color: PALETTE.mint },
  { id: 'tempo', name: 'Overclock', description: 'Fire 28% faster this run', color: PALETTE.amber },
];

export const STORAGE_SLOT = 'neon-hunter-defense.v2';
export const TUNING = {
  integrity: 8, fireInterval: .225, tapInterval: .11, pulseSpeed: 1120,
  comboTime: 1.7, waveLead: 1.1, maxFrame: .04,
};
