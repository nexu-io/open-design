export const FIELD = {
  width: 390, height: 844, enemyTop: 181, defenseY: 493, heroY: 500,
  grid: { x: 26, y: 587, cols: 4, rows: 2, w: 78, h: 58, gap: 8 },
};
export const RULES = {
  baseHealth: 10, firstCost: 30, costStep: 2, maxCost: 45, comboTime: 1.9,
  breakTime: 3, startTime: 3.2, lanes: [54, 125, 195, 265, 336],
};
export const PALETTE = {
  ink: '#090d21', deep: '#101733', steel: '#27395b', text: '#f4f5ff', muted: '#a8b8d7',
  mint: '#75ffda', orange: '#ffb86b', ember: '#ff7759', violet: '#b491ff', rose: '#ff649d',
};

export const GUNS = [
  { name: 'Scout', color: '#8abaff', dark: '#374b83', damage: 8, rate: 1.07 },
  { name: 'Pulse', color: '#6fffd5', dark: '#25776e', damage: 23, rate: 1.29 },
  { name: 'Volt', color: '#c6a1ff', dark: '#624099', damage: 54, rate: 1.27, splash: 27 },
  { name: 'Solar', color: '#ffbf72', dark: '#a45943', damage: 124, rate: 1.38, splash: 39 },
  { name: 'Nova', color: '#ff7caf', dark: '#a04176', damage: 355, rate: 1.54, splash: 72 },
];

export const ENEMIES = {
  d: { name: 'Drone', hp: 25, speed: 35, size: 14, damage: 1, bounty: 5, color: '#ad8dff', dark: '#34225c' },
  r: { name: 'Ripper', hp: 21, speed: 57, size: 12, damage: 1, bounty: 6, color: '#ff7aad', dark: '#5f254d' },
  h: { name: 'Bulwark', hp: 82, speed: 25, size: 20, damage: 2, bounty: 10, color: '#ffb66f', dark: '#593654' },
  q: { name: 'Overseer', hp: 330, speed: 20, size: 30, damage: 4, bounty: 30, color: '#ff83b3', dark: '#592c67' },
};

// Each wave is a spawn sequence. Spaces mark longer gaps between formations.
export const STAGES = [
  { name: 'First Contact', threat: 'Low', scale: 1, cadence: .92, cash: 70, waves: ['ddd ddd', 'drdr drrd', 'ddh rdr hdd'] },
  { name: 'Glass Alley', threat: 'Low', scale: 1.12, cadence: .78, cash: 76, waves: ['drdr drd', 'rrdr drrr', 'hdrd rrh rrr'] },
  { name: 'Iron Crossing', threat: 'Moderate', scale: 1.25, cadence: .76, cash: 82, waves: ['hddd rhd', 'ddhh rdrr', 'hrdd hrr ddh', 'dhrr hhrr dh'] },
  { name: 'Signal Lost', threat: 'Moderate', scale: 1.38, cadence: .67, cash: 86, waves: ['rrdd rrdr', 'hdrr rrdh', 'rrrh rrhd rrr', 'dhr dhq rrd'] },
  { name: 'Ember Ridge', threat: 'Moderate', scale: 1.55, cadence: .71, cash: 90, waves: ['hdhd hdd', 'rdhh rrrh', 'hhrr hdhd hrd', 'hddq hhr rdh'] },
  { name: 'Night Swarm', threat: 'High', scale: 1.72, cadence: .54, cash: 95, waves: ['rrrr drdrd', 'rrhr rrrrh', 'rrdrr hhrr rdrr', 'hrrrq rrh rrrr'] },
  { name: 'Black Relay', threat: 'High', scale: 1.89, cadence: .67, cash: 103, waves: ['hdrr hddr', 'hrhd hqdr', 'hhrd rrhr hhd', 'hhrq rhrh qrd'] },
  { name: 'Hollow Gate', threat: 'High', scale: 2.1, cadence: .6, cash: 111, reserveTier: 2, waves: ['hdrhr ddhr', 'hrrh hhrdh', 'drrq rrrh qrd', 'hhrr hhrr ddhr', 'qrhh rrqh hrq'] },
  { name: 'Crown Siege', threat: 'Severe', scale: 2.35, cadence: .57, cash: 120, reserveTier: 2, waves: ['hrhhd rrh', 'hhrh rhhrh', 'qrhr qrhr rrd', 'rhhrh hdhrh hrh', 'hqrh hqrh qhrh'] },
  { name: 'Last Star', threat: 'Severe', scale: 2.65, cadence: .52, cash: 130, reserveTier: 3, waves: ['hrhrr hhrr', 'rhhrh rhhhr', 'qrhr hqrh qrd', 'hrqrr hhrqr hhrr', 'qhrrq rqhrr hqrq'] },
];

export function cellPosition(index) {
  const { x, y, cols, w, h, gap } = FIELD.grid;
  return {
    x: x + (index % cols) * (w + gap) + w / 2,
    y: y + Math.floor(index / cols) * (h + gap) + h / 2,
  };
}
