import { CENTER, FIELD, FLIGHT_TO_SLAB, PALETTES } from './config.js';

const TAU = Math.PI * 2;
const REDUCED_MOTION = matchMedia('(prefers-reduced-motion: reduce)').matches;

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const bg = new Image();
  bg.src = './assets/bg.jpg';
  let height = 780;
  let scale = 1;
  let time = 0;
  let camera = 0;
  let shake = 0;
  let impact = null;
  let particles = [];
  let labels = [];
  const motes = Array.from({ length: 28 }, (_, index) => ({
    x: ((index * 151 + 53) % FIELD.width),
    y: ((index * 79 + 27) % 317) / 317,
    size: 1 + (index % 5) * 0.48,
    speed: 4 + index % 6,
    phase: index * 1.71,
  }));

  function resize() {
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.round(bounds.width * pixelRatio);
    canvas.height = Math.round(bounds.height * pixelRatio);
    scale = canvas.width / FIELD.width;
    height = canvas.height / scale;
  }

  function gradient(x, y, endX, endY, stops) {
    const paint = ctx.createLinearGradient(x, y, endX, endY);
    stops.forEach(([offset, color]) => paint.addColorStop(offset, color));
    return paint;
  }

  function ellipse(x, y, rx, ry, color, tilt = 0) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, tilt, 0, TAU);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function roundRect(x, y, w, h, radius, color) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function sparkle(x, y, radius, color) {
    ctx.beginPath();
    ctx.moveTo(x, y - radius);
    ctx.quadraticCurveTo(x + 1.1, y - 1, x + radius * 0.64, y);
    ctx.quadraticCurveTo(x + 1.1, y + 1, x, y + radius);
    ctx.quadraticCurveTo(x - 1.1, y + 1, x - radius * 0.64, y);
    ctx.quadraticCurveTo(x - 1.1, y - 1, x, y - radius);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function backdrop(title) {
    const w = FIELD.width;
    ctx.fillStyle = gradient(0, 0, 0, height, [[0, '#fbe8db'], [.42, '#98dbe0'], [1, '#71978f']]);
    ctx.fillRect(0, 0, w, height);
    if (bg.complete && bg.naturalWidth > 0) {
      const factor = Math.max(w / bg.naturalWidth, height / bg.naturalHeight);
      const imageW = bg.naturalWidth * factor;
      const imageH = bg.naturalHeight * factor;
      ctx.drawImage(bg, (w - imageW) / 2, (height - imageH) / 2, imageW, imageH);
    }
    ctx.fillStyle = gradient(0, 0, 0, height, [
      [0, title ? '#ffe8d9a5' : '#ffe9d361'], [.34, '#fff0d226'],
      [.66, '#f8afe31c'], [1, title ? '#392543a8' : '#39254386'],
    ]);
    ctx.fillRect(0, 0, w, height);

    const glowY = height * (title ? .46 : .54);
    const glow = ctx.createRadialGradient(CENTER, glowY, 18, CENTER, glowY, 183);
    glow.addColorStop(0, '#fff8d98d');
    glow.addColorStop(1, '#fff3d200');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, height);

    for (const mote of motes) {
      const x = mote.x + Math.sin(time * .6 + mote.phase) * 14;
      const y = ((mote.y * height - time * mote.speed + camera * .1) % height + height) % height;
      ctx.globalAlpha = .24 + (Math.sin(time * 1.6 + mote.phase) + 1) * .23;
      sparkle(x, y, mote.size * 1.55, '#fff7d1');
    }
    ctx.globalAlpha = 1;
  }

  function slabShape(w) {
    ctx.beginPath();
    ctx.moveTo(-w / 2 + 13, -8);
    ctx.quadraticCurveTo(-w / 2 + 4, -7, -w / 2 + 1, 2);
    ctx.lineTo(-w / 2 - 2, 16);
    ctx.quadraticCurveTo(-w / 2 - 3, 27, -w / 2 + 12, 29);
    ctx.quadraticCurveTo(0, 35, w / 2 - 12, 29);
    ctx.quadraticCurveTo(w / 2 + 3, 27, w / 2 + 2, 16);
    ctx.lineTo(w / 2 - 1, 2);
    ctx.quadraticCurveTo(w / 2 - 4, -7, w / 2 - 13, -8);
    ctx.quadraticCurveTo(0, -14, -w / 2 + 13, -8);
    ctx.closePath();
  }

  function tofu(x, y, w, color, squash = 0) {
    const palette = PALETTES[color % PALETTES.length];
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1 + squash * .45, 1 - squash);
    slabShape(w);
    ctx.fillStyle = gradient(0, -9, 0, 33, [
      [0, palette.top], [.38, palette.light], [.43, palette.face], [1, palette.shade],
    ]);
    ctx.shadowColor = '#502e4e67';
    ctx.shadowBlur = 9;
    ctx.shadowOffsetY = 6;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.strokeStyle = palette.line;
    ctx.lineWidth = 1.55;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-w / 2 + 1, 6);
    ctx.bezierCurveTo(-w / 3, 15, w / 3, 15, w / 2 - 1, 6);
    ctx.strokeStyle = palette.glaze;
    ctx.lineWidth = 1.9;
    ctx.stroke();
    ellipse(-w * .22, -3, w * .18, 3, palette.glaze, -.035);
    ellipse(w * .1, -4, w * .055, 1.45, palette.glaze);
    ctx.globalAlpha = .55;
    for (let index = 0; index < 8; index += 1) {
      const grainX = (index - 3.5) * w / 11;
      ellipse(grainX, 19 + (index * 7) % 6, index % 3 ? 1 : 2, .72, palette.light);
    }
    ctx.globalAlpha = 1;
    sparkle(w * .35, 0, 5, palette.glaze);
    ctx.restore();
  }

  function princess(x, y, size, lift, squash = 0) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size * (1 + squash * .5), size * (1 - squash));
    ctx.rotate(lift ? Math.sin(time * 12) * .035 : 0);

    const dark = '#51304d';
    const hair = gradient(0, -111, 0, -26, [[0, '#764b62'], [.53, '#51324d'], [1, '#372239']]);
    const dress = gradient(-30, -48, 32, -8, [[0, '#fa9a9d'], [.52, '#d4597c'], [1, '#913860']]);
    const skin = gradient(-25, -89, 28, -43, [[0, '#fff5dc'], [.66, '#ffe5bd'], [1, '#f7ad99']]);
    function shape(color, outline = dark, width = 1.7) {
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();
      if (outline) {
        ctx.strokeStyle = outline;
        ctx.lineWidth = width;
        ctx.lineJoin = 'round';
        ctx.stroke();
      }
    }

    ellipse(-12, -4, 9, 5.1, dark, -.15);
    ellipse(13, -4, 9, 5.1, dark, .15);
    ellipse(-12, -5, 6, 2, '#97677f');
    ellipse(13, -5, 6, 2, '#97677f');

    ctx.beginPath();
    ctx.moveTo(-24, -89);
    ctx.bezierCurveTo(-12, -115, 30, -111, 38, -84);
    ctx.bezierCurveTo(41, -74, 35, -57, 48, -40);
    ctx.bezierCurveTo(40, -30, 22, -35, 5, -40);
    ctx.bezierCurveTo(-19, -28, -41, -34, -43, -44);
    ctx.bezierCurveTo(-32, -50, -46, -81, -24, -89);
    shape(hair);

    ctx.beginPath();
    ctx.moveTo(-15, -45);
    ctx.quadraticCurveTo(-24, -34, -30, -15);
    ctx.quadraticCurveTo(-29, -8, -15, -9);
    ctx.quadraticCurveTo(0, -3, 15, -9);
    ctx.quadraticCurveTo(30, -8, 32, -15);
    ctx.quadraticCurveTo(22, -35, 15, -45);
    shape(dress);
    ctx.beginPath();
    ctx.moveTo(-26, -16);
    ctx.quadraticCurveTo(0, -8, 28, -16);
    ctx.strokeStyle = '#ffdca9';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ellipse(-21, -31, 6, 10, '#efa0a3', .58);
    ellipse(22, -32, 6, 10, '#ed909e', -.6);
    ellipse(-25, -26 - lift * 4, 4.4, 5.3, '#ffe4c0');
    ellipse(26, -27 - lift * 4, 4.4, 5.3, '#ffe4c0');
    sparkle(0, -25, 6, '#fff4c5');

    ellipse(-29, -64, 7.2, 9.1, '#f5b49e');
    ellipse(29, -64, 7.2, 9.1, '#f5b49e');
    ctx.beginPath();
    ctx.moveTo(-30, -74);
    ctx.bezierCurveTo(-26, -99, 24, -100, 31, -74);
    ctx.bezierCurveTo(35, -58, 24, -43, 5, -42);
    ctx.bezierCurveTo(-16, -40, -36, -51, -30, -74);
    shape(skin);

    ctx.beginPath();
    ctx.moveTo(-32, -63);
    ctx.bezierCurveTo(-48, -102, 12, -120, 33, -89);
    ctx.quadraticCurveTo(41, -76, 30, -65);
    ctx.quadraticCurveTo(25, -81, 17, -87);
    ctx.quadraticCurveTo(8, -74, -7, -74);
    ctx.quadraticCurveTo(-4, -80, -3, -82);
    ctx.quadraticCurveTo(-14, -73, -25, -73);
    ctx.lineTo(-32, -63);
    shape(hair);
    ctx.beginPath();
    ctx.moveTo(-28, -86);
    ctx.quadraticCurveTo(-17, -101, 4, -102);
    ctx.strokeStyle = '#bd84927f';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.stroke();

    const blinking = !lift && time % 4.3 > 4.16;
    for (const side of [-1, 1]) {
      const eye = side * 12;
      ellipse(side * 20, -57, 6.4, 3.3, '#f08c9f9c', -side * .12);
      ellipse(eye, -65, 3.45, blinking ? .85 : 5.6, dark);
      if (!blinking) ellipse(eye - 1, -67, 1.15, 1.55, '#fff9ef');
      ellipse(side * 29, -55, 1.9, 2.25, '#ffedab');
    }
    ctx.beginPath();
    ctx.moveTo(-3, -58);
    ctx.quadraticCurveTo(.5, -54, 4, -58);
    ctx.strokeStyle = '#a95168';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.save();
    ctx.translate(-5, -103);
    ctx.rotate(-.15);
    ctx.beginPath();
    ctx.moveTo(-13, 3);
    ctx.lineTo(-17, -12);
    ctx.lineTo(-8, -7);
    ctx.lineTo(0, -19);
    ctx.lineTo(8, -8);
    ctx.lineTo(16, -13);
    ctx.lineTo(13, 3);
    ctx.quadraticCurveTo(0, 9, -13, 3);
    shape(gradient(0, -19, 0, 6, [[0, '#fff5b7'], [.55, '#ffd27f'], [1, '#e6a45d']]), '#935667', 1.35);
    sparkle(0, -4, 4, '#e57091');
    ellipse(-10, 1, 2.5, 1.1, '#fff4c1');
    ctx.restore();
    ctx.restore();
  }

  function titleScene() {
    const floor = Math.min(height * (height < 610 ? .59 : .665), height - 246);
    const size = Math.min(1.66, height / 455);
    const bob = REDUCED_MOTION ? 0 : Math.sin(time * 2.2) * 4;
    const haloY = floor - 90 * size;
    const halo = ctx.createRadialGradient(CENTER, haloY, 12, CENTER, haloY, 122);
    halo.addColorStop(0, '#fff3cae3');
    halo.addColorStop(.65, '#ffe6b64d');
    halo.addColorStop(1, '#ffe7b500');
    ctx.fillStyle = halo;
    ctx.fillRect(CENTER - 124, haloY - 124, 248, 248);
    ctx.strokeStyle = '#fff4d593';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(CENTER, haloY + 10, 100, 107, -.32, 0, TAU);
    ctx.stroke();

    const deco = [
      [86, -132, 10], [297, -93, 14], [108, -61, 8], [273, -161, 8],
      [59, -50, 6], [325, -131, 6], [242, -215, 6],
    ];
    deco.forEach(([x, offset, radius], index) => {
      ctx.globalAlpha = .65 + Math.sin(time * 2.1 + index) * .28;
      sparkle(x, floor + offset * size / 1.6, radius, '#fff3c4');
      ctx.globalAlpha = 1;
    });
    ellipse(CENTER, floor + 91, 129, 19, '#3b3a5b46');
    tofu(CENTER - 4, floor + 62, 224, 2, .02);
    tofu(CENTER + 5, floor + 31, 201, 1, .02);
    tofu(CENTER, floor + bob * .24, 181, 0, .018);
    ellipse(CENTER, floor - 1, 35 - bob, 5, '#863d5860');
    princess(CENTER, floor - 2 + bob, size, 0);
  }

  function playfield(state, dt) {
    const aimHeight = state.layers * FIELD.slabHeight;
    camera += (aimHeight - camera) * (1 - Math.exp(-dt * 8));
    const floor = height * .64;
    const yAt = z => floor + camera - z;
    const slab = state.incoming;
    ctx.save();
    ctx.translate(REDUCED_MOTION ? 0 : Math.sin(time * 95) * shake, Math.cos(time * 76) * shake * .22);
    const saucerY = yAt(0) + 29;
    if (saucerY < height + 25) {
      ellipse(CENTER, saucerY + 10, 100, 13, '#46324c43');
      ellipse(CENTER, saucerY + 4, 112, 17,
        gradient(0, saucerY - 9, 0, saucerY + 21, [[0, '#deb997'], [1, '#785473']]));
      ellipse(CENTER, saucerY, 112, 13, '#fff0ce');
      ellipse(CENTER, saucerY, 100, 8, '#a9809578');
      sparkle(CENTER - 102, saucerY - 2, 5, '#fff8e4');
    }
    for (const block of state.tower) {
      const y = yAt(block.z);
      if (y > height + 20) continue;
      const bounce = impact?.z === block.z ? Math.sin(impact.life * 21) * impact.life * .23 : 0;
      tofu(block.x, y, block.width, block.color, bounce);
    }

    if (slab && state.scene !== 'gameover') {
      const y = yAt(slab.z);
      const gate = CENTER - slab.velocity * FLIGHT_TO_SLAB;
      const visibleGate = Math.max(12, Math.min(FIELD.width - 12, gate));
      const near = Math.abs(slab.x - gate);
      ctx.setLineDash([3, 6]);
      ctx.strokeStyle = '#fff7d99e';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(slab.velocity < 0 ? FIELD.width : 0, y + 6);
      ctx.lineTo(CENTER, y + 6);
      ctx.stroke();
      ctx.setLineDash([]);

      tofu(slab.x, y, slab.width, slab.color);
      ellipse(slab.x, y - 4, 6, 4, '#8e506b');
      sparkle(slab.x, y - 5, 6, '#fff2ab');
      if (!state.player.airborne) {
        ctx.beginPath();
        ctx.arc(visibleGate, y - 5, near < 13 ? 14 : 10, 0, TAU);
        ctx.strokeStyle = near < 13 ? '#ffef92' : '#633a70';
        ctx.lineWidth = near < 13 ? 3.5 : 2;
        ctx.stroke();
        sparkle(visibleGate, y - 22, near < 13 ? 8 : 4, '#fff4b0');
      }
    }

    const lift = state.player.airborne ? 1 : 0;
    const heightAboveTower = Math.max(0, state.player.z - aimHeight);
    ellipse(CENTER, yAt(aimHeight), 27 - heightAboveTower * .2, 4.8, '#6e405957');
    princess(CENTER, yAt(state.player.z) - 2, 1.02, lift,
      impact ? Math.max(0, impact.life - .11) * .32 : 0);

    for (const particle of particles) {
      ctx.globalAlpha = Math.min(1, particle.life * 2);
      sparkle(particle.x, yAt(particle.z), particle.size, particle.color);
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    for (const label of labels) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, label.life * 3.5);
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.font = label.perfect ? '900 20px system-ui' : '800 16px system-ui';
      ctx.strokeStyle = '#633754';
      ctx.lineWidth = 4;
      const value = label.perfect ? (label.combo > 1 ? `PERFECT ×${label.combo}` : 'PERFECT') : `+${label.points}`;
      const y = yAt(label.z) - 143;
      ctx.strokeText(value, CENTER, y);
      ctx.fillStyle = label.perfect ? '#ffea9b' : '#fff4de';
      ctx.fillText(value, CENTER, y);
      if (label.perfect) {
        ctx.font = '800 13px system-ui';
        ctx.strokeText(`+${label.points}`, CENTER, y + 17);
        ctx.fillText(`+${label.points}`, CENTER, y + 17);
      }
      ctx.restore();
    }
  }

  function onEvent(event, data) {
    if (event === 'start' || event === 'title') {
      camera = 0;
      shake = 0;
      impact = null;
      particles = [];
      labels = [];
    } else if (event === 'land') {
      impact = { z: data.z, life: .4 };
      shake = data.perfect ? 4.3 : 2.1;
      labels.push({ ...data, life: .95 });
      const count = REDUCED_MOTION ? 5 : data.perfect ? 25 : 12;
      for (let index = 0; index < count; index += 1) {
        const angle = Math.random() * Math.PI;
        const velocity = 42 + Math.random() * 111;
        particles.push({
          x: data.x + (Math.random() - .5) * 70, z: data.z + 3,
          vx: Math.cos(angle) * velocity, vz: Math.sin(angle) * velocity,
          size: 2 + Math.random() * 4, life: .35 + Math.random() * .55,
          color: (data.perfect ? ['#fff5b0', '#ffca66', '#fff8db'] : ['#fff8e4', '#ffc7b5'])[index % (data.perfect ? 3 : 2)],
        });
      }
    } else if (event === 'loss') {
      shake = 6.8;
    }
  }

  function render(state, dt) {
    const animDt = state.scene === 'paused' ? 0 : dt;
    time += REDUCED_MOTION ? animDt * .4 : animDt;
    shake *= Math.exp(-animDt * 12);
    if (impact) {
      impact.life -= animDt;
      if (impact.life <= 0) impact = null;
    }
    particles = particles.filter(p => p.life > 0);
    for (const p of particles) {
      p.life -= animDt;
      p.x += p.vx * animDt;
      p.z += p.vz * animDt;
      p.vz -= 215 * animDt;
    }
    labels = labels.filter(label => label.life > 0);
    for (const label of labels) {
      label.life -= animDt;
      label.z += animDt * 45;
    }

    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    const title = state.scene === 'title';
    backdrop(title);
    if (title) titleScene();
    else playfield(state, animDt);
  }

  resize();
  new ResizeObserver(resize).observe(canvas);
  return { render, onEvent };
}
