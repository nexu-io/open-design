export const TRACK = {
  laneWidth: 1.48,
  width: 4.65,
  rowGap: 9.2,
  firstRow: 12,
  steerSpeed: 10.5,
  hitRadius: 0.63,
  maxStains: 3,
  poseTime: 2.15,
};

export const PALETTES = {
  rose:  { dress: 0xf54894, neon: 0xffa5cf, deck: 0x69385a, light: 0xffc4de, label: 'Rose' },
  mint:  { dress: 0x27c7ad, neon: 0x85ffe0, deck: 0x265c62, light: 0xb4ffe8, label: 'Mint' },
  lilac: { dress: 0x9865ff, neon: 0xd8bcff, deck: 0x4b3b7a, light: 0xe0cbff, label: 'Lilac' },
  gold:  { dress: 0xee9c30, neon: 0xffdc80, deck: 0x77513d, light: 0xffdda9, label: 'Gold' },
};

// Each three-character row is left, center, right. d/a match the show theme,
// D/A use the alternate color, * is a crystal, m is mud, and . is open.
export const LEVELS = [
  { name: 'Rose Garden', theme: 'rose', alternate: 'mint', speed: 8.8, goal: 420,
    rows: ['Dd*', '.aA', '*am', 'ma*', 'Ad.', '*ma', 'amD', 'm*a', '*ad'] },
  { name: 'Mint Terrace', theme: 'mint', alternate: 'lilac', speed: 9.4, goal: 500,
    rows: ['*dD', 'a.m', 'm*a', 'DaA', 'a*m', 'm*a', 'adD', 'm*a', 'ma*', 'a.m'] },
  { name: 'Violet Hour', theme: 'lilac', alternate: 'gold', speed: 10, goal: 570,
    rows: ['dD*', 'Ama', 'm*a', 'aAm', '*md', 'am*', 'mAa', 'Da*', 'amA', 'm*a', 'ma.'] },
  { name: 'Golden Atrium', theme: 'gold', alternate: 'rose', speed: 10.6, goal: 650,
    rows: ['*Dd', 'maA', 'a*m', 'Dma', 'am*', 'm*a', '*am', 'mad', 'amA', 'm*a', 'a*m', 'maA'] },
  { name: 'Petal Parade', theme: 'rose', alternate: 'lilac', speed: 11.2, goal: 720,
    rows: ['Dd*', 'mAa', 'am*', 'maA', '*ma', 'aDm', 'md*', 'mAa', 'a*m', '*am', 'm*a', 'amA', '*ad'] },
  { name: 'Jade Arcade', theme: 'mint', alternate: 'gold', speed: 11.7, goal: 800,
    rows: ['d*D', 'mAa', 'ma*', 'amA', 'm*a', 'Dam', 'am*', 'mda', 'amA', '*am', 'mAa', 'am*', 'Aam', 'm*a'] },
  { name: 'Amethyst Gala', theme: 'lilac', alternate: 'mint', speed: 12.2, goal: 880,
    rows: ['*Dd', 'amA', '*am', 'm*a', 'am*', 'mdA', '*ma', 'aAm', 'maD', 'm*a', 'amA', 'Aam', '*ma', 'am*', 'ma*'] },
  { name: 'Gilded Boulevard', theme: 'gold', alternate: 'lilac', speed: 12.7, goal: 960,
    rows: ['dD*', 'mAa', 'am*', '*am', 'm*a', 'adm', 'mAa', 'amD', 'ma*', 'm*a', 'amA', '*am', 'm*a', 'am*', 'mdA', 'a*m'] },
  { name: 'Rose Afterparty', theme: 'rose', alternate: 'gold', speed: 13.2, goal: 1040,
    rows: ['Dd*', 'amA', 'm*a', 'maD', 'am*', '*ma', 'adm', 'mAa', 'am*', '*am', 'm*a', 'aDm', 'maA', '*ma', 'am*', 'ma.', 'mAa'] },
  { name: 'Couture Finale', theme: 'lilac', alternate: 'rose', speed: 13.8, goal: 1140,
    rows: ['*Dd', 'amA', 'm*a', 'maD', 'am*', '*ma', 'adm', 'mAa', 'am*', '*am', 'm*a', 'aDm', 'maA', '*ma', 'am*', 'mad', 'a*m', 'm*a'] },
];
