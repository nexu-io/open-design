export const RULES = {
  laneWidth: 2.45, laneSpeed: 15, jumpSpeed: 9.8, gravity: 23,
  boostSpeed: 3.1, boostTime: 2.3, comboTime: 3, maxStep: 1 / 30,
};

export const PALETTES = {
  canopy: { fog: 0x9fbf93, sky: 0xffedb5, sun: 0xffd79b, water: 0x227e71, deck: 0x9a6038, stone: 0x78927b, leaf: [0x286c43, 0x398551, 0x83ad52, 0x195945] },
  falls: { fog: 0x98c4b9, sky: 0xe2ffe9, sun: 0xffe1a6, water: 0x287f89, deck: 0xa87750, stone: 0x668b83, leaf: [0x266852, 0x3d9165, 0x87b66b, 0x17584f] },
  temple: { fog: 0xb3bf92, sky: 0xffe9af, sun: 0xffc57b, water: 0x587a60, deck: 0xa67e59, stone: 0x8f9979, leaf: [0x3d7348, 0x628d43, 0x9baa50, 0x275a43] },
  dusk: { fog: 0xa39b9f, sky: 0xf6dfbf, sun: 0xffae73, water: 0x3c6676, deck: 0x9e6653, stone: 0x777d82, leaf: [0x385c56, 0x53866e, 0x9fa969, 0x274952] },
};

// Each row is [distance from the start, left / middle / right lane]. Gaps are
// centered on the marker. b = banana trail, a = airborne trail, o = log,
// m = drifting log, g = gap, r = speed ring, s = fallen masonry.
export const STAGES = [
  { name: 'Canopy Run', zone: 'canopy', speed: 10.5, length: 132, tip: 'Follow the bananas. Jump over the rolling logs.', rows: [[12,'.b.'],[28,'b.b'],[43,'bob'],[58,'.r.'],[75,'g.b'],[89,'b.o'],[105,'obo'],[119,'.b.']] },
  { name: 'River Crossing', zone: 'falls', speed: 11.3, length: 149, tip: 'Jump at the edge of a broken bridge.', rows: [[11,'.b.'],[26,'gb.'],[40,'bgo'],[54,'.br'],[69,'ggg'],[78,'.a.'],[91,'ob.'],[105,'bg.'],[119,'.ob'],[135,'bbb']] },
  { name: 'Mossgate Ruins', zone: 'temple', speed: 11.8, length: 166, tip: 'Change lanes early around fallen stone.', rows: [[12,'.b.'],[27,'sbb'],[43,'bs.'],[58,'.sr'],[75,'ogs'],[91,'bbg'],[105,'sbo'],[119,'ggg'],[128,'.a.'],[146,'rbs'],[156,'.b.']] },
  { name: 'Fern Switchback', zone: 'canopy', speed: 12.4, length: 177, tip: 'Watch for logs that drift across their lane.', rows: [[12,'b..'],[27,'mb.'],[42,'sgb'],[55,'b.m'],[69,'rs.'],[83,'ggg'],[91,'.a.'],[104,'bso'],[120,'msb'],[135,'gbr'],[151,'bob'],[165,'.b.']] },
  { name: 'Silver Falls', zone: 'falls', speed: 13.1, length: 192, tip: 'Speed rings give a short burst. Look ahead before taking one.', rows: [[13,'bbb'],[28,'gob'],[44,'.rg'],[61,'ggg'],[69,'aaa'],[84,'sbm'],[99,'brs'],[114,'ggo'],[128,'bsb'],[143,'msg'],[156,'obb'],[170,'ggg'],[179,'.a.']] },
  { name: 'Sunstone Causeway', zone: 'temple', speed: 13.8, length: 206, tip: 'Use the clear lane around each stone block.', rows: [[12,'.b.'],[28,'bsb'],[42,'osb'],[57,'bsg'],[73,'rsm'],[88,'ggg'],[98,'a.a'],[110,'msb'],[126,'sgb'],[140,'brs'],[155,'obo'],[171,'sgg'],[184,'obr'],[196,'bbb']] },
  { name: 'Firefly Ridge', zone: 'dusk', speed: 14.4, length: 220, tip: 'Keep your banana streak alive through the tight sections.', rows: [[12,'.b.'],[30,'mgb'],[43,'bsm'],[59,'ggg'],[69,'aaa'],[80,'b.s'],[96,'org'],[111,'sbo'],[124,'bsb'],[140,'ggo'],[154,'rms'],[168,'ggg'],[179,'a.a'],[191,'gbs'],[207,'obb']] },
  { name: 'Serpent Steps', zone: 'canopy', speed: 15, length: 232, tip: 'Line up your next lane before you land.', rows: [[13,'bbb'],[28,'smo'],[42,'bsg'],[55,'grs'],[70,'ggg'],[80,'a.a'],[93,'obg'],[106,'smb'],[120,'gbo'],[133,'mbr'],[148,'ggg'],[159,'aaa'],[174,'bss'],[187,'grm'],[200,'osb'],[216,'gbo']] },
  { name: 'Moonlit Aqueduct', zone: 'dusk', speed: 15.6, length: 247, tip: 'Time each takeoff on the back-to-back broken spans.', rows: [[13,'.b.'],[27,'omb'],[41,'gsr'],[56,'ggg'],[70,'ggg'],[81,'a.a'],[97,'sbo'],[111,'gbm'],[124,'bsr'],[140,'mgo'],[155,'ggg'],[169,'ggg'],[180,'aaa'],[195,'sob'],[208,'bmg'],[224,'rso'],[237,'bbb']] },
  { name: 'The Golden Vault', zone: 'temple', speed: 16.3, length: 266, tip: 'Put it all together on the final run to the vault.', rows: [[13,'bbb'],[29,'smb'],[43,'brs'],[58,'ggg'],[72,'ggo'],[86,'bsg'],[100,'mbr'],[115,'ggg'],[128,'sbo'],[141,'gmr'],[156,'mgs'],[169,'sgb'],[183,'ggg'],[197,'ggg'],[208,'aaa'],[221,'smb'],[235,'rgo'],[250,'obo'],[257,'bbb']] },
];

export const laneX = (lane) => lane * RULES.laneWidth;
export const gapWidth = (stage) => Math.min(5.2, 3.6 + (stage.speed - 10.5) * 0.26);
export const logX = (entity, time) => laneX(entity.lane) +
  (entity.kind === 'm' ? Math.sin(time * 2.6 + entity.z * 0.17) * 0.8 : 0);
