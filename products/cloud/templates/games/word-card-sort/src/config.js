export const VIEW = { width: 390, height: 760, hand: 3, trays: 2 };
export const RULES = { cardPoints: 100, streakPoints: 30, groupPoints: 250, flipPoints: 20, maxDt: 0.05 };
export const PALETTES = {
  violet: ['#f2e8ff', '#d7bff4', '#60468f'],
  peach: ['#fff0da', '#ffd0ae', '#9a4838'],
  mint: ['#e8f4d7', '#acd9aa', '#2f654d'],
  blue: ['#e8f2ff', '#b4d7f1', '#315984'],
  gold: ['#fff4d6', '#f6db92', '#775222'],
};
export const TOPICS = {
  fruit:   { label: 'Fruit',   palette: 'peach', cards: [['Apple', 'apple'], ['Mango'], ['Cherries', 'cherry'], ['Pear']] },
  garden:  { label: 'Garden',  palette: 'mint', cards: [['Tulip', 'tulip'], ['Compost'], ['Watering can', 'watering'], ['Seedling']] },
  sky:     { label: 'Sky',     palette: 'blue', cards: [['Moon', 'moon'], ['Rainbow'], ['Cloud', 'cloud'], ['Sunset']] },
  kitchen: { label: 'Kitchen', palette: 'gold', cards: [['Teapot', 'teapot'], ['Colander'], ['Frying pan', 'pan'], ['Spatula']] },
  music:   { label: 'Music',   palette: 'violet', cards: [['Drum', 'drum'], ['Melody'], ['Trumpet', 'trumpet'], ['Violin']] },
  ocean:   { label: 'Ocean',   palette: 'blue', cards: [['Seashell', 'shell'], ['Tide'], ['Jellyfish', 'jelly'], ['Seaweed']] },
  travel:  { label: 'Travel',  palette: 'peach', cards: [['Suitcase', 'case'], ['Passport'], ['Compass', 'compass'], ['Boarding pass']] },
  space:   { label: 'Space',   palette: 'violet', cards: [['Rocket', 'rocket'], ['Orbit'], ['Planet', 'planet'], ['Asteroid']] },
  art:     { label: 'Art',     palette: 'gold', cards: [['Palette', 'palette'], ['Canvas'], ['Pencil', 'pencil'], ['Portrait']] },
  sport:   { label: 'Sports',  palette: 'mint', cards: [['Trophy', 'trophy'], ['Penalty'], ['Ball', 'ball'], ['Finish line']] },
};

// Each letter is a topic index. Occurrences deal that topic's cards in order.
export const LEVELS = [
  { name: 'First Bloom', topics: ['fruit', 'garden'], deal: 'ABABAB', spare: 5, hearts: 5 },
  { name: 'Open Skies', topics: ['sky', 'garden'], deal: 'BAABBABA', spare: 5, hearts: 4 },
  { name: 'Tea on the Terrace', topics: ['fruit', 'kitchen', 'garden'], deal: 'ACBACCBAB', spare: 4, hearts: 4 },
  { name: 'Harbor Notes', topics: ['ocean', 'travel', 'music'], deal: 'CBAABCCABABC', spare: 4, hearts: 3 },
  { name: 'The Illustrated Desk', topics: ['art', 'music', 'kitchen'], deal: 'BCCABAABCBAC', spare: 3, hearts: 3 },
  { name: 'Under the Stars', topics: ['ocean', 'space', 'sky'], deal: 'BAACBCCABABC', spare: 3, hearts: 3 },
  { name: 'Field Day', topics: ['sport', 'fruit', 'garden', 'travel'], deal: 'ADBCCBDABADC', spare: 3, hearts: 3 },
  { name: 'Sunday Studio', topics: ['art', 'kitchen', 'music', 'sport'], deal: 'DCAABDCBCADBBACD', spare: 2, hearts: 3 },
  { name: 'Far Horizons', topics: ['travel', 'space', 'ocean', 'garden'], deal: 'BCDADACBBACDDBCA', spare: 1, hearts: 2 },
  { name: 'The Grand Sort', topics: ['art', 'sport', 'space', 'music'], deal: 'ADCBACDACBBDCDAB', spare: 0, hearts: 2 },
];
