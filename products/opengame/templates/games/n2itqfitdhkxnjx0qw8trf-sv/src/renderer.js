import { PALETTES, SETTINGS, STAGES } from './config.js';

const TAU = Math.PI * 2;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function random(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function branchShape(stage, id) {
  const roll = random(id * 709 + 337);
  const layers = Array.from({ length: 8 }, () => []);
  let extent = 1.12;
  function branch(depth, x, y, angle, length) {
    const endX = x + Math.cos(angle) * length;
    const endY = y + Math.sin(angle) * length;
    extent = Math.max(extent, Math.hypot(endX, endY));
    const bend = (roll() - .5) * length * .50;
    layers[depth].push({
      x, y, endX, endY, cx: (x + endX) / 2 - Math.sin(angle) * bend,
      cy: (y + endY) / 2 + Math.cos(angle) * bend, bud: roll(),
    });
    if (depth === layers.length - 1) return;
    const fork = stage.fork * (.72 + roll() * .55);
    const drift = stage.twist * (.42 + depth * .09);
    branch(depth + 1, endX, endY, angle + drift + fork, length * stage.taper * (.89 + roll() * .22));
    if (depth < 5 || roll() > .19) {
      branch(depth + 1, endX, endY, angle + drift - fork * .76, length * stage.taper * (.83 + roll() * .24));
    }
  }
  branch(0, 0, 0, 0, .34);
  return { layers, scale: 1.12 / extent };
}

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  const bg = backdrop.getContext('2d');
  const poster = new Image();
  const shapes = new WeakMap();
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const dust = random(932);
  const stars = Array.from({ length: 145 }, () => [dust(), dust(), dust(), dust()]);
  let width = 1, height = 1, ratio = 1;
  poster.addEventListener('load', paintBackdrop);
  poster.src = './assets/bg.jpg';

  function paintBackdrop() {
    bg.setTransform(ratio, 0, 0, ratio, 0, 0);
    const base = bg.createLinearGradient(0, 0, width, height);
    base.addColorStop(0, '#071018');
    base.addColorStop(.55, '#060b12');
    base.addColorStop(1, '#080e15');
    bg.fillStyle = base;
    bg.fillRect(0, 0, width, height);
    if (poster.complete && poster.naturalWidth) {
      const scale = Math.max(width / poster.naturalWidth, height / poster.naturalHeight);
      const w = poster.naturalWidth * scale;
      const h = poster.naturalHeight * scale;
      bg.globalAlpha = .34;
      bg.drawImage(poster, (width - w) / 2, (height - h) / 2, w, h);
      bg.globalAlpha = 1;
    }
    const vignette = bg.createRadialGradient(width / 2, height * .48, height * .12, width / 2, height * .48, Math.max(width, height) * .65);
    vignette.addColorStop(0, '#02090b03');
    vignette.addColorStop(1, '#02070be8');
    bg.fillStyle = vignette;
    bg.fillRect(0, 0, width, height);
  }

  function resize() {
    width = Math.max(1, canvas.clientWidth);
    height = Math.max(1, canvas.clientHeight);
    ratio = Math.min(window.devicePixelRatio || 1, SETTINGS.maxPixelRatio);
    canvas.width = backdrop.width = Math.round(width * ratio);
    canvas.height = backdrop.height = Math.round(height * ratio);
    paintBackdrop();
  }

  function glow(x, y, radius, color, alpha) {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, color + '00');
    ctx.globalAlpha = alpha;
    ctx.fillStyle = gradient;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    ctx.globalAlpha = 1;
  }

  function ring(radius) {
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TAU);
    ctx.stroke();
  }

  function reticle(radius, color, time) {
    ctx.lineWidth = 1;
    ctx.strokeStyle = color + '22';
    ring(radius * 1.04);
    ctx.strokeStyle = color + '2e';
    ring(radius * .94);
    ctx.strokeStyle = color + '1b';
    ring(radius * .66);
    ctx.save();
    ctx.rotate(time * .07);
    ctx.beginPath();
    for (let index = 0; index < 72; index++) {
      const angle = TAU * index / 72;
      const start = radius * (index % 6 === 0 ? .981 : 1.007);
      ctx.moveTo(Math.cos(angle) * start, Math.sin(angle) * start);
      ctx.lineTo(Math.cos(angle) * radius * 1.032, Math.sin(angle) * radius * 1.032);
    }
    ctx.strokeStyle = color + '59';
    ctx.stroke();
    ctx.restore();
    ctx.beginPath();
    for (let index = 0; index < 4; index++) {
      const angle = index * Math.PI / 2;
      ctx.moveTo(Math.cos(angle) * radius * .11, Math.sin(angle) * radius * .11);
      ctx.lineTo(Math.cos(angle) * radius * 1.12, Math.sin(angle) * radius * 1.12);
    }
    ctx.strokeStyle = color + '26';
    ctx.stroke();
  }

  function drawTree(tree, stage, palette, radius, time, preview) {
    if (!shapes.has(tree)) shapes.set(tree, branchShape(stage, tree.id));
    const { layers, scale } = shapes.get(tree);
    const span = radius * scale;
    const opacity = (1 - tree.fade) ** 1.65;
    const growth = preview ? .87 + Math.sin(time * 1.2) * .053 : .055 + tree.opening * .945;
    const phase = growth * (layers.length + 1);
    ctx.save();
    ctx.rotate(tree.angle + (preview ? Math.sin(time * .55) * .055 : 0));
    ctx.lineCap = 'round';

    layers.forEach((layer, depth) => {
      const progress = clamp(phase - depth, 0, 1);
      if (!progress) return;
      const thickness = Math.max(.55, span * .023 * .69 ** depth);
      ctx.beginPath();
      for (let arm = 0; arm < SETTINGS.arms; arm++) {
        for (const { x, y, endX, endY, cx, cy } of layer) {
          const curveX = x + (cx - x) * progress;
          const curveY = y + (cy - y) * progress;
          const tailX = cx + (endX - cx) * progress;
          const tailY = cy + (endY - cy) * progress;
          ctx.moveTo(x * span, y * span);
          ctx.quadraticCurveTo(
            curveX * span, curveY * span,
            (curveX + (tailX - curveX) * progress) * span,
            (curveY + (tailY - curveY) * progress) * span,
          );
        }
        ctx.rotate(TAU / SETTINGS.arms);
      }
      ctx.strokeStyle = palette.root;
      ctx.globalAlpha = opacity * .10;
      ctx.lineWidth = thickness + 7;
      ctx.stroke();
      ctx.globalAlpha = opacity * .24;
      ctx.lineWidth = thickness + 2.4;
      ctx.stroke();
      ctx.globalAlpha = opacity * (.94 - depth * .045);
      ctx.strokeStyle = depth < 3 ? palette.flare : palette.tip;
      ctx.lineWidth = thickness;
      ctx.stroke();

      if (depth >= 3 && progress > .92) {
        ctx.fillStyle = palette.tip;
        ctx.globalAlpha = opacity * (.52 + Math.sin(time * 2.1 + depth) * .18);
        for (let arm = 0; arm < SETTINGS.arms; arm++) {
          ctx.beginPath();
          for (const { endX, endY, bud } of layer) {
            if (bud < .68) continue;
            const x = endX * span;
            const y = endY * span;
            const size = .65 + bud * (depth < 6 ? 1 : .5);
            ctx.moveTo(x + size, y);
            ctx.arc(x, y, size, 0, TAU);
          }
          ctx.fill();
          ctx.rotate(TAU / SETTINGS.arms);
        }
      }
    });
    ctx.restore();
  }

  function drawEffects(effects, palette, radius, x, y) {
    for (const effect of effects) {
      const age = effect.age;
      const roll = random(effect.id + 18);
      const px = clamp(x + effect.x * radius * .68, 38, width - 38);
      const py = clamp(y + effect.z * radius * .65, 130, height - 95);
      if (age < .65 && !reduceMotion.matches) {
        ctx.fillStyle = palette.tip;
        ctx.globalAlpha = 1 - age / .65;
        for (let index = 0; index < (effect.bloom ? 36 : 15); index++) {
          const angle = roll() * TAU;
          const distance = age * (30 + roll() * (effect.bloom ? 240 : 120));
          const size = .7 + roll() * 2;
          ctx.fillRect(px + Math.cos(angle) * distance, py + Math.sin(angle) * distance, size, size);
        }
        ctx.save();
        ctx.translate(px, py);
        ctx.lineWidth = 1;
        ctx.strokeStyle = palette.flare;
        ring(8 + age * (effect.bloom ? 160 : 67));
        ctx.restore();
      }
      ctx.globalAlpha = Math.min(age * 20, 1 - age);
      ctx.font = '750 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = palette.tip;
      ctx.shadowColor = '#020507';
      ctx.shadowBlur = 6;
      const rise = reduceMotion.matches ? 0 : age * 39;
      const text = effect.bloom ? 'BLOOM +' + effect.points : '+' + effect.points + (effect.combo > 1 ? '  ×' + effect.combo : '');
      ctx.fillText(text, px, py - 12 - rise);
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = 1;
  }

  function draw(game) {
    const stage = STAGES[game.level];
    const palette = PALETTES[stage.palette];
    const preview = game.phase === 'ready';
    const wide = width / height >= 1.25 && (width >= 760 || height <= 520);
    const radius = Math.max(24, wide ? Math.min(height * .40, width * .267) : Math.min(width * .427, height * (preview ? .21 : .33)));
    const x = width * (preview && wide ? .694 : .5);
    const y = height * (preview ? (wide ? .515 : .53) : .50);
    const time = reduceMotion.matches ? 0 : game.clock;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.drawImage(backdrop, 0, 0, width, height);
    glow(x, y, radius * 1.6, palette.haze, .55);
    glow(x, y, radius * .72, palette.haze, .34);

    for (const [sx, sy, size, twinkle] of stars) {
      ctx.fillStyle = twinkle > .75 ? palette.tip : palette.flare;
      ctx.globalAlpha = (.075 + size * .22) * (.72 + Math.sin(time * .8 + twinkle * 20) * .28);
      ctx.fillRect(sx * width, sy * height, size * 1.8 + .4, size * 1.8 + .4);
    }
    ctx.globalAlpha = 1;

    const impact = reduceMotion.matches ? undefined : game.effects.find(effect => effect.bloom && effect.age < .24);
    const kick = impact ? (1 - impact.age / .24) * 4 : 0;
    ctx.save();
    ctx.translate(x + Math.sin(time * 82) * kick, y + Math.cos(time * 97) * kick);
    reticle(radius, palette.flare, time);
    for (const tree of game.fading) drawTree(tree, stage, palette, radius, time, false);
    drawTree(game.tree, stage, palette, radius, time, preview);
    glow(0, 0, 24 + kick * 4, palette.flare, .64);
    glow(0, 0, 6, palette.tip, .98);
    ctx.restore();
    drawEffects(game.effects, palette, radius, x, y);
  }

  resize();
  return { draw, resize };
}
