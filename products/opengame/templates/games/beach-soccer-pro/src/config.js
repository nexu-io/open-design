export const VIEW = { width: 1280, height: 720, center: 780, horizon: 401, depth: 235 };

export const PITCH = {
  goalHalf: 212,
  bar: 124,
  post: 6,
  ball: 7.5,
  gravity: 640,
  shotDepth: 0.86,
  playerLane: 136,
  passTime: 0.36,
  volleyWindow: 1.65,
  replayTime: 1.34,
};

export const COLORS = {
  cyan: '#40e5d4',
  mint: '#baffdf',
  ink: '#092f39',
  white: '#fff9e8',
  coral: '#ff6551',
  orange: '#ff9974',
  sun: '#ffce62',
  sand: '#ffd889',
};

export const STAGES = [
  { name: 'Sunrise Bay', rival: 'Bay Breakers', goals: 2, shots: 6, keeper: 170, read: .38, delay: .29, guard: [0], backs: [] },
  { name: 'Coral Coast', rival: 'Coral Crew', goals: 2, shots: 6, keeper: 215, read: .46, delay: .24, guard: [30, -45], backs: [[-52, .40, 31, 1.8]] },
  { name: 'Palm Drift', rival: 'Palm Riders', goals: 3, shots: 7, keeper: 233, read: .50, delay: .22, guard: [-55, 25, 58], backs: [[65, .43, 49, 1.75]] },
  { name: 'Mango Point', rival: 'Mango United', goals: 3, shots: 7, keeper: 255, read: .54, delay: .20, guard: [72, 65, -70], backs: [[-83, .39, 38, 2.2], [79, .51, 28, 1.5]] },
  { name: 'Lagoon Clash', rival: 'Lagoon Tide', goals: 3, shots: 6, keeper: 280, read: .59, delay: .18, guard: [-87, 78, 75], backs: [[-94, .45, 48, 2.4], [101, .37, 44, 1.8]] },
  { name: 'Golden Dunes', rival: 'Dune Rovers', goals: 4, shots: 8, keeper: 296, read: .63, delay: .17, guard: [100, -90, -82, 94], backs: [[-71, .34, 69, 2.4], [87, .53, 34, 2.35]] },
  { name: 'Sunset Semi', rival: 'Sunset 11', goals: 4, shots: 7, keeper: 318, read: .68, delay: .15, guard: [-116, -104, 106, 118], backs: [[-96, .48, 60, 2.6], [96, .38, 64, 2.3]] },
  { name: 'Beach Cup Final', rival: 'Crown Coast', goals: 4, shots: 7, keeper: 340, read: .73, delay: .13, guard: [132, 114, -130, -112], backs: [[-98, .38, 74, 2.7], [90, .51, 58, 2.85]] },
];

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const mix = (from, to, t) => from + (to - from) * t;
export const defaultAim = () => ({ x: .68, lift: .69, power: .72, spin: 0 });

export function project(x, depth, height = 0) {
  const scale = 1 + depth * .51;
  return { x: VIEW.center + x * scale, y: VIEW.horizon + depth * VIEW.depth - height * scale, scale };
}
