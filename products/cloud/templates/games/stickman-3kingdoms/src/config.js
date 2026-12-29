globalThis.Kingdoms = {};

(() => {
  'use strict';

  const field = { width: 1280, height: 720, left: 80, right: 1200, near: 577, far: 326 };
  const tuning = {
    maxDt: 1 / 30,
    heroHp: 150,
    heroSpeed: 300,
    comboWindow: 0.74,
    sweepCooldown: 5.5,
    rallyCooldown: 9,
    rallyDuration: 4.8,
    initialTroops: 3,
    maxTroops: 6,
    attack: [
      { damage: 27, reach: 111, width: 65, recovery: 0.25 },
      { damage: 31, reach: 124, width: 74, recovery: 0.27 },
      { damage: 44, reach: 155, width: 87, recovery: 0.36 },
    ],
  };

  const units = {
    soldier: { hp: 44, speed: 103, damage: 9, reach: 50, windup: 0.42, recovery: 1.2, points: 100, name: 'Infantry' },
    shield: { hp: 83, speed: 77, damage: 13, reach: 57, windup: 0.6, recovery: 1.45, points: 150, name: 'Shield guard' },
    lancer: { hp: 56, speed: 124, damage: 12, reach: 121, windup: 0.56, recovery: 1.35, points: 150, name: 'Lancer' },
    archer: { hp: 37, speed: 91, damage: 11, reach: 320, windup: 0.77, recovery: 1.65, points: 160, name: 'Archer' },
    officer: { hp: 174, speed: 103, damage: 21, reach: 109, windup: 0.75, recovery: 1.6, points: 380, name: 'Officer' },
    ally: { hp: 58, speed: 148, damage: 13, reach: 53, windup: 0.29, recovery: 0.9, points: 0, name: 'Shu guard' },
  };

  // Each string is one formation, in entrance order. L and R indicate its flank.
  // S infantry, G shield guard, L lancer, A archer, O officer.
  const stages = [
    { name: 'Peach Blossom Ford', region: 'YOU PROVINCE', briefing: 'Break the infantry line and call your guards into the gaps.', banner: '漢', tint: '#f4ae6d', waves: ['RSSS', 'LSSGS'] },
    { name: 'Hulao Gate', region: 'LUOYANG', briefing: 'Circle the shield line or shatter it with a sweep.', banner: '董', tint: '#f1a76a', boss: 'Hua Xiong', waves: ['RGSS', 'LSGLS', 'RSO'] },
    { name: 'The Run at Changban', region: 'JING PROVINCE', briefing: 'Cross lanes to dodge the lancers’ long thrusts.', banner: '魏', tint: '#c1b6e5', waves: ['RSLL', 'LLSLG', 'RLAS'] },
    { name: 'Night at Bowang', region: 'XINYE', briefing: 'Close in on archers while your guards tie up the front.', banner: '夏', tint: '#9ba6da', boss: 'Xiahou Dun', waves: ['RGAS', 'LASLA', 'ROGL'] },
    { name: 'Red Cliffs', region: 'YANGTZE RIVER', briefing: 'Archers anchor each flank. Keep moving between volleys.', banner: '周', tint: '#ed825b', boss: 'Zhou Yu', waves: ['RAASG', 'LALAS', 'ROALG'] },
    { name: 'The Siege of Nanjun', region: 'JING PROVINCE', briefing: 'Save your sweep for the shield formations.', banner: '曹', tint: '#d7bb83', boss: 'Cao Ren', waves: ['RGGSS', 'LGAGL', 'ROGLS', 'LLGGA'] },
    { name: 'Jiameng Pass', region: 'YI PROVINCE', briefing: 'Rally your guards to pin the fast riders in place.', banner: '馬', tint: '#b9bc8f', boss: 'Ma Chao', waves: ['RLSLL', 'LGLAL', 'RLOLG', 'LAAS'] },
    { name: 'Mount Dingjun', region: 'HANZHONG', briefing: 'Pull the front line away from the archers, then strike.', banner: '夏', tint: '#adc0c8', boss: 'Xiahou Yuan', waves: ['RAAGLS', 'LGALS', 'ROAALG', 'LGLLA'] },
    { name: 'Fire over Yiling', region: 'YI PROVINCE', briefing: 'Hold the center against four alternating assaults.', banner: '陸', tint: '#f29267', boss: 'Lu Xun', waves: ['RALGLS', 'LLAASG', 'ROGLAA', 'LAAGLS'] },
    { name: 'Wuzhang Plains', region: 'WEI FRONTIER', briefing: 'Defeat Sima Yi’s vanguard to finish the campaign.', banner: '司', tint: '#c4aee1', boss: 'Sima Yi', waves: ['RGLASL', 'LAAGGL', 'ROALSGL', 'LOLGAAS'] },
  ];

  const palettes = {
    hero: { light: '#a8e9cd', mid: '#397c71', dark: '#183a3e', cloth: '#2a786b', trim: '#e2be79' },
    ally: { light: '#b7d7b3', mid: '#527c59', dark: '#203c36', cloth: '#376045', trim: '#bfac79' },
    enemy: { light: '#ee946f', mid: '#9a413c', dark: '#48242b', cloth: '#7e2d30', trim: '#e9a46d' },
    officer: { light: '#e7a1c0', mid: '#8b4b68', dark: '#43283f', cloth: '#67344e', trim: '#e9b97f' },
  };

  Object.assign(Kingdoms, { field, tuning, units, stages, palettes });
})();
