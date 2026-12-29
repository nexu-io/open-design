import { ART, HEIGHT, THEMES, WIDTH } from './config.js';

const { ink, paper, pink, gold, mint, purple, white } = ART;
const TAU = Math.PI * 2;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.image = new Image();
    this.image.src = './assets/bg.jpg';
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.clock = 0;
    this.layers = new Map();
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const ratio = Math.min(devicePixelRatio || 1, 3);
    this.canvas.width = Math.max(1, Math.round(bounds.width * ratio));
    this.canvas.height = Math.max(1, Math.round(bounds.height * ratio));
    this.layers.clear();
  }

  reset() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.shake = 0;
  }

  layer(name, version, paint) {
    const c = this.ctx;
    if (this.layers.get(name)?.version !== version) {
      const layer = document.createElement('canvas');
      layer.width = this.canvas.width;
      layer.height = this.canvas.height;
      const context = layer.getContext('2d');
      context.setTransform(layer.width/WIDTH, 0, 0, layer.height/HEIGHT, 0, 0);
      context.lineCap = 'round';
      context.lineJoin = 'round';
      this.ctx = context;
      paint();
      this.ctx = c;
      this.layers.set(name, { version, canvas: layer });
    }
    c.drawImage(this.layers.get(name).canvas, 0, 0, WIDTH, HEIGHT);
  }

  gradient(top, bottom, y, height) {
    const gradient = this.ctx.createLinearGradient(0, y, 0, y + height);
    gradient.addColorStop(0, top);
    gradient.addColorStop(1, bottom);
    return gradient;
  }

  paint(fill, stroke, weight = 3) {
    const c = this.ctx;
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.lineWidth = weight; c.strokeStyle = stroke; c.stroke(); }
  }

  box(x, y, w, h, radius, fill, stroke, weight) {
    const c = this.ctx;
    c.beginPath();
    c.roundRect(x, y, w, h, radius);
    this.paint(fill, stroke, weight);
  }

  oval(x, y, rx, ry, fill, stroke, weight) {
    const c = this.ctx;
    c.beginPath();
    c.ellipse(x, y, rx, ry, 0, 0, TAU);
    this.paint(fill, stroke, weight);
  }

  path(commands, fill, stroke, weight) {
    const c = this.ctx;
    c.beginPath();
    for (const [method, ...args] of commands) c[method](...args);
    this.paint(fill, stroke, weight);
  }

  polygon(points, fill, stroke, weight) {
    this.path(points.map(([x, y], index) => [index ? 'lineTo' : 'moveTo', x, y]).concat([['closePath']]), fill, stroke, weight);
  }

  line(points, stroke, weight) {
    this.path(points.map(([x, y], index) => [index ? 'lineTo' : 'moveTo', x, y]), null, stroke, weight);
  }

  star(x, y, r, fill, stroke) {
    this.polygon([[x,y-r],[x+r*.25,y-r*.27],[x+r,y],[x+r*.25,y+r*.27],
      [x,y+r],[x-r*.25,y+r*.27],[x-r,y],[x-r*.25,y-r*.27]], fill, stroke, 2);
  }

  text(value, x, y, size, fill, align = 'center', weight = 900) {
    const c = this.ctx;
    c.fillStyle = fill;
    c.font = `${weight} ${size}px system-ui, sans-serif`;
    c.textAlign = align;
    c.textBaseline = 'middle';
    c.fillText(value, x, y);
  }

  face(x = 0, y = 0, mood = 0) {
    this.oval(x - 10, y, 7.6, 9.2, white, ink, 2);
    this.oval(x + 10, y, 7.6, 9.2, white, ink, 2);
    const gaze = mood ? 1 : 2.5;
    this.oval(x - 10 + gaze, y + 1, 3.4, 5.1, ink);
    this.oval(x + 10 + gaze, y + 1, 3.4, 5.1, ink);
    this.oval(x - 10 + gaze - 1, y - 1, 1.1, 1.4, white);
    this.oval(x + 10 + gaze - 1, y - 1, 1.1, 1.4, white);
    this.oval(x - 19, y + 9, 4.2, 2.3, '#fa7496be');
    this.oval(x + 19, y + 9, 4.2, 2.3, '#fa7496be');
    if (mood) {
      this.oval(x, y + 14, 8.3, 6, ink);
      this.oval(x, y + 16, 4.4, 2.3, pink);
    } else {
      this.path([['moveTo', x - 7, y + 12], ['quadraticCurveTo', x + 1, y + 18, x + 8, y + 11]], null, ink, 2);
    }
  }

  prop(art, x, y, scale = 1, state = 0, tilt = 0) {
    const c = this.ctx;
    const G = (a, b, height = 66) => this.gradient(a, b, -33, height);
    const rim = (x, y, w, h, r, a, b) => this.box(x, y, w, h, r, G(a, b), ink);
    c.save();
    c.translate(x, y);
    c.scale(scale, scale);
    c.rotate(tilt);
    switch (art) {
      case 'frog':
        this.oval(-24, 26, 14, 8, '#58c98d', ink);
        this.oval(24, 26, 14, 8, '#58c98d', ink);
        this.oval(0, 14, 30, 20, G('#b7fb9e', '#40bb7c'), ink);
        this.oval(0, 17, 19, 12, '#fff2aa');
        this.oval(-19, -16, 14, 16, '#a7f68e', ink);
        this.oval(19, -16, 14, 16, '#a7f68e', ink);
        this.oval(0, -5, 35, 24, G('#cffca4', '#45bd79'), ink);
        this.oval(-17, -12, 9, 10, white, ink, 2);
        this.oval(17, -12, 9, 10, white, ink, 2);
        this.oval(-15, -10, 4, 6, ink);
        this.oval(15, -10, 4, 6, ink);
        this.oval(-17, -13, 1.7, 2, white);
        this.oval(13, -13, 1.7, 2, white);
        this.oval(-25, 2, 5, 2.9, '#ff7c9f');
        this.oval(25, 2, 5, 2.9, '#ff7c9f');
        this.path([['moveTo',-11,4],['quadraticCurveTo',0,state ? 30 : 15,11,4],['closePath']], ink);
        if (state) this.oval(0, 10, 6, 3, pink);
        break;
      case 'stageRobot':
      case 'robot':
        this.line([[0,-24],[0,-37],[9,-42]], ink, 3);
        this.oval(10,-42,5,5,state ? mint : pink,ink,2);
        rim(-22,13,44,29,9,'#d8c4ff','#9478dc');
        rim(-35,-17,70,42,13,white,'#88a1d9');
        this.box(-27,-10,54,28,8,'#31294a',ink,2);
        this.box(-19,-4,11,7,3,state ? mint : '#ff9db8');
        this.box(8,-4,11,7,3,state ? mint : '#ff9db8');
        this.line([[-5,9],[0,state ? 12 : 9],[5,9]], gold, 2);
        this.oval(0,33,4,4,state ? mint : pink,ink,1.5);
        if (art === 'stageRobot') {
          if (state) this.prop('badge',16,31,.37,1,.14);
          if (state > 1) this.prop('hat',-7,-32,.61,0,-.2);
          if (state > 2) this.star(32,-29,10,gold,ink);
        } else {
          if (state) this.prop('boot',-20,36,.36,0,-.2);
          if (state > 1) this.prop('cloud',27,-25,.39,state > 2);
        }
        break;
      case 'sock':
        this.path([['moveTo',-21,-33],['quadraticCurveTo',0,-40,22,-28],['lineTo',14,9],
          ['quadraticCurveTo',17,16,32,20],['quadraticCurveTo',43,36,24,42],
          ['quadraticCurveTo',14,46,-14,31],['quadraticCurveTo',-32,25,-28,11],['closePath']],
          G('#ffafd6','#de408a'),ink);
        this.box(-23, -33, 46, 14, 5, '#fce1a1', ink);
        this.line([[-17,-27],[16,-27]],white,2);
        this.face(-5, 3, state);
        if (state) this.star(34,-22,13,gold,ink);
        break;
      case 'clock':
        this.line([[-16,23],[-24,34]],ink,5);
        this.line([[16,23],[24,34]],ink,5);
        this.oval(-22,-22,13,9,pink,ink);
        this.oval(22,-22,13,9,pink,ink);
        this.oval(0,3,29,29,G('#ffd990','#ff784f'),ink);
        this.oval(0,3,22,22,white,ink,2);
        for (let index = 0; index < 12; index++) {
          const angle = TAU * index / 12;
          this.oval(Math.cos(angle)*17,3+Math.sin(angle)*17,1.35,1.35,ink);
        }
        this.line([[0,-10],[0,3],[10,10]],ink,3);
        this.oval(0,3,2.5,2.5,pink);
        break;
      case 'toast':
        this.path([['moveTo',-26,28],['lineTo',-27,-6],['bezierCurveTo',-43,-17,-32,-36,0,-34],
          ['bezierCurveTo',32,-36,43,-17,27,-6],['lineTo',26,28],['quadraticCurveTo',0,35,-26,28],['closePath']],
          G('#ffc478','#bd5b48'),ink);
        this.path([['moveTo',-20,24],['lineTo',-21,-9],['bezierCurveTo',-33,-19,-20,-28,0,-28],
          ['bezierCurveTo',20,-28,33,-19,21,-9],['lineTo',20,24],['closePath']],G('#fff6be','#f6b66c'));
        this.box(-8,-23,17,10,4,'#ffcc59');
        this.face(0,-1,state);
        if (state) this.star(35,-26,10,white,ink);
        break;
      case 'plant':
        this.oval(0,-10,17,30,G('#adf7a3','#39af83'),ink);
        this.line([[-12,3],[-23,-4],[-26,-17]],ink,10);
        this.line([[-12,3],[-23,-4],[-26,-17]],'#7ed38f',5);
        this.line([[13,1],[24,-9],[26,-20]],ink,10);
        this.line([[13,1],[24,-9],[26,-20]],'#7ed38f',5);
        this.polygon([[-24,16],[24,16],[18,38],[-18,38]],G('#ffbd92','#d35b61',75),ink);
        this.box(-27,12,54,10,4,'#ffac84',ink);
        this.face(0,-15,state);
        if (state) { this.star(-19,-31,9,pink,ink); this.star(20,-33,12,gold,ink); }
        break;
      case 'cloud':
        this.path([['moveTo',-28,18],['bezierCurveTo',-49,12,-39,-13,-23,-11],
          ['bezierCurveTo',-22,-36,13,-36,19,-16],['bezierCurveTo',39,-21,50,10,31,17],
          ['quadraticCurveTo',0,24,-28,18],['closePath']],G('#ffffff','#94b9ed'),ink);
        this.face(0,-4,state);
        if (state) this.polygon([[21,13],[11,30],[21,29],[13,43],[36,25],[24,25],[33,13]],gold,ink,2);
        break;
      case 'cup':
        this.oval(27,2,13,14,'#fb9b88',ink);
        this.oval(27,2,6,7,'#8a5471',ink,2);
        rim(-29,-16,57,46,[5,5,17,17],'#ffd9f4','#e374a8');
        this.oval(-1,-15,28,8,'#a1544a',ink);
        this.oval(-1,-14,16,4,'#ffd395');
        this.star(-1,8,10,white);
        break;
      case 'bell':
        this.oval(0,22,11,11,pink,ink);
        this.oval(0,-28,6,7,gold,ink);
        this.path([['moveTo',-28,16],['quadraticCurveTo',-16,7,-17,-7],
          ['bezierCurveTo',-17,-30,17,-30,17,-7],['quadraticCurveTo',16,7,28,16],
          ['quadraticCurveTo',0,24,-28,16],['closePath']],G('#fff6ad','#f0a641'),ink);
        this.path([['moveTo',-10,-6],['quadraticCurveTo',-9,-16,-1,-17]],null,white,3);
        break;
      case 'deliveryMoon':
      case 'moon':
        this.oval(0,0,33,33,G('#fff7ad','#f7a95e'),ink);
        this.oval(-18,-16,8,6,'#e9ad70');
        this.oval(17,-15,5,4,'#e9ad70');
        this.oval(17,22,6,4,'#e9ad70');
        if (art === 'deliveryMoon') {
          this.face(0,0,state > 1);
          if (state) this.prop('toast',25,18,.46,state > 1,.14);
        } else if (state === 1) {
          this.line([[-23,20],[22,-20]],ink,2);
          for (let i = -16; i < 20; i += 6) this.line([[i,-i-3],[i+4,-i+3]],paper,2);
        } else if (state > 1) {
          this.prop('cheese', 0, 1, .68, 0, -.16);
        } else this.face(0,0,0);
        break;
      case 'boot':
        this.path([['moveTo',-26,-31],['lineTo',8,-31],['lineTo',11,7],['quadraticCurveTo',39,5,37,26],
          ['lineTo',35,32],['lineTo',-28,32],['quadraticCurveTo',-32,8,-26,-31],['closePath']],
          G('#b7b0ff','#6753ab'),ink);
        this.box(-30,22,68,11,4,'#433269',ink);
        this.box(-29,-35,40,10,4,'#ffba71',ink);
        for (let y = -17; y < 9; y += 8) this.line([[-15,y],[4,y-3]],white,3);
        break;
      case 'cheese':
        this.polygon([[-33,-2],[-10,-28],[33,-9],[33,25],[-33,25]],G('#fff2a0','#efa143'),ink);
        this.polygon([[-33,-2],[-10,-28],[33,-9],[-6,1]],'#fff0a0',ink,2);
        this.oval(-14,10,6,5,'#df8b43');
        this.oval(20,14,7,5,'#df8b43');
        this.oval(13,-11,5,3,'#e5af65');
        this.oval(-10,-14,5,3,'#e5af65');
        if (state) this.prop('badge', 2, 7, .44, 1, .12);
        break;
      case 'camera':
        rim(-34,-19,68,45,9,'#dcc7ff','#886aab');
        this.box(-21,-25,23,10,4,pink,ink,2);
        this.box(18,-13,10,8,2,gold);
        this.oval(0,5,17,17,'#34274b',ink,2);
        this.oval(0,5,12,12,G('#a1eaff','#435998'),ink,2);
        this.oval(-3,1,4,3,white);
        if (state) this.prop('hat', 0, -2, .86, 0, -.18);
        break;
      case 'hat':
        this.oval(0,16,37,11,'#614385',ink);
        rim(-23,-25,46,43,[11,11,5,5],'#a388c8','#53366f');
        this.box(-23,5,46,11,2,pink,ink,2);
        this.box(4,5,13,11,2,gold,ink,2);
        break;
      case 'fridge':
        rim(-27,-38,54,79,10,white,'#73cdba');
        this.box(-23,-32,46,23,6,'#e8fff2',ink,2);
        this.box(-23,-5,46,41,6,state ? '#484064' : '#aef0d1',ink,2);
        this.line([[11,-24],[11,-16]],ink,3);
        if (state) this.prop('cheese',0,16,.45);
        else this.line([[11,3],[11,16]],ink,3);
        break;
      case 'badge':
        rim(-30,-20,60,40,7,'#fffaeb','#e6c9f4');
        this.box(-9,-24,18,8,3,pink,ink,2);
        this.oval(-15,0,7,7,state ? pink : '#cbb5dc');
        this.line([[-3,-4],[19,-4]],state ? ink : '#cbb5dc',2);
        this.line([[-3,4],[state ? 17 : 11,4]],state ? ink : '#cbb5dc',2);
        break;
      case 'pen':
        c.rotate(.61);
        rim(-8,-35,16,58,6,'#ff9dcb','#e34d8a');
        this.polygon([[-7,20],[7,20],[0,37]],gold,ink,2);
        this.line([[-3,-26],[-3,-5]],white,2);
        break;
      case 'mirror':
        this.oval(0,0,29,38,G('#ffe980','#dd8358'),ink);
        this.oval(0,0,23,31,G('#fff5ff','#83c2ef'),ink,2);
        if (state) this.prop('frog',0,2,.53,Math.max(0,state-1));
        else {
          this.line([[-14,1],[3,-21]],white,3);
          this.line([[-6,7],[15,-19]],white,2);
        }
        break;
      case 'rocket':
        this.polygon([[-14,6],[-27,12],[-30,32],[-10,24]],pink,ink);
        this.polygon([[14,6],[27,12],[30,32],[10,24]],pink,ink);
        if (state) this.polygon([[-10,21],[10,21],[0,44]],gold,ink,2);
        this.path([['moveTo',-16,24],['bezierCurveTo',-24,-2,-11,-26,0,-38],
          ['bezierCurveTo',11,-26,24,-2,16,24],['closePath']],G(white,'#a2abed'),ink);
        this.oval(0,-1,10,11,state ? mint : '#8ce0f1',ink,2);
        if (state > 1) this.prop('toast',0,-1,.24);
        else this.oval(-3,-5,3,4,white);
        break;
    }
    c.restore();
  }

  background() {
    const c = this.ctx;
    c.fillStyle = this.gradient('#393456','#151429',0,HEIGHT);
    c.fillRect(0,0,WIDTH,HEIGHT);
    if (this.image.naturalWidth) {
      const scale = Math.max(WIDTH / this.image.naturalWidth, HEIGHT / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale;
      const h = this.image.naturalHeight * scale;
      c.globalAlpha = .39;
      c.drawImage(this.image,(WIDTH-w)/2,(HEIGHT-h)/2,w,h);
      c.globalAlpha = 1;
    }
    c.fillStyle = this.gradient('#211735ae','#151025ed',0,HEIGHT);
    c.fillRect(0,0,WIDTH,HEIGHT);
    for (let y = 11; y < HEIGHT; y += 9) {
      for (let x = 6; x < WIDTH; x += 9) this.oval(x,y,.8,.8,'#fff2d41e');
    }
    this.line([[24,52],[376,52]],'#fff2d441',1);
  }

  titleArt() {
    const c = this.ctx;
    const sway = this.reduced ? 0 : Math.sin(this.clock * 2.1);
    this.oval(202,383,132,125,'#211632');
    this.oval(198,374,126,120,this.gradient('#fff09f','#ee8f8c',257,236),ink,4);
    c.save();
    c.beginPath();
    c.ellipse(198,374,122,116,0,0,TAU);
    c.clip();
    for (let i = 0; i < 17; i++) {
      const angle = TAU * i / 17 + this.clock * (this.reduced ? 0 : .03);
      this.polygon([[195,373],[195+Math.cos(angle)*166,373+Math.sin(angle)*166],
        [195+Math.cos(angle+.14)*166,373+Math.sin(angle+.14)*166]],'#fff9c65d');
    }
    for (let y = 385; y < 500; y += 8) {
      for (let x = 75; x < 325; x += 8) this.oval(x,y,1.1,1.1,'#9d436b3e');
    }
    c.restore();
    this.star(59,336,19,gold,ink);
    this.star(332,310,23,mint,ink);
    this.star(352,404,10,white,ink);
    this.star(56,428,9,pink,ink);
    this.star(138,286,10,white,ink);
    this.oval(205,463,114,14,'#71345c70');
    this.prop('sock',111,389-sway*4,1.23,1,-.31);
    this.prop('robot',283,398+sway*5,1.31,1,.22);
    this.prop('frog',195,377+sway*3,2.08,1,-.07);
    c.save();
    c.translate(197,471);
    c.rotate(-.085);
    this.box(-67,-14,134,31,4,ink);
    this.box(-69,-16,134,30,4,pink,ink,2.5);
    this.text('THINK SIDEWAYS!',-2,0,11,white);
    c.restore();
  }

  scenery(set, light, dark, accent) {
    const c = this.ctx;
    c.fillStyle = this.gradient(light,dark,203,344);
    c.fillRect(22,202,356,347);
    for (let y = 211; y < 537; y += 8) {
      for (let x = 28; x < 379; x += 8) this.oval(x + (y % 16 ? 3 : 0),y,1,1,'#39234c27');
    }
    if (set === 'space') {
      this.oval(100,288,124,115,'#fff0e024');
      this.oval(340,412,148,120,'#37244a28');
      for (let i = 0; i < 16; i++) this.star(34+(i*73)%332,223+(i*49)%258, i%4===0 ? 6 : 2.5,'#fff2c9bd');
    } else if (set === 'rooftop') {
      for (let i = 0; i < 10; i++) {
        const y = 337 + (i * 21) % 93;
        this.box(23 + i * 37,y,36,495-y,3,'#35265045');
        for (let row = y + 14; row < 467; row += 17) this.box(32+i*37,row,5,8,1,'#fff0b66b');
      }
    } else if (set === 'kitchen') {
      for (let y = 235; y <= 431; y += 34) this.line([[22,y],[378,y]],'#fff1ce5b',1.5);
      for (let x = 45; x <= 364; x += 36) this.line([[x,203],[x,454]],'#fff1ce5b',1.5);
      this.box(55,241,93,63,5,'#fff1ce62','#623e653f',2);
      this.line([[101,241],[101,304]],'#7e5b7549',3);
    } else {
      this.polygon([[65,203],[137,203],[279,485],[26,485]],'#fff5c848');
      this.polygon([[280,203],[338,203],[377,485],[142,485]],'#ffe29d34');
      this.star(64,270,12,accent);
      this.star(337,281,9,accent);
    }
    this.polygon([[24,464],[376,464],[376,550],[24,550]],'#281f493c');
    for (let i = 0; i < 6; i++) this.line([[24+i*70,466],[10+i*76,548]],'#f6e2ff35',1.4);
    this.line([[23,465],[377,465]],'#34224f5b',2);
  }

  scene(game, pointer, selection) {
    const c = this.ctx;
    const { level } = game;
    const [light,dark,accent] = THEMES[level.theme];
    this.box(21,207,358,347,15,'#0a081bab');
    c.save();
    c.beginPath();
    c.roundRect(24,202,352,344,12);
    c.clip();
    this.layer('scene', level.set + level.theme, () => this.scenery(level.set,light,dark,accent));
    for (const clue of level.clues) {
      const active = pointer?.from === clue.id || selection === clue.id;
      const target = pointer?.over === clue.id && pointer.from !== clue.id;
      const drag = pointer?.dragging && pointer.from === clue.id;
      const state = level.steps.slice(0,game.step).filter(step => step.effect === clue.id).length;
      const sway = this.reduced || game.phase === 'paused' ? 0 : Math.sin(this.clock * 2 + clue.x) * 1.7;
      const radius = Math.min(34 * clue.scale, 42);
      this.oval(clue.x,clue.y+34*clue.scale,radius,7,'#301d4a62');
      if (active || target) this.oval(clue.x,clue.y,40*clue.scale,44*clue.scale,'#fff7bb44',white,2);
      if (drag) c.globalAlpha = .24;
      this.prop(clue.art,clue.x,clue.y+sway,clue.scale,state);
      c.globalAlpha = 1;
      const width = clue.name.length * 5.8 + 15;
      const labelY = clue.y + Math.max(34, 35 * clue.scale) + 6;
      this.box(clue.x-width/2,labelY,width,16,7,target ? gold : '#2f2445',null);
      this.text(clue.name,clue.x,labelY+8.5,10,target ? ink : white);
    }
    if (pointer?.dragging) {
      const clue = level.clues.find(item => item.id === pointer.from);
      if (clue) {
        const state = level.steps.slice(0,game.step).filter(step => step.effect === clue.id).length;
        this.line([[clue.x,clue.y],[pointer.x,pointer.y]],'#fff4dcaa',2);
        this.oval(pointer.x,pointer.y+27,36,9,'#211b397f');
        this.prop(clue.art,pointer.x,pointer.y,clue.scale,state,-.13);
      }
    }
    c.restore();
    this.box(24,202,352,344,12,null,ink,4);
    this.box(28,206,344,336,9,null,'#fff2d18b',1);
    this.box(37,214,92,21,4,ink);
    this.text('EVIDENCE',83,225,10,accent);
    this.text(String(game.index+1).padStart(2,'0'),351,225,15,ink);
  }

  react(event, game) {
    const clue = game.level.clues.find(item => item.id === event.clue);
    if (!clue) return;
    const { x, y } = clue;
    if (event.type === 'miss') {
      this.shake = .2;
      this.popups.push({ x, y: y-40, age: 0, words: 'NOPE!', color: pink });
      return;
    }
    const count = this.reduced ? 0 : event.type === 'win' ? 44 : 20;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = 38 + Math.random() * 170;
      this.particles.push({x,y, vx:Math.cos(angle)*speed,vy:Math.sin(angle)*speed-45,
        age:0,life:.43+Math.random()*.66,color:[gold,pink,mint,purple,white][i%5],size:2+Math.random()*5});
    }
    this.shake = .21;
    this.popups.push({ x: Math.max(86,Math.min(314,x)), y: Math.max(253,y-42), age: 0,
      words: event.combo > 1 ? `+${event.points}  ×${event.combo}` : `+${event.points}`, color: mint });
  }

  frame(game, pointer, selection, dt) {
    const c = this.ctx;
    if (game.phase !== 'paused') this.clock += dt;
    c.setTransform(this.canvas.width/WIDTH,0,0,this.canvas.height/HEIGHT,0,0);
    c.lineCap = 'round';
    c.lineJoin = 'round';
    this.layer('background', this.image.naturalWidth, () => this.background());
    if (game.phase === 'ready') {
      this.titleArt();
      return;
    }
    const elapsed = game.phase === 'paused' ? 0 : dt;
    this.shake = Math.max(0,this.shake-elapsed);
    c.save();
    if (!this.reduced && this.shake) c.translate(Math.sin(this.clock*114)*this.shake*22,Math.cos(this.clock*121)*this.shake*12);
    this.scene(game,pointer,selection);
    c.restore();
    for (const p of this.particles) {
      p.age += elapsed;
      p.x += p.vx * elapsed;
      p.y += p.vy * elapsed;
      p.vy += 150 * elapsed;
      c.globalAlpha = Math.max(0,1-p.age/p.life);
      this.star(p.x,p.y,p.size,p.color);
    }
    this.particles = this.particles.filter(p => p.age < p.life);
    for (const popup of this.popups) {
      popup.age += elapsed;
      c.globalAlpha = Math.max(0,Math.min(1,(1-popup.age)*3));
      const y = popup.y - (this.reduced ? 0 : popup.age*36);
      this.box(popup.x-48,y-13,96,26,8,ink,white,1);
      this.text(popup.words,popup.x,y,15,popup.color);
    }
    this.popups = this.popups.filter(popup => popup.age < 1);
    c.globalAlpha = 1;
  }
}
