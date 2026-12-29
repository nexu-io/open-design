export const VIEW = { width: 1280, height: 720, horizon: 305, depth: 195, camera: 20 };
export const TRUCK = {
  laneRate: 13, hull: 100, boostCost: 40, recharge: 24, boostSeconds: 1.05,
  boostSpeed: 1.48, brakeSpeed: .66, chainSeconds: 2.8,
};
export const PALETTE = {
  cream: '#ffe6bc', amber: '#ffac58', hot: '#ff713f',
  tire: '#1c1823', asphalt: '#392c3b',
};

export const OBJECTS = {
  crate: { points: 100, damage: 0, color: '#ffc36e', width: .42 },
  rival: { points: 250, damage: 26, color: '#67d2ca', width: .48 },
  barrier: { points: 175, damage: 36, color: '#ff7961', width: .44 },
};

// Each row is distance in meters, then the contents of the left, middle, and right lanes.
// C is a crate, R is a drifting rival, B is a barricade, and a dot is an open lane.
export const STAGES = [
  { name: 'Sunset Freight', goal: 3, speed: 31, length: 490, rows: [
    [70,'CCC'], [115,'C.C'], [155,'.R.'], [193,'CCC'], [232,'B.C'], [267,'CR.'], [302,'.CC'], [345,'C.B'], [390,'CRC'], [438,'CCC'],
  ] },
  { name: 'Copper Run', goal: 4, speed: 33, length: 540, rows: [
    [68,'.CC'], [108,'CC.'], [149,'BRC'], [190,'C..'], [228,'.CR'], [265,'C.B'], [305,'RCC'], [342,'.BC'], [384,'CC.'], [420,'BRB'], [479,'CCC'],
  ] },
  { name: 'Dry Creek', goal: 5, speed: 35, length: 572, rows: [
    [65,'C.C'], [105,'.R.'], [145,'BCC'], [184,'CB.'], [221,'.CR'], [255,'RBC'], [294,'CC.'], [330,'B.C'], [373,'CRC'], [411,'.BB'], [459,'CCR'], [515,'CCC'],
  ] },
  { name: 'Blacktop Bend', goal: 6, speed: 37, length: 616, rows: [
    [62,'CC.'], [102,'.CR'], [139,'B.C'], [175,'CBC'], [211,'R..'], [248,'CCR'], [283,'BC.'], [324,'.RB'], [366,'CCC'], [409,'R.C'], [454,'CBR'], [493,'.BC'], [555,'CRC'],
  ] },
  { name: 'Dead Heat', goal: 7, speed: 39, length: 649, rows: [
    [60,'CCC'], [97,'B.R'], [131,'CB.'], [169,'.CC'], [206,'R.C'], [245,'BCB'], [281,'CCR'], [316,'RB.'], [353,'.RC'], [394,'B.C'], [433,'CBC'], [472,'R.R'], [516,'CCB'], [580,'CCC'],
  ] },
  { name: 'Scrap Divide', goal: 8, speed: 41, length: 674, rows: [
    [58,'C.C'], [95,'CRB'], [130,'BC.'], [168,'RC.'], [204,'CBR'], [237,'.CC'], [276,'BR.'], [313,'C.C'], [351,'RBC'], [388,'CCR'], [425,'BCB'], [465,'.RC'], [506,'CR.'], [547,'BCB'], [608,'CCC'],
  ] },
  { name: 'Redline Pass', goal: 9, speed: 43, length: 719, rows: [
    [57,'CCR'], [94,'B.C'], [130,'CBR'], [164,'RC.'], [201,'.BC'], [238,'CRB'], [271,'B.C'], [305,'CCR'], [342,'BRB'], [382,'.CC'], [418,'RC.'], [461,'BCR'], [500,'CRB'], [539,'CC.'], [584,'RBR'], [650,'CCC'],
  ] },
  { name: 'Cinder Valley', goal: 10, speed: 45, length: 757, rows: [
    [55,'CRC'], [89,'BC.'], [125,'RCB'], [158,'.BC'], [197,'CCR'], [231,'BRC'], [266,'C.B'], [301,'RCC'], [335,'BCB'], [371,'CR.'], [408,'RBC'], [448,'CCB'], [486,'.BR'], [524,'C.C'], [565,'BRB'], [608,'RCC'], [688,'CCC'],
  ] },
  { name: 'Inferno Straight', goal: 11, speed: 47, length: 800, rows: [
    [54,'CCC'], [88,'RBC'], [122,'BC.'], [158,'CRB'], [192,'.BC'], [228,'CCR'], [263,'BRB'], [301,'RCC'], [338,'BC.'], [375,'CBR'], [413,'R.C'], [451,'BCB'], [486,'CRC'], [526,'BCR'], [568,'RBC'], [607,'.CR'], [648,'BRB'], [729,'CCC'],
  ] },
  { name: 'Last Light', goal: 12, speed: 49, length: 840, rows: [
    [53,'CRC'], [87,'BCB'], [122,'RCC'], [155,'CBR'], [190,'BC.'], [225,'CRB'], [261,'RBC'], [297,'CCR'], [332,'BRC'], [370,'CBR'], [409,'RCC'], [449,'BCB'], [485,'CRB'], [525,'BCR'], [566,'RBC'], [605,'CRC'], [646,'BRB'], [690,'RCC'], [768,'CCC'],
  ] },
];
