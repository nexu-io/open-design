'use strict';

const CONFIG = (() => {
  const palettes = {
    lagoon: ['#caffec', '#6df4d8', '#249a9c', '#135466'],
    coral: ['#ffe2d2', '#ffb18c', '#e16d69', '#983f64'],
    gold: ['#fff7ca', '#ffda7b', '#df913f', '#ac562f'],
    violet: ['#f3dcff', '#cdabfd', '#9870da', '#583f9d']
  };
  const cuts = ['kite', 'cushion', 'hex'];
  const stamps = ['star', 'ring', 'bar'];
  const traits = {
    color: ['COLOR', 'lagoon', 'coral', 'gold', 'violet'],
    cut: ['CUT', ...cuts],
    stamp: ['SEAL', ...stamps],
    rivets: ['RIVETS', '2', '3']
  };
  const specimen = (color, cut, stamp, rivets = 2) => ({ color, cut, stamp, rivets });
  // Each case lists the single altered trait. A dash marks an authentic case.
  const levels = [
    ['Lagoon Arrival', 10, 3, specimen('lagoon', 'kite', 'star'), ['color'], ['-', 'color', '-', 'color', '-']],
    ['Coral Trade', 9, 3, specimen('coral', 'cushion', 'ring'), ['color', 'cut'], ['cut', '-', 'color', '-', 'cut', '-']],
    ['Golden Seal', 8.5, 3, specimen('gold', 'hex', 'bar'), ['stamp', 'color'], ['-', 'stamp', 'color', '-', 'stamp', '-', 'color']],
    ['Violet Cargo', 8, 3, specimen('violet', 'kite', 'ring'), ['cut', 'stamp'], ['stamp', 'cut', '-', 'stamp', '-', '-', 'cut']],
    ['Double Check', 7.5, 3, specimen('lagoon', 'hex', 'star', 3), ['stamp', 'rivets'], ['rivets', '-', 'stamp', 'rivets', '-', 'stamp', '-', '-']],
    ['Harbor Rush', 7, 3, specimen('coral', 'kite', 'bar'), ['color', 'cut', 'stamp'], ['color', '-', 'cut', 'stamp', '-', 'stamp', '-', 'color']],
    ['Private Vault', 6, 3, specimen('gold', 'cushion', 'star', 3), ['cut', 'stamp', 'rivets'], ['-', 'rivets', 'cut', '-', 'stamp', '-', 'rivets', 'stamp', '-']],
    ['Night Manifest', 5.5, 3, specimen('violet', 'hex', 'bar'), ['color', 'cut', 'stamp', 'rivets'], ['cut', 'rivets', '-', 'color', '-', 'stamp', 'rivets', '-', 'cut', '-']],
    ['Royal Collection', 5, 2, specimen('lagoon', 'cushion', 'ring', 3), ['color', 'cut', 'stamp', 'rivets'], ['stamp', '-', 'rivets', '-', 'stamp', 'cut', 'color', '-', 'rivets', '-', 'cut']],
    ['Last Shipment', 4.5, 2, specimen('gold', 'kite', 'star', 3), ['color', 'cut', 'stamp', 'rivets'], ['rivets', 'stamp', '-', 'cut', '-', 'color', 'rivets', '-', 'stamp', 'cut', '-', 'rivets']]
  ].map(([name, seconds, lives, reference, watched, cases]) => ({
    name, seconds, lives, reference, watched,
    cases: cases.map((trait, index) => {
      const jewel = { ...reference };
      if (trait !== '-') {
        const alternatives = traits[trait].slice(1).filter(value => value !== String(jewel[trait]));
        const value = alternatives[index % alternatives.length];
        jewel[trait] = trait === 'rivets' ? Number(value) : value;
      }
      return { trait, jewel, genuine: watched.every(field => jewel[field] === reference[field]) };
    })
  }));
  return { palettes, traits, levels, maxDelta: .05, feedbackTime: .65, swipeThreshold: 27, points: 100, comboBonus: 25, timeBonus: 50 };
})();
