import { VIEW, PALETTE as P, RECIPES, LEVELS } from './config.js';

const { width: W, height: H } = VIEW;
const CAT_COATS = [
  ['#ffddb2', '#e49660', '#b26b51'],
  ['#f5dbd9', '#ae7f99', '#755977'],
  ['#ffe9c7', '#b87952', '#82583f'],
  ['#dce1ef', '#899db5', '#586d8b'],
  ['#ffe8d1', '#e5a78b', '#b96f69'],
];

export function createRenderer(canvas, ui, reducedMotion) {
  const ctx = canvas.getContext('2d');
  const bg = new Image();
  bg.src = './assets/bg.jpg';
  const particles = [];
  const popups = [];
  let shake = 0;
  let time = 0;

  const gradient = (a, b, y, h) => {
    const ramp = ctx.createLinearGradient(0, y, 0, y + h);
    ramp.addColorStop(0, a);
    ramp.addColorStop(1, b);
    return ramp;
  };

  function box(x, y, w, h, r, fill, stroke, weight = 2) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) line(stroke, weight);
  }

  function oval(x, y, rx, ry, fill, stroke, weight = 2) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) line(stroke, weight);
  }

  function line(color, weight) {
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = weight;
    ctx.stroke();
  }

  function stroke(color, weight, path) {
    ctx.beginPath();
    path(ctx);
    line(color, weight);
  }

  function shape(fill, path, outline, weight = 2) {
    ctx.beginPath();
    path(ctx);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (outline) line(outline, weight);
  }

  function label(copy, x, y, size, color, weight = 800, serif = false) {
    ctx.font = `${weight} ${size}px ${serif ? 'Georgia, serif' : 'system-ui, sans-serif'}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(copy, x, y);
  }

  function local(x, y, scale, draw) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    draw();
    ctx.restore();
  }

  function star(x, y, radius, fill) {
    local(x, y, radius, () => shape(fill, p => {
      p.moveTo(0, -1);
      p.quadraticCurveTo(.18, -.18, 1, 0);
      p.quadraticCurveTo(.18, .18, 0, 1);
      p.quadraticCurveTo(-.18, .18, -1, 0);
      p.quadraticCurveTo(-.18, -.18, 0, -1);
    }));
  }

  function backdrop(stage, title) {
    ctx.fillStyle = gradient('#f9dca9', '#87636e', 0, H);
    ctx.fillRect(0, 0, W, H);
    if (bg.naturalWidth) {
      const zoom = Math.max(W / bg.naturalWidth, H / bg.naturalHeight);
      const w = bg.naturalWidth * zoom;
      const h = bg.naturalHeight * zoom;
      ctx.drawImage(bg, (W - w) / 2, (H - h) / 2, w, h);
    }
    ctx.globalAlpha = title ? .18 : .32;
    ctx.fillStyle = stage.light;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
    ctx.fillStyle = gradient(title ? '#fff2d1ed' : '#fff2d199', '#fff2d103', 0, title ? 375 : 235);
    ctx.fillRect(0, 0, W, title ? 375 : 235);
    const vignette = ctx.createRadialGradient(216, 333, 155, 216, 333, 460);
    vignette.addColorStop(0, '#3f272000');
    vignette.addColorStop(1, '#3f272069');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, W, H);
  }

  function cat(x, y, scale, coat, serial, chef = false, worried = false) {
    local(x, y, scale, () => {
      const [light, dark, patch] = CAT_COATS[coat % CAT_COATS.length];
      const outline = '#774c4b';
      const blink = (time + serial * 1.17) % 4.9 > 4.74;
      oval(0, 50, 54, 10, '#40241f52');
      stroke(dark, 13, p => { p.moveTo(36, 44); p.quadraticCurveTo(70, 38, 60, 15); });
      stroke(light, 4, p => { p.moveTo(48, 38); p.quadraticCurveTo(62, 31, 60, 20); });
      oval(0, 36, 37, 26, gradient(light, dark, 8, 50), outline, 2.7);
      if (chef) {
        shape(gradient('#5f9986', '#2a6059', 13, 44), p => {
          p.moveTo(-28, 18); p.lineTo(28, 18); p.lineTo(32, 52);
          p.quadraticCurveTo(0, 67, -32, 52);
        }, '#41766d');
        box(-13, 38, 26, 15, 5, '#a4cdb2');
        stroke('#e3f4d6', 1.5, p => { p.moveTo(-9, 41); p.lineTo(9, 41); });
      }
      shape(gradient(light, dark, -42, 75), p => {
        p.moveTo(-47, -3); p.quadraticCurveTo(-53, -25, -45, -46);
        p.quadraticCurveTo(-41, -55, -19, -33); p.quadraticCurveTo(0, -41, 20, -33);
        p.quadraticCurveTo(42, -54, 46, -47); p.quadraticCurveTo(54, -35, 47, -3);
        p.bezierCurveTo(55, 20, 32, 37, 0, 37); p.bezierCurveTo(-32, 37, -55, 20, -47, -3);
      }, outline, 2.6);
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.scale(side, 1);
        shape('#e7989c', p => { p.moveTo(43, -38); p.quadraticCurveTo(48, -33, 44, -17); p.lineTo(29, -29); });
        shape(patch + 'ab', p => {
          p.moveTo(9, -34); p.quadraticCurveTo(28, -34, 43, -18);
          p.quadraticCurveTo(33, -15, 25, -21); p.quadraticCurveTo(20, -28, 9, -34);
        });
        oval(31, 10, 9, 4.5, '#e8818668');
        if (blink) stroke(P.ink, 2.3, p => { p.moveTo(16, 0); p.quadraticCurveTo(21, 4, 26, 0); });
        else {
          oval(21, -2, worried ? 4 : 5, worried ? 5 : 7, '#412d36');
          oval(19.5, -4, 1.7, 2.1, '#fff9e5');
        }
        stroke(outline, 1.2, p => {
          p.moveTo(39, 8); p.lineTo(55, 4);
          p.moveTo(40, 14); p.lineTo(55, 15);
        });
        ctx.restore();
      }
      oval(-8, 11, 10, 7, '#fff0dcac');
      oval(8, 11, 10, 7, '#fff0dcac');
      shape('#a75461', p => { p.moveTo(-5, 5); p.quadraticCurveTo(0, 2, 5, 5); p.quadraticCurveTo(0, 13, -5, 5); });
      stroke('#824b57', 1.6, p => {
        p.moveTo(0, 9); p.lineTo(0, 13);
        if (worried) { p.moveTo(-6, 20); p.quadraticCurveTo(0, 14, 6, 20); }
        else { p.moveTo(-9, 13); p.quadraticCurveTo(-6, 20, 0, 13); p.quadraticCurveTo(6, 20, 9, 13); }
      });
      if (chef) {
        shape(gradient('#fffced', '#e2d0c3', -77, 51), p => {
          p.moveTo(-24, -33); p.lineTo(-26, -51); p.bezierCurveTo(-49, -58, -36, -83, -17, -75);
          p.bezierCurveTo(-13, -94, 13, -95, 19, -76); p.bezierCurveTo(36, -84, 49, -62, 27, -50);
          p.lineTo(24, -33); p.quadraticCurveTo(0, -25, -24, -33);
        }, outline, 2.3);
        stroke('#ba9f96', 2, p => { p.moveTo(-17, -51); p.quadraticCurveTo(-18, -58, -22, -61); p.moveTo(16, -51); p.quadraticCurveTo(17, -58, 21, -61); });
        box(-25, -42, 50, 13, 5, '#fff6df', '#b69186', 1.5);
        star(0, -35, 4, '#e29762');
      } else {
        shape(gradient('#f49c88', '#c96166', 34, 20), p => {
          p.moveTo(-24, 30); p.quadraticCurveTo(0, 46, 24, 30); p.lineTo(21, 48);
          p.quadraticCurveTo(0, 58, -21, 48);
        }, '#a8595c', 1.5);
        oval(0, 47, 5, 5, '#ffce76');
      }
    });
  }

  function snack(x, y, scale, id) {
    local(x, y, scale, () => {
      oval(0, 15, 28, 6, '#49291d38');
      if (id === 0) {
        shape(gradient('#ffd77f', '#d98038', -16, 38), p => {
          p.moveTo(-27, -13); p.quadraticCurveTo(-14, -14, -9, -5);
          p.bezierCurveTo(1, -27, 30, -19, 28, 0); p.bezierCurveTo(26, 18, 3, 22, -9, 7);
          p.quadraticCurveTo(-18, 17, -27, 14); p.quadraticCurveTo(-22, 0, -27, -13);
        }, '#9f582c', 2.5);
        oval(18, -4, 3.2, 3.2, '#7d462e');
        oval(17.4, -5, 1, 1, '#fff4ca');
        stroke('#ffe3a0', 3, p => { p.moveTo(-3, -8); p.quadraticCurveTo(7, -17, 18, -11); });
        stroke('#b77140', 1.8, p => {
          p.moveTo(11, -7); p.quadraticCurveTo(4, 1, 11, 9);
          p.moveTo(-5, -1); p.quadraticCurveTo(2, -1, 1, 5);
          p.moveTo(-22, -6); p.lineTo(-15, 0); p.lineTo(-22, 7);
        });
      } else if (id === 1) {
        stroke('#8c5c43', 4, p => { p.moveTo(-27, 17); p.lineTo(25, -17); });
        ['#94b978', '#fbe1aa', '#ec8aa2'].forEach((fill, i) => {
          const x = -13 + i * 15;
          const y = 8 - i * 9;
          oval(x, y, 10.5, 10.5, gradient('#fff5d3', fill, y - 11, 18), '#996860', 1.5);
          oval(x - 3, y - 4, 3, 1.5, '#fff7e1');
        });
      } else {
        shape(gradient('#fff4d9', '#cc9c78', -12, 35), p => {
          p.moveTo(-19, -13); p.lineTo(19, -13); p.lineTo(13, 16);
          p.quadraticCurveTo(0, 22, -13, 16);
        }, '#956251');
        box(-15, -1, 30, 12, 2.5, '#8eac65');
        oval(0, -13, 20, 6.5, '#aac47b', '#f7ebd1', 3);
        stroke('#fff3cf', 1.5, p => {
          p.moveTo(0, -9); p.bezierCurveTo(-19, -16, -3, -18, 0, -14);
          p.bezierCurveTo(5, -19, 16, -16, 0, -9);
        });
      }
    });
  }

  function lantern(x, y, n) {
    const sway = reducedMotion ? 0 : Math.sin(time * 2 + n) * .11;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(sway);
    stroke('#6c4448', 1.6, p => { p.moveTo(0, 0); p.lineTo(0, 21); });
    const glow = ctx.createRadialGradient(0, 33, 4, 0, 33, 32);
    glow.addColorStop(0, '#ffd77ea6'); glow.addColorStop(1, '#ffd77e00');
    oval(0, 33, 32, 32, glow);
    oval(0, 34, 15, 14, gradient('#ffdb92', '#e98162', 18, 32), '#a45a51', 1.5);
    oval(0, 34, 8, 13, '#fff0ab66', '#ae61514a', 1);
    box(-8, 19, 16, 4, 1.5, '#87534f');
    box(-8, 46, 16, 4, 1.5, '#87534f');
    stroke('#b67556', 2, p => { p.moveTo(0, 50); p.lineTo(0, 56); });
    ctx.restore();
  }

  function plant(x, y, scale) {
    local(x, y, scale, () => {
      oval(0, 12, 21, 6, '#583a4055');
      box(-15, -5, 30, 20, [3, 3, 8, 8], gradient('#e3ad79', '#ad6652', -5, 20), '#86564a');
      box(-18, -9, 36, 8, 3, '#e8ba85', '#9e6651', 1.5);
      for (const [dx, dy, fill] of [[-24, -28, '#658a62'], [21, -32, '#8aaa65'], [-10, -45, '#96ad6f'], [11, -50, '#5b8c71']]) {
        shape(fill, p => {
          p.moveTo(0, -7); p.quadraticCurveTo(dx, -8, dx, dy);
          p.quadraticCurveTo(dx * .15, dy + 4, 0, -7);
        }, '#50775e', 1.3);
      }
    });
  }

  function stall(x, y, scale, title, stageIndex, upgrades) {
    local(x, y, scale, () => {
      oval(192, 257, 185, 25, '#593c4b52');
      box(28, 53, 328, 188, 15, gradient('#a77768', '#684452', 53, 188), '#603c46', 3);
      box(43, 66, 298, 138, 9, gradient('#f6cf91', '#ab715c', 66, 138), '#6d464c', 3);
      box(54, 77, 276, 119, 7, gradient('#66574d', '#b57e64', 77, 119));
      box(57, 83, 270, 29, 4, '#f8bf7b33');
      for (let i = 0; i < 8; i++) {
        const sx = 63 + i * 36;
        stroke('#5e42423d', 1, p => { p.moveTo(sx, 77); p.lineTo(sx, 190); });
      }
      box(64, 123, 63, 43, 6, '#f8d7a2', '#805a54');
      label('MENU', 95, 135, 9, '#835353');
      for (let i = 0; i < (title ? 3 : LEVELS[stageIndex].menuSize); i++) snack(76 + i * 19, 153, .29, i);
      box(265, 130, 53, 6, 3, '#794d48');
      for (let i = 0; i < 3; i++) {
        box(268 + i * 16, 110, 12, 20, 4, ['#f7c985', '#e99d9c', '#b7c681'][i], '#9a6960', 1.5);
        box(269 + i * 16, 107, 10, 5, 2, '#fff0c5');
      }
      const bob = reducedMotion ? 0 : Math.sin(time * 2.9) * 2;
      cat(193, title ? 151 + bob : 151 + bob, title ? 1.32 : .99, 0, 2, true);
      if (title) {
        cat(85, 196 - bob, .53, 1, 0);
        cat(303, 190 + bob, .62, 3, 1);
      }
      box(25, 179, 334, 72, 9, gradient(upgrades[1] ? '#84aa88' : '#e9a16f', upgrades[1] ? '#437d6d' : '#ab5f57', 179, 72), '#754752', 3);
      for (let i = 0; i < 9; i++) {
        stroke('#fff5c84a', 1.2, p => { p.moveTo(42 + i * 37, 199); p.lineTo(42 + i * 37, 240); });
      }
      box(11, 173, 362, 21, 7, gradient('#ffe2a7', '#d99169', 173, 21), '#8c534f', 2.6);
      stroke('#fff2c6', 2.1, p => { p.moveTo(21, 178); p.lineTo(363, 178); });
      box(129, 211, 126, 25, 8, '#6a454c', '#f9ce93', 1.6);
      label(upgrades[0] ? 'HONEYBELL  ★' : 'HONEYBELL', 192, 224, 10.5, '#ffe6ba');
      plant(24, 241, .86);
      plant(358, 247, 1);
      // Scalloped canvas awning with separate light and shadow faces.
      for (let i = 0; i < 10; i++) {
        const top = 24 + i * 33.6;
        const bottom = 3 + i * 37.8;
        const cream = i % 2 === 1;
        shape(gradient(cream ? '#fff2cf' : '#f99e82', cream ? '#f3c99a' : '#cc665c', 25, 57), p => {
          p.moveTo(top, 25); p.lineTo(top + 34.1, 25); p.lineTo(bottom + 38.2, 67);
          p.lineTo(bottom + 38.2, 72); p.quadraticCurveTo(bottom + 37, 91, bottom + 19, 91);
          p.quadraticCurveTo(bottom, 91, bottom, 72); p.lineTo(bottom, 67);
        }, '#a45f58', 1.1);
        stroke('#fff4d28b', 1.4, p => { p.moveTo(top + 4, 28); p.lineTo(bottom + 4, 65); });
        stroke('#a34e5668', 1.5, p => { p.moveTo(bottom + 2, 68); p.lineTo(bottom + 35, 68); });
      }
      box(19, 20, 347, 8, 4, gradient('#a46d60', '#6e4750', 20, 8), '#70424a', 2);
      lantern(42, 78, 0);
      lantern(341, 78, 1);
      if (title) {
        snack(128, 174, .66, 0);
        snack(252, 173, .72, 1);
        snack(281, 169, .57, 2);
      }
    });
  }

  function steam(x, y, id) {
    for (let i = 0; i < 3; i++) {
      const life = (time * .85 + i / 3) % 1;
      ctx.globalAlpha = Math.sin(life * Math.PI) * .57;
      stroke(id === 2 ? '#f5ffdc' : '#fff9e9', 2.2, p => {
        const px = x + (i - 1) * 10 + Math.sin(life * 5 + i) * 3;
        const py = y - life * 23;
        p.moveTo(px, py);
        p.bezierCurveTo(px + 6, py - 5, px - 6, py - 8, px, py - 13);
      });
      ctx.globalAlpha = 1;
    }
  }

  function tickets(game) {
    game.shift.seats.forEach((guest, seat) => {
      const x = 83 + seat * 133;
      oval(x, 367, 45, 8, '#633d475d');
      if (!guest) {
        oval(x, 367, 35, 8, '#d99273aa', '#7d5153', 2);
        stroke('#fbd7a3', 1.5, p => { p.moveTo(x - 20, 366); p.quadraticCurveTo(x, 361, x + 20, 366); });
        return;
      }
      const elapsed = guest.patience - guest.left;
      const lift = reducedMotion ? 0 : Math.max(0, 1 - elapsed * 4) * 15;
      const bob = reducedMotion ? 0 : Math.sin(time * 3.1 + seat) * 2;
      cat(x, 336 + lift + bob, .72, guest.serial + game.level + 1, guest.serial, false, guest.left < 4);
    });
  }

  function tools(game) {
    game.shift.stations.forEach((station, i) => {
      const x = 83 + i * 133;
      const locked = i >= LEVELS[game.level].menuSize;
      const status = station.status;
      ctx.globalAlpha = locked ? .48 : 1;
      const accent = RECIPES[i].tint;
      oval(x, 551, 38, 15, '#b584643c');
      oval(x, 548, 37, 15, gradient('#fff5d8', accent, 531, 36), '#b4866e', 1.7);
      oval(x, 546, 28, 10, '#fff7df88', '#9f6a5c66', 1.2);
      if (status === 'cooking') {
        if (i === 0) {
          box(x + 18, 535, 21, 7, 3, '#9c665b');
          oval(x, 539, 27, 12, gradient('#9a817f', '#58434e', 528, 22), '#684d54', 1.6);
          snack(x, 537, .56, i);
        } else if (i === 1) {
          box(x - 24, 530, 48, 17, 5, gradient('#f6ca85', '#b37b53', 529, 19), '#976353');
          oval(x, 530, 24, 8, '#edbf83', '#a76e54');
          oval(x, 521, 4, 3, '#9c6751');
        } else {
          oval(x, 531, 17, 15, gradient('#b7cc89', '#6e9b70', 515, 35), '#587962');
          stroke('#5b836d', 3, p => { p.moveTo(x - 13, 524); p.lineTo(x - 24, 517); });
          stroke('#527862', 3, p => { p.moveTo(x + 12, 523); p.bezierCurveTo(x + 32, 513, x + 29, 538, x + 16, 536); });
          box(x - 10, 516, 20, 4, 2, '#e8edb8');
        }
        steam(x, 520, i);
      } else {
        snack(x, 536, 1, i);
        if (status === 'ready') {
          steam(x, 520, i);
          star(x + 35, 523, 4 + (reducedMotion ? 0 : Math.sin(time * 6) * 2), '#d78735');
        }
      }
      ctx.globalAlpha = 1;
    });
  }

  function fit() {
    const scale = Math.min(innerWidth / W, innerHeight / H);
    const density = Math.min(devicePixelRatio || 1, 2.5) * scale;
    canvas.width = Math.max(1, Math.round(W * density));
    canvas.height = Math.max(1, Math.round(H * density));
    ui.style.setProperty('--scale', scale);
  }

  function burst(x, y, tones, count) {
    if (reducedMotion) return;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 40 + Math.random() * 115;
      particles.push({
        x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 25,
        life: .38 + Math.random() * .52, size: 2 + Math.random() * 4, tone: tones[i % tones.length],
      });
    }
  }

  function react(event) {
    const guestX = 83 + (event.seat ?? 0) * 133;
    const toolX = 83 + (event.recipe ?? 0) * 133;
    if (event.type === 'serve') {
      burst(guestX, 341, [P.gold, '#fff5d3', P.coral, P.mint], 19);
      popups.push({ x: guestX, y: 328, copy: `+${event.points}${event.combo > 1 ? `  ·  ×${event.combo}` : ''}`, life: 1.1, tone: '#fff0aa' });
    }
    if (event.type === 'miss') {
      shake = reducedMotion ? 0 : .23;
      burst(guestX, 354, ['#cc6f69', '#f5ad97'], 12);
      popups.push({ x: guestX, y: 340, copy: 'Guest left', life: 1.1, tone: '#ffe0cf' });
    }
    if (event.type === 'ready') burst(toolX, 540, [P.gold, '#fff3bc'], 9);
    if (event.type === 'upgrade') burst(117 + event.upgrade * 198, 698, [P.gold, P.mint], 17);
    if (event.type === 'win') burst(216, 330, [P.gold, '#fff5d3', P.coral, P.mint], 45);
  }

  function fx(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 145 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 2.8);
      star(p.x, p.y, p.size, p.tone);
    }
    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      p.life -= dt;
      if (p.life <= 0) { popups.splice(i, 1); continue; }
      if (!reducedMotion) p.y -= dt * 33;
      ctx.globalAlpha = Math.min(1, p.life * 4);
      label(p.copy, p.x, p.y + 2, 19, '#794b5b');
      label(p.copy, p.x, p.y, 19, p.tone);
    }
    ctx.globalAlpha = 1;
  }

  function draw(game, dt) {
    time += reducedMotion ? 0 : dt;
    shake = Math.max(0, shake - dt);
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    const title = game.phase === 'ready';
    const stage = LEVELS[game.level];
    backdrop(stage, title);
    ctx.save();
    if (shake) ctx.translate(Math.sin(shake * 132) * shake * 21, Math.cos(shake * 103) * shake * 12);
    if (title) {
      oval(216, 488, 210, 29, '#e7a97938');
      stall(12, 246, 1.06, true, game.level, game.shift.upgrades);
      for (let i = 0; i < 16; i++) {
        const x = (i * 103 + 23) % 422;
        const y = 248 + (i * 59) % 252 + Math.sin(time * 1.4 + i) * 8;
        star(x, y, 1.5 + (1 + Math.sin(time * 2 + i)) * 1.8, i % 3 ? '#fff0bbaa' : '#fff9d3');
      }
    } else {
      stall(36, 128, .94, false, game.level, game.shift.upgrades);
      tickets(game);
      box(13, 469, 406, 175, 23, gradient('#fff4d9', '#eac79f', 469, 175), '#b68471', 2);
      box(19, 475, 394, 163, 18, '#ffedcf38', '#fff8e0', 1);
      tools(game);
    }
    fx(dt);
    ctx.restore();
  }

  return {
    fit, draw, react,
    clear() { particles.length = 0; popups.length = 0; shake = 0; },
  };
}
