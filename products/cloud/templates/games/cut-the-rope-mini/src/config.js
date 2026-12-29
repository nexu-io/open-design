export const BOARD = { width: 360, height: 640, floor: 576 };
export const PHYSICS = {
  step: 1 / 120, gravity: 810, radius: 17, wall: 25,
  wallBounce: 0.48, bumperBounce: 0.88, drag: 0.025,
  starReach: 27, cutReach: 5,
};
export const PALETTE = {
  ink: '#291b20', honey: '#ffcf58', cream: '#fff0be', coral: '#f75f63',
  shell: '#0c4e51', mint: '#71ebc6', teal: '#168f83', brass: '#a76b36',
};

// Coordinates use board pixels. Mouth movement, when present, is [amplitude, cycles per second].
export const LEVELS = [
  { name: 'First Bite', tip: 'Swipe across the rope to drop the candy.', candy: [180, 190], pins: [[180, 114]], mouth: [180, 540, 34], stars: [[180, 278], [180, 363], [180, 451]] },
  { name: 'Side Swing', tip: 'Cut the right rope first. Release near the bottom of the swing.', candy: [201, 204], pins: [[115, 120], [280, 130]], mouth: [85, 540, 32], stars: [[150, 272], [122, 365], [99, 468]] },
  { name: 'Counterweight', tip: 'Cut the left rope first and let the candy build speed.', candy: [153, 192], pins: [[77, 126], [238, 125]], mouth: [281, 540, 30], stars: [[211, 272], [242, 367], [266, 468]] },
  { name: 'Long Drop', tip: 'A longer rope gives you more time to line up your drop.', candy: [222, 236], pins: [[125, 109], [288, 161]], mouth: [110, 540, 31], stars: [[182, 271], [144, 367], [121, 466]] },
  { name: 'Copper Gate', tip: 'Swing around the brass pegs before you let go.', candy: [157, 183], pins: [[72, 118], [251, 114]], mouth: [270, 540, 29], pegs: [[130, 327, 25], [198, 439, 19]], stars: [[215, 272], [243, 367], [266, 466]] },
  { name: 'Three Strands', tip: 'Cut left, then right, to swing from the middle pin.', candy: [204, 217], pins: [[73, 158], [163, 109], [286, 144]], mouth: [133, 540, 31], pegs: [[239, 373, 22]], stars: [[169, 271], [151, 367], [139, 464]] },
  { name: 'Bank Shot', tip: 'The candy can bounce off the side rails.', candy: [233, 205], pins: [[113, 111], [285, 149]], mouth: [130, 540, 28], pegs: [[183, 358, 20], [234, 463, 23]], stars: [[73, 270], [110, 365], [134, 467]] },
  { name: 'On the Move', tip: 'Watch the monster slide. Time your drop to meet it.', candy: [140, 202], pins: [[82, 125], [242, 111]], mouth: [249, 540, 32], motion: [36, 0.31], pegs: [[126, 377, 21]], stars: [[299, 270], [267, 364], [245, 464]] },
  { name: 'Peg Alley', tip: 'Cut right, then left. Swing from the middle pin.', candy: [202, 207], pins: [[83, 146], [155, 111], [284, 142]], mouth: [102, 540, 28], pegs: [[77, 341, 20], [221, 359, 22], [172, 470, 18]], stars: [[151, 272], [128, 365], [111, 469]] },
  { name: 'Last Lick', tip: 'Cut right, then left. Time your drop between the pegs.', candy: [131, 203], pins: [[70, 127], [197, 109], [290, 153]], mouth: [238, 540, 35], motion: [44, 0.36], pegs: [[133, 337, 20], [283, 372, 21], [158, 463, 18]], stars: [[193, 271], [223, 364], [246, 468]] },
];
