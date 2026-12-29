export const FIELD = { width: 390, height: 760, surface: 153, floor: 730 };

export const RULES = {
  lives: 3,
  speed: 235,
  steering: 8,
  comboWindow: 2.6,
  evolution: [5, 11, 19],
  invulnerability: 1.55,
  warningTime: 0.75,
  foodPoints: 100,
};

export const PALETTES = {
  player: ['#58274b', '#c05a43', '#ee8e47', '#ffbd54', '#ffe297', '#fff4cf'],
  evolved: ['#542c59', '#b45164', '#f17c6d', '#ffc762', '#fff0a3', '#fff9db'],
  maxed: ['#58346b', '#a65388', '#e67bae', '#ffc180', '#fff0a6', '#fff9dc'],
  hunter: ['#342649', '#66466b', '#a35685', '#e586a2', '#ffc5bb', '#fff2dc'],
  dart: ['#183349', '#295574', '#538798', '#75c4c4', '#baf1d6', '#ebfff5'],
  brute: ['#382c54', '#514371', '#80679c', '#b199c9', '#e5cfff', '#fff3f3'],
};

export const PREDATORS = {
  hunter: { speed: 105, size: 2.4, sway: 20, frequency: 2.2, pursuit: 0 },
  dart: { speed: 171, size: 1.85, sway: 9, frequency: 3.0, pursuit: 0 },
  brute: { speed: 76, size: 3.25, sway: 11, frequency: 1.6, pursuit: 25 },
};

export const FOOD_PATTERNS = {
  cove: [[.21, .34], [.35, .24], [.53, .21], [.70, .31], [.73, .48], [.55, .62], [.35, .63]],
  terraces: [[.20, .20], [.38, .31], [.57, .22], [.77, .29], [.68, .53], [.50, .66], [.31, .73]],
  ribbon: [[.19, .63], [.29, .48], [.41, .34], [.56, .29], [.70, .40], [.77, .54], [.64, .70]],
  tide: [[.27, .22], [.52, .22], [.74, .39], [.72, .59], [.56, .73], [.32, .71], [.21, .50]],
  trench: [[.20, .30], [.28, .49], [.41, .68], [.58, .68], [.69, .49], [.78, .31], [.50, .28]],
};

// Wave entries are [second, entry side, lane fraction, predator type].
export const LEVELS = [
  { name: 'Sunlit Reef', goal: 8, tint: '#138c8d', current: 5, tempo: 1, pattern: 'cove', cycle: 12,
    waves: [[2.2, 'right', .37, 'hunter'], [6, 'left', .69, 'hunter'], [9.1, 'right', .56, 'hunter']] },
  { name: 'Coral Steps', goal: 10, tint: '#217f92', current: 9, tempo: 1, pattern: 'terraces', cycle: 12,
    waves: [[1.2, 'left', .30, 'hunter'], [4.4, 'right', .61, 'hunter'], [8.4, 'left', .44, 'dart'], [10, 'right', .77, 'hunter']] },
  { name: 'Ribbon Current', goal: 12, tint: '#117381', current: 16, tempo: 1.02, pattern: 'ribbon', cycle: 11,
    waves: [[1, 'right', .65, 'dart'], [3.3, 'left', .31, 'hunter'], [6, 'right', .45, 'hunter'], [8, 'left', .68, 'dart']] },
  { name: 'Sapphire Shelf', goal: 13, tint: '#2857a4', current: 19, tempo: 1.08, pattern: 'tide', cycle: 12,
    waves: [[1, 'left', .49, 'brute'], [3.8, 'right', .23, 'dart'], [5.8, 'right', .73, 'hunter'], [8.5, 'left', .36, 'dart'], [9.9, 'right', .54, 'hunter']] },
  { name: 'Moonfoam Bay', goal: 15, tint: '#535497', current: 22, tempo: 1.10, pattern: 'cove', cycle: 11,
    waves: [[1, 'right', .30, 'hunter'], [2, 'left', .70, 'dart'], [4.2, 'right', .49, 'brute'], [6.5, 'left', .26, 'hunter'], [8.6, 'right', .76, 'dart']] },
  { name: 'Lantern Drift', goal: 16, tint: '#694391', current: 25, tempo: 1.12, pattern: 'terraces', cycle: 11,
    waves: [[.9, 'left', .69, 'brute'], [2.6, 'right', .29, 'dart'], [4.1, 'left', .39, 'hunter'], [6.1, 'right', .59, 'hunter'], [7.5, 'left', .25, 'dart'], [9, 'right', .74, 'dart']] },
  { name: 'Glasswater Run', goal: 18, tint: '#265ca1', current: 32, tempo: 1.16, pattern: 'ribbon', cycle: 11,
    waves: [[.9, 'right', .25, 'dart'], [1.8, 'left', .76, 'dart'], [3.6, 'right', .52, 'brute'], [5.8, 'left', .36, 'dart'], [7.2, 'right', .65, 'hunter'], [8.9, 'left', .50, 'dart']] },
  { name: 'Twilight Trench', goal: 19, tint: '#393283', current: 34, tempo: 1.20, pattern: 'trench', cycle: 11,
    waves: [[.9, 'left', .33, 'brute'], [1.6, 'right', .69, 'hunter'], [3.2, 'right', .45, 'dart'], [5.4, 'left', .58, 'brute'], [7.2, 'right', .26, 'dart'], [8.7, 'left', .76, 'dart']] },
  { name: 'Crown of Kelp', goal: 21, tint: '#10756e', current: 38, tempo: 1.24, pattern: 'tide', cycle: 11,
    waves: [[.9, 'right', .46, 'brute'], [1.3, 'left', .74, 'dart'], [3.3, 'left', .25, 'hunter'], [4.8, 'right', .64, 'dart'], [6.2, 'left', .53, 'brute'], [8.1, 'right', .34, 'dart'], [9.1, 'left', .70, 'hunter']] },
  { name: 'Oceanheart', goal: 24, tint: '#523a89', current: 43, tempo: 1.29, pattern: 'trench', cycle: 11,
    waves: [[.8, 'left', .43, 'brute'], [1.3, 'right', .71, 'dart'], [3.1, 'right', .28, 'dart'], [4.4, 'left', .65, 'brute'], [5.3, 'right', .51, 'hunter'], [6.9, 'left', .29, 'dart'], [8.1, 'right', .75, 'brute'], [9.5, 'left', .49, 'dart']] },
];
