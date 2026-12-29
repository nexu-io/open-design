export const FIELD = { width: 390, height: 693, maxFrame: 0.05 };
export const RULES = {
  energy: 100,
  recovery: 6,
  wrong: 18,
  miss: 21,
  opening: 0.9,
  finish: 0.62,
  points: 100,
  speedBonus: 60,
  streakBonus: 12,
  streakCap: 10
};

export const COLORS = {
  sky: '#233c67',
  land: '#0b2534',
  ink: '#16172c',
  left: '#65eddf',
  right: '#ff91ba',
  gold: '#ffdc75',
  cream: '#fff5db',
  danger: '#ff7389'
};

// L and R are safe sides. Lowercase cues require two taps on that side.
export const STAGES = [
  { name: 'First Light', pattern: 'LRLLRLRR', window: 1.32, gap: 0.48, target: 5, sky: '#7dbebb' },
  { name: 'Bedhead Bend', pattern: 'RLRRLLRLR', window: 1.15, gap: 0.43, target: 6, sky: '#78b2d6' },
  { name: 'Pillow Panic', pattern: 'LLrRLRlRLR', window: 1.04, gap: 0.40, target: 7, sky: '#987dd4' },
  { name: 'Yawning Woods', pattern: 'RlLrrLRlRLL', window: 0.96, gap: 0.36, target: 8, sky: '#67b2a8' },
  { name: 'Caffeine Creek', pattern: 'lRRlLrrLRlRL', window: 0.88, gap: 0.34, target: 9, sky: '#d08da0' },
  { name: 'Heavy Eyelids', pattern: 'RrLlLRrLLrlRR', window: 0.82, gap: 0.31, target: 10, sky: '#8d88cf' },
  { name: 'Snooze Storm', pattern: 'rlRRlLrrLlRLrL', window: 0.77, gap: 0.28, target: 11, sky: '#708bc7' },
  { name: 'Dream Chaser', pattern: 'LrlRlRrLlRrrLlR', window: 0.72, gap: 0.26, target: 12, sky: '#a482cb' },
  { name: 'Midnight Sprint', pattern: 'rlrLLrRlRllRrLrl', window: 0.68, gap: 0.24, target: 13, sky: '#6580ba' },
  { name: 'Wide Awake', pattern: 'lrrLrlRRllRrlrLlRR', window: 0.64, gap: 0.22, target: 15, sky: '#d0a47e' }
];
