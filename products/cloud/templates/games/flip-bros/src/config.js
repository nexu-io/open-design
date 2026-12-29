export const VIEW = { width: 1280, height: 720 };
export const TRACK = {
  playerX: 272,
  centers: [302, 456],
  offset: 39,
  firstGate: 720,
  gateWidth: 61,
  pickupLead: 108,
  finishLead: 230,
  flipSeconds: 0.24,
  shields: 3
};

export const PALETTE = {
  ink: '#101633',
  deep: '#172344',
  rail: '#262653',
  blue: { light: '#c1fff1', main: '#45e8d3', dark: '#0a8eaa', rim: '#064966' },
  gold: { light: '#fff5be', main: '#ffca56', dark: '#f17932', rim: '#974437' },
  gate: { light: '#ffd0e5', main: '#ff759d', dark: '#ae4072', rim: '#5c285b' },
  sky: ['#4a75b2', '#8ed1e6', '#f9e3b0']
};

// O = outer openings, I = inner openings, . = open sky.
// Every gate has a flight ring on its safe side.
export const LEVELS = [
  { name: 'Cloudbreak', speed: 280, spacing: 335, route: 'OOI.IOIO', tint: '#457fc2' },
  { name: 'Sunlit Ridge', speed: 303, spacing: 320, route: 'IOOII.OIOI', tint: '#897bc4' },
  { name: 'Crosswind', speed: 326, spacing: 305, route: 'OIO.IIOOIOI', tint: '#4486af' },
  { name: 'Dayglow', speed: 350, spacing: 289, route: 'IIOIO.OIIOIO', tint: '#c98678' },
  { name: 'Jetstream', speed: 375, spacing: 274, route: 'OIOI.OIOOIIOI', tint: '#5e81c8' },
  { name: 'High Voltage', speed: 400, spacing: 260, route: 'IOIIOOI.IOIOIO', tint: '#536bc1' },
  { name: 'Moonrise', speed: 426, spacing: 245, route: 'OOIOIOIIOO.IOIO', tint: '#7867be' },
  { name: 'Aurora Run', speed: 454, spacing: 234, route: 'IIOIOIO.OOIIOIOI', tint: '#3d8d9e' },
  { name: 'Night Current', speed: 484, spacing: 225, route: 'OIOIIOOIOIO.IIIOI', tint: '#6261a8' },
  { name: 'The Crown', speed: 515, spacing: 218, route: 'IOIOIOOIIO.IOIOIOOI', tint: '#ae75a8' }
];
