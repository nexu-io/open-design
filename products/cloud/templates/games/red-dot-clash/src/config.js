export const FIELD = { width: 390, height: 800, top: 89, bottom: 690, edge: 19 };
export const PLAYER = { radius: 10, speed: 295, response: 11, shields: 3, grace: 1.35 };
export const RULES = { comboTime: 3.8, maxCombo: 5, nodeRadius: 12, warningTime: .68 };
export const PALETTE = {
  dark: '#171223', sunset: '#472333', salmon: '#ff655f', red: '#a51d49',
  white: '#fff1e3', amber: '#ffcf78', orange: '#d9773b',
  mint: '#acf9f0', teal: '#219eaa', grid: '#ffc49d',
};

// Each stage has three timed waves. A wave lists its patterns in firing order.
export const LEVELS = [
  { name: 'First Contact', seconds: 22, goal: 6, pace: 2.8, speed: 103, waves: [['gate'], ['gate', 'side'], ['side', 'fan']] },
  { name: 'Cross Current', seconds: 25, goal: 7, pace: 2.55, speed: 114, waves: [['side'], ['fan', 'side'], ['cross', 'gate']] },
  { name: 'Broken Gate', seconds: 27, goal: 8, pace: 2.4, speed: 122, waves: [['gate', 'side'], ['cross'], ['pinch', 'gate']] },
  { name: 'Red Meridian', seconds: 29, goal: 9, pace: 2.25, speed: 130, waves: [['fan', 'gate'], ['pinch', 'fan'], ['cross', 'rake']] },
  { name: 'Fault Line', seconds: 30, goal: 10, pace: 2.15, speed: 141, waves: [['rake', 'side'], ['gate', 'pinch'], ['rake', 'cross']] },
  { name: 'Heat Bloom', seconds: 32, goal: 11, pace: 2.03, speed: 147, waves: [['fan', 'pinch'], ['cross', 'ring'], ['ring', 'rake']] },
  { name: 'Narrow Escape', seconds: 34, goal: 12, pace: 1.95, speed: 157, waves: [['pinch', 'gate'], ['rake', 'ring'], ['cross', 'pinch', 'fan']] },
  { name: 'Red Shift', seconds: 36, goal: 13, pace: 1.86, speed: 165, waves: [['cross', 'rake'], ['ring', 'fan'], ['rake', 'pinch', 'ring']] },
  { name: 'Event Horizon', seconds: 38, goal: 14, pace: 1.75, speed: 173, waves: [['ring', 'rake'], ['cross', 'pinch', 'ring'], ['gate', 'ring', 'fan']] },
  { name: 'Last Light', seconds: 40, goal: 15, pace: 1.66, speed: 181, waves: [['pinch', 'rake', 'ring'], ['ring', 'cross', 'fan'], ['rake', 'ring', 'pinch', 'gate']] },
];
