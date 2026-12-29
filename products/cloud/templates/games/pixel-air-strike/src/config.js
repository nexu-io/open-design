export const FIELD = { width: 360, height: 640 };
export const PILOT = { x: 180, y: 522, speed: 370, hull: 3, maxPower: 4 };
export const PALETTE = {
  mint: '#70ffe1', cream: '#fff2ce', gold: '#ffd069', coral: '#ff7264', ink: '#131b28',
};

export const ENEMIES = {
  scout: { hull: 1, radius: 12, speed: 78, score: 100, fire: 2.8, colors: ['#4b2442', '#c14761', '#ff8678', '#ffe1a7'] },
  dart: { hull: 2, radius: 12, speed: 108, score: 170, fire: 2.1, colors: ['#46274e', '#945cdc', '#d59cff', '#f8deff'] },
  tank: { hull: 5, radius: 19, speed: 46, score: 320, fire: 2.5, colors: ['#56333a', '#b47045', '#ffd073', '#fff1b6'] },
  ace: { hull: 38, radius: 31, speed: 63, score: 1500, fire: 1.15, colors: ['#502034', '#ac3b54', '#ff8478', '#fff0b0'] },
};

// Each wave is [enemy, formation, number of aircraft, seconds until the next wave].
export const STAGES = [
  { name: 'Dawn Patrol', sky: '#e9a16c', pressure: 1, waves: [['scout','v',5,4], ['scout','left',4,4], ['scout','right',4,4], ['tank','center',1,3], ['scout','v',5,3]] },
  { name: 'Ember Coast', sky: '#f08267', pressure: 1.05, waves: [['scout','line',5,3], ['dart','left',4,4], ['dart','right',4,4], ['tank','line',3,4], ['scout','v',5,2]] },
  { name: 'Cloudbreak', sky: '#9cbcd5', pressure: 1.11, waves: [['dart','line',5,3], ['scout','v',7,3], ['tank','line',3,3], ['dart','right',4,2], ['ace','center',1,1]] },
  { name: 'Storm Route', sky: '#a486d1', pressure: 1.17, waves: [['dart','left',5,2], ['dart','right',5,2], ['tank','v',3,4], ['scout','line',7,2], ['dart','v',5,2], ['tank','line',3,2]] },
  { name: 'Copper Fleet', sky: '#fbbb79', pressure: 1.23, waves: [['tank','line',3,3], ['scout','right',6,2], ['dart','left',5,3], ['tank','v',5,4], ['ace','center',1,1]] },
  { name: 'Blue Hour', sky: '#798fd8', pressure: 1.29, waves: [['dart','line',7,3], ['dart','v',7,3], ['tank','right',4,3], ['scout','left',6,2], ['tank','line',5,3], ['dart','right',6,2]] },
  { name: 'Crossfire', sky: '#ea878c', pressure: 1.35, waves: [['dart','left',6,2], ['dart','right',6,2], ['tank','line',5,3], ['scout','v',7,2], ['ace','center',1,2], ['dart','line',6,2]] },
  { name: 'Night Signal', sky: '#aaabed', pressure: 1.42, waves: [['tank','v',5,2], ['dart','line',7,2], ['tank','right',4,2], ['dart','left',6,3], ['ace','center',1,3], ['tank','line',3,2]] },
  { name: 'Crimson Wing', sky: '#ec597a', pressure: 1.49, waves: [['dart','v',7,2], ['tank','line',5,3], ['ace','center',1,4], ['dart','right',6,2], ['dart','left',6,2], ['ace','center',1,2]] },
  { name: 'Last Horizon', sky: '#ffd077', pressure: 1.56, waves: [['tank','line',5,2], ['dart','v',7,2], ['ace','center',1,4], ['tank','v',5,2], ['dart','line',7,2], ['ace','center',1,2]] },
];
