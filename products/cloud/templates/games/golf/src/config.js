(() => {
  'use strict';
  const palette = {
    sky: '#59bfc5', sea: '#176965', shade: '#081f19',
    grassLight: '#a9dc5f', grass: '#6caf42', grassDark: '#306d33',
    edge: '#bce678', fringe: '#448736', soil: '#493629', soilLight: '#b07843',
    fairwayLight: '#87c854', fairwayDark: '#508e37',
    cream: '#fff6dc', gold: '#ffda77', coral: '#ff785b',
    sandLight: '#ffe8a6', sandDark: '#cb8b4d', waterLight: '#5ad5b4', waterDark: '#167e76',
    bumperLight: '#e5b66a', bumperDark: '#835033',
  };
  const rock = (x, y, w, h) => ({ x, y, w, h });
  const patch = (x, y, rx, ry) => ({ x, y, rx, ry });
  const hole = (name, par, tee, pin, walls = [], sand = [], water = []) =>
    ({ name, par, tee, pin, walls, sand, water, limit: par + 3 });

  window.GolfConfig = {
    width: 800, depth: 460, rail: 28, ballRadius: 8, cupRadius: 16,
    dragMax: 160, maxSpeed: 900, roll: 300, sandRoll: 680, cupSpeed: 390,
    rebound: 0.77, settleSpeed: 13, step: 1 / 180, palette,
    levels: [
      hole('First Light', 2, [150, 315], [644, 134], [],
        [patch(344, 118, 76, 39), patch(593, 339, 65, 35)]),
      hole('Coconut Bend', 2, [146, 336], [648, 118], [rock(390, 112, 33, 144)],
        [patch(275, 134, 58, 42), patch(621, 315, 69, 33)]),
      hole('Tide Pool', 3, [134, 224], [676, 222], [],
        [patch(627, 365, 66, 37)], [patch(405, 226, 106, 91)]),
      hole('Twin Palms', 3, [138, 340], [666, 121],
        [rock(293, 180, 32, 218), rock(501, 65, 32, 219)], [patch(420, 340, 44, 25)]),
      hole('Golden Dunes', 3, [127, 132], [677, 325], [rock(440, 204, 31, 134)],
        [patch(280, 255, 94, 82), patch(607, 159, 80, 56), patch(297, 372, 60, 35)]),
      hole('Breakwater', 3, [127, 346], [676, 344],
        [rock(230, 195, 35, 233), rock(565, 197, 35, 231)], [], [patch(415, 293, 89, 86)]),
      hole('The Narrows', 4, [118, 222], [686, 223],
        [rock(281, 28, 31, 115), rock(281, 217, 31, 215), rock(537, 28, 31, 214), rock(537, 318, 31, 114)],
        [patch(426, 355, 60, 34)], [patch(427, 205, 55, 61)]),
      hole('Sunset Swerve', 4, [134, 335], [666, 110],
        [rock(285, 241, 34, 164), rock(514, 56, 34, 167)],
        [patch(652, 341, 58, 41)], [patch(406, 234, 69, 72)]),
      hole('Buccaneer Bay', 4, [118, 339], [685, 331],
        [rock(224, 165, 30, 267), rock(389, 28, 30, 243), rock(552, 170, 30, 262)],
        [patch(672, 144, 49, 32)], [patch(320, 215, 37, 55), patch(486, 251, 35, 57)]),
    ],
  };
})();
