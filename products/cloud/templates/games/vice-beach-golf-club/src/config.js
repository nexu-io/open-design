export const WORLD = { width: 1280, height: 720, yards: .43 };
export const SWING = { rise: .98, fall: .72, goldWidth: .065, maxOverPar: 5 };
export const CLUBS = [
  { name: 'Driver', range: 482, loft: 87, roll: .13 },
  { name: 'Hybrid', range: 344, loft: 109, roll: .09 },
  { name: '9 Iron', range: 234, loft: 119, roll: .045 },
  { name: 'Wedge', range: 138, loft: 91, roll: .025 },
  { name: 'Putter', range: 120, loft: 0, roll: 1 },
];
export const SHOTS = [
  { name: 'Straight', bend: 0, range: 1, loft: 1 },
  { name: 'Draw', bend: -1, range: .97, loft: .96 },
  { name: 'Fade', bend: 1, range: .95, loft: 1.08 },
  { name: 'Punch', bend: 0, range: .8, loft: .48 },
];
export const RIVALS = [
  { name: 'Maya', color: '#fb82a6', strokes: [4, 4, 3, 4, 5, 4, 3, 5, 5] },
  { name: 'Rio', color: '#65dce3', strokes: [5, 4, 4, 5, 4, 5, 3, 4, 6] },
  { name: 'Jules', color: '#ffc775', strokes: [5, 5, 3, 4, 6, 4, 4, 5, 5] },
];
export const COLORS = {
  sea: ['#319f9f', '#126e83', '#063f5a'],
  sand: ['#fff0ae', '#e1b567', '#ad7448'],
  rough: ['#648637', '#366d3e', '#18534b'],
  fairway: ['#b4d969', '#80b84f', '#408144'],
  green: ['#d6ee83', '#a5d35c', '#659c43'],
  gold: '#ffdf89',
};

// Route nodes are [x, z, half-width]. Inlets are [x, width, slant].
// Bunkers are [x, z, radiusX, radiusZ]. Wind is measured in world units.
const layouts = [
  ['Sunwash Bay', 4, [1, -2], [[174, 449, 68], [340, 418, 103], [550, 397, 110], [766, 367, 94], [1075, 322, 78]], [], [[564, 466, 56, 22], [927, 297, 50, 20]]],
  ['Pelican Turn', 4, [4, 7], [[169, 463, 65], [331, 480, 104], [544, 412, 91], [791, 320, 80], [1090, 342, 68]], [], [[463, 429, 54, 23], [810, 365, 52, 20], [983, 306, 39, 19]]],
  ['Coral Cut', 3, [-3, 10], [[323, 452, 65], [461, 428, 75], [594, 396, 69], [709, 366, 62], [890, 351, 66]], [[553, 59, -.21]], [[744, 417, 47, 20], [809, 303, 39, 18]]],
  ['Pink Marina', 4, [8, -14], [[154, 367, 64], [338, 335, 81], [553, 387, 93], [788, 465, 76], [1102, 406, 64]], [[445, 65, .17]], [[594, 343, 49, 23], [841, 508, 51, 19], [988, 431, 44, 20]]],
  ['Mangrove Reach', 5, [-6, 15], [[126, 471, 65], [321, 498, 76], [516, 449, 75], [742, 354, 86], [958, 305, 70], [1142, 317, 65]], [[652, 76, -.18]], [[414, 505, 54, 20], [781, 315, 52, 19], [1002, 349, 51, 19]]],
  ['Saltwind Point', 4, [-14, -18], [[168, 411, 65], [366, 352, 81], [595, 355, 75], [795, 423, 72], [1081, 451, 62]], [[875, 74, .2]], [[343, 402, 48, 19], [558, 308, 56, 20], [1003, 484, 43, 17]]],
  ['Flamingo Key', 3, [12, 23], [[353, 467, 60], [467, 456, 68], [596, 407, 58], [755, 349, 57], [913, 324, 57]], [[600, 96, -.17]], [[717, 396, 41, 18], [855, 287, 38, 17]]],
  ['Neon Narrows', 4, [-12, -24], [[143, 443, 62], [334, 405, 70], [550, 344, 72], [805, 364, 65], [1086, 430, 59]], [[441, 64, .17], [900, 68, -.15]], [[592, 386, 52, 20], [767, 319, 42, 18], [1002, 462, 39, 16]]],
  ['Last Light Links', 5, [-16, 28], [[120, 482, 63], [319, 465, 74], [527, 403, 65], [745, 323, 67], [956, 349, 69], [1140, 410, 60]], [[398, 80, -.14], [854, 92, .24]], [[296, 515, 52, 21], [551, 437, 48, 17], [712, 288, 42, 20], [1018, 331, 57, 23]]],
];

export const LEVELS = layouts.map(([name, par, wind, route, inlets, bunkers], index) => {
  const [teeX, teeZ] = route[0];
  const [pinX, pinZ] = route.at(-1);
  return {
    name, par, wind, route, inlets, bunkers, number: index + 1,
    tee: { x: teeX, z: teeZ }, pin: { x: pinX, z: pinZ },
    yards: Math.round(Math.hypot(pinX - teeX, pinZ - teeZ) * WORLD.yards),
  };
});
