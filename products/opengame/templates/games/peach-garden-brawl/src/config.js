export const FIELD = { width: 390, height: 844 };
export const RULES = {
  squadSize: 3, roundTime: 72, openingRage: 56, rageRate: 12,
  maxRage: 100, comboWindow: 3.8, comboBonus: 0.27, maxStep: 0.05,
};

export const ALLIES = {
  liu:   { name: 'Liu Bei', role: 'Support', mark: '劉', colors: ['#87e0aa', '#287665', '#153534'], hp: 265, attack: 24, cadence: 1.25, art: 'swords', skill: 'Oath of Spring', hint: 'Heals the squad and shields the front line.' },
  guan:  { name: 'Guan Yu', role: 'Vanguard', mark: '關', colors: ['#a2e1a0', '#418b51', '#19382d'], hp: 355, attack: 36, cadence: 1.38, art: 'blade', skill: 'Jade Crescent', hint: 'Sweeps all rivals, with extra damage to the front.' },
  zhang: { name: 'Zhang Fei', role: 'Guard', mark: '張', colors: ['#ffc37a', '#a9543c', '#45252c'], hp: 430, attack: 29, cadence: 1.56, art: 'spear', skill: 'Thunder Roar', hint: 'Stuns living rivals and shields himself.' },
  zhao:  { name: 'Zhao Yun', role: 'Striker', mark: '趙', colors: ['#c4eaff', '#5385ad', '#243a60'], hp: 290, attack: 38, cadence: 1.11, art: 'lance', skill: 'Silver Comet', hint: 'Pierces the back line with a heavy strike.' },
  huang: { name: 'Huang Zhong', role: 'Archer', mark: '黃', colors: ['#ffe6a0', '#a27c43', '#443733'], hp: 250, attack: 34, cadence: 1.18, art: 'bow', skill: 'Sunfall Volley', hint: 'Rains arrows across all enemy lanes.' },
};

export const RIVALS = {
  bandit: { name: 'Yellow Turban', colors: ['#ffd385', '#9c6640', '#473237'], hp: 172, attack: 19, cadence: 1.65, art: 'spear' },
  archer: { name: 'Raider Archer', colors: ['#fa9a91', '#9a4d58', '#532943'], hp: 152, attack: 21, cadence: 1.73, art: 'bow' },
  guard:  { name: 'Iron Guard', colors: ['#bed0df', '#655673', '#333349'], hp: 250, attack: 22, cadence: 1.78, art: 'blade' },
  rider:  { name: 'Western Rider', colors: ['#fac0ae', '#a05255', '#4b293e'], hp: 210, attack: 26, cadence: 1.50, art: 'lance' },
  cao:    { name: 'Cao Cao', colors: ['#d3b6ff', '#775b9f', '#392d59'], hp: 300, attack: 28, cadence: 1.53, art: 'swords' },
  lu:     { name: 'Lu Bu', colors: ['#ffab72', '#ac414d', '#513047'], hp: 350, attack: 32, cadence: 1.59, art: 'lance' },
  dong:   { name: 'Dong Zhuo', colors: ['#f79cb3', '#983f56', '#4d263a'], hp: 415, attack: 30, cadence: 1.68, art: 'blade' },
};

export const STAGES = [
  { title: 'Peach Blossom Gate', rival: 'Yellow Turbans', rank: 'I', scale: .91, cast: 12, note: 'Put a sturdy hero in the front row to protect your support.', lineup: ['bandit', 'bandit', null, null, 'archer', null] },
  { title: 'Reedbank Ford', rival: 'River Raiders', rank: 'II', scale: .96, cast: 11, note: 'A front-row hero protects the ally directly behind them.', lineup: ['bandit', null, 'bandit', 'archer', null, 'archer'] },
  { title: 'The Iron Road', rival: 'Imperial Guard', rank: 'III', scale: 1, cast: 10.5, note: 'Zhao Yun can hit the archers behind the iron guards.', lineup: [null, 'guard', 'bandit', 'archer', null, 'archer'] },
  { title: 'Ember Watch', rival: 'Western Vanguards', rank: 'IV', scale: 1.04, cast: 9.8, note: 'Save Thunder Roar to interrupt a rival’s charging attack.', lineup: ['rider', null, 'guard', null, 'archer', 'bandit'] },
  { title: 'Tigers at Dusk', rival: 'Cao Cao’s Scouts', rank: 'V', scale: 1.08, cast: 9.3, note: 'Chain different heroes’ ultimates while the combo timer is lit.', lineup: [null, 'guard', 'rider', 'archer', 'cao', null] },
  { title: 'Jade River Pass', rival: 'Cao Cao’s Host', rank: 'VI', scale: 1.12, cast: 8.9, note: 'Keep Liu Bei alive to heal your squad through the charge.', lineup: ['guard', 'rider', null, 'cao', null, 'archer'] },
  { title: 'Red Banner Siege', rival: 'The Western Army', rank: 'VII', scale: 1.16, cast: 8.5, note: 'Guan Yu and Huang Zhong can damage several rivals at once.', lineup: ['guard', 'rider', 'bandit', 'archer', null, 'archer'] },
  { title: 'Hulao Citadel', rival: 'Lu Bu', rank: 'VIII', scale: 1.2, cast: 8.1, note: 'Interrupt Lu Bu’s charge and follow up while he is stunned.', lineup: [null, 'lu', 'guard', 'archer', 'cao', null] },
  { title: 'The Burning Court', rival: 'Dong Zhuo', rank: 'IX', scale: 1.24, cast: 7.8, note: 'Strike the back line early before the court guards close in.', lineup: ['guard', 'dong', 'rider', null, 'archer', 'archer'] },
  { title: 'Oath at Daybreak', rival: 'The Three Banners', rank: 'X', scale: 1.30, cast: 7.2, note: 'Time healing and stuns between volleys to break the last alliance.', lineup: ['rider', 'lu', 'guard', 'archer', 'dong', 'cao'] },
];

export const DEFAULT_FORMATION = ['zhang', 'guan', null, null, 'liu', null];
export const allySlots = [
  { x: 75, y: 463 }, { x: 195, y: 463 }, { x: 315, y: 463 },
  { x: 75, y: 576 }, { x: 195, y: 576 }, { x: 315, y: 576 },
];
export const enemySlots = [
  { x: 81, y: 352 }, { x: 195, y: 352 }, { x: 309, y: 352 },
  { x: 94, y: 251 }, { x: 195, y: 251 }, { x: 296, y: 251 },
];
