export const VIEW = { width: 420, height: 746 };
export const STORAGE_SLOT = 'star-match-rivals.v2';

export const COLORS = {
  mint: '#73ffdc',
  ice: '#8ae9ff',
  rose: '#ffa0c2',
  ink: '#080c21',
  symbols: ['#80ffe0', '#ffc87b', '#b5a1ff', '#ff8eb5', '#81d9ff', '#f8f49c',
    '#a9ea92', '#ff9d82', '#a0b7ff', '#f5a5ff', '#c1f7ff', '#ffe0c4'],
};

export const SYMBOLS = ['Nova', 'Ringworld', 'Crystal', 'Comet', 'Pulsar', 'Crescent',
  'Satellite', 'Wormhole', 'Flare', 'Orbit', 'Quasar', 'Beacon'];

// Preview, turn limit and rival delay are in seconds. Memory is the chance to use a known match.
export const STAGES = [
  { name: 'First Light', sector: 'Lunar training zone', pairs: 3, cols: 3, preview: 2.6, turn: 16, delay: .95, memory: .20 },
  { name: 'Moonwake', sector: 'Lunar training zone', pairs: 4, cols: 4, preview: 2.5, turn: 15, delay: .88, memory: .27 },
  { name: 'Comet Trail', sector: 'Outer belt', pairs: 6, cols: 4, preview: 2.6, turn: 14, delay: .82, memory: .35 },
  { name: 'Ion Veil', sector: 'Outer belt', pairs: 6, cols: 3, preview: 2.1, turn: 13, delay: .77, memory: .43 },
  { name: 'Glass Nebula', sector: 'Deep orbit', pairs: 8, cols: 4, preview: 2.3, turn: 12, delay: .72, memory: .51 },
  { name: 'Gravity Well', sector: 'Deep orbit', pairs: 8, cols: 4, preview: 1.8, turn: 11, delay: .67, memory: .59 },
  { name: 'Binary Rift', sector: 'Twin-star frontier', pairs: 10, cols: 4, preview: 2.1, turn: 10, delay: .62, memory: .66 },
  { name: 'Eclipse Run', sector: 'Twin-star frontier', pairs: 10, cols: 5, preview: 1.7, turn: 9, delay: .57, memory: .73 },
  { name: 'Event Horizon', sector: 'The far edge', pairs: 12, cols: 4, preview: 1.7, turn: 8, delay: .52, memory: .80 },
  { name: 'Crown of Stars', sector: 'The far edge', pairs: 12, cols: 4, preview: 1.2, turn: 7, delay: .47, memory: .88 },
];
