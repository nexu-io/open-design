export const FIELD = { width: 1280, height: 720, aimSpeed: 530 };
export const RULES = { cooldown: 0.16, resetTarget: 0.48, comboBonus: 2, comboCap: 5 };
export const PALETTE = {
  ink: '#0b1015', steel: '#263740', light: '#ffc078', hot: '#ff743f',
  paper: '#f7dfb9', deep: '#411f1e', snow: '#fff3da', miss: '#b9c8cf',
};

const target = (x, y, radius, travel = 0, speed = 0, path = 'rail', phase = 0) =>
  ({ x, y, radius, travel, speed, path, phase });

export const LEVELS = [
  { name: 'First Light', ammo: 8, goal: 44, note: 'Fixed target. Find the bright center.',
    targets: [target(640, 333, 103)] },
  { name: 'Side Track', ammo: 9, goal: 56, note: 'A wide sweep on a single rail.',
    targets: [target(640, 327, 91, 248, 1.15)] },
  { name: 'High & Low', ammo: 9, goal: 65, note: 'Two targets on opposing tracks.',
    targets: [target(392, 290, 72, 134, 1.35), target(888, 403, 80, 145, 1.5, 'rail', 2)] },
  { name: 'Pendulum', ammo: 9, goal: 72, note: 'Follow the arc of a hanging target.',
    targets: [target(640, 350, 80, 260, 1.6, 'swing')] },
  { name: 'Switchback', ammo: 10, goal: 86, note: 'Two rails running in opposite directions.',
    targets: [target(380, 296, 68, 170, 1.92), target(893, 394, 67, 155, 2, 'rail', 2.3)] },
  { name: 'Dead Lift', ammo: 10, goal: 95, note: 'One target climbs as the other sweeps.',
    targets: [target(389, 329, 62, 85, 2, 'lift'), target(877, 359, 66, 175, 2.1, 'rail', 2.8)] },
  { name: 'Double Swing', ammo: 11, goal: 112, note: 'Two pendulums with different tempos.',
    targets: [target(398, 329, 60, 184, 2.25, 'swing'), target(905, 390, 56, 157, 2.45, 'swing', 1.7)] },
  { name: 'Crosswind', ammo: 11, goal: 124, note: 'Small targets in opposing orbits.',
    targets: [target(391, 327, 56, 184, 2.5, 'orbit'), target(895, 360, 50, 177, -2.7, 'orbit', 1.6)] },
  { name: 'Fast Lane', ammo: 12, goal: 146, note: 'Three targets moving at different speeds.',
    targets: [target(291, 376, 49, 115, 3.15, 'rail'), target(644, 314, 52, 91, 2.8, 'lift', .8),
      target(989, 379, 46, 115, 3.4, 'orbit', 2.6)] },
  { name: 'Final Flight', ammo: 12, goal: 164, note: 'Tight centers. Keep the ten-ring streak alive.',
    targets: [target(302, 345, 46, 132, 3.45, 'swing', .6), target(642, 348, 43, 104, 3.6, 'orbit', 2.5),
      target(992, 355, 44, 111, 3.8, 'rail', 3.2)] },
];

export const MENU_TARGET = target(927, 342, 135, 25, 0.84, 'swing');
export const CENTER_RADIUS = 0.21;
export const stageLabel = (index) => String(index + 1).padStart(2, '0');
