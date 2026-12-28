export const FIELD = { width: 390, height: 693.333 };
export const BOARD = { x: 23, y: 268, w: 344, h: 273 };
export const FONT = 'system-ui, "PingFang SC", "Microsoft YaHei", sans-serif';
export const SERIF = '"Songti SC", "Noto Serif CJK SC", "SimSun", serif';
export const RULES = { lives: 3, points: 100, comboBonus: 25, hintCost: 40, maxDelta: 0.05 };
export const INK = {
  deep: '#081e1b', jade: '#174c40', mint: '#b9e4c9', gold: '#f4cf8a',
  paper: '#f2dfaf', darkPaper: '#c99f64', darkInk: '#193a32',
  cinnabar: '#ae4531', coral: '#ff9079',
};

const tile = (id, glyph, label, x, y) => ({ id, glyph, label, x, y });
const zone = (id, label, x, y, w, h, path, priority = 0) => ({ id, label, x, y, w, h, path, priority });
const prop = (id, label, x, y) => ({ id, label, x, y, w: 60, h: 60 });
const tiles = (entries) => entries.map(([id, glyph, label], index) =>
  tile(id, glyph, label, 67 + (index % 3) * 105, 76 + Math.floor(index / 3) * 121));

export const LEVELS = [
  {
    title: '日月同框', type: 'tiles', category: '拆字',
    prompt: '「明」里藏着哪两个字？', instruction: '点出两个组成「明」的字。',
    items: tiles([['sun', '日'], ['eye', '目'], ['field', '田'], ['mouth', '口'], ['moon', '月'], ['white', '白']]),
    answer: ['sun', 'moon'], hints: { sun: '白天照亮天空的是「日」。', moon: '夜晚照亮天空的是「月」。' },
    reveal: '日 + 月 = 明。白天有日，夜晚有月。',
  },
  {
    title: '太字去一点', type: 'strokes', category: '笔画',
    prompt: '「太」少一笔，就成了「大」。', instruction: '直接点掉多出来的那一笔。',
    items: [
      zone('bar', '横', 172, 96, 210, 36, 'M75 89 Q162 90 259 81 L273 100 Q167 109 73 107Z'),
      zone('left', '撇', 139, 151, 67, 146, 'M161 40 L185 39 Q177 174 78 216 L69 199 Q148 152 161 40Z'),
      zone('right', '捺', 225, 168, 84, 112, 'M169 105 Q211 166 282 197 L274 219 Q211 193 160 119Z'),
      zone('dot', '点', 170, 201, 53, 66, 'M146 173 Q178 181 197 211 L175 222 Q158 194 140 186Z', 2),
    ],
    answer: ['dot'], hints: { dot: '看看两条斜笔之间的小点。' }, reveal: '「太」去掉中间那一点，就成了「大」。',
  },
  {
    title: '树下歇会儿', type: 'tiles', category: '组字',
    prompt: '一个人靠着树，猜一个字。', instruction: '按「人、树」的顺序点出两个部件。',
    items: tiles([['wood', '木'], ['book', '本'], ['person', '亻', '单人旁'], ['grain', '禾'], ['walk', '彳', '双人旁'], ['big', '大']]),
    answer: ['person', 'wood'], ordered: true, hints: { person: '「人」放到字左边，常写成「亻」。', wood: '一棵树可以写成「木」。' },
    reveal: '亻 + 木 = 休。人靠着树歇一歇。',
  },
  {
    title: '门后有话', type: 'tiles', category: '组字',
    prompt: '敲了门还没开，怎么「问」？', instruction: '选一个部件，放到「门」里面。',
    items: tiles([['日', '日'], ['耳', '耳'], ['口', '口'], ['目', '目'], ['心', '心'], ['舌', '舌']]),
    answer: ['口'], hints: { 口: '要开口说话，用的是「口」。' }, reveal: '门里放个「口」，就是「问」。',
  },
  {
    title: '树根那一笔', type: 'strokes', category: '笔画',
    prompt: '从「本」拿走一笔，变回「木」。', instruction: '找出标记树根的那一笔。',
    items: [
      zone('top', '长横', 171, 93, 212, 36, 'M68 86 L268 83 L277 101 L67 104Z'),
      zone('stem', '竖', 172, 131, 37, 211, 'M161 34 L186 40 L180 230 L157 229Z'),
      zone('left', '撇', 105, 160, 88, 101, 'M158 100 L175 111 Q127 172 70 200 L62 185 Q108 151 158 100Z'),
      zone('right', '捺', 238, 161, 92, 100, 'M182 103 Q215 150 285 178 L278 202 Q222 183 172 115Z'),
      zone('root', '根部短横', 170, 174, 110, 30, 'M123 168 L215 164 L221 183 L121 186Z', 2),
    ],
    answer: ['root'], hints: { root: '「木」的下半截多出了一条短横。' },
    reveal: '短横标出树根。「本」去掉它，就还原成了「木」。',
  },
  {
    title: '池边的露水', type: 'scene', category: '看图', theme: 'rain',
    prompt: '「露」的上半截和下半截在哪？', instruction: '先找一种天气，再找一处能走的地方。',
    items: [prop('rain', '雨云', 91, 61), prop('heron', '白鹭', 263, 108), prop('path', '石板路', 263, 214),
      prop('lotus', '荷花', 93, 190), prop('fish', '鱼', 167, 224)],
    answer: ['rain', 'path'], ordered: true, hints: { rain: '左上角，云底下正落着水滴。', path: '右下角，岸边铺了几块石板。' },
    reveal: '雨 + 路 = 露。图里还有只白鹭，「鹭」也读 lù。',
  },
  {
    title: '谐音送好彩', type: 'scene', category: '谐音', theme: 'dusk',
    prompt: '把「一路连科」藏进一幅画。',
    items: [prop('deer', '鹿', 104, 126), prop('moon', '月亮', 257, 57), prop('heron', '白鹭', 241, 127),
      prop('lotus', '莲花', 243, 212), prop('fish', '鱼', 105, 221)],
    answer: ['deer', 'lotus'], ordered: true,
    hints: { deer: '留意左岸头上长角的四脚动物。', lotus: '右下角水面上浮着一朵粉花。' },
    reveal: '鹿同「路」，莲同「连」。鹿与莲花，也是传统的吉祥图案。',
    instruction: '先找四脚动物，再找水生植物。它们和「路、连」同音。',
  },
  {
    title: '大王去一横', type: 'strokes', category: '笔画',
    prompt: '「王」怎么变成「工」？', instruction: '选中要去掉的那一横。',
    items: [
      zone('top', '上横', 172, 64, 184, 41, 'M78 54 L256 49 L268 72 L76 78Z', 1),
      zone('stem', '竖', 172, 135, 38, 154, 'M160 60 L183 59 L185 209 L158 211Z'),
      zone('middle', '中横', 172, 130, 153, 41, 'M98 120 L245 115 L252 138 L96 145Z', 1),
      zone('bottom', '下横', 172, 211, 221, 43, 'M62 200 L276 194 L288 217 L61 224Z', 1),
    ],
    answer: ['middle'], hints: { middle: '「工」只留最上、最下两横。' }, reveal: '保留两端，拿掉中间的横笔，「王」就变成了「工」。',
  },
  {
    title: '一片森林', type: 'tiles', category: '连锁',
    prompt: '树越点越少，最后只剩一棵。', instruction: '按顺序点出由三棵、两棵、一棵树组成的字。',
    items: tiles([['forest', '森'], ['pair', '林'], ['grain', '禾'], ['wood', '木'], ['break', '休'], ['root', '本']]),
    answer: ['forest', 'pair', 'wood'], ordered: true,
    hints: { forest: '上面一棵，下面两棵。', pair: '两棵并排站。', wood: '孤零零的一棵树。' },
    reveal: '三木为「森」，两木为「林」，一木就是「木」。',
  },
  {
    title: '晴湖听笛', type: 'scene', category: '终章', theme: 'clear',
    prompt: '「晴」「清」「笛」，各藏了什么？', instruction: '顺着三个字，先找天上的，再找水中的，最后找竹做的。',
    items: [prop('sun', '太阳', 92, 65), prop('cloud', '白云', 247, 65), prop('deer', '鹿', 260, 135),
      prop('lotus', '莲花', 81, 159), prop('water', '水波', 118, 222), prop('flute', '竹笛', 252, 220)],
    answer: ['sun', 'water', 'flute'], ordered: true,
    hints: { sun: '「晴」左边是日，抬头找太阳。', water: '「清」左边是三点水，看看湖面。', flute: '看右下角，那截竹管上有几个孔。' },
    reveal: '有日是「晴」，有水是「清」，竹头底下的「由」吹成了「笛」。',
  },
];
