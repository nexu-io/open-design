import { BOARD } from './config.js';

const { width: W, height: H } = BOARD;
const INK = '#27213e';
const PAPER = '#fff4dd';
const mix = (color, withColor, weight) => {
  const channel = i => Math.round(parseInt(color.slice(i, i + 2), 16) * (1 - weight) +
    parseInt(withColor.slice(i, i + 2), 16) * weight);
  return `rgb(${channel(1)},${channel(3)},${channel(5)})`;
};
const light = (color, weight = .42) => mix(color, '#ffffff', weight);
const shade = (color, weight = .34) => mix(color, INK, weight);

function gradient(c, x, y, endX, endY, ...colors) {
  const value = c.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, i) => value.addColorStop(i / (colors.length - 1), color));
  return value;
}

function finish(c, fill, stroke, width) {
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (stroke) { c.strokeStyle = stroke; c.lineWidth = width; c.stroke(); }
}
function rect(c, x, y, w, h, r, fill, stroke, line = 1.5) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  finish(c, fill, stroke, line);
}
function oval(c, x, y, rx, ry, fill, stroke, line = 1.5, tilt = 0) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, tilt, 0, Math.PI * 2);
  finish(c, fill, stroke, line);
}
function path(c, points, fill, stroke, line = 1.5, closed = true) {
  c.beginPath();
  c.moveTo(...points[0]);
  for (const p of points.slice(1)) {
    if (p.length === 2) c.lineTo(...p);
    else if (p.length === 4) c.quadraticCurveTo(...p);
    else c.bezierCurveTo(...p);
  }
  if (closed) c.closePath();
  finish(c, fill, stroke, line);
}
function spark(c, x, y, size, color) {
  path(c, [[x, y-size], [x+size*.24, y-size*.24], [x+size, y], [x+size*.24,y+size*.24],
    [x,y+size], [x-size*.24,y+size*.24], [x-size,y], [x-size*.24,y-size*.24]], color);
}
function gloss(c, color, top = -22, bottom = 25) {
  return gradient(c, -11, top, 10, bottom, light(color), color, shade(color));
}
function face(c, x, y, gap = 7) {
  oval(c, x-gap, y, 2.3, 3.2, INK);
  oval(c, x+gap, y, 2.3, 3.2, INK);
  oval(c, x-gap-.6, y-1, .85, .9, PAPER);
  oval(c, x+gap-.6, y-1, .85, .9, PAPER);
  path(c, [[x-3,y+5], [x,y+9,x+3,y+5]], null, INK, 1.35, false);
}
function shine(c, x, y, rx, ry, tilt = 0) {
  oval(c, x, y, rx, ry, '#fff7e59c', null, 1, tilt);
}

const props = {
  tower(c, color) {
    rect(c, -22, -23, 44, 51, 4, gloss(c, color), INK);
    path(c, [[-25,-22], [-25,-32], [-17,-32], [-17,-25], [-8,-25], [-8,-32], [1,-32], [1,-25],
      [10,-25], [10,-32], [20,-32], [20,-25], [26,-25], [26,-17], [-25,-17]], light(color, .19), INK);
    for (const y of [-10, 3, 16]) for (const x of [-13, -1, 11]) {
      rect(c, x, y, 5, 8, [3, 3, 1, 1], (x + y) % 3 ? shade(color) : '#ffd797a3');
    }
  },
  mountain(c, color) {
    path(c, [[-48,26], [-18,-9], [-4,-32], [6,-23], [13,-13], [24,-12], [46,25]], gloss(c, color), shade(color), .8);
    path(c, [[-18,-9], [-4,-32], [6,-23], [13,-13], [7,-14], [-2,-8], [-8,-14]], light(color, .28));
    path(c, [[-4,-15], [9,19], [22,25], [-31,25]], shade(color, .18));
  },
  lantern(c, color) {
    path(c, [[0,-34],[0,-21]], null, '#ffe8ba9c', 1.5, false);
    oval(c, 0, 0, 22, 22, gloss(c, color), INK);
    for (const x of [-13,-6,6,13]) path(c, [[0,-21],[x*2,0,0,22]], null, shade(color), 1, false);
    rect(c, -10, -24, 20, 5, 2, '#46304d', INK);
    rect(c, -9, 19, 18, 5, 2, '#46304d', INK);
    path(c, [[0,25],[0,31]], null, color, 1.5, false);
    shine(c, -10, -8, 3, 7, .3);
  },
  plant(c, color) {
    for (const [x,y,tilt] of [[-17,-9,-.64], [16,-13,.65], [-6,-21,-.12], [21,2,1], [-21,3,-1]]) {
      path(c, [[0,16],[x,y]], null, shade(color), 2, false);
      oval(c, x,y, 8, 19, gloss(c, color, y-18, y+17), INK, 1.1, tilt);
      path(c, [[x-Math.sin(tilt)*7,y+7],[x+Math.sin(tilt)*9,y-9]],null, light(color,.25),1,false);
    }
    path(c, [[-17,10],[17,10],[13,27],[-12,27]], gloss(c, '#ba747c'), INK);
    rect(c, -20, 7, 40, 7, 3, '#da9d9b', INK);
  },
  cat(c, color) {
    path(c, [[16,22],[38,21,37,5,27,6]], null, INK, 7, false);
    path(c, [[16,22],[38,21,37,5,27,6]], null, shade(color), 4.5, false);
    oval(c, 0, 16, 23, 16, gloss(c,color), INK);
    path(c, [[-23,-5],[-24,-29],[-9,-20],[9,-20],[23,-29],[24,-4],[28,13,0,14],[-26,14,-23,-5]], gloss(c,color), INK);
    path(c, [[-20,-17],[-20,-24],[-13,-19]], '#ef9eaa');
    path(c, [[14,-19],[20,-24],[20,-17]], '#ef9eaa');
    oval(c, 0, 5, 12, 6, light(color, .68));
    face(c, 0, -5, 8);
    for (const side of [-1,1]) for (const y of [0,5]) {
      path(c, [[side*16,y],[side*27,y-2]], null, INK, 1, false);
    }
    oval(c, -11, 24, 8, 5, light(color,.27), INK);
    oval(c, 11, 24, 8, 5, light(color,.27), INK);
  },
  dino(c, color) {
    path(c, [[6,15],[24,16],[32,0],[35,17,24,27],[4,24]], gloss(c,color), INK);
    for (const x of [3,12,21]) path(c, [[x,4],[x+4,-6],[x+8,6]], '#f5ae8d', INK, 1);
    oval(c, 3, 10, 22, 17, gloss(c,color), INK);
    rect(c,-25,-28,42,37,13,gloss(c,color),INK);
    oval(c,-15,-5,14,10,light(color,.3),INK);
    oval(c,-3,-16,4,6,PAPER,INK);
    oval(c,-4,-15,2,3,INK);
    oval(c,-23,-7,1.6,1.6,INK);
    path(c,[[-18,1],[-12,4,-5,0]],null,INK,1,false);
    rect(c,-13,19,12,9,4,light(color,.25),INK);
    rect(c,9,19,13,9,4,light(color,.25),INK);
  },
  bowl(c,color) {
    path(c,[[-28,-3],[-27,21,0,24],[26,21,28,-3]],gloss(c,color),INK);
    oval(c,0,-4,28,9,shade(color),INK);
    oval(c,0,-3,24,6,'#f0b66e');
    for (let y=-6;y<3;y+=3) path(c,[[-19,y],[-9,y-5,0,y],[8,y+4,18,y-1]],null,'#ffe1a0',1.6,false);
    for (const x of [10,16]) path(c,[[x,-4],[x+23,-28]],null,'#fbd7b0',2.3,false);
    shine(c,-16,10,7,2,.4);
  },
  drink(c,color) {
    path(c,[[3,-9],[12,-33],[20,-34]],null,INK,5,false);
    path(c,[[3,-9],[12,-33],[20,-34]],null,'#ffd89c',2.4,false);
    path(c,[[-20,-16],[20,-16],[15,25],[-14,25]],gloss(c,color),INK);
    rect(c,-23,-18,46,7,3,light(color),INK);
    for (const [x,y] of [[-9,18],[0,19],[8,17],[-5,10],[6,9]]) oval(c,x,y,3.4,3.4,shade(color,.73));
    shine(c,-12,-2,2,7,-.1);
  },
  crate(c,color) {
    rect(c,-25,-22,50,44,5,gloss(c,color),INK);
    for (const y of [-11,0,11]) path(c,[[-24,y],[24,y]],null,shade(color),1,false);
    path(c,[[-24,13],[20,-22],[25,-14],[-19,22]],light(color,.22),INK,1.15);
    for (const [x,y] of [[-19,-16],[18,-16],[-19,16],[18,16]]) oval(c,x,y,1.5,1.5,INK);
  },
  fish(c,color) {
    path(c,[[14,-4],[28,-18],[26,0],[28,16],[13,7]],gloss(c,color),INK);
    oval(c,-4,0,23,14,gloss(c,color),INK);
    path(c,[[1,-3],[7,0],[0,6],[-5,4]],shade(color),INK,1);
    oval(c,-15,-3,4.7,5,PAPER,INK,1);
    oval(c,-16,-3,2,3,INK);
    shine(c,4,-8,5,1.6);
  },
  bottle(c,color) {
    path(c,[[-7,-24],[7,-24],[7,-11],[19,-7,19,4],[19,24],[-19,24],[-19,4],[-19,-6,-7,-11]],gloss(c,color),INK);
    rect(c,-10,-28,20,7,2,light(color),INK);
    rect(c,-18,2,36,13,2,'#f5d9ab',INK,1);
    spark(c,0,8,5,shade(color));
    shine(c,-12,-4,2,6,.3);
  },
  egg(c,color) {
    path(c,[[0,-28],[14,-28,24,-7,24,7],[24,21,14,27,0,27],[-14,27,-24,21,-24,7],[-24,-7,-14,-28,0,-28]],gloss(c,color),INK);
    for (const [x,y,r] of [[7,-11,4],[-10,-2,3],[13,8,3],[-4,15,4]]) oval(c,x,y,r,r,shade(color));
    shine(c,-9,-13,4,8,.42);
  },
  planet(c,color) {
    oval(c,0,0,24,24,gloss(c,color),shade(color),1);
    oval(c,7,8,7,4,shade(color,.23));
    oval(c,-11,-7,5,3,shade(color,.25));
    c.beginPath();
    c.ellipse(0,0,37,10,.06,-.08,Math.PI+.08);
    finish(c,null,light(color,.45),3.7);
    shine(c,-7,-17,6,1.4,-.3);
  },
  boat(c,color) {
    path(c,[[-34,11],[31,11],[17,25],[-21,25]],gloss(c,color),INK);
    path(c,[[1,13],[1,-30]],null,INK,2,false);
    path(c,[[0,-29],[-25,7],[0,7]],PAPER,INK,1);
    path(c,[[4,-21],[23,7],[4,7]],light(color),INK,1);
    path(c,[[1,-30],[17,-28],[1,-22]],'#ee9a9d',INK,1);
  },
  washer(c,color) {
    rect(c,-25,-31,50,62,6,gloss(c,color),INK);
    rect(c,-22,-27,44,11,3,light(color,.5),INK,1);
    oval(c,0,6,17,17,light(color,.48),INK);
    oval(c,0,6,12,12,'#444872',INK,1);
    path(c,[[-11,7],[-6,2,1,7],[8,11,11,5],[11,17,0,18],[-12,16,-11,7]],'#84bad2');
    for(const x of [4,10,16]) oval(c,x,-22,1.7,1.8,INK);
    shine(c,-5,-1,3,1.4,-.5);
  },
  cabinet(c,color) {
    path(c,[[-22,-31],[19,-31],[25,-9],[19,5],[26,13],[24,31],[-24,31],[-23,13],[-18,1]],gloss(c,color),INK);
    rect(c,-16,-27,32,8,2,light(color,.55),INK,1);
    rect(c,-15,-16,31,22,4,'#302446',INK,1);
    spark(c,1,-6,6,'#83e1c2');
    path(c,[[-22,10],[21,10]],null,PAPER,1,false);
    rect(c,-10,19,20,6,2,shade(color),INK,1);
  },
  robot(c,color) {
    rect(c,-21,7,42,20,6,gloss(c,color),INK);
    rect(c,-27,-23,54,34,9,gloss(c,color),INK);
    rect(c,-20,-17,40,21,6,'#36334d',INK);
    for (const x of [-8,8]) rect(c,x-2,-10,4,7,1,'#a4f1d2');
    path(c,[[-3,-1],[0,1,3,-1]],null,'#a4f1d2',1,false);
    for(const x of [-11,0,11]) oval(c,x,17,2.2,2.2,shade(color,.61));
    shine(c,-16,-21,6,1.4);
  },
  ghost(c,color) {
    path(c,[[-25,18],[-28,-26,0,-29],[29,-30,26,19],[21,29,14,19],[7,27,0,19],[-8,27,-14,19],[-23,27,-25,18]],gloss(c,color),INK);
    face(c,0,-4,9);
    shine(c,-13,-17,4,6,.5);
  },
  cloud(c,color) {
    path(c,[[-32,12],[-46,1,-30,-6],[-27,-17,-14,-14],[-8,-28,3,-23],[15,-24,21,-12],[38,-15,40,0],[44,18,26,18],[-22,18],[-30,18,-32,12]],gloss(c,color),shade(color),1);
    shine(c,-4,-15,8,2,-.18);
  },
  glasses(c,color) {
    path(c,[[-29,-8],[-4,-8],[0,-3],[4,-8],[29,-8],[24,9],[9,9],[0,1],[-9,9],[-24,9]],gloss(c,color),INK,2);
    for(const x of [-21,11]) path(c,[[x,-5],[x+8,-5],[x+2,4],[x-2,4]],'#c8f0e2a9');
  },
  ufo(c,color) {
    oval(c,0,-5,15,14,gloss(c,color),INK,2);
    shine(c,-5,-11,4,2,-.4);
    oval(c,0,4,30,10,gloss(c,color),INK,2);
    for(const x of [-18,-9,0,9,18]) oval(c,x,6+Math.abs(x)*-.08,2,2,'#ffe1a3');
  },
  phone(c,color) {
    rect(c,-16,-27,32,54,6,gloss(c,color),INK,2.4);
    rect(c,-12,-22,24,41,3,gradient(c,-12,-20,12,20,'#365474','#658a99','#343749'),INK,1.4);
    path(c,[[-10,-19],[9,-19],[-10,8]],'#e3ffee59');
    spark(c,2,-2,8,light(color,.6));
    oval(c,0,23,2,1.4,PAPER);
  },
  duck(c,color) {
    path(c,[[-29,1],[-11,6,-9,-5],[-11,-24,7,-24],[22,-24,23,-9],[31,-9,31,-1],[20,4,18,1],[24,19,0,23],[-22,24,-29,1]],gloss(c,color),INK,2);
    path(c,[[19,-9],[32,-9,31,-2],[24,2,19,-1]],'#f58d63',INK,1.6);
    oval(c,10,-12,2.7,3.7,INK);
    path(c,[[-19,8],[-10,16,2,8]],null,shade(color,.49),2.2,false);
    shine(c,-2,-17,5,2,-.5);
  },
  crown(c,color) {
    path(c,[[-27,-16],[-13,-5],[0,-23],[13,-5],[27,-16],[21,15],[-21,15]],gloss(c,color),INK,2);
    rect(c,-21,8,42,9,2,light(color,.33),INK,1.5);
    for(const [x,y] of [[-27,-16],[0,-23],[27,-16]]) oval(c,x,y,3.2,3.2,light(color),INK);
    spark(c,0,2,5,'#fb88a2');
  },
  antenna(c,color) {
    for(const r of [10,19,28]) {
      c.beginPath(); c.arc(0,14,r,Math.PI*1.21,Math.PI*1.79); finish(c,null,INK,6);
      c.beginPath(); c.arc(0,14,r,Math.PI*1.21,Math.PI*1.79); finish(c,null,color,3.3);
    }
    oval(c,0,15,4,4,color,INK);
  },
  burger(c,color) {
    rect(c,-27,1,54,19,8,gloss(c,color),INK,2);
    path(c,[[-27,3],[-19,-1,-13,3],[-4,7,3,2],[10,-2,17,3],[23,7,27,2],[25,11],[-25,11]],'#8cc780',INK,1);
    path(c,[[-26,0],[27,0],[10,10],[1,5],[-26,5]],'#ffe08d',INK,1);
    path(c,[[-27,0],[-24,-21,0,-22],[24,-21,27,0]],gloss(c,color),INK,2);
    for(const [x,y] of [[-14,-7],[-6,-13],[1,-8],[10,-13],[16,-7]]) shine(c,x,y,2.2,1,-.5);
  },
  wheel(c,color) {
    path(c,[[-14,-24],[5,-24],[8,-9],[26,-1],[26,10],[-25,10],[-24,1],[-14,-8]],gloss(c,color),INK,2);
    for(const x of [-15,15]) {
      oval(c,x,15,8,8,'#554764',INK,1.7);
      oval(c,x,15,3.7,3.7,light(color),INK,1);
    }
    for(const y of [-18,-13,-8]) path(c,[[-12,y],[4,y]],null,PAPER,1.8,false);
  },
  toast(c,color) {
    path(c,[[-20,21],[-22,-5],[-31,-13,-23,-23],[-12,-30,0,-25],[15,-30,25,-20],[31,-13,22,-6],[21,21],[15,25,-16,25]],gloss(c,color),INK,2);
    path(c,[[-15,18],[-17,-7],[-25,-17,-15,-20],[5,-26,19,-17],[25,-13,17,-7],[16,18]],light(color,.57),shade(color),1);
    face(c,0,0);
    oval(c,0,8,3.1,4.8,INK);
  },
  mouse(c,color) {
    path(c,[[0,-18],[2,-26,12,-27],[21,-29,16,-34]],null,INK,2,false);
    rect(c,-16,-23,32,48,15,gloss(c,color),INK,2);
    path(c,[[0,-23],[0,-4],[-15,-4],[15,-4]],null,INK,1.6,false);
    rect(c,-2.6,-19,5.2,10,2.5,PAPER,INK,1);
    shine(c,-8,5,2,7,.17);
  },
};

function drawProp(c, object) {
  c.save();
  c.translate(object.x, object.y);
  c.scale(object.size / 58, object.size / 58);
  c.rotate(object.tilt);
  props[object.kind](c, object.color);
  c.restore();
}
const noise = n => {
  const value = Math.sin(n * 78.233 + 19.31) * 43758.5453;
  return value - Math.floor(value);
};

function paintScene(c, level, index) {
  const [sky, glow, ground, stripe, gold, accent] = level.palette;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.fillStyle = gradient(c, 0, 0, 0, H, sky, glow, ground);
  c.fillRect(0,0,W,H);
  const halo = c.createRadialGradient(208,108,0,208,128,235);
  halo.addColorStop(0,'#ffc7a356');
  halo.addColorStop(1,'#00000000');
  c.fillStyle=halo;
  c.fillRect(0,0,W,H);
  oval(c,index%2 ? 311 : 82,68,29,29,'#ffdcad2d');
  oval(c,index%2 ? 311 : 82,68,23,23,'#ffdcad35');
  for (let i=0;i<57;i++) {
    const x=noise(i+index*149)*W, y=noise(i+77)*246;
    if(i%9===0) spark(c,x,y,2.8,'#ffecc88c');
    else oval(c,x,y,1,1,'#ffe4b557');
  }
  for (let i=0;i<16;i++) {
    const x=i*27-8, top=119+noise(i+index*37)*120;
    if ([1,2,6,8].includes(index)) {
      path(c,[[x-47,276],[x+5,top],[x+56,276]], shade(glow,.39),null);
    } else {
      rect(c,x,top,24,276-top,2,shade(glow,.48));
      for(let y=top+10;y<238;y+=15) rect(c,x+7,y,4,5,1,'#ffaa9460');
    }
  }
  c.fillStyle=gradient(c,0,267,0,H,shade(ground,.24),ground,shade(ground,.25));
  c.fillRect(0,267,W,H-267);
  for(let x=-475;x<=875;x+=91) path(c,[[W/2+(x-W/2)*.31,274],[x,H]],null,'#f9d1ff25',1,false);
  for(const y of [306,350,405,453]) path(c,[[0,y],[W,y]],null,'#f9d1ff27',1,false);

  const [distance, middle, counter, floor = []] = level.rows;
  distance.forEach(object => drawProp(c,object));
  oval(c,201,359,163,28,'#180e3855');
  rect(c,42,174,316,135,13,gradient(c,42,174,330,309,shade(ground,.15),shade(stripe,.55)),shade(sky),2);
  rect(c,52,184,296,99,8,gradient(c,52,173,52,293,'#1d153c',shade(stripe,.65)), '#fff1d133',1);
  for(let x=61;x<348;x+=21) path(c,[[x,192],[x,270]], null,'#fde2ff12',1,false);
  rect(c,40,181,10,161,4,gloss(c,stripe),INK,1.25);
  rect(c,350,181,10,161,4,gloss(c,stripe),INK,1.25);
  c.save();
  c.shadowColor='#1f133d77'; c.shadowBlur=13; c.shadowOffsetY=7;
  rect(c,84,71,232,44,11,gradient(c,84,71,84,116,shade(stripe,.25),shade(ground)), gold,1.3);
  c.restore();
  rect(c,89,76,222,34,7,null,'#fff0d626',1);
  spark(c,102,93,5,gold); spark(c,298,93,5,gold);
  c.fillStyle=PAPER;
  c.textAlign='center';
  c.textBaseline='middle';
  c.font='900 20px system-ui';
  c.fillText(level.sign,200,93,181);

  c.save();
  const awning=[[37,117],[364,117],[384,172],[356,188],[44,188],[16,172]];
  path(c,awning,shade(stripe),INK,2);
  c.clip();
  for(let i=0;i<9;i++) {
    const left=37+i*36.33, edge=16+i*40.9;
    const color=i%2 ? stripe : gold;
    path(c,[[left,117],[left+36.5,117],[edge+41,170],[edge+41,178],[edge+20,192,edge,178],[edge,170]],
      gradient(c,0,117,0,187, light(color,.22),color,shade(color)),shade(color,.26),1);
  }
  c.restore();
  path(c,[[38,119],[363,119]],null,'#ffffff96',1.6,false);
  for(let i=0;i<10;i++) oval(c,43+i*35,184+Math.sin(i*.35)*9,2.6,2.6,'#ffe5a7');
  // Sky clues are painted after the booth so a nearby marquee can never hide them.
  distance.filter(object => object.label).forEach(object => drawProp(c,object));
  middle.forEach(object => drawProp(c,object));

  rect(c,38,308,324,48,8,gradient(c,38,308,38,356,light(stripe,.16),shade(stripe,.47)),INK);
  rect(c,46,321,308,27,5,shade(stripe,.37),'#ffecdc3a',1);
  for(let x=63;x<=337;x+=19) {
    path(c,[[x,328],[x-5,337],[x+5,337]],null,'#ffe5c23a',1,false);
  }
  rect(c,31,309,338,13,4,gradient(c,31,309,31,323,gold,shade(stripe)),INK);
  path(c,[[41,311],[359,311]],null,'#fff0c595',1.5,false);
  counter.filter(object => !object.label).forEach(object => drawProp(c,object));
  counter.filter(object => object.label).forEach(object => drawProp(c,object));
  floor.forEach(object => drawProp(c,object));

  const vignette=c.createRadialGradient(200,211,152,200,211,270);
  vignette.addColorStop(0,'#190d3700');
  vignette.addColorStop(1,'#150d35a9');
  c.fillStyle=vignette;
  c.fillRect(0,0,W,H);
  for(let i=0;i<750;i++) {
    c.fillStyle=i%2 ? '#fff9e612' : '#25143717';
    c.fillRect(noise(i*3+2)*W,noise(i*3+1)*H,1+noise(i)*1.1,1);
  }
  path(c,[[14,34],[14,15],[34,15]],null,accent+'a2',1.5,false);
  path(c,[[366,15],[386,15],[386,34]],null,accent+'a2',1.5,false);
  path(c,[[14,426],[14,445],[34,445]],null,accent+'a2',1.5,false);
  path(c,[[366,445],[386,445],[386,426]],null,accent+'a2',1.5,false);
}

export function createRenderer(canvas) {
  const c=canvas.getContext('2d');
  const scene=document.createElement('canvas');
  scene.width=W*2;
  scene.height=H*2;
  const art=scene.getContext('2d');
  let cachedLevel;
  let ambient=0;
  const background=new Image();
  background.src='./assets/bg.jpg';
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  const fit = () => {
    const box=canvas.getBoundingClientRect();
    const scale=Math.min(2,window.devicePixelRatio || 1);
    const w=Math.max(1,Math.round(box.width*scale)), h=Math.max(1,Math.round(box.height*scale));
    if(canvas.width!==w || canvas.height!==h) { canvas.width=w; canvas.height=h; }
  };
  const observer=new ResizeObserver(fit);
  observer.observe(canvas);
  fit();

  function draw(game, camera, dt, aim) {
    const { level, index, found, hint, effects, phase }=game;
    ambient+=motion.matches ? 0 : dt;
    if(cachedLevel!==level) {
      art.setTransform(2,0,0,2,0,0);
      paintScene(art,level,index);
      cachedLevel=level;
    }
    const viewX=canvas.width/W, viewY=canvas.height/H;
    c.setTransform(viewX,0,0,viewY,0,0);
    c.fillStyle=gradient(c,0,0,0,H,'#292047','#99516c','#241c41');
    c.fillRect(0,0,W,H);
    if(background.complete && background.naturalWidth) {
      const fit=Math.max(W/background.naturalWidth,H/background.naturalHeight);
      const w=background.naturalWidth*fit, h=background.naturalHeight*fit;
      c.drawImage(background,(W-w)/2,(H-h)/2,w,h);
    }

    const shake=motion.matches ? 0 : effects.find(effect=>effect.type==='miss')?.life || 0;
    c.save();
    c.translate(camera.x+Math.sin(ambient*130)*shake*7,camera.y);
    c.scale(camera.zoom,camera.zoom);
    const title=phase==='title';
    const inset=title ? 10 : 0;
    c.drawImage(scene,inset,inset,W-2*inset,H-2*inset);
    if(title) {
      // The title uses the supplied sunset as a matte around the illustrated case.
      rect(c,10,10,W-20,H-20,0,null,'#ffdfab88',1.1);
    }
    if (!motion.matches) {
      for(let i=0;i<17;i++) {
        const t=ambient*.16+i*.27;
        const x=(noise(i+51)*W+Math.sin(t)*15+W)%W;
        const y=(noise(i+44)*H-ambient*(3+i%4)+H*100)%H;
        const alpha=.22+.18*Math.sin(t*4);
        c.globalAlpha=alpha;
        if(i%4===0) spark(c,x,y,2.4,level.palette[4]);
        else oval(c,x,y,1.3,1.3,'#fff4da');
      }
      c.globalAlpha=1;
    }
    for(const [number,clue] of level.clues.entries()) {
      if(!found.has(number) && hint?.id!==number) continue;
      const marked=found.has(number);
      const radius=Math.max(13,clue.size*.57);
      c.save();
      c.lineCap='round';
      if(!marked) c.setLineDash([4,4]);
      oval(c,clue.x,clue.y,radius+(marked ? 0 : 2+2*Math.sin(ambient*9)),radius+(marked ? 0 : 2+2*Math.sin(ambient*9)),
        marked ? '#173d444c' : '#ffd99838',marked ? '#a7f4c9' : '#ffde98',2);
      c.setLineDash([]);
      if(marked) {
        oval(c,clue.x+radius*.76,clue.y-radius*.76,7,7,'#a7f4c9',INK,1);
        path(c,[[clue.x+radius*.76-3,clue.y-radius*.76],[clue.x+radius*.76-1,clue.y-radius*.76+2],[clue.x+radius*.76+3,clue.y-radius*.76-2]],null,INK,1.5,false);
      }
      c.restore();
    }
    for(const effect of effects) {
      const progress=1-effect.life/effect.duration;
      c.globalAlpha=Math.min(1,effect.life*4);
      const color=effect.type==='miss' ? '#ff9db1' : '#ffdc99';
      if(!motion.matches) {
        for(let i=0;i<effect.particles;i++) {
          const angle=i*2.399;
          const speed=13+noise(i+18)*43;
          spark(c,effect.x+Math.cos(angle)*speed*progress,effect.y+Math.sin(angle)*speed*progress+progress*progress*16,2.7*(1-progress)+.5,i%3===0 ? PAPER : color);
        }
      }
      c.font='900 14px system-ui';
      c.textAlign='center';
      c.lineJoin='round';
      c.lineWidth=4;
      c.strokeStyle=INK;
      c.fillStyle=color;
      const x=Math.max(43,Math.min(W-43,effect.x));
      const y=Math.max(16,effect.y-15-(motion.matches ? 0 : progress*30));
      c.strokeText(effect.label,x,y);
      c.fillText(effect.label,x,y);
      c.globalAlpha=1;
    }
    c.restore();
    if (aim.visible && phase === 'playing') {
      oval(c,aim.x,aim.y,8,8,null,INK,3.8);
      oval(c,aim.x,aim.y,8,8,null,'#fff2c9',1.7);
      spark(c,aim.x,aim.y,3,'#fff2c9');
    }
  }
  return { draw };
}
