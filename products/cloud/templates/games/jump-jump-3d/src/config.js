export const JUMP = {
  minDistance: 0.95,
  maxDistance: 7.4,
  chargeTime: 1.18,
  arcHeight: 1.7,
  shortFlight: 0.38,
  longFlight: 0.67,
  fallTime: 0.61,
  landingPoints: 100,
  comboLimit: 8,
};

export const PALETTES = [
  { enamel: 0x218c91, light: 0xd7fff2, metal: 0x125366, glow: 0x66ffe2 },
  { enamel: 0x5263ad, light: 0xebecff, metal: 0x333d79, glow: 0xb5bfff },
  { enamel: 0xb56c44, light: 0xffebc8, metal: 0x7c425d, glow: 0xffbd73 },
  { enamel: 0x366993, light: 0xe2f8ff, metal: 0x263e6f, glow: 0x92e8ff },
  { enamel: 0x874f86, light: 0xffe8fa, metal: 0x52355e, glow: 0xffa8df },
];

// Each pad is [x offset, z offset, width, height relative to the launch pad].
export const LEVELS = [
  { name: 'First Flight', palette: 0, precision: .32, pads: [[2.5,-2.7,2.35,0],[.1,-4.2,2.25,.2],[-2.8,-3,2.2,0],[2.9,-3.25,2.15,.15]] },
  { name: 'Clover Drift', palette: 0, precision: .31, pads: [[2.7,-3.2,2.25,0],[-2.4,-3.5,2.1,.2],[2,-4.5,2.05,.4],[.2,-3.1,2.1,.15],[-3.1,-3.4,2,.25]] },
  { name: 'Blue Switchback', palette: 1, precision: .29, pads: [[2.9,-3.45,2.05,.3],[-3.1,-3.1,1.95,.1],[2.9,-4,1.9,.45],[-2.1,-2.65,2,.1],[2.8,-4.1,1.9,.3]] },
  { name: 'Sunstep', palette: 2, precision: .27, pads: [[2.9,-3,2,.45],[.5,-4.25,1.95,.8],[-2.7,-3.7,1.85,1.1],[2.9,-3.2,1.8,.5],[-2.45,-4.3,1.85,.9],[2.8,-3.9,1.8,1.2]] },
  { name: 'Cloudskip', palette: 3, precision: .25, pads: [[2.15,-2.6,1.9,-.15],[3.5,-4.4,1.85,.3],[-2.7,-3,1.8,.05],[.4,-5.4,1.75,.4],[-2.3,-2.2,1.75,-.1],[3.35,-4.25,1.65,.4]] },
  { name: 'Orchid Needle', palette: 4, precision: .24, pads: [[2.7,-3.4,1.65,.2],[-2.1,-3.1,1.6,.5],[3.2,-4.25,1.55,.2],[.3,-2.85,1.65,.45],[-3.25,-4.3,1.5,.3],[2.9,-4.5,1.55,.6]] },
  { name: 'The Long Reach', palette: 2, precision: .23, pads: [[3.7,-4.9,1.8,.2],[-3.65,-5.1,1.65,.4],[2.2,-2.3,1.6,.55],[-3.55,-5.25,1.55,.15],[3.65,-5.25,1.55,.45],[.25,-6.2,1.5,.6],[3.7,-5.15,1.5,.3]] },
  { name: 'Glass Stair', palette: 3, precision: .21, pads: [[2.8,-3.4,1.7,.5],[-2.6,-3.25,1.6,1.05],[3.1,-3.7,1.5,1.6],[-2.4,-3.3,1.5,1.05],[2.8,-4.25,1.45,1.6],[-2.3,-3.8,1.4,2.1],[3.4,-4.3,1.45,2.65]] },
  { name: 'Crosswind', palette: 1, precision: .19, pads: [[3.5,-4.7,1.55,.3],[-2.2,-2.7,1.45,0],[3.4,-4.95,1.5,.5],[-3.3,-4.2,1.4,1],[2.3,-2.1,1.35,.75],[-3.2,-5.3,1.35,1.2],[3.65,-4.95,1.35,.7],[.1,-6.25,1.35,1.2]] },
  { name: 'Skyline Summit', palette: 4, precision: .17, pads: [[3.4,-4.1,1.55,.5],[-3.45,-5.1,1.45,1],[2,-2.2,1.35,.5],[3.1,-5.3,1.35,1.05],[-3.45,-4.85,1.3,1.6],[2,-2.8,1.3,1.1],[-3.6,-5.1,1.25,1.65],[3.5,-5.35,1.25,2.2]] },
];

export function makeCourse(index) {
  const pads = [{ x: 0, y: 0, z: 0, size: 2.7 }];
  for (const [dx, dz, size, y] of LEVELS[index].pads) {
    const previous = pads.at(-1);
    pads.push({ x: previous.x + dx, y, z: previous.z + dz, size });
  }
  return pads;
}
