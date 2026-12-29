import { COLORS, VIEW } from './config.js';

const { width, height, ground, runnerX } = VIEW;
const tau = Math.PI * 2;
const wrap = (value, length) => ((value % length) + length) % length;
const noise = i => (Math.sin(i * 179.13 + 24.8) * 43758.5453 % 1 + 1) % 1;

function gradient(ctx, top, bottom, colors) {
  const fill = ctx.createLinearGradient(0, top, 0, bottom);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

function ellipse(ctx, x, y, rx, ry, fill, turn = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, turn, 0, tau);
  ctx.fillStyle = fill;
  ctx.fill();
}

function rect(ctx, x, y, w, h, r, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function shape(ctx, fill, trace, stroke, line = 1) {
  ctx.beginPath();
  trace(ctx);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = line;
    ctx.lineJoin = 'round';
    ctx.stroke();
  }
}

function stroke(ctx, color, size, trace) {
  ctx.beginPath();
  trace(ctx);
  ctx.lineWidth = size;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.stroke();
}

function spark(ctx, x, y, radius, fill) {
  shape(ctx, fill, path => {
    path.moveTo(x, y - radius);
    path.quadraticCurveTo(x + radius * .15, y - radius * .17, x + radius * .7, y);
    path.quadraticCurveTo(x + radius * .15, y + radius * .17, x, y + radius);
    path.quadraticCurveTo(x - radius * .15, y + radius * .17, x - radius * .7, y);
    path.quadraticCurveTo(x - radius * .15, y - radius * .17, x, y - radius);
  });
}

function sprig(ctx, x, y, size, flower) {
  stroke(ctx, '#487950', 1.2, path => {
    path.moveTo(x, y);
    path.quadraticCurveTo(x - size * .2, y - size * .55, x + size * .15, y - size);
  });
  ellipse(ctx, x - size * .22, y - size * .35, size * .26, size * .12, '#83ae5d', .56);
  ellipse(ctx, x + size * .28, y - size * .54, size * .24, size * .12, '#9dc66f', -.6);
  if (!flower) return;
  for (let i = 0; i < 5; i += 1) {
    const angle = i * tau / 5;
    ellipse(ctx, x + size * .15 + Math.cos(angle) * size * .16, y - size + Math.sin(angle) * size * .16,
      size * .14, size * .11, flower, angle);
  }
  ellipse(ctx, x + size * .15, y - size, size * .105, size * .105, '#ffe29a');
}

function sheep(ctx, x, y, scale, stride, airborne, squash, sad) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(airborne ? -.10 + squash * .07 : 0);
  ctx.scale(scale * (1 + squash * .12), scale * (1 - squash * .14));
  const wool = gradient(ctx, -53, -11, ['#fffdf0', '#fff0cc', '#d7bdab']);
  const face = gradient(ctx, -40, -12, ['#68556d', '#3b364b', '#262d42']);
  const legs = [[-16, .1], [15, 1.7], [-10, 3.2], [18, 4.8]];
  for (const [hip, phase] of legs) {
    const motion = airborne ? (hip < 0 ? -7 : 6) : Math.sin(stride + phase) * 8;
    const drop = airborne ? -4 : -Math.max(0, Math.cos(stride + phase)) * 8;
    stroke(ctx, phase < 2 ? '#807080' : '#63516a', 7, path => {
      path.moveTo(hip, -18);
      path.quadraticCurveTo(hip + motion * .25, -11, hip + motion, -4 + drop);
    });
    ellipse(ctx, hip + motion + 1, -3 + drop, 4.9, 3.5, COLORS.ink, .15);
  }

  ellipse(ctx, -29, -23, 9, 7, '#f5dfc1', -.5);
  shape(ctx, wool, path => {
    path.moveTo(-29, -21);
    path.bezierCurveTo(-38, -24, -38, -38, -27, -40);
    path.bezierCurveTo(-26, -49, -14, -54, -7, -48);
    path.bezierCurveTo(0, -55, 13, -53, 17, -44);
    path.bezierCurveTo(27, -47, 32, -37, 27, -28);
    path.bezierCurveTo(31, -17, 19, -8, 10, -12);
    path.bezierCurveTo(5, -6, -5, -7, -10, -12);
    path.bezierCurveTo(-19, -7, -29, -12, -29, -21);
  }, '#a58c82', 1.35);
  ellipse(ctx, -16, -37, 8.8, 5, '#fffef2', -.55);
  ellipse(ctx, 1, -43, 7, 3, '#fffef1', -.10);
  stroke(ctx, '#c9ae9d', 1.1, path => {
    path.moveTo(-22, -24);
    path.bezierCurveTo(-17, -32, -10, -27, -14, -23);
    path.moveTo(-5, -32);
    path.quadraticCurveTo(1, -36, 5, -32);
  });

  ellipse(ctx, 29, -36, 13.5, 5.8, '#51465e', -.48);
  ellipse(ctx, 34, -38, 7, 2.5, '#cc8f9b', -.49);
  ellipse(ctx, 21, -25, 17, 14.6, face, .12);
  ellipse(ctx, 10, -30, 12, 5.7, '#514459', .52);
  ellipse(ctx, 8, -29.8, 6.8, 2.2, '#bd8692', .52);
  ellipse(ctx, 18, -40, 7.7, 6.2, '#fff6df', -.1);
  ellipse(ctx, 26, -39, 6.2, 5.4, '#ffedc8', .28);

  for (const [eyeX, eyeY, size] of [[20, -29, 4], [32, -29, 3.2]]) {
    ellipse(ctx, eyeX, eyeY, size, size * 1.22, '#fffbdf');
    ellipse(ctx, eyeX + 1.2, eyeY + .5, size * .57, size * .83, '#242c3b');
    ellipse(ctx, eyeX + .9, eyeY - .9, 1, 1.1, '#fff');
  }
  ellipse(ctx, 15, -21.5, 3.5, 1.9, '#d990a0', -.12);
  ellipse(ctx, 30, -23, 3.1, 1.6, '#1f2834');
  stroke(ctx, '#f0ac9e', .9, path => {
    path.moveTo(23, sad ? -16 : -19);
    path.quadraticCurveTo(26, sad ? -22 : -15.5, 30, sad ? -17 : -19);
  });
  ctx.restore();
}

function clover(ctx, x, y, size, time) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.sin(time * 4 + x * .04) * .24);
  ctx.scale(size, size);
  ellipse(ctx, 0, 0, 15, 15, '#fff5a74d');
  stroke(ctx, '#386b42', 2.1, path => {
    path.moveTo(1, 1);
    path.quadraticCurveTo(4, 9, -3, 12);
  });
  const leaf = gradient(ctx, -12, 9, COLORS.clover);
  for (let i = 0; i < 3; i += 1) {
    ctx.save();
    ctx.rotate(i * tau / 3);
    shape(ctx, leaf, path => {
      path.moveTo(0, 2);
      path.bezierCurveTo(-3, 0, -10, -5, -6, -10);
      path.quadraticCurveTo(-3, -13, 0, -9);
      path.quadraticCurveTo(4, -13, 7, -9);
      path.bezierCurveTo(10, -5, 3, 0, 0, 2);
    }, '#428349', 1.1);
    stroke(ctx, '#e5ffac', .8, path => { path.moveTo(0, -2); path.lineTo(-1.3, -7); });
    ctx.restore();
  }
  ctx.restore();
}

function fence(ctx, w, h, tall) {
  if (tall) {
    const leaves = gradient(ctx, -h, 0, ['#b9d971', '#75ab5e', '#356c52']);
    rect(ctx, -w * .49, -h + 10, w * .98, h - 9, 12, leaves);
    for (let i = 0; i < 26; i += 1) {
      ellipse(ctx, (noise(i * 4) - .5) * (w - 8), -12 - noise(i * 4 + 1) * (h - 30),
        4, 2, i % 2 ? '#cee38595' : '#3a765e99', -.5);
    }
  }
  const wood = gradient(ctx, -h, 0, ['#ffe3a2', '#d79659', '#a26048']);
  for (let y = -h + 11; y < -7; y += tall ? 25 : 16) {
    rect(ctx, -w / 2 - 2, y, w + 4, 8, 2.5, '#845244');
    rect(ctx, -w / 2 - 2, y, w + 4, 5.4, 2.5, '#e7b87b');
  }
  for (const x of [-w / 2, w / 2 - 7]) {
    shape(ctx, wood, path => {
      path.moveTo(x, 0); path.lineTo(x, -h + 6); path.lineTo(x + 3.5, -h);
      path.lineTo(x + 7, -h + 6); path.lineTo(x + 7, 0);
    }, '#956647');
    stroke(ctx, '#fff1bc8c', 1, path => { path.moveTo(x + 2, -h + 8); path.lineTo(x + 2, -6); });
    ellipse(ctx, x + 4.5, -h + 15, 1.3, 1.3, '#926144');
  }
}

function bale(ctx, w, h, time) {
  ctx.translate(0, -h / 2);
  ctx.rotate(-time * 2.7);
  const gold = gradient(ctx, -h / 2, h / 2, ['#fff0a7', '#edb553', '#b66e38']);
  ellipse(ctx, 0, 0, w / 2, h / 2, '#9d623b');
  ellipse(ctx, 0, -1, w / 2 - 2, h / 2 - 2, gold);
  for (let i = 0; i < 19; i += 1) {
    const angle = i * tau / 19;
    const x = Math.cos(angle) * w * .42;
    const y = Math.sin(angle) * h * .42;
    stroke(ctx, i % 2 ? '#fff0aa' : '#b9794199', .95, path => {
      path.moveTo(x * .75, y * .75); path.lineTo(x, y);
    });
  }
  stroke(ctx, '#ac6a37', 2.4, path => {
    path.moveTo(2, 1);
    path.bezierCurveTo(13, -4, -1, -14, -8, -5);
    path.bezierCurveTo(-17, 10, 5, 18, 15, 9);
  });
  ellipse(ctx, -10, -14, 6, 2.1, '#fff3b5a0', -.4);
}

function wolf(ctx, time) {
  const hop = Math.sin(time * 15) * 2;
  const fur = gradient(ctx, -58, 0, ['#a0a0b6', '#63657e', '#444b68']);
  for (const [x, offset] of [[-13, 0], [11, 2], [-6, 3], [17, 5]]) {
    const leg = Math.sin(time * 16 + offset) * 8;
    stroke(ctx, '#515671', 5.8, path => { path.moveTo(x, -17); path.lineTo(x + leg, -4 - Math.max(0, leg) * .4); });
    ellipse(ctx, x + leg - 1, -3 - Math.max(0, leg) * .4, 4, 2.4, '#353e55');
  }
  ctx.translate(0, hop);
  shape(ctx, fur, path => {
    path.moveTo(11, -20); path.quadraticCurveTo(23, -31, 32, -45);
    path.quadraticCurveTo(34, -22, 17, -12);
  }, '#4b506b');
  ellipse(ctx, 5, -21, 22, 12, fur, -.2);
  shape(ctx, fur, path => {
    path.moveTo(-27, -28); path.lineTo(-31, -34); path.lineTo(-23, -40);
    path.lineTo(-22, -54); path.lineTo(-12, -46); path.lineTo(-3, -55);
    path.lineTo(0, -40); path.quadraticCurveTo(11, -25, -4, -22);
    path.lineTo(-21, -22);
  }, '#4a5069', 1.25);
  shape(ctx, '#e0a2ac', path => { path.moveTo(-8, -42); path.lineTo(-4, -50); path.lineTo(-2, -41); });
  ellipse(ctx, -21, -31, 10, 4.5, '#c4bac3', .17);
  ellipse(ctx, -29, -33, 4.2, 3.2, '#32394d');
  ellipse(ctx, -18, -39, 4.5, 3.1, '#fff0aa', -.13);
  ellipse(ctx, -19.5, -39, 1.5, 2.5, '#30364f');
  stroke(ctx, '#39374e', 1.25, path => { path.moveTo(-24, -28); path.quadraticCurveTo(-15, -24, -12, -30); });
}

function gate(ctx, x) {
  for (const dx of [-39, 39]) {
    rect(ctx, x + dx - 3, ground - 110, 6, 110, 2, '#a0714c');
    ellipse(ctx, x + dx, ground - 110, 5, 5, '#ffd47a');
  }
  rect(ctx, x - 39, ground - 103, 78, 23, 4, '#2b6856');
  for (let i = 0; i < 10; i += 1) {
    rect(ctx, x - 39 + i * 7.8, ground - 82, 7.8, 5, 0, i % 2 ? '#ffd47a' : '#f7f5d6');
  }
  ctx.fillStyle = '#fff9d7';
  ctx.font = '900 12px system-ui';
  ctx.textAlign = 'center';
  ctx.fillText('FINISH', x, ground - 87);
}

export class PastureRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.clear();
    this.resize();
  }

  resize() {
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(this.canvas.clientWidth * pixelRatio));
    this.canvas.height = Math.max(1, Math.round(this.canvas.clientHeight * pixelRatio));
  }

  clear() {
    this.time = 0;
    this.shake = 0;
    this.flash = 0;
    this.squash = 0;
    this.particles = [];
    this.popups = [];
    this.dustClock = 0;
  }

  burst(x, y, count, colors, speed, gravity) {
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * tau;
      const velocity = speed * (.25 + Math.random());
      this.particles.push({
        x, y, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity - 25, gravity,
        life: .36 + Math.random() * .48, color: colors[i % colors.length], size: 1.6 + Math.random() * 3.5,
      });
    }
  }

  effect(event) {
    switch (event.type) {
      case 'jump':
      case 'land':
        this.squash = event.type === 'land' ? .82 : -.65;
        this.burst(runnerX - 10, ground - (event.z || 0), 10,
          event.air ? ['#fff9db', '#ffdc83'] : ['#f9dfab', '#d9ba84'], 53, 150);
        break;
      case 'clover':
        this.burst(event.x, ground - event.z, 14, ['#faffbd', '#a6eb72', '#ffd77f'], 104, 110);
        this.popups.push({ x: event.x + 38, y: ground - event.z - 15, life: .88,
          label: event.combo >= 2 ? `+${event.points}  ·  ${event.combo} streak` : `+${event.points}` });
        break;
      case 'hit':
        this.shake = 9;
        this.flash = .26;
        this.burst(runnerX, ground - event.z - 26, 21, ['#ffb099', '#fff0ac', '#fff8da'], 150, 180);
        break;
      case 'finish':
        this.shake = 4;
        this.burst(runnerX, ground - 35, 38, ['#ffdb65', '#abef8a', '#ffae9a', '#fffbe6'], 190, 130);
        break;
    }
  }

  update(dt, game) {
    if (game.phase === 'paused') return;
    this.time += dt;
    this.flash = Math.max(0, this.flash - dt);
    this.shake *= Math.exp(-dt * 12);
    this.squash *= Math.exp(-dt * 9);
    if (game.phase === 'playing' && !game.jumps) {
      this.dustClock += dt;
      if (this.dustClock > .085) {
        this.dustClock = 0;
        this.burst(runnerX - 17, ground - 3, 2, ['#ffecbd', '#e1c594'], 25, 12);
      }
    }
    for (const p of this.particles) {
      p.life -= dt;
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    for (const p of this.popups) { p.life -= dt; p.y -= dt * 40; }
    this.particles = this.particles.filter(p => p.life > 0);
    this.popups = this.popups.filter(p => p.life > 0);
  }

  backdrop(game, distance, time) {
    const ctx = this.ctx;
    ctx.fillStyle = gradient(ctx, 0, height, COLORS.sky);
    ctx.fillRect(0, 0, width, height);
    if (this.background.naturalWidth) {
      const scale = Math.max(width / this.background.naturalWidth, height / this.background.naturalHeight);
      const w = this.background.naturalWidth * scale;
      const h = this.background.naturalHeight * scale;
      ctx.drawImage(this.background, (width - w) / 2, (height - h) / 2, w, h);
    }
    ctx.globalAlpha = .17;
    ctx.fillStyle = game.level.tint;
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = 1;
    for (let i = 0; i < 30; i += 1) {
      const x = wrap(noise(i * 3) * width - distance * .09 + time * (6 + i % 4), width);
      const y = 225 + noise(i * 3 + 1) * 252 + Math.sin(time * 1.1 + i) * 11;
      ctx.globalAlpha = .3 + (1 + Math.sin(time * 2 + i)) * .26;
      spark(ctx, x, y, 2 + noise(i * 3 + 2) * 3, '#fff8be');
    }
    ctx.globalAlpha = 1;
  }

  terrain(y, distance) {
    const ctx = this.ctx;
    const verge = gradient(ctx, y - 36, height, COLORS.grass);
    shape(ctx, verge, path => {
      path.moveTo(-12, y - 20);
      path.bezierCurveTo(90, y - 64, 151, y - 14, 211, y - 26);
      path.bezierCurveTo(294, y - 48, 361, y - 26, 408, y - 39);
      path.lineTo(408, height + 12); path.lineTo(-12, height + 12);
    });
    const road = gradient(ctx, y - 5, y + 69, COLORS.dirt);
    shape(ctx, road, path => {
      path.moveTo(-12, y - 3);
      path.bezierCurveTo(88, y - 14, 191, y - 1, 274, y - 6);
      path.quadraticCurveTo(335, y - 10, 408, y - 9);
      path.lineTo(408, y + 44);
      path.bezierCurveTo(337, y + 44, 270, y + 66, 177, y + 49);
      path.quadraticCurveTo(96, y + 35, -12, y + 55);
    });
    stroke(ctx, '#fff0b287', 2, path => {
      path.moveTo(-12, y + 3); path.bezierCurveTo(115, y - 10, 151, y + 6, 270, y);
      path.quadraticCurveTo(337, y - 5, 408, y - 4);
    });
    const flowers = ['#ffd58a', '#ffeac0', '#f7aca7', '#dce99f'];
    for (let i = 0; i < 47; i += 1) {
      const group = i < 17 ? .77 : 1.12;
      const x = wrap(i * 31.7 - distance * group, width + 40) - 20;
      const seed = i * 7;
      if (i < 17) {
        const py = y + 8 + noise(seed) * 31;
        ellipse(ctx, x, py, 1.4 + noise(seed + 1) * 5, 1.1 + noise(seed + 2) * 1.4,
          i % 2 ? '#ad7c5466' : '#ffdf9f9c', .15);
      } else {
        const py = i < 29 ? y - 13 - noise(seed) * 13 : y + 59 + noise(seed) * 51;
        sprig(ctx, x, py, 9 + noise(seed + 1) * 17, i % 3 ? flowers[i % 4] : null);
      }
    }
  }

  draw(game) {
    const ctx = this.ctx;
    const title = game.phase === 'ready';
    const time = this.reduced.matches && title ? 0 : this.time;
    const distance = title ? time * 31 : game.x;
    ctx.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    this.backdrop(game, distance, time);
    ctx.save();
    if (!this.reduced.matches) ctx.translate(Math.sin(time * 119) * this.shake, Math.cos(time * 94) * this.shake * .55);
    this.terrain(title ? 461 : ground, distance);

    if (title) {
      const bob = (1 - Math.cos(time * 3.9)) * 13;
      ellipse(ctx, 193, 461, 58 - bob * .39, 8.5, '#5b5f4659');
      sheep(ctx, 191, 456 - bob, 2.22, time * 10, bob > 6, Math.cos(time * 3.9) * .25, false);
      clover(ctx, 97, 360 + Math.cos(time * 3) * 5, 1.23, time);
      clover(ctx, 291, 411 + Math.sin(time * 3.3) * 6, .99, time);
      spark(ctx, 278, 338, 10, '#fff4ba');
      spark(ctx, 112, 408, 7, '#fff4ba');
    } else {
      const finishX = runnerX + game.finish - game.x;
      if (finishX < width + 45) gate(ctx, finishX);
      for (const item of game.pickups) {
        const x = runnerX + item.x - game.x;
        if (!item.taken && x > -18 && x < width + 18) clover(ctx, x, ground - item.z + Math.sin(time * 5 + x * .04) * 3, .86, time);
      }
      for (const hazard of game.hazards) {
        const x = runnerX + game.hazardX(hazard) - game.x;
        if (x < -40 || x > width + 40) continue;
        ellipse(ctx, x, ground + 1, hazard.width * .65, 5.5, '#654e3b4f');
        ctx.save();
        ctx.translate(x, ground);
        if (hazard.kind === 'bale') bale(ctx, hazard.width, hazard.height, game.elapsed);
        else if (hazard.kind === 'wolf') wolf(ctx, game.elapsed);
        else fence(ctx, hazard.width, hazard.height, hazard.kind === 'tall');
        ctx.restore();
      }

      ellipse(ctx, runnerX, ground + 1, 22 - Math.min(11, game.z * .065), 4.4, '#59463467');
      const stride = game.elapsed * 23;
      const bob = game.jumps ? 0 : (1 - Math.cos(stride * 2)) * 1.8;
      sheep(ctx, runnerX, ground - game.z - bob, 1, stride, game.jumps > 0, this.squash, game.phase === 'loss');

      for (const p of this.particles) {
        ctx.globalAlpha = Math.min(1, p.life * 3);
        spark(ctx, p.x, p.y, p.size, p.color);
      }
      ctx.textAlign = 'center';
      ctx.font = '900 17px system-ui';
      ctx.lineWidth = 3.6;
      ctx.lineJoin = 'round';
      for (const p of this.popups) {
        ctx.globalAlpha = Math.min(1, p.life * 2.6);
        ctx.strokeStyle = '#2a5540';
        ctx.fillStyle = COLORS.cream;
        ctx.strokeText(p.label, p.x, p.y);
        ctx.fillText(p.label, p.x, p.y);
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();

    const shade = gradient(ctx, 565, height, ['#173c3900', '#173c3970']);
    ctx.fillStyle = shade;
    ctx.fillRect(0, 565, width, height - 565);
    if (this.flash > 0 && !this.reduced.matches) {
      ctx.fillStyle = `rgba(255, 136, 102, ${this.flash * .65})`;
      ctx.fillRect(0, 0, width, height);
    }
  }
}
