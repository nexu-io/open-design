import { PALETTE } from './config.js';

export const TAU = Math.PI * 2;
export const clamp = value => Math.max(0, Math.min(1, value));

export function createPaint(ctx) {
  function box(x, y, w, h, radius, fill, stroke, line = 1) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = line; ctx.stroke(); }
  }

  function path(points, color, width = 1, fill = null) {
    ctx.beginPath();
    points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    if (fill) { ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); }
    if (color) { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); }
  }

  function oval(x, y, rx, ry, fill) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function gradient(y, height, top, bottom) {
    const paint = ctx.createLinearGradient(0, y, 0, y + height);
    paint.addColorStop(0, top);
    paint.addColorStop(1, bottom);
    return paint;
  }

  function glow(x, y, radius, color, strength = 1) {
    ctx.save();
    ctx.globalAlpha *= strength;
    const paint = ctx.createRadialGradient(x, y, 0, x, y, radius);
    paint.addColorStop(0, color);
    paint.addColorStop(1, 'transparent');
    oval(x, y, radius, radius, paint);
    ctx.restore();
  }

  function text(value, x, y, size, color = PALETTE.cream, weight = 700, align = 'left', serif = false, outline = false) {
    ctx.font = `${weight} ${size}px ${serif ? 'Georgia, serif' : 'system-ui, sans-serif'}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    if (outline) { ctx.lineWidth = 3; ctx.strokeStyle = '#241511'; ctx.strokeText(value, x, y); }
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  }

  function coin(x, y, radius = 6) {
    oval(x, y + 1, radius, radius, '#7e4224');
    oval(x, y, radius, radius, '#edab4e');
    oval(x, y, radius - 1.5, radius - 1.5, '#ffce76');
    path([[x, y - radius + 2], [x, y + radius - 2]], '#b77b37');
  }

  function star(x, y, size, color, angle = 0) {
    const points = Array.from({ length: 8 }, (_, index) => {
      const a = angle + index * TAU / 8;
      const radius = index % 2 ? size * 0.22 : size;
      return [x + Math.cos(a) * radius, y + Math.sin(a) * radius];
    });
    path(points, null, 0, color);
  }

  return { ctx, box, path, oval, gradient, glow, text, coin, star };
}
