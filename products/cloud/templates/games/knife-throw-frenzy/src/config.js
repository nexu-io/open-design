// Logical portrait coordinates. Stage blade and apple positions are degrees clockwise from the bottom.
export const FIELD = {
  width: 432,
  height: 768,
  x: 216,
  y: 269,
  radius: 103,
  dock: 574,
  knifeLength: 71,
  flightSpeed: 1510,
  step: 1 / 240,
  maxFrame: .05,
};

export const SCORING = { hit: 100, apple: 250, clear: 500, boss: 1000, comboWindow: 2.45 };
export const PALETTES = {
  honey: { face: ['#e9a460', '#b96f38', '#672e20'], ring: '#efae66', bark: '#542718', glow: '#f9a952' },
  amber: { face: ['#efb972', '#a4582f', '#56281f'], ring: '#f9c37f', bark: '#512618', glow: '#ffd37f' },
  ochre: { face: ['#d39865', '#9b5630', '#48251d'], ring: '#e2ad73', bark: '#422017', glow: '#f7b676' },
  copper: { face: ['#efb787', '#a04e3a', '#5c2527'], ring: '#ffbd7d', bark: '#562420', glow: '#ff795a' },
  brass: { face: ['#cfa350', '#79502e', '#35241f'], ring: '#ffe19a', bark: '#403023', glow: '#ffd284' },
};
// Speed and sway are radians per second. Opposing sway can slow or reverse the wheel.
export const STAGES = [
  { name: 'Honeywood',   throws: 6,  speed: 1.15, sway: .18, tempo: 1.4, blades: [58, 191], apples: [126, 270], palette: 'honey' },
  { name: 'Amber Mill',  throws: 7,  speed: -1.38,sway: .30, tempo: 1.5, blades: [73, 165, 254], apples: [114, 307], palette: 'amber' },
  { name: 'Crossgrain',  throws: 7,  speed: 1.55, sway: .65, tempo: 2.1, blades: [39, 119, 211], apples: [163, 277], palette: 'ochre' },
  { name: 'Copper Crown',throws: 8,  speed: .82, sway: 2.15, tempo: 1.4, blades: [58, 127, 208, 287], apples: [91, 247], palette: 'copper', boss: true },
  { name: 'Backspin',    throws: 8,  speed: -.88,sway: 2.2, tempo: 1.6, blades: [47, 96, 203, 285], apples: [153, 316], palette: 'amber' },
  { name: 'Kiln Rush',   throws: 9,  speed: 2.24, sway: .90, tempo: 2.4, blades: [53, 143, 229, 299], apples: [98, 264], palette: 'copper' },
  { name: 'Split Timber',throws: 9,  speed: -1.6,sway: 2.35, tempo: 1.8, blades: [49, 87, 151, 223, 302], apples: [181, 266], palette: 'ochre' },
  { name: 'Brass Tempest',throws: 10,speed: -1.34,sway: 2.6, tempo: 1.9, blades: [62, 114, 193, 253, 300], apples: [150, 329], palette: 'brass', boss: true },
  { name: 'Redline',     throws: 10, speed: 2.65, sway: 1.25, tempo: 2.7, blades: [44, 105, 167, 237, 294], apples: [133, 264], palette: 'copper' },
  { name: 'Furnace King',throws: 11, speed: 1.64, sway: 3.35, tempo: 2.1, blades: [42, 92, 156, 214, 263, 314], apples: [121, 290], palette: 'brass', boss: true },
];
