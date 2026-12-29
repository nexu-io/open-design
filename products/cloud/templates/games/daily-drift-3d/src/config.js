export const LANES = [-3.25, 0, 3.25];
export const ROAD = { halfWidth: 5.15, steeringLimit: 4.18, segment: 12, sight: 300 };
export const RACE = {
  acceleration: 17,
  turboSpeed: 18,
  turboTime: 2.35,
  padWidth: 1.22,
  collisionWidth: 1.16,
  driftThreshold: 3.8,
  cratePrice: 120,
  metersPerUnit: 2,
};
export const CARS = [
  { name: 'Kestrel', color: 0xf3464b, trim: '#ff7767', speed: 37, grip: 8.4 },
  { name: 'Mistral', color: 0xffb647, trim: '#ffd170', speed: 39, grip: 9.2 },
  { name: 'Tempest', color: 0x20cebf, trim: '#64fbe4', speed: 41, grip: 10 },
  { name: 'Solstice', color: 0xa48aff, trim: '#c1acff', speed: 43, grip: 10.8 },
];
export const PALETTES = {
  bay: { road: 0x424456, shoulder: 0xe7a878, land: 0xf0b582, water: 0x279da8, walls: [0xffcd9b,0xe58e89,0xf4e0ae], fog: 0xffbd92 },
  dunes: { road: 0x555062, shoulder: 0xe0a879, land: 0xdf9a65, water: 0x72a8b4, walls: [0xf7d09e,0xcf936e,0xf5bc97], fog: 0xffc49a },
  metro: { road: 0x3d4056, shoulder: 0xb99c98, land: 0xe7ad92, water: 0x5896b7, walls: [0xe4afa8,0x958bab,0xf0c0a6], fog: 0xf5b4a5 },
  palms: { road: 0x41515a, shoulder: 0xd4ae8d, land: 0xe6bf8e, water: 0x379d9e, walls: [0xfcd8a5,0x9dbea6,0xf29c87], fog: 0xffc69f },
};

// Sweeps are [distance as a fraction of the course, lateral offset].
export const STAGES = [
  { name: 'Mirage Bay',      area: 'COASTAL CIRCUIT', length: 940,  rival: 39.0, density: 0, palette: 'bay',   sweeps: [[0,0],[.22,0],[.48,11],[.72,-5],[1,0]], pads: [0,1,1,2,0,2,1] },
  { name: 'Salt Flats',      area: 'DUNE CIRCUIT',    length: 1020, rival: 39.3, density: 1, palette: 'dunes', sweeps: [[0,0],[.25,-12],[.53,-12],[.76,13],[1,8]], pads: [2,1,0,2,1,0,2] },
  { name: 'Palm Exchange',   area: 'GARDEN CIRCUIT',  length: 1080, rival: 39.6, density: 1, palette: 'palms', sweeps: [[0,0],[.24,13],[.50,-10],[.73,15],[1,7]], pads: [1,0,2,1,2,0,1] },
  { name: 'Market Mile',     area: 'CITY CIRCUIT',    length: 1160, rival: 39.9, density: 2, palette: 'metro', sweeps: [[0,0],[.18,17],[.39,10],[.65,-14],[.82,-14],[1,0]], pads: [0,2,0,1,2,1,0] },
  { name: 'Coral Overpass',  area: 'COASTAL CIRCUIT', length: 1220, rival: 40.2, density: 2, palette: 'bay',   sweeps: [[0,0],[.26,-17],[.48,15],[.69,18],[.84,-12],[1,0]], pads: [2,0,1,2,0,1,2] },
  { name: 'Copper Canyon',   area: 'DUNE CIRCUIT',    length: 1300, rival: 40.5, density: 2, palette: 'dunes', sweeps: [[0,0],[.18,15],[.36,-19],[.59,17],[.83,-12],[1,5]], pads: [1,2,1,0,2,0,1] },
  { name: 'Orchid Park',     area: 'GARDEN CIRCUIT',  length: 1380, rival: 40.8, density: 3, palette: 'palms', sweeps: [[0,0],[.15,-10],[.36,21],[.55,-18],[.73,2],[.89,19],[1,9]], pads: [0,1,2,0,2,1,0] },
  { name: 'Glass District',  area: 'CITY CIRCUIT',    length: 1460, rival: 41.1, density: 3, palette: 'metro', sweeps: [[0,0],[.18,22],[.38,18],[.55,-23],[.75,-18],[.9,17],[1,14]], pads: [2,1,0,0,2,1,2] },
  { name: 'Sunset Causeway', area: 'COASTAL CIRCUIT', length: 1540, rival: 41.4, density: 4, palette: 'bay',   sweeps: [[0,0],[.19,-23],[.37,19],[.56,-24],[.73,17],[.89,-13],[1,-6]], pads: [1,0,1,2,0,2,1] },
  { name: 'Golden Crown',    area: 'FINAL CIRCUIT',   length: 1640, rival: 41.8, density: 4, palette: 'metro', sweeps: [[0,0],[.15,17],[.30,-25],[.46,25],[.62,-24],[.77,23],[.91,-10],[1,0]], pads: [0,2,1,2,0,1,2] },
];

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const mix = (from, to, amount) => from + (to - from) * amount;
export const smooth = amount => amount * amount * (3 - 2 * amount);

export function roadCenter(stage, distance) {
  const progress = clamp(distance / stage.length, 0, 1);
  const end = stage.sweeps.findIndex(point => point[0] >= progress);
  if (end <= 0) return stage.sweeps[0][1];
  const [from, x] = stage.sweeps[end - 1];
  const [to, nextX] = stage.sweeps[end];
  return mix(x, nextX, smooth((progress - from) / (to - from)));
}
