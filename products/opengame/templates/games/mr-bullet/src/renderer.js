import { BOARD, PALETTE, WORLD } from './config.js';

const { width: W, height: H } = WORLD;
const { left, top, right, bottom } = BOARD;
const { amber, ivory, steel, cyan, rose } = PALETTE;
const TAU = Math.PI * 2;

export function createRenderer(canvas) {
  const g = canvas.getContext('2d');
  const plate = document.createElement('canvas');
  plate.width = W;
  plate.height = H;
  const p = plate.getContext('2d');
  const image = new Image();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const particles = [];
  const labels = [];
  const trail = [];
  let shake = 0;
  let clock = 0;
  let previous = null;
  let needsPlate = true;

  image.onload = () => { needsPlate = true; };
  image.src = './assets/bg.jpg';

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(rect.width * ratio));
    canvas.height = Math.max(1, Math.round(rect.height * ratio));
  }

  function linear(ctx, x, y, endX, endY, ...colors) {
    const gradient = ctx.createLinearGradient(x, y, endX, endY);
    colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
    return gradient;
  }

  function radial(ctx, x, y, radius, inner, outer) {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, inner);
    gradient.addColorStop(1, outer);
    return gradient;
  }

  function rect(ctx, x, y, w, h, r, fill, stroke) {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
  }

  function circle(ctx, x, y, r, fill, stroke, weight = 1) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.lineWidth = weight; ctx.strokeStyle = stroke; ctx.stroke(); ctx.lineWidth = 1; }
  }

  function line(ctx, x, y, a, b, color, weight = 1) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(a, b);
    ctx.lineWidth = weight;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.lineWidth = 1;
  }

  function type(ctx, value, x, y, size, color, weight = 700, align = 'left') {
    ctx.font = `${weight} ${size}px system-ui, sans-serif`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  }

  function paintPlate() {
    needsPlate = false;
    p.fillStyle = linear(p, 0, 0, W, H, '#192a37', '#335259', '#161e27');
    p.fillRect(0, 0, W, H);
    if (image.naturalWidth) {
      const scale = Math.max(W / image.naturalWidth, H / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      p.drawImage(image, (W - w) / 2, (H - h) * .34, w, h);
    }
    p.fillStyle = linear(p, 0, 0, W, H, '#0c1623f5', '#142e3bbe', '#11151cf5');
    p.fillRect(0, 0, W, H);
    p.fillStyle = radial(p, 992, 264, 580, '#eaa86b48', '#eaa86b00');
    p.fillRect(0, 0, W, H);

    p.save();
    p.shadowColor = '#04090bcf';
    p.shadowBlur = 34;
    p.shadowOffsetY = 15;
    rect(p, left - 21, top - 20, right - left + 42, bottom - top + 40, 17, '#0b131b');
    p.restore();
    rect(p, left - 21, top - 20, right - left + 42, bottom - top + 40, 17,
      linear(p, 0, top - 20, 0, bottom + 20, '#45626d', '#182833', '#293c48'), '#66818d77');
    rect(p, left, top, right - left, bottom - top, 4,
      linear(p, left, top, right, bottom, '#192b36', '#101d27', '#203039'), '#060d13');

    for (let x = left + 22; x < right; x += 26) line(p, x, top + 2, x, bottom - 2, '#86bec716');
    for (let y = top + 20; y < bottom; y += 26) line(p, left + 2, y, right - 2, y, '#86bec716');
    for (let x = left + 22; x < right; x += 104) {
      for (let y = top + 20; y < bottom; y += 104) {
        line(p, x - 3, y, x + 3, y, '#99d0d64c');
        line(p, x, y - 3, x, y + 3, '#99d0d64c');
      }
    }

    for (const y of [top - 2, bottom + 2]) {
      const railGlow = linear(p, left, y, right, y, '#de9b5e55', '#f9c386', '#de9b5e55');
      line(p, left + 13, y, right - 13, y, railGlow, 3);
      for (let i = 0; i < 10; i++) {
        const x = left + 55 + i * 115;
        rect(p, x, y - 1, 28, 2, 1, '#ffe2a4a9');
      }
    }
    for (const x of [left - 2, right + 2]) line(p, x, top + 14, x, bottom - 14, '#7ecac78f', 3);
    for (const x of [left - 10, right + 10]) {
      for (const y of [top - 9, bottom + 9]) {
        circle(p, x, y, 5, '#101921', '#9bb1b67a');
        line(p, x - 2, y + 1, x + 2, y - 1, '#b2c7ca8a');
      }
    }
    type(p, 'RICOCHET  /  FIELD ARRAY', W / 2, top - 11, 9, '#ced3c5', 800, 'center');
  }

  function block([x, y, width, height, reflector]) {
    const tone = reflector ? steel : '#c88c74';
    g.save();
    g.shadowColor = '#050b10da';
    g.shadowBlur = 16;
    g.shadowOffsetY = 8;
    rect(g, x, y, width, height, 7, '#0b141c');
    g.restore();
    rect(g, x, y, width, height, 7,
      linear(g, x, y, x, y + height, reflector ? '#3d8e88' : '#4a393a', '#1a2d35', '#14202a'), tone);
    rect(g, x + 5, y + 5, width - 10, height - 10, 4, '#0b151d55', '#b8e2db34');
    g.save();
    g.beginPath();
    g.roundRect(x + 7, y + 7, width - 14, height - 14, 3);
    g.clip();
    for (let i = -height; i < width + height; i += 15) {
      line(g, x + i, y + height, x + i + height, y, reflector ? '#8ff9d425' : '#e69d6b24', 4);
    }
    g.restore();
    for (const side of [x + 6, x + width - 6]) circle(g, side, y + height - 6, 2, tone);
    line(g, x + 8, y + 2, x + width - 8, y + 2, '#fff4d078');
  }

  function cell({ x, y, lit, banks }, phase) {
    const tone = lit ? cyan : amber;
    const pulse = reduced.matches ? 0 : Math.sin(clock * 3 + x * .012) * .08;
    circle(g, x, y, 54, radial(g, x, y, 54, lit ? '#5df9d94f' : '#ffc56c35', '#00000000'));
    circle(g, x, y + 4, 25, '#030a11a3');
    circle(g, x, y, 23, linear(g, x, y - 25, x, y + 23, '#6c8390', '#18232d', '#364854'), '#abb8b8');
    circle(g, x, y, 18, radial(g, x - 3, y - 5, 22, lit ? '#8cffd5' : '#ae6b39', '#311e24'), tone, 1.6);
    circle(g, x, y, 11, radial(g, x - 3, y - 4, 17, '#fff4c5', lit ? '#119f90' : '#c16a32'));
    circle(g, x - 5, y - 5, 3, '#fffce6');
    if (banks && !lit) {
      for (let i = 0; i < banks; i++) circle(g, x, y, 28 + 5 * i, null, '#ffc478b8');
    }
    g.save();
    g.translate(x, y);
    g.rotate(phase + (reduced.matches ? 0 : clock * .65));
    g.globalAlpha = .75 + pulse;
    for (let i = 0; i < 3; i++) {
      g.beginPath();
      g.arc(0, 0, banks && !lit ? 37 : 29, i * TAU / 3, i * TAU / 3 + .33);
      g.strokeStyle = tone;
      g.lineWidth = 2;
      g.stroke();
    }
    g.restore();
  }

  function launcher(state) {
    const { x, y, angle, orb } = state;
    circle(g, x, y + 6, 29, '#040c14c9');
    circle(g, x, y, 28, linear(g, x, y - 28, x, y + 28, '#aad0d3', '#283f4e', '#13252f'), '#96b8bd');
    circle(g, x, y, 21, '#142630', '#6a9f9d', 2);
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    rect(g, 5, -8, 30, 16, 5, linear(g, 0, -8, 0, 8, '#bed7d5', '#41656f', '#274553'), '#8caeb0');
    rect(g, 10, -2, 22, 4, 2, orb ? '#5c757b' : cyan);
    g.restore();
    circle(g, x, y, 10, radial(g, x - 2, y - 4, 16, orb ? '#bdcbd0' : '#e1ffec', '#37746e'), cyan);
  }

  function guide(points) {
    for (let i = 1; i < points.length; i++) {
      const [x, y] = points[i - 1];
      const [a, b] = points[i];
      const distance = Math.hypot(a - x, b - y);
      for (let at = i === 1 ? 42 : 12; at < distance; at += 15) {
        circle(g, x + (a - x) * at / distance, y + (b - y) * at / distance, i === 1 ? 2.3 : 1.7,
          i === 1 ? '#cefdebaf' : '#ffd58690');
      }
    }
    if (points.length > 2) circle(g, ...points[1], 6, null, amber, 2);
  }

  function glowOrb(x, y, radius = 7) {
    circle(g, x, y, radius * 4, radial(g, x, y, radius * 4, '#b2ffe87e', '#74ffd600'));
    circle(g, x, y, radius, radial(g, x - radius * .25, y - radius * .35, radius * 1.4, '#ffffff', '#6dedc2'));
  }

  function titleScene() {
    const x = 941;
    const y = 365;
    const t = reduced.matches ? 0 : clock;
    circle(g, x, y, 330, radial(g, x, y, 330, '#60cfbb32', '#63cfc400'));
    circle(g, x, y, 195, '#132b34', '#a4aaa161', 2);
    circle(g, x, y, 180, linear(g, x - 180, y - 100, x + 180, y + 175, '#59767e', '#203945', '#10212a'), '#7fadb0', 2);
    circle(g, x, y, 164, radial(g, x, y, 187, '#285859', '#101d28'), '#7be4cf6c', 2);
    circle(g, x, y, 130, null, '#85c5bf60');
    circle(g, x, y, 100, null, '#85c5bf57');
    for (let i = 0; i < 60; i++) {
      const a = i * TAU / 60;
      const r = i % 5 ? 150 : 143;
      line(g, x + Math.cos(a) * r, y + Math.sin(a) * r, x + Math.cos(a) * 158, y + Math.sin(a) * 158,
        i % 5 ? '#9dd6cb59' : '#e6bd8e', i % 5 ? 1 : 2);
    }
    for (let i = 0; i < 4; i++) {
      const angle = i * TAU / 4 + t * .24;
      g.beginPath();
      g.arc(x, y, 116, angle, angle + .9);
      g.strokeStyle = i % 2 ? steel : amber;
      g.lineWidth = 5;
      g.stroke();
      g.lineWidth = 1;
    }
    const sweep = { x: x + Math.cos(t * .95) * 135, y: y + Math.sin(t * .95) * 135 };
    line(g, x, y, sweep.x, sweep.y, '#80ffdc4c');
    glowOrb(sweep.x, sweep.y, 5);
    circle(g, x, y, 73, radial(g, x, y, 73, '#ffe0a48a', '#ffb15c00'));
    circle(g, x, y, 42, linear(g, x - 40, y - 22, x + 40, y + 34, '#fff4c9', '#f9b65b', '#9a482d'), '#fff8d5', 2);
    g.beginPath();
    g.ellipse(x - 10, y - 15, 19, 10, -.48, 0, TAU);
    g.fillStyle = '#fff6dbbf';
    g.fill();
    circle(g, x, y, 51, null, '#ffd08c8e');
    const route = [[548, 495], [750, top], [1040, bottom], [1188, 391]];
    for (let i = 1; i < route.length; i++) {
      const [a, b] = route[i - 1];
      const [c, d] = route[i];
      line(g, a, b, c, d, '#ffc8883c', 7);
      line(g, a, b, c, d, '#ffda9bc9', 1.5);
      circle(g, a, b, 4, amber);
    }
    const lengths = route.slice(1).map(([x, y], i) => Math.hypot(x - route[i][0], y - route[i][1]));
    let offset = (t * 420 + 115) % lengths.reduce((total, distance) => total + distance, 0);
    for (const [i, length] of lengths.entries()) {
      if (offset <= length) {
        const [[a, b], [c, d]] = route.slice(i, i + 2);
        glowOrb(a + (c - a) * offset / length, b + (d - b) * offset / length);
        break;
      }
      offset -= length;
    }
  }

  function effect(event) {
    if (event.type === 'reset') {
      particles.length = labels.length = trail.length = 0;
      previous = null;
      shake = 0;
      return;
    }
    const style = {
      cell: [cyan, 32, 210, .46, 5],
      bank: [amber, 12, 135, .25, 2],
      launch: [ivory, 10, 115, .18, 1],
      absorb: [rose, 15, 145, .28, 3],
    }[event.type];
    if (!style) return;
    const [color, count, speed, life, amount] = style;
    if (!reduced.matches) {
      shake = Math.max(shake, amount);
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * TAU;
        const force = speed * (.28 + Math.random() * .72);
        particles.push({ x: event.x, y: event.y, dx: Math.cos(angle) * force, dy: Math.sin(angle) * force,
          color, size: 1.1 + Math.random() * 2.6, life, total: life });
      }
    }
    if (event.points) labels.push({ x: Math.min(event.x, right - 75), y: event.y - 29, life: 1.1,
      text: '+' + event.points, combo: event.combo });
  }

  function draw(state, points, dt) {
    const active = state.phase !== 'paused';
    const step = active ? dt : 0;
    clock += step;
    if (needsPlate) paintPlate();
    g.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    g.drawImage(plate, 0, 0);
    g.save();
    shake *= Math.pow(.001, step);
    if (step && shake > .15) g.translate(Math.sin(clock * 170) * shake, Math.cos(clock * 194) * shake * .55);
    if (state.phase === 'ready') {
      titleScene();
    } else {
      state.level.blocks.forEach(block);
      state.cells.forEach((target, index) => cell(target, index));
      if (points) guide(points);
      launcher(state);
      const { orb } = state;
      if (orb && step && !reduced.matches) {
        const last = trail.at(-1);
        if (!last || Math.hypot(last.x - orb.x, last.y - orb.y) > 3) trail.push({ x: orb.x, y: orb.y, life: .16 });
      }
      for (let i = trail.length - 1; i >= 0; i--) {
        const dot = trail[i];
        dot.life -= step;
        if (dot.life <= 0) { trail.splice(i, 1); continue; }
        g.globalAlpha = dot.life / .21;
        circle(g, dot.x, dot.y, 2 + dot.life * 27, cyan);
      }
      g.globalAlpha = 1;
      if (orb) {
        if (previous && previous.banks === orb.banks && !reduced.matches) {
          line(g, previous.x, previous.y, orb.x, orb.y, '#c8ffedb3', 4);
        }
        glowOrb(orb.x, orb.y);
      }
      previous = orb ? { x: orb.x, y: orb.y, banks: orb.banks } : null;
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const dot = particles[i];
      dot.life -= step;
      if (dot.life <= 0) { particles.splice(i, 1); continue; }
      dot.x += dot.dx * step;
      dot.y += dot.dy * step;
      dot.dy += 170 * step;
      g.globalAlpha = dot.life / dot.total;
      circle(g, dot.x, dot.y, dot.size, dot.color);
    }
    for (let i = labels.length - 1; i >= 0; i--) {
      const label = labels[i];
      label.life -= step;
      if (label.life <= 0) { labels.splice(i, 1); continue; }
      if (!reduced.matches) label.y -= step * 25;
      g.globalAlpha = Math.min(1, label.life * 4);
      g.shadowColor = '#060f15';
      g.shadowBlur = 9;
      type(g, label.text, label.x, label.y, 23, ivory, 900, 'center');
      if (label.combo > 1) type(g, `×${label.combo} COMBO`, label.x, label.y + 20, 12, cyan, 800, 'center');
    }
    g.restore();
  }

  return { resize, draw, effect };
}
