export const VIEW = { width: 1280, height: 720, roof: 502 };
export const RUN = {
  start: 90, gravity: 1900, impulse: 730, slideTime: .63, buffer: .12,
  coyote: .085, standing: 63, crouched: 24, radius: 15, beamClearance: 33,
  step: 1 / 120, frameLimit: .05
};

export const PALETTES = [
  { sky: '#316974', haze: '#f5ce91', far: '#597e7b', near: '#23494c', highlight: '#dafa73', roof: '#76a590', wall: '#193831' },
  { sky: '#485679', haze: '#ffd39d', far: '#796c89', near: '#393751', highlight: '#ffd87e', roof: '#9589ab', wall: '#2f2c4a' },
  { sky: '#225368', haze: '#92d5bd', far: '#477f86', near: '#214454', highlight: '#9fffea', roof: '#6baba9', wall: '#173642' },
  { sky: '#303957', haze: '#edaa9f', far: '#7b647f', near: '#382d4f', highlight: '#ffbe90', roof: '#8c799c', wall: '#342a4b' },
  { sky: '#122546', haze: '#679aaf', far: '#375d75', near: '#192f49', highlight: '#dafa73', roof: '#528995', wall: '#142b3c' }
];

// Each beat gives the clear distance from the previous obstacle, then its width.
// Positive widths cut a gap in the roof. Negative widths place an overhead beam.
const ROUTES = [
  ['First Light', 335, 0, [[490, 106], [550, -95], [540, 120], [430, -80], [380, 132]]],
  ['Garden Line', 354, 0, [[480, 130], [390, 115], [430, -90], [395, 145], [325, -96], [410, 145]]],
  ['Water Towers', 374, 1, [[450, -80], [340, -88], [420, 150], [340, 135], [310, -88], [340, 156], [290, -80]]],
  ['Rail Yard', 394, 1, [[460, 144], [300, -100], [325, 160], [315, -100], [290, 156], [270, -84], [340, 170]]],
  ['Canal Cut', 414, 2, [[450, 164], [320, 175], [280, -90], [260, -105], [325, 167], [285, 182], [260, -96]]],
  ['Glass District', 435, 2, [[460, -95], [275, 180], [270, -98], [280, 190], [310, 150], [244, -104], [265, 190], [255, -88]]],
  ['Crane Alley', 453, 3, [[430, 185], [250, -104], [240, -102], [255, 190], [235, -80], [278, 205], [240, 175], [250, -98]]],
  ['Redline', 473, 3, [[440, 193], [255, 205], [230, -112], [242, 202], [230, -98], [234, -108], [262, 213], [230, -105], [248, 200]]],
  ['Night Shift', 495, 4, [[433, -100], [231, 222], [223, -108], [228, 225], [247, 204], [213, -100], [210, -109], [232, 230], [216, 221]]],
  ['Skyline Sprint', 518, 4, [[445, 231], [225, -106], [222, 237], [214, -110], [218, 231], [209, -104], [210, -108], [224, 244], [224, 230], [212, -114]]]
];

export const LEVELS = ROUTES.map(([name, speed, palette, beats]) => {
  const obstacles = [];
  const coins = [];
  let end = 0;
  for (const [distance, width] of beats) {
    const start = end + distance;
    end = start + Math.abs(width);
    const type = width > 0 ? 'gap' : 'beam';
    obstacles.push({ type, start, end });
    if (type === 'gap') {
      coins.push({ x: start - 38, z: 78 }, { x: (start + end) / 2, z: 120 }, { x: end + 32, z: 74 });
    } else {
      coins.push({ x: start + 11, z: 17 }, { x: end - 11, z: 17 });
    }
  }
  return { name, speed, palette: PALETTES[palette], obstacles, coins, finish: end + 445 };
});
