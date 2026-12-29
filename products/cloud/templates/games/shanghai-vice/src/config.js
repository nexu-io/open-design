export const PALETTE = {
  night: 0x1d253e, fog: 0x493e5c, road: 0x282633, stone: 0x55444b,
  gold: 0xffbd87, ivory: 0xffe4c0, red: 0xf32b47, cyan: 0x53e5fa,
  river: 0x23243b, window: 0xffb977, blueWindow: 0x86b5d9,
};

export const ROAD = {
  halfWidth: 12, lanes: [-8.4, -2.8, 2.8, 8.4], gateWidth: 3.65,
  firstGate: 105, gateGap: 125, segment: 110,
};

export const TUNING = {
  maxDt: 1 / 30, armor: 100, boostMax: 100, transformCost: 28,
  mechaDrain: 12, recharge: 10, shotDelay: .46, shotRange: 123,
  carSpeed: 76, mechaSpeed: 53, footSpeed: 22, switchDelay: 1.25,
};

export const DRIVERS = [
  { name: 'Lin', role: 'Wheelman', color: PALETTE.red, speed: 1.07, grip: 1 },
  { name: 'Jade', role: 'Interceptor', color: PALETTE.cyan, speed: 1, grip: 1.22 },
];

export const MODES = {
  story: { name: 'Story Run', time: 1, damage: 1, patrol: 0 },
  pursuit: { name: 'Hot Pursuit', time: .85, damage: 1.28, patrol: 1 },
};

export const STAGES = [
  { name: 'The Bund', district: 'Huangpu Waterfront', brief: 'Hit the lit gates and lose the waterfront patrol.', lanes: [1, 2, 0, 2, 3], need: 4, time: 42, heat: 1, traffic: 3, hue: '#ff8967' },
  { name: 'Last Ferry', district: 'Shiliupu Docks', brief: 'Cross the ferry lanes before the harbor closes.', lanes: [2, 3, 1, 0, 2, 1], need: 4, time: 43, heat: 2, traffic: 4, hue: '#ffc07b' },
  { name: 'Glass Mile', district: 'Lujiazui Financial Row', brief: 'Sweep the boulevard through tighter traffic.', lanes: [0, 1, 3, 2, 0, 3], need: 5, time: 43, heat: 2, traffic: 5, hue: '#92ddff' },
  { name: 'Red Lantern', district: 'Old City Loop', brief: 'Watch for staggered barricades between gates.', lanes: [3, 1, 0, 2, 1, 3, 0], need: 5, time: 47, heat: 3, traffic: 5, hue: '#ff7376' },
  { name: 'Pearl Signal', district: 'Oriental Pearl Approach', brief: 'Break the first roadblock with the beam rifle.', lanes: [1, 3, 2, 0, 1, 2, 0], need: 5, time: 46, heat: 3, traffic: 6, hue: '#c7aaff' },
  { name: 'Neon Underpass', district: 'Yan’an East Ramp', brief: 'Change lanes early as the pursuit closes in.', lanes: [0, 2, 3, 1, 2, 0, 3, 1], need: 6, time: 48, heat: 4, traffic: 6, hue: '#70e9de' },
  { name: 'Midnight Crane', district: 'North Bund Yards', brief: 'Pick your gaps through paired roadblocks.', lanes: [2, 0, 1, 3, 0, 2, 1, 3], need: 6, time: 49, heat: 4, traffic: 7, hue: '#ffd780' },
  { name: 'Black Current', district: 'Huangpu Expressway', brief: 'Stay ahead of five-star interceptors.', lanes: [3, 2, 0, 3, 1, 0, 2, 3, 1], need: 7, time: 52, heat: 5, traffic: 7, hue: '#ff9bcd' },
  { name: 'Skyline Lockdown', district: 'Pudong Outer Ring', brief: 'Keep charge in reserve for the final roadblocks.', lanes: [1, 0, 3, 2, 0, 1, 3, 0, 2], need: 7, time: 50, heat: 5, traffic: 8, hue: '#b9c5ff' },
  { name: 'Six-Star Sunrise', district: 'Waibaidu Crossing', brief: 'Run the full pursuit and reach the bridge.', lanes: [2, 0, 3, 1, 2, 0, 3, 2, 1, 3], need: 8, time: 52, heat: 6, traffic: 9, hue: '#ff8967' },
];

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
export const gateZ = index => -(ROAD.firstGate + index * ROAD.gateGap);

export function randomFrom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
