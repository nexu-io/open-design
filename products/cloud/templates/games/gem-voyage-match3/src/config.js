export const SIZE = 8;
export const COLORS = [
  { name: 'Ruby', dark: '#650e49', base: '#ec4274', light: '#ffb8c7' },
  { name: 'Amber', dark: '#87411b', base: '#ff9f39', light: '#fff3a6' },
  { name: 'Jade', dark: '#075b47', base: '#26cf86', light: '#c3ffd1' },
  { name: 'Sapphire', dark: '#143888', base: '#4b8cff', light: '#b9edff' },
  { name: 'Amethyst', dark: '#471d85', base: '#a55bf3', light: '#ebc7ff' },
  { name: 'Aquamarine', dark: '#075b77', base: '#31d5e2', light: '#cbfffc' },
];

export const TIMING = { swap: 0.16, clear: 0.25, fall: 0.31, hint: 5 };
export const POINTS = { gem: 50, seal: 150 };
export const BOOSTERS = {
  row: 'Row Beam', column: 'Column Beam', burst: 'Nova', prism: 'Prism',
};

// Each row is a section of the expedition map. Digits are seal durability.
export const LEVELS = [
  { name: 'Moonwake Shore', region: 'The Coast', moves: 20, colors: 5, seed: 153,
    map: ['........','........','...1....','..111...','........','........','........','........'] },
  { name: 'Lantern Grotto', region: 'The Coast', moves: 20, colors: 5, seed: 262,
    map: ['........','..1..1..','........','..1..1..','..1..1..','........','..1..1..','........'] },
  { name: 'Sunken Causeway', region: 'The Coast', moves: 23, colors: 6, seed: 385,
    map: ['........','.11.....','..1.....','...11...','...11...','.....1..','.....11.','........'] },
  { name: 'Sapphire Steps', region: 'The Highlands', moves: 23, colors: 6, seed: 455,
    map: ['........','..11....','..1.....','..121...','...121..','....11..','........','........'] },
  { name: 'Ember Crossing', region: 'The Highlands', moves: 24, colors: 6, seed: 552,
    map: ['........','.1....1.','..2..2..','...11...','...11...','..2..2..','.1....1.','........'] },
  { name: 'Glasswater Basin', region: 'The Highlands', moves: 25, colors: 6, seed: 626,
    map: ['........','...11...','..1..1..','.12..21.','.12..21.','..1..1..','...11...','........'] },
  { name: 'Celestial Vault', region: 'The Kingdom', moves: 25, colors: 6, seed: 737,
    map: ['1......1','..2..2..','........','2..11..2','2..11..2','........','..2..2..','1......1'] },
  { name: 'Crown of Tides', region: 'The Kingdom', moves: 26, colors: 6, seed: 898,
    map: ['...22...','..1..1..','.2....2.','1..22..1','1..22..1','.2....2.','..1..1..','...22...'] },
  { name: 'Aurora Sanctum', region: 'The Kingdom', moves: 27, colors: 6, seed: 983,
    map: ['..2..2..','.21..12.','21....12','...22...','...22...','21....12','.21..12.','..2..2..'] },
  { name: 'The Prism Throne', region: 'The Kingdom', moves: 32, colors: 6, seed: 1147,
    map: ['2..22..2','.2....2.','..2112..','2.1221.2','2.1221.2','..2112..','.2....2.','2..22..2'] },
];
