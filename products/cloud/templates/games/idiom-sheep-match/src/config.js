export const BOARD = {
  width: 390, height: 844, tileWidth: 53, tileHeight: 57,
  left: 43, top: 302, column: 30.4, row: 41, trayY: 682, slot: 44,
};

export const RULES = { capacity: 7, undos: 2, hints: 2, points: 100, maxCombo: 5 };

export const PALETTE = {
  ink: '#173e35', muted: '#476951', cream: '#fff8db', paper: '#fffdf0',
  jade: '#267c61', darkJade: '#144e40', gold: '#ffd36c', amber: '#bc6b35',
  brick: '#9d4a40', blocked: ['#e0deb0', '#c2c795', '#9faf7f'],
  edge: ['#9a7935', '#7d803f', '#667345', '#526943'],
};

const idioms = [
  ['一心一意', 'Give it your whole heart'], ['画龙点睛', 'Add the finishing touch'],
  ['守株待兔', 'Wait for luck to do the work'], ['井底之蛙', 'See only a tiny part of the world'],
  ['千山万水', 'Cross mountains and rivers'], ['鸟语花香', 'Birdsong and the scent of flowers'],
  ['亡羊补牢', 'Mend the fold after losing a sheep'], ['画蛇添足', 'Spoil a thing by adding too much'],
  ['四海为家', 'Make the whole world your home'], ['水落石出', 'The truth comes to light'],
  ['对牛弹琴', 'Play music to an unreceptive audience'], ['雨过天晴', 'Clear skies after the rain'],
  ['一鸣惊人', 'A first cry that astonishes all'], ['破釜沉舟', 'Commit with no way back'],
  ['杯弓蛇影', 'Mistake a shadow for danger'], ['拔苗助长', 'Rush growth and cause harm'],
  ['锦上添花', 'Add beauty to something beautiful'], ['柳暗花明', 'Find hope after a difficult stretch'],
  ['心想事成', 'May your wishes come true'], ['风和日丽', 'A gentle breeze and lovely sunshine'],
  ['海阔天空', 'Wide seas and open skies'], ['卧虎藏龙', 'Hidden and remarkable talent'],
  ['叶公好龙', 'Claim to love what you actually fear'], ['马到成功', 'Find success from the outset'],
  ['雪中送炭', 'Give help when it matters most'], ['青出于蓝', 'The student surpasses the teacher'],
  ['一举两得', 'Achieve two things with one action'], ['日新月异', 'Change with each passing day'],
  ['春华秋实', 'Spring blossoms and autumn fruit'], ['高山流水', 'Music understood by a true friend'],
];

function stage(name, chinese, words, layers, seed) {
  return { name, chinese, words: words.map(index => ({ text: idioms[index][0], meaning: idioms[index][1] })), layers, seed };
}

// Each row is [y, x, x, …]. Layers are authored from the meadow up.
export const STAGES = [
  stage('First Bloom', '初见', [0, 1, 2], [
    [[2, 1, 3, 5, 7, 9], [4, 1, 3, 5, 7, 9]], [[3, 4, 6]],
  ], 26),
  stage('Rabbit Run', '逐兔', [2, 3, 4, 5], [
    [[1, 1, 3, 5, 7, 9], [3, 1, 3, 5, 7, 9], [5, 3, 5, 7]],
    [[2, 2, 8], [4, 5]],
  ], 64),
  stage('Mended Gate', '补牢', [6, 7, 8, 9, 11], [
    [[1, 2, 4, 6, 8], [3, 1, 3, 5, 7, 9], [5, 1, 3, 5, 7, 9]],
    [[2, 3, 7], [4, 2, 8]], [[3, 4, 6]],
  ], 508),
  stage('Bamboo Echo', '竹音', [10, 11, 12, 13, 14, 17], [
    [[0, 2, 4, 6, 8], [2, 1, 3, 5, 7, 9], [4, 1, 3, 5, 7, 9], [6, 2, 4, 6, 8]],
    [[1, 3, 7], [3, 2, 8], [5, 3, 7]],
  ], 932),
  stage('River Stones', '流水', [4, 15, 16, 17, 18, 29], [
    [[0, 3, 5, 7], [2, 1, 3, 5, 7, 9], [4, 0, 2, 4, 6, 8, 10], [6, 2, 4, 6, 8]],
    [[1, 4, 6], [3, 2, 8], [5, 5]], [[2, 5]],
  ], 137),
  stage('Open Sky', '晴空', [1, 3, 19, 20, 21, 22, 9], [
    [[0, 2, 4, 6, 8], [2, 1, 3, 5, 7, 9], [4, 0, 2, 4, 6, 8, 10], [6, 1, 3, 5, 7, 9]],
    [[1, 3, 5, 7], [3, 2, 8], [5, 3, 7]], [[2, 5]],
  ], 260),
  stage('Crane Ridge', '飞鹤', [6, 12, 19, 22, 23, 24, 25, 26], [
    [[0, 2, 4, 6, 8], [2, 0, 2, 4, 6, 8, 10], [4, 1, 3, 5, 7, 9], [6, 2, 4, 6, 8]],
    [[1, 1, 3, 5, 7, 9], [3, 2, 4, 6, 8], [5, 5]], [[2, 3, 7], [4, 5]],
  ], 391),
  stage('Jade Bridge', '玉桥', [2, 5, 8, 14, 16, 20, 27, 28], [
    [[0, 3, 5, 7], [2, 1, 3, 5, 7, 9], [4, 0, 2, 4, 6, 8, 10], [6, 1, 3, 5, 7, 9]],
    [[1, 2, 4, 6, 8], [3, 3, 5, 7], [5, 2, 4, 6, 8]], [[2, 4, 6]],
  ], 816),
  stage('Cloud Garden', '云庭', [0, 7, 9, 11, 13, 16, 18, 21, 25], [
    [[0, 2, 4, 6, 8], [2, 0, 2, 4, 6, 8, 10], [4, 0, 2, 4, 6, 8, 10], [6, 1, 3, 5, 7, 9]],
    [[1, 1, 3, 5, 7, 9], [3, 2, 4, 6, 8], [5, 3, 7]],
    [[2, 3, 7], [4, 5]], [[3, 5]],
  ], 549),
  stage('Golden Summit', '金顶', [3, 4, 6, 10, 15, 17, 20, 23, 28, 29], [
    [[0, 2, 4, 6, 8], [2, 0, 2, 4, 6, 8, 10], [4, 0, 2, 4, 6, 8, 10], [6, 2, 4, 6, 8]],
    [[1, 2, 4, 6, 8], [3, 1, 3, 5, 7, 9], [5, 2, 4, 6, 8]],
    [[2, 3, 5, 7], [4, 4, 6]], [[3, 4, 6]],
  ], 180),
];

export function trayX(index) {
  return BOARD.width / 2 + (index - (RULES.capacity - 1) / 2) * BOARD.slot;
}
