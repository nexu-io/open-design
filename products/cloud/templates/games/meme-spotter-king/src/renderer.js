import { ICON_NAMES, PALETTES, SCENE, VIEW } from './config.js';

const TAU = Math.PI * 2;
const INK = '#382340';
const CREAM = '#fff2ce';
const GOLD = '#ffdb68';
const PINK = '#fb869d';
const MINT = '#a4ecd1';
const BLUE = '#9dd9f7';
const { width: W, height: H } = VIEW;

function gradient(ctx, y, h, ...colors) {
  const fill = ctx.createLinearGradient(0, y, 0, y + h);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function paint(ctx, fill, stroke, width = 2.5) {
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function box(ctx, x, y, w, h, r, fill, stroke, lineWidth) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  paint(ctx, fill, stroke, lineWidth);
}

function oval(ctx, x, y, rx, ry, fill, stroke, angle = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  paint(ctx, fill, stroke);
}

function polygon(ctx, points, fill, stroke) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  paint(ctx, fill, stroke);
}

function line(ctx, points, stroke = INK, width = 2.5) {
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  paint(ctx, null, stroke, width);
}

function label(ctx, text, x, y, size, color = INK, align = 'center', weight = 850) {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function star(ctx, x, y, radius, color, points = 4) {
  polygon(ctx, Array.from({ length: points * 2 }, (_, i) => {
    const a = i * Math.PI / points - Math.PI / 2;
    const r = i % 2 ? radius * 0.32 : radius;
    return [x + r * Math.cos(a), y + r * Math.sin(a)];
  }), color);
}

function icon(ctx, kind, x, y, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const rect = (x, y, w, h, r, fill, edge = INK) => box(ctx, x, y, w, h, r, fill, edge);
  const disc = (x, y, rx, ry, fill, edge = INK) => oval(ctx, x, y, rx, ry, fill, edge);
  const poly = (points, fill) => polygon(ctx, points, fill, INK);
  const stroke = (points, color, width) => line(ctx, points, color, width);
  switch (kind) {
    case 'receipt':
    case 'ticket':
      poly([[-15,-20],[14,-20],[14,-12],[10,-8],[14,-4],[14,20],[7,17],[0,20],[-7,17],[-15,20]], kind === 'ticket' ? PINK : CREAM);
      stroke([[-8,-10],[5,-10]]);
      stroke([[-8,-2],[7,-2]]);
      stroke([[-8,6],[1,6]]);
      break;
    case 'cup':
      disc(13, 1, 10, 8, GOLD);
      poly([[-17,-11],[16,-11],[12,15],[-12,15]], BLUE);
      disc(-1,-11,16,5,CREAM);
      disc(-1,-11,10,2.5,'#7c4263',null);
      star(ctx,-1,3,6,CREAM);
      break;
    case 'cake':
      poly([[-19,-5],[6,-18],[20,-4],[20,14],[-19,14]], PINK);
      stroke([[-19,-4],[20,-4]], CREAM, 4);
      stroke([[-16,6],[17,6]], GOLD, 3);
      disc(6,-16,4,4,'#ff5f80');
      break;
    case 'clock':
    case 'coin':
    case 'medal':
      if (kind === 'medal') poly([[-12,-21],[1,-21],[6,-9],[12,-21],[20,-21],[11,3],[-5,3]], PINK);
      disc(0,kind === 'medal' ? 7 : 0,18,18,kind === 'clock' ? CREAM : GOLD);
      if (kind === 'clock') {
        stroke([[0,-11],[0,0],[8,4]]);
        disc(0,0,2.5,2.5,INK,null);
      } else {
        disc(0,kind === 'medal' ? 7 : 0,13,13,'#ffb749','#aa5f45');
        star(ctx,0,kind === 'medal' ? 7 : 0,10,CREAM,5);
      }
      break;
    case 'plant':
      disc(-8,-12,7,12,MINT);
      disc(8,-14,7,11,'#67c8a8');
      stroke([[0,0],[0,-13]]);
      poly([[-14,-1],[14,-1],[10,18],[-10,18]],'#ec8b72');
      rect(-16,-4,32,7,3,GOLD);
      break;
    case 'bag':
    case 'box':
      if (kind === 'bag') disc(0,-11,9,10,'#ac6889');
      rect(-18,-9,36,26,5,kind === 'bag' ? PINK : '#c58df0');
      rect(-20,-11,40,10,3,kind === 'bag' ? '#ffbcb4' : '#ebbbfa');
      rect(-4,-5,8,12,2,GOLD);
      break;
    case 'glasses':
    case 'mask':
      stroke([[-9,0],[9,0]], INK, 4);
      rect(-23,-8,19,16,5,kind === 'mask' ? '#b887ef' : '#565985');
      rect(4,-8,19,16,5,kind === 'mask' ? '#b887ef' : '#565985');
      stroke([[-19,-3],[-11,-3]], BLUE);
      stroke([[9,-3],[17,-3]], BLUE);
      break;
    case 'crown':
      poly([[-19,12],[-24,-10],[-11,-4],[0,-17],[11,-4],[24,-10],[19,12]],GOLD);
      rect(-19,8,38,8,3,'#ffad61');
      disc(0,2,4,4,PINK);
      break;
    case 'mic':
    case 'brush':
    case 'mirror':
      ctx.rotate(-0.34);
      rect(-4,-3,8,23,3,kind === 'mic' ? '#bc91ee' : PINK);
      disc(0,-9,kind === 'mirror' ? 13 : 8,12,kind === 'mic' ? '#624777' : kind === 'brush' ? GOLD : BLUE);
      stroke([[-4,-11],[4,-11]],CREAM);
      stroke([[-4,-6],[4,-6]],CREAM);
      break;
    case 'key':
      ctx.rotate(-0.62);
      disc(0,-10,10,10,GOLD);
      disc(0,-10,4,4,'#8e5576');
      rect(-3,-1,6,21,2,GOLD);
      rect(2,8,7,5,1,GOLD);
      break;
    case 'phone':
    case 'battery':
      rect(-12,-19,24,38,4, kind === 'phone' ? '#526386' : '#834780');
      rect(-8,-14,16,kind === 'phone' ? 24 : 29,2,kind === 'phone' ? BLUE : MINT,null);
      if (kind === 'battery') {
        rect(-4,-23,8,4,1,GOLD);
        poly([[0,-10],[-6,1],[-1,1],[-2,9],[6,-3],[1,-3]],GOLD);
      } else disc(0,14,2,2,CREAM,null);
      break;
    case 'flask':
      poly([[-6,-19],[6,-19],[6,-7],[17,12],[12,18],[-12,18],[-17,12],[-6,-7]], BLUE);
      poly([[-13,7],[13,7],[16,12],[12,17],[-12,17],[-16,12]], '#b5e98b');
      rect(-9,-20,18,5,2,CREAM);
      disc(-5,11,2,2,CREAM,null);
      break;
    case 'hat':
      disc(-10,-8,10,10,CREAM);
      disc(10,-8,10,10,CREAM);
      disc(0,-13,12,10,CREAM);
      rect(-15,-9,30,22,4,CREAM);
      rect(-15,6,30,8,2,BLUE);
      break;
    case 'weights':
      ctx.rotate(-0.34);
      rect(-17,-4,34,8,2,CREAM);
      rect(-18,-11,10,22,4,'#b287ef');
      rect(8,-11,10,22,4,'#b287ef');
      break;
    case 'pepper':
      ctx.beginPath();
      ctx.moveTo(-15,10);
      ctx.bezierCurveTo(2,13,7,3,8,-10);
      ctx.bezierCurveTo(24,-13,24,17,-1,18);
      ctx.closePath();
      paint(ctx,'#f36877',INK);
      stroke([[12,-9],[12,-17],[18,-20]],'#418c79',4);
      break;
    case 'frame':
      rect(-18,-17,36,34,3,'#a96079');
      rect(-13,-12,26,24,2,CREAM);
      poly([[-11,9],[-2,-3],[5,4],[9,0],[12,9]],MINT);
      disc(6,-6,3,3,GOLD,null);
      break;
    case 'bell':
      disc(0,11,5,6,GOLD);
      disc(0,-14,3,3,GOLD);
      poly([[-17,10],[-11,3],[-9,-8],[0,-13],[9,-8],[11,3],[17,10]],GOLD);
      stroke([[-10,6],[10,6]],CREAM);
      break;
    case 'fan':
      disc(0,0,18,18,BLUE);
      for (let i = 0; i < 3; i += 1) {
        ctx.rotate(TAU / 3);
        oval(ctx,0,-7,4,7,'#6487be',null,0.36);
      }
      disc(0,0,4,4,GOLD);
      break;
    case 'frog':
      disc(-9,-8,8,8,MINT);
      disc(9,-8,8,8,MINT);
      disc(0,2,18,12,MINT);
      disc(-9,-5,2.5,3,INK,null);
      disc(9,-5,2.5,3,INK,null);
      stroke([[-6,4],[0,7],[6,4]]);
      break;
    case 'star':
      star(ctx,0,0,21,INK,5);
      star(ctx,0,0,16,GOLD,5);
      break;
    case 'fish':
      poly([[9,-2],[20,-10],[20,10],[9,3]],PINK);
      disc(-3,0,15,9,BLUE);
      disc(-10,-1,2,2,INK,null);
      stroke([[1,-5],[4,0],[1,5]]);
      break;
    case 'bow':
      poly([[0,-3],[-18,-11],[-18,11],[0,3],[18,11],[18,-11],[0,-3]],PINK);
      disc(0,0,5,6,GOLD);
      break;
    case 'tape':
    case 'cam':
      rect(-19,-12,38,24,4,kind === 'tape' ? PINK : '#8874b4');
      rect(-14,-6,28,12,3,CREAM);
      if (kind === 'tape') {
        disc(-8,0,3,3,INK,null);
        disc(8,0,3,3,INK,null);
      } else {
        rect(-13,-16,12,5,2,BLUE);
        disc(0,0,11,11,BLUE);
        disc(0,0,5,5,INK,null);
        disc(-3,-3,2,2,CREAM,null);
      }
      break;
    case 'moon':
      disc(0,0,16,16,GOLD);
      disc(7,-7,13,13,'#8867ad');
      star(ctx,15,-7,5,CREAM);
      break;
    case 'umbrella':
      ctx.beginPath();
      ctx.arc(0,1,18,Math.PI,TAU);
      ctx.closePath();
      paint(ctx,PINK,INK);
      stroke([[0,1],[0,17],[5,20],[10,17]]);
      break;
  }
  ctx.restore();
}

function coverImage(ctx, img) {
  if (!img.complete || !img.naturalWidth) return;
  const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
  const width = img.naturalWidth * scale;
  const height = img.naturalHeight * scale;
  ctx.drawImage(img, (W - width) / 2, (H - height) / 2, width, height);
}

function backdrop(ctx, img, t, palette) {
  ctx.fillStyle = gradient(ctx, 0, H, '#56366e', '#2a1c46', '#190f32');
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.52;
  coverImage(ctx, img);
  ctx.globalAlpha = 1;
  ctx.fillStyle = gradient(ctx, 0, H, '#30204b66', '#73449544', '#1b122edb');
  ctx.fillRect(0, 0, W, H);
  for (let n = 0; n < 23; n += 1) {
    const x = (n * 79 + 17) % W;
    const y = (H + (n * 53) % H - ((t * (5 + n % 3)) % H)) % H;
    ctx.globalAlpha = 0.18 + 0.21 * (0.5 + 0.5 * Math.sin(t * 2 + n));
    star(ctx, x, y, n % 4 === 0 ? 5 : 2.2, n % 2 ? palette[3] : '#ffd2e2');
  }
  ctx.globalAlpha = 1;
}

const ROOM_ART = {
  cafe: ['cup', 'plant'], kitchen: ['pepper', 'hat'], office: ['phone', 'clock'],
  gym: ['weights', 'medal'], salon: ['brush', 'mirror'], station: ['ticket', 'bag'],
  lab: ['flask', 'battery'], studio: ['cam', 'tape'], market: ['box', 'coin'], gala: ['star', 'crown'],
};

function room(ctx, game, palette, t) {
  const [light, wall, dark, trim, floor] = palette;
  ctx.save();
  ctx.shadowColor = '#1c102a97';
  ctx.shadowBlur = 15;
  ctx.shadowOffsetY = 5;
  box(ctx, 16, 124, 358, 361, 23, '#3c284d');
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.beginPath();
  ctx.roundRect(20, 128, 350, 352, 19);
  ctx.clip();
  ctx.fillStyle = gradient(ctx, 128, 280, light, wall);
  ctx.fillRect(20, 128, 350, 352);
  for (let x = 25; x < 390; x += 30) {
    ctx.fillStyle = '#fff2e323';
    ctx.fillRect(x, 130, 10, 270);
  }
  polygon(ctx, [[21,132],[87,132],[280,405],[238,405]], '#fff2e326');
  box(ctx, 103, 205, 184, 187, 34, gradient(ctx,205,187,dark,'#f9e0bf'), '#5d3659', 4);
  box(ctx, 112, 214, 166, 176, 27, gradient(ctx,217,177,'#6b528c','#ffb69a'));
  oval(ctx, 195, 287, 66, 58, '#f8c7bc75');
  for (let n = 0; n < 8; n += 1) {
    const x = 119 + n * 21;
    const y = 238 + ((n * 13) % 44);
    star(ctx, x, y, 3.5 + Math.sin(t * 2 + n), '#fff0c0');
  }
  line(ctx, [[195,214],[195,393]], '#fff0d975', 3);
  line(ctx, [[114,293],[277,293]], '#fff0d975', 3);
  box(ctx, 0, 389, W, 95, 0, gradient(ctx, 389, 95, floor, dark));
  for (let x = -180; x < 600; x += 53) line(ctx, [[195 + (x - 195) * 0.35,390],[x,482]], '#ffd8ae49', 2);
  line(ctx, [[0,435],[390,435]], '#ffd8ae38', 2);
  line(ctx, [[0,461],[390,461]], '#ffd8ae38', 2);
  for (const x of [62, 328]) {
    line(ctx, [[x,128],[x,150]], dark, 3);
    polygon(ctx, [[x-11,153],[x+11,153],[x+18,168],[x-18,168]], dark);
    oval(ctx, x, 168, 18, 3, trim);
    polygon(ctx, [[x-15,169],[x+15,169],[x+32,214],[x-32,214]], '#fff2b32a');
  }
  box(ctx, 91, 137, 208, 23, 11, dark, '#fff0c878', 1.5);
  label(ctx, game.level.sign, 195, 148.5, 11, CREAM);
  for (const x of [42, 346]) {
    box(ctx, x-19, 278, 38, 53, 9, '#fff1d953', '#783a614d', 1.5);
    icon(ctx, ROOM_ART[game.level.setting][x < 100 ? 0 : 1], x, 305, .57);
  }
  ctx.restore();
  box(ctx, 19, 127, 352, 354, 20, null, '#ffe3cbaa', 1.5);
}

function character(ctx, game, palette, t, react, title) {
  const [, , dark, trim] = palette;
  const animal = game.level.animal;
  const skins = { cat: ['#fff3ca','#efac69'], bear: ['#ffc392','#d77f65'], rabbit: ['#fff0f1','#d9a5db'], frog: ['#d6f9ad','#71c695'] };
  const [skin, shade] = skins[animal];
  const bob = title ? Math.sin(t * 2.4) * 4 : 0;
  ctx.save();
  ctx.translate(195, 310 + bob);
  oval(ctx, 0, 138, 92, 17, '#3c204b53');
  box(ctx, -50, 100, 43, 38, 15, shade, INK, 4);
  box(ctx, 7, 100, 43, 38, 15, shade, INK, 4);
  box(ctx, -61, 42, 122, 85, 34, gradient(ctx,42,85,'#c582bc',dark), INK, 4);
  box(ctx, -40, 61, 80, 64, 17, gradient(ctx,61,64,trim,'#ef9c78'), INK, 3.5);
  box(ctx, -21, 96, 42, 17, 6, '#fff1c17f', '#b66d65', 2);
  oval(ctx, -58, 79, 17, 24, skin, INK, .47);
  oval(ctx, 58, 79, 17, 24, skin, INK, -.47);
  for (const side of [-1, 1]) {
    if (animal === 'cat') {
      polygon(ctx, [[side*62,-23],[side*58,-81],[side*24,-52]], shade, INK);
      polygon(ctx, [[side*53,-38],[side*51,-64],[side*36,-50]], PINK);
    } else {
      const rabbit = animal === 'rabbit';
      const x = side * (rabbit ? 28 : 48);
      oval(ctx, x, rabbit ? -77 : -47, rabbit ? 15 : 22, rabbit ? 42 : 22, skin, INK, side * .22);
      oval(ctx, x, rabbit ? -83 : -47, rabbit ? 7 : 14, rabbit ? 28 : 13, animal === 'frog' ? '#9cdb92' : '#e58fa7', null, side * .22);
    }
  }
  box(ctx, -68, -54, 136, 114, 48, gradient(ctx,-54,114,skin,shade), INK, 4.5);
  oval(ctx, -30,-35,22,7,'#fff9db92',null,-.27);
  oval(ctx, -49, 19, 11, 6, '#fb8f9bba', null, .14);
  oval(ctx, 49, 19, 11, 6, '#fb8f9bba', null, -.14);
  const blink = t % 5.3 > 5.15;
  for (const side of [-1, 1]) {
    const x = side * 27;
    line(ctx, [[x-10,-22 - side * 2],[x+10,-26 + side * 2]], INK, 4);
    if (blink) line(ctx, [[x-8,-6],[x+8,-6]], INK, 3);
    else {
      oval(ctx, x, -6, 15, 16, '#fff9e7', INK);
      oval(ctx, x + (react ? 0 : 4), -5, 6, react ? 10 : 8, INK);
      oval(ctx, x + (react ? -2 : 2), -8, 2, 3, '#ffffff');
    }
  }
  oval(ctx, 0, 16, 7, 4, INK);
  if (react) {
    oval(ctx, 0, 31, 12, 11, INK);
    oval(ctx, 0, 35, 7, 3, PINK);
  } else {
    ctx.beginPath();
    ctx.moveTo(-13,27);
    ctx.quadraticCurveTo(0,40,14,26);
    paint(ctx,null,INK,3.5);
  }
  if (animal === 'cat') {
    for (const side of [-1, 1]) {
      line(ctx, [[side*54,16],[side*76,11]], INK, 2);
      line(ctx, [[side*56,25],[side*77,26]], INK, 2);
    }
  }
  if (title) {
    ctx.save();
    ctx.rotate(-.19);
    icon(ctx,'crown',-8,animal === 'rabbit' ? -104 : -74,1.4);
    ctx.restore();
  } else {
    for (const target of ['face', 'apron']) {
      const solved = game.props.findLast(prop => prop.target === target && game.found.has(prop.id));
      if (solved) {
        const upper = target === 'face';
        const eyewear = ['glasses','mask'].includes(solved.reveal);
        const headwear = ['hat','crown'].includes(solved.reveal);
        icon(ctx, solved.reveal, upper && !eyewear && !headwear ? 44 : 0,
          upper ? (headwear ? -59 : eyewear ? -6 : 31) : 84, eyewear ? 1.86 : 1);
      }
    }
  }
  ctx.restore();
}

function spot(ctx, game, clue, palette, t) {
  const { x, y } = game.cluePoint(clue);
  const found = game.found.has(clue.id);
  const top = y < 300;
  ctx.save();
  if (top) {
    box(ctx, x-26,y-26,52,53,12,'#fff0db74','#703a645c',1.5);
    box(ctx, x-23,y-24,46,45,10,'#fff3dc31');
  } else {
    oval(ctx,x,y+21,34,8,'#48294458');
    box(ctx,x-34,y+13,68,10,5,palette[2],INK,2);
    box(ctx,x-26,y+21,52,14,4,palette[4]);
  }
  icon(ctx, found ? clue.reveal : clue.icon, x, y, found ? 1.12 : .91);
  if (found) badge(ctx, x+22, y-19);
  if (game.hint?.id === clue.id) ring(ctx,x,y,t,29);
  ctx.restore();
}

function badge(ctx,x,y) {
  oval(ctx,x,y,8,8,MINT,INK);
  line(ctx,[[x-3,y],[x-1,y+2],[x+3,y-3]],INK,1.6);
}

function ring(ctx,x,y,t,r) {
  oval(ctx,x,y,r+2*Math.sin(t*8),r+2*Math.sin(t*8),null,'#fff094');
  star(ctx,x+r*.74,y-r*.74,7,GOLD);
}

function tray(ctx, game, t) {
  const { props, held } = game;
  box(ctx, 19, 491, 352, 92, 17, gradient(ctx,491,92,'#4c3464','#33234d'), '#8e65a0', 1.5);
  label(ctx, 'PROP TRAY', 33, 504, 9, '#eac6ef', 'left');
  label(ctx, 'DRAG TO USE', 357, 504, 9, '#eac6ef', 'right');
  for (const prop of props) {
    const { x, y } = game.cluePoint(prop);
    const found = game.found.has(prop.id);
    const locked = !game.unlocked(prop);
    box(ctx, x-34, y-19, 68, 47, 11, '#251b3f');
    box(ctx, x-34, y-21, 68, 43, 11, found ? '#433858' : '#62497b');
    if (held !== prop.id) {
      ctx.globalAlpha = locked || found ? 0.5 : 1;
      icon(ctx, prop.icon, x, y, .79);
      ctx.globalAlpha = 1;
    }
    label(ctx, ICON_NAMES[prop.icon], x, y+34, 9.8, locked ? '#d2b9df' : CREAM);
    if (found) badge(ctx,x+24,y-12);
    if (locked) {
      oval(ctx,x+23,y-13,4,5,null,CREAM);
      box(ctx,x+18,y-12,10,8,2,CREAM);
    }
    if (game.hint?.id === prop.id) ring(ctx,x,y,t,27);
  }
}

function poster(ctx, game, palette, t) {
  ctx.save();
  ctx.translate(0,-63);
  room(ctx,game,palette,t);
  ctx.restore();
  ctx.save();
  ctx.translate(-8,-93);
  ctx.scale(1.04,1.04);
  const arc = ctx.createRadialGradient(195,276,18,195,276,125);
  arc.addColorStop(0,'#ffed9dd4');
  arc.addColorStop(1,'#ffed9d00');
  oval(ctx,195,276,126,126,arc);
  character(ctx,game,palette,t,false,true);
  ctx.restore();
  for (const [i, type] of ROOM_ART[game.level.setting].entries()) {
    const x = i ? 319 : 74;
    const y = (i ? 257 : 166) + 6 * Math.sin(t * 2 + i * 2);
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(i ? .17 : -.2);
    ctx.shadowColor = '#4f285f';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 4;
    box(ctx,-30,-30,60,60,16,i ? '#fecae2' : '#ffeb9e',INK,3);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    icon(ctx,type,0,0,.9);
    ctx.restore();
  }
  star(ctx,95,283,15,CREAM);
  star(ctx,301,140,12,CREAM);
  star(ctx,75,257,7,GOLD);
  star(ctx,321,156,5,GOLD);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.time = 0;
    this.shake = 0;
    this.reaction = 0;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.canvas.width = Math.max(1, Math.round(width * dpr));
    this.canvas.height = Math.max(1, Math.round(height * dpr));
  }

  event(event) {
    if (event.type === 'start') {
      this.particles.length = 0;
      this.popups.length = 0;
      this.shake = 0;
      this.reaction = 0;
    }
    if (event.type === 'miss') this.shake = .19;
    if (event.type !== 'reveal') return;
    this.shake = .12;
    this.reaction = .8;
    this.popups.push({ ...event, life: 1.05 });
    if (this.reducedMotion) return;
    for (let i = 0; i < 20; i += 1) {
      const angle = i * TAU / 20 + Math.random() * .25;
      const speed = 52 + Math.random() * 105;
      this.particles.push({
        x: event.x, y: event.y, vx: Math.cos(angle)*speed, vy: Math.sin(angle)*speed,
        life: .4 + Math.random() * .45, size: 2 + Math.random() * 4,
        color: [GOLD, PINK, MINT, CREAM][i % 4],
      });
    }
  }

  draw(game, dt, cursor) {
    const ctx = this.ctx;
    const palette = PALETTES[game.level.setting];
    this.time += dt;
    const t = this.reducedMotion ? 0 : this.time;
    this.shake = Math.max(0,this.shake - dt);
    this.reaction = Math.max(0,this.reaction - dt);
    ctx.setTransform(this.canvas.width / W,0,0,this.canvas.height / H,0,0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    backdrop(ctx,this.background,t,palette);
    if (game.phase === 'ready') {
      poster(ctx,game,palette,t);
      return;
    }
    ctx.save();
    if (!this.reducedMotion) ctx.translate(Math.sin(t*106)*this.shake*21, 0);
    room(ctx,game,palette,t);
    character(ctx,game,palette,t,this.reaction > 0,false);
    for (const clue of game.level.clues) {
      if (clue.type === 'tap') spot(ctx,game,clue,palette,t);
    }
    tray(ctx,game,t);
    if (game.held != null) {
      for (const target of Object.values(SCENE.targets)) {
        ctx.setLineDash([5,6]);
        box(ctx,target.x-target.w/2,target.y-target.h/2,target.w,target.h,22,null,'#fff2b2',2);
        ctx.setLineDash([]);
      }
      const { x, y } = game.point;
      const iconName = game.level.clues[game.held].icon;
      oval(ctx,x,y,26,26,'#573662e0',CREAM);
      icon(ctx,iconName,x,y,1.05);
    }
    if (cursor) ring(ctx,cursor.x,cursor.y,t,30);
    this.effects(ctx,dt);
    ctx.restore();
  }

  effects(ctx, dt) {
    this.particles = this.particles.filter(p => p.life > 0);
    for (const p of this.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 230 * dt;
      p.life -= dt;
      ctx.globalAlpha = Math.max(0,Math.min(1,p.life*3));
      star(ctx,p.x,p.y,p.size,p.color);
    }
    this.popups = this.popups.filter(popup => popup.life > 0);
    for (const popup of this.popups) {
      popup.life -= dt;
      const x = Math.max(66,Math.min(324,popup.x));
      const y = Math.max(145,popup.y-39-(this.reducedMotion ? 0 : (1.05-popup.life)*25));
      ctx.globalAlpha = Math.max(0,Math.min(1,popup.life*3));
      const text = popup.combo > 1 ? `+${popup.points} · ${popup.combo}× COMBO` : `+${popup.points}`;
      const width = popup.combo > 1 ? 126 : 61;
      box(ctx,x-width/2,y-13,width,26,12,'#412b55',GOLD,1.5);
      label(ctx,text,x,y,12,CREAM);
    }
    ctx.globalAlpha = 1;
  }
}
