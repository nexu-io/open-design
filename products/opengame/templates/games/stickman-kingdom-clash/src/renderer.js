import { FIELD, PALETTE, RULES, TROOPS } from './config.js';

const { width: W, height: H, lanes } = FIELD;
const sides = [PALETTE.ally, PALETTE.foe];
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

function shape(ctx, points, fill, stroke, width = 1) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(); }
}

function line(ctx, points, color, width) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function ellipse(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, x, y, xx, yy, ...stops) {
  const fill = ctx.createLinearGradient(x, y, xx, yy);
  for (const [at, color] of stops) fill.addColorStop(at, color);
  return fill;
}

function stone(ctx, x, y, w, h, a, b) {
  ctx.fillStyle = gradient(ctx, x, y, x + w * 0.7, y + h, [0, a], [1, b]);
  ctx.fillRect(x, y, w, h);
}

function fortress(ctx, side, clock, hp) {
  const colors = sides[side];
  ctx.save();
  ctx.translate(FIELD.gates[side], 0);
  ctx.scale(side ? -1 : 1, 1);
  ellipse(ctx, -16, 631, 103, 20, '#070811a8');
  shape(ctx, [[-92,610],[-65,572],[57,572],[84,610],[59,634],[-81,631]], '#161c2b', '#37303a', 2);
  shape(ctx, [[-81,609],[-46,584],[49,583],[68,607],[52,622],[-72,621]], '#30323d', '#49404a');
  stone(ctx, -78, 405, 123, 196, '#4a4654', '#141a29');
  stone(ctx, -78, 405, 21, 196, '#706371', '#2b2b3b');
  stone(ctx, 45, 405, 19, 196, '#292936', '#171a29');
  for (let row = 0; row < 10; row++) {
    const y = 425 + row * 17;
    line(ctx, [[-76,y],[44,y]], '#151926bb', 1.4);
    for (let x = -63 + (row % 2) * 13; x < 43; x += 26) {
      line(ctx, [[x,y],[x,y+17]], '#161926aa', 1);
    }
  }
  stone(ctx, -88, 395, 152, 23, '#746372', '#252736');
  const caps = [[-89,395],[-89,374],[-65,374],[-65,389],[-47,389],[-47,371],[-24,371],[-24,389],
    [-6,389],[-6,371],[17,371],[17,389],[35,389],[35,374],[63,374],[63,405],[-89,405]];
  shape(ctx, caps, gradient(ctx, 0, 372, 0, 405, [0,'#6d5e70'],[1,'#313141']), '#82707d');
  ctx.fillStyle = '#141722';
  ctx.beginPath();
  ctx.moveTo(-39, 598); ctx.lineTo(-39, 548);
  ctx.quadraticCurveTo(-39, 507, -4, 497); ctx.quadraticCurveTo(33, 510, 33, 548);
  ctx.lineTo(33, 598); ctx.closePath(); ctx.fill();
  ctx.lineWidth = 9; ctx.strokeStyle = '#575162'; ctx.stroke();
  ctx.save(); ctx.clip();
  ctx.fillStyle = gradient(ctx, 0, 505, 0, 598, [0,colors.ink],[1,'#100d16']);
  ctx.fillRect(-40, 500, 74, 100);
  for (let x = -30; x < 35; x += 13) line(ctx, [[x,505],[x,601]], '#83758485', 2);
  line(ctx, [[-42,558],[35,558]], '#92808b66', 2);
  ctx.restore();
  const wind = Math.sin(clock * 3.5 + side) * 4;
  line(ctx, [[-42,402],[-42,322]], '#e1b887', 3);
  ellipse(ctx, -42, 321, 3, 3, '#ffdaa2');
  shape(ctx, [[-40,328],[-9,331],[25,323+wind],[15,345+wind],[25,362+wind],[-13,369],[-40,366]],
    gradient(ctx, -42, 329, 24, 365, [0,colors.dark],[0.45,colors.cloth],[1,colors.dark]), colors.lit);
  shape(ctx, [[-12,338],[-4,346],[-12,356],[-20,346]], '#ffebaf');
  for (const x of [-63, 50]) {
    const glow = ctx.createRadialGradient(x, 518, 1, x, 518, 31);
    glow.addColorStop(0, '#ffb24795'); glow.addColorStop(1, '#ff782700');
    ellipse(ctx, x, 518, 32, 32, glow);
    const flame = Math.sin(clock * 11 + x) * 3;
    shape(ctx, [[x-6,525],[x-6,517],[x+flame,503],[x+5,514],[x+7,523],[x,529]], '#ff9b48');
    shape(ctx, [[x-3,525],[x,514],[x+3,525]], '#fff2b3');
    shape(ctx, [[x-9,529],[x+9,529],[x+4,536],[x-4,536]], '#a77a59');
  }
  if (hp < 0.52) line(ctx, [[36,425],[24,447],[31,457],[16,483],[19,496]], '#151424', 4);
  ctx.restore();
}

function soldier(ctx, unit, clock, rally) {
  const { side, kind, x, lane } = unit;
  const colors = sides[side], troop = TROOPS[kind], y = lanes[lane];
  const step = unit.moving ? Math.sin(unit.stride) : 0;
  const swing = Math.sin(Math.PI * unit.swing / troop.reach);
  const bob = Math.abs(step) * -3 + Math.sin(clock * 5 + x) * 1.2;
  ellipse(ctx, x, y + 2, 23 * troop.bulk, 5, '#10101bb3');
  if (rally && !side) {
    ellipse(ctx, x, y, 31, 9, '#ffc06554');
    line(ctx, [[x-17,y+4],[x+16,y+4]], '#ffcf79aa', 1.5);
  }
  ctx.save();
  ctx.translate(x + (side ? -1 : 1) * swing * 6, y + bob);
  ctx.scale((side ? -1 : 1) * troop.bulk, troop.bulk);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const hips = [0,-21], chest = [4,-39], head = [5,-52];
  const back = [-9-step*11, -1], front = [11+step*11, -1];
  shape(ctx, [[0,-39],[-14,-36],[-25-step*3,-14],[-10,-17],[7,-26]], colors.dark, colors.ink, 2);
  for (const [foot, knee] of [[back,[-7-step*5,-11]], [front,[9+step*5,-12]]]) {
    line(ctx, [hips,knee,foot,[foot[0]+4,foot[1]]], colors.ink, 8);
    line(ctx, [hips,knee,[foot[0],foot[1]-2]], colors.dark, 3);
  }
  line(ctx, [hips,chest], colors.ink, 13);
  line(ctx, [hips,chest], colors.cloth, 7);
  line(ctx, [[-2,-22],[2,-35]], colors.lit, 2);
  line(ctx, [chest,[-9,-29],[-4,-22]], colors.ink, 6);
  const hand = [17 + swing * 9,-27 - swing * 12];
  line(ctx, [chest,[10,-31],hand], colors.ink, 8);
  line(ctx, [chest,[10,-31],hand], colors.cloth, 3);
  ellipse(ctx, ...head, 12, 12, colors.ink);
  const helmet = gradient(ctx, 0,-62, 9,-44, [0,colors.lit],[0.43,colors.cloth],[1,colors.dark]);
  ellipse(ctx, 4,-53, 10, 9, unit.hit > 0 ? '#ffe7be' : helmet);
  line(ctx, [[3,-52],[15,-54]], colors.ink, 5);
  line(ctx, [[8,-53],[14,-54]], '#fff4c8', 1.7);
  if (kind === 'guard') {
    shape(ctx, [[12,-40],[28,-37],[31,-21],[23,-11],[12,-21]], colors.ink, colors.lit, 2);
    shape(ctx, [[15,-37],[26,-34],[27,-22],[23,-16],[16,-23]], helmet);
    line(ctx, [[21,-34],[22,-22]], colors.lit, 2);
  } else if (kind === 'bow') {
    ctx.beginPath(); ctx.moveTo(16,-50); ctx.quadraticCurveTo(38,-33,18,-17);
    ctx.strokeStyle = '#e0a064'; ctx.lineWidth = 3; ctx.stroke();
    line(ctx, [[16,-50],[12-swing*9,-34],[18,-17]], colors.lit, 1);
    if (unit.swing > 0.1) line(ctx, [[13,-34],[36,-35]], '#ffc986', 1.4);
  } else {
    ctx.save();
    ctx.translate(...hand);
    ctx.rotate(-0.37 + swing * 1.4);
    shape(ctx, [[-3,1],[-3,-26],[0,-33],[4,-25],[4,1]], '#f5e4c3', colors.ink, 1.6);
    line(ctx, [[1,-25],[1,-4]], '#fff9df', 1.5);
    line(ctx, [[-7,1],[8,1]], '#e8ab68', 3);
    ctx.restore();
  }
  ctx.restore();
  if (unit.hp < unit.maxHp) {
    ctx.fillStyle = '#1c1721'; ctx.fillRect(x-15,y-73*troop.bulk,30,3);
    ctx.fillStyle = colors.cloth; ctx.fillRect(x-15,y-73*troop.bulk,30*Math.max(0,unit.hp/unit.maxHp),3);
  }
}

export function drawTroopIcon(canvas, kind) {
  const ctx = canvas.getContext('2d');
  ctx.scale(0.94, 0.94);
  ctx.translate(-189, -550);
  soldier(ctx, { side: 0, kind, x: 218, lane: 2, hp: 1, maxHp: 1, swing: 0 }, 0, false);
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = W;
    this.backdrop.height = H;
    this.image = new Image();
    this.image.onload = () => this.paintBackdrop();
    this.image.src = './assets/bg.jpg';
    this.clock = 0;
    this.particles = [];
    this.words = [];
    this.flashes = [];
    this.shake = 0;
    this.hover = -1;
    this.paintBackdrop();
  }

  resize() {
    const { width, height } = this.canvas.getBoundingClientRect();
    const density = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(width * density));
    this.canvas.height = Math.max(1, Math.round(height * density));
  }

  clear() {
    this.particles.length = this.words.length = this.flashes.length = 0;
    this.shake = 0;
    this.hover = -1;
  }

  paintBackdrop() {
    const ctx = this.backdrop.getContext('2d');
    ctx.fillStyle = gradient(ctx,0,0,0,H,[0,'#231a35'],[0.57,'#82505a'],[0.74,'#c6835e'],[1,'#1b2030']);
    ctx.fillRect(0,0,W,H);
    if (this.image.naturalWidth) {
      const scale = Math.max(W/this.image.naturalWidth, H/this.image.naturalHeight);
      const width = this.image.naturalWidth * scale, height = this.image.naturalHeight * scale;
      ctx.drawImage(this.image,(W-width)/2,(H-height)/2,width,height);
    }
    ctx.fillStyle = gradient(ctx,0,0,0,H,[0,'#10102222'],[0.56,'#11122300'],[1,'#10101a']);
    ctx.fillRect(0,0,W,H);
    for (let lane = 0; lane < lanes.length; lane++) {
      const y = lanes[lane];
      const left = 144 - lane*24, right = W-left;
      const road = [[left,y-24],[right,y-24],[right+37,y+19],[left-37,y+19]];
      shape(ctx, [[left,y-21],[right,y-21],[right+37,y+26],[left-37,y+26]], '#181521', '#94604f', 1.6);
      shape(ctx, road, gradient(ctx,0,y-24,0,y+19,[0,'#353140'],[0.46,'#554453'],[1,'#37303e']), '#8b6361', 1.4);
      line(ctx, [[left+2,y-20],[right-2,y-20]], '#ca93626a', 1.2);
      ctx.save();
      ctx.clip();
      for (let row = 0; row < 3; row++) {
        const tileY = y - 16 + row * 14;
        line(ctx, [[left-40,tileY],[right+40,tileY]], '#261f308c', 1.4);
        for (let x = left-30 + (row%2)*40; x < right+50; x+=79) {
          const slant = (x-W/2)*0.018;
          line(ctx, [[x,tileY],[x+slant,tileY+14]], '#241e2d9c', 1.6);
          if ((x+row)%4) line(ctx, [[x+4,tileY+2],[x+24,tileY+2]], '#c99f8452', 1);
        }
      }
      ctx.restore();
    }
    const vignette = ctx.createRadialGradient(640,390,235,640,390,720);
    vignette.addColorStop(0,'#14112300'); vignette.addColorStop(1,'#090a15bc');
    ctx.fillStyle = vignette;
    ctx.fillRect(0,0,W,H);
  }

  event(event) {
    if (event.type === 'rally') {
      this.words.push({ label: 'RALLY!', x: 345, y: 408, color: PALETTE.gold, life: 1.1 });
      lanes.forEach((y, lane) => this.flashes.push({ lane, color: '#ffd07860', life: 0.5 }));
      return;
    }
    const { type, x, lane, side } = event, y = lanes[lane];
    if (type === 'denied') {
      this.flashes.push({ lane, color: '#f28c7450', life: 0.32 });
      return;
    }
    if (!Number.isFinite(x)) return;
    const big = type === 'win' || type === 'loss';
    const impact = big || type === 'gate' || type === 'fall';
    const color = type === 'spawn' ? sides[side].cloth : type === 'fall' ? sides[side].lit : PALETTE.gold;
    if (type === 'spawn') this.flashes.push({ lane, color: side ? '#fb7d7145' : '#71edbc62', life: 0.32 });
    if (type === 'gate' || big) this.shake = Math.max(this.shake, big ? 13 : 4);
    if (event.points) this.words.push({ label: event.combo > 1 ? '+' + event.points + '   ×' + event.combo : '+' + event.points, x, y: y-66, color, life: 1 });
    const count = reduced ? 3 : big ? 38 : impact ? 13 : 7;
    for (let i = 0; i < count; i++) {
      this.particles.push({ x, y: y-(type === 'spawn' ? 5 : 31), vx: (Math.random()-.5)*(big?370:230),
        vy: -Math.random()*(big?250:116), size: 1+Math.random()*4, color, life: .25+Math.random()*(impact?.7:.35) });
    }
  }

  draw(game, dt) {
    this.clock += dt;
    const ctx = this.ctx, clock = this.clock;
    ctx.setTransform(this.canvas.width/W,0,0,this.canvas.height/H,0,0);
    ctx.drawImage(this.backdrop,0,0);
    ctx.save();
    this.shake = Math.max(0, this.shake - dt*27);
    if (!reduced && this.shake) ctx.translate(Math.sin(clock*142)*this.shake, Math.cos(clock*118)*this.shake*.52);
    if (game.phase === 'playing' && this.hover >= 0) this.traceLane(this.hover, '#a1ffd236');
    for (const flash of this.flashes) {
      ctx.globalAlpha = Math.min(1, flash.life * 3.3);
      this.traceLane(flash.lane, flash.color);
      flash.life -= dt;
    }
    ctx.globalAlpha = 1;
    this.flashes = this.flashes.filter(flash => flash.life > 0);
    for (let lane = 0; lane < lanes.length; lane++) {
      this.laneMark(lane, game.phase === 'playing');
    }
    fortress(ctx,0,clock,game.gates[0]/RULES.gateHp);
    fortress(ctx,1,clock,game.gates[1]/game.stage.hp);
    const fighting = game.phase !== 'ready';
    for (let lane = 0; lane < lanes.length; lane++) {
      if (fighting) {
        for (const unit of game.units) {
          if (unit.lane === lane) soldier(ctx,unit,clock,game.time < game.rallyUntil);
        }
      } else {
        for (let side = 0; side < 2; side++) {
          for (let i = 0; i < (lane === 1 ? 3 : 2); i++) {
            const pace = reduced ? 0 : Math.sin(clock*0.63 + i*.6 + lane) * 24;
            const x = (side ? W - 279 : 279) + (side ? -1 : 1)*(i*104 + lane*19 + pace);
            const kind = ['blade','guard','bow'][(i+lane+side)%3];
            soldier(ctx,{ x, lane, side, kind, moving: !reduced, stride: clock*6+i, hp:1, maxHp:1, swing:0 },clock,false);
          }
        }
      }
    }
    for (const shot of game.shots) {
      const t = 1 - shot.left/shot.duration, dir = Math.sign(shot.end-shot.from);
      const x = shot.from+((shot.target?.x ?? shot.end)-shot.from)*t, y = lanes[shot.lane]-33-Math.sin(t*Math.PI)*31;
      line(ctx, [[x-dir*28,y+2],[x,y]], '#ffd48b6e', 2);
      shape(ctx, [[x+dir*5,y],[x-dir*4,y-2],[x-dir*3,y+3]], '#fff3b7');
    }
    if (!reduced) for (let i=0;i<43;i++) {
      const x = (i*193.1 + clock*(7+i%6)*2)%W;
      const y = 430+(i*37-clock*(8+i%9)%210+210)%210;
      ctx.globalAlpha = .2+(.5+.5*Math.sin(i+clock*2))*.5;
      ellipse(ctx,x,y,i%5===0 ? 1.7 : 0.9,0.9,i%3 ? '#ffa55e' : '#ffdc9c');
    }
    for (const spark of this.particles) {
      spark.life -= dt;
      spark.x += spark.vx*dt; spark.y += spark.vy*dt; spark.vy += 260*dt;
      ctx.globalAlpha = Math.max(0, Math.min(1,spark.life*3));
      line(ctx, [[spark.x,spark.y],[spark.x-spark.vx*.022,spark.y-spark.vy*.022]], spark.color, spark.size);
    }
    this.particles = this.particles.filter(spark => spark.life > 0);
    ctx.font = '900 21px system-ui';
    ctx.textAlign = 'center';
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#1b1727';
    for (const word of this.words) {
      word.life -= dt; word.y -= 34*dt;
      ctx.globalAlpha = Math.max(0,Math.min(1,word.life*3.5));
      ctx.fillStyle = word.color;
      ctx.strokeText(word.label,word.x,word.y); ctx.fillText(word.label,word.x,word.y);
    }
    this.words = this.words.filter(word => word.life > 0);
    ctx.restore();
  }

  traceLane(lane, tint) {
    const y = lanes[lane];
    shape(this.ctx, [[138,y-23],[W-138,y-23],[W-105,y+20],[105,y+20]], tint);
  }

  laneMark(lane, active) {
    if (!active) return;
    const ctx = this.ctx, y = lanes[lane] - 5;
    for (const [x, dir] of [[210,1],[W-210,-1]]) {
      ctx.globalAlpha = 0.6;
      line(ctx, [[x-dir*7,y-7],[x,y],[x-dir*7,y+7]], sides[dir < 0 ? 1 : 0].lit, 2);
      ctx.globalAlpha = 1;
    }
    ctx.font = 'bold 12px system-ui';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ead5b3bb';
    ctx.fillText(['I','II','III'][lane],W/2,y-2);
  }
}
