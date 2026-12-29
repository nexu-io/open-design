export const GRID_SIZE = 10;
export const STABILITY = 3;
export const STORAGE_SLOT = 'courbet-lab-v2';
export const PALETTE = { paper: 0xf1ecdf, red: 0xcf382c, ink: 0x22345f, rim: 0xe0d6c2, gold: 0xffa54d };

export const PHASES = [
  { name: 'Bend', hint: 'The mesh bends around your touch.', duration: 0.28 },
  { name: 'Stretch', hint: 'The image stretches to fit the mesh.', duration: 0.37 },
  { name: 'Reveal', hint: 'The red lines fade to reveal the new image.', duration: 0.63 },
];

// Points are coordinates on the square from −1 to 1. Positive z is up.
export const STAGES = [
  { name: 'First Fold', shape: 'pinch', radius: .23, power: .29, pace: 1, points: [[0, .06], [.53, -.35]] },
  { name: 'Paper Tide', shape: 'wave', radius: .21, power: .35, pace: 1.02, points: [[-.58, .43], [.52, .31], [0, -.51]] },
  { name: 'Cobalt Twist', shape: 'twist', radius: .20, power: .41, pace: 1.05, points: [[-.42, -.48], [0, .52], [.53, -.19]] },
  { name: 'Offset Press', shape: 'shear', radius: .19, power: .45, pace: 1.08, points: [[.55, .54], [-.53, .48], [-.48, -.45]] },
  { name: 'Soft Crater', shape: 'bowl', radius: .18, power: .52, pace: 1.10, points: [[.05, -.04], [-.53, -.54], [.55, -.45]] },
  { name: 'Ribbon Cut', shape: 'ridge', radius: .17, power: .55, pace: 1.13, points: [[-.61, .07], [-.22, .55], [.23, -.55], [.60, .08]] },
  { name: 'Double Tide', shape: 'wave', radius: .16, power: .62, pace: 1.16, points: [[.54, -.48], [-.50, .51], [.51, .52], [-.53, -.47]] },
  { name: 'Counterspin', shape: 'twist', radius: .15, power: -.68, pace: 1.19, points: [[0, .57], [.55, .03], [-.03, -.58], [-.57, .02]] },
  { name: 'Fault Study', shape: 'shear', radius: .14, power: -.72, pace: 1.22, points: [[-.52, -.38], [.48, -.49], [-.55, .45], [.49, .49]] },
  { name: 'Afterimage', shape: 'ridge', radius: .13, power: .79, pace: 1.25, points: [[.10, .06], [-.59, .52], [.59, -.54], [.56, .54], [-.56, -.55]] },
];

export const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
