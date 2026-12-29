export const WIDTH = 420;
export const HEIGHT = 746;
export const FIELD = { x: 14, y: 111, right: 406, bottom: 661 };
export const DROP = { x: 207, y: 551 };
export const PALETTE = {
  sky: '#253746', ink: '#101819', grit: '#273534', road: '#4c534c',
  teal: '#79ffe0', amber: '#ffcb77', danger: '#ff7f64', shield: '#7cc9ff',
  mythic: '#d7a1ff', pale: '#edf5e7',
};
export const PLAYER = { radius: 11, speed: 184, health: 100, armor: 25, armorCap: 65, medkit: 40 };
export const WEAPONS = [
  { name: 'Scout Rifle', tier: 'STANDARD', damage: 22, interval: .36, speed: 660, range: 226, color: PALETTE.teal },
  { name: 'Pulse Rifle', tier: 'RARE', damage: 34, interval: .29, speed: 760, range: 246, color: PALETTE.shield },
  { name: 'Blitz Carbine', tier: 'ELITE', damage: 44, interval: .24, speed: 880, range: 270, color: PALETTE.mythic },
];
export const LOOT = {
  pulse: { color: PALETTE.shield, name: 'PULSE RIFLE', weapon: 1 },
  blitz: { color: PALETTE.mythic, name: 'BLITZ CARBINE', weapon: 2 },
  armor: { color: PALETTE.amber, name: 'ARMOR +35' },
  med: { color: PALETTE.teal, name: 'MEDKIT +1' },
};

// Cover entries are [x, y, width, height, material]. Spawn entries are squad centers.
const depot = [[53,241,73,36,'cargo'],[230,210,92,45,'cargo'],[313,349,61,27,'cargo'],[66,412,61,37,'stone'],[180,339,55,25,'stone'],[245,484,70,32,'cargo'],[58,573,54,26,'stone']];
const crossing = [[46,203,63,51,'stone'],[306,190,60,62,'stone'],[113,320,47,69,'cargo'],[269,346,93,33,'cargo'],[66,495,72,25,'cargo'],[262,534,85,40,'stone']];
const stacks = [[75,192,97,37,'cargo'],[253,228,80,40,'cargo'],[57,338,64,36,'stone'],[171,295,38,47,'cargo'],[252,422,106,35,'cargo'],[77,488,80,36,'cargo'],[273,568,78,22,'stone']];
const quarry = [[53,232,73,56,'stone'],[268,185,72,40,'stone'],[282,300,91,48,'stone'],[116,378,55,30,'stone'],[238,464,66,45,'cargo'],[49,548,71,49,'stone']];
const relay = [[69,177,42,65,'cargo'],[215,193,76,39,'stone'],[314,270,66,36,'cargo'],[76,337,99,35,'cargo'],[214,385,52,48,'stone'],[292,502,75,41,'cargo'],[71,529,54,48,'stone']];

export const STAGES = [
  { name: 'Ember Depot', briefing: 'Raid the freight yard before the ring closes.', cover: depot, squads: [[178,191],[343,302]], count: 2, hold: 12, close: 52, end: [208,373,80], threat: 0, loot: [[179,493,'pulse'],[133,548,'med'],[287,448,'armor'],[105,316,'blitz']] },
  { name: 'Broken Crossing', briefing: 'Use the side lanes to close on two roaming squads.', cover: crossing, squads: [[200,211],[341,426]], count: 3, hold: 10, close: 50, end: [224,390,76], threat: 1, loot: [[179,486,'pulse'],[110,442,'med'],[300,471,'armor'],[350,292,'blitz']] },
  { name: 'Iron Stacks', briefing: 'Cut through narrow lanes and loot the far stacks.', cover: stacks, squads: [[214,184],[352,343],[49,445]], count: 2, hold: 9, close: 47, end: [187,358,72], threat: 2, loot: [[210,481,'pulse'],[162,412,'med'],[308,511,'armor'],[82,272,'blitz']] },
  { name: 'Slate Quarry', briefing: 'Cross exposed ground before the storm takes the west.', cover: quarry, squads: [[158,215],[343,398],[52,455]], count: 2, hold: 8, close: 46, end: [239,340,68], threat: 3, loot: [[170,487,'pulse'],[331,546,'med'],[202,302,'armor'],[259,270,'blitz']] },
  { name: 'Relay Nine', briefing: 'Three squads race for a ring drifting east.', cover: relay, squads: [[158,226],[352,362],[56,438]], count: 3, hold: 8, close: 44, end: [251,330,66], threat: 4, loot: [[181,478,'pulse'],[143,404,'med'],[316,449,'armor'],[263,286,'blitz']] },
  { name: 'Cargo Lock', briefing: 'The south lanes are crowded. Break north early.', cover: depot, squads: [[153,191],[346,284],[87,503]], count: 3, hold: 7, close: 43, end: [155,300,64], threat: 5, loot: [[167,526,'pulse'],[298,548,'med'],[151,397,'armor'],[89,322,'blitz']] },
  { name: 'Dust Funnel', briefing: 'Push through crossfire as the ring moves west.', cover: crossing, squads: [[197,183],[340,415],[66,407],[357,535]], count: 2, hold: 7, close: 40, end: [143,356,60], threat: 6, loot: [[168,489,'pulse'],[96,439,'med'],[317,286,'armor'],[202,306,'blitz']] },
  { name: 'Black Switch', briefing: 'Use short rotations and save a kit for the final ring.', cover: stacks, squads: [[223,166],[351,337],[47,430],[338,513]], count: 2, hold: 6, close: 39, end: [223,453,58], threat: 7, loot: [[212,493,'pulse'],[210,556,'med'],[136,402,'armor'],[331,300,'blitz']] },
  { name: 'Last Relay', briefing: 'The center is contested from all four approaches.', cover: relay, squads: [[155,191],[350,339],[49,426],[343,583]], count: 3, hold: 6, close: 38, end: [193,315,56], threat: 8, loot: [[182,480,'pulse'],[139,448,'med'],[307,446,'armor'],[197,262,'blitz']] },
  { name: 'Zero Signal', briefing: 'Survive the fastest collapse and the toughest squads.', cover: quarry, squads: [[151,189],[344,400],[51,448],[356,550]], count: 3, hold: 5, close: 35, end: [218,390,52], threat: 9, loot: [[169,487,'pulse'],[330,480,'med'],[205,294,'armor'],[257,264,'blitz']] },
];

export const RING = { x: 210, y: 377, radius: 292 };
export const MAX_STEP = .04;
