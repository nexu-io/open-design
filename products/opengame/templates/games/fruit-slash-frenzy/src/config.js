export const FIELD = { width: 1280, height: 720, gravity: 1050 };
export const RULES = {
  strikes: 3, comboWindow: 0.38, comboMinimum: 3, comboBonus: 15, comboExtra: 10,
  minSwipe: 7, launchLead: 0.44, launchStagger: 0.11, bladeLife: 0.14,
};

export const FRUIT = {
  w: { name: 'Watermelon', radius: 48, points: 16, light: '#a9e860', base: '#388949', dark: '#0b443a', flesh: '#ff6272', juice: '#ff95a4', rind: '#c8eb99' },
  p: { name: 'Pineapple', radius: 44, points: 18, light: '#ffe982', base: '#f9ae32', dark: '#a65122', flesh: '#ffcf54', juice: '#fff092', rind: '#ffe5a0' },
  o: { name: 'Orange', radius: 40, points: 12, light: '#ffdf72', base: '#ff9437', dark: '#c04026', flesh: '#ff9e39', juice: '#ffca72', rind: '#ffe1a0' },
  l: { name: 'Lime', radius: 36, points: 12, light: '#efff9d', base: '#a5cf42', dark: '#4b801e', flesh: '#bfe75c', juice: '#eaff9a', rind: '#f1ffbd' },
  b: { name: 'Bomb', radius: 38, points: 0, light: '#8a9b9c', base: '#293339', dark: '#080e16', juice: '#ff9767' },
};

// Each string is one volley, in launch order. A b adds a bomb to that volley.
export const STAGES = [
  { name: 'First Harvest', target: 120, seconds: 22, beat: 1.85, spread: 134, lift: 408, waves: ['o', 'wl', 'op', 'wop', 'lo', 'owb', 'pl', 'wol'] },
  { name: 'Sunlit Grove', target: 180, seconds: 24, beat: 1.72, spread: 141, lift: 419, waves: ['wl', 'oop', 'pw', 'obw', 'lop', 'wplo', 'blw', 'opl'] },
  { name: 'Citrus Current', target: 240, seconds: 26, beat: 1.63, spread: 146, lift: 428, waves: ['olp', 'lwob', 'ool', 'bop', 'woll', 'pwo', 'oblo', 'wolp'] },
  { name: 'Pineapple Pier', target: 310, seconds: 28, beat: 1.54, spread: 153, lift: 435, waves: ['ppw', 'olpb', 'wpop', 'plb', 'wlpp', 'bopw', 'wpl', 'polwp'] },
  { name: 'Melon Monsoon', target: 390, seconds: 30, beat: 1.45, spread: 161, lift: 450, waves: ['wowl', 'pbww', 'wlwo', 'bwop', 'wplw', 'wobw', 'plwoo', 'wlpb'] },
  { name: 'Rind & Thunder', target: 465, seconds: 32, beat: 1.36, spread: 167, lift: 462, waves: ['olwp', 'opblw', 'bwol', 'pwopl', 'lplb', 'wolop', 'plwbo', 'bwplo'] },
  { name: 'Tidal Rush', target: 550, seconds: 34, beat: 1.27, spread: 174, lift: 470, waves: ['lowl', 'blpwo', 'wlolb', 'lpowp', 'wblo', 'olwpl', 'plbwo', 'bwolp'] },
  { name: 'Volcano Market', target: 645, seconds: 36, beat: 1.2, spread: 180, lift: 484, waves: ['bopwl', 'wpwob', 'plowp', 'pbwbo', 'opwlp', 'wlopb', 'bplwp', 'lopwo'] },
  { name: 'Midnight Orchard', target: 745, seconds: 38, beat: 1.12, spread: 183, lift: 497, waves: ['wbpol', 'plwbo', 'olbpw', 'wopwl', 'bplbw', 'wbplo', 'olwpo', 'opbwl'] },
  { name: 'Frenzy Finale', target: 870, seconds: 40, beat: 1.04, spread: 188, lift: 507, waves: ['wopwl', 'blpwo', 'olbpl', 'pwobw', 'bplbo', 'wlwop', 'lbwpb', 'wpbwo', 'olpwl'] },
];
