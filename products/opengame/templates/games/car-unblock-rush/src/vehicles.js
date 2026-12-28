import { DIRECTIONS, LOT, VEHICLES } from './config.js';
import { box, chevron, line } from './draw.js';

export function carPose(car, size) {
  const cell = LOT.size / size;
  const { x, y, angle } = DIRECTIONS[car.direction];
  const center = (car.length - 1) / 2;
  return {
    x: LOT.x + (car.x + .5 - x * center) * cell,
    y: LOT.y + (car.y + .5 - y * center) * cell,
    angle,
    cell,
  };
}

function glass(ctx, half, y, depth, reverse) {
  ctx.save();
  ctx.translate(0, y);
  if (reverse) ctx.rotate(Math.PI);
  ctx.beginPath();
  ctx.moveTo(-half, depth * .23);
  ctx.quadraticCurveTo(-half * .92, -depth * .32, 0, -depth * .38);
  ctx.quadraticCurveTo(half * .92, -depth * .32, half, depth * .23);
  ctx.quadraticCurveTo(half * .84, depth * .64, half * .66, depth * .68);
  ctx.quadraticCurveTo(0, depth * .44, -half * .66, depth * .68);
  ctx.quadraticCurveTo(-half * .84, depth * .64, -half, depth * .23);
  ctx.closePath();
  const tint = ctx.createLinearGradient(-half, 0, half, depth * .55);
  tint.addColorStop(0, '#8cd0df');
  tint.addColorStop(.39, '#456f87');
  tint.addColorStop(1, '#192e44');
  ctx.fillStyle = tint;
  ctx.fill();
  ctx.strokeStyle = '#20384b';
  ctx.lineWidth = .9;
  ctx.stroke();
  ctx.clip();
  line(ctx, -half * .59, depth * .64, -half * .06, -depth * .38, '#ebffff8c', depth * .16);
  line(ctx, -half * .25, depth * .64, half * .29, -depth * .38, '#e6fcff52', depth * .09);
  ctx.restore();
}

function livery(ctx, kind, w, h, cell, paint) {
  if (kind === 'bus') {
    for (const sign of [-1, 1]) {
      for (let row = 0; row < 5; row++) {
        box(ctx, sign * w * .36 - w * .055, (row - 2.5) * h * .116, w * .11, h * .086, 1.2, '#193951');
      }
    }
    for (const y of [-h * .24, h * .18]) {
      box(ctx, -w * .24, y, w * .48, h * .075, 1.7, '#e3f3ef');
    }
  } else if (kind === 'van') {
    box(ctx, -w * .37, -h * .22, w * .74, h * .54, w * .12, '#e6fae8');
    box(ctx, -w * .31, -h * .185, w * .62, h * .47, w * .085, paint[0]);
    line(ctx, -w * .23, h * .21, w * .23, h * .21, '#459d85', 1.3);
  } else if (kind === 'police') {
    box(ctx, -w * .42, -h * .115, w * .84, h * .26, 2, '#f3f9fa');
    box(ctx, -w * .34, -h * .15, w * .68, cell * .095, 2, '#202f4a');
    box(ctx, -w * .32, -h * .15, w * .29, cell * .073, 1, '#ff6577');
    box(ctx, w * .03, -h * .15, w * .29, cell * .073, 1, '#60d5ff');
  } else if (kind === 'taxi') {
    box(ctx, -w * .24, -h * .14, w * .48, cell * .095, 2, '#fff7cd');
    for (const sign of [-1, 1]) {
      for (let row = 0; row < 4; row++) {
        box(ctx, sign * w * .38 - w * .04, (row - 1.6) * cell * .077, w * .08, cell * .055, .5, '#784818');
      }
    }
  } else {
    const racing = kind === 'sport';
    for (const sign of [-1, 1]) {
      const x = sign * w * (racing ? .12 : .25);
      line(ctx, x, -h * .45, x, -h * .315, racing ? '#ffeaffbd' : '#ffc498', w * .065);
      line(ctx, x, h * .33, x, h * .425, racing ? '#ffeaffbd' : '#ffc498', w * .065);
    }
  }
}

export function drawCar(ctx, car, pose, { highlight = 0, flash = 0, brake = 0, squash = 0 } = {}) {
  const { x, y, angle, cell } = pose;
  const { paint, width, round } = VEHICLES[car.kind];
  const w = cell * width;
  const h = cell * (car.length - .19);
  const r = w * round;
  const front = -h / 2;
  const rear = h / 2;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  // Keep the shadow in the sunlight's direction as the body turns.
  ctx.save();
  ctx.rotate(-angle);
  ctx.translate(3.3, 5);
  ctx.rotate(angle);
  ctx.shadowColor = '#1a2b3870';
  ctx.shadowBlur = 5;
  box(ctx, -w / 2, front, w, h, r, '#18293559');
  ctx.restore();
  ctx.scale(1 + squash * .9, 1 - squash);

  if (highlight) {
    ctx.shadowColor = '#ffca36';
    ctx.shadowBlur = 5 + highlight * 7;
    ctx.beginPath();
    ctx.roundRect(-w / 2 - 3, front - 3, w + 6, h + 6, r + 3);
    ctx.strokeStyle = '#ffdb5c';
    ctx.lineWidth = 2 + highlight;
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  for (const axle of [front + cell * .30, rear - cell * .46]) {
    box(ctx, -w * .55, axle, w * 1.10, cell * .27, 2, '#24303b');
  }
  const body = ctx.createLinearGradient(-w / 2, -h * .19, w / 2, h * .37);
  body.addColorStop(0, paint[0]);
  body.addColorStop(.40, paint[1]);
  body.addColorStop(.74, paint[1]);
  body.addColorStop(1, paint[2]);
  box(ctx, -w / 2, front, w, h, r, body);
  box(ctx, -w * .425, front + h * .065, w * .085, h * .77, 2, '#fff9ef55');
  box(ctx, w * .38, front + h * .095, w * .055, h * .77, 2, '#18263632');

  const long = car.length === 3;
  const windshield = front + cell * (long ? .39 : .47);
  glass(ctx, w * .405, windshield, cell * .30, false);
  if (car.kind !== 'van') glass(ctx, w * .36, rear - cell * .40, cell * .22, true);
  for (const side of [-1, 1]) {
    const mirrorX = side * w * .52 - w * .077;
    box(ctx, mirrorX, windshield + cell * .13, w * .154, cell * .10, 2, paint[2]);
    box(ctx, mirrorX + 1, windshield + cell * .144, w * .11, cell * .047, 1, paint[0]);
  }
  livery(ctx, car.kind, w, h, cell, paint);

  const arrowY = long ? 0 : h * .055;
  box(ctx, -w * .26, arrowY - cell * .135, w * .52, cell * .27, cell * .09, '#182d42');
  chevron(ctx, 0, arrowY, w * .32, '#fffaf0');
  for (const sign of [-1, 1]) {
    const lampX = sign * w * .306 - w * .105;
    ctx.shadowColor = '#fff9b5';
    ctx.shadowBlur = flash ? 4 + flash * 11 : 2;
    box(ctx, lampX, front + cell * .075, w * .21, cell * .075, 1.6, '#fffae1');
    ctx.shadowColor = '#ff435d';
    ctx.shadowBlur = brake ? 5 + 7 * brake : 2;
    box(ctx, lampX, rear - cell * .141, w * .21, cell * .069, 1.4, brake ? '#ff6b75' : '#dc4257');
  }
  ctx.restore();
}
