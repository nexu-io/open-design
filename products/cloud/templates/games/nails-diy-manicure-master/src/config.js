'use strict';

const NailConfig = (() => {
  // Shade ramps run from the highlight down to the lacquer's deepest tone.
  const shades = {
    rose: { name: 'Petal', colors: ['#ffc9cc', '#f36d91', '#a72559'] },
    berry: { name: 'Mulberry', colors: ['#ed8bb8', '#b13f78', '#621c49'] },
    pearl: { name: 'Pearl', colors: ['#fff9e9', '#f8deca', '#c38b9f'] },
    plum: { name: 'Orchid', colors: ['#dcb9ff', '#ad73db', '#593477'] },
    mint: { name: 'Jade', colors: ['#d2f6d3', '#77bea0', '#377669'] },
    red: { name: 'Cherry', colors: ['#ffb3ad', '#e54a68', '#93243c'] },
    bare: { name: 'Bare', colors: ['#ffeae0', '#deb6ab', '#a36f7a'] }
  };
  const decals = {
    star: { name: 'Star', glyph: '✦' },
    heart: { name: 'Heart', glyph: '♥' },
    pearl: { name: 'Pearl charm', glyph: '●' },
    flower: { name: 'Blossom', glyph: '✿' }
  };
  const levels = [
    { name: 'Rosé Glaze', palette: ['rose', 'berry', 'pearl'], look: ['rose', 'berry', 'pearl', 'rose', 'berry'], art: [null, null, 'star', null, null], coats: 1, seconds: 60, misses: 6, window: .36 },
    { name: 'Cherry Kiss', palette: ['red', 'rose', 'pearl'], look: ['red', 'pearl', 'rose', 'pearl', 'red'], art: [null, 'heart', null, 'heart', null], coats: 1, seconds: 56, misses: 5, window: .33 },
    { name: 'Lilac Hour', palette: ['plum', 'berry', 'pearl'], look: ['plum', 'berry', 'pearl', 'berry', 'plum'], art: ['star', null, 'pearl', null, 'star'], coats: 1, seconds: 54, misses: 5, window: .31 },
    { name: 'Jade Garden', palette: ['mint', 'pearl', 'rose'], look: ['mint', 'mint', 'pearl', 'rose', 'mint'], art: [null, 'flower', 'pearl', 'flower', null], coats: 2, seconds: 52, misses: 5, window: .29 },
    { name: 'Strawberry Silk', palette: ['red', 'rose', 'pearl', 'berry'], look: ['rose', 'red', 'pearl', 'red', 'berry'], art: ['heart', null, 'flower', null, 'heart'], coats: 2, seconds: 50, misses: 4, window: .27 },
    { name: 'Afterglow', palette: ['plum', 'rose', 'berry', 'pearl'], look: ['berry', 'plum', 'rose', 'pearl', 'plum'], art: ['star', null, 'heart', 'pearl', 'star'], coats: 2, seconds: 47, misses: 4, window: .25 },
    { name: 'Enchanted', palette: ['mint', 'plum', 'pearl', 'berry'], look: ['mint', 'plum', 'pearl', 'berry', 'mint'], art: ['flower', 'star', 'pearl', 'flower', null], coats: 2, seconds: 44, misses: 4, window: .23 },
    { name: 'Velvet Rope', palette: ['red', 'berry', 'plum', 'pearl'], look: ['berry', 'red', 'plum', 'pearl', 'red'], art: ['pearl', 'heart', 'star', null, 'heart'], coats: 2, seconds: 42, misses: 3, window: .21 },
    { name: 'Moon Garden', palette: ['mint', 'plum', 'pearl', 'rose', 'berry'], look: ['plum', 'mint', 'berry', 'rose', 'pearl'], art: ['star', 'flower', 'heart', 'flower', 'pearl'], coats: 3, seconds: 41, misses: 3, window: .19 },
    { name: 'The Signature Set', palette: ['red', 'rose', 'mint', 'plum', 'berry', 'pearl'], look: ['red', 'plum', 'mint', 'berry', 'rose'], art: ['heart', 'star', 'flower', 'pearl', 'star'], coats: 3, seconds: 38, misses: 3, window: .17 }
  ];
  const tuning = {
    maxDt: .05, swipeStep: 27, lampSeconds: 1.7, lampCenter: .62, penalty: 35,
    coatPoints: 100, charmPoints: 180, curePoints: 500, timePoints: 12
  };
  return { shades, decals, levels, tuning };
})();
