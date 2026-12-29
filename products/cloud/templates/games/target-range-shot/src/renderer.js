import { CENTER_RADIUS, FIELD, MENU_TARGET, PALETTE as C, stageLabel } from './config.js';
import { positionAt } from './game.js';

const { width: W, height: H } = FIELD;
const TAU = Math.PI * 2;
const gradient = (ctx, x, y, endX, endY, colors) => {
  const fill = ctx.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
};
function line(ctx, x, y, endX, endY) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(endX, endY);
  ctx.stroke();
}
function circle(ctx, x, y, radius, fill, stroke) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, TAU);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

export class RangeRenderer {
  constructor(canvas, quietMotion) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.quietMotion = quietMotion;
    this.range = document.createElement('canvas');
    this.range.width = W;
    this.range.height = H;
    this.background = new Image();
    this.background.addEventListener('load', () => this.paintRange());
    this.background.src = './assets/bg.jpg';
    this.clear();
    this.paintRange();
  }

  clear() {
    this.effects = [];
    this.flash = 0;
  }

  paintRange() {
    const ctx = this.range.getContext('2d');
    ctx.fillStyle = gradient(ctx, 0, 0, W, H, ['#172630', '#405059', '#14191f']);
    ctx.fillRect(0, 0, W, H);
    const image = this.background;
    if (image.naturalWidth) {
      const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
      const width = image.naturalWidth * scale;
      const height = image.naturalHeight * scale;
      ctx.drawImage(image, (W - width) / 2, (H - height) / 2, width, height);
    }

    ctx.fillStyle = gradient(ctx, 0, 0, W * .9, H * .3, ['#10181ff5', '#13212ae6', '#25353cba', '#17222cdc']);
    ctx.fillRect(0, 0, W, H);
    const glow = ctx.createRadialGradient(925, 255, 30, 925, 255, 430);
    glow.addColorStop(0, '#ff966532');
    glow.addColorStop(.48, '#ed835414');
    glow.addColorStop(1, '#db713700');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    ctx.strokeStyle = '#afc4c716';
    for (let x = 0; x < W; x += 80) line(ctx, x, 88, x, 497);
    for (let y = 96; y < 497; y += 52) line(ctx, 0, y, W, y);
    ctx.fillStyle = gradient(ctx, 0, 493, 0, H, ['#131e25', '#28363b', '#10151b']);
    ctx.fillRect(0, 493, W, H - 493);
    ctx.strokeStyle = '#9eb4b22d';
    for (let x = -530; x <= 1870; x += 110) line(ctx, 640 + (x - 640) * .2, 493, x, H);
    for (const y of [494, 515, 545, 588, 654]) line(ctx, 0, y, W, y);

    ctx.fillStyle = gradient(ctx, 0, 87, 0, 124, ['#202d34', '#11191f', '#263139']);
    ctx.fillRect(0, 86, W, 36);
    ctx.strokeStyle = '#9db2b22b';
    line(ctx, 0, 86.5, W, 86.5);
    line(ctx, 0, 121.5, W, 121.5);
    for (let x = 65; x < W; x += 115) {
      circle(ctx, x, 104, 3, '#0c161d', '#465254');
      circle(ctx, x, 104, 1, '#879490');
    }
    ctx.fillStyle = '#d08053';
    ctx.fillRect(0, 491, W, 2);
    ctx.fillStyle = '#eea36830';
    ctx.fillRect(0, 493, W, 6);

    ctx.strokeStyle = '#ffc07840';
    for (let index = 0; index < 20; index++) {
      const x = 50 + index * 62;
      line(ctx, x, 508, x, 508 + (index % 5 === 0 ? 12 : 5));
    }
    const vignette = ctx.createRadialGradient(650, 330, 160, 650, 330, 700);
    vignette.addColorStop(0, '#080b1000');
    vignette.addColorStop(1, '#070a1099');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);
  }

  plate(target, title, time, label) {
    const ctx = this.ctx;
    const { x, y, radius: r, spec = target } = target;
    const resetting = target.readyAt > time;
    ctx.save();
    ctx.globalAlpha = resetting ? .35 : 1;

    if (spec.path === 'swing') {
      ctx.strokeStyle = '#10171a';
      ctx.lineWidth = title ? 9 : 6;
      line(ctx, spec.x, 122, x, y);
      ctx.strokeStyle = '#939089';
      ctx.lineWidth = 2;
      line(ctx, spec.x - 2, 122, x - 2, y);
      circle(ctx, spec.x, 122, 7, C.steel, '#92958b');
    }

    ctx.translate(x, y);
    ctx.shadowColor = '#050709dc';
    ctx.shadowBlur = title ? 33 : 20;
    ctx.shadowOffsetY = 12;
    circle(ctx, 0, 5, r + 12, '#101518');
    ctx.shadowBlur = ctx.shadowOffsetY = 0;
    circle(ctx, 0, 0, r + 10, gradient(ctx, -r, -r, r, r, ['#b6a893', '#4d514e', '#12181c', '#736052']));
    circle(ctx, 0, 0, r + 5, '#2a2624', '#e6a46e6b');

    const bands = [
      [1, ['#ffdda4', '#f7aa6e', '#a74933']],
      [.8, ['#713b34', '#3b2425', '#211a21']],
      [.6, ['#ffe6b8', '#e9ac77', '#a65238']],
      [.4, ['#9f4733', '#542b29', '#321d22']],
      [CENTER_RADIUS, ['#ffb26c', '#ff7541', '#c84327']],
    ];
    for (const [size, colors] of bands) {
      circle(ctx, 0, 0, r * size, gradient(ctx, 0, -r * size, 0, r * size, colors), '#ffd6a771');
    }

    ctx.strokeStyle = '#ffe8bf92';
    ctx.lineWidth = 1;
    for (let index = 0; index < 32; index++) {
      const angle = index / 32 * TAU;
      const start = index % 4 === 0 ? .86 : .94;
      const cos = Math.cos(angle) * r;
      const sin = Math.sin(angle) * r;
      line(ctx, cos * start, sin * start, cos * .985, sin * .985);
    }
    ctx.beginPath();
    ctx.arc(0, 0, r * .968, 3.7, 5.38);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fff5cdaf';
    ctx.stroke();

    ctx.fillStyle = '#ffe2b0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.max(8, r * .18)}px system-ui`;
    ctx.fillText('10', 0, 1);
    if (!title) {
      ctx.font = '700 13px system-ui';
      ctx.fillStyle = '#172025';
      ctx.fillRect(-18, r + 14, 36, 21);
      ctx.fillStyle = '#ebc09a';
      ctx.fillText(label, 0, r + 25);
    }
    ctx.restore();
  }

  shot(event) {
    const color = event.ring === 10 ? C.light : event.ring ? C.paper : C.miss;
    const sparks = Array.from({ length: event.ring === 10 ? 23 : 11 }, () => {
      const angle = Math.random() * TAU;
      const speed = 50 + Math.random() * 225;
      return { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed, size: 1 + Math.random() * 3 };
    });
    this.effects.push({ ...event, color, sparks, age: 0 });
    this.flash = event.ring === 10 ? 1 : .6;
  }

  drawEffects(dt) {
    const ctx = this.ctx;
    for (const effect of this.effects) {
      effect.age += dt;
      const { x, y, color, sparks, age, ring, streak, points } = effect;
      ctx.save();
      if (age < .44) {
        ctx.globalAlpha = Math.max(0, 1 - age / .44);
        ctx.lineWidth = 2;
        circle(ctx, x, y, 7 + age * 126, undefined, color);
        if (!this.quietMotion) {
          ctx.fillStyle = color;
          for (const spark of sparks) {
            ctx.fillRect(x + spark.x * age, y + spark.y * age + 190 * age ** 2, spark.size, spark.size);
          }
        }
      }

      ctx.globalAlpha = Math.max(0, Math.min(1, (1 - age) * 3));
      ctx.textAlign = 'center';
      ctx.font = `900 ${ring === 10 ? 33 : 25}px system-ui`;
      ctx.shadowColor = '#070b11';
      ctx.shadowBlur = 8;
      ctx.fillStyle = color;
      const labelY = Math.max(116, y - 26 - (this.quietMotion ? 0 : age * 80));
      const labelX = Math.max(94, Math.min(W - 94, x));
      ctx.fillText(ring === 10 ? `BULLSEYE +${points}` : ring ? `+${points}` : 'MISS', labelX, labelY);
      if (streak > 1) {
        ctx.font = '800 16px system-ui';
        ctx.fillText(`${streak}× TEN-RING STREAK`, labelX, labelY + 23);
      }
      ctx.restore();
    }
    this.effects = this.effects.filter(({ age }) => age < 1);
  }

  reticle(x, y) {
    const ctx = this.ctx;
    ctx.save();
    ctx.translate(x, y);
    ctx.lineWidth = 2;
    ctx.shadowColor = '#07090c';
    ctx.shadowBlur = 5;
    circle(ctx, 0, 0, 13, undefined, C.snow);
    ctx.strokeStyle = C.snow;
    for (let i = 0; i < 4; i++) {
      line(ctx, 18, 0, 26, 0);
      ctx.rotate(Math.PI / 2);
    }
    circle(ctx, 0, 0, 2.4, C.hot);
    ctx.restore();
  }

  draw(game, dt, titleTime, showReticle) {
    const ctx = this.ctx;
    const { phase, targets, time, x, y } = game;
    this.flash = Math.max(0, this.flash - dt * 5.8);
    ctx.drawImage(this.range, 0, 0);
    ctx.save();
    if (this.flash && !this.quietMotion) {
      ctx.translate(Math.sin(this.flash * 24) * this.flash * 5, this.flash * 3);
    }
    if (phase === 'title') {
      const position = positionAt(MENU_TARGET, this.quietMotion ? 0 : titleTime);
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 9]);
      circle(ctx, MENU_TARGET.x, MENU_TARGET.y, 174, undefined, '#efae7868');
      circle(ctx, MENU_TARGET.x, MENU_TARGET.y, 198, undefined, '#efae782d');
      ctx.setLineDash([]);
      this.plate({ ...MENU_TARGET, ...position, spec: MENU_TARGET }, true, titleTime);
      ctx.fillStyle = '#d8b49a';
      ctx.font = '700 12px system-ui';
      ctx.textAlign = 'center';
      ctx.letterSpacing = '4px';
      ctx.fillText('TEN-RING TARGET', MENU_TARGET.x, 577);
      ctx.letterSpacing = '0px';
    } else {
      targets.forEach((target, index) => this.plate(target, false, time, stageLabel(index)));
    }
    ctx.restore();

    if (this.flash && !this.quietMotion) {
      ctx.fillStyle = `rgba(255, 165, 104, ${this.flash * .065})`;
      ctx.fillRect(0, 0, W, H);
    }
    this.drawEffects(phase === 'paused' ? 0 : dt);
    if (phase === 'playing' && showReticle) this.reticle(x, y);
  }
}
