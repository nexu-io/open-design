import { FIELD as F, FRUIT } from './config.js';
import { position } from './game.js';

const TAU = Math.PI * 2;
const FRUIT_ICONS = {
  S(ctx) {
    ctx.beginPath();
    ctx.moveTo(0, 10);
    ctx.bezierCurveTo(-4, 10, -12, 1, -10, -4);
    ctx.bezierCurveTo(-8, -9, -3, -8, 0, -6);
    ctx.bezierCurveTo(5, -9, 10, -7, 11, -3);
    ctx.bezierCurveTo(11, 2, 4, 10, 0, 10);
    ctx.fill();
    for (const [x, y] of [[-5, -2], [4, -2], [0, 1], [-3, 4], [4, 4], [0, 7]]) {
      dot(ctx, x, y, .85, '#b73060');
    }
    leaf(ctx, 0, -5, '#316e55', -.3);
  },
  M(ctx) {
    ctx.beginPath();
    ctx.moveTo(5, -8);
    ctx.bezierCurveTo(14, -8, 13, 3, 4, 8);
    ctx.bezierCurveTo(-2, 13, -12, 10, -10, 3);
    ctx.bezierCurveTo(-9, -2, -2, -8, 5, -8);
    ctx.fill();
    leaf(ctx, 5, -6, '#527e40', .55);
    ctx.strokeStyle = '#d58225';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(-6, 4);
    ctx.quadraticCurveTo(-7, 8, 1, 7);
    ctx.stroke();
  },
  L(ctx) { citrus(ctx, '#64a834', -7); },
  B(ctx) {
    for (const [x, y] of [[-5, -1], [5, 0], [0, 5]]) dot(ctx, x, y, 5.1, ctx.fillStyle);
    dot(ctx, 5, 0, 1.65, '#396db3');
    dot(ctx, -5, -1, 1.65, '#396db3');
    dot(ctx, 0, 5, 1.65, '#396db3');
    leaf(ctx, 0, -5, '#397b64', -.3);
  },
  G(ctx) {
    const ink = ctx.fillStyle;
    for (const [x, y, r] of [[-6, -2, 4], [0, -3, 4], [6, -2, 4], [-3, 4, 4], [3, 4, 4], [0, 9, 3.4]]) {
      dot(ctx, x, y, r, ink);
      dot(ctx, x - .9, y + .7, 1, '#ae73c5');
    }
    leaf(ctx, 1, -5, '#5b6c89', .5);
  },
  O(ctx) { citrus(ctx, '#e78538', 0); },
};

function dot(ctx, x, y, radius, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  ctx.fill();
}

function leaf(ctx, x, y, color, rotation = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(1, -9, 9, -7);
  ctx.quadraticCurveTo(8, -1, 0, 0);
  ctx.quadraticCurveTo(-8, -1, -8, -7);
  ctx.quadraticCurveTo(-2, -8, 0, 0);
  ctx.fill();
  ctx.restore();
}

function citrus(ctx, color, rotation) {
  ctx.save();
  ctx.rotate(rotation * Math.PI / 180);
  dot(ctx, 0, 1, 9.8, ctx.fillStyle);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.25;
  for (let i = 0; i < 6; i += 1) {
    const angle = i * TAU / 6;
    ctx.beginPath();
    ctx.moveTo(0, 1);
    ctx.lineTo(Math.cos(angle) * 7, 1 + Math.sin(angle) * 7);
    ctx.stroke();
  }
  dot(ctx, 0, 1, 1.4, color);
  ctx.restore();
}

function sparkle(ctx, x, y, size, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - size);
  ctx.quadraticCurveTo(x + 1, y - 1, x + size * .65, y);
  ctx.quadraticCurveTo(x + 1, y + 1, x, y + size);
  ctx.quadraticCurveTo(x - 1, y + 1, x - size * .65, y);
  ctx.quadraticCurveTo(x - 1, y - 1, x, y - size);
  ctx.fill();
}

function makeSprite(color) {
  const fruit = FRUIT[color];
  const image = document.createElement('canvas');
  image.width = image.height = 192;
  const ctx = image.getContext('2d');
  ctx.translate(96, 96);
  ctx.scale(5, 5);
  const skin = ctx.createRadialGradient(-7, -9, 1, 0, 1, 16.5);
  skin.addColorStop(0, fruit.light);
  skin.addColorStop(.52, fruit.mid);
  skin.addColorStop(1, fruit.dark);
  dot(ctx, 0, 1.6, 17.3, '#183b4d75');
  dot(ctx, 0, 0, 16.7, skin);

  ctx.beginPath();
  ctx.arc(0, 0, 15.8, 0, TAU);
  ctx.strokeStyle = '#fff5cd7d';
  ctx.lineWidth = .7;
  ctx.stroke();

  ctx.save();
  ctx.translate(0, 1);
  ctx.scale(.92, .92);
  ctx.fillStyle = fruit.ink;
  FRUIT_ICONS[color](ctx);
  ctx.restore();

  ctx.save();
  ctx.translate(-8, -10);
  ctx.rotate(-.62);
  ctx.fillStyle = '#fffdf0a1';
  ctx.beginPath();
  ctx.ellipse(0, 0, 4.8, 1.8, 0, 0, TAU);
  ctx.fill();
  ctx.restore();
  dot(ctx, 12, 5, 1.05, '#ffffeb9e');
  ctx.beginPath();
  ctx.arc(0, 0, 13.8, .35, 1.33);
  ctx.strokeStyle = '#fff4d36d';
  ctx.lineWidth = .85;
  ctx.stroke();
  return image;
}

export class Renderer {
  constructor(canvas, preview) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.preview = preview;
    this.sprites = Object.fromEntries(Object.keys(FRUIT).map(color => [color, makeSprite(color)]));
    this.photo = new Image();
    this.photo.src = './assets/bg.jpg';
    this.lessMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.time = 0;
    this.previousColor = null;
    this.reset();
  }

  reset() {
    this.effects = [];
    this.shake = 0;
    this.recoil = 0;
    this.guide = null;
    this.descent = 0;
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    this.width = width;
    this.height = height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);
    this.scale = Math.min(width / F.width, height / F.height);
    this.x = (width - F.width * this.scale) / 2;
    this.y = (height - F.height * this.scale) / 2;
    const style = this.canvas.parentElement.style;
    style.setProperty('--unit', this.scale + 'px');
    style.setProperty('--world-top', this.y + 'px');
    style.setProperty('--world-bottom', this.y + 'px');
  }

  point(clientX, clientY) {
    const { left, top } = this.canvas.getBoundingClientRect();
    return { x: (clientX - left - this.x) / this.scale, y: (clientY - top - this.y) / this.scale };
  }

  fruit(ctx, color, x, y, radius = F.radius) {
    if (!color) return;
    const half = radius * (96 / (5 * 16.5));
    ctx.drawImage(this.sprites[color], x - half, y - half, half * 2, half * 2);
  }

  drawPreview(color) {
    if (color === this.previousColor) return;
    this.previousColor = color;
    const ctx = this.preview.getContext('2d');
    ctx.clearRect(0, 0, 96, 96);
    this.fruit(ctx, color, 48, 48, 39);
  }

  event(event) {
    const { type, x, y } = event;
    if (type === 'start') {
      this.reset();
    } else if (type === 'shoot') {
      this.recoil = 1;
      this.burst(x, y - 12, '#fff0b0', 5, 65);
    } else if (type === 'bank') {
      this.burst(x, y, '#baffef', 8, 115);
      this.effects.push({ kind: 'ring', x, y, life: .26, duration: .26, color: '#e0fff0' });
    } else if (type === 'stick') {
      this.burst(x, y, '#ffefb9', 4, 70);
    } else if (type === 'pressure') {
      this.shake = 5;
      this.descent = F.rowStep;
      this.notice(195, F.dangerY - 22, 'Canopy dropping', '#ffd88c', 17);
    } else if (type === 'clear') {
      this.shake = Math.min(7, 1.5 + event.dropped.length * .65 + event.combo * .3);
      for (const cell of event.popped) {
        const { mid, light } = FRUIT[cell.color];
        this.burst(cell.x, cell.y, mid, 6, 135);
        this.effects.push({ kind: 'ring', x: cell.x, y: cell.y, life: .29, duration: .29, color: light });
      }
      this.effects.push(...event.dropped.map((cell, i) => ({
        ...cell, kind: 'drop', vx: (i % 5 - 2) * 31, vy: -45 - (i % 4) * 21,
        rotation: 0, spin: (i % 2 ? -1 : 1) * (1.8 + i % 4), life: .95, duration: .95,
      })));
      const labelX = Math.max(76, Math.min(314, x));
      const labelY = Math.max(159, y + 13);
      this.notice(labelX, labelY, '+' + event.points.toLocaleString('en-US'), '#fff6ce', 26);
      const tags = [
        event.dropped.length ? 'Cascade ×' + event.dropped.length : '',
        event.combo > 1 ? 'Combo ×' + event.combo : '',
        event.banks ? 'Bank shot' : '',
      ].filter(Boolean);
      if (tags.length) this.notice(labelX, labelY + 20, tags.slice(0, 2).join('  ·  '), '#b8ffda', 11);
    } else if (type === 'victory') {
      for (let i = 0; i < 8; i += 1) {
        const { mid } = Object.values(FRUIT)[i % 6];
        this.burst(43 + i * 43, 240 + (i % 3) * 71, mid, 10, 210);
      }
    }
    if (this.effects.length > 460) this.effects.splice(0, this.effects.length - 460);
  }

  notice(x, y, text, color, size) {
    this.effects.push({ kind: 'text', x, y, text, color, size, life: 1.1, duration: 1.1 });
  }

  burst(x, y, color, count, speed) {
    for (let i = 0; i < (this.lessMotion.matches ? Math.ceil(count / 3) : count); i += 1) {
      const angle = Math.random() * TAU;
      const power = speed * (.4 + Math.random() * .6);
      const life = .25 + Math.random() * .42;
      this.effects.push({
        kind: i % 3 ? 'dot' : 'spark', x, y, color, life, duration: life,
        vx: Math.cos(angle) * power, vy: Math.sin(angle) * power - 25,
        size: 1.6 + Math.random() * 3,
      });
    }
  }

  updateEffects(dt) {
    this.time += dt;
    this.shake = Math.max(0, this.shake - dt * 32);
    this.recoil = Math.max(0, this.recoil - dt * 6.5);
    this.descent = Math.max(0, this.descent - dt * 165);
    for (const effect of this.effects) {
      effect.life -= dt;
      if (effect.vx !== undefined) {
        effect.x += effect.vx * dt;
        effect.y += effect.vy * dt;
        effect.vy += (effect.kind === 'drop' ? 740 : 210) * dt;
      }
      if (effect.kind === 'drop') effect.rotation += effect.spin * dt;
      if (effect.kind === 'text') effect.y -= (this.lessMotion.matches ? 8 : 31) * dt;
    }
    this.effects = this.effects.filter(effect => effect.life > 0 && effect.y < F.height + 40);
  }

  backdrop(ctx, title) {
    const { width, height, photo } = this;
    if (photo.naturalWidth) {
      const cover = Math.max(width / photo.naturalWidth, height / photo.naturalHeight);
      const w = photo.naturalWidth * cover;
      const h = photo.naturalHeight * cover;
      ctx.drawImage(photo, (width - w) / 2, (height - h) / 2, w, h);
    } else {
      const sky = ctx.createLinearGradient(0, 0, 0, height);
      sky.addColorStop(0, '#3c9fac');
      sky.addColorStop(.5, '#59cec5');
      sky.addColorStop(.82, '#259fa5');
      sky.addColorStop(1, '#ffce9a');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, width, height);
    }

    const tint = ctx.createLinearGradient(0, 0, 0, height);
    tint.addColorStop(0, title ? '#153b4651' : '#14475e4d');
    tint.addColorStop(.31, title ? '#174d4f43' : '#1d64613d');
    tint.addColorStop(.62, title ? '#153f42aa' : '#1c565d4b');
    tint.addColorStop(1, title ? '#10353c95' : '#1c465845');
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, width, height);
  }

  hero(ctx) {
    const motion = this.lessMotion.matches ? 0 : this.time;
    const glow = ctx.createRadialGradient(195, 173, 12, 195, 173, 152);
    glow.addColorStop(0, '#fff3a38f');
    glow.addColorStop(.45, '#eaffb741');
    glow.addColorStop(1, '#fff4b500');
    ctx.fillStyle = glow;
    ctx.fillRect(30, 19, 330, 310);

    ctx.save();
    ctx.translate(195, 171);
    ctx.rotate(-.3);
    ctx.strokeStyle = '#f5ffd390';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(0, 0, 137, 51, 0, .22, 3.15);
    ctx.stroke();
    ctx.strokeStyle = '#f5ffd350';
    ctx.beginPath();
    ctx.ellipse(0, 0, 139, 59, 0, 2.9, 5.68);
    ctx.stroke();
    ctx.restore();

    const titleFruit = [
      ['B', 113, 122, 33, -.28], ['G', 276, 130, 36, .33],
      ['M', 108, 189, 43, -.35], ['L', 274, 195, 43, .27], ['S', 192, 168, 69, -.14],
    ];
    for (const [i, [color, x, y, radius, rotation]] of titleFruit.entries()) {
      ctx.save();
      ctx.translate(x, y + Math.sin(motion * 1.9 + i) * (motion ? 5 : 0));
      ctx.rotate(rotation + Math.sin(motion + i) * (motion ? .08 : 0));
      this.fruit(ctx, color, 0, 0, radius);
      ctx.restore();
    }

    for (const [i, [x, y, size]] of [[47, 146, 11], [330, 98, 9], [317, 218, 12],
      [150, 81, 8], [67, 220, 7], [238, 227, 7], [235, 89, 5], [338, 171, 5]].entries()) {
      ctx.globalAlpha = .67 + Math.sin(motion * 2 + i) * .25;
      sparkle(ctx, x, y, size, i % 2 ? '#eaffdd' : '#fff0ae');
    }
    ctx.globalAlpha = 1;
  }

  rails(ctx, game, pressure) {
    const end = F.launchY + 30;
    const roof = F.roof + pressure;
    const water = ctx.createLinearGradient(0, F.roof - 7, 0, end);
    water.addColorStop(0, '#124b598f');
    water.addColorStop(.73, '#215d6666');
    water.addColorStop(1, '#195f6526');
    ctx.fillStyle = water;
    ctx.beginPath();
    ctx.roundRect(F.left, F.roof - 9, F.right - F.left, end - F.roof + 9, 17);
    ctx.fill();

    if (pressure > 0) {
      const canopy = ctx.createLinearGradient(0, F.roof - 4, 0, roof);
      canopy.addColorStop(0, '#153b3c27');
      canopy.addColorStop(1, '#163a40bd');
      ctx.fillStyle = canopy;
      ctx.fillRect(F.left + 2, F.roof - 4, F.right - F.left - 4, pressure + 4);
    }

    const wall = ctx.createLinearGradient(0, F.roof - 5, 0, end);
    wall.addColorStop(0, '#e7fff1cf');
    wall.addColorStop(.55, '#a0e6dd9f');
    wall.addColorStop(.95, '#c8fff088');
    wall.addColorStop(1, '#c8fff000');
    ctx.strokeStyle = wall;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(F.left, end);
    ctx.lineTo(F.left, F.roof + 6);
    ctx.quadraticCurveTo(F.left, F.roof - 7, F.left + 13, F.roof - 7);
    ctx.lineTo(F.right - 13, F.roof - 7);
    ctx.quadraticCurveTo(F.right, F.roof - 7, F.right, F.roof + 6);
    ctx.lineTo(F.right, end);
    ctx.stroke();

    ctx.strokeStyle = '#f2ffe69e';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(F.left + 5, roof);
    ctx.lineTo(F.right - 5, roof);
    ctx.stroke();
    for (let col = 0; col < F.columns; col += 1) {
      const { x } = position(0, col);
      dot(ctx, x, roof, 2, '#fffde2');
    }

    const warning = game.pressure > 0 || game.misses === game.rules.misses - 1;
    ctx.strokeStyle = warning ? '#ffbf9ac4' : '#e5ffeb85';
    ctx.setLineDash([3, 6]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(F.left + 9, F.dangerY);
    ctx.lineTo(F.right - 9, F.dangerY);
    ctx.stroke();
    ctx.setLineDash([]);
    if (warning) {
      ctx.fillStyle = '#fff1d1';
      ctx.font = '750 9px system-ui';
      ctx.textAlign = 'right';
      ctx.fillText('DANGER LINE', F.right - 9, F.dangerY - 6);
    }
  }

  aimGuide(ctx, game) {
    if (!this.guide || this.guide.angle !== game.aim || this.guide.shots !== game.shots) {
      this.guide = { angle: game.aim, shots: game.shots, ...game.guide() };
    }
    const { segments, target } = this.guide;
    const fruit = FRUIT[game.current];
    let cursor = 29;
    for (const segment of segments) {
      for (; cursor < segment.length; cursor += 11) {
        const at = cursor / segment.length;
        const x = segment.x + (segment.endX - segment.x) * at;
        const y = segment.y + (segment.endY - segment.y) * at;
        dot(ctx, x, y, 3, '#204f57b0');
        dot(ctx, x, y, 2.1, fruit.ink);
      }
      if (segment.bank) sparkle(ctx, segment.endX, segment.endY, 8, '#e5ffeb');
      cursor -= segment.length;
    }
    if (target) {
      const { x, y } = position(target.row, target.col, game.pressure);
      ctx.globalAlpha = .56;
      this.fruit(ctx, game.current, x, y);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = fruit.ink;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, F.radius + 2, 0, TAU);
      ctx.stroke();
    }
  }

  launcher(ctx, game) {
    const { launchX: x, launchY: y } = F;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = '#184b4e80';
    ctx.beginPath();
    ctx.ellipse(0, 23, 45, 11, 0, 0, TAU);
    ctx.fill();
    ctx.rotate(game.aim);
    const base = ctx.createLinearGradient(0, -29, 0, 30);
    base.addColorStop(0, '#efffce');
    base.addColorStop(.35, '#85d2ae');
    base.addColorStop(1, '#296c65');
    ctx.fillStyle = base;
    ctx.beginPath();
    ctx.roundRect(-24, -27 + this.recoil * 5, 48, 53, 15);
    ctx.fill();
    dot(ctx, 0, 0, 22, '#1b4d4f');
    ctx.strokeStyle = '#ccf9d6b3';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, 22, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = '#f4ffd8';
    ctx.beginPath();
    ctx.moveTo(0, -36);
    ctx.lineTo(-5, -30);
    ctx.lineTo(5, -30);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    if (!game.flight && game.phase !== 'victory') this.fruit(ctx, game.current, x, y, 19);
  }

  drawEffects(ctx) {
    for (const effect of this.effects) {
      const { kind, x, y, color, life, duration } = effect;
      ctx.globalAlpha = Math.min(1, life / (duration * .55));
      if (kind === 'dot') {
        dot(ctx, x, y, effect.size * Math.sqrt(life / duration), color);
      } else if (kind === 'spark') {
        sparkle(ctx, x, y, effect.size * 1.8, color);
      } else if (kind === 'ring') {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(x, y, 7 + (1 - life / duration) * 24, 0, TAU);
        ctx.stroke();
      } else if (kind === 'drop') {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(effect.rotation);
        this.fruit(ctx, color, 0, 0);
        ctx.restore();
      } else {
        ctx.font = '900 ' + effect.size + 'px system-ui';
        ctx.textAlign = 'center';
        ctx.strokeStyle = '#215052';
        ctx.lineWidth = 3.5;
        ctx.lineJoin = 'round';
        ctx.strokeText(effect.text, x, y);
        ctx.fillStyle = color;
        ctx.fillText(effect.text, x, y);
      }
    }
    ctx.globalAlpha = 1;
  }

  render(game, dt) {
    if (!this.scale) return;
    if (game.phase !== 'paused') this.updateEffects(dt);
    const { ctx, dpr, scale, x, y } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const title = game.phase === 'title';
    this.backdrop(ctx, title);
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    if (title) {
      this.hero(ctx);
      return;
    }

    const precise = this.lessMotion.matches || game.aiming || Boolean(game.flight);
    if (precise) this.descent = 0;
    const shake = precise || game.phase === 'paused' ? 0 : this.shake;
    const pressure = game.pressure - this.descent;
    ctx.translate(Math.sin(this.time * 113) * shake, Math.cos(this.time * 138) * shake * .45);
    this.rails(ctx, game, pressure);
    for (const cell of game.board.values()) {
      const center = position(cell.row, cell.col, pressure);
      this.fruit(ctx, cell.color, center.x, center.y);
    }
    if (game.aiming) this.aimGuide(ctx, game);
    this.launcher(ctx, game);
    if (game.flight) this.fruit(ctx, game.flight.color, game.flight.x, game.flight.y);
    this.drawEffects(ctx);
  }
}
