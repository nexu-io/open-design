import { FRONT, HEIGHT, LANES, PALETTE, UNITS, WIDTH, laneX } from './config.js';

const X = WIDTH / 2;
const tau = Math.PI * 2;
const rand = n => { const value = Math.sin(n * 12.9898 + 7.23) * 43758.5453; return value - Math.floor(value); };

function poly(ctx, points, fill, stroke) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function line(ctx, points, color, width = 1) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.lineWidth = 1;
}

function oval(ctx, x, y, rx, ry, color) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, tau);
  ctx.fillStyle = color;
  ctx.fill();
}

function gradient(ctx, y0, y1, ...colors) {
  const brush = ctx.createLinearGradient(0, y0, 0, y1);
  colors.forEach((color, index) => brush.addColorStop(index / (colors.length - 1), color));
  return brush;
}

function glow(ctx, x, y, radius, color) {
  const brush = ctx.createRadialGradient(x, y, 0, x, y, radius);
  brush.addColorStop(0, color);
  brush.addColorStop(1, 'transparent');
  ctx.fillStyle = brush;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function tower(ctx, x, y, width, height, scheme, spire = true) {
  const r = width / 2;
  const roof = y - height;
  const depth = width * 0.24;
  poly(ctx, [[x-r,y],[x+r,y],[x+r+depth,y-depth],[x+r+depth,roof-depth],[x-r+depth,roof-depth],[x-r,roof]], '#101b25', '#09121a');
  poly(ctx, [[x-r,y],[x+r,y],[x+r,roof],[x-r,roof]], gradient(ctx, roof, y, scheme.stone, '#213238', '#111b25'));
  poly(ctx, [[x+r,y],[x+r+depth,y-depth],[x+r+depth,roof-depth],[x+r,roof]], '#15242e', '#29383c');
  line(ctx, [[x-r+1,y],[x-r+1,roof]], '#8e9e8c66');
  for (let row = 1; row < height / 8; row++) {
    const by = roof + row * 8;
    line(ctx, [[x-r,by],[x+r,by],[x+r+depth,by-depth]], '#0d181e86');
    const bx = x - r + ((row % 2) + 1) * width / 3;
    line(ctx, [[bx, by], [bx, by + 7]], '#152128a8');
  }
  for (const wy of [roof + 13, y - 12]) {
    if (wy > y - 5) continue;
    glow(ctx, x, wy, 12, scheme.glow);
    poly(ctx, [[x-4,wy+4],[x+4,wy+4],[x+4,wy-3],[x,wy-8],[x-4,wy-3]], '#111b24');
    line(ctx, [[x,wy-4],[x,wy+2]], scheme.light, 2);
  }
  if (spire) {
    poly(ctx, [[x-r-4,roof],[x+r+5,roof],[x+depth+2,roof-width*1.45]], gradient(ctx, roof-width, roof, scheme.roof, '#202632'), '#101820');
    poly(ctx, [[x+r+5,roof],[x+r+depth+5,roof-depth],[x+depth+2,roof-width*1.45]], scheme.shade);
    line(ctx, [[x-r-4,roof],[x+depth+2,roof-width*1.45],[x+r+depth+5,roof-depth]], '#c6ba9688');
    for (let i = 1; i < 5; i++) {
      const p = i / 5;
      line(ctx, [[x+depth+2+(x-r-4-x-depth-2)*p,roof-width*1.45*(1-p)],
        [x+depth+2+(x+r+5-x-depth-2)*p,roof-width*1.45*(1-p)]], '#111b255e');
    }
    oval(ctx, x+depth+2, roof-width*1.45, 2.5, 2.5, PALETTE.gold);
  } else {
    ctx.fillStyle = scheme.stone;
    for (let i = 0; i < 3; i++) ctx.fillRect(x-r+i*width/3, roof-5, width/5, 6);
  }
}

const FORTS = {
  enemy: { stone: '#77706a', roof: '#9a4f3f', shade: '#522d36', light: '#ffd28f', glow: '#ff9b5055' },
  ally: { stone: '#698477', roof: '#388981', shade: '#244e58', light: '#bcffdf', glow: '#61ffe855' },
};

function stronghold(ctx, y, side) {
  const scheme = FORTS[side];
  const scale = side === 'enemy' ? 0.91 : 0.94;
  ctx.save();
  ctx.translate(X,y);
  ctx.scale(scale,side === 'enemy' ? scale * 0.86 : scale);
  oval(ctx, 0, -2, 115, 25, '#090f18bb');
  poly(ctx, [[-117,-4],[-83,10],[83,10],[115,-6],[84,-27],[-85,-27]], gradient(ctx,-26,10,'#506360','#24363c'), '#8a8e796e');
  tower(ctx, -64, -25, 26, 43, scheme);
  tower(ctx, 59, -24, 27, 49, scheme);
  tower(ctx, -26, -30, 36, 65, scheme);
  tower(ctx, 18, -30, 37, 77, scheme);
  tower(ctx, 1, -12, 36, 47, scheme, false);
  ctx.fillStyle = gradient(ctx,-28,6,scheme.stone,'#23333a');
  ctx.fillRect(-77,-28,154,31);
  for (let i = -75; i <= 70; i += 12) ctx.fillRect(i,-34,7,10);
  line(ctx,[[-77,-24],[77,-24]],'#9b9e8580');
  for (let i = -63; i <= 65; i += 13) {
    line(ctx,[[i,-18],[i,-13],[i+6,-13],[i+6,-7]],'#152428');
  }
  for (const x of [-38, 0, 38]) {
    poly(ctx, [[x-11,5],[x+11,5],[x+11,-10],[x,-21],[x-11,-10]], '#121b25', '#a39a776f');
    glow(ctx,x,-2,19,scheme.glow);
    line(ctx, [[x-6,4],[x-6,-9],[x,-15],[x+6,-9],[x+6,4]], scheme.shade, 2);
  }
  tower(ctx,-83,5,24,37,scheme,false);
  tower(ctx,82,4,25,38,scheme,false);
  for (const x of [-56,56]) {
    poly(ctx,[[x-5,-24],[x+5,-24],[x+5,-5],[x,0],[x-5,-5]],scheme.roof,'#e8c6866e');
    poly(ctx,[[x,-19],[x+3,-14],[x,-10],[x-3,-14]],PALETTE.gold);
  }
  ctx.restore();
}

function cypress(ctx, x, y, size, seed) {
  oval(ctx,x+2,y, size*0.65,size*0.2,'#080f15b0');
  const full = size * (2.2 + rand(seed) * 1.4);
  ctx.fillStyle = '#303532';
  ctx.fillRect(x-1,y-full*0.62,2,full*0.68);
  for (let i = 0; i < 3; i++) {
    const base = y - i * full * 0.20;
    const span = size * (0.59 - i * 0.09);
    const tip = base - full * 0.64;
    poly(ctx,[[x-span,base],[x-3,base+size*0.14],[x+span,base-2],[x+1,tip]], i === 1 ? '#203d39' : '#1b3333');
    poly(ctx,[[x-span,base],[x,base-5],[x+1,tip]],'#4c6a4e72');
  }
}

function terrain(ctx, tint) {
  const edges = [-0.5, 0.5, 1.5, 2.5];
  const limits = [184, 633];
  for (let n = 0; n < 3; n++) {
    const left = edges[n];
    const right = edges[n+1];
    poly(ctx, [[laneX(left,limits[0]),limits[0]],[laneX(right,limits[0]),limits[0]],
      [laneX(right,limits[1]),limits[1]],[laneX(left,limits[1]),limits[1]]],
    gradient(ctx,184,633,n === 1 ? '#6d6660' : '#605d56','#504f47','#314342','#374d48'), '#172e32');
  }
  for (let y = 189, row = 0; y < 630; y += 7 + (y-185)*0.024, row++) {
    const step = 7 + (y-185)*0.024;
    for (let i = 0; i < 15; i++) {
      const lane = -0.5 + i/5;
      const seed = y * 15 + i;
      const offset = (row % 2) * 0.07;
      const start = Math.min(2.5, lane + offset);
      const end = Math.min(2.5, start+0.186);
      if (i === 0 && offset) {
        poly(ctx,[[laneX(-0.5,y),y],[laneX(start,y),y],[laneX(start,y+step-1),y+step-1],[laneX(-0.5,y+step-1),y+step-1]],'#a5ad8f29');
      }
      poly(ctx, [[laneX(start,y),y],[laneX(end,y),y],[laneX(end,y+step-1),y+step-1],[laneX(start,y+step-1),y+step-1]],
        rand(seed) > 0.67 ? '#c1be9b1c' : '#15262826');
      if (rand(seed+80) > 0.83) line(ctx,[[laneX(start,y),y],[laneX(end,y),y]],'#c7c3a430');
    }
  }
  for (const edge of edges) {
    const outer = edge === -0.5 || edge === 2.5;
    line(ctx, limits.map(y => [laneX(edge,y),y]), outer ? '#8f9d816b' : '#d4d6a647', outer ? 2.5 : 1.2);
  }
  for (const side of [-1,1]) {
    const edge = 1 + side * 1.5;
    const bank = edge + side * 0.15;
    poly(ctx,[[laneX(edge,190),190],[laneX(bank,196),202],[laneX(bank,627),638],[laneX(edge,633),633]],gradient(ctx,190,638,'#687870','#283a40','#122b30'),'#71816c70');
    for (let y = 205; y < 629; y += 12) {
      line(ctx,[[laneX(edge,y),y],[laneX(bank,y+4),y+7]],'#111f2a');
    }
  }
  for (let i = 0; i < 130; i++) {
    const y = 173 + rand(i+400)*467;
    const side = i % 2 ? 1 : -1;
    const x = laneX(1 + side*1.56,y) + side * (4 + rand(i+700)*69);
    const size = 2 + rand(i+900)*13;
    poly(ctx,[[x-size,y],[x-size*0.35,y-size*0.65],[x+size*0.56,y-size*0.81],[x+size,y-1],[x+size*0.30,y+4]], i%3 ? '#283e3c' : '#384a40','#16292d');
    line(ctx,[[x-size,y],[x-size*0.35,y-size*0.65],[x+size*0.56,y-size*0.81]],'#74847161');
  }
  for (let i = 0; i < 38; i++) {
    const y = 155 + i*12.5;
    const side = i%2 ? -1 : 1;
    const x = laneX(1 + side*1.53,y) + side*(9+rand(i+300)*38);
    cypress(ctx,x,y,5+rand(i+200)*9,i);
  }
  for (const y of [251, 353, 453, 566]) {
    for (const side of [-1,1]) {
      const x = laneX(1+side*1.55,y);
      ctx.fillStyle = '#19262a';
      ctx.fillRect(x-2,y-12,4,13);
      ctx.fillStyle = '#a79d78';
      ctx.fillRect(x-4,y-13,8,3);
      glow(ctx,x,y-14,19,tint+'68');
      oval(ctx,x,y-15,2.5,3.5,'#ffe7b0');
    }
  }
}

function drawBackground(ctx, image, tint, title) {
  ctx.fillStyle = gradient(ctx,0,HEIGHT,'#152834','#3a4b48','#131e28','#080e18');
  ctx.fillRect(0,0,WIDTH,HEIGHT);
  if (image.complete && image.naturalWidth) {
    const scale = Math.max(WIDTH/image.naturalWidth,HEIGHT/image.naturalHeight);
    const w = image.naturalWidth*scale;
    const h = image.naturalHeight*scale;
    ctx.drawImage(image,(WIDTH-w)/2,(HEIGHT-h)/2,w,h);
  }
  ctx.fillStyle = gradient(ctx,0,HEIGHT,'#07121eb0','#13253314','#08131be5','#08121b');
  ctx.fillRect(0,0,WIDTH,HEIGHT);
  glow(ctx, X+63,title ? 320 : 167,218,tint+'63');
  for (let i = 0; i < 4; i++) {
    const y = (title ? 318 : 158) + i*26;
    const peaks = Array.from({ length: 14 }, (_, j) => [j*34-26,y-rand(i*45+j+92)*(68-i*9)]);
    poly(ctx,[[-30,y+155],...peaks,[420,y+155]],['#26353c77','#25373cbb','#26393bef','#1a2c32'][i]);
    line(ctx,peaks,i === 1 ? tint+'60' : '#7b999551');
    for (let j = 1; j < peaks.length - 1; j++) {
      const [px, py] = peaks[j];
      const [nx, ny] = peaks[j+1];
      if (py < ny) poly(ctx,[[px,py],[nx,ny],[nx-11,ny+28],[px+8,py+36]],i%2 ? '#9db6a91c' : tint+'1c');
    }
  }
  ctx.save();
  if (title) {
    ctx.translate(0,222);
    ctx.scale(1,0.73);
  }
  terrain(ctx,tint);
  stronghold(ctx,179,'enemy');
  stronghold(ctx,654,'ally');
  ctx.restore();
  const shade = ctx.createRadialGradient(X,425,135,X,410,430);
  shade.addColorStop(0,'transparent');
  shade.addColorStop(1,'#060c14d9');
  ctx.fillStyle = shade;
  ctx.fillRect(0,0,WIDTH,HEIGHT);
  if (title) {
    ctx.fillStyle = gradient(ctx,0,HEIGHT,'#070e1790','#07121c03','#08162020','#070e17eb');
    ctx.fillRect(0,0,WIDTH,HEIGHT);
  }
}

export function drawGlyph(ctx, type, color = '#f3d194') {
  if (type === 'crest') {
    poly(ctx, [[-14,-12],[0,-17],[14,-12],[13,5],[0,17],[-13,5]], '#172c37', color);
    poly(ctx, [[0,-12],[8,1],[0,11],[-8,1]], color);
    poly(ctx, [[0,-6],[4,1],[0,6],[-4,1]], '#16303a');
    line(ctx,[[-22,-6],[-17,3],[-22,10]],color,1.3);
    line(ctx,[[22,-6],[17,3],[22,10]],color,1.3);
  } else if (type === 'volley') {
    for (const shift of [-8,0,8]) {
      line(ctx,[[shift-7,9],[shift+4,-8],[shift-1,-6]],color,1.7);
      line(ctx,[[shift+4,-8],[shift+4,-2]],color,1.7);
    }
  } else if (type === 'rally') {
    poly(ctx,[[-8,-10],[9,-10],[5,-5],[9,0],[-8,0]],color);
    line(ctx,[[-9,12],[-9,-12]],color,2);
    line(ctx,[[-4,8],[8,8],[3,4]],color,1.5);
  } else if (type === 'pause') {
    ctx.fillStyle = color;
    ctx.fillRect(-5,-8,3,16);
    ctx.fillRect(2,-8,3,16);
  } else if (type === 'sound' || type === 'muted') {
    poly(ctx,[[-10,-4],[-5,-4],[1,-9],[1,9],[-5,4],[-10,4]],color);
    const points = type === 'sound' ? [[5,-6],[9,-3],[9,3],[5,6]] : [[5,-4],[11,4]];
    line(ctx,points,color,1.5);
    if (type === 'muted') line(ctx,[[11,-4],[5,4]],color,1.5);
  } else {
    drawTroop(ctx, { type, side: 'ally', moving: false, attack: 0, flash: 0 }, 0);
  }
}

function drawTroop(ctx, unit, time) {
  const faction = PALETTE[unit.side];
  const facing = unit.side === 'ally' ? 1 : -1;
  const step = unit.moving ? Math.sin(time*15 + (unit.id ?? 0))*2.5 : 0;
  ctx.save();
  ctx.scale(facing,1);
  oval(ctx,0,12,unit.type === 'siege' ? 19 : 13,5,'#080e15b8');
  if (unit.type === 'siege') {
    poly(ctx,[[-15,0],[-12,-6],[12,-6],[17,1],[15,9],[-15,9]],gradient(ctx,-7,12,'#b89460','#594838','#242733'),'#171c25');
    for (const x of [-10,11]) {
      oval(ctx,x,8,5,6,'#202933');
      oval(ctx,x,8,3.7,4.2,'#80684b');
      line(ctx,[[x-2,6],[x+2,10],[x,8],[x+2,6],[x-2,10]],'#252b31');
    }
    const angle = unit.attack > 0 ? 14 : 8;
    poly(ctx,[[-10,-6],[-8,-10],[angle,-24],[angle+2,-19],[2,-8]],'#c4935b','#412e30');
    oval(ctx,angle,-22,5,4,'#6f7d7a');
    oval(ctx,angle-1,-23,2.7,1.4,'#acafa1');
    poly(ctx,[[-11,0],[0,-9],[11,0],[0,6]],faction.cloth,'#25363a');
    poly(ctx,[[0,-5],[4,0],[0,3],[-4,0]],faction.bright);
  } else {
    const archer = unit.type === 'archer';
    line(ctx,[[-5,3],[-6,11+step]],'#162730',5);
    line(ctx,[[5,3],[6,11-step]],'#162730',5);
    line(ctx,[[-7,11+step],[-3,11+step]],'#82988f',2);
    line(ctx,[[5,11-step],[9,11-step]],'#82988f',2);
    poly(ctx,[[-9,-7],[-3,-11],[6,-7],[10,8],[-9,10],[-12,2]],gradient(ctx,-9,10,faction.bright,faction.cloth,faction.dark),'#172830');
    line(ctx,[[-7,-2],[5,-1],[9,3]],'#1c292d',2);
    poly(ctx,[[-7,-9],[-7,-16],[-2,-21],[4,-20],[8,-15],[6,-8],[1,-5]],gradient(ctx,-20,-5,archer ? faction.cloth : '#e5e9d8',archer ? faction.dark : '#49616c'),'#14232b');
    line(ctx,[[0,-13],[7,-13]],'#172531',2.3);
    line(ctx,[[3,-13],[6,-13]],faction.bright);
    if (archer) {
      const shift = unit.attack > 0 ? 3 : 0;
      ctx.beginPath();
      ctx.moveTo(14+shift,-15);
      ctx.quadraticCurveTo(29+shift,-3,14+shift,9);
      ctx.strokeStyle = '#e1b881';
      ctx.lineWidth = 2.2;
      ctx.stroke();
      line(ctx,[[14+shift,-15],[12, -3],[14+shift,9]],'#f3e0ab');
      line(ctx,[[10,-4],[22+shift,-6]],'#deecb6');
    } else {
      const sword = unit.attack > 0 ? 10 : 0;
      line(ctx,[[9,-2],[15+sword,-19+sword]],'#0b1923',4);
      line(ctx,[[10,-4],[15+sword,-19+sword]],'#e5e9d4',2);
      line(ctx,[[7,-5],[14,-2]],'#d6a66f',2);
      poly(ctx,[[-15,-9],[-4,-7],[-3,3],[-9,10],[-16,1]],gradient(ctx,-9,10,faction.bright,faction.cloth,faction.dark),'#273639');
      poly(ctx,[[-10,-5],[-6,0],[-10,5],[-13,0]],'#e5d4a1');
    }
  }
  if (unit.flash > 0) glow(ctx,0,-4,21,'#fff4b979');
  ctx.restore();
}

export class Renderer {
  constructor(canvas, reducedMotion) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = WIDTH * 2;
    this.backdrop.height = HEIGHT * 2;
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.image.addEventListener('load', () => { this.scene = ''; });
    this.reducedMotion = reducedMotion;
    this.scene = '';
    this.clock = 0;
    this.clear();
  }

  clear() {
    this.particles = [];
    this.effects = [];
    this.shake = 0;
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const density = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1,Math.round(rect.width*density));
    const h = Math.max(1,Math.round(rect.height*density));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  add(events) {
    for (const event of events) {
      const { kind, side, x, y } = event;
      const color = PALETTE[side]?.bright ?? PALETTE.gold;
      const life = { spawn: 0.65, fall: 1.12, strike: 0.28, gate: 0.53, volley: 0.8, rally: 0.85, win: 1.6, loss: 1.6 }[kind];
      if (!life) continue;
      this.effects.push({ ...event, life, age: 0, color });
      const count = { spawn: 12, fall: 19, strike: 5, gate: 13, volley: 30, rally: 26, win: 54, loss: 45 }[kind];
      for (let i = 0; i < (this.reducedMotion.matches ? count/3 : count); i++) {
        const angle = Math.random()*tau;
        const speed = 17 + Math.random()*75;
        this.particles.push({ x, y, dx: Math.cos(angle)*speed, dy: Math.sin(angle)*speed-35,
          age: 0, life: 0.25+Math.random()*0.8, size: 0.6+Math.random()*2.8, color });
      }
      if (['gate','volley','win','loss'].includes(kind)) this.shake = Math.max(this.shake,kind === 'gate' ? 2.8 : 6);
    }
    if (this.particles.length > 360) this.particles.splice(0, this.particles.length - 360);
  }

  render(game, dt) {
    const ctx = this.ctx;
    const title = game.phase === 'title';
    const active = game.phase !== 'paused';
    const scene = `${title}:${game.stage.tint}`;
    if (scene !== this.scene) {
      const bg = this.backdrop.getContext('2d');
      bg.setTransform(2,0,0,2,0,0);
      drawBackground(bg,this.image,game.stage.tint,title);
      this.scene = scene;
    }
    ctx.setTransform(this.canvas.width/WIDTH,0,0,this.canvas.height/HEIGHT,0,0);
    ctx.drawImage(this.backdrop,0,0,WIDTH,HEIGHT);
    if (active) this.clock += dt;
    if (active) this.shake = Math.max(0,this.shake-dt*15);
    ctx.save();
    if (this.shake && !this.reducedMotion.matches) {
      ctx.translate(Math.sin(this.clock*157)*this.shake,Math.cos(this.clock*137)*this.shake*0.62);
      ctx.drawImage(this.backdrop,-8,-8,WIDTH+16,HEIGHT+16);
    }
    this.ambient(ctx,game.stage.tint,title);
    if (title) {
      for (let i = 0; i < 10; i++) {
        const sceneY = 345 + (this.reducedMotion.matches ? i*27 : (this.clock*(21+i%4)+i*29)%251);
        const y = 222 + sceneY*0.73;
        const lane = i%3;
        this.squad(ctx,{ id: i, type: ['knight','archer','siege'][i%3], side: i%2 ? 'ally' : 'enemy',
          lane, y, moving: !this.reducedMotion.matches }, laneX(lane,sceneY),y,0.77,false);
      }
    } else {
      this.highlight(ctx,game);
      for (const unit of [...game.units].sort((a,b) => a.y-b.y)) {
        if (unit.hp > 0) this.squad(ctx,unit,laneX(unit.lane,unit.y),unit.y,0.59+(unit.y-FRONT.enemy)*0.00104,true,game.time < game.rallyUntil);
      }
      this.paintEffects(ctx,active ? dt : 0);
    }
    ctx.restore();
  }

  ambient(ctx, tint, title) {
    const y = title ? 345 : 177;
    glow(ctx, X-30, y, 102, tint+'2d');
    const time = this.reducedMotion.matches ? 0 : this.clock;
    for (let i = 0; i < 42; i++) {
      const x = (rand(i+20)*WIDTH + time*(3+i%4))%WIDTH;
      const py = 165+(rand(i+90)*476-time*(4+i%5)%476+476)%476;
      const fade = 0.21+Math.sin(time*1.8+i)*0.17;
      ctx.globalAlpha = fade;
      oval(ctx,x,py,0.55+rand(i)*1.25,0.8,tint);
    }
    ctx.globalAlpha = 1;
  }

  highlight(ctx, game) {
    const { lane } = game;
    const edge = (offset,y) => laneX(lane+offset,y);
    const a = 217, b = 624;
    poly(ctx,[[edge(-0.49,a),a],[edge(0.49,a),a],[edge(0.49,b),b],[edge(-0.49,b),b]],
      gradient(ctx,a,b,'#a9fff105','#86ffdc10','#63f9da34'));
    for (const sign of [-1,1]) {
      line(ctx,[[edge(sign*0.485,a),a],[edge(sign*0.485,b),b]],gradient(ctx,a,b,'#a9fff16b','#83e6cd35','#9affdfdf'),1.5);
    }
    for (let i = 0; i < LANES.length; i++) {
      const x = laneX(i,660);
      const on = i === lane;
      oval(ctx,x,666,on ? 34 : 30,15,on ? '#123b3b' : '#15242d');
      poly(ctx,[[x-3,647],[x,644],[x+3,647],[x,650]],on ? '#a9fff1' : '#7d9293');
      ctx.textAlign = 'center';
      ctx.font = '700 9px system-ui';
      ctx.fillStyle = on ? '#c8fff1' : '#aebcbe';
      ctx.fillText(LANES[i].toUpperCase(),x,670);
    }
  }

  squad(ctx, unit, x, y, scale, health, rallied) {
    ctx.save();
    ctx.translate(x,y);
    ctx.scale(scale,scale);
    if (rallied && unit.side === 'ally') oval(ctx,0,9,26,11,'#80ffc545');
    if (unit.type !== 'siege') {
      ctx.save();
      ctx.globalAlpha = 0.82;
      ctx.translate(13,4);
      ctx.scale(0.72,0.72);
      drawTroop(ctx,unit,this.reducedMotion.matches ? 0 : this.clock);
      ctx.restore();
    }
    drawTroop(ctx,unit,this.reducedMotion.matches ? 0 : this.clock);
    if (health) {
      ctx.fillStyle = '#0b1b22';
      ctx.fillRect(-13,-32,29,4);
      ctx.fillStyle = PALETTE[unit.side].bright;
      ctx.fillRect(-12,-31,27*unit.hp/unit.maxHp,2);
    }
    ctx.restore();
  }

  paintEffects(ctx, dt) {
    for (const fx of this.effects) {
      fx.age += dt;
      const p = Math.min(1,fx.age/fx.life);
      ctx.globalAlpha = 1-p;
      if (['spawn','rally','gate','win','loss'].includes(fx.kind)) {
        const r = 8+p*(fx.kind === 'rally' ? 116 : 45);
        ctx.beginPath();
        ctx.ellipse(fx.x,fx.y,r,r*0.42,0,0,tau);
        ctx.strokeStyle = fx.color;
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.lineWidth = 1;
        glow(ctx,fx.x,fx.y,r*1.3,fx.color+'72');
      }
      if ((fx.kind === 'strike' || fx.kind === 'gate') && fx.type !== 'knight') {
        const x = fx.fromX+(fx.x-fx.fromX)*p;
        const y = fx.fromY+(fx.y-fx.fromY)*p-Math.sin(p*Math.PI)*34;
        line(ctx,[[x,y+14],[x,y]],fx.color,fx.type === 'siege' ? 4 : 1.5);
        glow(ctx,x,y,13,fx.color+'9b');
      }
      if (fx.kind === 'volley') {
        for (let i = 0; i < 13; i++) {
          const y = 230+rand(i+11)*319-(1-p)*110;
          const x = laneX(fx.lane,y)+(rand(i+34)-0.5)*44;
          line(ctx,[[x-11,y-28],[x,y]],fx.color,1.9);
        }
      }
      if ((fx.kind === 'fall' && fx.combo) || fx.kind === 'gate') {
        ctx.font = '900 13px system-ui';
        ctx.textAlign = 'center';
        const label = fx.kind === 'gate' ? `−${fx.damage}` : fx.combo > 1 ? `×${fx.combo}  +${fx.combo*100}` : '+100';
        ctx.strokeStyle = '#0a1824';
        ctx.lineWidth = 3;
        ctx.strokeText(label,fx.x,fx.y-21-p*30);
        ctx.fillStyle = fx.kind === 'fall' ? PALETTE.gold : fx.color;
        ctx.fillText(label,fx.x,fx.y-21-p*30);
        ctx.lineWidth = 1;
      }
    }
    this.effects = this.effects.filter(fx => fx.age < fx.life);
    for (const part of this.particles) {
      part.age += dt;
      part.x += part.dx*dt;
      part.y += part.dy*dt;
      part.dy += 92*dt;
      ctx.globalAlpha = Math.max(0,1-part.age/part.life);
      ctx.fillStyle = part.color;
      ctx.fillRect(part.x,part.y,part.size,part.size);
    }
    this.particles = this.particles.filter(part => part.age < part.life);
    ctx.globalAlpha = 1;
  }
}
