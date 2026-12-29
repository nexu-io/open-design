export const DESIGN_WIDTH = 390;
export const RULES = Object.freeze({
  maxFrame: 0.05,
  maxMistakes: 3,
  hitScore: 100,
  comboBonus: 35,
  perfectBonus: 150,
  secondBonus: 5,
});

export const PALETTE = Object.freeze({
  forest: '#122c26',
  cream: '#fff1d6',
  mint: '#c4e5af',
  coral: '#ffa278',
  redInk: '#a74034',
  paper: '#fff3d9',
  paperShade: '#e8cfa3',
  ink: '#243d32',
});

// Square brackets mark one printed character and its replacement: [错>正].
export const STAGES = [
  { title: '搬书通知', kind: '校园公告', seconds: 65, passage: '图书馆今天搬家，请同学们保[池>持]安静。书可以借走，书架请留步。' },
  { title: '周末甜品铺', kind: '街头招牌', seconds: 64, passage: '本店周末[供>恭]候各位。今日特供草[霉>莓]蛋糕，卖完就只剩老板的笑容。' },
  { title: '猫咪合租记', kind: '生活随笔', seconds: 63, passage: '我家猫在沙发上霸[据>踞]一角，还经常[检>捡]走我的袜子。室友说这是房租，我只好缴[捺>纳]两双。' },
  { title: '迟到说明', kind: '学生作文', seconds: 62, passage: '为了避[勉>免]迟到，我特意提前出门。谁知拐角的煎饼[谭>摊]太香，等我赶到教室，连道[欠>歉]的话都凉了。' },
  { title: '出门备忘', kind: '冰箱便条', seconds: 61, passage: '记得带雨伞，订[月>阅]的杂志在门口。出门前把电饭[堡>煲]拔掉，别把钥匙落在窗[苔>台]上的花盆里。等你回来，咱们再商[梁>量]晚餐。' },
  { title: '奇妙展览', kind: '馆内须知', seconds: 59, passage: '展品均可拍照，请勿触[馍>摸]。馆内设有休[西>息]区，可到服务台领[娶>取]导览图。恐龙骨架旁禁止追[竹>逐]，它会紧张。' },
  { title: '关于上班', kind: '专栏随笔', seconds: 57, passage: '闹钟响起，我[尤>犹]豫了三秒才起床。车厢里人人沉[没>默]，只有报站声格外清[处>楚]。到了公司，我还得假装自己精力充[配>沛]。' },
  { title: '雨天运动会', kind: '校报快讯', seconds: 55, passage: '裁[盼>判]宣布接力赛照常举行，操场边却积起一[摊>滩]水。选手一边冲[次>刺]，一边躲避水[吭>坑]。冠军谦[需>虚]地说，今天全靠防滑鞋。' },
  { title: '剧院开场前', kind: '后台手记', seconds: 52, passage: '幕布缓缓拉开，道具师却因疏[呼>忽]摆错了椅子。演员镇[订>定]地绕开障[爱>碍]物，临时编了一段独[柏>白]。台下掌声雷动，只有导演听出那句是现[遍>编]的。' },
  { title: '截稿前一刻', kind: '编辑部终审', seconds: 50, passage: '凌晨一点，编辑逐字审[越>阅]稿件。作者说伏笔埋得极[庙>妙]，校对员却发现结[橘>局]还有疏[露>漏]。印刷师傅催了三[便>遍]，谁也不敢擅[字>自]按下发送键。' },
];

export const MODES = {
  timed: { title: '限时挑战', timed: true },
  relaxed: { title: '自由练习', timed: false },
};

export function parsePassage(passage) {
  const letters = [];
  for (const match of passage.matchAll(/\[([^\[\]>])>([^\[\]>])\]|([^\[\]>])/gu)) {
    letters.push({ printed: match[1] ?? match[3], correction: match[2] ?? null });
  }
  return letters;
}
