export const ARENA_WIDTH = 390;
export const LANES = [ARENA_WIDTH * .27, ARENA_WIDTH * .73];
export const PALETTE = [
  { light: '#e0fff5', bright: '#74ffdc', base: '#22bda8', dark: '#145b72', glow: '#52f5dc' },
  { light: '#fff1ed', bright: '#ff8da7', base: '#ec577f', dark: '#842a61', glow: '#ff799d' },
];
export const RULES = {
  reflex: { label: 'REFLEX', hint: 'Tap when the beacon turns green. Early taps lock you out.' },
  burst: { label: 'BURST', hint: 'Tap fast to charge. Red heat locks your pad until it cools.' },
  orbit: { label: 'TIMING', hint: 'Tap when the spinning light crosses the marked arc.' },
  rebound: { label: 'JUMP', hint: 'Tap to jump. Clear incoming blocks to score.' },
};
export const STAGES = [
  { name: 'Greenlight', game: 'reflex', seconds: 14, wait: [0.95, 1.75], reaction: .55, feint: 0 },
  { name: 'Power Surge', game: 'burst', seconds: 15, heat: .24, cool: .54, botPace: .33 },
  { name: 'Orbit Lock', game: 'orbit', seconds: 17, speed: 2.7, window: .52, accuracy: .70 },
  { name: 'Hop Circuit', game: 'rebound', seconds: 17, travel: 1.65, gap: [1.45, 1.72], accuracy: .70 },
  { name: 'False Signal', game: 'reflex', seconds: 17, wait: [.82, 1.65], reaction: .35, feint: .55 },
  { name: 'Heat Sink', game: 'burst', seconds: 17, heat: .30, cool: .58, botPace: .36 },
  { name: 'Counterspin', game: 'orbit', seconds: 18, speed: 3.55, window: .39, accuracy: .84, shift: true },
  { name: 'Double Hop', game: 'rebound', seconds: 18, travel: 1.37, gap: [.91, 1.44], accuracy: .83 },
  { name: 'Redline', game: 'reflex', seconds: 19, wait: [.70, 1.51], reaction: .24, feint: .76 },
  { name: 'Final Orbit', game: 'orbit', seconds: 21, speed: 4.25, window: .30, accuracy: .93, shift: true },
];
export const TUNING = {
  countdown: 3,
  jump: .69,
  hurdleClearance: .42,
  burstLock: .85,
  orbitMiss: .38,
};
