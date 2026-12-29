export const VIEW = { width: 1280, height: 720, maxStep: 1 / 30 };
export const PALETTE = {
  night: '#08121c',
  teal: '#7cf6d0',
  ice: '#dff9ff',
  orange: '#ff9d54',
  miss: '#ffab91',
};
export const RULES = {
  rimMargin: 0.045,
  flightTime: 0.7,
  followThrough: 0.49,
  swishPoints: 3,
  rimPoints: 2,
  streakBonusCap: 5,
};

export const STAGES = [
  { name: 'Warmup Court', goal: 3, shots: 6, rate: .64, width: .25, targets: [.52], ballX: 315, rimX: 924, rimY: 296, tint: '#23616d' },
  { name: 'Downtown Lights', goal: 4, shots: 7, rate: .72, width: .22, targets: [.54, .62], ballX: 290, rimX: 941, rimY: 283, tint: '#265477' },
  { name: 'Baseline Run', goal: 4, shots: 6, rate: .79, width: .19, targets: [.46, .60, .54], ballX: 360, rimX: 930, rimY: 311, tint: '#365579' },
  { name: 'High Glass', goal: 5, shots: 8, rate: .86, width: .17, targets: [.61, .67, .54], ballX: 280, rimX: 949, rimY: 253, tint: '#395385' },
  { name: 'Crosscourt', goal: 5, shots: 7, rate: .94, width: .155, targets: [.46, .67, .53], ballX: 252, rimX: 973, rimY: 285, tint: '#4d4378' },
  { name: 'Fast Break', goal: 5, shots: 7, rate: 1.03, width: .14, targets: [.52, .64, .39, .72], ballX: 366, rimX: 924, rimY: 287, tint: '#454a87' },
  { name: 'Full Court', goal: 6, shots: 9, rate: 1.11, width: .125, targets: [.65, .48, .72, .55], ballX: 238, rimX: 985, rimY: 278, tint: '#3b537e' },
  { name: 'Clutch Time', goal: 6, shots: 8, rate: 1.2, width: .11, targets: [.44, .64, .52, .73], ballX: 305, rimX: 952, rimY: 253, tint: '#543b75' },
  { name: 'Overtime', goal: 7, shots: 9, rate: 1.3, width: .095, targets: [.57, .73, .45, .68, .51], ballX: 265, rimX: 975, rimY: 265, tint: '#62415f' },
  { name: 'Finals Night', goal: 8, shots: 10, rate: 1.4, width: .08, targets: [.63, .43, .75, .55, .68], ballX: 225, rimX: 991, rimY: 247, tint: '#6d4e46' },
];
