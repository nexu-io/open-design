export const WIDTH = 36;
export const HEIGHT = 22;
export const STEP = 1 / 30;

export const AIR = 0, STONE = 1, CLAY = 2, BRICK = 3;
export const SAND = 4, WATER = 5, LAVA = 6, GLASS = 7;

export const materials = {
  [STONE]: { name: 'Basalt', color: '#385874', roughness: .66 },
  [CLAY]: { name: 'Clay', color: '#d17a56', roughness: .53 },
  [BRICK]: { name: 'Alloy', color: '#a8acd0', roughness: .32 },
  [SAND]: { name: 'Sand', color: '#ffc352', roughness: .35 },
  [WATER]: { name: 'Water', color: '#22e3dc', roughness: .22 },
  [LAVA]: { name: 'Lava', color: '#ff623e', roughness: .25 },
  [GLASS]: { name: 'Obsidian', color: '#8063c7', roughness: .23 }
};

export const tools = [
  { id: 'dig', name: 'Dig', icon: '◇', color: '#f29e78' },
  { id: 'build', name: 'Build', icon: '▦', color: materials[BRICK].color },
  { id: 'sand', name: 'Sand', icon: '◈', color: materials[SAND].color, material: SAND },
  { id: 'water', name: 'Water', icon: '◉', color: materials[WATER].color, material: WATER },
  { id: 'lava', name: 'Lava', icon: '△', color: materials[LAVA].color, material: LAVA }
];

// Route points are [column, row]. Gates are rows along each chute.
export const levels = [
  { name: 'First Dig', hint: 'Dig through the copper seal to release sand into the gold collector.', lanes: [
    { kind: SAND, route: [[18, 3], [18, 19]], gates: [11], goal: 12 }
  ] },
  { name: 'Double Seal', hint: 'Open both seals to send water through the bend.', lanes: [
    { kind: WATER, route: [[12, 3], [12, 8], [22, 18], [22, 20]], gates: [7, 15], goal: 16 }
  ] },
  { name: 'Twin Chutes', hint: 'Open each chute. Gold collects sand and teal collects water.', lanes: [
    { kind: SAND, route: [[7, 3], [13, 12], [13, 20]], gates: [8], goal: 16 },
    { kind: WATER, route: [[27, 3], [24, 12], [24, 20]], gates: [10, 16], goal: 16 }
  ] },
  { name: 'Magma Bend', hint: 'Unseal the bends before you release the lava at the top.', lanes: [
    { kind: LAVA, route: [[24, 3], [24, 6], [15, 15], [19, 20]], gates: [5, 12, 17], goal: 20 }
  ] },
  { name: 'Split Shift', hint: 'Trace both channels and dig through every clay seal.', lanes: [
    { kind: WATER, route: [[8, 3], [13, 8], [7, 16], [10, 20]], gates: [6, 11, 16], goal: 20 },
    { kind: SAND, route: [[28, 3], [22, 10], [28, 18], [28, 20]], gates: [7, 14], goal: 20 }
  ] },
  { name: 'Patch Job', hint: 'Use Build to cap the red drain, then dig the seal above it.', bricks: 9, lanes: [
    { kind: WATER, route: [[14, 3], [14, 10], [21, 17], [21, 20]], gates: [7, 15], goal: 23, drain: [14, 11] }
  ] },
  { name: 'Hot & Cold', hint: 'Keep the two streams in their own chutes as you open all the seals.', lanes: [
    { kind: LAVA, route: [[11, 3], [6, 10], [13, 17], [13, 20]], gates: [6, 11, 17], goal: 22 },
    { kind: WATER, route: [[24, 3], [29, 10], [22, 17], [22, 20]], gates: [6, 12, 17], goal: 22 }
  ] },
  { name: 'Threefold', hint: 'Fill all three collectors. Patch the red drain in the middle chute first.', bricks: 10, lanes: [
    { kind: SAND, route: [[6, 3], [9, 10], [6, 20]], gates: [8, 15], goal: 22 },
    { kind: WATER, route: [[17, 3], [17, 10], [19, 15], [18, 20]], gates: [6, 15], goal: 24, drain: [17, 11] },
    { kind: LAVA, route: [[29, 3], [26, 11], [29, 20]], gates: [9, 14, 18], goal: 22 }
  ] },
  { name: 'Final Cascade', hint: 'Patch both red drains before you open the three supply lines.', bricks: 12, lanes: [
    { kind: WATER, route: [[7, 3], [7, 9], [10, 14], [7, 20]], gates: [6, 14, 17], goal: 27, drain: [7, 10] },
    { kind: SAND, route: [[16, 3], [19, 9], [15, 14], [18, 20]], gates: [7, 12, 17], goal: 27 },
    { kind: LAVA, route: [[28, 3], [28, 9], [25, 14], [29, 20]], gates: [6, 14, 18], goal: 27, drain: [28, 10] }
  ] },
  { name: 'Free Lab', hint: 'Paint materials. Build dams, dig channels and mix water with lava to make obsidian.', free: true }
];

export function routeX(route, row) {
  for (let i = 1; i < route.length; i++) {
    const [endX, endY] = route[i];
    if (row <= endY) {
      const [startX, startY] = route[i - 1];
      return Math.round(startX + (endX - startX) * (row - startY) / (endY - startY));
    }
  }
  return route.at(-1)[0];
}
