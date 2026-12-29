export const VIEW = { width: 1280, height: 720, floor: 562, cameraLead: 290 };
export const MOTION = {
  gravity: 1830, jump: 756, slideTime: 0.72, coyote: 0.08, buffer: 0.13,
  step: 1 / 120, maxFrame: 0.05, spawn: 105, body: 55, slideBody: 26, radius: 11,
};

export const COLORS = {
  skyTop: '#20234c', skyBottom: '#f6a25b', skyline: '#4f3b65',
  distant: '#594974', roofTop: '#696184', roofBottom: '#24243c',
  edge: '#f4ae89', structure: '#151626', hazard: '#ff875d',
  charge: '#ffd477', mint: '#94ffe1', paper: '#fff5e9', ink: '#25213d',
};

// Feature entries are [type, distance, width, height]. Distances are measured from the start.
const layouts = [
  ['Sunset Run', 320, 1950, [['hurdle', 590, 58, 44], ['gap', 970, 112], ['hurdle', 1420, 70, 52]]],
  ['Low Clearance', 335, 2220, [['beam', 610, 116], ['hurdle', 1000, 64, 53], ['beam', 1390, 133], ['gap', 1810, 124]]],
  ['Lantern Row', 350, 2500, [['hurdle', 580, 75, 60], ['gap', 995, 148], ['beam', 1450, 141], ['hurdle', 1850, 88, 66], ['gap', 2185, 139]]],
  ['Underpass', 365, 2580, [['beam', 565, 148], ['gap', 900, 136], ['beam', 1300, 154], ['hurdle', 1670, 90, 65], ['beam', 2070, 163]]],
  ['Rooftop Relay', 380, 2810, [['gap', 555, 162], ['hurdle', 960, 91, 71], ['hurdle', 1300, 93, 67], ['beam', 1670, 155], ['gap', 2050, 164], ['beam', 2440, 160]]],
  ['Copper Rush', 390, 2890, [['hurdle', 550, 100, 72], ['beam', 885, 162], ['gap', 1215, 175], ['gap', 1640, 155], ['beam', 2040, 175], ['hurdle', 2420, 100, 72]]],
  ['High Wire', 400, 3140, [['gap', 555, 178], ['beam', 935, 167], ['hurdle', 1280, 101, 75], ['gap', 1620, 179], ['hurdle', 2035, 100, 77], ['beam', 2400, 180], ['gap', 2750, 175]]],
  ['Signal Chase', 415, 3240, [['beam', 550, 183], ['hurdle', 910, 110, 79], ['gap', 1260, 184], ['beam', 1655, 183], ['gap', 2000, 188], ['hurdle', 2420, 111, 78], ['beam', 2800, 187]]],
  ['Skyline Sprint', 430, 3500, [['hurdle', 555, 112, 80], ['gap', 908, 190], ['beam', 1310, 185], ['hurdle', 1650, 109, 81], ['beam', 1990, 192], ['gap', 2345, 196], ['gap', 2780, 190], ['hurdle', 3190, 107, 82]]],
  ['Last Light', 450, 3770, [['gap', 550, 195], ['beam', 948, 194], ['hurdle', 1295, 115, 83], ['gap', 1644, 202], ['beam', 2060, 204], ['hurdle', 2402, 118, 83], ['gap', 2760, 207], ['beam', 3180, 208], ['hurdle', 3515, 104, 85]]],
];

export const STAGES = layouts.map(([name, speed, finish, features]) => {
  const obstacles = features.map(([type, x, width, height = 0]) => ({ type, x, width, height }));
  const charges = [{ x: 348, y: VIEW.floor - 29 }];
  const roofs = [];
  let edge = -1400;
  for (const { type, x, width, height } of obstacles) {
    if (type === 'gap') {
      roofs.push([edge, x]);
      edge = x + width;
    }
    for (const fraction of [0.18, 0.5, 0.82]) {
      const lift = type === 'beam' ? 16 : Math.max(103, height + 33) + (fraction === 0.5 ? 35 : 14);
      charges.push({ x: x + width * fraction, y: VIEW.floor - lift });
    }
  }
  roofs.push([edge, finish + VIEW.width]);
  return { name, speed, finish, obstacles, charges, roofs };
});
