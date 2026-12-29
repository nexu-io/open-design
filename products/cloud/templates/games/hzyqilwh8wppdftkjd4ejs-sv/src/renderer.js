import { FIELD, POWERS, SKINS } from './config.js';

const { width: W, height: H, floor, ceiling, pipeWidth } = FIELD;
const TAU = Math.PI * 2;
const gold = '#ffca58';

function gradient(ctx, x, y, endX, endY, stops) {
  const fill = ctx.createLinearGradient(x, y, endX, endY);
  stops.forEach(([at, color]) => fill.addColorStop(at, color));
  return fill;
}

function ellipse(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
  ctx.fillStyle = fill;
  ctx.fill();
}

function box(ctx, x, y, w, h, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function star(ctx, x, y, size, fill) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = i * Math.PI / 5 - Math.PI / 2;
    const r = size * (i % 2 ? .45 : 1);
    ctx.lineTo(x + Math.cos(angle) * r, y + Math.sin(angle) * r);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function text(ctx, value, x, y, color, size, weight = 850, align = 'center') {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x, y);
}

export class FlightArt {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.backdrop = document.createElement('canvas');
    this.sceneImage = new Image();
    this.sceneImage.onload = () => this.paintBackdrop();
    this.sceneImage.src = './assets/bg.jpg';
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.clock = 0;
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  resize() {
    const { clientWidth, clientHeight } = this.canvas;
    if (!clientWidth || !clientHeight) return;
    const pixelRatio = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.ceil(clientWidth * pixelRatio);
    this.canvas.height = Math.ceil(clientHeight * pixelRatio);
    this.backdrop.width = this.canvas.width;
    this.backdrop.height = this.canvas.height;
    this.paintBackdrop();
  }

  paintBackdrop() {
    const ctx = this.backdrop.getContext('2d');
    const { width, height } = this.backdrop;
    ctx.setTransform(width / W, 0, 0, height / H, 0, 0);
    ctx.fillStyle = gradient(ctx, 0, 0, W, H, [[0, '#f2f0e6'], [.50, '#d7d9d0'], [1, '#aeb8b4']]);
    ctx.fillRect(0, 0, W, H);
    const img = this.sceneImage;
    if (img.naturalWidth) {
      const cover = Math.max(width / img.naturalWidth, height / img.naturalHeight);
      const w = img.naturalWidth * cover / width * W;
      const h = img.naturalHeight * cover / height * H;
      ctx.save();
      ctx.globalAlpha = .20;
      ctx.filter = 'grayscale(1) invert(1)';
      ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
      ctx.restore();
    }
    const glow = ctx.createRadialGradient(181, 218, 0, 181, 218, 284);
    glow.addColorStop(0, '#fffcf4b0');
    glow.addColorStop(1, '#fffcf400');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = '#27343729';
    for (let y = 17; y < H; y += 13) {
      for (let x = 11; x < W; x += 13) ctx.fillRect(x, y, 1, 1);
    }
    ctx.strokeStyle = '#35444936';
    ctx.lineWidth = 1;
    for (const x of [12.5, W - 12.5]) {
      ctx.beginPath();
      ctx.moveTo(x, 53);
      ctx.lineTo(x, floor - 8);
      ctx.stroke();
      for (let y = 67; y < floor; y += 18) ctx.fillRect(x, y, x < W / 2 ? 5 : -5, 1);
    }
  }

  clear() {
    this.shake = 0;
    this.particles.length = 0;
    this.popups.length = 0;
  }

  burst(x, y, color, count, spread) {
    if (this.motion.matches) return;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * TAU;
      const speed = (Math.random() * .82 + .18) * spread;
      const life = .22 + Math.random() * .44;
      this.particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        size: 1.5 + Math.random() * 3.5, life, max: life, color,
      });
    }
  }

  react(event) {
    const { type, x, y } = event;
    if (type === 'flap') this.burst(x - 13, y + 7, '#fff9de', 6, 81);
    if (type === 'loot') {
      const power = POWERS[event.id];
      this.burst(x, y, power?.color ?? gold, 18, 170);
      this.popup(x, y - 23, power?.label ?? '+1 STAR', '#742b14');
    }
    if (type === 'score') {
      this.burst(x + 10, y, '#ffffff', 8, 70);
      this.popup(x + 44, y - 36, `+${event.value}`, '#22272a');
      if (event.combo > 1 && event.combo % 3 === 0) {
        this.popup(x + 51, y - 17, `${event.combo} CLEAN`, '#a92a20');
      }
    }
    if (type === 'loss' || type === 'shield') {
      this.burst(x, y, type === 'loss' ? '#ec513a' : gold, 24, 205);
      if (!this.motion.matches) this.shake = type === 'loss' ? .24 : .17;
    }
    if (type === 'win') this.burst(x + 9, y, gold, 34, 250);
  }

  popup(x, y, label, color) {
    this.popups.push({ x, y, label, color, life: .89 });
  }

  draw(flight, dt, skinId) {
    const { ctx, canvas } = this;
    const title = flight.phase === 'title';
    const paused = flight.phase === 'paused';
    const reduced = this.motion.matches;
    if (!paused && !reduced) this.clock += dt;
    if (!paused) this.shake = Math.max(0, this.shake - dt);
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    ctx.drawImage(this.backdrop, 0, 0, W, H);
    ctx.save();
    if (this.shake) ctx.translate((Math.random() - .5) * this.shake * 38, (Math.random() - .5) * this.shake * 35);
    this.drawAir(title ? this.clock * 39 : flight.distance, title);
    this.drawRunway(title ? this.clock * 48 : flight.distance);
    const skin = SKINS.find(item => item.id === skinId) ?? SKINS[0];
    if (title) this.drawShowcase(skin);
    else {
      for (const gate of flight.gates) this.drawGate(gate);
      const { x, y, vy } = flight.player;
      const aura = flight.shield ? gold : flight.effects.invincible ? '#ffb783' : flight.effects.ghost ? '#bf97ff' : null;
      this.drawBird(x, y, flight.radius / FIELD.radius * .76, Math.max(-.31, Math.min(.74, vy / 480)),
        skin, aura, flight.effects.ghost ? .70 : 1);
      if (flight.phase === 'playing' && flight.elapsed < 2.5 && flight.passed === 0) {
        ctx.globalAlpha = Math.min(1, (2.5 - flight.elapsed) * 1.8);
        text(ctx, 'TAP TO FLAP', W / 2, 467, '#343b3a', 13);
        ctx.globalAlpha = 1;
      }
    }
    this.drawEffects(paused ? 0 : dt);
    ctx.restore();
  }

  drawAir(distance, title) {
    const { ctx } = this;
    ctx.strokeStyle = title ? '#ffffff6a' : '#ffffff99';
    ctx.lineWidth = 1.3;
    for (let i = 0; i < 13; i++) {
      const x = W - ((i * 67 + distance * (.15 + i % 3 * .13)) % (W + 78));
      const y = 104 + (i * 63) % 447;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 17 + i % 4 * 9, y);
      ctx.stroke();
    }
  }

  drawRunway(distance) {
    const { ctx } = this;
    ctx.fillStyle = '#26303252';
    ctx.fillRect(0, ceiling, W, 1);
    ctx.fillStyle = gradient(ctx, 0, floor, 0, H, [[0, '#373b3b'], [.15, '#25292a'], [1, '#161819']]);
    ctx.fillRect(-5, floor, W + 10, H - floor + 5);
    ctx.fillStyle = '#f6e6b5';
    ctx.fillRect(-5, floor, W + 10, 2);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, floor + 6, W, 10);
    ctx.clip();
    for (let x = -24 - distance % 24; x < W + 24; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, floor + 17);
      ctx.lineTo(x + 10, floor + 6);
      ctx.lineTo(x + 21, floor + 6);
      ctx.lineTo(x + 11, floor + 17);
      ctx.fillStyle = '#d7973f';
      ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = '#ffffff24';
    ctx.fillRect(0, floor + 21, W, 1);
  }

  drawShowcase(skin) {
    const { ctx } = this;
    const x = 178;
    const y = 337;
    const bob = Math.sin(this.clock * 3) * 5;
    ellipse(ctx, x + 3, y + 56, 65 - bob, 8, '#1c302f24');
    ctx.save();
    ctx.translate(x, y);
    for (const [radius, opacity, dashes] of [[76, .25, [2, 4]], [89, .28, [55, 18, 7, 24]]]) {
      ctx.beginPath();
      ctx.setLineDash(dashes);
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(65,77,75,${opacity})`;
      ctx.arc(0, 0, radius, 0, TAU);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.strokeStyle = '#ac33279c';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.arc(0, 0, 84, 3.29, 4.55);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 84, .18, 1.1);
    ctx.stroke();
    ctx.restore();
    for (const [xx, yy, r] of [[92, 295, 7], [253, 389, 8], [272, 306, 5], [103, 380, 4]]) {
      star(ctx, xx, yy + Math.sin(this.clock * 2 + xx) * 3, r, '#b76d32');
      star(ctx, xx - .3, yy - .7 + Math.sin(this.clock * 2 + xx) * 3, r - 1, '#ffe197');
    }
    this.drawBird(x, y + bob, 2.2, -.13 + bob / 125, skin, null, 1);
  }

  drawGate(gate) {
    const { ctx } = this;
    if (gate.x < -pipeWidth - 8 || gate.x > W + 9) return;
    const top = gate.center - gate.opening / 2;
    const bottom = gate.center + gate.opening / 2;
    this.pipe(gate.x, -8, top, true, gate.i);
    this.pipe(gate.x, bottom, floor, false, gate.i);
    if (!gate.loot) return;
    const x = gate.x + pipeWidth / 2;
    const y = gate.center;
    const power = POWERS[gate.loot];
    const halo = ctx.createRadialGradient(x, y, 3, x, y, 24);
    halo.addColorStop(0, power?.color ?? gold);
    halo.addColorStop(1, '#ffe8af00');
    ellipse(ctx, x, y, 24, 24, halo);
    ctx.save();
    ctx.shadowColor = '#26231566';
    ctx.shadowBlur = 7;
    if (power) {
      ellipse(ctx, x, y, 13, 13, '#272b2c');
      ellipse(ctx, x, y - .6, 11, 11, power.color);
      ellipse(ctx, x - 3.1, y - 6, 4.8, 1.5, '#ffffff90');
      text(ctx, power.mark, x, y + 1, '#23272a', 10, 950);
    } else {
      star(ctx, x, y + 1.5, 13, '#9e561d');
      star(ctx, x, y, 13, gradient(ctx, x, y - 11, x, y + 12, [[0, '#fff6af'], [1, '#f49c2d']]));
    }
    ctx.restore();
  }

  pipe(x, y, end, upper, i) {
    const { ctx } = this;
    const height = end - y;
    if (height < 15) return;
    const lip = upper ? end - 15 : y;
    const coat = gradient(ctx, x, y, x + pipeWidth, y, [[0, '#151819'], [.17, '#343b3d'], [.39, '#24292a'], [.82, '#121516'], [1, '#262b2d']]);
    ctx.save();
    ctx.shadowColor = '#20212170';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetX = 4;
    ctx.fillStyle = coat;
    ctx.fillRect(x + 1, y, pipeWidth - 2, height);
    ctx.restore();
    ctx.fillStyle = '#fff3';
    ctx.fillRect(x + 6, y + 2, 1, height - 4);
    ctx.fillStyle = '#111516';
    ctx.fillRect(x + pipeWidth - 7, y + 2, 2, height - 4);
    box(ctx, x - 3, lip, pipeWidth + 6, 15, 3, gradient(ctx, x, lip, x, lip + 15, [[0, '#525958'], [.22, '#343a3b'], [1, '#161a1a']]));
    ctx.fillStyle = '#bec2b78c';
    ctx.fillRect(x + 2, lip + 2, pipeWidth - 4, 1);
    ctx.fillStyle = '#db733b';
    ctx.fillRect(x + 5, lip + 6, 9, 3);
    ctx.fillStyle = '#f4c76c';
    ctx.fillRect(x + 16, lip + 6, 4, 3);
    text(ctx, String(i + 1).padStart(2, '0'), x + pipeWidth / 2, upper ? lip - 18 : lip + 33, '#bdc1b6', 10);
  }

  drawBird(x, y, size, tilt, skin, aura, alpha) {
    const { ctx } = this;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);
    ctx.scale(size, size);
    ctx.globalAlpha = alpha;
    if (aura) {
      ctx.strokeStyle = aura;
      ctx.lineWidth = 1.8;
      ctx.shadowColor = aura;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(0, 0, 23, 0, TAU);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    ctx.shadowColor = '#39211c62';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = skin.dark;
    ctx.beginPath();
    ctx.moveTo(-11, 3);
    ctx.quadraticCurveTo(-23, 3, -28, -6);
    ctx.quadraticCurveTo(-29, -14, -13, -7);
    ctx.closePath();
    ctx.fill();
    ellipse(ctx, 0, 0, 20, 15, '#291a18');
    ctx.shadowColor = 'transparent';
    ellipse(ctx, -.7, -.8, 19, 13.8, gradient(ctx, -7, -13, 6, 14, [[0, skin.light], [.36, skin.mid], [1, skin.dark]]));
    ellipse(ctx, -6, -10, 8, 1.7, '#fff3d68c');

    ctx.save();
    ctx.translate(-9, 3);
    ctx.rotate(Math.sin(this.clock * 24) * .32 - .2);
    ellipse(ctx, -2, 1, 12, 7, skin.dark);
    ellipse(ctx, -2, .1, 11.3, 5.7, gradient(ctx, -4, -5, -1, 7, [[0, skin.light], [.48, skin.mid], [1, skin.dark]]));
    ellipse(ctx, -4, -2.5, 5.8, 1, '#fff3d76e');
    ctx.restore();

    ellipse(ctx, 10, -4, 8.2, 8.6, '#2a1e19');
    ellipse(ctx, 10.1, -4.6, 6.8, 7.1, gradient(ctx, 9, -11, 10, 3, [[0, '#fffef1'], [1, '#f1d5af']]));
    ellipse(ctx, 12.5, -4.2, 3.7, 4.5, '#241e20');
    ellipse(ctx, 13.5, -5.8, 1.25, 1.4, '#fff');
    ctx.fillStyle = '#63341c';
    ctx.beginPath();
    ctx.moveTo(15, .4);
    ctx.quadraticCurveTo(24, -3.2, 30, 2.3);
    ctx.quadraticCurveTo(32, 6, 19, 9);
    ctx.quadraticCurveTo(15, 9, 15, .4);
    ctx.fill();
    ctx.fillStyle = gradient(ctx, 20, -2, 20, 8, [[0, '#ffe487'], [.5, '#ffac3d'], [1, '#d46a21']]);
    ctx.beginPath();
    ctx.moveTo(16, 1.4);
    ctx.quadraticCurveTo(23, -2.3, 29, 2.8);
    ctx.quadraticCurveTo(27, 5.8, 19, 7.6);
    ctx.quadraticCurveTo(16, 7.8, 16, 1.4);
    ctx.fill();
    ctx.restore();
  }

  drawEffects(dt) {
    const { ctx } = this;
    for (const bit of this.particles) {
      bit.life -= dt;
      bit.x += bit.vx * dt;
      bit.y += bit.vy * dt;
      bit.vy += 120 * dt;
      ctx.globalAlpha = Math.max(0, bit.life / bit.max);
      ctx.fillStyle = bit.color;
      ctx.fillRect(bit.x, bit.y, bit.size, bit.size);
    }
    for (const popup of this.popups) {
      popup.life -= dt;
      popup.y -= this.motion.matches ? 0 : dt * 37;
      ctx.globalAlpha = Math.max(0, Math.min(1, popup.life * 3));
      ctx.shadowColor = '#fff8';
      ctx.shadowBlur = 4;
      text(ctx, popup.label, popup.x, popup.y, popup.color, 12, 950);
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
    this.particles = this.particles.filter(bit => bit.life > 0);
    this.popups = this.popups.filter(popup => popup.life > 0);
  }
}
