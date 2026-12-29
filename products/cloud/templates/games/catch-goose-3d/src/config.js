export const TRAY_SIZE = 7;
export const FLIGHT_TIME = 0.35;
export const MATCH_TIME = 0.23;
export const BOARD = { width: 6.55, depth: 5.18, columnGap: 1.13, rowGap: 1.13 };
export const COLORS = {
  floor: 0xd59450, inner: 0xe2a260, edge: 0x99512c, rim: 0xf2bc76,
  leaf: 0x589a34, darkLeaf: 0x2d7338, cream: 0xfff1cf,
  stars: ['#ffda65', '#fff4bf', '#ff8d70', '#a6db69'],
};
export const ITEMS = {
  corn: 'Corn', apple: 'Apple', carrot: 'Carrot', milk: 'Milk', pan: 'Frying pan',
  duck: 'Rubber duck', melon: 'Watermelon', bread: 'Bread', cheese: 'Cheese',
  mushroom: 'Mushroom', bell: 'Bell',
};

// Each row describes one layer, and each entry contributes a complete triple.
export const STAGES = [
  { name: 'Morning Harvest', seed: 387, layers: [['corn', 'apple', 'milk', 'duck', 'carrot', 'bread']] },
  { name: 'Breakfast Rush', seed: 707, layers: [['mushroom', 'bread', 'cheese', 'apple', 'pan', 'milk'], ['duck', 'melon']] },
  { name: 'Market Day', seed: 2094, layers: [['bell', 'corn', 'milk', 'mushroom', 'apple', 'cheese'], ['bread', 'carrot', 'melon', 'duck']] },
  { name: 'The Picnic', seed: 1848, layers: [['pan', 'bell', 'cheese', 'milk', 'melon', 'apple'], ['corn', 'mushroom', 'bread', 'duck', 'carrot']] },
  { name: 'Pantry Raid', seed: 4031, layers: [['cheese', 'duck', 'milk', 'bread', 'corn', 'mushroom'], ['bell', 'apple', 'carrot', 'pan', 'melon', 'cheese'], ['duck', 'milk']] },
  { name: 'Barnyard Bounty', seed: 4502, layers: [['milk', 'corn', 'bread', 'carrot', 'pan', 'apple'], ['duck', 'melon', 'mushroom', 'bell', 'apple', 'corn'], ['cheese', 'bread', 'mushroom', 'pan']] },
  { name: 'Feast Prep', seed: 8153, layers: [['mushroom', 'milk', 'cheese', 'melon', 'carrot', 'corn'], ['bell', 'duck', 'pan', 'apple', 'bread', 'corn'], ['melon', 'bread', 'mushroom', 'cheese', 'carrot', 'milk']] },
  { name: 'Goose Country', seed: 6661, layers: [['pan', 'apple', 'melon', 'corn', 'bread', 'milk'], ['cheese', 'mushroom', 'bell', 'duck', 'carrot', 'pan'], ['apple', 'melon', 'bread', 'cheese', 'milk', 'bell'], ['duck', 'corn', 'carrot']] },
];

export function randomFrom(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function shuffled(values, random) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

export function makePile(level) {
  const { seed, layers } = STAGES[level - 1];
  const random = randomFrom(seed);
  const cells = Array.from({ length: 20 }, (_, index) => index).filter(index => index !== 0 && index !== 19);
  return layers.flatMap((layer, height) => {
    const types = shuffled(layer.flatMap(type => [type, type, type]), random);
    return shuffled(cells, random).slice(0, types.length).map((cell, index) => ({
      id: height * cells.length + index + 1,
      type: types[index],
      cell,
      x: (cell % 5 - 2) * BOARD.columnGap + (random() - .5) * .19,
      z: (Math.floor(cell / 5) - 1.5) * BOARD.rowGap + (random() - .5) * .19,
      level: height,
      angle: (random() - .5) * 1.65,
      tilt: (random() - .5) * .25,
    }));
  });
}
