'use strict';

const PHANTOM_CONFIG = (() => {
  // Coordinates use the 396 × 704 portrait playfield.
  const target = (x, y, travel = 0, shield = false) => ({ x, y, travel, shield });
  const cover = (x, y, w, h, mirror = false) => ({ x, y, w, h, mirror });

  const levels = [
    { name: 'Ember Rooftop', hint: 'Hold to aim. Release to fire.', origin: 198, ammo: 6,
      targets: [target(198, 224), target(90, 370), target(304, 388)], covers: [] },
    { name: 'Signal Yard', hint: 'Line up multiple targets for a combo.', origin: 198, ammo: 6,
      targets: [target(198, 206), target(198, 351), target(86, 303), target(314, 420)], covers: [] },
    { name: 'Glass Alley', hint: 'Bank shots off the bright side rails.', origin: 198, ammo: 7,
      targets: [target(196, 216), target(90, 290), target(304, 344), target(104, 458)],
      covers: [cover(131, 331, 131, 29)] },
    { name: 'Night Transit', hint: 'Follow the moving sights before you release.', origin: 136, ammo: 7,
      targets: [target(108, 229, 40), target(272, 280, 58), target(92, 402), target(287, 444, 38)],
      covers: [cover(174, 329, 42, 119, true)] },
    { name: 'Iron Checkpoint', hint: 'Orange shields take two hits or one bank shot.', origin: 241, ammo: 8,
      targets: [target(108, 215, 0, true), target(286, 245), target(120, 367), target(278, 432, 32, true)],
      covers: [cover(169, 305, 81, 24, true), cover(64, 414, 58, 24)] },
    { name: 'Switchback', hint: 'The visor is the center of each hit zone.', origin: 100, ammo: 8,
      targets: [target(106, 220), target(267, 215, 27, true), target(312, 342), target(183, 424), target(293, 492)],
      covers: [cover(60, 305, 123, 26), cover(211, 365, 24, 105, true)] },
    { name: 'Ghost Terminal', hint: 'Dark barricades absorb shots. Bright ones reflect.', origin: 297, ammo: 8,
      targets: [target(87, 227, 24, true), target(204, 272), target(306, 224, 31), target(117, 391, 29), target(218, 476)],
      covers: [cover(254, 330, 81, 23), cover(62, 444, 86, 25, true)] },
    { name: 'Copper Vault', hint: 'Bank into the vault to shatter armor.', origin: 198, ammo: 9,
      targets: [target(198, 204, 0, true), target(94, 264), target(305, 274, 23, true), target(94, 416, 30), target(300, 416, 30)],
      covers: [cover(121, 328, 155, 28), cover(181, 413, 34, 103, true)] },
    { name: 'Afterlight', hint: 'Watch the gaps between the patrols.', origin: 159, ammo: 9,
      targets: [target(101, 215, 26, true), target(293, 210, 26, true), target(206, 274, 24), target(290, 390, 35), target(104, 402, 34), target(261, 490)],
      covers: [cover(143, 336, 107, 24, true), cover(193, 425, 24, 77)] },
    { name: 'Last Horizon', hint: 'Clear the final rooftop before your magazine runs dry.', origin: 232, ammo: 10,
      targets: [target(87, 209, 22, true), target(198, 195), target(302, 217, 30, true), target(113, 357, 27), target(283, 373, 35, true), target(148, 475), target(304, 490)],
      covers: [cover(122, 281, 152, 24), cover(182, 372, 34, 84, true), cover(59, 418, 54, 25, true)] }
  ];

  return {
    width: 396, height: 704,
    arena: { left: 27, right: 369, top: 153, bottom: 603 },
    radius: 22, bounces: 2, comboBonus: 75, storageSlot: 'phantom-shooter-record-v2',
    palette: { amber: '#ffbc70', hot: '#ff7843', mint: '#78f5e1', steel: '#95bfd3', ink: '#0b1423' },
    levels
  };
})();
