import { ART, ATTRIBUTES, STAGES } from './config.js';

const TAU = 2 * Math.PI;

export function createRenderer(canvas, reducedMotion) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const backdrop = new Image();
  const scenery = document.createElement('canvas');
  const still = scenery.getContext('2d');
  const sparks = [];
  let popup;
  const stars = Array.from({ length: 72 }, (_, index) => ({
    x: (index * 0.618034) % 1, y: (index * 0.381966 + index * index * 0.017) % 1,
    size: 0.45 + (index % 5) * .24,
  }));
  let width = 1, height = 1, field = 1, ratio = 1;
  let anchor = { x: 0, y: 0, size: 0 };
  let time = 0, shake = 0, flash = 0;
  backdrop.onload = paintScenery;
  backdrop.src = './assets/bg.jpg';

  function cover(context, image, x, y, w, h) {
    const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
    const sourceW = w / scale;
    const sourceH = h / scale;
    context.drawImage(image, (image.naturalWidth - sourceW) / 2, (image.naturalHeight - sourceH) / 2,
      sourceW, sourceH, x, y, w, h);
  }

  function paintScenery() {
    still.setTransform(ratio, 0, 0, ratio, 0, 0);
    const left = (width - field) / 2;
    const ground = still.createLinearGradient(0, 0, width, height);
    ground.addColorStop(0, ART.ink);
    ground.addColorStop(.5, ART.sky);
    ground.addColorStop(1, ART.ink);
    still.fillStyle = ground;
    still.fillRect(0, 0, width, height);
    if (backdrop.naturalWidth) {
      still.globalAlpha = width > field ? .16 : 0;
      if (width > field) cover(still, backdrop, 0, 0, width, height);
      still.globalAlpha = 1;
      cover(still, backdrop, left, 0, field, height);
    }
    const shade = still.createLinearGradient(0, 0, 0, height);
    shade.addColorStop(0, '#09091b90');
    shade.addColorStop(.4, '#11102736');
    shade.addColorStop(1, '#09091bef');
    still.fillStyle = shade;
    still.fillRect(left, 0, field, height);
    if (width > field) {
      still.fillStyle = '#a99cff2c';
      still.fillRect(left, 0, 1, height);
      still.fillRect(left + field - 1, 0, 1, height);
    }
  }

  function resize() {
    width = Math.max(1, canvas.clientWidth);
    height = Math.max(1, canvas.clientHeight);
    field = Math.min(width, 460);
    ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = scenery.width = Math.round(width * ratio);
    canvas.height = scenery.height = Math.round(height * ratio);
    paintScenery();
  }

  function setAnchor(element) {
    if (!element) {
      anchor.size = 0;
      return;
    }
    const box = element.getBoundingClientRect();
    const parent = canvas.getBoundingClientRect();
    anchor = {
      x: box.left - parent.left + box.width / 2,
      y: box.top - parent.top + box.height / 2,
      size: Math.min(box.width * .35, box.height * .43, 138),
    };
  }

  function ring(radius, radiusY, color, line = 1) {
    ctx.beginPath();
    ctx.ellipse(0, 0, radius, radiusY, 0, 0, TAU);
    ctx.strokeStyle = color;
    ctx.lineWidth = line;
    ctx.stroke();
  }

  function card(x, y, rotation, size, color, symbol) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    ctx.scale(size, size);
    const foil = ctx.createLinearGradient(-35, -51, 35, 51);
    foil.addColorStop(0, '#d5b6f8');
    foil.addColorStop(.21, '#7354b1');
    foil.addColorStop(.48, '#21173e');
    foil.addColorStop(.74, '#3d265e');
    foil.addColorStop(1, '#130e2b');
    ctx.beginPath();
    ctx.roundRect(-34, -50, 68, 100, 8);
    ctx.fillStyle = foil;
    ctx.shadowColor = '#08051b';
    ctx.shadowBlur = 15;
    ctx.shadowOffsetY = 8;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.roundRect(-28, -44, 56, 88, 5);
    ctx.strokeStyle = '#e3ccff55';
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 9;
    ctx.beginPath();
    if (symbol === 'coin') {
      ctx.ellipse(0, 0, 11, 15, .4, 0, TAU);
      ctx.strokeStyle = color;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, 0, 5, 9, .4, 0, TAU);
    } else if (symbol === 'heart') {
      ctx.moveTo(0, 16);
      ctx.bezierCurveTo(-29, -2, -8, -24, 0, -9);
      ctx.bezierCurveTo(8, -24, 29, -2, 0, 16);
    } else if (symbol === 'bolt') {
      ctx.moveTo(4, -19); ctx.lineTo(-12, 4); ctx.lineTo(-1, 4);
      ctx.lineTo(-5, 19); ctx.lineTo(13, -5); ctx.lineTo(2, -5);
    } else {
      ctx.moveTo(0, -21); ctx.quadraticCurveTo(3, -4, 17, 0);
      ctx.quadraticCurveTo(3, 4, 0, 21); ctx.quadraticCurveTo(-3, 4, -17, 0);
      ctx.quadraticCurveTo(-3, -4, 0, -21);
    }
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillRect(-22, -35, 3, 3);
    ctx.fillRect(19, 32, 3, 3);
    ctx.restore();
  }

  function portal(x, y, radius, full, color, symbol) {
    const s = radius / 100;
    const drift = Math.sin(time * 1.8);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);

    const halo = ctx.createRadialGradient(0, 0, 11, 0, 0, 125);
    halo.addColorStop(0, '#e6cdff92');
    halo.addColorStop(.28, '#9965ff64');
    halo.addColorStop(.62, '#663fe74a');
    halo.addColorStop(1, '#663fe700');
    ctx.fillStyle = halo;
    ctx.fillRect(-125, -125, 250, 250);

    ring(86, 86, '#bba6ff50');
    ring(96, 96, '#8b78ec47');
    ring(72, 72, '#8aefff53');
    ctx.save();
    ctx.rotate(time * .18);
    ctx.setLineDash([1, 5]);
    ring(101, 101, '#d4c1ff88');
    ctx.setLineDash([22, 10, 4, 10, 2, 19]);
    ring(91, 91, color, 1.25);
    ctx.restore();
    ctx.save();
    ctx.rotate(-.36 + drift * .04);
    ring(107, 47, '#99eeffad');
    ring(113, 51, '#bda4ff50');
    ctx.restore();

    ctx.save();
    ctx.rotate(time * -.14);
    for (let index = 0; index < 8; index++) {
      ctx.rotate(TAU / 8);
      ctx.fillStyle = index % 2 ? ART.frost : ART.iris;
      ctx.fillRect(0, 84, 2, 5);
    }
    ctx.restore();

    if (full) {
      card(-63, 3 + drift * 3, -.40, .91, ART.rose, 'coin');
      card(64, 3 - drift * 3, .40, .91, ART.frost, 'bolt');
    }
    card(0, -4 + drift * 4, -.09 + drift * .025, full ? 1.12 : .9, color, symbol);

    const flare = ctx.createLinearGradient(-105, 0, 105, 0);
    flare.addColorStop(0, '#aff6ff00');
    flare.addColorStop(.5, '#c4faffaf');
    flare.addColorStop(1, '#aff6ff00');
    ctx.fillStyle = flare;
    ctx.fillRect(-105, 57, 210, 1);
    ctx.restore();
  }

  function burst(label, color, power = 1, origin) {
    const x = origin?.x ?? (anchor.size ? anchor.x : width / 2);
    const y = origin?.y ?? (anchor.size ? anchor.y : height * .54);
    if (!reducedMotion.matches) {
      const quantity = Math.min(36, Math.round(14 * power));
      for (let index = 0; index < quantity; index++) {
        const angle = Math.random() * TAU;
        const speed = 32 + Math.random() * 95 * power;
        const life = .35 + Math.random() * .48;
        sparks.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life, max: life,
          size: 1 + Math.random() * 3, color: index % 3 ? color : ART.paper });
      }
      if (sparks.length > 160) sparks.splice(0, sparks.length - 160);
      shake = Math.min(5, power * 2);
      flash = .20;
    }
    if (label) {
      popup = { x, y, life: .86, label, color };
    }
  }

  function clearEffects() {
    sparks.length = 0;
    popup = undefined;
    shake = 0;
    flash = 0;
  }

  function render(dt, state) {
    const moving = !reducedMotion.matches && state.phase !== 'paused';
    if (moving) time += dt;
    shake = moving ? Math.max(0, shake - dt * 24) : 0;
    flash = moving ? Math.max(0, flash - dt) : 0;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.drawImage(scenery, 0, 0, width, height);
    ctx.save();
    if (shake) ctx.translate(Math.sin(time * 101) * shake, Math.sin(time * 83) * shake * .6);
    const left = (width - field) / 2;
    for (const star of stars) {
      const x = left + star.x * field;
      const y = (star.y * height + height - (time * (2 + star.size)) % height) % height;
      ctx.globalAlpha = .19 + .36 * (1 + Math.sin(time * 1.4 + star.y * 40)) / 2;
      ctx.fillStyle = star.size < 1 ? ART.frost : ART.iris;
      ctx.fillRect(x, y, star.size, star.size);
    }
    ctx.globalAlpha = 1;
    if (anchor.size > 8) {
      const opening = state.phase === 'title';
      const trait = ATTRIBUTES[STAGES[state.level].focus];
      const color = opening ? ART.frost : state.phase === 'victory' ? ART.gold : trait.color;
      portal(anchor.x, anchor.y, anchor.size, opening || state.step === 'talents', color, opening ? 'star' : trait.icon);
    }
    if (flash > 0) {
      ctx.fillStyle = ART.iris;
      ctx.globalAlpha = flash * .25;
      ctx.fillRect(left, 0, field, height);
    }
    for (let index = sparks.length - 1; index >= 0; index--) {
      const spark = sparks[index];
      spark.life -= dt;
      if (spark.life <= 0) { sparks.splice(index, 1); continue; }
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.vy += 62 * dt;
      ctx.globalAlpha = spark.life / spark.max;
      ctx.fillStyle = spark.color;
      ctx.fillRect(spark.x, spark.y, spark.size, spark.size);
    }
    if (popup) {
      popup.life -= dt;
      if (popup.life <= 0) popup = undefined;
      else {
        ctx.textAlign = 'center';
        ctx.font = '800 16px system-ui';
        ctx.globalAlpha = Math.min(1, popup.life / .23);
        ctx.fillStyle = popup.color;
        ctx.shadowColor = ART.ink;
        ctx.shadowBlur = 6;
        ctx.fillText(popup.label, popup.x, popup.y - (reducedMotion.matches ? 18 : 55 * (.86 - popup.life)));
      }
    }
    ctx.restore();
  }

  return { resize, setAnchor, render, burst, clearEffects };
}
