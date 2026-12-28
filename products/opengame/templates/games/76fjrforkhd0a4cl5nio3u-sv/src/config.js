export const FIELD = { width: 384, height: 530 };
export const PHYSICS = {
  ball: 6, cup: 10, pull: 102, minPull: 7, maxSpeed: 635,
  step: 1 / 120, grassDrag: 1.12, sandDrag: 4.8, stop: 10,
  cupSpeed: 133, rebound: .72, timeLimit: 120, strokeAllowance: 6,
};

export const PALETTES = [
  { rim: '#917050', bark: '#5f4639', rough: '#27674a', edge: '#144e37', light: '#88cf65', grass: '#61ac50', shade: '#438246', green: '#a3df74', leaves: '#367956', glint: '#6cb073' },
  { rim: '#ac7455', bark: '#674438', rough: '#366a49', edge: '#1c5038', light: '#b2ce68', grass: '#81a64a', shade: '#537c3a', green: '#c2df7b', leaves: '#56804b', glint: '#97ad60' },
  { rim: '#7f7679', bark: '#4a4751', rough: '#275f59', edge: '#174539', light: '#75c985', grass: '#52a16b', shade: '#367754', green: '#96d995', leaves: '#32716b', glint: '#69a78c' },
];

// The route runs from tee to cup. Widths and obstacle coordinates use field units.
export const LEVELS = [
  { name: 'First Light', par: 2, width: 65, route: [[193, 422], [184, 314], [200, 107]], sand: [[234, 248, 17, 33]] },
  { name: 'Sunbeam Bend', par: 3, width: 51, route: [[115, 423], [123, 270], [246, 242], [254, 112]], sand: [[167, 259, 24, 23], [254, 183, 31, 15]] },
  { name: 'Buttercup Bank', par: 3, width: 54, route: [[254, 413], [253, 314], [134, 214], [140, 107]], walls: [[217, 307, 53, 15]], sand: [[157, 177, 21, 25]] },
  { name: 'Mirror Pond', par: 3, width: 58, route: [[180, 421], [174, 287], [221, 212], [191, 108]], water: [[189, 253, 34, 42]], sand: [[224, 311, 19, 26]] },
  { name: 'Juniper Gate', par: 4, width: 54, route: [[123, 421], [244, 356], [235, 237], [126, 156], [139, 101]], walls: [[200, 327, 66, 15], [145, 168, 15, 53]], sand: [[199, 231, 20, 25]] },
  { name: 'Copper Creek', par: 4, width: 53, route: [[240, 428], [115, 347], [116, 248], [244, 209], [244, 112]], water: [[123, 295, 29, 40], [209, 193, 34, 20]], sand: [[239, 272, 22, 18]] },
  { name: 'Switchback Ridge', par: 5, width: 47, route: [[105, 423], [263, 367], [248, 277], [125, 215], [139, 106]], walls: [[186, 350, 16, 46], [228, 257, 55, 15], [93, 174, 52, 15]], sand: [[164, 242, 20, 22]] },
  { name: 'Two Moons', par: 5, width: 58, route: [[191, 424], [243, 350], [142, 255], [222, 159], [189, 107]], water: [[232, 309, 28, 39], [148, 234, 30, 31]], walls: [[199, 176, 55, 16]], sand: [[211, 397, 19, 17]] },
  { name: 'Twilight Narrows', par: 5, width: 46, route: [[270, 415], [112, 359], [108, 265], [265, 240], [262, 110]], water: [[120, 310, 23, 30]], walls: [[187, 361, 16, 39], [175, 243, 16, 36], [220, 168, 52, 15]], sand: [[265, 205, 25, 19]] },
  { name: 'Last Ember', par: 6, width: 50, route: [[113, 428], [259, 375], [236, 283], [125, 237], [154, 145], [250, 111]], water: [[260, 327, 27, 33], [122, 199, 26, 32]], walls: [[182, 391, 15, 48], [202, 256, 16, 45], [185, 111, 15, 56]], sand: [[191, 302, 20, 24], [142, 121, 22, 20]] },
];

export function getHole(index, rotation = 0) {
  const level = LEVELS[index];
  const mirror = rotation % 2 === 1;
  const shift = rotation ? Math.sin(rotation * 37 + index * 13) * 12 : 0;
  // Later laps bend the route and shift its hazards together.
  const xAt = (x, y) => (mirror ? FIELD.width - x : x) + shift +
    (rotation ? Math.sin(y / 94 + rotation * 1.7 + index) * 9 : 0);
  const route = level.route.map(([x, y]) => ({ x: xAt(x, y), y }));
  const areas = (items) => (items ?? []).map(([x, y, rx, ry]) => ({ x: xAt(x, y), y, rx, ry }));
  return {
    ...level, route, tee: route[0], cup: route.at(-1),
    sand: areas(level.sand), water: areas(level.water),
    walls: areas(level.walls).map(({ x, y, rx, ry }) => ({ x: x - (mirror ? rx : 0), y, w: rx, h: ry })),
    palette: PALETTES[(Math.floor(index / 3) + rotation) % PALETTES.length],
    seed: 4177 + index * 83 + rotation * 919,
  };
}
