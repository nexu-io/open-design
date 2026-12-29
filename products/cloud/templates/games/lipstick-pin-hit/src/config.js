export const WIDTH = 390;
export const TAU = 2 * Math.PI;
export const AIM = Math.PI / 2;
export const RADIUS = 99;
export const MUZZLE = 192;
export const PIN_TIP = RADIUS - 7;
export const PIN_BASE = RADIUS + 45;
export const PIN_CLEARANCE = 13;
export const SHOT_SPEED = 1160;
export const ROUND_BREAK = 1.2;
export const STORAGE_SLOT = 'lipstick-pin-hit.best.v2';

export const palettes = [
  { light: '#ffb2be', color: '#ec466f', dark: '#7f1235', ink: '#380c23' },
  { light: '#ffcfa4', color: '#ef8069', dark: '#9e3633', ink: '#3b1528' },
  { light: '#e3b9fb', color: '#9d63c0', dark: '#4e246f', ink: '#2d1137' },
  { light: '#ffdca1', color: '#d08850', dark: '#875130', ink: '#3d1628' },
  { light: '#ff98b5', color: '#cc3268', dark: '#640e44', ink: '#2f0b27' },
];

const degrees = (values) => values.map((angle) => angle * Math.PI / 180);
const stage = (name, palette, rounds) => ({
  name,
  palette: palettes[palette],
  rounds: rounds.map(([shots, speed, wave, rhythm, pins, direction = 1]) => ({
    shots, speed, wave, rhythm, pins: degrees(pins), direction,
  })),
});

// Each assortment has its own three-round route.
// Round entries are [shot count, spin speed, speed variation, rhythm, blockers, direction].
export const stages = [
  stage('Rose Atelier', 0, [
    [4, 1.15, 0, 0, [250]],
    [5, 1.43, 0.16, 1.5, [22, 180]],
    [6, 1.66, 0.48, 2, [15, 132, 248], -1],
  ]),
  stage('Peach Glaze', 1, [
    [5, 1.42, 0.22, 1.7, [8, 208]],
    [6, 1.65, 0.42, 2.2, [46, 176, 274]],
    [6, 1.86, 0.62, 2.3, [18, 110, 224, 305], -1],
  ]),
  stage('Lilac Hour', 2, [
    [5, 1.56, 0.55, 1.8, [10, 162], -1],
    [6, 1.73, 0.68, 2.5, [4, 137, 236]],
    [7, 1.92, 0.8, 2.3, [22, 110, 209, 310], -1],
  ]),
  stage('Honey Lacquer', 3, [
    [5, 1.71, 0.45, 2, [0, 145, 256]],
    [6, 1.8, 0.82, 2.4, [31, 130, 254], -1],
    [7, 1.94, 1.05, 2.8, [8, 124, 210, 315]],
  ]),
  stage('Cherry Vinyl', 4, [
    [6, 1.91, 0.4, 2, [20, 159, 245], -1],
    [7, 1.96, 1.0, 2.6, [2, 106, 208, 302]],
    [7, 1.32, 1.68, 2.05, [38, 135, 250, 320], -1],
  ]),
  stage('Velvet Dusk', 2, [
    [6, 1.98, 0.75, 2.3, [20, 148, 267]],
    [7, 2.07, 1.04, 2.7, [5, 108, 214, 312], -1],
    [8, 1.38, 1.85, 2.1, [26, 123, 237, 315]],
  ]),
  stage('Copper Flash', 3, [
    [6, 2.09, 0.82, 2.5, [16, 141, 267], -1],
    [7, 2.17, 1.16, 2.8, [6, 125, 221, 306]],
    [8, 1.51, 1.88, 2.45, [40, 120, 195, 262, 338], -1],
  ]),
  stage('Afterglow', 1, [
    [7, 2.18, 0.9, 2.6, [7, 116, 239, 321]],
    [8, 2.25, 1.14, 3, [24, 134, 228, 313], -1],
    [8, 1.55, 2.04, 2.5, [18, 118, 187, 259, 325]],
  ]),
  stage('Rouge Royale', 0, [
    [7, 2.26, 1.06, 2.6, [19, 132, 237, 324], -1],
    [8, 2.42, 1.13, 3.1, [38, 128, 210, 276, 339]],
    [9, 1.58, 2.16, 2.65, [8, 94, 165, 240, 318], -1],
  ]),
  stage('Midnight Runway', 4, [
    [7, 2.42, 1.15, 2.8, [0, 97, 216, 302]],
    [8, 2.55, 1.28, 3.15, [6, 91, 176, 252, 323], -1],
    [9, 1.67, 2.32, 2.8, [23, 108, 189, 256, 333]],
  ]),
];
