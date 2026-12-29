import { FIELD } from './config.js';
import { clamp, gateGeometry, gateWidth } from './game.js';

const { width, height } = FIELD;
const TAU = Math.PI * 2;

function oval(ctx, x, y, rx, ry, fill, angle = 0) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, angle, 0, TAU);
  ctx.fill();
}

function gradient(ctx, x0, y0, x1, y1, stops) {
  const paint = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [position, color] of stops) paint.addColorStop(position, color);
  return paint;
}

function fillPath(ctx, fill, draw) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  draw(ctx);
  ctx.closePath();
  ctx.fill();
}

function fish(ctx, x, y, t, tilt, scale = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(tilt);
  ctx.scale(scale, scale);
  const fin = gradient(ctx, -35, -14, -9, 19, [[0, '#ffdb72'], [.45, '#ff9e3f'], [1, '#db4d48']]);
  const skin = gradient(ctx, 4, -23, 3, 25, [[0, '#fff2a2'], [.24, '#ffc456'], [.53, '#ff813b'], [1, '#bc3f47']]);
  ctx.save();
  ctx.translate(-18, 0);
  ctx.scale(.85 + .15 * Math.sin(t * 18), 1);
  fillPath(ctx, fin, p => {
    p.moveTo(4, 1);
    p.bezierCurveTo(-5, -4, -13, -15, -26, -12);
    p.quadraticCurveTo(-23, -4, -18, 0);
    p.quadraticCurveTo(-24, 8, -24, 13);
    p.bezierCurveTo(-12, 13, -6, 5, 4, 1);
  });
  ctx.strokeStyle = '#fff0b978';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-22, -9);
  ctx.quadraticCurveTo(-12, -5, -3, 0);
  ctx.stroke();
  ctx.restore();

  fillPath(ctx, fin, p => {
    p.moveTo(-17, -8);
    p.quadraticCurveTo(-16, -25, -4, -26);
    p.quadraticCurveTo(4, -19, 10, -16);
    p.lineTo(8, 5);
  });
  ctx.shadowColor = '#381b367c';
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 5;
  fillPath(ctx, skin, p => {
    p.moveTo(-25, 0);
    p.bezierCurveTo(-18, -21, 12, -25, 27, -12);
    p.bezierCurveTo(46, 4, 32, 19, 13, 20);
    p.bezierCurveTo(-6, 22, -24, 11, -25, 0);
  });
  ctx.shadowColor = 'transparent';
  fillPath(ctx, '#ffe6a7', p => {
    p.moveTo(32, 3);
    p.bezierCurveTo(35, 13, 27, 21, 11, 20);
    p.quadraticCurveTo(0, 20, -11, 12);
    p.quadraticCurveTo(17, 16, 32, 3);
  });
  oval(ctx, -6, -13, 12, 3, '#fff8b992', -.22);
  ctx.strokeStyle = '#ffd38c7f';
  ctx.lineWidth = .9;
  for (let i = 0; i < 4; i++) {
    const dx = -18 + i * 5;
    const dy = -5 + i % 2 * 4;
    ctx.beginPath();
    ctx.moveTo(dx, dy - 3);
    ctx.quadraticCurveTo(dx + 4, dy, dx, dy + 3);
    ctx.stroke();
  }
  oval(ctx, 16, -3, 12.3, 13, '#f59550');
  oval(ctx, 17, -4, 10.8, 11.3, '#fff9e4');
  oval(ctx, 20, -4, 6.7, 8.4, '#187b82');
  oval(ctx, 21, -4, 4.9, 7, '#092f40');
  oval(ctx, 22.6, -7, 2.3, 2.7, 'white');
  oval(ctx, 18.7, -.3, 1.1, 1.2, '#9ff9e8');
  oval(ctx, 7, 7, 4, 2, '#ee634c82');
  ctx.strokeStyle = '#994352';
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(27, 9);
  ctx.quadraticCurveTo(30, 12, 34, 8);
  ctx.stroke();

  ctx.save();
  ctx.translate(-5, 5);
  ctx.rotate(Math.sin(t * 13) * .19);
  fillPath(ctx, fin, p => {
    p.moveTo(0, -2);
    p.quadraticCurveTo(-11, -6, -20, 5);
    p.quadraticCurveTo(-14, 14, -3, 7);
    p.quadraticCurveTo(3, 2, 0, -2);
  });
  oval(ctx, -10, 2, 7, 1.2, '#ffdc8699', -.46);
  ctx.restore();
  ctx.restore();
}

function coral(ctx, x, tip, direction, index, palette) {
  ctx.save();
  ctx.translate(x, tip);
  ctx.scale(1, direction);
  const depth = direction === 1 ? height - tip + 36 : tip + 36;
  const paint = gradient(ctx, -48, 6, 52, Math.min(155, depth), [
    [0, palette.tips], [.26, palette.reef], [.72, palette.deep], [1, '#08283d'],
  ]);
  fillPath(ctx, paint, p => {
    p.moveTo(-gateWidth / 2 - 23, depth);
    p.bezierCurveTo(-24, depth * .73, -46, 53, -28, 17);
    p.bezierCurveTo(-22, 3, -15, 5, -12, 1);
    p.quadraticCurveTo(-2, -2, 4, 4);
    p.bezierCurveTo(17, 3, 28, 7, 32, 24);
    p.bezierCurveTo(51, 63, 33, depth * .78, gateWidth / 2 + 23, depth);
  });
  ctx.save();
  ctx.clip();
  const stone = gradient(ctx, -34, 0, 29, 0, [[0, palette.water + '55'], [.49, palette.tips + '15'], [1, '#03192b7d']]);
  for (let i = 0; i < 7; i++) {
    const start = -34 + i * 12;
    fillPath(ctx, stone, p => {
      p.moveTo(start - 3, 10 + i * 2);
      p.bezierCurveTo(start + 16, depth * .35, start - 15, depth * .68, start - 3, depth);
      p.lineTo(start + 12, depth);
      p.bezierCurveTo(start - 5, depth * .68, start + 27, depth * .35, start - 3, 10 + i * 2);
    });
  }
  for (let i = 0; i < 32; i++) {
    const speckX = (i * 31.7 + index * 8) % 76 - 38;
    const speckY = 37 + (i * 49.3) % Math.max(28, depth - 37);
    const size = 1 + (i % 4) * .6;
    oval(ctx, speckX, speckY, size, size * .65, i % 2 ? '#08283d80' : palette.tips + '34', -.22);
  }
  ctx.restore();
  ctx.save();
  ctx.globalAlpha = .34;
  for (let i = 0; i < 9; i++) {
    const length = 26 + (index * 3 + i * 13) % 63;
    const start = -25 + i * 6;
    ctx.beginPath();
    ctx.moveTo(start, 21 + (i * 7) % 13);
    ctx.bezierCurveTo(start - 5, 40, start + 11, length, start + 6, length + 27);
    ctx.lineWidth = 1 + (i % 3);
    ctx.strokeStyle = i % 2 ? palette.water : '#061b30';
    ctx.stroke();
  }
  ctx.restore();
  for (let i = 0; i < 4; i++) {
    const branchX = -25 + i * 16;
    const branchY = 23 + (index * 9 + i * 15) % 33;
    const branch = gradient(ctx, branchX, branchY - 17, branchX + 9, branchY + 25, [
      [0, palette.tips], [.4, palette.reef], [1, palette.deep],
    ]);
    fillPath(ctx, branch, p => {
      p.moveTo(branchX - 8, branchY + 24);
      p.quadraticCurveTo(branchX - 3, branchY + 8, branchX - 7, branchY - 7);
      p.bezierCurveTo(branchX - 11, branchY - 17, branchX + 4, branchY - 20, branchX + 6, branchY - 11);
      p.quadraticCurveTo(branchX + 6, branchY + 5, branchX + 9, branchY + 24);
    });
    oval(ctx, branchX - 1, branchY - 12, 4, 1.8, '#0a3951a8');
  }
  ctx.restore();
}

function eel(ctx, jaw, side, time) {
  const { x, y, reach } = jaw;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, side === 'ceiling' ? -1 : 1);
  ctx.rotate(-.12 + reach * .18);
  const hide = gradient(ctx, 0, -20, 0, 19, [[0, '#e5b6fa'], [.43, '#8867b5'], [1, '#342855']]);
  ctx.shadowColor = '#e393925c';
  ctx.shadowBlur = 10 + 14 * reach;
  fillPath(ctx, hide, p => {
    p.moveTo(68, 29);
    p.bezierCurveTo(46, 18, 43, -21, 11, -20);
    p.bezierCurveTo(-9, -24, -29, -13, -29, 1);
    p.bezierCurveTo(-25, 18, 9, 21, 31, 14);
    p.quadraticCurveTo(51, 18, 68, 38);
  });
  ctx.shadowColor = 'transparent';
  const bite = 4 + reach * (5 + 4 * Math.sin(time * 23) ** 2);
  fillPath(ctx, '#251735', p => {
    p.moveTo(-28, -1);
    p.quadraticCurveTo(-9, -4, 5, 3);
    p.quadraticCurveTo(-7, bite + 9, -26, bite);
  });
  for (let i = 0; i < 4; i++) {
    const tx = -24 + i * 6;
    fillPath(ctx, '#fff4d5', p => {
      p.moveTo(tx, -1);
      p.lineTo(tx + 5, -1);
      p.lineTo(tx + 3, 5);
    });
  }
  oval(ctx, -13, -10, 5.3, 4.9, '#ffcf73', -.15);
  oval(ctx, -14, -10, 1.5, 3.7, '#35203d', -.15);
  for (let i = 0; i < 5; i++) oval(ctx, 1 + i * 7, -13 + i * 1.8, 2, 1.2, '#ffd3ea89');
  ctx.restore();
}

function pearl(ctx, x, y, t, color) {
  const pulse = .56 + .44 * Math.sin(t * 4 + x / 27) ** 2;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(.9 + pulse * .1, .9 + pulse * .1);
  ctx.shadowColor = '#8ffff3';
  ctx.shadowBlur = 13;
  const nacre = gradient(ctx, -4, -6, 4, 8, [[0, '#fffdf0'], [.45, '#baf9ec'], [1, '#638fcf']]);
  oval(ctx, 0, 0, 7.7, 7.7, nacre);
  ctx.shadowBlur = 0;
  oval(ctx, -1.8, -2.6, 3.1, 1.7, '#fffff2', -.45);
  ctx.globalAlpha = pulse * .75;
  fillPath(ctx, color, p => {
    p.moveTo(8, -13);
    p.quadraticCurveTo(9, -9, 13, -8);
    p.quadraticCurveTo(9, -7, 8, -3);
    p.quadraticCurveTo(7, -7, 3, -8);
    p.quadraticCurveTo(7, -9, 8, -13);
  });
  ctx.restore();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.background = new Image();
    this.background.src = './assets/bg.jpg';
    this.motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.time = 0;
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.flash = 0;
    this.trail = 0;
    this.motes = Array.from({ length: 43 }, (_, i) => ({
      x: (i * 101.73) % width, y: (i * 157.61) % height,
      size: .55 + (i % 8) * .26, speed: 6 + i % 11,
    }));
    this.resize();
    if (typeof ResizeObserver === 'function') new ResizeObserver(() => this.resize()).observe(canvas);
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.round(bounds.width * ratio));
    this.canvas.height = Math.max(1, Math.round(bounds.height * ratio));
  }

  reset() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.shake = 0;
    this.flash = 0;
    this.trail = 0;
  }

  burst(x, y, count, colors, speed) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const velocity = (Math.random() + .35) * speed;
      this.particles.push({
        x, y, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity,
        size: 1 + Math.random() * 3, life: .4 + Math.random() * .55, color: colors[i % colors.length],
      });
    }
  }

  effect(event) {
    switch (event.type) {
      case 'pearl':
        this.burst(event.x, event.y, 11, ['#f7ffd1', '#84f7e1', '#fabf77'], 64);
        this.popups.push({
          x: event.x + 10, y: event.y - 19, life: .85,
          text: event.combo > 1 ? '+' + event.points + '  ×' + event.combo : '+' + event.points,
        });
        break;
      case 'hit':
        this.burst(event.x, event.y, 22, ['#ffc272', '#ff805c', '#ffefaf'], 115);
        this.shake = .32;
        this.flash = .24;
        break;
      case 'win':
        this.burst(event.x, event.y, 46, ['#ffed99', '#a6ffe3', '#ffffff'], 162);
        break;
    }
  }

  backdrop(palette, distance, t, current) {
    const c = this.ctx;
    c.fillStyle = gradient(c, 0, 0, 0, height, [[0, palette.water], [.48, palette.deep], [1, '#051c31']]);
    c.fillRect(0, 0, width, height);
    const img = this.background;
    if (img.complete && img.naturalWidth) {
      const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight);
      const w = img.naturalWidth * scale;
      const h = img.naturalHeight * scale;
      c.drawImage(img, (width - w) / 2, (height - h) / 2, w, h);
    }
    c.fillStyle = gradient(c, 0, 0, 0, height, [[0, '#0521397d'], [.38, '#06334921'], [1, palette.deep + 'dc']]);
    c.fillRect(0, 0, width, height);
    c.save();
    c.globalCompositeOperation = 'soft-light';
    c.fillStyle = palette.water;
    c.globalAlpha = .17;
    c.fillRect(0, 0, width, height);
    c.restore();

    for (let i = 0; i < 4; i++) {
      const x = 20 + i * 94 + Math.sin(t * .28 + i) * 33;
      const beam = gradient(c, 0, 0, 0, height * .72, [[0, '#cefff52a'], [1, '#a6ffe300']]);
      fillPath(c, beam, p => {
        p.moveTo(x - 15, 0);
        p.lineTo(x + 17, 0);
        p.lineTo(x - 52, height * .72);
        p.lineTo(x - 143, height * .72);
      });
    }
    c.lineWidth = .85;
    for (const mote of this.motes) {
      const x = ((mote.x - distance * .26 - t * mote.speed) % width + width) % width;
      const y = ((mote.y - t * mote.speed + Math.sin(t + mote.x) * 5) % height + height) % height;
      c.globalAlpha = .15 + mote.size * .11;
      if (mote.size < 1.6) oval(c, x, y, mote.size, mote.size, '#e1fff2');
      else {
        c.strokeStyle = '#c6fff6';
        c.beginPath();
        c.arc(x, y, mote.size, 0, TAU);
        c.stroke();
        oval(c, x - .6, y - 1, .6, .6, 'white');
      }
    }
    c.globalAlpha = 1;
    if (Math.abs(current) < 8) return;
    c.strokeStyle = current < 0 ? '#acfef450' : '#ffe4aa50';
    for (let i = 0; i < 15; i++) {
      const x = ((i * 47 - distance * .85) % width + width) % width;
      const y = 100 + (i * 91 + 30 * Math.sin(t * 2 + i)) % 470;
      c.beginPath();
      c.moveTo(x, y);
      c.quadraticCurveTo(x + 12, y - current * .04, x + 25, y - current * .18);
      c.stroke();
    }
  }

  gate(gate, game, t) {
    const { x, center, openTop, openBottom, jaw } = gateGeometry(gate, game.distance, game.time);
    if (x < -96 || x > width + 82) return;
    const c = this.ctx;
    const palette = game.level.palette;
    coral(c, x, openTop, -1, gate.index, palette);
    coral(c, x, openBottom, 1, gate.index + 2, palette);
    if (jaw) eel(c, jaw, gate.hazard, t);
    for (const item of gate.pearls) {
      if (!item.collected) {
        pearl(c, x + item.offset * FIELD.pearlSpacing, center + item.offset * FIELD.pearlSlope, t, palette.accent);
      }
    }
  }

  exit(x, t) {
    if (x > width + 50) return;
    const c = this.ctx;
    c.save();
    c.translate(x, 337);
    c.strokeStyle = '#a9fff0';
    c.shadowColor = '#a9fff0';
    c.shadowBlur = 19;
    c.lineWidth = 3;
    c.beginPath();
    c.ellipse(0, 0, 26 + 3 * Math.sin(t * 3), 230, 0, 0, TAU);
    c.stroke();
    c.lineWidth = 1;
    c.setLineDash([4, 8]);
    c.lineDashOffset = -t * 35;
    c.beginPath();
    c.ellipse(0, 0, 34, 241, 0, 0, TAU);
    c.stroke();
    c.restore();
  }

  effects(dt) {
    const c = this.ctx;
    for (const p of this.particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += (p.vy - 14) * dt;
      if (p.life <= 0) continue;
      c.globalAlpha = Math.min(p.life * 2, .9);
      oval(c, p.x, p.y, p.size, p.size, p.color);
    }
    this.particles = this.particles.filter(p => p.life > 0);
    c.textAlign = 'center';
    c.font = '800 15px system-ui';
    c.shadowColor = '#013640';
    c.shadowBlur = 5;
    for (const popup of this.popups) {
      popup.life -= dt;
      popup.y -= dt * 44;
      if (popup.life <= 0) continue;
      c.globalAlpha = Math.min(popup.life * 3, 1);
      c.fillStyle = '#fff2ba';
      c.fillText(popup.text, clamp(popup.x, 47, width - 47), popup.y);
    }
    this.popups = this.popups.filter(p => p.life > 0);
    c.globalAlpha = 1;
    c.shadowBlur = 0;
  }

  draw(game, dt) {
    const c = this.ctx;
    const paused = game.phase === 'paused';
    const reduced = this.motion.matches;
    const title = game.phase === 'title';
    const animationStep = paused ? 0 : dt;
    this.time += animationStep;
    const t = title ? (reduced ? 0 : this.time) : game.time;
    const player = game.player;
    c.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    this.backdrop(game.level.palette, game.distance, t, game.current);
    c.save();
    this.shake = Math.max(0, this.shake - animationStep);
    if (this.shake && !reduced) {
      c.translate(Math.sin(this.time * 93) * this.shake * 17, Math.cos(this.time * 82) * this.shake * 12);
    }
    if (title) {
      const glow = c.createRadialGradient(176, 219, 15, 176, 219, 131);
      glow.addColorStop(0, '#b7ffe58a');
      glow.addColorStop(1, '#97ffdc00');
      oval(c, 176, 219, 131, 131, glow);
      pearl(c, 252 + Math.sin(t * .8) * 5, 172, t, '#fff2af');
      pearl(c, 104, 264 + Math.sin(t) * 6, t + 1, '#fff2af');
      fish(c, 179, 215 + Math.sin(t * 1.95) * 14, t * .7, -.13 + .12 * Math.sin(t * 1.5), 2.33);
    } else {
      for (const gate of game.gates) this.gate(gate, game, t);
      this.exit(game.finish - game.distance, t);
      if (game.phase === 'playing') {
        this.trail -= dt;
        if (this.trail <= 0) {
          this.trail = .067;
          this.burst(player.x - 29, player.y + 2, 2, ['#c7ffef', '#74d6df'], 17);
          this.particles.at(-1).vx -= game.level.speed * .45;
        }
      }
      if (player.invincible > 0) c.globalAlpha = reduced ? .75 : .52 + .48 * Math.sin(t * 24) ** 2;
      fish(c, player.x, player.y, t, clamp(player.vy / 420, -.38, .43), .76);
      c.globalAlpha = 1;
      this.effects(animationStep);
    }
    c.restore();
    this.flash = Math.max(0, this.flash - animationStep);
    if (this.flash && !reduced) {
      c.fillStyle = 'rgba(255,103,68,' + this.flash * .53 + ')';
      c.fillRect(0, 0, width, height);
    }
  }
}
