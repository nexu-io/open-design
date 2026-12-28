import { DIRECTIONS, LOT, VIEW } from './config.js';
import { box, chevron, label, line } from './draw.js';

const PLAZA = { x: 106, y: 157, width: 238, height: 486 };

function paintApron(ctx, cell, size) {
  const { x, y, size: width } = LOT;
  for (let i = 0; i < size; i++) {
    const lane = x + (i + .5) * cell;
    for (const [edge, sign] of [[y, -1], [y + width, 1]]) {
      line(ctx, lane, edge + sign * 18, lane, edge + sign * 28, '#fff9eb55', 1);
      line(ctx, lane, edge + sign * 35, lane, edge + sign * 41, '#fff9eb45', 1);
    }
  }

  box(ctx, 203, 187, 44, 44, 10, '#5d65712c');
  ctx.beginPath();
  ctx.roundRect(203, 187, 44, 44, 10);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#fff9eba2';
  ctx.stroke();
  label(ctx, 'P', 225, 210, 32, '#fff9ead6', 850);

  label(ctx, 'KEEP CLEAR', 225, 583, 12, '#fff9ead5', 850);
  line(ctx, 163, 570, 287, 570, '#fff9eb87', 1.2);
  line(ctx, 163, 596, 287, 596, '#fff9eb87', 1.2);
}

function gate(ctx, x, y, angle, cell, index) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const half = cell * .48;
  const side = index % 2 === 0 ? -1 : 1;
  const post = side * (half - 3.5);
  box(ctx, post - 3, -4, 7.5, 11, 2, '#17242a45');
  box(ctx, post - 3.5, -6, 7, 8, 1.7, '#253546');
  box(ctx, post - 2, -7.5, 4, 5, 1.15, '#f6bb38');
  box(ctx, post - 1, -7, 2, 2, 1, '#fff5b0');
  // A raised striped arm is parked beside the lane opening.
  box(ctx, post - 1, -11, 3, 8, 1, '#fff6dc');
  line(ctx, post - .8, -9.9, post + 1.8, -8.4, '#da7754', 1);
  line(ctx, post - .8, -6.9, post + 1.8, -5.4, '#da7754', 1);
  chevron(ctx, 0, -3, 6, '#fae8a5');
  ctx.restore();
}

export function drawPlaza(ctx, backdrop, size) {
  const { x, y, size: width } = LOT;
  const cell = width / size;
  if (backdrop.complete && backdrop.naturalWidth) {
    ctx.drawImage(backdrop, 0, 0, VIEW.width, VIEW.height);
  } else {
    box(ctx, 0, 0, VIEW.width, VIEW.height, 0, '#80a46c');
    box(ctx, 39, 91, 374, 621, 28, '#5a6069');
    box(ctx, PLAZA.x, PLAZA.y, PLAZA.width, PLAZA.height, 9, '#b7b4b3');
  }

  paintApron(ctx, cell, size);
  const asphalt = ctx.createLinearGradient(x, y, x + width, y + width);
  asphalt.addColorStop(0, '#686d76');
  asphalt.addColorStop(1, '#474e5a');
  box(ctx, x - 3, y - 3, width + 7, width + 9, 9, '#202d3c52');
  box(ctx, x - 2, y - 2, width + 4, width + 4, 7, '#e1ddd1');
  box(ctx, x, y, width, width, 5, asphalt);

  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const px = x + col * cell;
      const py = y + row * cell;
      const tick = cell * .18;
      if ((row + col) % 2) box(ctx, px + 2, py + 2, cell - 4, cell - 4, 2, '#ffffff09');
      line(ctx, px + 2, py + 2, px + 2 + tick, py + 2, '#fff9ece5', 1.2);
      line(ctx, px + 2, py + 2, px + 2, py + 2 + tick, '#fff9ece5', 1.2);
      line(ctx, px + cell - 2, py + cell - 2, px + cell - 2 - tick, py + cell - 2, '#fff9ecb3', 1.1);
      line(ctx, px + cell - 2, py + cell - 2, px + cell - 2, py + cell - 2 - tick, '#fff9ecb3', 1.1);
    }
  }

  const edge = width / 2;
  for (const { x: dx, y: dy, angle } of DIRECTIONS) {
    ctx.save();
    ctx.translate(x + edge + dx * edge, y + edge + dy * edge);
    ctx.rotate(angle);
    for (let i = 0; i <= size; i++) {
      const at = i * cell - edge;
      box(ctx, at - 4, -1, 8, 4.5, 1.1, '#2632406e');
      box(ctx, at - 4, -2, 8, 3.2, 1, '#ffd454');
      line(ctx, at - 2.4, -1.5, at - .45, .65, '#714e38', 1);
      line(ctx, at + 1, -1.5, at + 2.8, .65, '#714e38', 1);
      if (i < size) gate(ctx, at + cell / 2, -3, 0, cell, i);
    }
    ctx.restore();
  }
}
