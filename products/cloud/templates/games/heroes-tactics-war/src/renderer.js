import { BOARD, COLORS } from './config.js';

const WIDTH = 790;
const HEIGHT = 456;
const RADIUS = 43;
const STEP_X = Math.sqrt(3) * RADIUS;
const STEP_Y = 53;
const TAU = Math.PI * 2;
const point = (c,r) => ({ x: 59 + (c + (r & 1) * .5) * STEP_X, y: 86 + r * STEP_Y });
const paths = new Map();

function shape(ctx, source, fill, stroke, width = 1) {
  if (!paths.has(source)) paths.set(source,new Path2D(source));
  const path = paths.get(source);
  if (fill) { ctx.fillStyle = fill; ctx.fill(path); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(path); }
}

function gradient(ctx, y, end, stops) {
  const fill = ctx.createLinearGradient(0,y,0,end);
  stops.forEach(([at,color]) => fill.addColorStop(at,color));
  return fill;
}

function oval(ctx, x, y, rx, ry, color) {
  ctx.beginPath();
  ctx.ellipse(x,y,rx,ry,0,0,TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

function traceHex(ctx, x, y, radius) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = i * TAU / 6 - Math.PI / 2;
    ctx.lineTo(x + Math.cos(a) * radius, y + Math.sin(a) * radius * .82);
  }
  ctx.closePath();
}

function hex(ctx, x, y, radius, fill, stroke) {
  traceHex(ctx,x,y,radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
}

function crystal(ctx, x, y, tall = 1) {
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(.9,tall);
  oval(ctx,0,0,30,12,'#07161990');
  shape(ctx,'M-21 0 -25-16 -19-28 -10-23 -6-39 3-45 15-31 16-16 24-20 28-8 18 3 1 9Z','#192d33','#617777');
  shape(ctx,'M-19-28 -10-23 -6-39 3-45 5-23 -3-12 -18-14 -25-16Z','#697f77','#a3ac90');
  shape(ctx,'M3-45 15-31 16-16 5-8 5-23Z','#354e52','#81928a');
  shape(ctx,'M-18-14 -3-12 5-8 1 9 -21 0Z','#30494b');
  shape(ctx,'M12-7 17-19 24-20 23-9 18 3 9 4Z','#548882','#94c4aa');
  shape(ctx,'M0-28 4-23 1-17 -2-20Z','#d6eabd');
  ctx.restore();
}

function ward(ctx, x, y) {
  ctx.save();
  ctx.translate(x,y);
  hex(ctx,0,0,26,'#8772be37','#bbaaff80');
  hex(ctx,0,0,20,null,'#c7b2ee55');
  shape(ctx,'M-15 0 0-12 15 0 0 12Z M0-12V12 M-15 0H15',null,'#c9bbff90');
  oval(ctx,0,0,2.5,2,'#dbc7ff');
  ctx.restore();
}

function terrain(ctx, game) {
  for (let r = 0; r < BOARD.rows; r++) {
    for (let c = 0; c < BOARD.cols; c++) {
      const {x,y} = point(c,r);
      const shade = gradient(ctx,y-36,y+38,[[0,'#f5e2a628'],[.48,'#00000000'],[1,'#050f1990']]);
      hex(ctx,x,y+7,RADIUS-1,'#0c1a23','#75928a40');
      hex(ctx,x,y,RADIUS-1,game.level.ground,'#c4d3ae79');
      hex(ctx,x,y,RADIUS-2,shade,null);
      hex(ctx,x,y,RADIUS-6,null,'#d3e1c027');
      ctx.save();
      traceHex(ctx,x,y,RADIUS-4);
      ctx.clip();
      const seed = c * 37 + r * 61;
      for (let i = 0; i < 12; i++) {
        const dx = (seed + i * 23) % 63 - 31;
        const dy = (seed * 3 + i * i * 13) % 58 - 29;
        oval(ctx,x+dx,y+dy,2+i%5,1+i%2,i%3 ? '#09182230' : '#e5dcc331');
      }
      ctx.strokeStyle = '#d9daa324';
      ctx.beginPath();
      ctx.moveTo(x-25,y+12); ctx.lineTo(x-7,y+8); ctx.lineTo(x+7,y+11); ctx.lineTo(x+25,y+4);
      ctx.moveTo(x-7,y+8); ctx.lineTo(x-10,y-1);
      ctx.stroke();
      ctx.restore();
      if (game.ward(c,r)) ward(ctx,x,y);
    }
  }
}

function knight(ctx, color, enemy) {
  const metal = gradient(ctx,-63,-8,[[0,'#f8ebc4'],[.29,enemy?'#ba8593':'#9dc7c6'],[.55,enemy?'#583d54':'#426871'],[.76,'#bdc9b7'],[1,'#294352']]);
  const gold = enemy ? '#efa28c' : '#f9d68c';
  shape(ctx,'M-12-34 -20-3 -9 5 5 1 14 6 18-8 12-40Z',color,'#101924',2);
  shape(ctx,'M-6-20 -13-5 -11 0 -1 0 3-18 8-5 9 0 20 0 18-5 13-25Z',metal,'#131f2b',2);
  shape(ctx,'M-17-38 -10-48 9-49 18-38 13-23 4-19 -9-23Z',metal,'#1a2832',2);
  shape(ctx,'M-16-39 -7-35 0-25 9-34 15-38 M-9-23 11-23',null,gold,2);
  shape(ctx,'M-22-33 -20-43 -12-46 -8-39 -12-31Z M12-40 18-46 25-40 25-33 16-32Z',metal,gold);
  shape(ctx,'M-10-57 -5-64 5-65 12-57 11-41 0-36 -10-44Z',metal,gold,1.4);
  shape(ctx,'M-9-53 9-54 7-49 1-47 -7-49Z','#152734');
  shape(ctx,'M-6-51 7-52',null,enemy?'#ff745c':'#b5fff0',1.6);
  shape(ctx,'M-3-65 2-72 10-71 14-67 4-67 3-62Z',color,gold);
  shape(ctx,'M-22-34 -32-31 -30-16 -21-7 -11-18 -11-32Z',metal,gold,1.8);
  shape(ctx,'M-22-29 -25-22 -22-14 -18-22Z',color,gold,1.2);
  shape(ctx,'M23-23 34-56 32-64 26-57 19-27Z',metal,'#e9e7cc',1.3);
  shape(ctx,'M16-28 27-24 M22-26 17-16',null,gold,3);
}

function griffin(ctx, color, enemy, flap) {
  const feather = gradient(ctx,-69,-8,[[0,'#fff1c6'],[.35,'#d9bf89'],[.75,enemy?'#855157':'#896546'],[1,'#292237']]);
  shape(ctx,'M-9-20 Q-26-36 -33-23 Q-40-15 -43-23 Q-45-33 -34-34',null,'#bd895d',3);
  shape(ctx,'M-28-18 Q-25-33 -4-31 L12-43 24-30 22-14 27-4 17 0 11-11 -10-10 -17 0 -27-1 -24-10Z',feather,'#392d2e',2);
  ctx.save();
  ctx.rotate(flap);
  shape(ctx,'M8-23 Q-7-33 -26-34 L-49-58 -41-56 -36-71 -27-64 -20-64 -16-49 -8-63 -4-52 1-47 8-35Z',feather,'#f9d68cae',1.5);
  shape(ctx,'M-42-56 -21-45 -12-35 M-35-65 -23-51 M-20-62 -16-47 M-7-55 -5-43',null,'#fff1c895',1.5);
  ctx.restore();
  shape(ctx,'M8-34 12-44 10-56 19-53 25-56 35-49 38-43 29-38 24-25 21-34 15-27Z',feather,'#fff0c5',1.2);
  shape(ctx,'M28-46 37-46 43-40 36-38 35-41 29-40Z','#f7b460','#51332a');
  shape(ctx,'M15-29 19-22 24-27 26-33Z',color,'#ffda8a');
  oval(ctx,29,-48,2,1.6,'#241c2c');
  oval(ctx,29.5,-48.5,.7,.7,'#fff5d3');
}

function caster(ctx, color, enemy) {
  const robe = gradient(ctx,-60,0,[[0,enemy?'#ad8bbe':'#9ba6e5'],[.33,enemy?'#6c3b76':'#3f5584'],[.67,enemy?'#492c53':'#253959'],[1,'#151d32']]);
  const light = enemy ? '#ff97bd' : '#a8f1ff';
  shape(ctx,'M-12-42 -18-19 -24-3 -9 2 5-2 21 1 16-27 12-42Z',robe,'#191e32',2);
  shape(ctx,'M-11-39 -8-23 -11-7 M6-40 4-22 10-4 M-20-3 -9 1 5-3 20 0',null,'#e1bc7f',1.4);
  shape(ctx,'M-16-42 -13-57 0-65 13-54 16-40 1-32Z',robe,'#d2c8b2',1.3);
  shape(ctx,'M-10-48 -2-56 9-48 8-41 1-37 -7-41Z','#161b2a');
  shape(ctx,'M-6-44 -2-45 M3-45 7-45',null,light,1.8);
  shape(ctx,'M-15-39 -23-33 -21-25 -11-31 M12-39 19-33 27-39 30-33 19-24 12-26',robe,'#bfbbba');
  shape(ctx,'M27 1 32-56 M32-56 25-63 33-73 40-64 32-56',null,'#d7af78',2.8);
  ctx.save();
  ctx.shadowColor = light;
  ctx.shadowBlur = 15;
  shape(ctx,'M32-71 37-64 32-58 29-64Z',light);
  ctx.restore();
  shape(ctx,'M-4-33 1-29 6-34 2-39Z',color,'#fff1be');
}

function beast(ctx, color) {
  const hide = gradient(ctx,-40,2,[[0,'#a27675'],[.5,'#65404a'],[1,'#241f37']]);
  shape(ctx,'M-23-17 -38-31 -42-27 -32-17 -30-9 -31-2 -22 0 -14-11 5-11 11-1 20 0 16-9 25-15 35-15 41-23 34-28 27-28 24-37 19-32 12-38 8-28 -12-31Z',hide,'#e18b7480',1.7);
  shape(ctx,'M-20-28 -13-38 -8-30 -2-41 2-31 11-37 11-27 3-21Z',color,'#ffb188');
  shape(ctx,'M24-24 30-23 M34-19 37-20',null,'#ffd08d',2);
  shape(ctx,'M13-28 14-19 23-16',null,'#fcb48b',1.6);
}

function unitArt(ctx, unit, time) {
  const color = unit.ally ? COLORS.allyDark : COLORS.foeDark;
  if (unit.type === 'griffin') griffin(ctx,color,!unit.ally,Math.sin(time*3) * .09);
  else if (unit.type === 'mage' || unit.type === 'witch') caster(ctx,color,!unit.ally);
  else if (unit.type === 'hound') beast(ctx,color);
  else knight(ctx,color,!unit.ally);
}

export class Renderer {
  constructor(canvas, arena) {
    this.canvas = canvas;
    this.arena = arena;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.terrain = document.createElement('canvas');
    this.terrain.width = WIDTH * 2;
    this.terrain.height = HEIGHT * 2;
    this.terrain.getContext('2d').scale(2,2);
    this.stage = -1;
    this.effects = [];
    this.moves = new Map();
    this.time = 0;
    this.shake = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.width = rect.width;
    this.height = rect.height;
    this.pixelRatio = Math.min(devicePixelRatio || 1,2);
    this.canvas.width = Math.max(1,Math.round(rect.width*this.pixelRatio));
    this.canvas.height = Math.max(1,Math.round(rect.height*this.pixelRatio));
  }

  layout() {
    const rect = this.arena.getBoundingClientRect();
    const canvas = this.canvas.getBoundingClientRect();
    this.scale = Math.min(rect.width / WIDTH,rect.height / HEIGHT);
    this.left = rect.left - canvas.left + (rect.width - WIDTH*this.scale)/2;
    this.top = rect.top - canvas.top + (rect.height - HEIGHT*this.scale)/2;
  }

  cellAt(clientX,clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = (clientX - rect.left - this.left) / this.scale;
    const y = (clientY - rect.top - this.top) / this.scale;
    for (let r = 0; r < BOARD.rows; r++) {
      for (let c = 0; c < BOARD.cols; c++) {
        const tile = point(c,r);
        const dx = Math.abs(x - tile.x);
        const dy = Math.abs(y - tile.y);
        if (dx <= STEP_X/2 && dy <= RADIUS*.82 - dx*.82/Math.sqrt(3)) return {c,r};
      }
    }
    return null;
  }

  receive(events) {
    for (const event of events) {
      if (!event.unit) continue;
      const { x, y } = point(event.unit.c,event.unit.r);
      if (event.kind === 'move') {
        this.moves.set(event.unit.id,{ from: point(event.from.c,event.from.r), time: this.time });
        continue;
      }
      const color = event.kind === 'guard' ? COLORS.ally : event.kind === 'spell' || event.kind === 'splash' ? COLORS.ward : COLORS.gold;
      const sparks = Array.from({length: this.reduced ? 4 : 19}, (_,i) => {
        const a = Math.random()*TAU;
        const v = 34 + Math.random()*125;
        return { vx: Math.cos(a)*v, vy: Math.sin(a)*v-38, size: 1+i%3 };
      });
      this.effects.push({ ...event, x, y, color, sparks, time: this.time });
      if (!this.reduced && ['spell','hit','fall'].includes(event.kind)) this.shake = .2;
    }
  }

  reset() {
    this.effects.length = 0;
    this.moves.clear();
    this.shake = 0;
  }

  back(ctx, title) {
    const w = this.width, h = this.height;
    const bg = this.background;
    ctx.fillStyle = gradient(ctx,0,h,[[0,'#1d3a45'],[.48,'#172d36'],[1,'#080e17']]);
    ctx.fillRect(0,0,w,h);
    if (bg.complete && bg.naturalWidth) {
      const size = Math.max(w/bg.naturalWidth,h/bg.naturalHeight);
      ctx.drawImage(bg,(w-bg.naturalWidth*size)/2,(h-bg.naturalHeight*size)/2,bg.naturalWidth*size,bg.naturalHeight*size);
    }
    const side = ctx.createLinearGradient(0,0,w,0);
    side.addColorStop(0,'#080f1af0');
    side.addColorStop(.42,title?'#0b1420ae':'#09151a82');
    side.addColorStop(1,'#0b17287d');
    ctx.fillStyle = side;
    ctx.fillRect(0,0,w,h);
    ctx.fillStyle = gradient(ctx,0,h,[[0,'#060c1894'],[.32,'#09151b22'],[.68,'#090f1c3a'],[1,'#080f1af9']]);
    ctx.fillRect(0,0,w,h);
    if (!this.reduced) {
      for (let i = 0; i < 40; i++) {
        const x = ((i*.618) % 1) * w + Math.sin(this.time*.9+i)*15;
        const y = ((i*.431 + 1 - (this.time*.012)%1)%1) * h;
        const glow = .12 + (1+Math.sin(i+this.time*1.6))*.21;
        ctx.globalAlpha = glow;
        oval(ctx,x,y,1+i%3*.55,1+i%3*.55,i%3 ? '#b9f7ae' : '#ffdb8c');
      }
      ctx.globalAlpha = 1;
    }
  }

  troop(ctx, unit, selected, title) {
    const cell = point(unit.c,unit.r);
    const move = this.moves.get(unit.id);
    const progress = !move || this.reduced ? 1 : Math.min(1,(this.time-move.time)/.23);
    const weight = 1 - (1-progress)**3;
    const x = progress < 1 ? move.from.x + (cell.x - move.from.x)*weight : cell.x;
    const y = progress < 1 ? move.from.y + (cell.y - move.from.y)*weight : cell.y;
    const color = unit.ally ? COLORS.ally : COLORS.foe;
    ctx.save();
    ctx.translate(x,y);
    oval(ctx,0,4,28,13,'#050d18ac');
    hex(ctx,0,0,26,unit.ally?'#173f48':'#542f40',color);
    hex(ctx,0,0,21,null,'#ffe8c54d');
    if (selected || unit.guard) {
      ctx.save();
      ctx.shadowColor = color;
      ctx.shadowBlur = 14;
      hex(ctx,0,0,32,null,unit.guard ? COLORS.gold : color);
      ctx.restore();
    }
    const lift = this.reduced ? 0 : Math.sin(this.time*2.8 + unit.r) * (unit.type === 'griffin' ? 4 : 1.4) + Math.sin(progress*Math.PI)*12;
    ctx.translate(0,-3-lift);
    if (!unit.ally && unit.type !== 'witch') ctx.scale(-1,1);
    if (unit.type === 'titan') ctx.scale(1.12,1.12);
    if (unit.type === 'raider') ctx.scale(.83,.83);
    unitArt(ctx,unit,this.reduced ? 0 : this.time);
    ctx.restore();
    if (!title) {
      ctx.fillStyle = '#09151f';
      ctx.fillRect(x-22,y+13,44,8);
      ctx.fillStyle = color;
      ctx.fillRect(x-20,y+15,40*(unit.hp/unit.max),4);
      if (unit.acted && unit.ally) oval(ctx,x+30,y+1,3,3,'#f4cf8c');
    }
  }

  bursts(ctx) {
    this.effects = this.effects.filter(event => this.time - event.time < .9);
    for (const event of this.effects) {
      const { x,y,from,color,label,sparks,kind } = event;
      const age = this.time - event.time;
      ctx.save();
      if (from && (kind === 'bolt' || kind === 'spell') && age < .26) {
        const origin = point(from.c,from.r);
        const p = Math.min(age/.18,1);
        const beamX = origin.x + (x-origin.x)*p;
        const beamY = origin.y + (y-origin.y)*p - 25;
        ctx.shadowColor = color;
        ctx.shadowBlur = 20;
        ctx.beginPath(); ctx.moveTo((origin.x+beamX)/2,(origin.y+beamY)/2-23); ctx.lineTo(beamX,beamY);
        ctx.strokeStyle = color; ctx.lineWidth = 4; ctx.stroke();
        ctx.shadowBlur = 0;
      }
      ctx.globalAlpha = Math.max(0,1-age/.8);
      hex(ctx,x,y-10,18+age*52,null,color);
      for (const spark of sparks) oval(ctx,x+spark.vx*age,y-19+spark.vy*age+86*age*age,spark.size,spark.size,color);
      if (label) {
        ctx.font = '800 19px system-ui';
        ctx.textAlign = 'center';
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#071321';
        ctx.strokeText(label,x,y-55-age*36);
        ctx.fillStyle = color;
        ctx.fillText(label,x,y-55-age*36);
      }
      ctx.restore();
    }
  }

  draw(game, dt) {
    this.time += dt;
    this.layout();
    const ctx = this.ctx;
    ctx.setTransform(this.pixelRatio,0,0,this.pixelRatio,0,0);
    const title = game.phase === 'title';
    this.back(ctx,title);
    if (!(this.scale > 0)) return;
    if (this.stage !== game.stage) {
      this.stage = game.stage;
      const layer = this.terrain.getContext('2d');
      layer.clearRect(0,0,WIDTH,HEIGHT);
      terrain(layer,game);
    }
    this.shake = Math.max(0,this.shake-dt);
    ctx.save();
    ctx.translate(this.left + Math.sin(this.time*108)*this.shake*18,this.top);
    ctx.scale(this.scale,this.scale);
    const fog = ctx.createRadialGradient(395,220,100,395,220,397);
    fog.addColorStop(0,'#b9dec951');
    fog.addColorStop(.75,'#537c7540');
    fog.addColorStop(1,'#52727700');
    ctx.fillStyle = fog;
    ctx.fillRect(0,0,WIDTH,HEIGHT);
    ctx.shadowColor = '#030a13';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 12;
    ctx.drawImage(this.terrain,0,0,WIDTH,HEIGHT);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;

    if (!title && game.turn === 'deploy') {
      for (let r = 0; r < BOARD.rows; r++) {
        for (let c = 0; c < 3; c++) {
          const {x,y} = point(c,r);
          hex(ctx,x,y,RADIUS-3,'#54dbdc34','#81f5e58f');
        }
      }
    }
    if (!title && game.turn === 'player' && game.active) {
      if (!game.active.moved && game.targeting !== 'skill') {
        for (const cell of game.reachable(game.active)) {
          const {x,y} = point(cell.c,cell.r);
          hex(ctx,x,y,RADIUS-3,'#72ebe02d','#89f1e48a');
          oval(ctx,x,y,3,3,'#b5ffff9d');
        }
      }
      for (const foe of game.living(false)) {
        if (!game.canAttack(game.active,foe)) continue;
        const {x,y} = point(foe.c,foe.r);
        hex(ctx,x,y,RADIUS-4,'#ff8d6c38','#ffc4a5');
      }
    }
    if (this.hover && game.phase === 'playing' && game.turn !== 'enemy') {
      const {x,y} = point(this.hover.c,this.hover.r);
      hex(ctx,x,y,RADIUS-4,null,'#fff2c2da');
    }
    for (let row = 0; row < BOARD.rows; row++) {
      for (const [c,r] of game.level.rocks) {
        if (r !== row) continue;
        const {x,y} = point(c,r);
        crystal(ctx,x,y,.9+(c%3)*.14);
      }
      for (const unit of game.units) {
        if (unit.hp && unit.r === row) this.troop(ctx,unit,!title && unit === game.active,title);
      }
    }
    this.bursts(ctx);
    ctx.restore();
  }
}

export function drawPortrait(canvas, type) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.save();
  ctx.translate(canvas.width/2,canvas.height*.99);
  ctx.scale(.63,.63);
  unitArt(ctx,{type,ally:true},0);
  ctx.restore();
}
