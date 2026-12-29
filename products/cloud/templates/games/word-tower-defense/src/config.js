export const WIDTH = 432;
export const HEIGHT = 768;
export const COLORS = {
  moss: '#354938', shade: '#142922', gold: '#efd088', parchment: '#cfab70',
  path: '#dbc393', ivory: '#fff0cd', warning: '#ff997e', mint: '#b3e4cb',
};

export const TOWERS = {
  thorn: { name: 'Thorn', glyph: '刃', role: 'Fast single strikes', color: '#c3e0a0', ink: '#397455', cost: 42, damage: 11, range: 104, interval: .47 },
  ember: { name: 'Ember', glyph: '炎', role: 'Area damage', color: '#ffc08c', ink: '#a74c3c', cost: 62, damage: 14, range: 97, interval: .99, splash: 40 },
  frost: { name: 'Frost', glyph: '霜', role: 'Slows enemies', color: '#a0e2df', ink: '#367c80', cost: 54, damage: 8, range: 108, interval: .69, slow: .52 },
};
export const MAX_RANK = 3;
export const START_HEALTH = 12;
export const upgradeCost = (type, rank) => Math.round(TOWERS[type].cost * (.47 + .52 * rank));
export const towerRange = (type, rank) => TOWERS[type].range + (rank - 1) * 11;

export const ENEMIES = {
  s: { name: 'Shade', glyph: '影', hp: 30, speed: 60, bounty: 6, size: 12, color: '#bea9e6', leak: 1 },
  w: { name: 'Wisp', glyph: '風', hp: 23, speed: 96, bounty: 6, size: 10, color: '#a6e4d5', leak: 1 },
  g: { name: 'Guard', glyph: '甲', hp: 78, speed: 44, bounty: 10, size: 15, color: '#f5be82', leak: 2 },
  b: { name: 'Ink Warden', glyph: '鬼', hp: 230, speed: 39, bounty: 31, size: 22, color: '#ff9d8b', leak: 4 },
};

export const MODES = {
  scroll: { name: 'Scroll', health: 1, speed: 1, gold: 0 },
  eclipse: { name: 'Eclipse', health: 1.29, speed: 1.12, gold: 8 },
};

// Wave strings give the exact spawn order. Read enemy codes from ENEMIES.
export const STAGES = [
  { name: 'First Stroke', map: 0, gold: 120, scale: 1.00, gap: .82, waves: ['ssssss', 'sswsswss', 'ssgsswssg'] },
  { name: 'Reed Crossing', map: 1, gold: 122, scale: 1.08, gap: .76, waves: ['sswssw', 'swwsswws', 'gsswgssw', 'wssggssb'] },
  { name: 'Lantern Bend', map: 2, gold: 130, scale: 1.18, gap: .69, waves: ['swwswwss', 'gswgswgs', 'wwwwssgww', 'gssgwwsbg'] },
  { name: 'Jade Ford', map: 3, gold: 138, scale: 1.26, gap: .64, waves: ['gsswgssw', 'wswswswgss', 'ggwwggswwg', 'gsbwwssggb'] },
  { name: 'Crimson Weir', map: 1, gold: 151, scale: 1.34, gap: .6, waves: ['sgwswgws', 'wwswwswwgg', 'ggsgwwggs', 'sgswbwwgg', 'ggbsswwggb'] },
  { name: 'Frost Hollow', map: 0, gold: 170, scale: 1.43, gap: .56, waves: ['wgwgwwssg', 'ggswwsgggs', 'wwwwgwwwwsg', 'sbgwsbgws', 'ggbwwggwgb'] },
  { name: 'Black River', map: 2, gold: 192, scale: 1.53, gap: .52, waves: ['ggwwggwwg', 'wwswwsgwwsww', 'sgbggwswgg', 'ggwwbwwsgbg', 'bbsggwwggwb'] },
  { name: 'Silent Archive', map: 3, gold: 218, scale: 1.63, gap: .49, waves: ['wsgsgwwgww', 'ggggwwswwggg', 'gbswwgbswwg', 'wwggbbggwwgg', 'bggwwbggwwbg'] },
  { name: 'Paper Eclipse', map: 1, gold: 239, scale: 1.74, gap: .46, waves: ['wgwwgwgwwgg', 'ggwwggwwggb', 'wwbwwwbwwwg', 'ggsggbggsggb', 'bbggwwbggwwb'] },
  { name: 'The Last Seal', map: 2, gold: 292, scale: 1.88, gap: .42, waves: ['ggwswwgsswgg', 'bggwwggwwggb', 'wwwwgbwwwwgb', 'gggbgggbgggb', 'bwwgbwwgbwwgb', 'bbggwwbggwwbbb'] },
];

const broad = {
  points: [[202, 128], [202, 164], [223, 186], [315, 186], [345, 214], [345, 261],
    [317, 287], [119, 287], [85, 318], [85, 361], [116, 390], [309, 390],
    [345, 423], [345, 461], [312, 492], [172, 492], [138, 522], [138, 554], [181, 574], [216, 591]],
  pads: [[151, 177], [272, 133], [269, 233], [170, 236], [53, 258], [135, 338],
    [228, 338], [332, 338], [79, 440], [176, 441], [274, 441], [237, 545], [371, 527]],
};
const terrace = {
  points: [[254, 126], [254, 161], [221, 188], [113, 188], [71, 226], [71, 270],
    [105, 307], [302, 307], [345, 345], [345, 394], [306, 430], [136, 430],
    [94, 464], [94, 506], [130, 541], [232, 541], [258, 564], [258, 591]],
  pads: [[185, 139], [324, 157], [125, 241], [217, 245], [316, 252], [47, 338],
    [120, 369], [218, 370], [291, 372], [164, 483], [259, 485], [366, 460], [346, 552]],
};
const mirror = ({points, pads}) => ({
  points: points.map(([x, y]) => [WIDTH - x, y]),
  pads: pads.map(([x, y]) => [WIDTH - x, y]),
});

export const MAPS = [broad, mirror(terrace), terrace, mirror(broad)].map(({points, pads}) => {
  let length = 0;
  const segments = points.slice(1).map(([x, y], index) => {
    const [fromX, fromY] = points[index];
    const dx = x - fromX, dy = y - fromY;
    const size = Math.hypot(dx, dy);
    const segment = { x: fromX, y: fromY, dx, dy, start: length, end: length + size };
    length += size;
    return segment;
  });
  return { points, pads, segments, length };
});

export function pathPoint(map, distance) {
  const segment = map.segments.find(part => part.end >= distance) ?? map.segments.at(-1);
  const fraction = Math.max(0, Math.min(1, (distance - segment.start) / (segment.end - segment.start)));
  return { x: segment.x + fraction * segment.dx, y: segment.y + fraction * segment.dy };
}
