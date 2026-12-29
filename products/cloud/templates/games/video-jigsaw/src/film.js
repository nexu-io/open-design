import { FILM_WIDTH as W, FILM_HEIGHT as H, LOOP_SECONDS } from './config.js';

const TAU = Math.PI * 2;
const glow = (rgb, alpha) => 'rgba(' + rgb.join(',') + ',' + alpha + ')';

export function paintFilm(ctx, seconds, reel, variant = 0) {
  const t = seconds / LOOP_SECONDS * TAU;
  const water = ctx.createLinearGradient(0, 0, W * .74, H);
  water.addColorStop(0, reel.mid);
  water.addColorStop(.55, reel.dark);
  water.addColorStop(1, '#050815');
  ctx.fillStyle = water;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < 9; i++) {
    const x = i * 75 - 40 + Math.sin(t + i) * 22;
    const beam = ctx.createLinearGradient(x, 0, x + 165, H);
    beam.addColorStop(0, glow(reel.ink, .11));
    beam.addColorStop(1, glow(reel.ink, 0));
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(x - 23, 0);
    ctx.lineTo(x + 16, 0);
    ctx.lineTo(x + 236, H);
    ctx.lineTo(x + 140, H);
    ctx.fill();
  }
  for (let i = 0; i < 125; i++) {
    const x = (i * 173.61 % W) + Math.sin(t * (i % 3 + 1) + i) * (2 + i % 9);
    const y = (i * 71.81 % H) + Math.cos(t + i * .7) * 12;
    ctx.fillStyle = glow(i % 5 ? reel.ink : reel.accent, .13 + i % 6 * .085);
    ctx.beginPath();
    ctx.arc(x, y, .65 + i % 5 * .31, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  const figures = [
    [107, 255, .39, -.36], [534, 144, .53, .32], [477, 344, .33, .21],
    [154, 103, .45, -.27], [345, 223, 1.25, .17], [50, 384, .53, -.53],
  ];
  figures.forEach(([x, y, scale, tilt], i) => {
    const flip = variant === 1 ? -1 : 1;
    const drift = i + variant * 1.7;
    jelly(ctx, reel, flip === -1 ? W - x : x, y + 13 * Math.sin(variant + i), scale, tilt * flip, t, drift);
  });
}

function jelly(ctx, reel, x, y, scale, tilt, t, drift) {
  const pulse = Math.sin(t * 2 + drift) * .07;
  const rgb = drift % 3 === 0 || Math.round(drift) % 4 === 1 ? reel.accent : reel.ink;
  ctx.save();
  ctx.translate(x + Math.cos(t + drift) * (37 - scale * 8), y + Math.sin(t + drift) * 29);
  ctx.rotate(tilt + Math.sin(t + drift) * .14);
  ctx.scale(scale * (1 + pulse), scale * (1 - pulse));
  const halo = ctx.createRadialGradient(0, -20, 4, 0, -12, 129);
  halo.addColorStop(0, glow(rgb, .29));
  halo.addColorStop(.46, glow(rgb, .12));
  halo.addColorStop(1, glow(rgb, 0));
  ctx.fillStyle = halo;
  ctx.fillRect(-133, -147, 266, 270);

  const filament = ctx.createLinearGradient(0, 0, 0, 164);
  filament.addColorStop(0, glow(rgb, .85));
  filament.addColorStop(.62, glow(rgb, .38));
  filament.addColorStop(1, glow(rgb, 0));
  ctx.strokeStyle = filament;
  for (let i = 0; i < 15; i++) {
    const start = (i - 7) * 8;
    const length = 76 + (i * 23 % 85);
    ctx.lineWidth = i % 4 === 0 ? 1.8 : .84;
    ctx.beginPath();
    ctx.moveTo(start, -3);
    for (let y = 6; y <= length; y += 3) {
      ctx.lineTo(start * (1 - y / 350) + Math.sin(y * .036 - t * 2 + i * .41) * y * .19, y);
    }
    ctx.stroke();
  }

  const bell = ctx.createLinearGradient(0, -91, 0, 16);
  bell.addColorStop(0, glow(rgb, .91));
  bell.addColorStop(.21, glow(rgb, .46));
  bell.addColorStop(.65, glow(rgb, .18));
  bell.addColorStop(1, glow(rgb, .83));
  ctx.beginPath();
  ctx.moveTo(-71, 2);
  ctx.bezierCurveTo(-72, -46, -38, -87, 0, -86);
  ctx.bezierCurveTo(39, -87, 69, -48, 71, 2);
  ctx.bezierCurveTo(49, 23, -48, 25, -71, 2);
  ctx.closePath();
  ctx.fillStyle = bell;
  ctx.fill();
  ctx.strokeStyle = glow(rgb, .9);
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.save();
  ctx.clip();
  for (let i = -5; i <= 5; i++) {
    ctx.strokeStyle = glow(rgb, .24 + (5 - Math.abs(i)) * .055);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(i * 2, -85);
    ctx.quadraticCurveTo(i * 12, -58, i * 13, 15);
    ctx.stroke();
  }
  for (let i = 0; i < 23; i++) {
    const xx = i * 19 % 129 - 64;
    const yy = i * 31 % 67 - 60;
    ctx.fillStyle = glow(rgb, .65);
    ctx.fillRect(xx, yy, i % 3 + .6, i % 3 + .6);
  }
  ctx.restore();
  ctx.strokeStyle = '#effffa9e';
  ctx.lineWidth = 1.75;
  ctx.beginPath();
  ctx.moveTo(-56, -39);
  ctx.quadraticCurveTo(-36, -80, -2, -78);
  ctx.stroke();
  ctx.restore();
}
