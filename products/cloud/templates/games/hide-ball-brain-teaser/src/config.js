export const VIEW = Object.freeze({ width: 1280, height: 720 });
export const RULES = Object.freeze({ lives: 3, maxFrame: 0.05, reveal: 0.9, lift: 0.38 });
export const PALETTE = Object.freeze({
  ink: '#080a1a', navy: '#111638', aqua: '#78ffe2', violet: '#9c8aff',
  gold: '#ffce79', rose: '#ff829d', white: '#edf2ff',
});

export const STAGES = [
  { name: 'First Contact', cups: 3, balls: [1], peek: 1.65, speed: 0.65, swaps: [[0,1],[1,2],[0,2]] },
  { name: 'Cross Signals', cups: 3, balls: [0], peek: 1.5, speed: 0.56, swaps: [[0,2],[0,1],[1,2],[0,2]] },
  { name: 'Afterimage', cups: 3, balls: [2], peek: 1.4, speed: 0.46, swaps: [[1,2],[0,1],[0,2],[1,2],[0,1]] },
  { name: 'Wide Array', cups: 4, balls: [1], peek: 1.45, speed: 0.46, swaps: [[1,3],[0,2],[2,3],[0,1],[2,3]] },
  { name: 'Blind Corner', cups: 4, balls: [2], peek: 1.3, speed: 0.40, swaps: [[0,2],[1,3],[0,3],[1,2],[0,1],[0,3]] },
  { name: 'Full Spectrum', cups: 5, balls: [3], peek: 1.3, speed: 0.4, swaps: [[0,3],[1,4],[2,4],[0,2],[1,3],[0,4],[1,2]] },
  { name: 'Twin Signal', cups: 4, balls: [0,2], peek: 1.8, speed: 0.44, swaps: [[0,3],[1,2],[0,2],[1,3],[0,1],[1,3]] },
  { name: 'Double Helix', cups: 5, balls: [1,4], peek: 1.65, speed: 0.38, swaps: [[1,3],[0,4],[0,2],[1,4],[2,3],[0,3],[1,2]] },
  { name: 'Phase Shift', cups: 5, balls: [0,3], peek: 1.5, speed: 0.34, swaps: [[0,4],[1,3],[0,2],[2,4],[0,1],[1,4],[0,3],[2,3]] },
  { name: 'Last Transmission', cups: 5, balls: [1,3], peek: 1.35, speed: 0.31, swaps: [[0,3],[1,4],[2,4],[0,1],[2,3],[1,4],[0,2],[1,3],[0,4]] },
];

export function slotPosition(slot, count) {
  return VIEW.width / 2 + (slot - (count - 1) / 2) * (count === 3 ? 260 : 219);
}
