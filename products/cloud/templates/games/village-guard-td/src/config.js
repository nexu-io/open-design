export const FIELD = { width: 450, height: 800 };
export const MODES = {
  standard: { name: 'Standard', health: 1, speed: 1, gold: 0, lives: 0 },
  veteran: { name: 'Veteran', health: 1.24, speed: 1.08, gold: -12, lives: -4 },
};

export const RULES = {
  opening: 12, respite: 8, lives: 18, rallyTime: 7, rallyCooldown: 21,
  rallyDamage: 17, rallyRange: 96, gateCosts: [42, 68],
};

export const TOWERS = {
  bow: { name: 'Watchtower', cost: [62, 49, 76], range: [118, 134, 151], power: [22, 36, 58], interval: .59, splash: 0, color: '#f7cd72' },
  sling: { name: 'Stone Tower', cost: [83, 58, 90], range: [108, 121, 136], power: [31, 48, 73], interval: 1.25, splash: 48, color: '#99e1cb' },
};

export const RAIDERS = {
  r: { name: 'Raider', hp: 51, speed: 47, armor: 0, reward: 9, breach: 1, color: '#da6c46', size: 1 },
  s: { name: 'Scout', hp: 34, speed: 77, armor: 0, reward: 8, breach: 1, color: '#f6a45b', size: .83 },
  b: { name: 'Brute', hp: 132, speed: 34, armor: 5, reward: 17, breach: 2, color: '#a282a8', size: 1.24 },
  c: { name: 'Chief', hp: 350, speed: 29, armor: 8, reward: 42, breach: 4, color: '#eead52', size: 1.51 },
};

// Each route ends at the village. Pad positions are independent of route points.
const routes = [
  {
    path: [[107,156],[107,243],[326,254],[344,352],[125,388],[100,474],[303,510],[303,595],[225,643]],
    pads: [[168,199],[280,199],[382,306],[275,319],[158,328],[60,416],[173,444],[283,446],[362,544],[233,556],[150,579]],
  },
  {
    path: [[344,154],[344,223],[115,257],[94,341],[311,381],[351,451],[144,491],[133,570],[225,643]],
    pads: [[284,181],[171,198],[63,280],[161,303],[273,322],[389,407],[276,451],[380,512],[202,549],[75,551],[154,621]],
  },
  {
    path: [[216,153],[216,220],[344,262],[340,345],[92,380],[86,459],[313,511],[310,586],[225,643]],
    pads: [[152,197],[281,198],[390,281],[243,299],[151,324],[48,398],[158,435],[252,443],[369,546],[241,555],[148,576]],
  },
  {
    path: [[73,154],[73,229],[265,240],[361,316],[338,394],[115,420],[99,507],[265,546],[225,643]],
    pads: [[133,188],[237,190],[307,215],[399,350],[296,338],[201,356],[69,444],[178,479],[293,482],[320,574],[168,578]],
  },
  {
    path: [[375,157],[375,222],[181,229],[84,293],[90,378],[318,417],[345,498],[194,546],[225,643]],
    pads: [[315,182],[222,180],[121,211],[46,331],[155,322],[251,350],[382,436],[272,475],[115,479],[280,566],[143,589]],
  },
];

// Wave strings list groups in spawn order. r = raider, s = scout, b = brute, c = chief.
const stages = [
  ['Willow Crossing', 'Learn the bends', 0, 148, 1, .87, ['6r','4r 5s 3r','5r 2b 5r 4s']],
  ['Copper Creek', 'Fast scout columns', 1, 153, 1.05, .81, ['5r 4s','8s 5r','2b 6r 8s 2b']],
  ['Birchwood Bend', 'Armored vanguard', 2, 161, 1.12, .77, ['7r 2b','2b 6s 6r','4b 7r 5s','2b 6r 1c']],
  ['Ember Ridge', 'Tight raid formations', 3, 169, 1.21, .70, ['8r 5s','5s 3b 5s','8r 4b 6s','4b 8r 1c']],
  ['Foxglove Pass', 'Scouts behind armor', 4, 176, 1.30, .65, ['4b 6s','9r 9s','5b 8s 5b','6b 8r 1c']],
  ['Old Mill Road', 'Two chiefs approach', 0, 184, 1.39, .60, ['8s 8r','4b 10r 4b','1c 10s 5r','6b 12r','1c 7b 8s']],
  ['Amber Ford', 'Sustained pressure', 1, 190, 1.48, .55, ['10r 8s','6b 10s','5b 1c 8r','14s 6b 11r','1c 8b 1c']],
  ['Lantern Hollow', 'Heavy raider columns', 2, 198, 1.58, .51, ['6b 10r','12s 8r 4b','8b 1c 10s','12r 8b 12s','1c 9b 1c']],
  ['Cinderwood Run', 'Relentless scouts', 3, 206, 1.92, .47, ['14s 9r','8b 12s','1c 12s 8b','16s 8r 6b','1c 10b 1c 12s']],
  ['The Last Palisade', 'The full raider host', 4, 218, 2.22, .43, ['10r 14s','10b 10r','1c 10s 8b','14r 12b 14s','1c 10b 1c 12r','1c 12b 2c 14s']],
];

export const STAGES = stages.map(([name, note, route, gold, strength, cadence, waves]) => ({
  name, note, ...routes[route], gold, strength, cadence,
  waves: waves.map(wave => wave.split(' ').flatMap(group =>
    Array(Number(group.slice(0, -1))).fill(group.at(-1)))),
}));

export const PALETTE = {
  pine: ['#b5bd61', '#54815a', '#175347', '#0b3437'],
  ground: ['#a2aa58', '#5e884c', '#2a6946', '#144d3b'],
  road: ['#ead099', '#d9a568', '#af794f'],
  wood: ['#f6cd87', '#b77c48', '#6e4538', '#362c2d'],
  ink: '#142b2e', gold: '#ffda83', mint: '#aef0bd', cream: '#fff2d6',
};
