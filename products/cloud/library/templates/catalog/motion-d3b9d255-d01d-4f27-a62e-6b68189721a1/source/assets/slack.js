window.SlackFilm = (() => {
  const clamp = value => Math.max(0, Math.min(1, value));
  const mix = (a, b, p) => a + (b - a) * p;
  const smooth = value => { const p = clamp(value); return p * p * (3 - 2 * p); };
  const out = value => 1 - Math.pow(1 - clamp(value), 3);
  const radians = degrees => degrees * Math.PI / 180;
  const oldColors = ['#88d2dd', '#e8b02a', '#dd1956', '#61c19f'];
  const orbitAngle = [[18, -102], [22, -45], [30, 83], [34, 160], [38, 192], [44, 222], [50, 225]];
  const orbitRadius = [[18, 86], [30, 81], [34, 46], [38, 84], [42, 112], [50, 104.65]];
  const markTravel = [[72, 0], [75, 24], [80, 147], [84, 223], [90, 258], [98, 276], [105, 278]];
  const loopTravel = [[225, 0], [228, 20], [230, 70], [232, 176], [234, 290], [236, 339], [239, 360]];

  function curve(keys, frame) {
    if (frame <= keys[0][0]) return keys[0][1];
    if (frame >= keys[keys.length - 1][0]) return keys[keys.length - 1][1];
    const index = keys.findIndex((key, i) => i < keys.length - 1 && frame >= key[0] && frame < keys[i + 1][0]);
    const a = keys[index];
    const b = keys[index + 1];
    const before = keys[Math.max(0, index - 1)];
    const after = keys[Math.min(keys.length - 1, index + 2)];
    const span = b[0] - a[0];
    const p = (frame - a[0]) / span;
    const tangentA = (b[1] - before[1]) / (b[0] - before[0]);
    const tangentB = (after[1] - a[1]) / (after[0] - a[0]);
    return (2 * p ** 3 - 3 * p * p + 1) * a[1]
      + (p ** 3 - 2 * p * p + p) * span * tangentA
      + (-2 * p ** 3 + 3 * p * p) * b[1]
      + (p ** 3 - p * p) * span * tangentB;
  }

  function interpolateColor(a, b, p) {
    const channels = color => color.match(/[a-f\d]{2}/gi).map(part => parseInt(part, 16));
    return '#' + channels(a).map((value, index) => Math.round(mix(value, channels(b)[index], p)).toString(16).padStart(2, '0')).join('');
  }

  function create(root, defaults) {
    const canvas = root.querySelector('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    const wordCanvas = document.createElement('canvas');
    wordCanvas.width = 501;
    wordCanvas.height = 157;
    const wordCtx = wordCanvas.getContext('2d');
    const defaultWordPath = new Path2D(window.SlackWordmark.paths.join(' '));
    const ready = document.fonts.load('900 210px Inter');

    function capsule(x, y, width, height, rotation, color) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotation);
      ctx.beginPath();
      ctx.roundRect(-width / 2, -height / 2, width, height, Math.min(width, height) / 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    }

    function bubble(x, y, radius, rotation, square, color) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rotation);
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      if (square > 0) ctx.fillRect(0, 0, radius * square, radius * square);
      ctx.restore();
    }

    function oldMark(x, y, settings, frame = 0) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(settings.logoScale, settings.logoScale);
      ctx.globalCompositeOperation = 'multiply';
      const collapse = smooth((frame - 10) / 8);
      const locations = [[0, -40], [40, 0], [0, 40], [-40, 0]];
      const rotation = radians(-18);
      locations.forEach(([localX, localY], index) => {
        const startX = localX * Math.cos(rotation) - localY * Math.sin(rotation);
        const startY = localX * Math.sin(rotation) + localY * Math.cos(rotation);
        const angle = radians(-102 + index * 90);
        const x = mix(startX, Math.cos(angle) * 86 * settings.orbitScale, collapse);
        const y = mix(startY, Math.sin(angle) * 86 * settings.orbitScale, collapse);
        capsule(x, y, mix(190, 34, collapse), 34, rotation + (index % 2) * Math.PI / 2 + collapse * Math.PI / 4, oldColors[index]);
      });
      ctx.restore();
    }

    function orbit(frame, settings) {
      const baseAngle = curve(orbitAngle, frame);
      const extra = (baseAngle + 102) * (settings.orbitSpin - 1) * (1 - smooth((frame - 40) / 10));
      const angle = baseAngle + extra;
      const radius = curve(orbitRadius, frame) * settings.orbitScale;
      const size = mix(17, 20, smooth((frame - 33) / 4));
      const newColors = [settings.cyan, settings.green, settings.yellow, settings.red];
      ctx.save();
      ctx.translate(475, 234);
      ctx.scale(settings.logoScale, settings.logoScale);
      for (let index = 0; index < 4; index++) {
        const theta = radians(angle + index * 90);
        const color = interpolateColor(oldColors[index], newColors[index], smooth((frame - 33) / 4));
        bubble(Math.cos(theta) * radius, Math.sin(theta) * radius, size, index * Math.PI / 2, smooth((frame - 39) / 5), color);
      }
      ctx.restore();
    }

    function newMark(x, y, settings, frame) {
      const expansion = out((frame - 52) / 6);
      const colors = [settings.cyan, settings.green, settings.yellow, settings.red];
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(settings.logoScale, settings.logoScale);
      colors.forEach((color, index) => {
        ctx.save();
        ctx.rotate(index * Math.PI / 2);
        const dotX = mix(-74 * settings.orbitScale, -24, expansion);
        const dotY = mix(-74 * settings.orbitScale, -74, expansion);
        const barX = mix(-74 * settings.orbitScale, -49, expansion);
        const barY = mix(-74 * settings.orbitScale, -24, expansion);
        capsule(barX, barY, mix(40, 90, expansion), 40, 0, color);
        bubble(dotX, dotY, 20, 0, 1, color);
        ctx.restore();
      });
      ctx.restore();
    }

    function paintWord(settings) {
      wordCtx.clearRect(0, 0, 501, 157);
      wordCtx.fillStyle = settings.foreground;
      if (settings.brand === 'slack') {
        wordCtx.fill(defaultWordPath, 'evenodd');
      } else {
        wordCtx.font = '900 210px Inter, sans-serif';
        wordCtx.textBaseline = 'alphabetic';
        const metrics = wordCtx.measureText(settings.brand);
        const width = Math.max(1, metrics.width);
        const height = Math.max(1, metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent);
        const scale = Math.min(501 / width, 157 / height);
        wordCtx.save();
        wordCtx.translate((501 - width * scale) / 2, 157 - metrics.actualBoundingBoxDescent * scale);
        wordCtx.scale(scale, scale);
        wordCtx.fillText(settings.brand, 0, 0);
        wordCtx.restore();
      }
    }

    function wordmark(frame, x, y, settings) {
      if (frame < 74) return;
      paintWord(settings);
      const width = mix(.15, 1, out((frame - 74) / 22));
      const gap = mix(116, 145, out((frame - 90) / 15)) * settings.logoScale;
      const left = x + gap;
      const top = y - 90;
      ctx.save();
      ctx.translate(left, top);
      ctx.scale(width * settings.wordScale, settings.wordScale);
      ctx.translate(-102 * (1 - out((frame - 81) / 4)), 0);
      const boundaries = [0, 102, 147, 270, 389, 501];
      const starts = [83, 74, 78, 77, 74];
      boundaries.slice(0, -1).forEach((start, index) => {
        const end = boundaries[index + 1];
        const progress = clamp((frame - starts[index]) / 9);
        const edge = -30 + 225 * out(progress);
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(start, -1);
        ctx.lineTo(end, -1);
        ctx.lineTo(end, edge - 35);
        ctx.lineTo(start, edge + 35);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(wordCanvas, 0, 0);
        ctx.restore();
      });
      ctx.restore();
    }

    function draw(time) {
      const frame = Math.min(239, Math.max(0, Math.floor(time * 30 + .0001)));
      const settings = { ...defaults, ...(window.__hyperframes?.getVariables?.() || {}) };
      ctx.fillStyle = settings.background;
      ctx.fillRect(0, 0, 950, 468);
      if (frame < 18) oldMark(475, 234, settings, frame);
      else if (frame < 50) orbit(frame, settings);
      else {
        const x = 475 - curve(markTravel, frame);
        const pan = curve(loopTravel, frame);
        newMark(x, 234 - pan, settings, frame);
        wordmark(frame, x, 234 - pan, settings);
        if (frame > 225) oldMark(475, 234 + 360 - pan, settings);
      }
      root.dataset.activeBrand = settings.brand;
      root.dataset.activeCyan = settings.cyan;
      root.dataset.activeLogoScale = String(settings.logoScale);
      root.dataset.frame = String(frame);
    }
    root.captureFrame = () => canvas.toDataURL();
    return { ready, draw };
  }
  return { create };
})();
