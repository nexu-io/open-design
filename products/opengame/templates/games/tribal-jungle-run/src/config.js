export const VIEW = { width: 1280, height: 720, ground: 548, anchor: 290 };
export const RULES = {
  gravity: 1660, jump: 660, doubleJump: 595, coyote: 0.09,
  jumpBuffer: 0.12, doubleDelay: 0.17, slide: 0.58, standHeight: 54, slideHeight: 23,
  halfWidth: 16, invulnerability: 1.35, comboTime: 2.15, step: 1 / 120,
};

export const MODES = {
  trail: { name: 'Trail Run', hearts: 3 },
  flawless: { name: 'One Heart', hearts: 1 },
};

export const PALETTES = {
  dawn: { sky: '#e9e49c', haze: '#91b372', far: '#5d936e', near: '#245e4e', moss: '#aacf56', stone: '#775337', light: '#e1ad62' },
  falls: { sky: '#b6ead0', haze: '#74b9aa', far: '#4d9894', near: '#245461', moss: '#8cdb94', stone: '#4a6258', light: '#9bbda3' },
  amber: { sky: '#ffd18b', haze: '#d4a06a', far: '#a36d58', near: '#5a4851', moss: '#cfca67', stone: '#8c533b', light: '#efb570' },
  dusk: { sky: '#c5b9ec', haze: '#859ec8', far: '#57688a', near: '#303e5e', moss: '#84c294', stone: '#5d506f', light: '#b993b8' },
};

// Each beat gives its distance after the previous beat, then a type and optional width.
export const LEVELS = [
  { name: 'Sunleaf Gate', zone: 'Sunleaf Canyon', palette: 'dawn', speed: 302, beats: [
    [300,'coins'], [240,'rock'], [250,'vine'], [280,'gap',145], [235,'coins'], [245,'relic'], [240,'rock'], [235,'gap',165], [220,'vine'], [220,'coins'],
  ] },
  { name: 'Fernwater Bend', zone: 'Fernwater Falls', palette: 'falls', speed: 316, beats: [
    [360,'vine'], [220,'coins'], [200,'gap',172], [195,'rock'], [200,'coins'], [230,'vine'], [185,'gap',185], [190,'relic'], [225,'rock'], [182,'vine'],
  ] },
  { name: 'Amber Steps', zone: 'Amber Pass', palette: 'amber', speed: 326, beats: [
    [345,'rock'], [195,'gap',184], [185,'vine'], [155,'coins'], [205,'rock'], [175,'relic'], [175,'gap',200], [155,'vine'], [165,'rock'], [220,'gap',215],
  ] },
  { name: 'Vinevault Ruins', zone: 'Sunleaf Canyon', palette: 'dawn', speed: 339, beats: [
    [350,'vine',122], [175,'gap',198], [185,'vine'], [146,'rock'], [206,'relic'], [175,'gap',216], [160,'rock'], [180,'vine',122], [195,'gap',225], [170,'coins'],
  ] },
  { name: 'Moonfall Crossing', zone: 'Moonfall Wilds', palette: 'dusk', speed: 349, beats: [
    [365,'gap',210], [185,'rock'], [150,'vine'], [195,'gap',235], [165,'coins'], [180,'relic'], [162,'vine',124], [152,'rock'], [170,'gap',240], [150,'vine'],
  ] },
  { name: 'Roaring Gorge', zone: 'Fernwater Falls', palette: 'falls', speed: 360, beats: [
    [350,'rock'], [156,'rock'], [176,'gap',225], [147,'vine'], [164,'gap',245], [145,'relic'], [170,'rock'], [140,'vine'], [165,'gap',253], [142,'rock'], [156,'vine'],
  ] },
  { name: 'Ember Canopy', zone: 'Amber Pass', palette: 'amber', speed: 372, beats: [
    [352,'vine',126], [155,'rock'], [154,'gap',245], [133,'vine'], [152,'gap',258], [146,'relic'], [158,'vine',128], [143,'rock'], [150,'gap',262], [137,'rock'], [145,'vine'],
  ] },
  { name: 'The Lost Totem', zone: 'Sunleaf Canyon', palette: 'dawn', speed: 381, beats: [
    [348,'gap',255], [130,'vine',120], [138,'gap',266], [126,'rock'], [139,'vine'], [142,'relic'], [138,'gap',274], [125,'vine',126], [131,'rock'], [160,'gap',282], [129,'vine'],
  ] },
  { name: 'Midnight Echo', zone: 'Moonfall Wilds', palette: 'dusk', speed: 391, beats: [
    [347,'rock'], [130,'vine',126], [144,'gap',265], [126,'rock'], [138,'gap',278], [128,'vine'], [132,'relic'], [142,'gap',285], [121,'vine',134], [132,'rock'], [136,'gap',297], [125,'vine'],
  ] },
  { name: 'Crown of the Jungle', zone: 'Amber Pass', palette: 'amber', speed: 402, beats: [
    [337,'gap',278], [126,'rock'], [127,'vine',138], [138,'gap',292], [122,'vine',128], [119,'rock'], [133,'relic'], [136,'gap',307], [118,'vine',135], [126,'rock'], [139,'gap',315], [120,'vine',142], [122,'rock'],
  ] },
];
