import { ENEMIES, FIELD, GUNS, PALETTE as P, cellPosition } from './config.js';
import { canMerge } from './game.js';

const { width: W, height: H, grid } = FIELD;
const TAU = Math.PI * 2;

function shape(ctx, points, color, stroke) {
  ctx.beginPath();
  points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function plate(ctx, x, y, w, h, r, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function ellipse(ctx, x, y, w, h, fill, stroke) {
  ctx.beginPath();
  ctx.ellipse(x, y, w, h, 0, 0, TAU);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function line(ctx, x, y, tx, ty, color, weight = 1) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(tx, ty);
  ctx.strokeStyle = color;
  ctx.lineWidth = weight;
  ctx.stroke();
  ctx.lineWidth = 1;
}

function gradient(ctx, top, bottom, ...colors) {
  const fill = ctx.createLinearGradient(0, top, 0, bottom);
  colors.forEach((color, index) => fill.addColorStop(index / (colors.length - 1), color));
  return fill;
}

function glow(ctx, x, y, size, color) {
  const light = ctx.createRadialGradient(x, y, 0, x, y, size);
  light.addColorStop(0, color);
  light.addColorStop(1, 'transparent');
  ctx.fillStyle = light;
  ctx.fillRect(x - size, y - size, size * 2, size * 2);
}

function label(ctx, text, x, y, color, size, weight = 700, align = 'left') {
  ctx.font = `${weight} ${size}px system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function weapon(ctx, x, y, tier, scale = 1) {
  const { color, dark } = GUNS[tier];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.rotate(-.31);
  ctx.lineJoin = 'round';
  const barrel = 23 + tier * 1.5;
  const shell = gradient(ctx, -10, 12, '#f1f7ff', color, dark);
  shape(ctx, [[-23, -6], [-13, -6], [-11, 2], [-18, 8], [-24, 7]], dark, '#0b132f');
  shape(ctx, [[-3, 2], [5, 3], [2, 12], [-4, 12]], dark, '#0b132f');
  shape(ctx, [[8, -6], [barrel, -6], [barrel + 3, -2], [barrel + 3, 2], [8, 2]], dark, '#0b132f');
  shape(ctx, [[-15, -7], [-9, -10], [tier > 1 ? 15 : 11, -9], [19, -4], [13, 5], [-13, 5]], shell, '#10182c');
  line(ctx, -12, -6, 12, -6, '#ffffffae');
  line(ctx, -10, 1, 10, 1, '#111a368b', 2);
  plate(ctx, -6, -12, 12, 4, 1, dark, color);
  plate(ctx, barrel, -7, 5, 10, 1.5, shell);
  for (let slot = 0; slot <= tier; slot++) {
    line(ctx, -8 + slot * 4, -3, -9 + slot * 4, 0, color, 1.8);
  }
  ctx.restore();
}

function alien(ctx, type, x, y, age, scale = 1, hit = 0) {
  const { color, dark, size } = ENEMIES[type];
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size * scale / 20, size * scale / 20);
  ctx.rotate(Math.sin(age * 3) * .07);
  ctx.lineJoin = 'round';
  glow(ctx, 0, 4, 32, color + '47');
  ellipse(ctx, 0, 12, 22, 7, '#06051890');
  const heavy = type === 'q' || type === 'h';
  const fast = type === 'r';
  const wing = heavy ? 30 : fast ? 34 : 28;
  const leg = Math.sin(age * 11) * 2;
  const armor = gradient(ctx, -20, 21, '#e0ddfc', color, dark);
  const plating = gradient(ctx, -18, 18, color + 'df', dark, '#151329');
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    shape(ctx, [[7, -12], [wing - 10, -13], [wing, -4], [wing - 4, 7], [wing - 11, 13 + leg], [13, 7]], plating, color + '99');
    shape(ctx, [[15, -10], [wing - 6, -7], [wing - 2, -3], [19, -4]], color + 'a0');
    shape(ctx, [[13, 2], [wing - 7, 7], [wing - 11, 18 + leg], [14, 14]], dark, color + '77');
    line(ctx, 19, 0, wing - 5, 1, color, 1.4);
    if (heavy) shape(ctx, [[9, -11], [15, -23], [20, -21], [19, -8]], armor, dark);
    ctx.restore();
  }
  shape(ctx, [[-14, -13], [-7, -18], [7, -18], [14, -13], [17, 2], [9, 14], [0, 18], [-9, 14], [-17, 2]], hit > 0 ? '#fff4ff' : armor, color);
  shape(ctx, [[-13, -5], [-7, -8], [0, -6], [7, -8], [13, -5], [10, 4], [0, 8], [-10, 4]], '#160d27');
  shape(ctx, [[-10, -4], [-2, -2], [-3, 2], [-9, 0]], '#fff5c7');
  shape(ctx, [[2, -2], [10, -4], [9, 0], [3, 2]], '#fff5c7');
  line(ctx, -4, -14, 4, -14, '#fff0ffad');
  if (type === 'q') {
    shape(ctx, [[0, -17], [5, -10], [0, -6], [-5, -10]], '#fff2ba');
    glow(ctx, 0, -10, 15, '#ffae9777');
  }
  ctx.restore();
}

function commander(ctx, x, y, angle, scale = 1) {
  ctx.save();
  ellipse(ctx, x, y + 9 * scale, 29 * scale, 10 * scale, '#06081bbd');
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.rotate(angle * .58);
  ctx.lineJoin = 'round';
  const armor = gradient(ctx, -18, 18, '#effbff', '#80acd1', '#31476d');
  const trim = gradient(ctx, -12, 17, '#ffe5a7', P.orange, '#a14d40');
  shape(ctx, [[-11, 6], [-2, 5], [-3, 18], [-12, 18]], '#18233f', '#6c83a2');
  shape(ctx, [[2, 5], [11, 6], [12, 18], [3, 18]], '#18233f', '#6c83a2');
  shape(ctx, [[-21, -4], [-10, -11], [10, -11], [21, -4], [17, 8], [8, 12], [-8, 12], [-17, 8]], armor, '#24334f');
  shape(ctx, [[-21, -4], [-14, -9], [-10, -2], [-13, 5], [-19, 5]], trim, '#242747');
  shape(ctx, [[21, -4], [14, -9], [10, -2], [13, 5], [19, 5]], trim, '#242747');
  plate(ctx, -10, -21, 20, 22, 6, armor, '#293d61');
  plate(ctx, -8, -13, 16, 6, 2, '#101c3a');
  plate(ctx, -6, -12, 12, 2, 1, P.mint);
  line(ctx, -4, -18, 3, -18, '#ffffffb0');
  shape(ctx, [[6, 3], [15, 1], [17, -23], [13, -28], [8, -24]], '#222e52', P.orange);
  line(ctx, 12, -20, 12, -6, P.orange, 2);
  ctx.restore();
}

function drawBackdrop(ctx, image) {
  ctx.fillStyle = gradient(ctx, 0, H, '#161939', P.ink, '#202042');
  ctx.fillRect(0, 0, W, H);
  if (image.naturalWidth) {
    const factor = Math.max(W / image.naturalWidth, H / image.naturalHeight);
    const w = image.naturalWidth * factor;
    const h = image.naturalHeight * factor;
    ctx.drawImage(image, (W - w) / 2, (H - h) / 2, w, h);
  }
  ctx.fillStyle = gradient(ctx, 0, H, '#080d26a0', '#080d261f', '#080d26b8');
  ctx.fillRect(0, 0, W, H);
}

function titleArt(ctx, time) {
  const x = W / 2;
  const y = 429;
  glow(ctx, x, y, 190, '#7046c995');
  glow(ctx, x, 515, 125, '#1cdac748');
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(time * (i % 2 ? -.12 : .16) + i);
    ctx.setLineDash(i % 2 ? [2, 7] : [46, 13, 5, 10]);
    ellipse(ctx, 0, 0, 60 + i * 25, 60 + i * 25, null, i % 2 ? '#b8a1ff55' : '#ab8dff85');
    ctx.restore();
  }
  for (let i = 0; i < 29; i++) {
    const px = 23 + (i * 127) % 342;
    const py = 310 + ((i * 79 - time * (8 + i % 4) + 2100) % 220 + 220) % 220;
    ctx.fillStyle = i % 4 ? '#9b90e699' : P.orange;
    ctx.fillRect(px, py, i % 4 ? 1.4 : 2, i % 4 ? 2 : 6);
  }
  alien(ctx, 'r', 86, 433 + Math.sin(time * 2) * 9, time, 1.65);
  alien(ctx, 'd', 308, 420 + Math.cos(time * 2.8) * 9, time, 1.63);
  alien(ctx, 'q', x, 418 + Math.sin(time * 2.2) * 7, time, 2.16);
  ellipse(ctx, x, 553, 74, 12, '#0a132bbb', '#8cffdb60');
  commander(ctx, x, 532 + Math.sin(time * 2.5) * 2, Math.sin(time) * .34, 1.8);
  line(ctx, 43, 554, 106, 554, '#8cffdb50');
  line(ctx, 284, 554, 347, 554, '#8cffdb50');
}

function battlefield(ctx, time) {
  glow(ctx, 195, 352, 195, '#38448659');
  for (let i = 0; i < 15; i++) {
    const y = 185 + i * 20;
    const inset = 33 - i * .75;
    line(ctx, inset, y, W - inset, y, '#a498eb19');
  }
  for (let i = -2; i <= 2; i++) {
    line(ctx, 195 + i * 55, 181, 195 + i * 75, 513, '#92c3ff31');
  }
  const scanY = 185 + (time * 34) % 293;
  line(ctx, 23, scanY, 367, scanY, '#7edbff28');
  const y = FIELD.defenseY;
  glow(ctx, 195, y, 132, '#48ffd029');
  plate(ctx, 22, y - 1, 346, 23, 8, gradient(ctx, y, y + 22, '#486987', '#161c3d'), '#76c6d571');
  line(ctx, 31, y + 2, 359, y + 2, P.mint, 2);
  for (let i = 0; i < 11; i++) {
    const x = 35 + i * 31;
    shape(ctx, [[x, y + 7], [x + 10, y + 7], [x + 4, y + 15], [x - 6, y + 15]], '#a3e0ea4a');
  }
}

function armory(ctx, game, drag) {
  const { w, h } = grid;
  plate(ctx, 15, 540, 360, 290, 21, gradient(ctx, 540, 830, '#182440', '#10162c', '#101426'), '#7697cb62');
  line(ctx, 31, 576, 359, 576, '#7ea2d834');
  label(ctx, 'ARMORY', 30, 566, P.text, 15, 850);
  label(ctx, 'DRAG MATCHING TIERS', 360, 565, P.muted, 9, 780, 'right');
  game.slots.forEach((gun, index) => {
    const { x, y } = cellPosition(index);
    const active = drag?.from === index;
    const hover = drag?.to === index && !active;
    const accept = hover && (drag.from === null || !gun || canMerge(game, drag.from, index));
    const spec = gun && GUNS[gun.tier];
    const fill = spec ? gradient(ctx, y - h / 2, y + h / 2, spec.dark, '#1c2745', '#151e36') : '#101a32';
    plate(ctx, x - w / 2, y - h / 2, w, h, 9, fill, hover ? (accept ? P.mint : P.rose) : spec ? spec.color + 'a1' : '#7a99c14c');
    if (active) {
      plate(ctx, x - w / 2 + 2, y - h / 2 + 2, w - 4, h - 4, 8, '#92c4ff30', P.text);
    }
    if (!gun) {
      line(ctx, x - 5, y, x + 5, y, '#7f9fc078');
      line(ctx, x, y - 5, x, y + 5, '#7f9fc078');
      return;
    }
    if (!active || !drag.dragging) {
      glow(ctx, x, y - 5, 32, spec.color + '47');
      weapon(ctx, x, y - 5, gun.tier, .95);
    }
    label(ctx, `T${gun.tier + 1}`, x - 29, y + 21, spec.color, 9, 850);
    label(ctx, spec.name.toUpperCase(), x + 29, y + 21, '#f3efffce', 8, 780, 'right');
  });
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  backdrop.width = W * 2;
  backdrop.height = H * 2;
  const backdropCtx = backdrop.getContext('2d');
  backdropCtx.scale(2, 2);
  const image = new Image();
  image.onload = () => drawBackdrop(backdropCtx, image);
  image.src = './assets/bg.jpg';
  drawBackdrop(backdropCtx, image);
  const effects = [];
  let shake = 0;

  function burst(x, y, color, count, force) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU;
      const v = (Math.random() * .75 + .25) * force;
      effects.push({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, color, life: .3 + Math.random() * .32, size: 1 + Math.random() * 3 });
    }
  }

  function emit(event) {
    const { type, x, y, color } = event;
    if (type === 'shot') effects.push({ ...event, kind: 'beam', life: .11 });
    if (type === 'kill') {
      burst(x, y, color, 9, 85);
      effects.push({ kind: 'ring', x, y, color, life: .38 });
      effects.push({ kind: 'text', x, y: y - 16, color: P.text, text: event.combo > 1 ? `+${event.points}  ×${event.combo}` : `+${event.points}`, life: .79 });
    }
    if (type === 'merge') {
      burst(x, y, GUNS[event.tier].color, 19, 120);
      effects.push({ kind: 'ring', x, y, color: GUNS[event.tier].color, life: .38 });
      effects.push({ kind: 'text', x, y: y - 18, color: P.mint, text: `T${event.tier + 1} ${event.name.toUpperCase()}`, life: .9 });
      shake = Math.max(2.4, shake);
    }
    if (type === 'buy') burst(x, y, P.mint, 7, 56);
    if (type === 'breach') {
      burst(x, y, P.ember, 21, 145);
      effects.push({ kind: 'ring', x, y, color: P.rose, life: .38 });
      shake = 7;
    }
    if (event.tier >= 3 && type === 'shot') shake = Math.max(1.3, shake);
    if (type === 'win') burst(195, 387, P.mint, 38, 210);
  }

  function paintEffect(fx, dt) {
    fx.life -= dt;
    if (fx.life <= 0) return;
    ctx.save();
    if (fx.kind === 'beam') {
      ctx.globalAlpha = fx.life / .11;
      line(ctx, fx.x, fx.y, fx.tx, fx.ty, fx.color + '55', fx.tier >= 2 ? 10 : 5);
      line(ctx, fx.x, fx.y, fx.tx, fx.ty, fx.color, fx.tier >= 2 ? 3 : 1.5);
      ellipse(ctx, fx.x, fx.y, 4, 4, '#fff0cf');
    } else if (fx.kind === 'spark') {
      fx.x += fx.vx * dt;
      fx.y += fx.vy * dt;
      fx.vy += 100 * dt;
      ctx.globalAlpha = Math.min(1, fx.life * 3);
      ctx.fillStyle = fx.color;
      ctx.fillRect(fx.x, fx.y, fx.size, fx.size);
    } else if (fx.kind === 'ring') {
      const radius = 8 + (.38 - fx.life) * 92;
      ctx.globalAlpha = fx.life * 2;
      ellipse(ctx, fx.x, fx.y, radius, radius * .75, null, fx.color);
    } else {
      fx.y -= 27 * dt;
      ctx.globalAlpha = Math.min(1, fx.life * 3);
      label(ctx, fx.text, fx.x + 1, fx.y + 1, '#13122b', 13, 900, 'center');
      label(ctx, fx.text, fx.x, fx.y, fx.color, 13, 900, 'center');
    }
    ctx.restore();
  }

  return {
    emit,
    reset() { effects.length = 0; shake = 0; },
    draw(game, time, dt, drag, reduced) {
      ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
      ctx.drawImage(backdrop, 0, 0, W, H);
      if (game.phase === 'title') {
        titleArt(ctx, reduced ? 0 : time);
        return;
      }
      ctx.save();
      shake = Math.max(0, shake - dt * 23);
      if (!reduced && shake) ctx.translate(Math.sin(time * 143) * shake, Math.cos(time * 101) * shake * .6);
      battlefield(ctx, reduced ? 0 : time);
      for (const enemy of game.enemies) {
        const { size, color } = ENEMIES[enemy.type];
        alien(ctx, enemy.type, enemy.x, enemy.y, reduced ? 0 : enemy.age, 1, enemy.hit);
        if (enemy.hp < enemy.maxHp || enemy.type === 'q') {
          plate(ctx, enemy.x - size, enemy.y - size - 8, size * 2, 3, 1, '#13152a');
          plate(ctx, enemy.x - size, enemy.y - size - 8, size * 2 * enemy.hp / enemy.maxHp, 3, 1, color);
        }
      }
      commander(ctx, game.heroX, FIELD.heroY - 5, game.heroAim, 1.02);
      ctx.restore();
      armory(ctx, game, drag);
      for (let i = effects.length - 1; i >= 0; i--) {
        paintEffect(effects[i], dt);
        if (effects[i].life <= 0) effects.splice(i, 1);
      }
      if (drag?.dragging) {
        const gun = game.slots[drag.from];
        if (gun) {
          glow(ctx, drag.x, drag.y, 42, GUNS[gun.tier].color + '85');
          weapon(ctx, drag.x, drag.y, gun.tier, 1.24);
        }
      }
    },
  };
}
