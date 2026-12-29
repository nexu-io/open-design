export const VIEW = { width: 390, height: 780 };
export const RULES = {
  lives: { story: 5, challenge: 3 },
  hints: 2,
  handSize: 8,
  maxFrameSeconds: 0.05,
  points: { letter: 100, streak: 25, word: 150, remainingLife: 80, hint: 150 },
};
export const PALETTE = {
  ink: '#281b17', mutedInk: '#6e4b35', ivory: '#fff0cf',
  gold: '#edbd72', goldDark: '#8d542f', brass: '#cb9857',
  red: '#b74739', jade: '#447463', mint: '#9cd5af', error: '#ff8d72',
};
export const LEVELS = [
  {
    title: '失印疑云', rank: '新任县令', witness: '门房',
    brief: '县印一夜失踪，门房说昨夜无人入内。',
    clue: '窗沿有新鲜泥点，鞋底却和门房的对不上。',
    confession: '门房承认，昨夜曾替送灯油的人开侧门。',
    verdict: '油桶底层藏着县印。追回官印，查办盗印人。',
    words: [['蛛丝马迹', 0, 0, 'h'], ['马到成功', 2, 0, 'v']],
    blanks: ['1,0', '3,0', '2,2'], decoys: '剑到尘案青',
  },
  {
    title: '飞檐窃银', rank: '新任县令', witness: '库吏',
    brief: '库门完好，封存的税银却在夜间不翼而飞。',
    clue: '檐下有绳索磨痕，房瓦间还卡着半片铜扣。',
    confession: '库吏认出铜扣属于修缮屋顶的工头。',
    verdict: '工头从天窗吊走税银。赃银在修缮棚内查获。',
    words: [['不翼而飞', 0, 0, 'h'], ['飞檐走壁', 3, 0, 'v'], ['铜墙铁壁', 0, 3, 'h']],
    blanks: ['1,0', '3,0', '3,1', '1,3', '2,3'], decoys: '沿铜臂羽回',
  },
  {
    title: '真假贡珠', rank: '县令', witness: '珠商',
    brief: '御贡珍珠沉入清水后，竟褪下了一层珠粉。',
    clue: '盒底编号被磨去，改号用的刻针仍在珠商案头。',
    confession: '学徒招认，真珠已被师父交给城南的牙人。',
    verdict: '按原账找回贡珠。珠商调包的证据已录入卷宗。',
    words: [['浑水摸鱼', 0, 0, 'v'], ['水落石出', 0, 1, 'h'], ['鱼目混珠', 0, 3, 'h']],
    blanks: ['0,1', '0,2', '0,3', '1,1', '2,3', '3,3'], decoys: '玉浑没洛渔光',
  },
  {
    title: '借名登科', rank: '县令', witness: '书生',
    brief: '新科榜首连自己的家乡都说不明白。',
    clue: '旧试卷和榜首手书的笔迹迥异。',
    confession: '书生的旧友出面作证，指出真正的答卷人。',
    verdict: '代考者与冒名者各负其责，原试卷重新核验。',
    words: [['投桃报李', 2, 0, 'v'], ['李代桃僵', 0, 1, 'h'], ['张冠李戴', 0, 3, 'h'], ['张口结舌', 0, 3, 'v']],
    blanks: ['2,1', '1,1', '2,2', '0,3', '2,3', '3,3', '0,5'], decoys: '带代报礼李弓',
  },
  {
    title: '草市暗账', rank: '州判', witness: '货郎',
    brief: '草市商户交足了租金，公账却连月亏空。',
    clue: '截获的账页多添一列，记着另一套收款数目。',
    confession: '货郎交出收条，指认私设账簿的管事。',
    verdict: '两本账逐笔对清，追回多收的市租并退还商户。',
    words: [['打草惊蛇', 0, 1, 'h'], ['画蛇添足', 3, 0, 'v'], ['足智多谋', 3, 3, 'h'], ['谋定后动', 6, 3, 'v']],
    blanks: ['3,0', '1,1', '3,1', '3,2', '3,3', '4,3', '6,3', '6,4'], decoys: '划足枝智某庭',
  },
  {
    title: '空仓藏契', rank: '州判', witness: '运粮人',
    brief: '赈粮账上满仓，启封时却只剩空袋。',
    clue: '旧仓地板下找到转运粮袋的私契。',
    confession: '运粮人供出签契人，供词与封仓日期吻合。',
    verdict: '赈粮物归公仓。私运契据随主犯一并交审。',
    words: [['明察暗访', 1, 0, 'h'], ['明枪暗箭', 1, 0, 'v'], ['暗箭伤人', 0, 3, 'h'], ['暗度陈仓', 0, 3, 'v'], ['人去楼空', 3, 3, 'v']],
    blanks: ['1,0', '3,0', '1,1', '0,3', '1,3', '3,3', '0,5', '3,5', '0,6'], decoys: '渡访力仓常闻',
  },
  {
    title: '东窗密令', rank: '通判', witness: '驿卒',
    brief: '驿站接到两道相反的军粮调拨令。',
    clue: '东窗下的碎蜡，与假公文封泥出自同一枚私印。',
    confession: '驿卒认出夜里送令的是负责押运的副手。',
    verdict: '伪令作废，按真令补发军粮。副手的私印随案封存。',
    words: [['声东击西', 0, 0, 'h'], ['东窗事发', 1, 0, 'v'], ['发号施令', 1, 3, 'h'], ['令行禁止', 4, 3, 'v'], ['适可而止', 1, 6, 'h']],
    blanks: ['0,0', '1,0', '1,1', '1,3', '3,3', '4,3', '4,5', '1,6', '4,6'], decoys: '忽发向西铃同',
  },
  {
    title: '海口逃商', rank: '通判', witness: '船户',
    brief: '三张船引写着同一船名，盐商却说从未出海。',
    clue: '潮汐簿显示，三张船引只有一张对应通航时辰。',
    confession: '船户当堂交出收据，盐商只得说出卸货地点。',
    verdict: '追回私盐，厘清船户与盐商各自的责任。',
    words: [['瞒天过海', 0, 0, 'h'], ['天罗地网', 1, 0, 'v'], ['网开一面', 1, 3, 'h'], ['开门见山', 2, 3, 'v'], ['面不改色', 4, 3, 'v']],
    blanks: ['0,0', '1,0', '3,0', '1,1', '1,3', '2,3', '4,3', '2,4', '4,5', '2,6'], decoys: '满罔见上闻免',
  },
  {
    title: '换梁风波', rank: '知州', witness: '工匠',
    brief: '新桥尚未通车，承重梁便现出一道旧裂缝。',
    clue: '梁上的墨线与城外一座拆掉的旧仓相符。',
    confession: '匠人承认，有人把新梁卖掉，再用旧梁顶替。',
    verdict: '先封桥换梁，再追缴私售木料的银钱。',
    words: [['空穴来风', 0, 0, 'v'], ['风吹草动', 0, 3, 'h'], ['动之以情', 3, 3, 'v'], ['情理之中', 1, 4, 'h'], ['中流砥柱', 4, 4, 'v'], ['偷梁换柱', 1, 7, 'h']],
    blanks: ['0,1', '0,3', '1,3', '3,3', '1,4', '3,4', '4,4', '4,6', '2,7', '4,7'], decoys: '底换洞栋破流水',
  },
  {
    title: '青天终审', rank: '府尹', witness: '书记官',
    brief: '一桩积压多年的旧案，出现了两份相反的证词。',
    clue: '比对押印和落款，假证词出自同一人之手。',
    confession: '书记官供出篡改案卷的上司，原卷也被取回。',
    verdict: '旧案昭雪，伪证查实。十卷案牍自此结清。',
    words: [['去伪存真', 0, 0, 'h'], ['真相大白', 3, 0, 'v'], ['无所遁形', 0, 2, 'v'], ['黑白分明', 2, 3, 'h'], ['黑白不分', 2, 3, 'v'], ['明察秋毫', 5, 3, 'v'], ['形影不离', 0, 5, 'h']],
    blanks: ['1,0', '3,0', '3,1', '0,2', '3,3', '5,3', '0,4', '2,4', '0,5', '2,5', '5,6'], decoys: '明豪察毫盾遁影秋',
  },
];

export function compile(level) {
  const cells = new Map();
  const words = level.words.map(([text, x, y, axis]) => ({
    text, axis,
    ids: [...text].map((glyph, index) => {
      const col = x + (axis === 'h' ? index : 0);
      const row = y + (axis === 'v' ? index : 0);
      const id = `${col},${row}`;
      const cell = cells.get(id);
      if (cell && cell.glyph !== glyph) throw new Error(`Conflicting character at ${id} in ${level.title}`);
      cells.set(id, { id, col, row, glyph, blank: level.blanks.includes(id), shared: Boolean(cell) });
      return id;
    }),
  }));
  return {
    ...level, words, cells,
    cols: 1 + Math.max(...Array.from(cells.values(), cell => cell.col)),
    rows: 1 + Math.max(...Array.from(cells.values(), cell => cell.row)),
  };
}

export function boardLayout(stage) {
  const step = Math.min(53, 318 / stage.cols, 252 / stage.rows);
  const diameter = step - 5;
  const x = (VIEW.width - stage.cols * step) / 2 + 2.5;
  const y = 352 - stage.rows * step / 2 + 2.5;
  return Array.from(stage.cells.values(), cell => ({
    ...cell, x: x + cell.col * step, y: y + cell.row * step, w: diameter, h: diameter,
  }));
}

export function handLayout(index) {
  return { x: 31 + (index % 4) * 84, y: 543 + Math.floor(index / 4) * 61, w: 76, h: 52 };
}
