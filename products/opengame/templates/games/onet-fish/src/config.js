export const TUNING = {
  matchPoints: 100,
  comboWindow: 3.4,
  comboStep: 35,
  comboCap: 6,
  hintCost: 40,
  shuffleCost: 80,
  maxStep: 0.05,
};

// Each # is a tile. Dots are open water, including the spaces inside a shape.
export const STAGES = [
  { name: 'Sunlit Cove', depth: 12, seconds: 90, species: 4, rows: ['####','####','####','####'] },
  { name: 'Anemone Lane', depth: 24, seconds: 100, species: 5, rows: ['.####.','######','######','######','.####.'] },
  { name: 'Coral Arch', depth: 38, seconds: 110, species: 5, rows: ['.####.','######','##..##','##..##','######','######'] },
  { name: 'Kelp Garden', depth: 52, seconds: 115, species: 6, rows: ['##..##','######','######','######','######','##..##','######'] },
  { name: 'Glass Lagoon', depth: 70, seconds: 120, species: 7, rows: ['.####.','######','######','##..##','######','######','######','.####.'] },
  { name: 'Pearl Drift', depth: 91, seconds: 130, species: 7, rows: ['..###..','.#####.','#######','###.###','#######','###.###','.#####.','..###..'] },
  { name: 'Midnight Reef', depth: 118, seconds: 140, species: 8, rows: ['#######','#######','#######','###.###','###.###','#######','#######','#######'] },
  { name: 'Lantern Trench', depth: 151, seconds: 150, species: 9, rows: ['.#####.','#######','#######','##.####','###..##','#######','#######','#######','.#####.'] },
  { name: 'Tidal Vault', depth: 196, seconds: 160, species: 9, rows: ['########','########','###..###','########','########','###..###','########','########','########'] },
  { name: 'The Deep Blue', depth: 250, seconds: 170, species: 10, rows: ['########','########','########','########','########','########','########','########','########','########'] },
];

export const SPECIES = [
  { name: 'Clownfish', shape: 'clown', light: '#ffdf84', color: '#ff844f', dark: '#a32d38', pearl: '#fff0d2' },
  { name: 'Blue tang', shape: 'tang', light: '#a3efff', color: '#55a8ff', dark: '#2a3d9e', pearl: '#ffe47c' },
  { name: 'Pufferfish', shape: 'puffer', light: '#fff7b1', color: '#f5b83f', dark: '#a66b27', pearl: '#fff6cb' },
  { name: 'Jellyfish', shape: 'jelly', light: '#ffd4fa', color: '#f091e6', dark: '#8840a7', pearl: '#ffdcff' },
  { name: 'Manta ray', shape: 'ray', light: '#b9ffdc', color: '#63d8ac', dark: '#276c74', pearl: '#e5fff0' },
  { name: 'Seahorse', shape: 'horse', light: '#e7e5a1', color: '#b3c951', dark: '#5a712a', pearl: '#fcf6bd' },
  { name: 'Octopus', shape: 'octo', light: '#ffb8b6', color: '#f375a0', dark: '#963875', pearl: '#ffd3d8' },
  { name: 'Lionfish', shape: 'lion', light: '#ffe3c7', color: '#d59770', dark: '#863542', pearl: '#fff0ce' },
  { name: 'Anglerfish', shape: 'angler', light: '#aec3fa', color: '#8789eb', dark: '#494486', pearl: '#ecffaa' },
  { name: 'Swordfish', shape: 'sword', light: '#bff4f6', color: '#5dbed1', dark: '#286482', pearl: '#ddffff' },
];

export const PALETTE = {
  surface: '#124e6a', middle: '#092d48', abyss: '#031225', ink: '#021222',
  mint: '#9afbe2', gold: '#ffe6a1', foam: '#e8ffff', coral: '#ff9f96',
};
