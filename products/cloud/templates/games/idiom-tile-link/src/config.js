export const RULES = Object.freeze({
  hints: 3,
  points: 100,
  comboBonus: 25,
  hintPenalty: 25,
  timedMistake: 3,
  errorHold: 0.38,
  maxDelta: 0.05,
});

export const PALETTE = {
  ink: '#263226',
  moss: '#182c24',
  deep: '#0f201a',
  gold: '#eebc66',
  cream: '#fff3d8',
  wood: ['#fff2cc', '#edc98b', '#d79a50', '#85532d'],
  jade: ['#ebffda', '#b7d6a0', '#83ac75', '#375d44'],
  rose: ['#ffe9d0', '#e3a289', '#c7775e', '#803f39'],
};

const stage = (name, seal, seconds, seed, words) => ({
  name, seal, seconds, seed, idioms: words.split(' '),
});

export const STAGES = [
  stage('First Bloom', '春', 45, 9, '春暖花开 鸟语花香'),
  stage('Still Water', '水', 45, 23, '水落石出 水到渠成'),
  stage('Ink & Brush', '笔', 57, 37, '画龙点睛 妙笔生花 胸有成竹'),
  stage('Wild Things', '兽', 58, 51, '守株待兔 叶公好龙 狐假虎威'),
  stage('Wind & Cloud', '云', 68, 73, '风和日丽 风起云涌 万里无云 雨过天晴'),
  stage('Animal Trails', '马', 69, 89, '走马观花 马到成功 一马当先 龙马精神'),
  stage('A Way Forward', '行', 77, 113, '持之以恒 半途而废 脚踏实地 坚持不懈 循序渐进'),
  stage('Garden in Color', '色', 76, 143, '五彩缤纷 万紫千红 青山绿水 姹紫嫣红 桃红柳绿'),
  stage('Mountain Echoes', '山', 88, 179, '高山流水 山清水秀 青山绿水 山高水长 山穷水尽 水滴石穿'),
  stage('Master Gardener', '字', 82, 211, '画龙点睛 画蛇添足 画地为牢 龙飞凤舞 龙凤呈祥 龙腾虎跃'),
];

export const SHOWCASE = [
  { char: '画', x: 0, y: 0, angle: -0.10 }, { char: '龙', x: 1, y: 0, angle: 0.06 },
  { char: '点', x: 2, y: 0, angle: -0.04 }, { char: '睛', x: 3, y: 0, angle: 0.10 },
  { char: '开', x: 0, y: 1, angle: 0.08 }, { char: '春', x: 1, y: 1, angle: -0.11 },
  { char: '花', x: 2, y: 1, angle: 0.09 }, { char: '暖', x: 3, y: 1, angle: -0.08 },
];
