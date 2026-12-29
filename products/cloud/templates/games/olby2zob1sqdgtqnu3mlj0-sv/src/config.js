export const settings = Object.freeze({
  circles: 150,
  maxStep: 0.05,
  maxPixelRatio: 2,
  backdropTimeout: 2200,
  particles: 96,
  edgeInset: 0.075,
});

export const palettes = {
  prism: ['#558cff', '#8467ff', '#ae74ff', '#eda2ff', '#ffc4ef', '#a6e6ff'],
  aurora: ['#5062ff', '#4997fd', '#5ae4f1', '#75ffd0', '#d0ffd9', '#e0cbff'],
  nectar: ['#9d4bfd', '#e376ff', '#ff7eb2', '#ffb38d', '#ffe5aa', '#f4c1ff'],
  cobalt: ['#4251fe', '#6375ff', '#969eff', '#65c7ff', '#c7eeff', '#edf1ff'],
  ember: ['#b448fa', '#f96291', '#ff866c', '#ffbf7a', '#ffe4ae', '#ffd4e9'],
  orchid: ['#6163ff', '#a15aff', '#d894ff', '#ffafd9', '#fbbbf6', '#d5e0ff'],
};

// Modes increase the coil density, rotational energy, and upper musical register.
export const modes = [
  { name: 'Prism Drift', palette: 'prism', turns: 1.15, spin: 0.31, spread: 0.66, root: 48, ratio: 2, scale: [0, 3, 5, 7, 10] },
  { name: 'Aurora Tide', palette: 'aurora', turns: 1.32, spin: -0.36, spread: 0.69, root: 50, ratio: 2, scale: [0, 2, 5, 7, 9] },
  { name: 'Amber Bloom', palette: 'nectar', turns: 1.45, spin: 0.43, spread: 0.57, root: 52, ratio: 2, scale: [0, 4, 5, 7, 11] },
  { name: 'Blue Current', palette: 'cobalt', turns: 1.64, spin: -0.49, spread: 0.72, root: 53, ratio: 3, scale: [0, 2, 3, 7, 10] },
  { name: 'Solar Flare', palette: 'ember', turns: 1.8, spin: 0.56, spread: 0.61, root: 55, ratio: 2, scale: [0, 4, 7, 9, 11] },
  { name: 'Orchid Echo', palette: 'orchid', turns: 1.98, spin: -0.62, spread: 0.7, root: 57, ratio: 3, scale: [0, 3, 5, 7, 10] },
  { name: 'Glass Vortex', palette: 'cobalt', turns: 2.14, spin: 0.69, spread: 0.64, root: 58, ratio: 3, scale: [0, 2, 4, 7, 9] },
  { name: 'Velvet Pulse', palette: 'nectar', turns: 2.32, spin: -0.75, spread: 0.75, root: 59, ratio: 2, scale: [0, 2, 5, 7, 9] },
  { name: 'Nova Weave', palette: 'aurora', turns: 2.53, spin: 0.82, spread: 0.68, root: 60, ratio: 4, scale: [0, 2, 5, 7, 11] },
  { name: 'Afterlight', palette: 'prism', turns: 2.72, spin: -0.89, spread: 0.76, root: 62, ratio: 3, scale: [0, 3, 5, 7, 10] },
];

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const tau = Math.PI * 2;
