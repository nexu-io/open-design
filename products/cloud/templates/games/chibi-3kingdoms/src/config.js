export const WIDTH = 1280;
export const HEIGHT = 720;
export const WORLD = { line: 566, scrollSpeed: 225, chainWindow: 2.7, rageMax: 100 };
export const STORAGE_SLOT = 'chibi-three-kingdoms-v2';

export const HEROES = [
  { name: 'Zhao Yun', house: 'Shu', mark: '蜀', skill: 'Silver Dragon', role: 'Pierces the front line', art: 'spear', light: '#72eed0', dark: '#16746b', damage: 18, rate: .84, power: 94, shape: 'pierce', unlock: 0 },
  { name: 'Cao Cao', house: 'Wei', mark: '魏', skill: 'Imperial Guard', role: 'Heals and shields the squad', art: 'sword', light: '#acb9ff', dark: '#4c4a9d', damage: 20, rate: 1, power: 43, shape: 'guard', unlock: 0 },
  { name: 'Sun Shangxiang', house: 'Wu', mark: '吳', skill: 'Crimson Volley', role: 'Hits the entire enemy line', art: 'bow', light: '#ffa27e', dark: '#a8354c', damage: 16, rate: .73, power: 71, shape: 'volley', unlock: 0 },
  { name: 'Guan Yu', house: 'Shu', mark: '蜀', skill: 'Jade Crescent', role: 'Heavy strike on two enemies', art: 'glaive', light: '#caeb85', dark: '#3c724d', damage: 26, rate: 1.08, power: 125, shape: 'pierce', unlock: 2 },
  { name: 'Xiahou Dun', house: 'Wei', mark: '魏', skill: 'Iron Bulwark', role: 'Grants a stronger shield', art: 'sword', light: '#d4acff', dark: '#753d88', damage: 24, rate: 1.04, power: 55, shape: 'guard', unlock: 4 },
  { name: 'Zhou Yu', house: 'Wu', mark: '吳', skill: 'Red Cliff Fire', role: 'Sweeps the field with fire', art: 'fan', light: '#ffdb87', dark: '#a95138', damage: 19, rate: .8, power: 84, shape: 'volley', unlock: 6 },
];

export const FOES = {
  scout: { hp: 106, damage: 13, rate: 1.25, light: '#f5be71', dark: '#895436', art: 'sword', loot: 12 },
  guard: { hp: 166, damage: 17, rate: 1.42, light: '#f3cb86', dark: '#785044', art: 'shield', loot: 18 },
  archer: { hp: 90, damage: 18, rate: 1.28, light: '#eac68b', dark: '#655844', art: 'bow', loot: 16 },
  brute: { hp: 215, damage: 28, rate: 1.6, light: '#f18570', dark: '#843b42', art: 'glaive', loot: 24 },
  banner: { hp: 310, damage: 31, rate: 1.45, light: '#ffad76', dark: '#8c364c', art: 'spear', loot: 65 },
};

export const STAGES = [
  { name: 'Jade Gate', region: 'Frontier Pass', color: '#79e1bc', waves: ['scout scout', 'scout guard'] },
  { name: 'Lantern Ford', region: 'River Crossing', color: '#ffbc73', waves: ['scout archer', 'guard scout archer'] },
  { name: 'Peach Grove', region: 'Hidden Valley', color: '#ffa8ae', waves: ['scout guard scout', 'guard archer archer'] },
  { name: 'Tiger Pass', region: 'Mountain Road', color: '#ffc270', waves: ['brute scout', 'guard brute', 'brute archer scout'] },
  { name: 'White Horse', region: 'Northern Plains', color: '#b5c9ff', waves: ['guard archer', 'brute scout archer', 'banner guard'] },
  { name: 'Bamboo Sea', region: 'Eastern Woods', color: '#9de781', waves: ['archer scout archer', 'brute guard archer', 'banner archer archer'] },
  { name: 'Red Cliffs', region: 'Yangtze River', color: '#ff8973', waves: ['brute archer guard', 'banner scout archer', 'brute brute guard'] },
  { name: 'Iron Citadel', region: 'Fortified Capital', color: '#c7b8ff', waves: ['guard guard archer', 'brute banner', 'banner guard archer'] },
  { name: 'Thunder Ridge', region: 'Storm Highlands', color: '#83d9ff', waves: ['banner archer', 'brute brute archer', 'banner brute archer'] },
  { name: 'Three Banners', region: 'Imperial Seat', color: '#ffdb89', waves: ['banner guard brute', 'banner archer archer', 'banner brute banner'] },
];
