export const VIEW = { width: 396, height: 704, maxDpr: 2 };
export const RULES = { maxDelta: 0.05, comboWindow: 3.5, winBonus: 250 };

export const PALETTE = {
  ink: '#182844',
  cream: '#fff4ca',
  gold: '#ffd877',
  amber: '#ab611a',
  mint: '#90ffe0',
  danger: '#ff9b85',
  masonry: ['#f9dba4', '#d29a62', '#885841'],
  chambers: ['#2c4565', '#172337'],
  bestiary: {
    slime: ['#dbff92', '#79c949', '#2a5f44'],
    imp: ['#ffd393', '#e27b50', '#773250'],
    wraith: ['#ebe3ff', '#9e8ce7', '#4c407d'],
    golem: ['#d8ebf2', '#819bb8', '#394f70'],
    dragon: ['#ffe895', '#de7b53', '#753453'],
  },
};

// Rows are listed bottom to top. Each row holds a left and right room.
export const LEVELS = [
  { name: 'The Squire’s Gate', power: 5, rows: [[3, 7], [13, 21]], boss: 45 },
  { name: 'Briarwatch', power: 8, rows: [[14, 5], [24, 11], [73, 43]], boss: 170 },
  { name: 'Copperkeep', power: 12, rows: [[7, 18], [25, 39], [65, 119]], boss: 280 },
  { name: 'Moonvault', power: 14, rows: [[12, 25], [51, 34], [130, 79]], boss: 320 },
  { name: 'The Ash Stair', power: 19, rows: [[37, 18], [61, 28], [150, 94], [382, 237]], boss: 890 },
  { name: 'Frostspire', power: 26, rows: [[25, 45], [48, 130], [245, 189], [690, 462]], boss: 1650 },
  { name: 'Jade Citadel', power: 32, rows: [[31, 62], [120, 86], [309, 210], [830, 471]], boss: 2100 },
  { name: 'The Hollow Crown', power: 41, rows: [[80, 40], [76, 203], [415, 288], [1060, 730]], boss: 2750 },
  { name: 'Stormglass Tower', power: 54, rows: [[47, 100], [199, 343], [735, 520], [1890, 1180]], boss: 4700 },
  { name: 'The Sun King’s Roost', power: 63, rows: [[121, 62], [234, 122], [770, 490], [2010, 1260]], boss: 5050 },
];
