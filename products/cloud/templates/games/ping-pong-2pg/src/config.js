export const VIEW = { width: 1280, height: 720 };
export const FIELD = { left: 128, right: 1152, top: 132, bottom: 610 };
export const PHYSICS = {
  step: 1 / 120, ballRadius: 10, paddleWidth: 22, paddleInset: 42,
  playerSpeed: 960, serveDelay: .86, pointDelay: .95, maxAngle: 1.02,
  spinTransfer: .48, spinDecay: 1.9, speedLimit: 1380,
};

export const COLORS = {
  lime: '#e0ff87', cyan: '#79dff2', white: '#f4f8e9', muted: '#9bb7b4',
};

// Pace is ball speed, reach is paddle height, and aim controls CPU accuracy.
export const STAGES = [
  { name: 'First Serve',   points: 3, pace: 455, reach: 124, cpu: 300, aim: .27, gain: 1.035, tint: '#315653' },
  { name: 'Baseline',      points: 3, pace: 495, reach: 118, cpu: 340, aim: .34, gain: 1.043, tint: '#345b54' },
  { name: 'Crosscourt',    points: 4, pace: 535, reach: 112, cpu: 375, aim: .40, gain: 1.050, tint: '#355a67' },
  { name: 'Fast Felt',     points: 4, pace: 598, reach: 110, cpu: 408, aim: .47, gain: 1.061, tint: '#456451' },
  { name: 'Side Spin',     points: 4, pace: 626, reach: 106, cpu: 438, aim: .54, gain: 1.064, tint: '#365c69', spin: 1.36 },
  { name: 'Bank Shot',     points: 5, pace: 663, reach: 102, cpu: 466, aim: .60, gain: 1.070, tint: '#4f5870', sweep: .45 },
  { name: 'Quick Hands',   points: 5, pace: 715, reach: 98,  cpu: 499, aim: .67, gain: 1.077, tint: '#42634c', delay: .67 },
  { name: 'After Hours',   points: 5, pace: 753, reach: 92,  cpu: 531, aim: .75, gain: 1.084, tint: '#4a5374', spin: 1.45 },
  { name: 'Break Point',   points: 6, pace: 805, reach: 88,  cpu: 567, aim: .82, gain: 1.090, tint: '#59614a', sweep: .58, delay: .61 },
  { name: 'Club Final',    points: 7, pace: 850, reach: 84,  cpu: 603, aim: .88, gain: 1.098, tint: '#496d67', spin: 1.6, sweep: .52, delay: .58 },
];

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const center = { x: (FIELD.left + FIELD.right) / 2, y: (FIELD.top + FIELD.bottom) / 2 };
