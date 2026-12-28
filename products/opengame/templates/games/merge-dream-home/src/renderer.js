import { FAMILIES, GRID, HEIGHT, LEVELS, WIDTH } from './config.js';

function gradient(ctx, x, y, x2, y2, ...colors) {
  const fill = ctx.createLinearGradient(x, y, x2, y2);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function box(ctx, x, y, w, h, r, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function shape(ctx, fill, points, stroke) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function oval(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function line(ctx, color, width, ...points) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.lineWidth = 1;
}

function star(ctx, x, y, r, color) {
  shape(ctx, color, [[x,y-r],[x+r*.23,y-r*.23],[x+r*.78,y],[x+r*.23,y+r*.23],
    [x,y+r],[x-r*.23,y+r*.23],[x-r*.78,y],[x-r*.23,y-r*.23]]);
}

function bloom(ctx, x, y, r, color, center = '#ffda8d') {
  for (let i = 0; i < 5; i++) {
    const angle = i * Math.PI * .4;
    oval(ctx, x + Math.cos(angle) * r * .61, y + Math.sin(angle) * r * .61, r * .58, r * .42, color, angle);
  }
  oval(ctx, x, y, r * .34, r * .34, center);
}

function sprig(ctx, x, y, size) {
  line(ctx, '#39775b', size * .09, [x,y], [x+size*.02,y-size*.47], [x+size*.1,y-size]);
  oval(ctx, x-size*.23, y-size*.55, size*.32, size*.13, '#67a969', .48);
  oval(ctx, x+size*.24, y-size*.69, size*.3, size*.12, '#8eb872', -.53);
}

function scenery(ctx, image, title, stage, progress) {
  ctx.fillStyle = gradient(ctx, 0, 0, 80, HEIGHT, '#dbeed2', '#769c6e', '#1f4939');
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  if (image.complete && image.naturalWidth) {
    const scale = Math.max(WIDTH / image.naturalWidth, HEIGHT / image.naturalHeight);
    const w = image.naturalWidth * scale;
    const h = image.naturalHeight * scale;
    ctx.drawImage(image, (WIDTH-w)/2, (HEIGHT-h)/2, w, h);
  }
  ctx.fillStyle = gradient(ctx, 0, 0, 25, HEIGHT, '#c2e8cc63', '#7fab74c2', '#204c41');
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  ctx.save();
  if (title) {
    ctx.translate(-65, 48);
    ctx.scale(1.30, 1.38);
  }
  const sunlight = ctx.createRadialGradient(286,65,2,286,65,117);
  sunlight.addColorStop(0, '#fff6c9e8');
  sunlight.addColorStop(1, '#fff6c900');
  oval(ctx, 286, 65, 117, 117, sunlight);
  for (const [x,y,s] of [[44,64,1],[342,48,.7],[365,110,.65],[133,41,.55]]) {
    oval(ctx, x,y,41*s,9*s,'#fffae777');
    oval(ctx, x+5*s,y-6*s,18*s,10*s,'#fffae766');
    oval(ctx, x-15*s,y-3*s,15*s,7*s,'#fffae766');
  }
  for (const [y, color, offset] of [[145,'#90b89d',0],[163,'#81aa86',32],[186,'#618f68',-25]]) {
    ctx.beginPath();
    ctx.moveTo(-70, y+15);
    ctx.bezierCurveTo(20+offset,y-50,115,y-32,195,y-1);
    ctx.bezierCurveTo(267,y+30,348+offset,y-65,500,y+1);
    ctx.lineTo(500,420);
    ctx.lineTo(-70,420);
    ctx.fillStyle = color;
    ctx.fill();
  }
  oval(ctx, 211,194,204,45,gradient(ctx, 180,152,220,241,'#a4bf77','#527c52','#3c6d55'));
  shape(ctx, gradient(ctx, 204,182,226,265,'#ead6a2','#b5a371','#578163'), [[201,184],[232,184],[244,195],[239,208],[298,255],[131,255],[192,215],[197,197]]);
  for (let i = 0; i < 16; i++) {
    const x = 37 + i * 25.5;
    const y = 151 + Math.sin(i * 2.81) * 8;
    oval(ctx, x, y, 5 + i%4 * 2, 10 + i%3 * 3, i%2 ? '#78a06e' : '#97b681');
  }
  const facelift = title ? 3 : progress;
  villa(ctx, facelift, stage, title);
  for (const [x,y,s,shade] of [[28,190,1.13,'#3c7659'],[78,200,.70,'#559166'],[393,185,1.25,'#386e58'],[352,199,.74,'#5a9364']]) {
    oval(ctx,x,y+7,23*s,5*s,'#244b3c48');
    line(ctx,'#775f40',4*s,[x,y+6],[x-1,y-25*s]);
    for (const [dx,dy,r] of [[-11,-19,14],[11,-22,15],[0,-34,18],[-8,-39,12]]) {
      oval(ctx,x+dx*s,y+dy*s,r*s,r*.88*s,gradient(ctx,x+dx*s,y+(dy-r)*s,x+dx*s,y+(dy+r)*s,'#a8c681',shade));
      oval(ctx,x+(dx-3)*s,y+(dy-5)*s,r*.43*s,r*.25*s,'#e5e9a84c',-.35);
    }
  }
  for (let i=0; i<43; i++) {
    const x = 12 + (i * 73.3) % 409;
    const y = 179 + (i * 31.7) % (title ? 84 : 43);
    if (x > 141 && x < 282 && y > 190) continue;
    line(ctx,'#325e4d80',1,[x,y+4],[x-1,y]);
    if (i%3 === 0 || facelift > 1) bloom(ctx,x,y,1.5+i%3*.7,['#ffcf9e','#f6a9a3','#fcf1b6','#e5b5dc'][i%4]);
    else oval(ctx,x,y,2,1,'#b9cf8d',-.5);
  }
  ctx.restore();
  const floorStart = title ? 298 : 146;
  const floorMid = title ? 530 : 328;
  const floor = ctx.createLinearGradient(0,floorStart,0,HEIGHT);
  floor.addColorStop(0,'#31594300');
  floor.addColorStop((floorMid-floorStart)/(HEIGHT-floorStart),'#315943');
  floor.addColorStop(1,'#224a3e');
  ctx.fillStyle = floor;
  ctx.fillRect(0,floorStart,WIDTH,HEIGHT-floorStart);
}

function villa(ctx, progress, stage, title) {
  const fresh = progress > 0 || stage >= 3;
  const garden = progress > 1 || stage >= 5;
  const lamps = progress > 2 || stage >= 7;
  const advanced = title || stage > 3;
  const roof = gradient(ctx, 119,65,126,129, fresh ? '#d68167' : '#bd8c70', fresh ? '#a95148' : '#8b6254', '#744743');
  const plaster = gradient(ctx, 122,114,135,190, fresh ? '#fff0cc' : '#e4d5ad', fresh ? '#d8b181' : '#bda981');
  const side = gradient(ctx, 257,109,307,190, '#e1be9a', '#aa8060');
  oval(ctx,217,191,127,16,'#2e59405e');
  shape(ctx,side,[[256,108],[294,117],[294,174],[260,190],[250,184]],'#916b54');
  box(ctx,115,105,150,82,2,plaster,'#a67b5a');
  box(ctx,92,128,44,55,1,plaster,'#ac865e');
  box(ctx,276,75,13,36,1,gradient(ctx,276,77,289,109,'#e6a484','#a76255'));
  box(ctx,274,72,17,6,2,'#6f4543');
  shape(ctx,roof,[[98,118],[126,81],[221,79],[259,65],[303,114],[287,128],[255,114]],'#694240');
  shape(ctx,roof,[[76,136],[100,109],[141,109],[159,136]],'#694240');
  for (const [y,l,r] of [[88,131,271],[95,124,278],[103,116,286],[111,110,294],[118,104,292],[120,94,145],[129,85,151]]) {
    line(ctx,'#733e406c',1.1,[l,y],[r,y]);
    for(let x = l+9+(y%3)*4; x<r-3; x+=14) line(ctx,'#ffb2916b',1,[x,y-4],[x-2,y-1]);
  }
  line(ctx,'#ffe1b9b0',1.4,[110,109],[131,83],[218,81],[257,67]);
  shape(ctx,plaster,[[160,122],[194,91],[228,122],[228,185],[160,185]],'#a97a57');
  line(ctx,'#774745',5,[157,122],[194,88],[231,122]);
  line(ctx,'#e69c7b',2,[156,119],[194,86],[232,119]);
  line(ctx,'#fff1c780',1.5,[118,164],[158,164]);
  line(ctx,'#fff1c780',1.5,[231,164],[265,164]);
  function windowAt(x,y,w,h) {
    const glass = gradient(ctx,x,y,x+w,y+h,'#83b49c','#3d6e66','#294e51');
    if (fresh) {
      box(ctx,x-5,y+1,5,h,1,'#6f9270');
      box(ctx,x+w,y+1,5,h,1,'#436f5b');
    }
    box(ctx,x,y,w,h,3,glass,'#fff0c9');
    shape(ctx,'#ddf9c458',[[x+2,y+3],[x+w-3,y+3],[x+2,y+h*.66]]);
    line(ctx,'#fff0c9',1.2,[x+w/2,y+1],[x+w/2,y+h-1]);
    line(ctx,'#fff0c9',1.1,[x+1,y+h*.46],[x+w-1,y+h*.46]);
    box(ctx,x-3,y+h, w+6,3,1,'#b48561');
    if (garden) {
      for (let i=0; i<4; i++) bloom(ctx,x+i*w/3,y+h-1,2.7,i%2?'#f8bdab':'#e68e8c');
    }
  }
  windowAt(128,130,18,22);
  windowAt(243,131,16,22);
  windowAt(186,107,16,18);
  windowAt(102,144,15,20);
  windowAt(272,133,13,21);
  box(ctx,178,145,33,42,[15,15,0,0],'#ebd3a6','#b98661');
  box(ctx,183,149,23,38,[11,11,0,0],gradient(ctx,183,150,206,185,fresh?'#719975':'#947653','#345c51'));
  line(ctx,'#d5d2a271',1,[188,184],[188,160],[192,155]);
  oval(ctx,201,171,1.7,1.7,'#f6cf83');
  box(ctx,174,184,42,4,1,'#c2a482');
  box(ctx,170,188,50,4,1,'#e2c59c');
  box(ctx,166,192,58,3,1,'#a98e6e');
  if (advanced || progress > 2) {
    for (const x of [157,231]) {
      shape(ctx,'#b57857',[[x-5,178],[x+6,178],[x+4,191],[x-3,191]]);
      sprig(ctx,x,180,16);
      bloom(ctx,x+1,164,4,'#ffeab0');
    }
    for (let i=0; i<9; i++) {
      const x = 244 + Math.sin(i*1.7)*7;
      const y = 176 + Math.cos(i*.67)*8;
      oval(ctx,x,y,5,2.5,'#6b9d6a',i);
      if(i%2) bloom(ctx,x,y-2,2.6,'#fac5b5');
    }
  }
  if (lamps) {
    for (const x of [168,220]) {
      const glow = ctx.createRadialGradient(x,154,0,x,154,15);
      glow.addColorStop(0,'#ffe192b0');
      glow.addColorStop(1,'#ffe19200');
      oval(ctx,x,154,15,15,glow);
      box(ctx,x-2.5,151,5,7,2,'#ffe5a3','#916543');
      line(ctx,'#90684d',1.5,[x-4,151],[x,148],[x+4,151]);
    }
  }
  if (stage >= 6) {
    for (const x of [117,272]) {
      box(ctx,x,181,31,7,2,'#987457');
      for (let i=0; i<5; i++) {
        sprig(ctx,x+4+i*5,183,7+i%2*4);
        bloom(ctx,x+4+i*5,174+i%3,2.6,i%2?'#f5baaa':'#ffe5ab');
      }
    }
  }
  if (!fresh) {
    line(ctx,'#a5997b',1,[121,169],[130,166],[132,171],[141,170]);
    line(ctx,'#a5997b',1,[222,139],[217,145],[220,150]);
  }
}

function tool(ctx, tier) {
  if (tier === 1 || tier === 2) {
    ctx.rotate(tier === 1 ? -.63 : .5);
    box(ctx,-4,-3,8,27,4,gradient(ctx,-4,0,4,22,'#ffcf87','#b36844','#784d3d'));
    if (tier === 1) {
      shape(ctx,'#577871',[[-12,-14],[7,-14],[14,-18],[14,-8],[7,-5],[-12,-5]]);
      box(ctx,-14,-16,9,14,2,gradient(ctx,-14,-16,-5,-2,'#dde6d1','#719491','#466461'));
      line(ctx,'#f6fff0b0',1.6,[-11,-14],[-11,-6]);
    } else {
      box(ctx,-10,-23,20,14,[4,4,2,2],gradient(ctx,-10,-23,10,-10,'#ffe3a4','#bc7a4d'));
      box(ctx,-10,-11,20,10,2,gradient(ctx,-10,-11,10,-1,'#e0ecca','#648e86'));
      for(let i=-6; i<=6; i+=4) line(ctx,'#8d5d49',1,[i,-21],[i,-16]);
      oval(ctx,0,18,1.25,1.25,'#633d37');
    }
  } else if (tier === 3) {
    box(ctx,-15,-12,30,31,5,gradient(ctx,-15,-12,16,19,'#f7e3a9','#d18e63','#8e5d4f'));
    box(ctx,-16,-13,32,7,3,'#8c9d83');
    box(ctx,-13,-17,26,6,3,'#f6f2c9');
    box(ctx,-10,-3,20,14,3,'#fff0d1');
    oval(ctx,0,4,6,4,'#d88468',-.4);
    line(ctx,'#fcecc5',1.4,[-11,-3],[-11,11]);
  } else {
    box(ctx,-8,-18,16,12,3,'#815743');
    box(ctx,-5,-15,10,8,2,'#f9d391');
    if (tier === 5) {
      line(ctx,'#456960',5,[3,-7],[15,-24]);
      oval(ctx,16,-24,5,5,'#93aca1');
      oval(ctx,16,-24,2.1,2.1,'#eac085');
      line(ctx,'#ad6247',7,[-10,-5],[-17,-21]);
    }
    box(ctx,-20,-10,40,26,5,gradient(ctx,-16,-10,10,20,'#e9ae73','#b36547','#7f4940'));
    box(ctx,-21,-10,42,12,4,gradient(ctx,0,-10,0,4,'#ffc88a','#af6149'));
    box(ctx,-4,-1,8,6,2,'#ffe5a1');
    line(ctx,'#ffc091',1.2,[-16,10],[16,10]);
  }
}

function flowers(ctx, tier) {
  if (tier === 1 || tier === 2) {
    sprig(ctx,0,15,30);
    if (tier === 2) bloom(ctx,3,-11,13,'#e9809a','#ffdda0');
    else {
      oval(ctx,-7,18,11,3,'#8b9a63');
      oval(ctx,4,17,8,3,'#6d875b');
    }
    return;
  }
  for (const [x,y,s] of [[-11,-9,14],[0,-17,19],[11,-10,14]]) {
    line(ctx,'#52875c',2,[0,8],[x,y]);
    oval(ctx,x*.64,y*.57,6,3,'#78a966',x/16);
    bloom(ctx,x,y,tier === 5 ? s*.52 : s*.43,x === 0?'#eb8e9b':'#f9b0a9');
  }
  if (tier === 3) {
    shape(ctx,gradient(ctx,-13,1,11,19,'#f4b18d','#af674e'),[[-14,1],[14,1],[10,20],[-10,20]]);
    box(ctx,-15,0,30,5,2,'#f6be99');
  } else if (tier === 4) {
    shape(ctx,gradient(ctx,-15,-3,11,20,'#fff5bf','#dca869'),[[-16,-3],[0,3],[16,-3],[4,22],[-4,22]]);
    box(ctx,-7,10,14,5,2,'#d9778e');
  } else {
    ctx.beginPath();
    ctx.ellipse(0,1,15,14,0,Math.PI,0);
    ctx.strokeStyle = '#805b45';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    shape(ctx,gradient(ctx,-14,4,14,20,'#f0c77b','#a1724b'),[[-17,3],[17,3],[12,20],[-12,20]]);
    for (const y of [8,12,16]) line(ctx,'#ffe3a18a',1,[-16+(y-8)*.29,y],[16-(y-8)*.29,y]);
    box(ctx,-18,2,36,4,2,'#edbd7f');
  }
}

function decor(ctx, tier) {
  if (tier === 1) {
    const ribbon = gradient(ctx,-15,-14,16,13,'#f6bcd6','#cf7da9','#8e547f');
    shape(ctx,ribbon,[[-1,3],[-4,18],[-10,12],[-16,15],[-9,-3],[9,-3],[17,15],[10,12],[4,18],[1,3]]);
    oval(ctx,-9,-4,11,8,ribbon,.48);
    oval(ctx,9,-4,11,8,ribbon,-.48);
    oval(ctx,0,-2,5,6,'#f2b2ce');
    oval(ctx,-11,-6,4,2,'#ffd6e1',.42);
  } else if (tier === 2) {
    ctx.rotate(-.22);
    box(ctx,-17,-15,34,30,10,gradient(ctx,-16,-15,16,14,'#ffdedf','#de9daf','#956286'),'#8c5b7c');
    box(ctx,-13,-11,26,22,8,'#ffc8d150','#f8cfd3');
    star(ctx,0,0,8,'#fff0bc');
  } else if (tier === 3) {
    box(ctx,-2,-9,4,24,2,'#ae8357');
    oval(ctx,0,17,13,4,'#99684c');
    shape(ctx,gradient(ctx,-11,-16,12,-1,'#fff4b8','#eeb78a','#bb7c71'),[[-9,-18],[9,-18],[16,2],[-16,2]],'#b77b6c');
    line(ctx,'#fff8cc',1.5,[-6,-16],[-8,-1]);
    oval(ctx,0,2,4,2,'#fff5b3');
  } else if (tier === 4) {
    box(ctx,-15,-18,30,36,[15,15,5,5],gradient(ctx,-15,-18,15,18,'#c99079','#8a5665','#644454'));
    oval(ctx,0,-2,11,11,'#ffe9b9');
    line(ctx,'#654653',1.8,[0,-9],[0,-2],[6,0]);
    box(ctx,-18,14,36,5,2,'#a46f70');
  } else {
    box(ctx,-17,-16,34,24,6,gradient(ctx,-16,-16,16,8,'#edd0dc','#be85a4','#956484'));
    box(ctx,-19,-1,38,13,4,gradient(ctx,0,-1,0,15,'#ffdddb','#aa7191'));
    box(ctx,-21,-6,6,16,3,'#be86a3');
    box(ctx,15,-6,6,16,3,'#be86a3');
    box(ctx,-15,10,4,8,1,'#724e63');
    box(ctx,11,10,4,8,1,'#724e63');
    line(ctx,'#ffe6db',1.5,[0,-13],[0,-3]);
  }
}

const drawItem = { tools: tool, flowers, decor };

export function paintTile(ctx, item, x, y, size, label = true) {
  const [light, base, dark] = FAMILIES[item.family].palette;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 66, size / 66);
  box(ctx,0,3,66,63,13,'#15352f70');
  box(ctx,0,0,66,62,13,gradient(ctx,4,1,59,64,light,base));
  box(ctx,2,2,62,58,11,'#ffffff00','#ffffff76');
  oval(ctx,24,8,16,4,'#fffdf152',-.12);
  oval(ctx,33,51,20,4,'#45334926');
  ctx.translate(33,32);
  ctx.save();
  ctx.shadowColor = '#3a2a3652';
  ctx.shadowBlur = 2;
  ctx.shadowOffsetY = 2;
  drawItem[item.family](ctx,item.tier);
  ctx.restore();
  if (label) {
    box(ctx,16,13,13,12,4,dark);
    ctx.fillStyle = '#fff9e8';
    ctx.font = 'bold 8px system-ui';
    ctx.textAlign = 'center';
    ctx.fillText(item.tier,22.5,22);
  }
  ctx.restore();
}

export function cellAt(x, y) {
  const col = Math.floor((x - GRID.x + 4) / GRID.pitch);
  const row = Math.floor((y - GRID.y + 4) / GRID.pitch);
  return col >= 0 && col < GRID.columns && row >= 0 && row < GRID.rows ? row * GRID.columns + col : -1;
}

function cellOrigin(cell) {
  return [GRID.x + cell % GRID.columns * GRID.pitch, GRID.y + Math.floor(cell / GRID.columns) * GRID.pitch];
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  backdrop.width = WIDTH;
  backdrop.height = HEIGHT;
  const image = new Image();
  image.src = './assets/bg.jpg';
  const tiles = new Map();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let stamp = '';
  let clock = 0;
  let shake = 0;
  let particles = [];
  let popups = [];
  const bumped = new Map();

  function resize() {
    const width = canvas.getBoundingClientRect().width;
    const next = Math.max(1, Math.min(2.5, width * devicePixelRatio / WIDTH));
    if (canvas.width === Math.round(WIDTH * next) && canvas.height === Math.round(HEIGHT * next)) return;
    canvas.width = Math.round(WIDTH * next);
    canvas.height = Math.round(HEIGHT * next);
  }

  function tile(item, x, y, size) {
    const token = item.family + item.tier;
    if (!tiles.has(token)) {
      const sprite = document.createElement('canvas');
      sprite.width = sprite.height = 132;
      const ink = sprite.getContext('2d');
      ink.scale(2, 2);
      paintTile(ink, item, 0, 0, GRID.tile);
      tiles.set(token, sprite);
    }
    ctx.drawImage(tiles.get(token), x, y, size, size);
  }

  function burst(cell, color, count) {
    const [x,y] = cellOrigin(cell);
    for (let i=0; i<count; i++) {
      const angle = Math.random() * 6.283;
      const speed = 35 + Math.random() * 120;
      const life = .38 + Math.random() * .4;
      particles.push({ x:x+33,y:y+33,vx:Math.cos(angle)*speed,vy:Math.sin(angle)*speed-35,
        life, max:life, r:2+Math.random()*5,color });
    }
  }

  function effects(events) {
    for (const event of events) {
      if (event.type === 'merge' || event.type === 'supply') {
        bumped.set(event.cell, clock);
        if (event.type === 'supply') continue;
        burst(event.cell, FAMILIES[event.family].palette[0], reducedMotion ? 3 : 18);
        const [x,y] = cellOrigin(event.cell);
        popups.push({ x:x+33, y:y+16, text:event.combo > 1 ? `+${event.points} · ×${event.combo}` : `+${event.points}`,life:1 });
        if (!reducedMotion) shake = event.combo > 2 ? 4 : 2;
      }
      if (event.type === 'order') {
        for (const cell of event.cells) burst(cell,'#ffe8a0',reducedMotion ? 4 : 26);
        popups.push({ x:WIDTH/2,y:314,text:`Order complete · +${event.points}`,life:1.2 });
        if (!reducedMotion) shake = 5;
      }
    }
  }

  function draw(state, pointer, dt, keyboardCell, pickedCell) {
    clock += dt;
    const title = state.phase === 'ready';
    const progress = state.order;
    const nextStamp = [title,state.level,progress,image.naturalWidth].join('/');
    if (stamp !== nextStamp) {
      scenery(backdrop.getContext('2d'), image, title, state.level, progress);
      stamp = nextStamp;
    }
    ctx.setTransform(canvas.width/WIDTH,0,0,canvas.height/HEIGHT,0,0);
    ctx.drawImage(backdrop,0,0);
    if (!reducedMotion) {
      for (let i=0; i<15; i++) {
        const x = (i*71.3 + clock*(8+i%3*3))%WIDTH;
        const y = (i*29.2)%(title?375:175) + 12 + Math.sin(i+clock*1.2)*10;
        star(ctx,x,y,1.4+i%3*.65,i%2?'#fff4c4aa':'#f8d8a877');
      }
    }
    if (!title) {
      ctx.save();
      shake *= Math.exp(-dt * 14);
      if (shake > .15) ctx.translate(Math.sin(clock*83)*shake,Math.cos(clock*72)*shake*.55);
      box(ctx,25,320,382,376,23,'#102e275f');
      box(ctx,24,316,384,379,22,gradient(ctx,24,316,408,698,'#a9bc91','#6c916e','#517b63'));
      box(ctx,26,318,380,375,21,'#ffffff00','#ecf4c780');
      const hover = pointer ? cellAt(pointer.x,pointer.y) : -1;
      state.board.forEach((item, cell) => {
        const [x,y] = cellOrigin(cell);
        const highlight = hover === cell && pointer.from !== cell || keyboardCell === cell;
        box(ctx,x,y,66,66,13,highlight ? '#d5d7a1' : '#305946', highlight ? '#fff5b8' : '#95b294');
        if (!item || pointer?.from === cell) {
          oval(ctx,x+33,y+33,2,2,'#d2ebad32');
          return;
        }
        const age = clock - (bumped.get(cell) ?? -1);
        const offset = age < .33 && !reducedMotion ? Math.sin(age/.33*Math.PI)*3 : 0;
        tile(item,x-offset,y-offset,GRID.tile+offset*2);
        if (keyboardCell === cell || pickedCell === cell) {
          box(ctx,x+1,y+1,64,63,13,'#ffffff00',pickedCell === cell ? '#2d684e' : '#fff6bb');
          if (pickedCell === cell) star(ctx,x+10,y+10,5,'#fff3b7');
        }
      });
      ctx.restore();
      if (pointer && state.board[pointer.from]) {
        tile(state.board[pointer.from],pointer.x-37,pointer.y-44,74);
      }
    }
    particles = particles.filter(p => {
      p.life -= dt;
      if (p.life <= 0) return false;
      p.x += p.vx*dt;
      p.y += p.vy*dt;
      p.vy += dt*130;
      ctx.globalAlpha = p.life/p.max;
      star(ctx,p.x,p.y,p.r,p.color);
      return true;
    });
    popups = popups.filter(p => {
      p.life -= dt;
      if (p.life <= 0) return false;
      if (!reducedMotion) p.y -= dt*27;
      ctx.globalAlpha = Math.min(p.life*3,1);
      ctx.textAlign = 'center';
      ctx.font = 'bold 17px system-ui';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#2c5141';
      ctx.strokeText(p.text,p.x,p.y);
      ctx.fillStyle = '#fff5bf';
      ctx.fillText(p.text,p.x,p.y);
      return true;
    });
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
    if (state.phase === 'paused' || state.phase === 'win' || state.phase === 'loss') {
      ctx.fillStyle = '#142c2470';
      ctx.fillRect(0,0,WIDTH,HEIGHT);
    }
  }

  return {
    resize, draw, effects,
    reset() { particles = []; popups = []; shake = 0; bumped.clear(); },
  };
}
