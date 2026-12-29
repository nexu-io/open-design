export const BOARD = { width: 360, height: 470, top: 0.196, bottom: 0.804, inset: 0.035 };
export const RULES = { missCost: 2, comboWindow: 3.2, hintDuration: 2.4, catchPoints: 100, maxDelta: 0.05 };

// Sky, distant hill, near hill, ground, shade, paths, and shared prop/camouflage colors.
export const PALETTES = {
  meadow: ['#afdfba', '#88b77a', '#609a61', '#8db95d', '#55834e', '#edd396', '#f1c274', '#f2a48a', '#d0df95'],
  orchard: ['#ffd49a', '#e3ac6b', '#a9794c', '#b6a259', '#6c7948', '#efd899', '#efa34e', '#e59871', '#d7cf81'],
  harbor: ['#bce9ee', '#8acccc', '#589b9f', '#78a99e', '#467e78', '#e0cf9e', '#deb782', '#e99e89', '#bdd4aa'],
  fair: ['#f8bfb0', '#eba892', '#a97482', '#bd9b8b', '#856477', '#f1d4ab', '#f1c084', '#ee8e94', '#bfb4da'],
  lavender: ['#c9c5f1', '#a59ecb', '#8283af', '#a49aba', '#69688e', '#e9d5c4', '#c5a4d6', '#e3a5b7', '#c3c59d'],
  riverside: ['#c1e2d4', '#88bcb1', '#529d9a', '#85a770', '#508578', '#efca8c', '#dfb186', '#efa795', '#aec7a4'],
  dusk: ['#f6bf9c', '#c99883', '#8d7484', '#a08a85', '#5d647d', '#e4c095', '#eac684', '#d99b91', '#aeb5a5'],
  frost: ['#dbedf0', '#adcdd9', '#82abb9', '#b1cdc6', '#668795', '#ebdec9', '#dfc5a1', '#dfa8a9', '#cbdadd'],
  midnight: ['#8797bf', '#717ca8', '#545e8a', '#788399', '#4d587a', '#c7b7a7', '#e0b583', '#d49da5', '#9db4b5'],
  finale: ['#f5d0a7', '#d1b681', '#a18f71', '#acaa77', '#6a8066', '#ecd4a1', '#e5b569', '#d89380', '#c1c196'],
};

export const GUIDE = { coat: '#fff1ca', spot: '#654c3a', nose: '#edaa90', ink: '#3b3029' };

// The 36 spots are numbered left to right, top to bottom. Each list pins the hidden cows.
export const LEVELS = [
  { name: 'Clover Meadow', theme: 'meadow', time: 44, hints: 3, seed: 11, cows: [3, 12, 22, 32], scale: .93, contrast: .93, props: ['hay', 'flower', 'bush', 'basket'] },
  { name: 'Apple Orchard', theme: 'orchard', time: 43, hints: 3, seed: 25, cows: [1, 10, 18, 27, 35], scale: .88, contrast: .79, props: ['tree', 'basket', 'crate', 'hay'] },
  { name: 'Little Harbor', theme: 'harbor', time: 42, hints: 2, seed: 37, cows: [4, 6, 15, 23, 28], scale: .82, contrast: .68, props: ['reed', 'barrel', 'crate', 'boat'] },
  { name: 'County Fair', theme: 'fair', time: 41, hints: 2, seed: 49, cows: [2, 11, 14, 24, 31, 34], scale: .80, contrast: .62, props: ['stall', 'basket', 'barrel', 'flower'] },
  { name: 'Lavender Lane', theme: 'lavender', time: 40, hints: 2, seed: 53, cows: [0, 9, 16, 20, 26, 33], scale: .78, contrast: .53, props: ['flower', 'bush', 'basket', 'stall'] },
  { name: 'Willow River', theme: 'riverside', time: 39, hints: 2, seed: 69, cows: [5, 8, 13, 19, 24, 29, 32], scale: .75, contrast: .48, props: ['reed', 'boat', 'tree', 'crate'] },
  { name: 'Harvest Dusk', theme: 'dusk', time: 38, hints: 2, seed: 77, cows: [0, 7, 11, 15, 23, 25, 34], scale: .74, contrast: .43, props: ['hay', 'barrel', 'tree', 'basket'] },
  { name: 'Frosty Farm', theme: 'frost', time: 36, hints: 2, seed: 86, cows: [2, 5, 7, 13, 18, 22, 27, 35], scale: .72, contrast: .41, props: ['tree', 'crate', 'bush', 'hay'] },
  { name: 'Moonlit Market', theme: 'midnight', time: 34, hints: 1, seed: 91, cows: [1, 4, 9, 14, 19, 23, 24, 32], scale: .70, contrast: .37, props: ['stall', 'basket', 'barrel', 'crate'] },
  { name: 'Golden Jubilee', theme: 'finale', time: 32, hints: 1, seed: 103, cows: [0, 5, 8, 13, 17, 21, 24, 28, 33], scale: .69, contrast: .33, props: ['stall', 'flower', 'tree', 'hay', 'crate'] },
];

export function makeRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}
