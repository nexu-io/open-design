export const FLIGHT = {
  travel: 0.82,
  startLead: 38,
  ringGap: 35,
  canopyAltitude: 43,
  boundary: { x: 15, z: 9 },
  bullseyeRatio: 0.34,
  dragResponse: 5.8,
};

export const PALETTE = {
  light: 0xffedd1,
  sky: 0xa9d3f7,
  fog: 0xb3ceed,
  rock: 0x3a5a7d,
  ice: 0x88c5e4,
  snow: 0xf4f9ff,
  ink: 0x172749,
  canopy: 0xe2ff56,
  ring: 0xffc147,
  suit: 0xff5e39,
  target: 0x24497a,
};

// Rings are [x, z]. Peaks are [ring index, x, z, width] and rise into the course.
const routes = [
  ['Frostline Basin', 'Warm-up', 26, 4.8, 7.0, 2, [0, 0],
    [[0, 0], [3, 0], [6, -1], [2, 1], [-4, 1], [0, 0]], [[2, -10, 0, 3], [4, 10, 1, 3]]],
  ['Bluebird Pass', 'Easy', 28, 4.6, 6.7, 3, [-3, 1],
    [[-2, 1], [-6, 3], [-3, 0], [4, -2], [8, 1], [2, -1], [-3, 1]], [[1, 7, 1, 3], [4, -7, -2, 3]]],
  ['Glacier Run', 'Easy', 30, 4.5, 6.4, 3, [5, -2],
    [[2, -2], [7, -3], [5, 2], [-2, 4], [-7, 1], [-3, -3], [5, -2]], [[2, -7, 0, 4], [4, 5, 0, 4]]],
  ['Needle Valley', 'Sport', 32, 4.3, 6.1, 4, [-5, -2],
    [[-3, -1], [-8, -2], [-4, 3], [3, 1], [9, -2], [2, -4], [-5, -2]], [[1, 4, 0, 4], [3, -8, 0, 4], [5, 10, 2, 4]]],
  ['Copper Ridge', 'Sport', 34, 4.2, 5.8, 4, [6, 3],
    [[1, 1], [7, 3], [10, 0], [4, -4], [-4, -3], [-8, 2], [-1, 4], [6, 3]], [[1, -5, 0, 4], [3, 8, 4, 4], [5, 5, 0, 5]]],
  ['Whiteout Shelf', 'Advanced', 36, 4.0, 5.5, 5, [-7, 0],
    [[-3, 2], [-9, 4], [-6, -2], [1, -4], [9, -1], [7, 4], [0, 3], [-7, 0]], [[1, 4, 2, 5], [3, -9, 3, 4], [5, -3, 0, 4], [7, 7, 1, 4]]],
  ['Broken Crown', 'Advanced', 38, 3.9, 5.2, 5, [7, -3],
    [[4, 0], [10, -3], [5, -5], [-3, 0], [-10, 3], [-5, 4], [3, 1], [7, -3]], [[1, -3, -1, 5], [3, 7, 3, 4], [5, 6, -2, 5], [6, -9, -2, 4]]],
  ['Avalanche Line', 'Expert', 40, 3.7, 4.9, 6, [-7, 4],
    [[-4, -1], [-11, 1], [-5, 5], [4, 4], [11, 0], [4, -5], [-5, -4], [-10, 0], [-7, 4]], [[1, 2, -2, 5], [3, -8, 0, 4], [5, 10, 4, 4], [7, 4, 2, 5]]],
  ['North Face', 'Expert', 42, 3.5, 4.6, 6, [8, 2],
    [[3, -2], [9, -5], [11, 1], [3, 5], [-6, 4], [-11, -2], [-4, -5], [4, -2], [8, 2]], [[1, -5, 1, 5], [3, 10, -3, 4], [5, 5, 2, 5], [7, -8, 2, 5]]],
  ['Summit Zero', 'Elite', 44, 3.3, 4.3, 7, [-8, -3],
    [[-3, 2], [-10, 5], [-6, -1], [3, -5], [11, -3], [7, 4], [-2, 5], [-11, 1], [-8, -3]], [[1, 2, 0, 5], [2, -11, 5, 4], [4, 4, 5, 5], [6, 9, -3, 5], [8, 5, 0, 5]]],
];

export const STAGES = routes.map(([name, grade, speed, radius, landingRadius, quota, pad, line, spires]) => {
  const ringBase = FLIGHT.canopyAltitude + 23;
  const height = ringBase + (line.length - 1) * FLIGHT.ringGap + FLIGHT.startLead;
  const rings = line.map(([x, z], index) => ({
    x, z, altitude: ringBase + (line.length - 1 - index) * FLIGHT.ringGap,
  }));
  const peaks = spires.map(([index, x, z, width]) => ({
    x, z, width, altitude: rings[index].altitude + 8,
  }));
  return { name, grade, speed, radius, landingRadius, quota, pad, height, rings, peaks };
});
