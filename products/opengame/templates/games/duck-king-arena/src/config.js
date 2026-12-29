export const VIEW = { width: 450, height: 800 };

export const RULES = {
  drills: 3,
  gearCost: 3,
  startingCoins: 3,
  gearCap: 5,
  burstCost: 60,
  attackCooldown: .38,
  guardWindow: .43,
  guardCooldown: .95,
  burstCooldown: .62,
  maxFrame: .05,
};

export const PLAYER = {
  body: ['#ffe88c', '#f7c041', '#db7d23'],
  trim: '#b1353b',
};

export const STAGES = [
  { name: 'Dabble', title: 'Lily Pad Local', hp: 82, power: 12, interval: 2.6, tell: .92, pattern: ['jab'], colors: ['#f2ef75', '#abd658', '#629645'], trim: '#3e7a50', hat: 'leaf' },
  { name: 'Biscuit', title: 'Crumb Cove', hp: 110, power: 14, interval: 2.48, tell: .88, pattern: ['jab', 'heavy'], colors: ['#fff0ca', '#e8ad76', '#a96950'], trim: '#b76549', hat: 'cap' },
  { name: 'Skipper', title: 'Ripple Pier', hp: 146, power: 16, interval: 2.32, tell: .83, pattern: ['heavy', 'jab', 'jab'], colors: ['#e0f8ff', '#8dc9e7', '#4d83b5'], trim: '#335a97', hat: 'sailor' },
  { name: 'Pickles', title: 'Reed Maze', hp: 183, power: 18, interval: 2.2, tell: .8, pattern: ['jab', 'heavy', 'jab'], colors: ['#ebf6af', '#a8c860', '#66874a'], trim: '#5b4b8e', hat: 'goggles' },
  { name: 'Puff', title: 'Bubble Basin', hp: 222, power: 19, interval: 2.1, tell: .78, pattern: ['heavy', 'fake', 'jab'], colors: ['#ffe6ff', '#d6a0e5', '#9760ab'], trim: '#a64683', hat: 'bubble' },
  { name: 'Sprocket', title: 'Tin Can Dock', hp: 268, power: 23, interval: 1.98, tell: .74, pattern: ['jab', 'fake', 'heavy'], colors: ['#e6f4f6', '#a4b5c3', '#687f9e'], trim: '#2e6577', hat: 'wrench' },
  { name: 'Chili', title: 'Hot Spring Ring', hp: 317, power: 27, interval: 1.88, tell: .7, pattern: ['heavy', 'jab', 'heavy', 'fake'], colors: ['#ffdab0', '#f78c68', '#b84540'], trim: '#922f4b', hat: 'pepper' },
  { name: 'Mallow', title: 'Moonlit Marsh', hp: 371, power: 31, interval: 1.8, tell: .67, pattern: ['fake', 'heavy', 'jab'], colors: ['#eadfff', '#aa9adb', '#695895'], trim: '#44427d', hat: 'moon' },
  { name: 'Admiral', title: 'Royal Jetty', hp: 428, power: 35, interval: 1.68, tell: .64, pattern: ['heavy', 'heavy', 'fake', 'jab'], colors: ['#ccecf4', '#70b4bf', '#3e718e'], trim: '#344467', hat: 'admiral' },
  { name: 'King Quack', title: 'Golden Pond', hp: 520, power: 42, interval: 1.55, tell: .61, pattern: ['heavy', 'fake', 'heavy', 'jab', 'jab'], colors: ['#fff4ac', '#fdb652', '#d47339'], trim: '#983b6f', hat: 'crown' },
];
