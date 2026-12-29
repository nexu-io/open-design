export const RULES = {
  columns: 4,
  maxFrame: 0.05,
  wrongSeconds: 3,
  hintCost: 30,
  hintDuration: 1.55,
  tileScore: 100,
  comboStep: 20,
  comboCap: 5,
  secondScore: 10,
  tierNames: ['初笺', '雅集', '飞花'],
};

export const INK = {
  night: '#192e32',
  gold: '#edcb8a',
  red: '#c25647',
};

// Each clue is the adjacent line. "First" places the missing line above it.
export const STAGES = [
  { keyword: '花', author: '孟浩然', era: '唐', poem: '春晓', line: '花落知多少', clue: '夜来风雨声', decoys: '开深处', time: 40, hints: 3, tier: 0 },
  { keyword: '月', author: '李白', era: '唐', poem: '静夜思', line: '举头望明月', clue: '低头思故乡', first: true, decoys: '山白看星', time: 36, hints: 3, tier: 0 },
  { keyword: '春', author: '白居易', era: '唐', poem: '赋得古原草送别', line: '春风吹又生', clue: '野火烧不尽', decoys: '草新去再长', time: 33, hints: 2, tier: 0 },
  { keyword: '风', author: '志南', era: '宋', poem: '绝句', line: '吹面不寒杨柳风', clue: '沾衣欲湿杏花雨', decoys: '拂衣暖青枝', time: 38, hints: 2, tier: 1 },
  { keyword: '雨', author: '张志和', era: '唐', poem: '渔歌子', line: '斜风细雨不须归', clue: '青箬笠，绿蓑衣', decoys: '轻微暮还回', time: 34, hints: 2, tier: 1 },
  { keyword: '山', author: '李白', era: '唐', poem: '望天门山', line: '两岸青山相对出', clue: '孤帆一片日边来', first: true, decoys: '江连开远迎碧', time: 31, hints: 2, tier: 1 },
  { keyword: '水', author: '杨万里', era: '宋', poem: '小池', line: '树阴照水爱晴柔', clue: '泉眼无声惜细流', decoys: '影映清惜新暖明', time: 28, hints: 2, tier: 1 },
  { keyword: '秋', author: '刘禹锡', era: '唐', poem: '秋词', line: '自古逢秋悲寂寥', clue: '我言秋日胜春朝', first: true, decoys: '昔遇愁空清寒独思', time: 27, hints: 1, tier: 2 },
  { keyword: '雪', author: '高适', era: '唐', poem: '别董大', line: '北风吹雁雪纷纷', clue: '千里黄云白日曛', decoys: '寒飞漫万过起朔落纷', time: 25, hints: 1, tier: 2 },
  { keyword: '江', author: '张若虚', era: '唐', poem: '春江花月夜', line: '春江潮水连海平', clue: '海上明月共潮生', first: true, decoys: '长天波流涨接空阔静', time: 23, hints: 1, tier: 2 },
];
