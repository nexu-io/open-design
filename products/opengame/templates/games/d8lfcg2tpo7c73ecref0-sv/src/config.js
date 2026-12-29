export const FIELD = {
  width: 1200,
  height: 820,
  viewWidth: 390,
  maxFrame: 0.05,
  zoom: 2.05,
  zoomEase: 13,
  pulseCooldown: 0.24,
  center: { x: 600, y: 415 },
};

export const PALETTES = {
  fern: { sky: '#183d37', glow: '#a6d796', mist: '#559682', leaf: '#376a48', dark: '#081e18' },
  amber: { sky: '#373b2e', glow: '#e8ba73', mist: '#9b8152', leaf: '#676038', dark: '#181e16' },
  moon: { sky: '#1b3246', glow: '#a9cfe4', mist: '#527a9b', leaf: '#346775', dark: '#0b1b28' },
  violet: { sky: '#312c45', glow: '#c9a9e7', mist: '#886687', leaf: '#535575', dark: '#1b192a' },
};

export const SPIRITS = {
  wisp: { radius: 23, glow: '#dfff98', shade: '#50995d', points: 100 },
  runner: { radius: 19, glow: '#ffd58a', shade: '#bc7044', points: 130 },
  shade: { radius: 21, glow: '#9cecff', shade: '#467aab', points: 155 },
  ward: { radius: 24, glow: '#e5b4ff', shade: '#8e61bc', points: 185 },
};

// Each entry sets x, y, species, horizontal travel, vertical travel, and motion offset.
const spirit = (x, y, kind = 'wisp', travel = 0, lift = 0, offset = 0) => (
  { x, y, kind, travel, lift, offset }
);

export const LEVELS = [
  {
    name: 'Fern Gate', palette: 'fern', seconds: 32, pace: 1,
    hint: 'Swipe to scan · Tap a spirit to tag',
    spirits: [spirit(550, 365), spirit(700, 470, 'wisp', 12, 4, 1), spirit(904, 420)],
  },
  {
    name: 'Sunken Steps', palette: 'fern', seconds: 33, pace: 1,
    hint: 'Center a spirit, then tap TAG',
    spirits: [spirit(427, 343), spirit(666, 443), spirit(824, 346, 'wisp', 20, 8, 2), spirit(1000, 496)],
  },
  {
    name: 'Amber Run', palette: 'amber', seconds: 34, pace: 1.15,
    hint: 'Amber spirits drift across the clearing',
    spirits: [spirit(280, 430), spirit(510, 382, 'runner', 66, 14), spirit(750, 489, 'runner', 68, 19, 2), spirit(952, 331)],
  },
  {
    name: 'Hollow Canopy', palette: 'moon', seconds: 35, pace: 1.25,
    hint: 'Use SCOPE to see small spirits up close',
    spirits: [spirit(230, 358, 'runner', 30, 22), spirit(410, 482), spirit(612, 321, 'runner', 54, 16, 2), spirit(805, 405), spirit(1000, 487, 'runner', 42, 12, 4)],
  },
  {
    name: 'Moon Mire', palette: 'moon', seconds: 37, pace: 1.1,
    hint: 'Blue shades can be tagged when they glow',
    spirits: [spirit(232, 481, 'shade', 14, 11), spirit(421, 368, 'runner', 52, 14), spirit(649, 458, 'shade', 29, 19, 2), spirit(834, 342), spirit(1003, 466, 'shade', 20, 16, 4)],
  },
  {
    name: 'Lantern Ruins', palette: 'amber', seconds: 38, pace: 1.32,
    hint: 'Violet wards require the scope',
    spirits: [spirit(218, 453), spirit(388, 338, 'ward', 15, 8), spirit(565, 488, 'runner', 70, 18), spirit(731, 365, 'ward', 22, 10, 3), spirit(988, 424, 'shade', 28, 17, 2)],
  },
  {
    name: 'Violet Thicket', palette: 'violet', seconds: 40, pace: 1.4,
    hint: 'Switch out of the scope to scan faster',
    spirits: [spirit(205, 325, 'ward'), spirit(350, 468, 'shade', 30, 20), spirit(482, 369, 'runner', 54, 20, 2), spirit(666, 476, 'ward', 24, 17, 3), spirit(840, 322, 'shade', 15, 12, 1), spirit(1000, 441, 'runner', 46, 21, 4)],
  },
  {
    name: 'Ghost Crossing', palette: 'moon', seconds: 39, pace: 1.5,
    hint: 'Chain tags within four seconds to boost score',
    spirits: [spirit(200, 473, 'shade', 27, 9), spirit(332, 360, 'runner', 54, 22), spirit(470, 511, 'ward', 30, 18, 3), spirit(625, 330, 'shade', 33, 22, 2), spirit(842, 464, 'runner', 75, 19, 3), spirit(1010, 364, 'shade', 31, 19, 4)],
  },
  {
    name: 'The Deep Green', palette: 'fern', seconds: 41, pace: 1.62,
    hint: 'Follow the edge markers to find off-screen spirits',
    spirits: [spirit(190, 367, 'runner', 28, 18), spirit(305, 494, 'ward', 26, 24, 2), spirit(442, 314, 'shade', 30, 23, 3), spirit(594, 473, 'runner', 77, 16, 4), spirit(762, 347, 'ward', 31, 12, 1), spirit(915, 493, 'shade', 28, 18, 3), spirit(1022, 345, 'runner', 24, 14, 2)],
  },
  {
    name: 'Nightfall', palette: 'violet', seconds: 42, pace: 1.76,
    hint: 'Clear every spirit before the last light fades',
    spirits: [spirit(173, 484, 'ward', 20, 17, 1), spirit(312, 325, 'shade', 38, 25, 2), spirit(434, 451, 'runner', 64, 26, 3), spirit(556, 335, 'ward', 22, 18, 4), spirit(691, 510, 'shade', 31, 19, 1), spirit(818, 353, 'runner', 62, 20, 2), spirit(934, 465, 'ward', 26, 19, 3), spirit(1032, 321, 'shade', 27, 23, 4)],
  },
];
