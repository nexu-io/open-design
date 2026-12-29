export const FIELD = {
  halfWidth: 3.18, front: 7.15, back: -9.2, launch: 5.95,
  halfCube: 0.58, aimLimit: 2.53, limit: 3.65,
};

export const PHYSICS = {
  step: 1 / 120, shotSpeed: 22, drag: 1.85, rebound: 0.62,
  gravity: 20, settleSpeed: 0.55, settleTime: 0.16, shotTimeout: 3.2,
};

export const PALETTE = [
  0xffca72, 0xff8d78, 0xa995fd, 0x73dcd0, 0x70b8fa, 0xf497cf,
  0xbbe973, 0xffa058, 0x8cc5ff, 0xdbadff, 0x78ecd8, 0xfcdd79,
];

export const cubeColor = value => PALETTE[(Math.log2(value) - 1) % PALETTE.length];

// Each layout entry is [lane X, runway Z, cube value]. Shots list the opening queue.
export const STAGES = [
  { name: 'First Contact', goal: 8, budget: 8, shots: [2, 4, 2, 2, 4],
    layout: [[-2.05, -3.7, 4], [0, -2.4, 2], [0, -5.1, 4], [2.05, -4, 2]] },
  { name: 'Double Take', goal: 16, budget: 9, shots: [4, 4, 2, 8, 4],
    layout: [[-2, -3.1, 4], [-2, -5.8, 8], [0, -2.4, 2], [2, -3.6, 4], [1, -6.8, 2]] },
  { name: 'Side Circuit', goal: 32, budget: 10, shots: [8, 4, 8, 16, 2],
    layout: [[2, -1.9, 8], [2, -4.7, 16], [-2, -1.2, 4], [0, -2.8, 8], [-1, -6.3, 8]] },
  { name: 'Hot Streak', goal: 64, budget: 10, shots: [8, 16, 4, 8, 16],
    layout: [[0, -1.2, 8], [0, -3.5, 16], [0, -6, 32], [-2.15, -2.1, 4], [2.15, -2.4, 16], [1.8, -6, 8]] },
  { name: 'Cross Traffic', goal: 128, budget: 11, shots: [16, 16, 32, 8, 16],
    layout: [[-2, -1, 16], [-2, -3.5, 32], [-2, -6.1, 64], [0, -1.7, 8], [2, -3, 16], [1, -6, 32]] },
  { name: 'Pressure Lane', goal: 256, budget: 11, shots: [16, 32, 16, 64, 32],
    layout: [[0, -1.1, 16], [0, -3.3, 32], [0, -5.5, 64], [0, -7.7, 128], [-2.1, 0.7, 32], [2.1, -0.3, 16], [2.1, -3.1, 32]] },
  { name: 'Parallel Lines', goal: 512, budget: 12, shots: [32, 64, 64, 128, 32],
    layout: [[-2, -1.4, 64], [-2, -3.8, 128], [2, -0.8, 64], [2, -3.4, 128], [2, -6, 256], [0, -2.6, 32], [0, -5.5, 64]] },
  { name: 'High Voltage', goal: 1024, budget: 12, shots: [128, 64, 128, 256, 128],
    layout: [[-2, -1.1, 64], [-2, -3.3, 128], [-2, -5.5, 256], [-2, -7.7, 512], [0, 0.1, 128], [2, 1, 64], [2, -2.1, 128], [1.45, -5.5, 256]] },
  { name: 'The 2048 Run', goal: 2048, budget: 13, shots: [64, 128, 256, 128, 512],
    layout: [[0, -0.2, 128], [0, -2.55, 256], [0, -4.9, 512], [0, -7.25, 1024], [-2, 1.4, 256], [2, 1.1, 128], [-2, -2, 256], [2, -3, 512]] },
  { name: 'Beyond the Chain', goal: 4096, budget: 14, shots: [128, 64, 256, 512, 128],
    layout: [[2, 0, 256], [2, -2.3, 512], [2, -4.6, 1024], [2, -6.9, 2048], [0, 0.2, 128], [-2, 1.75, 256], [-2, -1.3, 128], [-1.7, -4.6, 512], [0, -6.8, 1024]] },
];

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
