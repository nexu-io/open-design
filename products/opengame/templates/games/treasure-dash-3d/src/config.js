export const RULES = {
  width: 8.2,
  lives: 3,
  gravity: 24,
  jumpSpeed: 9.1,
  steerSpeed: 12.5,
  dragScale: 11.5,
  jumpBuffer: 0.14,
  coyoteTime: 0.095,
  swayRate: 1.65,
  hammerLength: 2.92,
  hammerArc: 0.94,
  comboWindow: 2.25,
  coinValue: 100,
  chestValue: 1000,
};

export const PALETTES = {
  jungle: { stone: 0x36776b, trim: 0x629a7b, shadow: 0x18434b, fog: 0x2a564d, leaves: 0x38894e },
  copper: { stone: 0x77785a, trim: 0xada16b, shadow: 0x4c5140, fog: 0x524d38, leaves: 0x538853 },
  jade: { stone: 0x287f78, trim: 0x65ad96, shadow: 0x1a4d54, fog: 0x26594f, leaves: 0x2b996e },
  dusk: { stone: 0x5d6785, trim: 0x898fac, shadow: 0x383a62, fog: 0x443f56, leaves: 0x4e7380 },
};

// Decks: [length, gap after, width, center x, sway distance]. Trap offsets are measured from their deck's entrance.
const courses = [
  {
    name: 'Sunleaf Gate', theme: 'jungle', speed: 8.4,
    decks: [[25, 2.7], [17, 3.1], [11, 2.7, 5.4, 0, 1.05], [20]],
    traps: [[0, 15, -1.7], [1, 10, 1.8]],
  },
  {
    name: 'Copper Canopy', theme: 'copper', speed: 8.8,
    decks: [[21, 2.9], [13, 3.4, 5.3, 1.05], [16, 2.8, 7.3, -.4], [9, 2.9, 5.1, -.8, 1.2], [17]],
    traps: [[0, 13, 1.85], [2, 9, -1.65], [4, 7, 1.8]],
  },
  {
    name: 'Jade Crossing', theme: 'jade', speed: 9.1,
    decks: [[19, 3.3], [9, 3.1, 4.9, 1, 1.2], [15, 3.4, 6.4, -.7], [8, 3, 4.8, -1, 1.4], [19]],
    traps: [[0, 11, -.9], [2, 8, 1.5], [4, 8, -1.8]],
  },
  {
    name: 'Moonlit Steps', theme: 'dusk', speed: 9.35,
    decks: [[23, 3.2], [15, 3.5, 7.1, -1.1], [8, 3.6, 4.9, .85, 1.4], [8, 3.2, 4.9, -.8, 1.25], [20]],
    traps: [[0, 10, -1.8], [0, 17, 2], [1, 8, -.1], [4, 8, 1.4]],
  },
  {
    name: 'Amber Gauntlet', theme: 'copper', speed: 9.65,
    decks: [[23, 3.5], [13, 3.1, 6.5, .7], [12, 3.6, 6.5, -.7], [9, 3.4, 4.9, .9, 1.4], [18]],
    traps: [[0, 11, 1.9], [0, 17, -1.9], [1, 7, 1.5], [2, 6, -1.2], [4, 6, 1.5]],
  },
  {
    name: 'Emerald Switchback', theme: 'jungle', speed: 9.95,
    decks: [[21, 3.6], [10, 3.7, 4.6, -1.1, 1.25], [12, 3.3, 5, 1.1], [12, 3.8, 5.2, -1], [10, 3.2, 4.7, .7, 1.4], [18]],
    traps: [[0, 11, -1.4], [0, 16, 1.7], [2, 6, 2.05], [3, 6, -1.85]],
  },
  {
    name: 'Obsidian Run', theme: 'dusk', speed: 10.2,
    decks: [[25, 3.6], [14, 3.6, 6.8, -.7], [9, 3.6, 4.5, .85, 1.45], [16, 3.7, 7.6, .5], [16]],
    traps: [[0, 10, -1.8], [0, 16, 1.85], [0, 21, -.7], [1, 6.5, -1.4], [3, 6, 1.5], [3, 11, -1.7]],
  },
  {
    name: 'Temple of Tides', theme: 'jade', speed: 10.55,
    decks: [[22, 3.9], [9, 3.6, 4.6, 1, 1.35], [9, 3.5, 4.6, -1, 1.4], [17, 4, 7.1], [9, 3.7, 4.7, 1, 1.5], [16]],
    traps: [[0, 11, 1.8], [0, 17, -1.6], [3, 6, 1.5], [3, 12, -1.5], [5, 6, 1.6]],
  },
  {
    name: 'King’s Causeway', theme: 'copper', speed: 10.8,
    decks: [[25, 3.8], [12, 3.8, 5.7, -.75], [10, 4, 4.5, .9, 1.5], [13, 3.9, 6, .9], [9, 3.8, 4.65, -.9, 1.5], [19]],
    traps: [[0, 10, 1.7], [0, 16, -1.8], [0, 21, 1.5], [1, 6, -2], [3, 7, 1.5], [5, 6, 1.6]],
  },
  {
    name: 'The Golden Vault', theme: 'dusk', speed: 11.1,
    decks: [[26, 4], [9, 3.9, 4.5, -.9, 1.5], [11, 4, 5, 1], [9, 4, 4.5, .9, 1.5], [16, 4.1, 7.2], [9, 3.9, 4.6, -.9, 1.35], [20]],
    traps: [[0, 10, -1.9], [0, 16, 1.9], [0, 21, -1.15], [2, 5.5, 1.6], [4, 6, -1.6], [4, 11, 1.5], [6, 6, -1.8]],
  },
];

export const LEVELS = courses.map((course, index) => {
  let cursor = -5;
  const decks = course.decks.map(([length, gap = 0, width = RULES.width, x = 0, sway = 0], number) => {
    const deck = { start: cursor, end: cursor + length, length, gap, width, x, sway, offset: number * 1.9 };
    cursor += length + gap;
    return deck;
  });
  const hammers = course.traps.map(([section, offset, x], number) => ({
    z: decks[section].start + offset, x, rate: 2.1 + index * .13, offset: number * 2.28 + index * .42,
  }));
  const coins = decks.flatMap((deck, number) => {
    const first = number === 0 ? 2.5 : 1.4;
    const count = Math.floor((deck.end - deck.start - first - 1.55) / 1.65) + 1;
    return Array.from({ length: count }, (_, n) => {
      const z = deck.start + first + n * 1.65 + (number === 0 ? 5 : 0);
      const hammer = hammers.find(trap => Math.abs(trap.z - z) < 2.25);
      const shift = hammer ? (hammer.x >= 0 ? -1 : 1) * Math.min(2.05, deck.width * .33) : Math.sin(n * .7 + number) * (deck.sway ? .44 : 1.25);
      return { deck, z, shift };
    }).filter(coin => coin.z <= deck.end - 1.2 && coin.z < cursor - 5);
  });
  return { ...course, decks, hammers, coins, finish: cursor - 4, palette: PALETTES[course.theme] };
});

export const deckX = (deck, time) => deck.x + deck.sway * Math.sin(time * RULES.swayRate + deck.offset);

export function hammerPose(hammer, time) {
  const angle = Math.sin(time * hammer.rate + hammer.offset) * RULES.hammerArc;
  return { angle, x: hammer.x + Math.sin(angle) * RULES.hammerLength, y: 3.72 - Math.cos(angle) * RULES.hammerLength };
}
