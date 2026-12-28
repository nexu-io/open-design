export const WORLD = {
  width: 390,
  height: 693.333333,
  groundY: 536,
  platformCenter: 195,
  platformWidth: 184,
  gravity: 930,
  step: 1 / 120,
  solverIterations: 15,
  aimPadding: 34,
  launchGap: 205,
  minimumLaunch: 330,
  maxLives: 3,
  fallDepth: -90,
  degreesPerTurn: 45,
  goalStep: 185,
  heightUnit: 10,
};

export const ANIMALS = [
  { name: 'ELEPHANT', width: 91, height: 65, bevel: 12, mass: 1.52,
    coat: '#a8a6dd', shade: '#7b79b3', light: '#d8cef3', cheek: '#f4a8c4' },
  { name: 'PANDA', width: 76, height: 66, bevel: 11, mass: 1.05,
    coat: '#fff7e9', shade: '#41435f', light: '#ffffff', cheek: '#f4a8ad' },
  { name: 'GIRAFFE', width: 63, height: 91, bevel: 9, mass: 0.98,
    coat: '#ffcc71', shade: '#c57d48', light: '#fff0b5', cheek: '#f8a291' },
  { name: 'HIPPO', width: 96, height: 64, bevel: 12, mass: 1.42,
    coat: '#91c5df', shade: '#5886ac', light: '#c1e4ed', cheek: '#eaaac9' },
  { name: 'BEAR', width: 80, height: 70, bevel: 11, mass: 1.17,
    coat: '#d99c6e', shade: '#9e634e', light: '#ffe0ad', cheek: '#ef9f93' },
  { name: 'PENGUIN', width: 60, height: 74, bevel: 9, mass: 0.9,
    coat: '#526785', shade: '#394961', light: '#fff5df', cheek: '#efa3a9' },
  { name: 'LION', width: 83, height: 77, bevel: 12, mass: 1.24,
    coat: '#f6bd6c', shade: '#a85339', light: '#ffe5a6', cheek: '#f39c84' },
  { name: 'FOX', width: 72, height: 69, bevel: 11, mass: 0.94,
    coat: '#e48459', shade: '#9e4b4b', light: '#fff0d5', cheek: '#f5aba1' },
];

export const MODES = {
  classic: { name: 'Classic Tower', hint: 'A broad perch and still skies.', width: WORLD.platformWidth, goalStep: WORLD.goalStep, wind: 0 },
  windy: { name: 'Windy Peaks', hint: 'Follow the dotted trail through changing gusts.', width: 168, goalStep: 175, wind: 165 },
  tiny: { name: 'Tiny Target', hint: 'A narrow perch rewards a steady aim.', width: 84, goalStep: 155, wind: 0 },
};

export const MILESTONES = [5, 10, 15, 20];

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
