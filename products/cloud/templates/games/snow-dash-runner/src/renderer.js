import { VIEW } from "./config.js";
import { clamp, rampLift, slopeAt, snowLine } from "./game.js";

const { width: W, height: H, riderX } = VIEW;
const TAU = Math.PI * 2;
const wrap = (x, period) => ((x % period) + period) % period;
const noise = n => wrap(Math.sin(n * 127.1 + 13.7) * 43758.5453, 1);

function polygon(ctx, points, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fill();
}

function line(ctx, points, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.stroke();
}

function ellipse(ctx, x, y, rx, ry, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fill();
}

function gradient(ctx, y1, y2, top, bottom) {
  const fill = ctx.createLinearGradient(0, y1, 0, y2);
  fill.addColorStop(0, top);
  fill.addColorStop(1, bottom);
  return fill;
}

function mountain(ctx, x, y, w, h, palette, distant) {
  const peak = [x + w * .51, y - h];
  const shoulder = [x + w * .68, y - h * .57];
  polygon(ctx, [[x - 25,y], [x+w*.22,y-h*.47], peak, shoulder, [x+w*.78,y-h*.48], [x+w+30,y]], distant ? palette.far : palette.rock);
  polygon(ctx, [peak, shoulder, [x+w*.78,y-h*.48], [x+w+30,y], [x+w*.62,y], [x+w*.55,y-h*.38]], distant ? palette.rock : palette.shade);
  polygon(ctx, [[x+w*.22,y-h*.47], peak, shoulder, [x+w*.58,y-h*.65], [x+w*.57,y-h*.54],
    [x+w*.49,y-h*.64], [x+w*.36,y-h*.49], [x+w*.37,y-h*.61]], distant ? "#c0dceb" : palette.snow);
  polygon(ctx, [peak, shoulder, [x+w*.58,y-h*.65], [x+w*.57,y-h*.54], [x+w*.53,y-h*.73]], palette.ice);
  if (!distant) {
    polygon(ctx, [[x+w*.43,y-h*.66], [x+w*.29,y-h*.35], [x+w*.17,y-h*.14], [x+w*.33,y-h*.32]], "#d4f0f08c");
    polygon(ctx, [[x+w*.56,y-h*.43], [x+w*.66,y-h*.26], [x+w*.78,y-h*.13], [x+w*.64,y-h*.31]], "#8cb2d075");
  }
}

function pine(ctx, x, y, size, palette, far) {
  ctx.fillStyle = palette.shade;
  ctx.fillRect(x - size * .035, y - size * .22, size * .07, size * .22);
  for (let tier = 0; tier < 3; tier++) {
    const top = y - size * (1 - tier * .23);
    const half = size * (.17 + tier * .045);
    polygon(ctx, [[x,top],[x+half,top+size*.45],[x,top+size*.40],[x-half,top+size*.45]], far ? palette.rock : palette.shade);
    polygon(ctx, [[x,top],[x+half*.75,top+size*.34],[x,top+size*.30],[x-half*.70,top+size*.32]], far ? palette.far : palette.ice);
  }
}

function skier(ctx, x, y, angle, size, crouch, flashing) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size, size);
  if (flashing) ctx.globalAlpha = .6;
  const tuck = crouch ? 6 : 0;
  line(ctx, [[-24,0],[23,0],[34,-5]], "#123659", 5.2);
  line(ctx, [[-30,5],[24,5],[37,0]], "#203042", 7);
  line(ctx, [[-30,3],[24,3],[36,-2]], "#65ecf1", 3.3);
  line(ctx, [[-30,3],[-10,3]], "#fff1bc", 1.7);
  line(ctx, [[-9,-32+tuck],[7,-18],[-5,-1]], "#11334e", 12);
  line(ctx, [[0,-32+tuck],[17,-19],[10,0]], "#26658b", 10);
  line(ctx, [[16,-17],[10,-3]], "#68a2be", 2.3);
  line(ctx, [[-10,0],[-1,0]], "#14253c", 5.5);
  line(ctx, [[6,0],[16,0]], "#14253c", 5.5);
  polygon(ctx, [[-7,-56+tuck],[10,-49+tuck],[9,-36+tuck],[2,-26+tuck],[-15,-31+tuck],[-18,-41+tuck]], gradient(ctx,-55+tuck,-28+tuck,"#ffe192","#f46b36"));
  polygon(ctx, [[-7,-53+tuck],[-16,-39+tuck],[-12,-32+tuck],[-6,-33+tuck],[-9,-43+tuck]], "#b6453b");
  line(ctx, [[-3,-51+tuck],[10,-37+tuck],[20,-35+tuck]], "#c95a36", 10);
  line(ctx, [[-2,-53+tuck],[11,-39+tuck],[20,-37+tuck]], "#ffb54e", 7);
  ellipse(ctx, 22, -36+tuck, 4.2, 4, "#243e59");
  line(ctx, [[22,-36+tuck],[-21,-2]], "#c5e2ee", 1.8);
  line(ctx, [[-24,-3],[-16,1]], "#234264", 2);
  ellipse(ctx, 8, -59+tuck, 12, 12.5, "#122b43");
  ellipse(ctx, 8, -62+tuck, 11, 9.5, gradient(ctx,-73+tuck,-50+tuck,"#faffff","#a9cddd"));
  line(ctx, [[7,-61+tuck],[17,-60+tuck]], "#274360", 7);
  line(ctx, [[9,-62+tuck],[17,-61+tuck]], "#91f2fb", 2.8);
  line(ctx, [[-2,-51+tuck],[7,-48+tuck]], "#ff9b47", 4);
  ctx.restore();
}

function obstacle(ctx, object, x, y, palette, entryY) {
  const { width, height, kind } = object;
  if (kind === "ramp") {
    const left = x - width;
    for (let pos = left + 22; pos < x; pos += 22) {
      const t = (pos - left) / width;
      const snow = entryY + (y - entryY) * t;
      line(ctx, [[pos-9,snow+6],[pos,snow-height*t**1.7]], "#244269", 4);
    }
    ctx.fillStyle = gradient(ctx, y-height, y+6, "#ffde92", "#e77937");
    ctx.beginPath();
    ctx.moveTo(left, entryY);
    ctx.quadraticCurveTo(x-width*.43,(entryY+y)*.5-1,x,y-height);
    ctx.lineTo(x,y-height+11);
    ctx.quadraticCurveTo(x-width*.38,(entryY+y)*.5+11,left,entryY+5);
    ctx.fill();
    line(ctx, [[x-8,y-height+3],[x,y-height]], "#fff3cc", 3);
    return;
  }

  const w = width / 2;
  ellipse(ctx, x + 5, y + 4, w + 9, 8, "#20426042");
  const icy = kind === "ice";
  const points = [[x-w,y],[x-w*.68,y-height*.66],[x-w*.22,y-height],[x+w*.48,y-height*.86],[x+w,y-height*.18],[x+w*.75,y+3]];
  polygon(ctx, points, icy ? "#388aaf" : palette.shade);
  polygon(ctx, [points[0],points[1],points[2],[x+w*.12,y-height*.29],[x-w*.27,y-2]], icy ? "#78d8f0" : palette.rock);
  polygon(ctx, [points[1],points[2],points[3],[x+w*.21,y-height*.56],[x-w*.25,y-height*.69]], icy ? "#ddfcff" : palette.snow);
  line(ctx, [[x-w*.45,y-height*.75],[x-w*.19,y-height*.94],[x+w*.40,y-height*.82]], "#ffffff", 2);
  if (icy) line(ctx, [[x-5,y-height*.48],[x+4,y-height*.25],[x+12,y-height*.22]], "#ddfcff", 2);
}

export class SkiRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.photo = new Image();
    this.photo.src = "./assets/bg.jpg";
    this.time = 0;
    this.particles = [];
    this.labels = [];
    this.shake = 0;
    this.spray = 0;
    this.reduced = matchMedia("(prefers-reduced-motion: reduce)");
    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
  }

  reset() {
    this.particles.length = 0;
    this.labels.length = 0;
    this.shake = this.spray = 0;
  }

  powder(x, y, count, color) {
    for (let i = 0; i < count && this.particles.length < 180; i++) {
      this.particles.push({
        x, y, vx: -40 - Math.random()*300, vy: -35 - Math.random()*140,
        life: .32 + Math.random()*.43, radius: 1.2 + Math.random()*5, color,
      });
    }
  }

  effects(type, x, y, event) {
    if (type === "flip") {
      const text = event.combo > 1 ? `BACKFLIP ×${event.combo}` : "CLEAN BACKFLIP";
      this.labels.push({ x, y: y - 91, text, detail: `+${event.points}  /  BOOST`, life: 1.1, color: "#ffe19b" });
      this.powder(x,y,32,"#ffda91");
      this.shake = 4;
    } else if (type === "hit" || type === "rough") {
      this.labels.push({ x, y: y - 87, text: type === "hit" ? "WIPEOUT" : "ROUGH LANDING", life: .85, color: "#ffbc9b" });
      this.powder(x,y,38,"#eaf8ff");
      this.shake = type === "hit" ? 14 : 8;
    } else if (type === "land" || type === "ramp" || type === "jump") {
      this.powder(x,y,type === "land" ? 15 : 10,"#effaff");
    } else if (type === "victory") {
      this.powder(x,y,60,"#ffd88e");
    } else if (type === "gameover") {
      this.powder(x,y,55,"#effaff");
      this.shake = 15;
    }
  }

  sky(palette) {
    const ctx = this.ctx;
    ctx.fillStyle = gradient(ctx, 0, 460, palette.sky, palette.horizon);
    ctx.fillRect(0, 0, W, H);
    if (this.photo.naturalWidth) {
      const scale = Math.max(W / this.photo.naturalWidth, H / this.photo.naturalHeight);
      const w = this.photo.naturalWidth * scale;
      const h = this.photo.naturalHeight * scale;
      ctx.globalAlpha = .34;
      ctx.drawImage(this.photo, (W-w)/2, (H-h)*.37, w, h);
      ctx.globalAlpha = 1;
    }
    const glow = ctx.createRadialGradient(961,120,6,961,120,186);
    glow.addColorStop(0, palette.light);
    glow.addColorStop(.23, palette.light + "71");
    glow.addColorStop(1, palette.light + "00");
    ellipse(ctx, 961, 120, 186, 186, glow);
    ellipse(ctx, 961, 120, 31, 31, "#fff3d3b3");

    for (let i = 0; i < 7; i++) {
      const x = wrap(i * 311 + this.time * (4 + i % 3), W + 310) - 115;
      const y = 72 + noise(i+41)*203;
      ellipse(ctx,x,y,70+noise(i+17)*68,8+noise(i+12)*10,"#f1f9ff36");
      ellipse(ctx,x+25,y-9,51,8,"#f1f9ff30");
    }
  }

  landscape(camera, palette, level) {
    const ctx = this.ctx;
    for (let i = -1; i < 7; i++) {
      const scroll = camera*.07;
      const x = i*271 - wrap(scroll,271);
      mountain(ctx,x,465,345,160+noise(Math.floor(scroll/271)+i+8)*147,palette,true);
    }
    for (let i = -1; i < 6; i++) {
      const scroll = camera*.15;
      const x = i*354 - wrap(scroll,354);
      mountain(ctx,x,497,390,165+noise(Math.floor(scroll/354)+i+16)*202,palette,false);
    }
    ctx.fillStyle = gradient(ctx, 335, 525, "#dae9f400", "#99c3d8a8");
    ctx.fillRect(0,335,W,190);
    for (let row = 0; row < 2; row++) {
      const scroll = camera * (.26 + row*.19);
      for (let i = -1; i < 30; i++) {
        const index = Math.floor(scroll / 49) + i;
        const x = i*49 - wrap(scroll,49) + noise(index+31)*26;
        const y = (row ? 516 : 478) + Math.sin(index*.34)*15;
        pine(ctx,x,y,34+noise(index+28)*69,palette,!row);
      }
    }
    ctx.beginPath();
    ctx.moveTo(-32, H + 24);
    for (let x = -32; x <= W+36; x += 8) ctx.lineTo(x, snowLine(level, x+camera));
    ctx.lineTo(W + 36, H + 24);
    ctx.closePath();
    ctx.fillStyle = gradient(ctx,460,690,palette.snow,palette.ice);
    ctx.fill();
    ctx.save();
    ctx.clip();
    for (let i = -1; i < 14; i++) {
      const x = i*111 - wrap(camera,111);
      const y = snowLine(level,x+camera) + 37 + noise(Math.floor(camera/111)+i)*151;
      ellipse(ctx,x,y,10+noise(i)*46,1.4+noise(i+31)*2.4,"#ffffffa3");
      ellipse(ctx,x+33,y+12,19,2,"#3687b426");
    }
    for (let j = 0; j < 3; j++) {
      const points = [];
      for (let x = -20; x < W + 26; x += 24) {
        points.push([x,snowLine(level,x+camera)+22+j*47+9*Math.sin((x+camera)/125+j)]);
      }
      line(ctx,points,j === 0 ? "#fffefa" : "#4a88ac25",j === 0 ? 3 : 1.7);
    }
    ctx.restore();
  }

  course(game, camera, demo) {
    const ctx = this.ctx;
    const { level } = game;
    for (const object of level.objects) {
      const x = object.x - camera;
      if (x > -90 && x < W+140) {
        obstacle(ctx,object,x,snowLine(level,object.x),level.palette,snowLine(level,object.x-object.width));
      }
    }
    const x = level.finish - camera;
    if (demo || x > W+65) return;
    const y = snowLine(level,level.finish);
    line(ctx,[[x,y],[x,y-112]],"#1f3e5c",7);
    ellipse(ctx,x,y-115,5,5,"#ffc563");
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 5; col++) {
        ctx.fillStyle = ((row+col)%2) ? "#20324c" : "#f1fbff";
        ctx.fillRect(x+4+col*9,y-111+row*9,9,9);
      }
    }
  }

  avalanche(x, y, gap, palette) {
    const ctx = this.ctx;
    const pulse = (Math.sin(this.time * 5) + 1) * 5;
    for (let i = 9; i >= 0; i--) {
      const puffX = x - i*24;
      const puffY = y - 31 - noise(i+70)*55 + Math.sin(this.time*4+i)*12;
      const radius = 39 + noise(i+82)*32;
      ellipse(ctx,puffX,puffY,radius,radius*.78,i%2 ? "#e9f7ffbc" : "#bfddeeab");
    }
    const rx = 70 + pulse;
    const danger = gap < 150;
    const ball = ctx.createRadialGradient(x-19,y-110,6,x,y-68,rx+4);
    ball.addColorStop(0,"#ffffff");
    ball.addColorStop(.53,palette.snow);
    ball.addColorStop(1,danger ? "#d2a8b5" : "#86b9d5");
    ellipse(ctx,x,y-70,rx,rx,ball);
    ctx.save();
    ctx.translate(x,y-70);
    ctx.rotate(this.time * 2.6);
    for (let i = 0; i < 7; i++) {
      ctx.rotate(TAU/7);
      ellipse(ctx, 44 + noise(i+10)*6, 3, 11, 3 + noise(i)*4, "#6c9ebd54");
      ellipse(ctx, 58, 10, 4, 2, "#ffffffaa");
    }
    ctx.restore();
  }

  draw(game, dt) {
    const ctx = this.ctx;
    const demo = game.phase === "title";
    const advancing = demo || game.phase === "playing";
    this.time += advancing ? dt : 0;
    const playerX = demo ? 840 + Math.sin(this.time*.85)*28 : riderX;
    const worldX = demo ? 1950 + this.time*140 : game.player.x;
    const camera = worldX - playerX;
    const ground = snowLine(game.level,worldX);
    const demoHop = Math.max(0,Math.sin(this.time*1.85+.7)) ** 2 * 44;
    const lift = demo ? 24 + demoHop : game.player.airborne ? game.player.z : rampLift(game.level,worldX);
    const y = ground - lift;
    const palette = game.level.palette;
    this.shake *= Math.exp(-dt*13);
    const shake = this.reduced.matches ? 0 : this.shake;
    ctx.setTransform(this.canvas.width/W,0,0,this.canvas.height/H,0,0);
    this.sky(palette);
    ctx.save();
    ctx.translate(Math.cos(this.time*101)*shake,Math.sin(this.time*79)*shake);
    this.landscape(camera,palette,game.level);
    this.course(game,camera,demo);
    const ballX = demo ? playerX - 200 : playerX - game.gap;
    this.avalanche(ballX, snowLine(game.level,ballX+camera), demo ? 300 : game.gap, palette);
    if (advancing) {
      this.spray += dt;
      if (this.spray > .035 && (demo || !game.player.airborne)) {
        this.powder(playerX-21,y+5,game.boost ? 5 : 3,"#effaff");
        this.spray = 0;
      }
    }
    if (game.boost && !demo) {
      for (let i = 0; i < 7; i++) {
        const x = playerX - 85 - wrap(this.time * 770 + i*91,400);
        const track = y - 15 - noise(i+79)*102;
        line(ctx,[[x,track],[x-44-noise(i)*45,track+2]],"#fff8bd85",1.8);
      }
    }
    ellipse(ctx,playerX+4,ground+3,Math.max(11,32-lift*.1),5,"#29497150");
    const slope = slopeAt(game.level,worldX);
    const angle = demo ? slope-.15+Math.sin(this.time*1.85)*.1 : slope - game.player.rotation;
    skier(ctx,playerX,y,angle,demo ? 2.45 : 1.14,game.player.airborne,game.stumble > 0 && Math.sin(this.time*38) > 0);
    this.particles = this.particles.filter(particle => {
      particle.life -= dt;
      if (particle.life <= 0) return false;
      particle.x += particle.vx*dt;
      particle.y += particle.vy*dt;
      particle.vy += dt*270;
      ctx.globalAlpha = Math.min(1,particle.life*2);
      ellipse(ctx,particle.x,particle.y,particle.radius,particle.radius*.73,particle.color);
      return true;
    });
    ctx.globalAlpha = 1;
    ctx.textAlign = "center";
    this.labels = this.labels.filter(label => {
      label.life -= dt;
      if (label.life <= 0) return false;
      label.y -= 22*dt;
      ctx.globalAlpha = Math.min(1,label.life*4);
      ctx.font = "italic 900 24px system-ui";
      ctx.lineWidth = 5;
      ctx.strokeStyle = "#203652";
      ctx.fillStyle = label.color;
      ctx.strokeText(label.text,label.x,label.y);
      ctx.fillText(label.text,label.x,label.y);
      if (label.detail) {
        ctx.font = "800 13px system-ui";
        ctx.strokeText(label.detail,label.x,label.y+19);
        ctx.fillText(label.detail,label.x,label.y+19);
      }
      return true;
    });
    ctx.globalAlpha = 1;
    if (!this.reduced.matches) {
      for (let i = 0; i < 50; i++) {
        const x = wrap(noise(i+100)*W - this.time*(22+noise(i+175)*72),W);
        const y = wrap(noise(i+175)*H + this.time*(8+noise(i+34)*24),H);
        const radius = 1+noise(i+155)*2.3;
        ellipse(ctx,x,y,radius*1.25,radius,"#f7fdff92");
      }
    }
    ctx.restore();
  }
}
