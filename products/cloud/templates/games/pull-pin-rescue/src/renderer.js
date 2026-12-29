import { PALETTE as C, PIECES, TIMING, VIEW } from './config.js';
import { basinX, holdY } from './game.js';

const { width, height, columns, shelves, basin } = VIEW;
const TAU = Math.PI * 2;

export function pinHandle(pin) {
  return { x: columns[pin.column] + 36, y: shelves[pin.row] };
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.backdrop = document.createElement('canvas');
    this.backdrop.width = width * 2;
    this.backdrop.height = height * 2;
    this.effects = [];
    this.words = [];
    this.shake = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.image = new Image();
    this.image.onload = () => this.paintBackdrop();
    this.image.src = './assets/bg.jpg';
    this.paintBackdrop();
  }

  resize() {
    const { width: w, height: h } = this.canvas.getBoundingClientRect();
    const density = Math.min(devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.max(1, Math.round(w * density));
    this.canvas.height = Math.max(1, Math.round(h * density));
  }

  reset() {
    this.effects.length = 0;
    this.words.length = 0;
    this.shake = 0;
  }

  paintBackdrop() {
    const g = this.backdrop.getContext('2d');
    g.setTransform(2, 0, 0, 2, 0, 0);
    box(g, 0, 0, width, height, 0, vertical(g, 0, height, ['#1d2939', '#293a47', '#111925']));
    if (this.image.naturalWidth) {
      const scale = Math.max(width / this.image.naturalWidth, height / this.image.naturalHeight);
      const w = this.image.naturalWidth * scale;
      const h = this.image.naturalHeight * scale;
      g.drawImage(this.image, (width - w) / 2, (height - h) / 2, w, h);
      box(g, 0, 0, width, height, 0, vertical(g, 0, height, ['#111d2af2', '#20313acb', '#101a27ed']));
    }
    glow(g, 196, 342, 305, '#74b0bb20');
    glow(g, 181, 132, 195, '#e5a7672f');
    g.strokeStyle = '#d7c19b26';
    g.lineWidth = 1;
    g.strokeRect(13.5, 14.5, 363, 691);
    for (const x of [20, 370]) {
      for (const y of [21, 699]) jewel(g, x, y, 3, '#c9a875');
    }
    for (let index = 0; index < 36; index += 1) {
      const x = 19 + (index * 137.5) % 352;
      const y = 41 + (index * 61.8) % 650;
      dot(g, x, y, index % 7 ? .6 : 1.2, '#f9daa74d');
    }

    g.save();
    g.shadowColor = '#040910df';
    g.shadowBlur = 25;
    g.shadowOffsetY = 12;
    shape(g, [[27, 194], [44, 168], [346, 168], [363, 194], [363, 614], [346, 635], [44, 635], [27, 614]], '#172735');
    g.restore();
    shape(g, [[27, 194], [44, 168], [346, 168], [363, 194], [363, 614], [346, 635], [44, 635], [27, 614]],
      vertical(g, 168, 635, ['#7a7565', '#354858', '#273849', '#182631']), '#d7b77488');
    box(g, 37, 186, 316, 433, 11, '#0b1723', '#9b8a66a0');

    for (const x of columns) {
      box(g, x - 48, 190, 96, 330, 5, vertical(g, 190, 520, ['#263c4b', '#172a39', '#0f202e']), '#090f17');
      g.save();
      g.beginPath();
      g.rect(x - 46, 191, 92, 327);
      g.clip();
      for (let y = 205; y < 526; y += 29) {
        line(g, x - 48, y, x + 48, y, '#91a0a41d');
        line(g, x + (y % 2 ? -12 : 24), y, x + (y % 2 ? -12 : 24), y + 29, '#91a0a418');
      }
      glow(g, x, 218, 82, '#739fa426');
      g.restore();
      for (const y of shelves) line(g, x - 45, y + 10, x + 45, y + 10, '#90a4ad18');
    }
    box(g, 38, 522, 314, 94, 9, vertical(g, 522, 616, ['#101e2b', '#183242', '#243f49']), '#243d46');
    line(g, 50, 610, 340, 610, '#557479');
    line(g, 48, 618, 342, 618, '#b6a47680', 2);
    for (const x of [37, 142, 248, 353]) {
      box(g, x - 4, 188, 8, 335, 3, vertical(g, 190, 523, ['#65717a', '#344958', '#1a2e3d']), '#172630');
      for (const y of [203, 303, 408, 512]) dot(g, x, y, 1.8, '#d2b28a');
    }
    for (const x of [46, 344]) {
      for (const y of [181, 625]) {
        dot(g, x, y, 4, '#172431');
        dot(g, x, y - 1, 2, '#b4956b');
      }
    }
    shape(g, [[156, 170], [168, 155], [222, 155], [234, 170], [222, 186], [168, 186]],
      vertical(g, 154, 186, ['#625946', '#233341']), '#bca06b');
    jewel(g, 195, 170, 10, '#754225', '#ffcf77');
    jewel(g, 195, 168, 5.5, '#ffdd8e', '#fff2bb');
    line(g, 165, 170, 179, 170, '#e9bc735f');
    line(g, 211, 170, 225, 170, '#e9bc735f');
    this.drawExit(g);
  }

  drawExit(g) {
    g.save();
    g.translate(259, 611);
    glow(g, 0, -27, 63, '#50eac844');
    g.beginPath();
    g.moveTo(-22, 0);
    g.lineTo(-22, -31);
    g.arc(0, -31, 22, Math.PI, 0);
    g.lineTo(22, 0);
    g.closePath();
    g.fillStyle = vertical(g, -54, 0, ['#112a30', '#205449', '#439283']);
    g.fill();
    g.strokeStyle = '#83bd9f9a';
    g.lineWidth = 2;
    g.stroke();
    g.beginPath();
    g.moveTo(-14, 0);
    g.lineTo(-14, -31);
    g.arc(0, -31, 14, Math.PI, 0);
    g.lineTo(14, 0);
    g.strokeStyle = '#6abfa78a';
    g.stroke();
    shape(g, [[-7, -15], [0, -23], [7, -15], [3, -15], [3, -8], [-3, -8], [-3, -15]], '#a5e9ce');
    g.restore();

    box(g, 105, 602, 63, 9, 3, '#564737', '#c5a472');
    line(g, 110, 603, 163, 603, '#e8bb6d80');
    jewel(g, 136, 606, 3, '#efc47f');
  }

  burst(event) {
    const color = C[event.color];
    if (event.label) this.words.push({ ...event, color, age: 0 });
    if (!this.reduced.matches) this.shake = Math.max(this.shake, event.strength > 1 ? event.strength * 2.5 : 0);
    const count = this.reduced.matches ? 5 : event.label ? 23 : 8;
    for (let index = 0; index < count; index += 1) {
      const direction = Math.random() * TAU;
      const speed = (20 + Math.random() * 95) * event.strength;
      this.effects.push({
        x: event.x, y: event.y, dx: Math.cos(direction) * speed,
        dy: Math.sin(direction) * speed - 24, life: .32 + Math.random() * .48,
        size: 1 + Math.random() * 2.8, age: 0, color, diamond: index % 3 === 0,
      });
    }
  }

  draw(game, time, dt, focus) {
    const g = this.ctx;
    if (this.reduced.matches) time = 0;
    g.setTransform(this.canvas.width / width, 0, 0, this.canvas.height / height, 0, 0);
    g.drawImage(this.backdrop, 0, 0, width, height);
    g.save();
    this.shake *= Math.exp(-14 * dt);
    g.translate(Math.sin(time * 125) * this.shake, Math.cos(time * 101) * this.shake * .55);
    for (const pin of game.pins) {
      this.drawPin(g, pin, game.elapsed, focus === pin.id);
      this.drawStack(g, pin.pieces, columns[pin.column], holdY(pin.row), time);
    }
    for (const [index, piece] of game.basin.entries()) {
      const x = basinX(piece.type, piece.origin);
      const y = piece.type === 'G' ? basin + 2 - game.basin.slice(0, index).filter((item) => item.type === 'G' && basinX(item.type, item.origin) === x).length * 14 : basin;
      drawPiece(g, piece.type, x, y, time, piece.origin);
    }
    if (game.fall) {
      const { pieces, x, fromY, toY, target } = game.fall;
      const p = game.fallProgress();
      const y = fromY + (toY - fromY) * p ** 2;
      if (p > 0 && !this.reduced.matches) {
        for (let index = 1; index < 4; index += 1) dot(g, x, y - index * (5 + p * 5), 3 - index * .6, C[PIECES[pieces[0].type].color] + '68');
      }
      for (const [index, piece] of pieces.entries()) {
        const end = target ? x : basinX(piece.type, piece.origin);
        drawPiece(g, piece.type, x + (end - x) * p ** 3 + (index - (pieces.length - 1) / 2) * 20 * (1 - p ** 3),
          y, time, piece.origin);
      }
    }
    this.drawEffects(g, dt);
    g.restore();
  }

  drawStack(g, pieces, x, y, time) {
    for (const [index, piece] of pieces.entries()) {
      drawPiece(g, piece.type, x + (index - (pieces.length - 1) / 2) * 25, y, time, piece.origin);
    }
  }

  drawPin(g, pin, elapsed, focused) {
    const { x, y } = pinHandle(pin);
    const p = pin.open ? Math.max(0, (elapsed - pin.openedAt) / (TIMING.pull + .075)) : 0;
    if (p >= 1) return;
    g.save();
    if (pin.open) {
      g.translate(83 * (1 - (1 - p) ** 2), -3 * p);
      g.globalAlpha = 1 - p;
    }
    if (focused) {
      glow(g, x, y, 32, '#ffdb7b8e');
      dot(g, x, y, 15, '#ffe2a165');
    }
    g.shadowColor = '#03090cc7';
    g.shadowBlur = 5;
    g.shadowOffsetY = 3;
    box(g, x - 80, y - 4, 81, 8, 4, vertical(g, y - 4, y + 4, ['#fff0a4', '#f6c46b', '#ab632e']), '#663d24');
    dot(g, x, y, 10.2, vertical(g, y - 11, y + 11, ['#fff1b0', '#e9ac50', '#935222']));
    g.shadowBlur = 0;
    g.shadowOffsetY = 0;
    dot(g, x, y, 5.8, '#283341');
    g.beginPath();
    g.arc(x, y, 8, 3.55, 5.8);
    g.strokeStyle = '#ffefb7';
    g.lineWidth = 1.4;
    g.stroke();
    line(g, x - 73, y - 2, x - 15, y - 2, '#fff0b599');
    g.restore();
  }

  drawEffects(g, dt) {
    for (const part of this.effects) {
      part.age += dt;
      part.x += part.dx * dt;
      part.y += part.dy * dt;
      part.dy += 170 * dt;
      g.globalAlpha = Math.max(0, 1 - part.age / part.life);
      if (part.diamond) jewel(g, part.x, part.y, part.size, part.color);
      else dot(g, part.x, part.y, part.size, part.color);
    }
    this.effects = this.effects.filter((part) => part.age < part.life);
    g.textAlign = 'center';
    g.font = '800 11px system-ui, sans-serif';
    for (const word of this.words) {
      word.age += dt;
      g.globalAlpha = Math.max(0, Math.min(1, (1.15 - word.age) * 4));
      g.fillStyle = word.color;
      g.strokeStyle = '#0b1622';
      g.lineWidth = 4;
      const half = g.measureText(word.label).width / 2 + 10;
      const x = Math.max(half, Math.min(width - half, word.x));
      const y = word.y - 20 - (this.reduced.matches ? 0 : word.age * 32);
      g.strokeText(word.label, x, y);
      g.fillText(word.label, x, y);
    }
    this.words = this.words.filter((word) => word.age < 1.15);
    g.globalAlpha = 1;
  }
}

function drawPiece(g, type, x, y, time, seed) {
  const pulse = Math.sin(time * 3 + seed * 1.6);
  const color = C[PIECES[type].color];
  g.save();
  g.translate(x, y);
  oval(g, 0, 17, 22, 5, '#03081096');
  glow(g, 0, -2, 36 + pulse * 2, color + '42');
  g.translate(0, pulse * (type === 'H' || type === 'T' ? .6 : 1.7));
  switch (type) {
    case 'W': {
      droplet(g, -12, 4, .52);
      droplet(g, 0, -3, 1);
      droplet(g, 13, 6, .48);
      dot(g, 13, -14 + pulse * 3, 2.3, '#adf7ff');
      break;
    }
    case 'F': {
      flame(g, -12, 8, .5, pulse);
      flame(g, 11, 8, .59, -pulse);
      flame(g, 0, 7, 1, pulse);
      for (let i = 0; i < 3; i += 1) {
        const lift = (time * (15 + i * 5) + i * 13 + seed * 7) % 36;
        dot(g, -13 + i * 11 + Math.sin(lift * .2) * 3, 6 - lift, 1 + i * .25, '#ffc375');
      }
      break;
    }
    case 'M': {
      shape(g, [[-18, -4], [-19, -19], [-8, -12], [8, -12], [19, -19], [18, -4]], '#804eb5', '#d4adf0');
      oval(g, 0, 3, 20, 15, vertical(g, -13, 19, ['#d4b4ff', '#965ad3', '#542a88']), '#41216a');
      oval(g, -6, -7, 9, 3, '#efd5ff9e');
      oval(g, -8, 1, 4.5, 4.2, '#251338');
      oval(g, 8, 1, 4.5, 4.2, '#251338');
      dot(g, -7, 0, 2, '#e9ff9b');
      dot(g, 7, 0, 2, '#e9ff9b');
      box(g, -7, 7, 14, 4, 2, '#381950');
      shape(g, [[-6, 7], [-2, 7], [-4, 11], [3, 7], [7, 7], [5, 11]], '#fff0ed');
      break;
    }
    case 'T': {
      box(g, -20, 8, 40, 9, 3, vertical(g, 8, 17, ['#e6ad63', '#765327']), '#4e361e');
      shape(g, [[-19, 9], [-14, -10], [-8, 4], [0, -15], [8, 4], [14, -10], [19, 9]],
        vertical(g, -15, 9, ['#d9ffdd', '#7fbb9f', '#3d7b6d']), '#203f3e');
      for (const xx of [-14, 0, 14]) dot(g, xx, 12, 1.8, '#f6cf84');
      break;
    }
    case 'G': {
      box(g, -19, -1, 38, 17, 3, vertical(g, -1, 16, ['#c87e35', '#724322']), '#4b2b19');
      shape(g, [[-20, 0], [-17, -9], [-10, -13], [12, -13], [18, -8], [20, 0]],
        vertical(g, -14, 1, ['#ffd989', '#e89742', '#a35723']), '#663a21');
      for (const xx of [-11, 8]) box(g, xx, -11, 4, 25, 1, '#ffd075', '#a36228');
      box(g, -5, -2, 10, 9, 2, '#ffdd89', '#8a5926');
      dot(g, 0, 2, 1.5, '#654321');
      line(g, -9, -10, 10, -10, '#fff4ad');
      star(g, 17, -11, 3.2 + (pulse + 1) * 1.5, '#fff3bf');
      break;
    }
    case 'H': {
      oval(g, -9, -6, 11, 15, '#742d25');
      oval(g, 7, -5, 12, 14, '#b74f32');
      box(g, -10, 10, 8, 10, 3, '#623c31');
      box(g, 3, 10, 8, 10, 3, '#623c31');
      shape(g, [[-8, -2], [9, -2], [16, 11], [11, 15], [-12, 15], [-16, 10]],
        vertical(g, -3, 15, ['#b4f4c5', '#51b891', '#237963']), '#255649');
      shape(g, [[-10, -1], [6, 0], [12, 6], [4, 6], [-3, 4], [-9, 8], [-13, 6]], '#e5b75e');
      oval(g, 0, -11, 11, 12, vertical(g, -21, -1, ['#ffe6af', '#eda370']), '#994f32');
      shape(g, [[-13, -8], [-13, -16], [-8, -23], [2, -25], [11, -21], [13, -14], [8, -16], [3, -19], [-3, -14]],
        vertical(g, -25, -7, ['#ea8151', '#9c382b']), '#662e2c');
      line(g, -7, -20, 1, -22, '#ffbe79', 1.4);
      box(g, 9, -19, 4, 5, 1, '#ffd882');
      const eye = Math.sin(time * 1.8 + seed) > .985 ? .5 : 1.8;
      oval(g, -4, -10, 1.25, eye, '#382629');
      oval(g, 5, -10, 1.25, eye, '#382629');
      dot(g, -7, -6, 1.3, '#db7765');
      dot(g, 8, -6, 1.3, '#db7765');
      line(g, -1, -4, 2, -4, '#a85047');
      break;
    }
  }
  g.restore();
}

function droplet(g, x, y, scale) {
  g.save();
  g.translate(x, y);
  g.scale(scale, scale);
  g.beginPath();
  g.moveTo(0, -20);
  g.bezierCurveTo(4, -12, 14, -4, 14, 4);
  g.bezierCurveTo(14, 20, -14, 20, -14, 4);
  g.bezierCurveTo(-14, -4, -4, -12, 0, -20);
  g.fillStyle = vertical(g, -20, 16, ['#d5faff', '#59d4ed', '#1775aa']);
  g.fill();
  g.strokeStyle = '#b9f8ffb0';
  g.stroke();
  oval(g, -5, 0, 2.8, 6, '#f5ffffbb', .34);
  g.restore();
}

function flame(g, x, y, scale, pulse) {
  g.save();
  g.translate(x, y);
  g.scale(scale, scale);
  g.beginPath();
  g.moveTo(-14, 0);
  g.bezierCurveTo(-18, -8, -7, -12, -9, -22);
  g.quadraticCurveTo(-2, -19, -2, -13);
  g.quadraticCurveTo(7, -24, 3 + pulse * 3, -32);
  g.bezierCurveTo(14, -25, 19, -6, 14, 3);
  g.bezierCurveTo(10, 14, -12, 13, -14, 0);
  g.fillStyle = vertical(g, -30, 11, ['#fff3a9', '#ffab53', '#e54734']);
  g.fill();
  g.beginPath();
  g.moveTo(-7, 2);
  g.quadraticCurveTo(-7, -3, 3, -19);
  g.quadraticCurveTo(3, -9, 8, -4);
  g.quadraticCurveTo(13, 9, 1, 9);
  g.quadraticCurveTo(-7, 9, -7, 2);
  g.fillStyle = vertical(g, -19, 9, ['#fffad0', '#ffd671']);
  g.fill();
  g.restore();
}

function vertical(g, y, bottom, colors) {
  const gradient = g.createLinearGradient(0, y, 0, bottom);
  colors.forEach((color, index) => gradient.addColorStop(index / (colors.length - 1), color));
  return gradient;
}

function glow(g, x, y, radius, color) {
  const light = g.createRadialGradient(x, y, 0, x, y, radius);
  light.addColorStop(0, color);
  light.addColorStop(1, '#00000000');
  dot(g, x, y, radius, light);
}

function box(g, x, y, w, h, radius, fill, stroke) {
  g.beginPath();
  g.roundRect(x, y, w, h, radius);
  g.fillStyle = fill;
  g.fill();
  if (stroke) {
    g.strokeStyle = stroke;
    g.lineWidth = 1;
    g.stroke();
  }
}

function shape(g, points, fill, stroke) {
  g.beginPath();
  for (const [index, [x, y]] of points.entries()) {
    if (index) g.lineTo(x, y);
    else g.moveTo(x, y);
  }
  g.closePath();
  g.fillStyle = fill;
  g.fill();
  if (stroke) {
    g.strokeStyle = stroke;
    g.lineWidth = 1;
    g.stroke();
  }
}

function jewel(g, x, y, radius, fill, stroke) {
  shape(g, [[x, y - radius], [x + radius, y], [x, y + radius], [x - radius, y]], fill, stroke);
}

function star(g, x, y, radius, fill) {
  shape(g, [[x, y - radius], [x + 1, y - 1], [x + radius, y], [x + 1, y + 1], [x, y + radius],
    [x - 1, y + 1], [x - radius, y], [x - 1, y - 1]], fill);
}

function dot(g, x, y, radius, fill) {
  oval(g, x, y, radius, radius, fill);
}

function oval(g, x, y, rx, ry, fill, rotation = 0) {
  g.beginPath();
  g.ellipse(x, y, rx, ry, rotation, 0, TAU);
  g.fillStyle = fill;
  g.fill();
}

function line(g, x, y, toX, toY, stroke, size = 1) {
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(toX, toY);
  g.strokeStyle = stroke;
  g.lineWidth = size;
  g.stroke();
}
