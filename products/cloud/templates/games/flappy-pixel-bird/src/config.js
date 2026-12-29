export const FIELD = { width: 396, height: 704, ceiling: 42, floor: 660 };
export const FLIGHT = {
  x: 119, startY: 345, radius: 12, gravity: 1050, lift: -318, maxFall: 480,
  firstPipe: 418, pipeWidth: 66, lip: 6, capHeight: 18, perfectRadius: 23,
  step: 1 / 120, maxFrame: 0.05,
};

// Each number is the vertical offset of a gate from the launch height.
export const STAGES = [
  { name: 'First Flight', speed: 142, gap: 194, spacing: 205, route: [0, -28, 16, -16, 34] },
  { name: 'Garden Loop', speed: 149, gap: 185, spacing: 202, route: [10, 44, 10, -38, -62, -22] },
  { name: 'Switchback', speed: 156, gap: 177, spacing: 197, route: [0, -52, 8, 64, 6, -54, -8] },
  { name: 'Canopy Rise', speed: 163, gap: 170, spacing: 193, route: [22, 69, 34, -18, -68, -100, -39, 17] },
  { name: 'Signal Dip', speed: 170, gap: 163, spacing: 189, route: [0, -48, -84, -26, 37, 93, 62, 1, -48] },
  { name: 'Green Circuit', speed: 177, gap: 156, spacing: 185, route: [-15, 46, 94, 29, -40, -96, -60, 9, 75, 29] },
  { name: 'High Voltage', speed: 184, gap: 150, spacing: 181, route: [-18, -87, -112, -42, 33, 81, 9, -65, -7, 69, 21] },
  { name: 'Neon Narrows', speed: 191, gap: 144, spacing: 177, route: [0, 63, 110, 37, -44, -115, -48, 26, 100, 39, -38, -96] },
  { name: 'Warp Relay', speed: 198, gap: 137, spacing: 173, route: [8, -64, -113, -34, 48, 109, 30, -52, 24, 104, 19, -63, -18] },
  { name: 'Last Horizon', speed: 205, gap: 130, spacing: 169, route: [0, 77, 116, 33, -55, -120, -42, 47, 117, 38, -53, -116, -28, 59] },
];

export const ENDLESS = { rise: 84, range: 115, gatesPerTier: 5 };
export const PALETTE = {
  sky: ['#171c42', '#10152f', '#071023'],
  pipe: ['#092e2b', '#13694b', '#42bc6c', '#99ed83', '#278856', '#104738'],
  cap: ['#d2ff9d', '#77dc72', '#2d9e58', '#165b41'],
  mint: '#a6ffd0', gold: '#ffdc86', coral: '#ff8972',
  bird: ['#291b39', '#b64e35', '#f38c39', '#ffbc55', '#ffdc81', '#fff2bf', '#184654', '#65e1dd'],
};
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
