export const FIELD = {
  width: 390,
  center: 195,
  start: 54,
  orb: 8,
  stroke: 14,
  gravity: 1130,
  impulse: 390,
  tapInterval: 0.105,
  step: 1 / 144,
};

export const PALETTE = [
  { name: 'Mint', light: '#b8ffea', color: '#40efba', shade: '#08775f' },
  { name: 'Orchid', light: '#f9d4ff', color: '#db76fa', shade: '#81319e' },
  { name: 'Solar', light: '#fff5b6', color: '#ffd36b', shade: '#a65c21' },
  { name: 'Azure', light: '#d3e9ff', color: '#6bafff', shade: '#3553bc' },
];

// Ring entries specify radius, rise from the launch pad to the lower arc,
// angular velocity, starting offset, and the color the star applies.
export const LEVELS = [
  { name: 'First Light', rings: [[68, 51, .42, -.20, 0], [72, 58, -.54, .34, 1], [76, 55, .62, -.64, 3]] },
  { name: 'Afterglow', rings: [[73, 53, -.56, .24, 2], [68, 59, .66, -.92, 2], [78, 58, -.73, .73, 1], [74, 65, .78, -.3, 3]] },
  { name: 'Twin Spark', rings: [[64, 60, .65, -.28, 1], [66, 66, .79, -1.24, 3], [77, 54, -.84, .56, 2], [66, 64, -.90, 1.28, 0]] },
  { name: 'Solar Drift', rings: [[81, 55, -.76, .43, 2], [76, 70, .85, .32, 3], [64, 56, .93, -.87, 0], [83, 69, -.98, .52, 1]] },
  { name: 'Prism Rush', rings: [[70, 59, .84, -.42, 1], [66, 71, -.98, .9, 2], [78, 63, 1.02, -.24, 0], [68, 67, -1.05, 1.8, 3], [73, 71, 1.08, -.91, 1]] },
  { name: 'Moon Circuit', rings: [[82, 65, -.89, .42, 3], [70, 66, -1.03, -.44, 0], [77, 68, .98, -.49, 1], [63, 64, 1.12, -1.25, 2], [79, 70, -1.15, 1.26, 0]] },
  { name: 'Pulse Drive', rings: [[67, 70, .95, -.25, 2], [73, 71, -1.10, .71, 1], [63, 70, 1.17, -.81, 3], [68, 62, -1.22, 1.12, 0], [74, 73, 1.22, -.98, 2]] },
  { name: 'Night Relay', rings: [[80, 70, -1.04, .45, 1], [64, 73, 1.16, -1.37, 0], [77, 68, 1.22, -.19, 2], [65, 73, -1.26, 1.17, 3], [82, 71, 1.24, -.36, 1], [69, 74, -1.30, .88, 0]] },
  { name: 'Helix', rings: [[64, 72, 1.14, -.44, 3], [79, 70, -1.24, .94, 2], [63, 75, -1.31, 1.48, 0], [78, 72, 1.33, -.65, 3], [66, 72, -1.38, .35, 1], [73, 75, 1.39, -1.14, 2]] },
  { name: 'Supernova', rings: [[70, 74, -1.22, .46, 2], [63, 75, 1.31, -1.06, 3], [80, 72, -1.40, .87, 0], [65, 76, 1.42, -.43, 1], [76, 74, 1.46, -1.04, 2], [68, 76, -1.50, 1.23, 3], [82, 74, 1.52, -.42, 0]] },
];
