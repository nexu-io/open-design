export const ART_WIDTH = 420;
export const ART_HEIGHT = 226;
export const RULES = { missCost: 4, hintCost: 8, hintDuration: 2.4, comboWindow: 4, maxHints: 2 };
export const PALETTE = { ink: '#20253b', paper: '#fff4df', bright: '#dcfa96', coral: '#ffa892' };

// Props are [kind, x, y, size, original color, alternate color].
const mint = '#a9e3b8', amber = '#ffd477', rose = '#f58c9d', cream = '#fff2c7', aqua = '#72d9db', violet = '#ae9ff0';
export const LEVELS = [
  {
    name: 'Counter Service', art: 'cafe', sky: ['#f5c6ad', '#fff0c1'], floor: ['#df8b74', '#a95162'], accent: '#188c85',
    props: [['star',38,38,17,amber,rose],['sign',116,49,26,cream,mint],['clock',353,48,20,aqua,rose],['plant',42,135,26,mint,rose],['mug',106,153,24,cream,aqua],['bun',309,156,23,amber,rose],['bottle',375,142,25,violet,amber],['bow',221,101,15,rose,aqua],['heart',191,187,13,amber,mint],['note',311,86,15,cream,violet]],
    edits: ['034','125','067','248','356','079','146','258','389','0137']
  },
  {
    name: 'Moon Motel', art: 'moon', sky: ['#353967','#827ab2'], floor: ['#d49d9d','#856b9d'], accent: '#78b9c7',
    props: [['star',37,41,16,cream,amber],['planet',348,48,27,rose,aqua],['flag',120,74,24,amber,rose],['rock',40,173,25,violet,cream],['plant',109,161,21,aqua,rose],['robot',315,155,24,amber,aqua],['bottle',372,173,16,aqua,amber],['heart',211,104,13,rose,cream],['rock',248,183,16,cream,rose],['star',290,33,12,amber,mint]],
    edits: ['026','137','048','259','346','157','368','479','058','1289']
  },
  {
    name: 'Frog Weather', art: 'pond', sky: ['#85bd9e','#e7efb0'], floor: ['#7bd0b3','#358b8b'], accent: '#5bb487',
    props: [['cloud',62,43,24,cream,rose],['star',340,40,17,amber,cream],['plant',46,141,30,mint,amber],['mushroom',107,155,25,rose,cream],['duck',342,156,26,amber,mint],['fly',280,94,17,aqua,violet],['bow',218,106,13,rose,amber],['flower',379,78,22,cream,rose],['leaf',152,181,20,mint,aqua],['leaf',286,180,17,amber,mint]],
    edits: ['024','135','267','048','158','237','346','159','067']
  },
  {
    name: 'After Hours', art: 'library', sky: ['#774d72','#d18e84'], floor: ['#d29479','#8c4e68'], accent: '#e6ac80',
    props: [['clock',51,40,22,amber,mint],['star',358,36,20,cream,aqua],['books',57,109,24,violet,aqua],['plant',360,112,24,mint,amber],['mug',112,164,22,rose,cream],['books',331,168,27,amber,rose],['note',219,148,24,cream,mint],['bow',217,103,15,amber,rose],['bottle',63,168,23,aqua,violet],['heart',287,180,13,rose,cream]],
    edits: ['0357','1246','2569','0478','1368','0589','2467','1359','0268']
  },
  {
    name: 'Abominable Slopes', art: 'ski', sky: ['#779ecf','#e8e4ef'], floor: ['#ebebeb','#9eaed7'], accent: '#9fa9e3',
    props: [['sun',47,38,23,amber,rose],['cloud',350,42,23,cream,mint],['flag',109,94,24,rose,amber],['plant',46,150,27,mint,aqua],['mug',325,151,24,rose,amber],['bow',216,119,15,rose,violet],['rock',367,177,19,violet,cream],['star',286,60,14,cream,amber],['duck',117,173,23,amber,aqua],['sign',366,100,23,cream,mint]],
    edits: ['0236','1457','2568','0379','0468','1579','2359','1269','0347']
  },
  {
    name: 'Little Green Lies', art: 'garden', sky: ['#8bba9d','#e0ebad'], floor: ['#bad282','#61906b'], accent: '#448777',
    props: [['sun',59,45,22,amber,cream],['fly',347,43,18,rose,violet],['flower',44,109,28,rose,amber],['mushroom',89,167,26,rose,aqua],['plant',359,155,30,mint,amber],['flower',301,151,23,cream,rose],['bow',211,117,17,violet,rose],['flag',359,87,20,amber,cream],['rock',271,182,19,aqua,violet],['heart',136,80,13,rose,amber]],
    edits: ['01268','13457','02479','12689','03458','23567','01467','23589','04569']
  },
  {
    name: 'Deep Delivery', art: 'reef', sky: ['#29587e','#65bdba'], floor: ['#d7b991','#a17da0'], accent: '#8adac3',
    props: [['jelly',55,49,24,rose,aqua],['fish',354,47,26,amber,violet],['plant',50,143,32,aqua,mint],['rock',111,174,26,violet,cream],['jelly',351,111,24,aqua,rose],['bottle',373,167,23,cream,amber],['heart',193,110,15,rose,amber],['fish',278,53,18,mint,amber],['star',285,176,20,rose,cream],['flower',327,164,20,amber,aqua]],
    edits: ['01458','02369','12467','03578','24689','01579','23458','13679','02456']
  },
  {
    name: 'Absolutely Haunted', art: 'attic', sky: ['#414065','#937697'], floor: ['#b88078','#6c4868'], accent: '#7c9ba4',
    props: [['moon',43,44,22,cream,amber],['star',354,39,16,mint,cream],['clock',106,85,23,violet,rose],['bottle',63,157,26,mint,aqua],['books',117,175,22,rose,amber],['plant',364,153,27,violet,rose],['bow',219,116,17,rose,amber],['mushroom',307,155,22,amber,rose],['heart',328,98,16,aqua,mint],['note',251,178,19,cream,violet]],
    edits: ['012578','134569','023678','124589','034679','012468','135789','024567','123689']
  },
  {
    name: 'Very Serious Circus', art: 'circus', sky: ['#d68c9f','#f9d6a4'], floor: ['#e5b17a','#b36b88'], accent: '#bf516d',
    props: [['star',44,43,20,amber,cream],['flag',365,50,22,aqua,amber],['balloon',85,89,25,rose,amber],['bun',57,160,22,cream,rose],['drum',119,161,24,amber,aqua],['balloon',344,110,29,violet,aqua],['bow',218,120,17,aqua,rose],['star',297,76,17,cream,mint],['drum',365,165,23,rose,amber],['heart',268,174,14,rose,violet]],
    edits: ['012458','134679','024569','123578','013689','024678','125789','034589','123467']
  },
  {
    name: 'Press Any Sandwich', art: 'arcade', sky: ['#40406a','#8e67a1'], floor: ['#8b72ac','#4d456f'], accent: '#59d3bd',
    props: [['planet',57,46,24,rose,aqua],['star',355,39,17,amber,violet],['robot',58,136,25,mint,amber],['mug',117,163,24,rose,cream],['heart',214,98,17,rose,aqua],['bun',315,163,23,amber,rose],['bottle',367,153,23,cream,mint],['flag',366,82,18,aqua,violet],['star',132,62,17,cream,mint],['rock',266,182,16,violet,rose]],
    edits: ['0124568','0234579','1235678','0134689','0123479','0245679','1345689','0125678','1234789']
  }
];

let number = 0;
export const PUZZLES = LEVELS.flatMap((chapter, stage) => chapter.edits.map((edit, index) => ({
  chapter, stage, index, number: ++number,
  time: Math.max(39, 69 - stage * 2 - Math.floor(index / 2) * 2),
  spots: Array.from(edit, (digit, order) => {
    const id = Number(digit);
    const [, x, y, size] = chapter.props[id];
    return { id, x, y, radius: Math.max(12, size * .68), change: (id + index + order) % 4 };
  })
})));
