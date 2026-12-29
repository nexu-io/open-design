export const RULES = {
  maxFrameTime: 0.05,
  revealDelay: 0.38,
  scorePerPair: 100,
  comboBonus: 35,
  maxComboBonus: 5,
  flipTime: 0.24,
  reducedMotionFlipTime: 0.12,
};

export const PALETTE = {
  night: '#171c40',
  dusk: '#875178',
  peach: '#e6a581',
  paper: '#fff1d6',
  ink: '#302849',
  gold: '#ffd895',
  mint: '#a2f3d6',
  rose: '#ffa69e',
};

export const SCENES = {
  fuji: ['Fuji', '#533e8b', '#f5aabc', '#774b94', '#494585', '#ed9da8'],
  coast: ['Amalfi', '#367b9b', '#fbd295', '#376d79', '#218187', '#f5b07c'],
  paris: ['Paris', '#56558c', '#fab58a', '#84719d', '#65628e', '#ffd48c'],
  atlas: ['Atlas', '#945767', '#ffd299', '#ae635f', '#853e54', '#facc87'],
  arctic: ['Aurora', '#172c62', '#7696b7', '#477d9a', '#296779', '#8bf8c2'],
  canyon: ['Canyon', '#734775', '#ffb476', '#933858', '#583555', '#ffcf86'],
  cairo: ['Giza', '#9172a6', '#ffc670', '#b87d60', '#936052', '#ffe2a3'],
  bali: ['Bali', '#326477', '#efbd9d', '#4b8780', '#205e62', '#ffcb8e'],
  rio: ['Rio', '#347888', '#f1c78d', '#4d9290', '#296d73', '#ffe084'],
  cap: ['Cappadocia', '#6663a3', '#f5b3a0', '#ae7c9c', '#774f70', '#ffc181'],
  alps: ['Alps', '#567cae', '#c6dce7', '#738eb0', '#374968', '#fff2c9'],
  venice: ['Venice', '#6761a4', '#e9a6a0', '#aa7185', '#416980', '#ffd594'],
};

export const STAGES = [
  { name: 'First Departure', cols: 3, scenes: ['fuji', 'coast', 'paris'], hold: .94, seconds: 45 },
  { name: 'Coastal Detour', cols: 4, scenes: ['coast', 'bali', 'rio', 'venice'], hold: .90, seconds: 55 },
  { name: 'Desert Crossing', cols: 3, scenes: ['atlas', 'canyon', 'cairo', 'cap', 'coast', 'paris'], hold: .87, seconds: 76 },
  { name: 'Northern Lights', cols: 3, scenes: ['arctic', 'alps', 'fuji', 'bali', 'rio', 'venice'], hold: .73, seconds: 66 },
  { name: 'Golden Hour', cols: 4, scenes: ['cairo', 'coast', 'atlas', 'paris', 'cap', 'canyon', 'venice', 'rio'], hold: .83, seconds: 90 },
  { name: 'Mountain Air', cols: 4, scenes: ['alps', 'fuji', 'rio', 'arctic', 'bali', 'atlas', 'canyon', 'cap'], hold: .68, seconds: 78 },
  { name: 'Far Horizons', cols: 4, scenes: ['bali', 'cairo', 'arctic', 'fuji', 'venice', 'paris', 'atlas', 'alps', 'cap', 'rio'], hold: .76, seconds: 100 },
  { name: 'Twilight Express', cols: 4, scenes: ['canyon', 'bali', 'coast', 'cairo', 'fuji', 'alps', 'cap', 'atlas', 'venice', 'arctic'], hold: .64, seconds: 88 },
  { name: 'Around the World', cols: 4, scenes: Object.keys(SCENES), hold: .70, seconds: 110 },
  { name: 'The Grand Tour', cols: 4, scenes: Object.keys(SCENES).reverse(), hold: .57, seconds: 96 },
];
