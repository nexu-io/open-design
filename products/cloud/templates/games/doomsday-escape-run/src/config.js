export const VIEW = { width: 1280, height: 720 };

export const RULES = {
  laneWidth: 0.43, edge: 0.94, contact: 0.88, step: 1 / 60, maxFrame: 0.05,
  armor: 4, maxSquad: 5, steerSpeed: 2.65, shotSpeed: 1.95, shotDelay: 0.26,
  boostTime: 6, comboTime: 3.1, invulnerableTime: 0.85, extractionWindow: 0.8,
};

export const PALETTE = {
  ink: '#101721', white: '#f4f5e7', gold: '#ffc270', blue: '#83e9f0',
  red: '#ff9077', green: '#bbee9e', asphalt: ['#2a333b', '#121b23'],
};

export const THREATS = {
  walker: { hp: 1, speed: 1, radius: 0.12, score: 100, skin: '#adc075', suit: '#69473e' },
  runner: { hp: 1, speed: 1.23, radius: 0.115, score: 150, skin: '#d9bd83', suit: '#8c4641' },
  brute: { hp: 3, speed: 0.90, radius: 0.175, score: 250, skin: '#b5bc89', suit: '#615675' },
  barrier: { hp: 0, speed: 1, radius: 0.17 },
  ammo: { hp: 0, speed: 1, radius: 0.13 },
  survivor: { hp: 0, speed: 1, radius: 0.14 },
};

const codes = { w: 'walker', r: 'runner', b: 'brute', x: 'barrier', a: 'ammo', s: 'survivor' };

// Each row is a time stamp in seconds followed by lanes from left to right.
function route(name, brief, tint, speed, extractionLane, end, rows) {
  const waves = rows.map(([time, pattern]) => ({
    time,
    spawns: [...pattern].flatMap((code, lane) => code === '.' ? [] : [
      { kind: codes[code], x: (lane - 2) * RULES.laneWidth },
    ]),
  }));
  return { name, brief, tint, speed, extractionLane, end, waves };
}

export const STAGES = [
  route('Ashline Avenue', 'Sweep the avenue and pick up the stranded scout.', '#eaa361', 0.24, 0, 28, [
    [1,'..w..'],[3,'.w.w.'],[5,'..a..'],[7,'w...w'],[9,'.s..w'],[11,'..xw.'],
    [13,'rw...'],[15,'...a.'],[17,'.w.xw'],[19,'w.w..'],[21,'.b..w'],[23,'..s..'],
  ]),
  route('Dead Signal', 'Follow the relay lights. Runners close fast.', '#e6a274', 0.25, -1, 30, [
    [1,'.w.w.'],[3,'r...r'],[5,'..s..'],[7,'.x.a.'],[9,'..b.w'],[11,'wr..r'],
    [13,'a.x..'],[15,'.wrw.'],[17,'...sr'],[19,'r..x.'],[21,'.ba..'],[23,'w..rw'],[25,'.wx..'],
  ]),
  route('Market Collapse', 'Thread the stalls and stock up before the rush.', '#e18a61', 0.265, 1, 31, [
    [1,'w.x.w'],[3,'.r.r.'],[5,'a..x.'],[7,'..b.r'],[9,'x..s.'],[11,'rr.w.'],
    [13,'.xx.a'],[15,'b...b'],[17,'..sw.'],[19,'.r.xr'],[21,'a..ww'],[23,'..b.r'],[26,'.x.w.'],
  ]),
  route('Flood Channel', 'Stay mobile where the channel narrows.', '#86afb0', 0.275, -2, 32, [
    [1,'r..w.'],[3,'.x.x.'],[5,'..a.r'],[7,'wr..b'],[9,'s..x.'],[11,'.r.rr'],
    [13,'x.b.a'],[15,'.x.sx'],[17,'rwr..'],[19,'..a.b'],[21,'x..rr'],[23,'.s.x.'],[25,'rb..r'],[27,'..w.x'],
  ]),
  route('Foundry Row', 'Use the ammunition crates to break through brutes.', '#ef925b', 0.285, 2, 33, [
    [1,'..b..'],[3,'a.r.b'],[5,'.x.r.'],[7,'rr..x'],[9,'...s.'],[11,'b.b..'],
    [13,'.a.xb'],[15,'..rrr'],[17,'xs...'],[19,'.b.b.'],[21,'r..xa'],[23,'..b.r'],[25,'br.x.'],[28,'..ar.'],
  ]),
  route('Night Freight', 'Cross the rail yard through staggered barricades.', '#a6a6d9', 0.295, 0, 34, [
    [1,'.r.xr'],[3,'x.r..'],[5,'..a.b'],[7,'rx.rx'],[9,'.s..r'],[11,'b..xb'],
    [13,'..rax'],[15,'.r.r.'],[17,'xb..r'],[19,'..sxx'],[21,'r.ar.'],[23,'.bb.r'],[25,'r.x.r'],[27,'..b.a'],[29,'.r.w.'],
  ]),
  route('Glass District', 'The open boulevard gives fast packs room to spread.', '#df9eaa', 0.31, -1, 35, [
    [1,'r.r.r'],[3,'.xax.'],[5,'rr.br'],[7,'s.x..'],[9,'.b.rr'],[11,'x.axb'],
    [13,'..rrr'],[15,'b..s.'],[17,'.rxxr'],[19,'a.b.b'],[21,'rr.x.'],[23,'..asr'],[25,'br.br'],[28,'x.r.r'],[30,'.bx..'],
  ]),
  route('Broken Viaduct', 'Hold the squad together on the elevated road.', '#b2c2a5', 0.32, 1, 36, [
    [1,'x.r.x'],[3,'.b.rb'],[5,'r.ax.'],[7,'xs.rr'],[9,'..b.x'],[11,'rr..b'],
    [13,'.a.rx'],[15,'bxx.r'],[17,'..srb'],[19,'xr.b.'],[21,'r.a.r'],[23,'.bxxr'],[25,'rb..s'],[27,'..rrx'],[29,'b.axb'],[31,'.r.r.'],
  ]),
  route('Quarantine Ring', 'Break the last cordon and collect whoever is left.', '#d3a869', 0.335, -2, 37, [
    [1,'br.xr'],[3,'.a.br'],[5,'xrr.x'],[7,'s.b.r'],[9,'.bxb.'],[11,'rr.a.'],
    [13,'..rxx'],[15,'b.rs.' ],[17,'rx..b'],[19,'.a.br'],[21,'bxb.r'],[23,'..rsx'],[25,'rr.a.'],[27,'.bb.r'],[29,'x.rrb'],[31,'..a.r'],[32,'r.x..'],
  ]),
  route('Last Light', 'Reach the final landing zone before the city goes dark.', '#e98d6b', 0.35, 0, 39, [
    [1,'r.b.r'],[3,'xb.ax'],[5,'.rrrb'],[7,'s.x.r'],[9,'br..b'],[11,'.axrr'],
    [13,'r.bxb'],[15,'xrs..'],[17,'.b.rb'],[19,'rar.x'],[21,'bxx.r'],[23,'..sbr'],[25,'r.abx'],
    [27,'bb.rr'],[29,'.x.ar'],[31,'rsb.x'],[33,'b.rbr'],[34,'.xax.'],
  ]),
];

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
