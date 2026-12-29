export const PALETTE = {
  night: '#150f25', plum: '#40265a', pink: '#ff89b5',
  lime: '#d7ff78', cream: '#fff4eb', mint: '#95ffe0'
};

export const RULES = {
  tapInterval: 0.085,
  comboWindow: 0.95,
  comboEvery: 5,
  maxComboBonus: 1.5,
  giftInterval: 1,
  upgradeLimit: 5,
  upgradeGrowth: 1.65,
  maxFrame: 0.05
};

export const UPGRADES = [
  { id: 'mic', label: 'Microphone', effect: 'Bigger tap gifts', cost: 26, icon: 'M6 3a2 2 0 0 1 4 0v5a2 2 0 0 1-4 0z M4 7v1a4 4 0 0 0 8 0V7 M8 12v3 M6 15h4' },
  { id: 'lights', label: 'Lighting', effect: 'More live viewers', cost: 34, icon: 'M5 11h6 M6 13h4 M6 15h4 M5 9a4 4 0 1 1 6 0l-1 2H6z' },
  { id: 'host', label: 'Recruit host', effect: 'Gifts every second', cost: 46, icon: 'M11 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0z M2 14a6 6 0 0 1 12 0' },
  { id: 'topic', label: 'Hot topic', effect: 'Starts a gift boost', cost: 40, icon: 'M8 1c2 4-2 4 1 7 1-1 2-2 2-3 4 4 2 9-3 9-4 0-6-4-3-7 0 2 1 2 1 2 2-2 2-5 2-8z' }
];

export const HOSTS = [
  { name: 'Mika Chen', skin: ['#ffdfc8', '#ffc1a6', '#df8b88'], hair: ['#865c9e', '#51335f', '#261732'] },
  { name: 'Jules Park', skin: ['#ffe0ba', '#efb287', '#d28a73'], hair: ['#507574', '#283f58', '#22243a'] },
  { name: 'Nova Reyes', skin: ['#f6c493', '#df9b71', '#bd695c'], hair: ['#f7b16b', '#ba6146', '#663046'] },
  { name: 'Ari Vega', skin: ['#efb999', '#dc977a', '#b76c61'], hair: ['#df92c1', '#a44d91', '#5e2d66'] },
  { name: 'Sam Okafor', skin: ['#dba57e', '#b97a59', '#925346'], hair: ['#685066', '#3c2a47', '#271e33'] },
  { name: 'Ren Sato', skin: ['#ffdec7', '#efad98', '#cf7f7d'], hair: ['#c1ccf3', '#7c89c7', '#454976'] }
];
export const CHAT = [
  ['luma', 'First in the room!'], ['nightowl', 'This setup is so clean'], ['pixelkim', 'Clip that!'],
  ['neonbee', 'Chat is moving fast'], ['jojo', 'Sending some love'], ['mintwave', 'We are so back'],
  ['cherrypop', 'Got here from the clips'], ['softsignal', 'The whole crew is here']
];

export const STAGES = [
  { name: 'Bedroom Debut', topic: 'Desk Tour', goal: 180, seconds: 45, scale: 1, viewers: 24, rush: 8, accent: '#b388ff' },
  { name: 'After Hours', topic: 'Late Night Q&A', goal: 810, seconds: 44, scale: 3, viewers: 70, rush: 9, accent: '#f48ed8' },
  { name: 'Clip Circuit', topic: 'Your Best Clip', goal: 2590, seconds: 43, scale: 7, viewers: 210, rush: 8, accent: '#63ead2' },
  { name: 'Creator Collab', topic: 'Co-host Roulette', goal: 9600, seconds: 42, scale: 20, viewers: 730, rush: 8, accent: '#ffae7a' },
  { name: 'Trend Takeover', topic: 'One-Minute Remix', goal: 34500, seconds: 41, scale: 60, viewers: 2400, rush: 7, accent: '#ff80ac' },
  { name: 'Prime Time', topic: 'Studio Reveal', goal: 105000, seconds: 40, scale: 150, viewers: 7600, rush: 8, accent: '#86aeff' },
  { name: 'Fan Fest', topic: 'Viewer Spotlight', goal: 315000, seconds: 39, scale: 360, viewers: 27000, rush: 7, accent: '#e7a7ff' },
  { name: 'Network Launch', topic: 'Creator Relay', goal: 920000, seconds: 38, scale: 870, viewers: 83000, rush: 7, accent: '#ffde89' },
  { name: 'Global Front Page', topic: 'Around the World', goal: 2600000, seconds: 37, scale: 2000, viewers: 240000, rush: 6, accent: '#75ecd8' },
  { name: 'Agency Empire', topic: 'The Main Event', goal: 7200000, seconds: 36, scale: 4500, viewers: 760000, rush: 6, accent: '#e1ff88' }
];

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
export const short = value => compact.format(Math.floor(value));
export const money = value => '$' + short(value);
