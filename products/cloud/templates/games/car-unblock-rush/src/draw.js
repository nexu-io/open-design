export const clamp = value => Math.max(0, Math.min(1, value));
export const lerp = (from, to, amount) => from + (to - from) * amount;

export function box(ctx, x, y, w, h, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

export function line(ctx, x, y, toX, toY, ink, width) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(toX, toY);
  ctx.strokeStyle = ink;
  ctx.lineWidth = width;
  ctx.stroke();
}

export function label(ctx, text, x, y, size, ink, weight = 800) {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = ink;
  ctx.fillText(text, x, y);
}

export function chevron(ctx, x, y, size, ink) {
  ctx.beginPath();
  ctx.moveTo(x - size / 2, y + size / 4);
  ctx.lineTo(x, y - size / 4);
  ctx.lineTo(x + size / 2, y + size / 4);
  ctx.strokeStyle = ink;
  ctx.lineWidth = Math.max(1.25, size * .21);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.stroke();
}
