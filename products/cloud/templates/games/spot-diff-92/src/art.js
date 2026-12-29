import { ART_WIDTH, ART_HEIGHT, PALETTE } from './config.js';

const ink = PALETTE.ink;
const white = '#fff2ce';

function path(ctx, points, fill, stroke = ink, width = 2) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  if (fill) { ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
}
function oval(ctx, x, y, rx, ry, fill, stroke = null) {
  ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill; ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke(); }
}
function box(ctx, x, y, w, h, r, fill, stroke = null) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill; ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke(); }
}
function wash(ctx, top, bottom, height = 226, y = 0) {
  const gradient = ctx.createLinearGradient(0, y, 0, y + height);
  gradient.addColorStop(0, top); gradient.addColorStop(1, bottom);
  return gradient;
}
function star(ctx, x, y, r, color) {
  path(ctx, Array.from({ length: 10 }, (_, i) => {
    const angle = i * Math.PI / 5 - Math.PI / 2, length = i % 2 ? r * .46 : r;
    return [x + Math.cos(angle) * length, y + Math.sin(angle) * length];
  }), color, ink, 1.5);
}
function face(ctx, x, y, spread = 13, sleepy = false) {
  for (const side of [-1, 1]) {
    const px = x + side * spread;
    oval(ctx, px + side * 3, y + 9, 6, 3, '#f482946c');
    if (sleepy) path(ctx, [[px - 5,y], [px,y + 3], [px + 5,y]], null);
    else { oval(ctx, px, y, 3.8, 5.5, ink); oval(ctx, px + 1, y - 2, 1.2, 1.5, white); }
  }
  ctx.beginPath(); ctx.arc(x, y + 5, 4, 0, Math.PI);
  ctx.strokeStyle = ink; ctx.lineWidth = 1.8; ctx.stroke();
}
function cloud(ctx, x, y, color) {
  oval(ctx, x - 11, y + 2, 11, 6, color);
  oval(ctx, x, y - 2, 12, 10, color);
  oval(ctx, x + 12, y + 2, 12, 6, color);
}
function text(ctx, label, x, y, size, color = ink) {
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `900 ${size}px system-ui`; ctx.fillStyle = color; ctx.fillText(label, x, y);
}

const settings = {
  cafe(ctx) {
    for (let x = 0; x < 420; x += 28) box(ctx, x, 0, 13, 118, 0, '#ad587619');
    box(ctx, 139, 14, 143, 56, 9, '#39747e', ink);
    box(ctx, 145, 20, 131, 44, 5, '#22525f');
    text(ctx, 'CATPUCCINO', 210, 36, 15, white);
    text(ctx, 'ONE PURR SHOT', 210, 53, 7, '#a9e3b8');
    for (const x of [17, 304]) {
      box(ctx, x, 72, 94, 33, 5, '#b9666a', ink);
      box(ctx, x+4, 76, 86, 20, 4, '#935269');
      path(ctx, [[x,102],[x+94,102]], null, white);
    }
    for (const x of [32, 52, 73, 93, 350, 374]) {
      box(ctx, x-6, 80, 12, 15, 3, x % 2 ? '#eeb984' : '#b3c5a2', ink);
      box(ctx, x-4, 83, 8, 2, 1, white);
    }
    for (const x of [130, 292]) {
      path(ctx, [[x,0],[x,14]], null, '#6a4a64', 2);
      path(ctx, [[x-13,26],[x-5,13],[x+5,13],[x+13,26]], '#db847a');
      oval(ctx, x, 26, 11, 3.5, '#f9d795');
    }
    box(ctx, 0, 127, 420, 72, 0, wash(ctx, '#edb689', '#c97769', 72, 127));
    box(ctx, 0, 125, 420, 8, 0, '#fff0b7');
    for (let x = 5; x < 420; x += 44) path(ctx, [[x,194],[x+17,134]], null, '#a2505e65', 1);
    oval(ctx, 215, 159, 70, 12, '#852e5744');
    oval(ctx, 212, 151, 58, 13, '#f5de9a', ink);
    oval(ctx, 254, 113, 21, 18, '#f1e1be', ink);
    oval(ctx, 255, 113, 10, 9, '#d08775', ink);
    box(ctx, 169, 94, 79, 58, [5,5,23,23], wash(ctx, '#fff7d6', '#eaa392', 58, 94), ink);
    oval(ctx, 181, 120, 3, 11, '#fff6d5b0');
    path(ctx, [[192,141],[214,143],[231,139]], null, '#c9878878', 2);
    oval(ctx, 208, 96, 39, 11, '#b5735c', ink);
    path(ctx, [[177,95],[184,70],[198,83],[220,83],[234,70],[240,95]], '#f4cbae');
    face(ctx, 209, 92);
  },
  moon(ctx) {
    for (let i = 0; i < 35; i++) oval(ctx, (i * 83 + 12) % 415, 9 + (i * 37) % 108, i % 4 === 0 ? 1.6 : .7, 1, '#fff4c5a0');
    oval(ctx, 236, 41, 63, 30, '#d9b0da4a'); oval(ctx, 231, 40, 43, 22, '#e5a8c477');
    path(ctx, [[0,125],[51,102],[98,112],[152,92],[241,120],[302,98],[420,106],[420,147],[0,147]], '#77658f', null);
    for (let i = 0; i < 7; i++) oval(ctx, 19 + i * 66, 140 + i % 3 * 20, 19, 5, '#65547f56');
    oval(ctx, 214, 158, 68, 10, '#5648675e');
    path(ctx, [[174,126],[160,153],[181,152],[190,135],[238,135],[243,153],[266,153],[251,126]], '#ffd475');
    box(ctx, 177, 64, 76, 78, [38,38,12,12], wash(ctx, '#bff5e4', '#5b9cae', 78, 64), ink);
    oval(ctx, 215, 97, 26, 24, '#334562', ink); oval(ctx, 215, 98, 18, 16, '#ebe1cd');
    face(ctx, 215, 97, 8, true);
    path(ctx, [[196,79],[188,66],[184,53]], null, ink, 3); oval(ctx, 184, 51, 4, 4, '#ffee82', ink);
    text(ctx, 'DO NOT ORBIT', 215, 129, 7);
  },
  pond(ctx) {
    for (let i = 0; i < 12; i++) {
      const x = i * 39;
      path(ctx, [[x - 8,129],[x + 2,71 + (i * 13) % 30],[x + 12,129]], '#37978e5b', null);
    }
    for (let i = 0; i < 11; i++) oval(ctx, 20 + i * 39, 126 + i % 4 * 19, 14, 1.2, '#def5bb89');
    oval(ctx, 213, 163, 83, 15, '#246b776a');
    oval(ctx, 215, 154, 77, 15, '#b0cc68', ink);
    path(ctx, [[269,144],[239,153],[289,153]], '#62a68b', ink);
    oval(ctx, 192, 100, 24, 31, '#9bd377', ink); oval(ctx, 240, 100, 24, 31, '#9bd377', ink);
    oval(ctx, 215, 116, 56, 37, wash(ctx, '#d2ed9a', '#79b373', 64, 77), ink);
    face(ctx, 215, 95, 26);
    path(ctx, [[179,129],[194,130],[204,120],[222,131],[242,120],[253,129]], null, ink, 2);
    text(ctx, 'RAIN CHECK', 213, 144, 7);
  },
  library(ctx) {
    for (const x of [12, 286]) {
      box(ctx, x, 22, 122, 122, 6, '#67465e', ink);
      for (const y of [57, 101, 135]) {
        box(ctx, x+2, y, 118, 6, 0, '#da957e');
        for (let n = 0; n < 10; n++) box(ctx, x+5+n*11, y-11-(n*7)%17, 8, 11+(n*7)%17, 1, ['#e6ac80','#d88395','#8ba9aa','#9e82a9'][n%4]);
      }
    }
    box(ctx, 154, 16, 113, 128, [56,56,4,4], '#edb68f', ink);
    box(ctx, 163, 24, 95, 108, [48,48,3,3], '#5d587e');
    oval(ctx, 215, 56, 15, 15, '#ffdaa1');
    box(ctx, 73, 153, 273, 49, 7, wash(ctx, '#f8c592', '#b87573', 49, 153), ink);
    for (let x = 83; x < 340; x += 28) path(ctx, [[x,177],[x+12,177]], null, '#762f5950', 1);
    oval(ctx, 213, 131, 62, 16, '#92516c88');
    oval(ctx, 173, 102, 22, 25, '#c7937b', ink); oval(ctx, 250, 102, 22, 25, '#c7937b', ink);
    oval(ctx, 211, 107, 49, 37, wash(ctx, '#ebc09b', '#ca8e83', 74, 70), ink);
    face(ctx, 211, 96, 14, true);
    path(ctx, [[173,143],[173,117],[211,124],[250,116],[250,143],[211,153]], '#91acaa');
    path(ctx, [[211,124],[211,153]], null);
    text(ctx, 'ZZZ', 277, 72, 14, white);
  },
  ski(ctx) {
    path(ctx, [[0,121],[56,78],[86,92],[146,28],[202,86],[247,54],[308,115],[363,76],[420,116],[420,173],[0,173]], '#9aafd5', null);
    path(ctx, [[109,66],[146,28],[184,67],[159,55],[148,65],[138,55]], white, null);
    path(ctx, [[222,79],[247,54],[278,85],[251,74],[244,82],[236,73]], '#f2e9e4', null);
    for (let i = 0; i < 8; i++) oval(ctx, i * 57, 152 + i % 3 * 17, 24, 1, '#647aa75d');
    oval(ctx, 214, 170, 69, 11, '#627ca650');
    path(ctx, [[145,166],[165,176],[252,171],[273,156],[254,161],[164,166]], '#e292ab');
    path(ctx, [[160,146],[163,121],[157,103],[174,102],[172,85],[190,91],[197,68],[210,82],[229,69],[234,87],[251,78],[252,104],[270,104],[264,125],[270,145],[248,142],[233,158],[192,158],[178,145]], wash(ctx, '#fff3e3', '#c7b5db', 90, 68));
    box(ctx, 175, 92, 82, 25, 12, '#835c90', ink);
    box(ctx, 179, 95, 74, 18, 8, wash(ctx, '#9ffff0', '#5ba6b9', 18, 95));
    path(ctx, [[191,109],[205,97],[218,97],[204,110]], '#ecfff6a9', null);
    text(ctx, 'NO BRAKES', 212, 138, 8);
  },
  garden(ctx) {
    for (const x of [132, 210, 288]) {
      path(ctx, [[x-30,120],[x-30,59],[x,26],[x+30,59],[x+30,120]], '#e5efb742', '#4c827771', 2);
      path(ctx, [[x,27],[x,121]], null, '#4c827771');
    }
    for (let i = 0; i < 21; i++) {
      const x = (i * 73) % 420, y = 143 + i % 5 * 12;
      path(ctx, [[x-3,y+3],[x,y-3],[x+4,y+3]], null, '#41745862', 1);
    }
    oval(ctx, 214, 165, 72, 14, '#375f5d55');
    box(ctx, 163, 101, 95, 63, [6,6,23,23], wash(ctx, '#f6c480', '#cc796b', 63, 101), ink);
    box(ctx, 152, 96, 118, 17, 7, '#f7cf85', ink);
    path(ctx, [[211,98],[207,59],[212,52],[219,99]], '#477c55');
    oval(ctx, 198, 69, 24, 13, '#8cc17b', ink);
    oval(ctx, 226, 58, 24, 15, '#9bd58c', ink);
    face(ctx, 222, 57, 9);
    text(ctx, 'STILL GROWING', 211, 141, 8);
  },
  reef(ctx) {
    for (let i = 0; i < 10; i++) path(ctx, [[i*48,0],[i*48+9,0],[i*50+70,119],[i*50+49,119]], '#ceffeb17', null);
    for (let i = 0; i < 16; i++) oval(ctx, (i*73+11)%420, 16+i*29%105, 2+i%4, 2+i%4, '#65daca25', '#d4fff275');
    oval(ctx, 216, 164, 75, 10, '#60518250');
    path(ctx, [[261,110],[282,91],[288,94],[288,129],[282,131],[261,118]], '#f2a87a');
    box(ctx, 155, 84, 115, 58, 29, wash(ctx, '#ffdb85', '#ee9a74', 58, 84), ink);
    box(ctx, 216, 63, 13, 22, 4, '#d9c58c', ink);
    box(ctx, 220, 61, 18, 8, 4, '#f8d897', ink);
    oval(ctx, 192, 111, 24, 22, '#4b7994', ink);
    oval(ctx, 192, 111, 18, 16, '#a0e2d9', ink);
    face(ctx, 192, 105, 7, true);
    text(ctx, 'EXPRESS', 239, 114, 7);
  },
  attic(ctx) {
    for (let x = -25; x < 420; x += 38) path(ctx, [[x,0],[x+49,118]], null, '#27294560', 4);
    box(ctx, 154, 17, 111, 137, [55,55,4,4], '#c29aa2', ink);
    box(ctx, 161, 25, 96, 125, [48,48,4,4], '#424870', ink);
    path(ctx, [[209,26],[209,149]], null, '#baa0aa', 4);
    path(ctx, [[162,91],[255,91]], null, '#baa0aa', 4);
    oval(ctx, 213, 170, 71, 14, '#553b635a');
    ctx.beginPath();
    ctx.moveTo(163,141); ctx.bezierCurveTo(178,119,165,71,206,65);
    ctx.bezierCurveTo(250,57,242,110,262,133); ctx.bezierCurveTo(286,153,260,161,240,148);
    ctx.bezierCurveTo(225,165,215,146,204,152); ctx.bezierCurveTo(180,167,167,155,163,141);
    ctx.closePath(); ctx.fillStyle = wash(ctx, '#fff6e6', '#c4afdb', 100, 60); ctx.fill();
    ctx.strokeStyle = ink; ctx.lineWidth = 2; ctx.stroke();
    face(ctx, 212, 102, 13);
    text(ctx, 'BOO.', 212, 136, 8);
  },
  circus(ctx) {
    for (let x = -120; x < 540; x += 68) path(ctx, [[210,0],[x,122],[x+31,122]], '#a9477436', null);
    path(ctx, [[0,36],[75,57],[140,42],[210,52],[285,42],[346,56],[420,37]], null, '#762f59');
    for (let i=0;i<10;i++) {
      const x=i*42+12, y=45+(i%3)*5;
      path(ctx, [[x,y],[x+17,y],[x+8,y+13]], i%2 ? '#fdde94' : '#c86988', null);
    }
    oval(ctx, 216, 166, 70, 13, '#743f6549');
    oval(ctx, 215, 131, 52, 33, '#e290b1', ink);
    oval(ctx, 177, 101, 21, 17, '#e8a6b0', ink); oval(ctx, 252, 101, 21, 17, '#e8a6b0', ink);
    oval(ctx, 214, 100, 43, 34, wash(ctx, '#ffe1ae', '#ebb190', 68, 66), ink);
    face(ctx, 215, 94, 13, true);
    oval(ctx, 214, 101, 6, 5, '#e27483', ink);
    path(ctx, [[191,76],[215,42],[234,76]], '#8761a1');
    star(ctx, 216, 43, 8, '#ffdf92');
    text(ctx, 'CLOWN COLLEGE', 215, 142, 7);
  },
  arcade(ctx) {
    for (let y = 7; y < 114; y += 13) path(ctx, [[0,y],[420,y]], null, '#c5a5e937', 1);
    for (let i = 0; i < 17; i++) path(ctx, [[i*28,226],[210+(i-8)*14,116]], null, '#bea5ef52', 1);
    for (const y of [136,153,173,198]) path(ctx, [[0,y],[420,y]], null, '#bea5ef52', 1);
    oval(ctx, 215, 184, 67, 10, '#35284966');
    path(ctx, [[176,174],[171,78],[184,49],[245,49],[256,70],[253,174]], '#345570');
    box(ctx, 177, 53, 73, 121, 8, wash(ctx, '#8af3cc', '#61a7b6', 121, 53), ink);
    box(ctx, 185, 75, 57, 47, 5, '#292f54', ink);
    box(ctx, 189, 79, 49, 39, 4, '#49557b');
    bottomControls(ctx);
    text(ctx, 'SNACK MAN', 213, 64, 8);
    text(ctx, 'INSERT TOAST', 214, 154, 7);
  }
};

function bottomControls(ctx) {
  box(ctx, 181, 125, 65, 13, 4, '#f3c18f', ink);
  oval(ctx, 196, 128, 4, 4, '#f58c9d', ink);
  oval(ctx, 224, 130, 4, 2, '#ec819b', ink);
  oval(ctx, 234, 130, 3, 2, '#ae9ff0', ink);
}

const props = {
  star(ctx,c) { star(ctx,0,0,15,c); },
  sun(ctx,c) { for(let i=0;i<8;i++){ctx.rotate(Math.PI/4); path(ctx,[[0,-12],[0,-16]],null,ink,1.5);} oval(ctx,0,0,10,10,c,ink); face(ctx,0,-1,4,true); },
  moon(ctx,c) { oval(ctx,0,0,14,14,c,ink); oval(ctx,4,-3,8,9,'#615977'); },
  cloud(ctx,c) { ctx.scale(.58,.85); cloud(ctx,0,0,c); },
  planet(ctx,c) { oval(ctx,0,0,11,11,c,ink); ctx.rotate(-.32); ctx.beginPath(); ctx.ellipse(0,0,17,4,0,0,Math.PI); ctx.strokeStyle=white; ctx.lineWidth=2; ctx.stroke(); },
  heart(ctx,c) { ctx.beginPath(); ctx.moveTo(0,12); ctx.bezierCurveTo(-29,-6,-9,-18,0,-7); ctx.bezierCurveTo(9,-18,29,-6,0,12); ctx.fillStyle=c; ctx.fill(); ctx.strokeStyle=ink; ctx.lineWidth=2; ctx.stroke(); },
  sign(ctx,c) { box(ctx,-2,1,4,14,1,ink); box(ctx,-15,-11,30,16,3,c,ink); text(ctx,'NOPE',0,-3,7); },
  clock(ctx,c) { oval(ctx,0,0,14,14,c,ink); oval(ctx,0,0,10,10,white,ink); path(ctx,[[0,-7],[0,0],[5,3]],null,ink,1.7); },
  plant(ctx,c) { box(ctx,-9,3,18,12,[2,2,5,5],'#e2a481',ink); path(ctx,[[0,4],[0,-13]],null); oval(ctx,-6,-5,7,4,c,ink); oval(ctx,6,-9,7,4,c,ink); },
  mug(ctx,c) { oval(ctx,10,0,6,6,c,ink); oval(ctx,10,0,3,3,ink); box(ctx,-12,-9,21,21,[3,3,6,6],c,ink); oval(ctx,-2,-9,10,3,'#68495a',ink); oval(ctx,-6,0,2,5,'#fff7',null); },
  bun(ctx,c) { box(ctx,-14,-9,28,20,9,c,ink); path(ctx,[[-8,-3],[-5,-6],[0,-3],[4,-6],[8,-3]],null,white,2); face(ctx,0,3,5,true); },
  bottle(ctx,c) { box(ctx,-4,-14,8,8,2,white,ink); box(ctx,-9,-7,18,22,5,c,ink); box(ctx,-7,0,14,8,2,white); path(ctx,[[-5,-4],[-5,-1]],null,white,2); },
  bow(ctx,c) { path(ctx,[[-14,-8],[0,-3],[14,-8],[14,8],[0,3],[-14,8]],c); oval(ctx,0,0,4,5,white,ink); },
  note(ctx,c) { path(ctx,[[-12,-13],[7,-13],[12,-7],[12,13],[-12,13]],c); for(const y of [-4,1,6]) path(ctx,[[-7,y],[7,y]],null,'#74526f',1); },
  flag(ctx,c) { path(ctx,[[-10,14],[-10,-13]],null); path(ctx,[[-10,-13],[13,-9],[4,-4],[-10,-3]],c); },
  rock(ctx,c) { path(ctx,[[-14,8],[-12,-1],[-5,-9],[6,-8],[14,7],[5,11]],c); path(ctx,[[-10,0],[-5,-6],[5,-5]],null,'#fff8',2); },
  robot(ctx,c) { box(ctx,-10,-10,20,23,5,c,ink); path(ctx,[[0,-10],[0,-15],[5,-15]],null); box(ctx,-7,-4,14,8,2,ink); oval(ctx,-4,0,1.4,1.4,white); oval(ctx,4,0,1.4,1.4,white); },
  mushroom(ctx,c) { box(ctx,-4,-1,8,14,3,white,ink); ctx.beginPath(); ctx.ellipse(0,0,14,12,0,Math.PI,0); ctx.closePath(); ctx.fillStyle=c; ctx.fill(); ctx.strokeStyle=ink; ctx.stroke(); oval(ctx,-4,-5,2,2,white); oval(ctx,4,-7,2,2,white); },
  duck(ctx,c) { oval(ctx,0,6,13,7,c,ink); oval(ctx,6,-4,7,7,c,ink); path(ctx,[[12,-6],[17,-3],[12,0]],'#ed9b69'); oval(ctx,7,-5,1.4,1.4,ink); },
  fly(ctx,c) { oval(ctx,-6,-4,7,5,white,ink); oval(ctx,6,-4,7,5,white,ink); oval(ctx,0,3,6,8,c,ink); path(ctx,[[-4,5],[4,5]],null); },
  flower(ctx,c) { path(ctx,[[0,14],[0,0]],null,ink,2); for(let i=0;i<5;i++){const a=i*Math.PI*.4; oval(ctx,Math.sin(a)*7,-4+Math.cos(a)*7,5,5,c,ink);} oval(ctx,0,-4,4,4,'#f9ca75',ink); },
  leaf(ctx,c) { oval(ctx,0,0,14,7,c,ink); path(ctx,[[0,-7],[0,0],[13,0]],null,ink,1); },
  books(ctx,c) { box(ctx,-13,0,26,10,2,c,ink); box(ctx,-11,-11,22,11,2,'#e7af92',ink); path(ctx,[[-5,-5],[8,-5]],null,white,2); },
  jelly(ctx,c) { for(const x of [-8,0,8]) path(ctx,[[x,0],[x+3,7],[x,14]],null,c,2); oval(ctx,0,-3,13,9,c,ink); oval(ctx,-3,-6,5,2,'#fff9'); },
  fish(ctx,c) { path(ctx,[[-7,1],[-15,-7],[-15,8]],c); oval(ctx,2,0,12,8,c,ink); oval(ctx,8,-2,1.6,1.6,ink); },
  balloon(ctx,c) { path(ctx,[[0,5],[3,9],[0,16]],null,ink,1); oval(ctx,0,-6,10,13,c,ink); oval(ctx,-4,-11,2,4,'#fff9'); },
  drum(ctx,c) { box(ctx,-12,-6,24,17,2,c,ink); oval(ctx,0,-6,12,5,white,ink); path(ctx,[[-10,0],[-5,9],[0,0],[5,9],[10,0]],null,ink,1); }
};

function prop(ctx, [kind,x,y,size,base,alternate], change) {
  if (change === 2) return;
  ctx.save();
  ctx.translate(x, y);
  if (change === 1) ctx.rotate(-.55);
  if (change === 3) ctx.scale(.65, .65);
  ctx.scale(size / 28, size / 28);
  oval(ctx, 0, 11, 12, 3, '#261c3f32');
  props[kind](ctx, change === 0 ? alternate : base);
  if (change === 1) oval(ctx, 13, -6, 3.2, 3.2, alternate, ink);
  ctx.restore();
}

export function paintIllustration(ctx, puzzle, changed) {
  const c = puzzle.chapter;
  box(ctx, 0, 0, ART_WIDTH, ART_HEIGHT, 0, wash(ctx, ...c.sky, 135));
  box(ctx, 0, 120, ART_WIDTH, ART_HEIGHT - 120, 0, wash(ctx, ...c.floor, 106, 120));
  settings[c.art](ctx);
  const edits = new Map(changed ? puzzle.spots.map(({ id, change }) => [id, change]) : []);
  c.props.forEach((item, id) => prop(ctx, item, edits.get(id)));
  ctx.fillStyle = '#fff6df60';
  for (let i = 0; i < 230; i++) ctx.fillRect((i * 71.33) % 420, (i * 39.17) % 226, 1, 1);
}
