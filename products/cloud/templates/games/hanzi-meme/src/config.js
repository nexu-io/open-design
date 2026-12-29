export const VIEW = { width: 450, height: 800 };
export const RULES = { attempts: 5, maxDt: 0.04, baseScore: 100, chainBonus: 25, hintCost: 25 };
export const PALETTE = {
  ink: '#142a25', pine: '#203f34', jade: '#44735c', mist: '#91ac88',
  paper: '#f8eacb', parchment: '#dfbf8a', gold: '#e9bb72', copper: '#a66d3f',
  cream: '#fff1d2', cinnabar: '#a74836', ember: '#eb906c',
};

const tile = (id, glyph, label, art) => ({ id, glyph, label, art });
const slot = (tileId, label) => ({ tileId, label });
const choose = (prompt, answer, tiles) => ({ type: 'choose', prompt, answer, tiles });
const place = (prompt, answer, slots, tiles, base = '') => ({ type: 'place', prompt, answer, slots, tiles, base });
const level = (title, chapter, clue, hint, reveal, rounds) => ({ title, chapter, clue, hint, reveal, rounds });

export const LEVELS = [
  level('树下有客', '竹径', '走累的人靠着树歇脚。哪个字把这一幕画了出来？', '找一个左边有人、右边有木的字。', '亻倚着木，就是「休」。', [
    choose('点选一个字', 'rest', [tile('body', '体', '身体'), tile('rest', '休', '休息'), tile('forest', '林', '树林'), tile('seed', '禾', '禾苗')]),
  ]),
  level('借两盏灯', '月台', '一盏照白昼，一盏照长夜。把它们请到同一张纸上。', '左边放日，右边放月。', '日月同框，天就「明」了。', [
    place('拖入字格，或按顺序点选', '明', [slot('sun', '左'), slot('moon', '右')], [
      tile('eye', '目', '眼睛'), tile('moon', '月', '月亮'), tile('sun', '日', '太阳'), tile('fire', '火', '火光'),
    ]),
  ]),
  level('江流有声', '渡口', '水从左边来。右边那位念起来像「公」，却戴着一顶平帽。', '三点水在左，「工」在右。', '氵表水，工提示读音，合起来是「江」。', [
    place('循着字形与读音拼字', '江', [slot('water', '左'), slot('work', '右')], [
      tile('public', '公', '公正'), tile('water', '氵', '三点水'), tile('work', '工', '工整'), tile('soil', '土', '泥土'),
    ]),
  ]),
  level('有声无嘴', '山寺', '四件物件里，谁挂着不动，一敲却能让整座山听见？', '找挂在梁下、带钟钮的器物。', '钟没有嘴，挨一敲就开口。', [
    choose('从案上找出物件', 'bell', [
      tile('fan', '扇', '折扇', 'fan'), tile('bowl', '盏', '茶盏', 'bowl'), tile('lantern', '灯', '灯笼', 'lantern'), tile('bell', '钟', '铜钟', 'bell'),
    ]),
  ]),
  level('追根问底', '墨圃', '木还少了一笔。把一横添在树根处，就能找到事情的根源。', '把「一」拖到木字下面的根部，或点「一」再点根部。', '木的根部加一横，就是「本」。', [
    place('点选笔画，再选树上的落点', '本', [slot('', '树梢'), slot('', '树腰'), slot('stroke', '树根')], [
      tile('dot', '丶', '点'), tile('stroke', '一', '横'), tile('line', '丨', '竖'),
    ], '木'),
  ]),
  level('一箭中的', '箭亭', '左边是一支箭，右边是一张嘴。说话一针见血，这事你一定晓得。', '古人把箭叫作「矢」。口放在右边。', '矢加口是「知」，正是晓得的意思。', [
    place('认出古字，再合成新字', '知', [slot('arrow', '左'), slot('mouth', '右')], [
      tile('mouth', '口', '嘴'), tile('big', '大', '大小'), tile('arrow', '矢', '箭'), tile('day', '日', '太阳'),
    ]),
  ]),
  level('城门听风', '风廊', '一只耳朵走进城门。城外的故事，从此都能听见。', '「门」是外框，「耳」放中间。', '门里有耳，是「闻」。', [
    place('借城门作字框', '闻', [slot('ear', '门内')], [
      tile('eye', '目', '眼睛'), tile('heart', '心', '心'), tile('ear', '耳', '耳朵'), tile('mouth', '口', '嘴'),
    ], '门'),
  ]),
  level('只差一点', '茶馆', '掌柜说「这茶不苦，只有一点甜」。哪个字把“一点”收在了底下？', '找「大」字两腿之间的那一点。', '「大」底下添一点，变成了「太」。这一口可太甜了。', [
    choose('识破掌柜的文字梗', 'too', [
      tile('dog', '犬', '犬'), tile('sky', '天', '天'), tile('too', '太', '太'), tile('husband', '夫', '夫'),
    ]),
  ]),
  level('人多有戏', '戏台', '一个人来，第二个人跟，第三个人登台。这出戏要用两个字收场。', '先用两个人拼「从」，再摆成上面一人、下面两人。', '两人相随为「从」，三人齐聚成「众」。', [
    place('第一幕 · 两人相随', '从', [slot('first', '左'), slot('second', '右')], [
      tile('first', '人', '人'), tile('enter', '入', '入'), tile('second', '人', '人'),
    ]),
    place('第二幕 · 三人齐聚', '众', [slot('pair', '下'), slot('person', '上')], [
      tile('pair', '从', '两个人'), tile('wood', '木', '木'), tile('person', '人', '一个人'), tile('enter', '入', '入'),
    ]),
  ]),
  level('春信入墨', '春园', '先借日月点亮天，再让一撮草冒出头。画卷里藏着春天的第一封信。', '先拼「明」，第二幕把明放下方，草字头放上方。', '日月成「明」，草覆其上便是「萌」。春意终于破纸而出。', [
    place('第一幕 · 点亮春天', '明', [slot('sun', '左'), slot('moon', '右')], [
      tile('moon', '月', '月亮'), tile('white', '白', '白昼'), tile('sun', '日', '太阳'), tile('eye', '目', '眼睛'),
    ]),
    place('第二幕 · 春芽破纸', '萌', [slot('bright', '下'), slot('grass', '上')], [
      tile('bamboo', '⺮', '竹字头'), tile('bright', '明', '日月明'), tile('grass', '艹', '草字头'), tile('tree', '木', '树木'),
    ]),
  ]),
];

export function tileLayout(round) {
  const size = round.type === 'choose' ? 111 : 77;
  const gap = round.type === 'choose' ? 15 : 9;
  const columns = round.type === 'choose' ? 2 : round.tiles.length;
  const left = (VIEW.width - (size * columns + gap * (columns - 1))) / 2;
  return round.tiles.map((tileData, index) => ({
    ...tileData, x: left + (index % columns) * (size + gap),
    y: (round.type === 'choose' ? 367 : 590) + Math.floor(index / columns) * 117,
    w: size, h: round.type === 'choose' ? 101 : 84,
  }));
}

export function slotLayout(round) {
  const labels = round.slots ?? [];
  if (round.base === '木') {
    return labels.map((entry, index) => ({ ...entry, x: 189, y: 363 + index * 54, w: 72, h: 48 }));
  }
  if (labels[0]?.label === '下') {
    return labels.map((entry, index) => ({ ...entry, x: 183, y: 455 - index * 86, w: 84, h: 75 }));
  }
  return labels.map((entry, index) => ({
    ...entry, x: (VIEW.width - (labels.length * 96 - 12)) / 2 + index * 96,
    y: 411, w: 84, h: 84,
  }));
}
