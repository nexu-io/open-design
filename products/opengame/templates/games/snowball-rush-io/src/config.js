export const VIEW = { width: 390, height: 390 * 16 / 9, x: 195, z: 377, segments: 12 };

export const TUNING = {
  baseRadius: 10, launchRadius: 17, maxRadius: 35,
  playerSpeed: 126, playerGrip: 6, rollGrowth: 0.061,
  flightSpeed: 295, flightTime: 1.45, pickupGrowth: 3.7,
  respawnTime: 1.6, maxStep: 1 / 30,
};

export const PLAYER = { flair: '#39eaff', shade: '#1672bc', light: '#e8ffff', name: 'YOU' };
export const RIVALS = [
  { flair: '#ff858e', shade: '#a53d76', light: '#fff0f3', name: 'PIP' },
  { flair: '#ffd073', shade: '#b46f38', light: '#fff5d6', name: 'SOL' },
  { flair: '#b4a4ff', shade: '#604fbc', light: '#f2ebff', name: 'VEX' },
  { flair: '#8dffd2', shade: '#279a87', light: '#e6fff5', name: 'MOSS' },
  { flair: '#ffab76', shade: '#b6544a', light: '#fff2e8', name: 'RUE' },
  { flair: '#f5a1ff', shade: '#974aa6', light: '#fff1ff', name: 'DOT' },
];

const ICE = {
  arctic: ['#b0f2f8', '#63b4e4', '#3067ae', '#216188', '#112949'],
  fjord: ['#a8ffea', '#58bfc7', '#295e92', '#247e91', '#10394d'],
  dusk: ['#efd5ff', '#a491ec', '#655caa', '#624e96', '#282446'],
  glacier: ['#ccf5ff', '#7dc4e9', '#456bc4', '#285c9a', '#142a57'],
};

// Rim values run clockwise from due east. Rock positions are relative to the rink center.
const round = [1, .96, 1.02, 1, .98, 1.01, 1, .96, 1.02, 1, .98, 1.01];
const cut = [1, .9, .94, 1.02, .95, .9, 1, .95, 1, .96, 1, .95];
const hook = [1, .98, .86, 1, .92, 1.06, .94, .83, 1.04, 1, .88, 1.03];
const split = [1, .9, 1, .98, .82, 1.01, 1, .88, 1, .96, .83, 1];

export const LEVELS = [
  { name: 'Powder Basin', rx: 165, rz: 147, rim: round, ice: ICE.arctic, rivals: 3, speed: 63, snow: 23, seconds: 72, rocks: [], shrink: .74 },
  { name: 'Mintwater Fjord', rx: 159, rz: 151, rim: cut, ice: ICE.fjord, rivals: 3, speed: 69, snow: 22, seconds: 70, rocks: [[-53, 13, 12]], shrink: .72 },
  { name: 'Violet Narrows', rx: 143, rz: 151, rim: hook, ice: ICE.dusk, rivals: 4, speed: 72, snow: 21, seconds: 68, rocks: [[35, -29, 12]], shrink: .69 },
  { name: 'Twin Spires', rx: 162, rz: 142, rim: cut, ice: ICE.glacier, rivals: 4, speed: 77, snow: 20, seconds: 66, rocks: [[-54, -12, 13], [54, 12, 13]], shrink: .68 },
  { name: 'Mirror Lake', rx: 152, rz: 148, rim: split, ice: ICE.arctic, rivals: 4, speed: 82, snow: 19, seconds: 64, rocks: [], shrink: .66 },
  { name: 'Crevasse Run', rx: 147, rz: 153, rim: hook, ice: ICE.fjord, rivals: 5, speed: 87, snow: 19, seconds: 62, rocks: [[-49, -48, 12], [52, 32, 13]], shrink: .64 },
  { name: 'Amethyst Shelf', rx: 153, rz: 142, rim: split, ice: ICE.dusk, rivals: 5, speed: 91, snow: 18, seconds: 60, rocks: [[0, -35, 13]], shrink: .62 },
  { name: 'Glacier Crown', rx: 154, rz: 146, rim: cut, ice: ICE.glacier, rivals: 6, speed: 95, snow: 17, seconds: 58, rocks: [[-57, -26, 11], [56, -26, 11], [0, 34, 12]], shrink: .60 },
  { name: 'Aurora Drift', rx: 150, rz: 142, rim: hook, ice: ICE.fjord, rivals: 6, speed: 100, snow: 16, seconds: 56, rocks: [[-44, 8, 12], [46, -8, 12]], shrink: .57 },
  { name: 'The Last Floe', rx: 142, rz: 146, rim: split, ice: ICE.dusk, rivals: 6, speed: 105, snow: 15, seconds: 54, rocks: [[0, -37, 12]], shrink: .54 },
];
