export const FIELD = { width: 390, height: 694, floor: 584, ceiling: 102 };

export const RULES = {
  survival: 10,
  step: 1 / 120,
  maxFrame: 0.05,
  strokeRadius: 6,
  minStroke: 20,
  sample: 4,
  beeRadius: 8,
  pupRadius: 23,
};

export const PALETTE = {
  dark: '#17382f',
  leaf: '#39724d',
  mint: '#b7fff0',
  shield: '#36dabb',
  shieldEdge: '#165c56',
  cream: '#fff4cc',
  gold: '#ffcc62',
  ember: '#e68131',
  sting: '#ff856a',
};

// Grounded stages use the field floor. Raised perches can be approached from below.
export const STAGES = [
  { name: 'Buttercup Meadow', hint: 'Start at the grass and arc over the pup.', x: 197, ground: 584, ink: 335, speed: 78, every: .82, bees: 12, hives: [[87, 222, 1]] },
  { name: 'Clover Bend', hint: 'Bring both ends of the line down to the grass.', x: 114, ground: 584, ink: 300, speed: 88, every: .70, bees: 14, hives: [[308, 240, -1]] },
  { name: 'Twin Orchards', hint: 'Two hives. Close both sides of the shelter.', x: 197, ground: 584, ink: 269, speed: 99, every: .60, bees: 17, hives: [[67, 239, 1], [325, 285, -1]] },
  { name: 'Mossy Step', hint: 'Use the edges of the raised perch as anchors.', x: 265, ground: 470, ink: 257, speed: 106, every: .58, bees: 18, hives: [[76, 260, 1], [105, 514, 1]], rocks: [[211, 470, 108, 29], [38, 558, 111, 26]] },
  { name: 'Low Branch', hint: 'A low hive can send bees beneath the perch.', x: 132, ground: 420, ink: 266, speed: 114, every: .52, bees: 20, hives: [[306, 235, -1], [309, 517, -1]], rocks: [[84, 420, 96, 30], [252, 386, 86, 25]] },
  { name: 'Windfall', hint: 'An east wind pushes bees toward the pup.', x: 244, ground: 584, ink: 230, speed: 122, every: .49, bees: 21, wind: 25, hives: [[68, 257, 1], [89, 448, 1]], rocks: [[276, 420, 66, 22]] },
  { name: 'Bramble Gap', hint: 'The stone walls can be part of your shelter.', x: 190, ground: 486, ink: 215, speed: 130, every: .46, bees: 23, hives: [[78, 211, 1], [313, 245, -1], [316, 535, -1]], rocks: [[132, 486, 116, 26], [82, 432, 50, 58], [248, 449, 59, 32]] },
  { name: 'High Perch', hint: 'Keep the arch snug and leave room around the pup.', x: 93, ground: 359, ink: 193, speed: 138, every: .43, bees: 24, wind: -22, hives: [[300, 202, -1], [278, 429, -1]], rocks: [[53, 359, 80, 28], [211, 500, 114, 28]] },
  { name: 'Amber Hollow', hint: 'A short, low roof saves ink against three hives.', x: 275, ground: 508, ink: 172, speed: 146, every: .40, bees: 26, hives: [[73, 221, 1], [103, 405, 1], [342, 345, -1]], rocks: [[233, 508, 84, 26], [145, 467, 68, 25]] },
  { name: 'Queen’s Crossing', hint: 'Use every drop. Meet the swarm with a tight arch.', x: 196, ground: 394, ink: 156, speed: 155, every: .36, bees: 29, wind: 18, hives: [[68, 195, 1], [320, 229, -1], [307, 510, -1]], rocks: [[155, 394, 82, 27], [36, 497, 83, 23], [264, 455, 86, 27]] },
];
