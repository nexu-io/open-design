'use strict';

const SWORD = {
  arena: { width: 390, height: 693.333333, floor: 548, edge: 27 },
  player: { health: 100, speed: 169, gravity: 960, jump: 395, dash: 400, slashRange: 69, damage: 23, heal: 30 },
  assets: {
    background: './assets/bg.jpg',
    // Set these paths when the corresponding images are included in assets/.
    player: null,
    enemy: null,
    scene: null,
  },
  palettes: [
    { sky: '#fff0bf', haze: '#becc9c', hill: '#748d5e', grass: '#809e4d', soil: '#27382e', trim: '#f9cd76' },
    { sky: '#e6eed6', haze: '#aec6ba', hill: '#627f77', grass: '#71986d', soil: '#243936', trim: '#e6c785' },
    { sky: '#ffe0ae', haze: '#d4a98c', hill: '#936f5b', grass: '#a88e50', soil: '#3a3028', trim: '#ffbf70' },
    { sky: '#e5def0', haze: '#b3b1c5', hill: '#705f83', grass: '#7c8562', soil: '#302a41', trim: '#edd39e' },
    { sky: '#ffceaa', haze: '#d49d8b', hill: '#8e655e', grass: '#a38a54', soil: '#392b2b', trim: '#ffbd6e' },
  ],
  // Each wave lists grounded enemies and their home positions. Chapters are campaign entry points.
  chapters: [
    { name: 'Altın Vadi', palette: 0, waves: [[['guard', 266]], [['guard', 215], ['guard', 322]], [['scout', 291]]] },
    { name: 'Çam Geçidi', palette: 1, waves: [[['guard', 235], ['scout', 323]], [['boss', 287]], [['scout', 214], ['guard', 305]]] },
    { name: 'Kızıl Sırt', palette: 2, waves: [[['guard', 188], ['guard', 268], ['scout', 336]], [['scout', 205], ['scout', 319]], [['guard', 209], ['warden', 309]]] },
    { name: 'Sisli Burç', palette: 3, waves: [[['boss', 286], ['scout', 336]], [['warden', 272]], [['scout', 180], ['guard', 253], ['guard', 332]]] },
    { name: 'Köz Yolu', palette: 4, waves: [[['warden', 209], ['scout', 320]], [['scout', 181], ['scout', 251], ['scout', 330]], [['boss', 312], ['guard', 216]]] },
    { name: 'Ay Terası', palette: 3, waves: [[['warden', 206], ['warden', 323]], [['scout', 172], ['warden', 271], ['scout', 339]], [['scout', 187], ['guard', 264], ['warden', 327]]] },
    { name: 'Çelik Ormanı', palette: 1, waves: [[['warden', 184], ['scout', 264], ['warden', 337]], [['warden', 192], ['boss', 308]], [['warden', 193], ['scout', 289], ['guard', 338]]] },
    { name: 'Bakır Kapı', palette: 2, waves: [[['scout', 176], ['warden', 255], ['warden', 334]], [['scout', 194], ['warden', 283], ['scout', 338]], [['warden', 175], ['warden', 253], ['scout', 334]]] },
    { name: 'Gün Batımı', palette: 4, waves: [[['scout', 183], ['boss', 285], ['guard', 340]], [['warden', 182], ['scout', 254], ['warden', 332]], [['scout', 176], ['scout', 252], ['warden', 334]]] },
    { name: 'Son Kale', palette: 3, waves: [[['warden', 187], ['warden', 258], ['warden', 332]], [['scout', 177], ['warden', 255], ['scout', 339]], [['warden', 201], ['boss', 306]]] },
  ],
  enemies: {
    guard: { hp: 38, speed: 36, reload: 2.75, shot: 156, points: 100, radius: 18, tell: .52 },
    scout: { hp: 27, speed: 60, reload: 1.95, shot: 207, points: 145, radius: 16, tell: .42 },
    warden: { hp: 65, speed: 28, reload: 2.45, shot: 178, points: 210, radius: 21, tell: .57 },
    boss: { hp: 153, speed: 34, reload: 2.14, shot: 192, points: 600, radius: 31, tell: .69 },
  },
};

SWORD.levels = SWORD.chapters.flatMap((chapter, index) =>
  chapter.waves.map(wave => ({ chapter: index, wave, palette: SWORD.palettes[chapter.palette] })));
