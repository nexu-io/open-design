export const FIELD = { width: 390, height: 390 * 16 / 9, widthInset: 21, cameraLine: 280 };

export const PHYSICS = {
  gravity: 1510,
  hop: 657,
  spring: 872,
  fruit: 932,
  steer: 355,
  landingInset: 12,
  hitRadius: 15,
  maxFrame: 0.05,
};

export const PALETTES = {
  honey: ['#fff5c9', '#90def6', '#ffe799', '#fcb04c'],
  berry: ['#ffe4ee', '#98d9f7', '#ffa4c6', '#e8598a'],
  mint: ['#e9ffe2', '#84d8e8', '#b9ef98', '#44bd99'],
  violet: ['#f9e5ff', '#a4c4ff', '#e3b5ff', '#9761db'],
  sunset: ['#ffe0b2', '#ecadd4', '#ffbe9b', '#f67f70'],
};

// Each row is [center X, rise from previous ledge, type, width, travel, hazard side].
export const LEVELS = [
  { name: 'Custard Meadow', palette: 'honey', rows: [
    [260, 74], [150, 79, 'fruit'], [96, 76], [210, 84], [281, 76, 'spring'],
    [186, 88], [111, 76, 'berry'], [215, 89], [276, 79, 'fruit'], [193, 88, 'goal'],
  ] },
  { name: 'Berry Picnic', palette: 'berry', rows: [
    [118, 79, 'berry'], [224, 83], [295, 81, 'fruit'], [206, 93, 'berry'],
    [100, 82, 'spring'], [170, 87], [286, 93, 'berry', 91, 0, 1],
    [230, 89], [121, 91, 'fruit'], [212, 97, 'goal'],
  ] },
  { name: 'Mint Macaron', palette: 'mint', rows: [
    [262, 83, 'mint', 98, 18], [151, 88], [82, 80, 'fruit'], [168, 92, 'mint', 91, 25],
    [288, 91, 'spring'], [243, 96, 'mint', 93, 20, -1], [114, 89, 'mint'],
    [192, 90, 'fruit'], [295, 91, 'mint', 88, 20], [204, 99, 'goal'],
  ] },
  { name: 'Waffle Ridge', palette: 'honey', rows: [
    [115, 88], [222, 91, 'crumble', 89], [296, 84, 'fruit'], [202, 94, 'spring'],
    [100, 99, 'crumble', 88], [168, 91, 'berry', 88, 0, 1], [282, 88, 'crumble'],
    [206, 91, 'fruit'], [100, 96, 'mint', 85, 18], [198, 98, 'goal'],
  ] },
  { name: 'Sugarplum Drift', palette: 'violet', rows: [
    [277, 86, 'berry', 95, 24], [170, 93, 'spring'], [86, 96, 'mint'],
    [181, 92, 'fruit', 84, 15], [285, 96, 'crumble', 83], [247, 97, 'berry', 82, 25, -1],
    [131, 98, 'mint', 82, 23], [102, 90, 'spring'], [221, 94, 'fruit'], [290, 99, 'goal'],
  ] },
  { name: 'Peach Parfait', palette: 'sunset', rows: [
    [119, 88, 'fruit'], [209, 96, 'mint', 86, 22], [292, 99, 'crumble'],
    [185, 97, 'berry', 86, 20], [88, 95, 'spring'], [146, 97, 'mint', 84, 22, 1],
    [268, 99, 'fruit', 82], [293, 89, 'crumble', 78], [175, 99, 'berry', 88, 28, -1],
    [100, 96, 'spring'], [199, 103, 'goal'],
  ] },
  { name: 'Blueberry Clouds', palette: 'violet', rows: [
    [280, 90, 'berry', 89, 22], [177, 98, 'crumble', 83], [87, 95, 'spring'],
    [170, 99, 'berry', 77, 27], [279, 98, 'fruit', 78, 20], [231, 97, 'mint', 77, 18, -1],
    [124, 99, 'crumble', 78], [92, 92, 'fruit'], [209, 102, 'berry', 79, 25],
    [285, 96, 'spring'], [197, 105, 'goal'],
  ] },
  { name: 'Caramel Crown', palette: 'sunset', rows: [
    [115, 92, 'mint', 84, 22], [210, 97, 'crumble', 79], [296, 99, 'spring'],
    [215, 101, 'berry', 78, 24, -1], [106, 94, 'fruit', 77, 23], [147, 100, 'crumble', 75],
    [260, 101, 'mint', 78, 27], [296, 97, 'fruit', 76], [205, 101, 'berry', 76, 22, -1],
    [96, 102, 'spring', 82], [180, 103, 'crumble', 77], [278, 107, 'goal'],
  ] },
];

export const clamp = (value, min, max) => Math.max(min, Math.min(value, max));
