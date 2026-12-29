export const RULES = {
  health: 4,
  opening: 230,
  runoff: 105,
  startSpeed: 116,
  cruise: 213,
  driftSpeed: 168,
  turboSpeed: 286,
  scrapeSpeed: 132,
  turboTime: 1.05,
  metersPerSpeed: 0.24,
  minHold: 0.29,
  entryFraction: 0.36,
  cornerShift: 1.22,
};

export const PALETTE = {
  skyTop: '#151a39',
  skyBottom: '#f2a08a',
  mountainFar: '#594264',
  mountainNear: '#302c4b',
  terrain: ['#3e344f', '#453653'],
  road: ['#2c2d45', '#292a40'],
  rumble: ['#f89891', '#f3d3c8'],
  mint: '#bdffe0',
  coral: '#ff998d',
  paint: ['#fff0e0', '#ff886f', '#dc4158', '#731f4c'],
};

// Corner tuples contain the lead-in, bend length and signed turn severity.
const courses = [
  ['Ember Pass', 'Warm-up', .20, 0, [[0, 120, 1], [86, 124, -1.1], [75, 118, 1.2], [93, 125, -1.2], [64, 113, 1.3]]],
  ['Rose County', 'Club', .18, 2, [[0, 117, -1.2], [54, 105, -1], [64, 113, 1.3], [87, 105, -1.4], [48, 108, 1.4], [60, 96, -1.5]]],
  ['Cinder Ridge', 'Club', .16, 4, [[0, 110, 1.4], [66, 103, -1.4], [46, 106, 1.25], [50, 104, 1.5], [72, 110, -1.5], [45, 98, -1.4]]],
  ['Violet Narrows', 'Sport', .145, 6, [[0, 102, -1.45], [46, 95, 1.55], [41, 96, -1.6], [65, 110, 1.4], [42, 100, -1.6], [56, 112, 1.6]]],
  ['Solar Switchback', 'Sport', .13, 8, [[0, 102, 1.6], [43, 96, -1.65], [38, 97, 1.7], [56, 112, -1.6], [39, 100, -1.55], [42, 104, 1.7], [58, 98, -1.7]]],
  ['Chrome Basin', 'Pro', .12, 10, [[0, 105, -1.6], [42, 94, -1.45], [44, 108, 1.7], [35, 93, -1.75], [38, 97, 1.75], [63, 105, 1.7], [38, 99, -1.8]]],
  ['Neon Quarry', 'Pro', .11, 12, [[0, 102, 1.7], [34, 91, -1.75], [38, 100, 1.8], [31, 100, -1.8], [68, 112, 1.55], [34, 90, 1.8], [42, 102, -1.8]]],
  ['Afterglow Loop', 'Expert', .10, 14, [[0, 100, -1.7], [39, 100, 1.75], [33, 93, 1.8], [35, 103, -1.8], [38, 96, 1.8], [30, 91, -1.85], [47, 105, -1.75], [32, 90, 1.9]]],
  ['Redline Crest', 'Expert', .09, 16, [[0, 96, 1.85], [34, 93, -1.9], [29, 96, -1.75], [32, 99, 1.9], [45, 101, -1.8], [27, 88, 1.85], [41, 101, 1.9], [27, 90, -1.95]]],
  ['Midnight Crown', 'Master', .08, 18, [[0, 93, -1.9], [31, 91, 1.9], [27, 93, -1.95], [28, 89, 1.9], [36, 98, 1.95], [28, 92, -1.9], [40, 101, -1.95], [26, 90, 1.95], [28, 94, -2]]],
];

export const APEX = .59;
export const LEVELS = courses.map(([name, grade, window, speedBonus, layout], index) => {
  let distance = RULES.opening;
  let offset = 0;
  const corners = layout.map(([lead, length, severity]) => {
    const start = distance + lead;
    const end = start + length;
    const corner = { start, end, length, severity, offset };
    distance = end;
    offset += length * severity * RULES.cornerShift;
    return corner;
  });
  const length = distance + RULES.runoff;
  return {
    number: index + 1, name, grade, window, speedBonus, corners, length,
    time: Math.ceil(length / ((RULES.cruise + speedBonus) * RULES.metersPerSpeed) + 4.7 - index * .22),
  };
});
