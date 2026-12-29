export const FIELD = Object.freeze({
  width: 390, height: 740, left: 22, right: 368, ceiling: 113,
  launchX: 195, launchY: 618,
});

export const SHOT = Object.freeze({
  speed: 800, minRange: 185, maxRange: 1060, rise: 1.12,
  sweetCenter: .82, sweetWidth: .095, aimLimit: 1.29, radius: 5,
});

const gem = (x, y, radius, drift = 0, armor = 1, bob = 0) => ({ x, y, radius, drift, armor, bob });

export const STAGES = [
  { name: 'First Light', lesson: 'Aim at a crystal. Release in the bright band.', shots: 6,
    gems: [gem(195, 245, 25), gem(109, 343, 22), gem(281, 343, 22)] },
  { name: 'Split Beam', lesson: 'Line up crystals to clear several in one shot.', shots: 6,
    gems: [gem(195, 213, 20), gem(195, 305, 21), gem(107, 376, 19), gem(283, 376, 19)] },
  { name: 'Drift Lens', lesson: 'Lead a moving crystal before you release.', shots: 7,
    gems: [gem(195, 228, 19, 54), gem(111, 325, 18, 31), gem(279, 327, 18, 32), gem(195, 417, 19, 62)] },
  { name: 'Silver Edge', lesson: 'The side rails bounce your shot back in.', shots: 7,
    gems: [gem(59, 225, 16), gem(330, 225, 16), gem(195, 279, 19), gem(69, 395, 17), gem(321, 395, 17)] },
  { name: 'Hard Glass', lesson: 'A perfect release breaks double-ring armor in one hit.', shots: 7,
    gems: [gem(195, 206, 19, 0, 2), gem(108, 293, 17), gem(280, 293, 17), gem(102, 406, 18, 25, 2), gem(288, 406, 18, 25, 2)] },
  { name: 'Wavefront', lesson: 'Track the wave, then shoot through the gaps.', shots: 8,
    gems: [gem(93, 219, 16, 36, 1, 13), gem(195, 184, 18, 40, 2), gem(301, 219, 16, 31, 1, 13), gem(114, 345, 17, 62), gem(276, 345, 17, 62), gem(195, 435, 16, 69)] },
  { name: 'Cross Light', lesson: 'Take the moving clusters when their paths overlap.', shots: 8,
    gems: [gem(195, 193, 16, 76), gem(94, 266, 17, 28, 2), gem(296, 266, 17, 28, 2), gem(168, 335, 16, 24, 1, 19), gem(222, 335, 16, 24, 1, 19), gem(195, 430, 18, 55, 2)] },
  { name: 'Mirror Vault', lesson: 'Use the dotted path to see where a bank shot lands.', shots: 8,
    gems: [gem(64, 174, 15, 17), gem(326, 174, 15, 17), gem(195, 202, 16, 42, 2), gem(81, 318, 16, 27, 2), gem(309, 318, 16, 27, 2), gem(140, 418, 17, 30), gem(250, 418, 17, 30)] },
  { name: 'Color Storm', lesson: 'Make every shot count with perfect releases and chains.', shots: 8,
    gems: [gem(93, 181, 15, 32, 2), gem(286, 179, 15, 41, 2), gem(195, 234, 16, 72, 1, 15), gem(62, 332, 14, 19), gem(333, 332, 14, 19), gem(138, 379, 16, 44, 2), gem(252, 379, 16, 44, 2), gem(195, 473, 15, 84)] },
  { name: 'Full Spectrum', lesson: 'Read the lanes and let the crystals line up for you.', shots: 8,
    gems: [gem(72, 165, 14, 22, 2), gem(195, 165, 15, 47, 2), gem(318, 165, 14, 22, 2), gem(110, 260, 14, 55, 1, 18), gem(280, 260, 14, 55, 1, 18), gem(63, 346, 14, 20), gem(327, 346, 14, 20), gem(129, 424, 15, 45, 2), gem(261, 424, 15, 45, 2)] },
];

const skin = (name, colors, cost, animation = '', backdrop = []) => ({ name, colors, cost, animation, backdrop });
export const SKINS = [
  skin('Optic Glass', ['#6148e9', '#38cde6', '#e984cd'], 0),
  skin('Rose Quartz', ['#bd4475', '#fba3a4', '#fdcf9b'], 30),
  skin('Mint Glass', ['#148370', '#62e3b9', '#cffa90'], 35),
  skin('Blue Steel', ['#315897', '#8abffe', '#bacbe7'], 35),
  skin('Solar Amber', ['#a95418', '#ffc04a', '#ffffac'], 40),
  skin('Black Cherry', ['#9e244b', '#fe629e', '#f7adbb'], 40),
  skin('Ice Violet', ['#5a4bb5', '#b5b1ff', '#d1edff'], 45),
  skin('Malachite', ['#27632f', '#71c16e', '#eef796'], 45),
  skin('Sea Glass', ['#16668e', '#7ce4dd', '#83a5dc'], 50),
  skin('Watermelon', ['#e43d63', '#a9e892', '#f8d5a1'], 50),
  skin('Saffron', ['#b84d2b', '#ffa05b', '#ffe579'], 55),
  skin('Periwinkle', ['#4f63ae', '#9da9fa', '#d9a7fc'], 55),
  skin('Copper Foil', ['#9c4c42', '#e2936c', '#efd4a9'], 60),
  skin('Acid Lime', ['#5c7615', '#b2f04a', '#efff8c'], 60),
  skin('Orchid Ink', ['#8145a1', '#ed8dea', '#ffd4ea'], 65),
  skin('Polar White', ['#697794', '#e3edf9', '#9bc4d4'], 65),
  skin('Ultramarine', ['#3027aa', '#658eff', '#9cd8ff'], 70),
  skin('Magenta Cut', ['#a825a6', '#fc85df', '#ffb4a0'], 70),
  skin('Aurora Drift', ['#6cfad7', '#ad8aff', '#43a4eb'], 105, 'ribbons', ['#121736', '#1c4565']),
  skin('Ember Bloom', ['#ffad60', '#ff6859', '#ffe9a7'], 115, 'embers', ['#361421', '#6e312a']),
  skin('Tidal Glass', ['#70e5ff', '#3b92fc', '#a1ffdc'], 125, 'waves', ['#09243a', '#195c72']),
  skin('Event Horizon', ['#b994ff', '#fc7dbd', '#77c6ff'], 135, 'orbit', ['#120c24', '#352457']),
  skin('Spectral Loop', ['#fa9edb', '#6ffff0', '#a9a2ff'], 145, 'spectrum', ['#241747', '#613870']),
  skin('Gilded Hour', ['#ffda88', '#f49850', '#fff3c8'], 155, 'sunburst', ['#241a23', '#61422a']),
];

export const UPGRADES = [
  { id: 'focus', name: 'Wide Focus', description: 'Widen the perfect release band.', costs: [40, 80, 125] },
  { id: 'reserve', name: 'Spare Charge', description: 'Carry one more shot per rank.', costs: [55, 105, 155] },
  { id: 'dividend', name: 'Coin Lens', description: 'Earn one more coin per crystal per rank.', costs: [50, 100, 150] },
];

export const BASE_PROFILE = { coins: 0, owned: [0], selected: 0, upgrades: { focus: 0, reserve: 0, dividend: 0 }, records: {} };
