/*
 * Editable optical artwork for the Framer prism shot.
 * Coordinates are authored against the 1280 × 720 composition.
 * Every band, refraction and glass surface is drawn from paths and gradients.
 */
(() => {
  const canvas = document.getElementById('glass-art');
  const front = document.getElementById('glass-flare');
  const ctx = canvas.getContext('2d');
  const fx = front.getContext('2d');
  const W = 1280, H = 720;
  const materials = {};
  let currentFrame = 0;
  const clamp = v => Math.max(0, Math.min(1, v));
  const smooth = v => {
    const q = clamp(v);
    return q * q * (3 - 2 * q);
  };
  const mix = (a, b, p) => a + (b - a) * p;
  const gauss = (x, center, width) => Math.exp(-(((x - center) / width) ** 2));
  const anchors = [
    [0, 1330], [10, 1220], [24, 1064], [38, 960],
    [49, 890], [60, 810], [72, 755], [82, 775],
    [94, 815], [105, 850], [115, 870],
  ];
  function interpolate(frame, entries) {
    for (let i = 1; i < entries.length; i++) {
      if (frame <= entries[i][0]) {
        const [f0, v0] = entries[i - 1];
        const [f1, v1] = entries[i];
        return mix(v0, v1, (frame - f0) / (f1 - f0));
      }
    }
    return entries.at(-1)[1];
  }
  const rgb = (r, g, b, a = 1) => `rgba(${r},${g},${b},${a})`;

  function halo(g, x, y, rx, ry, color, alpha) {
    g.save();
    g.translate(x, y);
    g.scale(rx, ry);
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    grad.addColorStop(0, color.replace('@', String(alpha)));
    grad.addColorStop(0.27, color.replace('@', String(alpha * .55)));
    grad.addColorStop(0.6, color.replace('@', String(alpha * .17)));
    grad.addColorStop(1, color.replace('@', '0'));
    g.fillStyle = grad;
    g.beginPath();
    g.arc(0, 0, 1, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  function pathFrom(g, x0, x1, fn) {
    g.beginPath();
    let first = true;
    for (let x = x0; x <= x1 + 12; x += 12) {
      const xx = Math.min(x, x1);
      const yy = fn(xx);
      if (first) { g.moveTo(xx, yy); first = false; }
      else g.lineTo(xx, yy);
    }
  }
  function stroke(g, x0, x1, fn, palette, width, blur = 0, alpha = 1) {
    if (x1 <= x0) return;
    g.save();
    g.globalCompositeOperation = 'screen';
    g.globalAlpha = alpha;
    if (blur) g.filter = `blur(${blur}px)`;
    const grad = g.createLinearGradient(x0, 0, x1, 0);
    for (const [at, color] of palette) grad.addColorStop(at, color);
    g.strokeStyle = grad;
    g.lineWidth = width;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    pathFrom(g, x0, x1, fn);
    g.stroke();
    g.restore();
  }
  function lensShape(g, x, y, rx, ry, skew = 0) {
    g.beginPath();
    g.moveTo(x - rx, y - ry * .82);
    g.bezierCurveTo(x - rx * .75 + skew, y - ry * 1.1, x + rx * .65, y - ry, x + rx, y - ry * .36);
    g.bezierCurveTo(x + rx * 1.14, y, x + rx, y + ry * .72, x + rx * .56, y + ry);
    g.bezierCurveTo(x - rx * .55, y + ry * 1.05, x - rx * .95, y + ry * .83, x - rx, y + ry * .38);
    g.bezierCurveTo(x - rx * 1.05, y, x - rx * 1.05, y - ry * .48, x - rx, y - ry * .82);
    g.closePath();
  }
  function drawMaterial(g, name, x, y, width, height, alpha = 1) {
    const material = materials[name];
    if (!material || width <= 0 || alpha <= 0) return;
    g.save();
    g.globalCompositeOperation = 'screen';
    g.globalAlpha = alpha;
    g.drawImage(material, x, y, width, height);
    g.restore();
  }
  function glassCap(g, left, frame) {
    if (left > W + 65) return;
    const x = left + 53;
    const y = 359;
    const rx = 59, ry = 57;
    g.save();
    lensShape(g, x, y, rx, ry, 5);
    g.clip();
    const fill = g.createRadialGradient(x + 62, y - 4, 5, x + 18, y, 86);
    fill.addColorStop(0, '#2a6fbd');
    fill.addColorStop(.13, '#001326');
    fill.addColorStop(.46, '#01060f');
    fill.addColorStop(.78, '#040c21');
    fill.addColorStop(1, '#03030b');
    g.fillStyle = fill;
    g.fillRect(left - 8, 297, 130, 128);
    const glint = g.createLinearGradient(left, 0, left + 120, 0);
    glint.addColorStop(0, rgb(14, 37, 64, .15));
    glint.addColorStop(.22, rgb(77, 189, 255, .13));
    glint.addColorStop(.58, rgb(0, 0, 0, 0));
    glint.addColorStop(.9, rgb(123, 228, 255, .18));
    glint.addColorStop(1, rgb(171, 229, 255, .42));
    g.fillStyle = glint;
    g.fillRect(left - 8, 297, 130, 128);
    g.globalCompositeOperation = 'screen';
    halo(g, left + 99, 350, 25, 47, 'rgba(69,175,255,@)', .26);
    halo(g, left + 43, 310, 20, 10, 'rgba(154,226,255,@)', .2);
    halo(g, left + 29, 408, 15, 11, 'rgba(175,231,255,@)', .4);
    halo(g, left + 106, 356, 10, 13, 'rgba(217,251,255,@)', .94);
    halo(g, left + 65, 409, 9, 7, 'rgba(189,232,255,@)', .8);
    halo(g, left + 82, 328, 7, 4, 'rgba(110,220,255,@)', .3);
    g.restore();

    g.save();
    g.globalCompositeOperation = 'screen';
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(left + 22, 307);
    g.bezierCurveTo(left + 71, 295, left + 113, 324, left + 111, 363);
    g.bezierCurveTo(left + 112, 389, left + 87, 411, left + 56, 416);
    const rim = g.createLinearGradient(left, 302, left + 116, 419);
    rim.addColorStop(0, rgb(80, 180, 250, .1));
    rim.addColorStop(.3, rgb(133, 222, 255, .38));
    rim.addColorStop(.65, rgb(145, 224, 255, .78));
    rim.addColorStop(1, rgb(60, 141, 245, .16));
    g.strokeStyle = rim;
    g.lineWidth = 2.4;
    g.shadowBlur = 12;
    g.shadowColor = '#49a8f5';
    g.stroke();
    g.beginPath();
    g.moveTo(left + 11, 313);
    g.bezierCurveTo(left - 4, 345, left + 1, 388, left + 19, 412);
    g.strokeStyle = rgb(110, 213, 255, .42);
    g.lineWidth = 1.2;
    g.shadowBlur = 5;
    g.stroke();
    g.restore();
  }
  function middleLens(g, frame, capX) {
    const fade = 1 - smooth((frame - 55) / 28);
    if (fade < .02) return;
    const x = 633 + 10 * smooth(frame / 40);
    const y = 361;
    g.save();
    g.globalAlpha = fade;
    g.globalCompositeOperation = 'screen';
    lensShape(g, x, y, 52, 50, 0);
    const fill = g.createLinearGradient(x - 52, 0, x + 55, 0);
    fill.addColorStop(0, rgb(2, 17, 33, .15));
    fill.addColorStop(.24, rgb(42, 149, 213, .35));
    fill.addColorStop(.48, rgb(146, 221, 248, .08));
    fill.addColorStop(.8, rgb(10, 41, 104, .38));
    fill.addColorStop(1, rgb(8, 29, 85, .08));
    g.fillStyle = fill;
    g.fill();
    g.strokeStyle = rgb(126, 225, 255, .45);
    g.lineWidth = 1.8;
    g.shadowBlur = 8;
    g.shadowColor = '#168de7';
    g.stroke();
    halo(g, x - 22, 356, 31, 64, 'rgba(73,208,255,@)', .64);
    halo(g, x - 33, 327, 20, 12, 'rgba(255,132,72,@)', .37);
    halo(g, x - 25, 400, 28, 9, 'rgba(255,171,92,@)', .31);
    halo(g, x + 6, 358, 13, 50, 'rgba(181,241,255,@)', .2);
    g.restore();
  }
  function draw(frame) {
    currentFrame = frame;
    const f = Math.min(115, Math.max(0, frame));
    const capX = interpolate(f, anchors);
    const flow = smooth((f - 26) / 46);
    const flash = smooth((f - 71) / 19) * (1 - smooth((f - 98) / 11));
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#010207';
    ctx.fillRect(0, 0, W, H);
    halo(ctx, 325, 355, 470, 260, 'rgba(10,55,142,@)', .16 + .05 * flow);
    halo(ctx, 820, 362, 480, 270, 'rgba(4,23,112,@)', .2);
    halo(ctx, 625, 355, 265, 155, 'rgba(5,44,137,@)', .16);

    const top = x => 321 + 31 * flow * gauss(x, 317, 80)
      - 6 * flow * gauss(x, 476, 103)
      + 4 * Math.sin(x / 107 + f / 34) * flow;
    const bottom = x => 404 - 27 * flow * gauss(x, 317, 84)
      + 5 * flow * gauss(x, 490, 98)
      + 3 * Math.sin(x / 120 - f / 31) * flow;
    const end = Math.min(capX + 17, 1285);
    ctx.save();
    ctx.beginPath();
    for (let x = -10; x <= end; x += 12) {
      if (x === -10) ctx.moveTo(x, top(x));
      else ctx.lineTo(x, top(x));
    }
    ctx.lineTo(end, bottom(end));
    for (let x = end; x >= -10; x -= 12) ctx.lineTo(x, bottom(x));
    ctx.closePath();
    const body = ctx.createLinearGradient(0, 305, 0, 420);
    body.addColorStop(0, rgb(6, 13, 39, .13));
    body.addColorStop(.16, rgb(17, 67, 118, .31));
    body.addColorStop(.33, rgb(7, 30, 72, .39));
    body.addColorStop(.52, rgb(5, 17, 45, .56));
    body.addColorStop(.73, rgb(8, 38, 91, .38));
    body.addColorStop(1, rgb(10, 16, 48, .1));
    ctx.fillStyle = body;
    ctx.fill();
    ctx.restore();

    // A broad blue channel moves left with the refracting terminal.
    const channelStart = Math.min(790, capX - 120);
    const band = ctx.createLinearGradient(channelStart, 0, capX + 30, 0);
    band.addColorStop(0, rgb(10, 31, 122, .02));
    band.addColorStop(.21, rgb(13, 82, 222, .55));
    band.addColorStop(.42, rgb(23, 196, 255, .44));
    band.addColorStop(.66, rgb(9, 61, 238, .68));
    band.addColorStop(.88, rgb(10, 25, 122, .32));
    band.addColorStop(1, rgb(8, 7, 23, 0));
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = 1 - smooth((f - 47) / 37);
    ctx.fillStyle = band;
    ctx.filter = 'blur(7px)';
    ctx.fillRect(channelStart, 313, capX - channelStart + 35, 90);
    ctx.restore();
    halo(ctx, Math.min(840, capX - 125), 357, 183, 44, 'rgba(2,62,231,@)', .35);
    halo(ctx, Math.min(850, capX - 90), 362, 142, 26, 'rgba(12,188,252,@)', .27);
    const materialLeft = Math.min(775, Math.max(730, capX - 300));
    drawMaterial(ctx, 'blue-channel', materialLeft, 296,
      Math.max(95, capX - materialLeft + 12), 127,
      .88 * (1 - smooth((f - 42) / 34)));
    drawMaterial(ctx, 'optic-core', 550 + 12 * smooth(f / 50), 296,
      245, 127, .96 * (1 - smooth((f - 48) / 32)));
    drawMaterial(ctx, 'left-flow', -2, 305, 270, 116,
      smooth((f - 32) / 43));
    const lateGlass = smooth((f - 46) / 45);
    drawMaterial(ctx, 'late-upper-glass', 450, 300,
      Math.max(150, capX - 450), 29, .82 * lateGlass);
    drawMaterial(ctx, 'late-lower-glass', 450, 384,
      Math.max(150, capX - 450), 36, .85 * lateGlass);

    const cyan = [[0, '#102c75'], [.16, '#36b8fa'], [.32, '#40e6ff'], [.47, '#bcefff'], [.57, '#3dafff'], [.74, '#11b8ff'], [1, '#0c3e9f']];
    const warm = [[0, '#0a408f'], [.18, '#159cfc'], [.34, '#a1e7ee'], [.48, '#fbe6ab'], [.58, '#e46272'], [.68, '#19c0f3'], [1, '#183fa6']];
    const indigo = [[0, '#173aa2'], [.25, '#147bfa'], [.48, '#17c5f9'], [.7, '#2168fa'], [1, '#1c29a8']];
    const ripple = (x, offset, skew) => offset
      + flow * 23 * gauss(x, 316, 84) * skew
      + flow * 8 * Math.sin(x / 112 + f / 33 + skew)
      + 3 * Math.sin(x / 61 - f / 23 + skew);
    const ribbons = [
      {base: 321, skew: .9, palette: cyan, width: 2.5, alpha: .75},
      {base: 327, skew: 1.1, palette: indigo, width: 1.2, alpha: .55},
      {base: 338, skew: -.4, palette: cyan, width: 1.7, alpha: .65},
      {base: 353, skew: .1, palette: indigo, width: 2.0, alpha: .54},
      {base: 369, skew: -.3, palette: cyan, width: 1.2, alpha: .52},
      {base: 388, skew: -.9, palette: warm, width: 1.8, alpha: .69},
      {base: 402, skew: -1.0, palette: cyan, width: 2.8, alpha: .72},
    ];
    for (const line of ribbons) {
      const fn = x => ripple(x, line.base, line.skew);
      stroke(ctx, -12, end, fn, line.palette, line.width * 10, 10, line.alpha * .37);
      stroke(ctx, -12, end, fn, line.palette, line.width * 2.7, 3, line.alpha * .42);
      stroke(ctx, -12, end, fn, line.palette, line.width, 0, line.alpha * .46);
    }
    if (lateGlass > .002) {
      const upperFlow = x => 340 + 9 * Math.sin(x / 92 + f / 26)
        - 10 * gauss(x, 627, 115);
      const lowerFlow = x => 389 - 8 * Math.sin(x / 96 - f / 29)
        + 7 * gauss(x, 588, 118);
      stroke(ctx, 405, end, upperFlow, cyan, 27, 12, .24 * lateGlass);
      stroke(ctx, 405, end, upperFlow, cyan, 3.2, 2, .39 * lateGlass);
      stroke(ctx, 425, end, lowerFlow, warm, 21, 11, .2 * lateGlass);
      stroke(ctx, 425, end, lowerFlow, cyan, 2.8, 1, .35 * lateGlass);
    }

    // Refractive flow is strongest near the old middle lens and grows into
    // irregular crossings on the left; these are independent editable paths.
    const crossing = x => 325 + flow * (82 * gauss(x, 310, 105) - 18 * gauss(x, 650, 150));
    stroke(ctx, -20, Math.min(end, 865), crossing, warm, 12, 11, .21 + flow * .22);
    stroke(ctx, -20, Math.min(end, 865), crossing, cyan, 2.2, 0, .22 + flow * .63);
    const lowerCross = x => 406 - flow * (80 * gauss(x, 315, 104) - 5 * gauss(x, 600, 95));
    stroke(ctx, -20, Math.min(end, 865), lowerCross, cyan, 15, 10, flow * .21);
    stroke(ctx, -20, Math.min(end, 865), lowerCross, cyan, 2.1, 0, .2 + flow * .58);
    halo(ctx, 335, 361, 125, 94, 'rgba(10,177,245,@)', .14 + .27 * flow);
    halo(ctx, 465, 395, 124, 31, 'rgba(254,196,112,@)', .18 + .12 * flow);
    halo(ctx, 626, 354, 102, 44, 'rgba(25,195,255,@)', .37);
    halo(ctx, 580, 395, 108, 15, 'rgba(255,126,82,@)', .21);
    halo(ctx, 580, 360, 175, 76, 'rgba(45,156,244,@)', .18 + .5 * flow);
    halo(ctx, 605, 360, 94, 44, 'rgba(189,235,255,@)', .16 + .38 * smooth((f - 88) / 30));
    halo(ctx, 359, 321, 83, 14, 'rgba(248,130,88,@)', .08 + .25 * flow);
    halo(ctx, 474, 401, 100, 12, 'rgba(255,230,149,@)', .1 + .2 * flow);

    // Long lens streaks run through the body without closing it into a pill.
    for (const [y, color, alpha] of [
      [318, '#29aaff', .12], [326, '#79dfff', .18],
      [343, '#3abafc', .11], [357, '#3ceaff', .15],
      [391, '#8474f0', .11], [402, '#c6f4ff', .16],
    ]) {
      stroke(ctx, Math.max(0, capX - 430), end, x => y + Math.sin(x / 125 + f / 23) * 2,
        [[0, color], [.35, color], [.7, color], [1, '#143dbb']], 1.4, 0, alpha);
    }

    middleLens(ctx, f, capX);
    glassCap(ctx, capX, f);
    drawMaterial(ctx, 'volume-end', capX - 29, 292, 160, 137, .93);
    halo(ctx, Math.min(capX + 19, W + 30), 361, 55, 54, 'rgba(37,85,216,@)', .24);
    halo(ctx, 340 + 220 * flow, 355, 87, 75, 'rgba(49,175,251,@)', .34);

    // Flare lives above the editable text, as in the photographed source.
    fx.clearRect(0, 0, W, H);
    if (flash > .002) {
      fx.globalCompositeOperation = 'screen';
      fx.fillStyle = rgb(21, 66, 123, .3 * flash);
      fx.fillRect(0, 0, W, H);
      halo(fx, 625, 360, 620, 550, 'rgba(30,115,216,@)', flash * .62);
      halo(fx, 620, 359, 350, 300, 'rgba(112,195,255,@)', flash * .88);
      halo(fx, 619, 359, 200, 168, 'rgba(217,240,255,@)', flash * .91);
      halo(fx, 621, 358, 110, 97, 'rgba(255,255,255,@)', flash);
      stroke(fx, -10, W + 10, () => 360,
        [[0, '#122971'], [.4, '#89c4ff'], [.5, '#ffffff'], [.6, '#d8b1f5'], [1, '#14225e']],
        6, 8, flash * .62);
      fx.globalCompositeOperation = 'source-over';
    }
    return {frame: f, capX, flow, flash};
  }
  const sources = [
    ['optic-core', 'optic-core.png', 55, 50],
    ['blue-channel', 'blue-channel.png', 125, 80],
    ['volume-end', 'volume-end.png', 50, 8],
    ['left-flow', 'left-flow.png', 0, 50],
    ['late-upper-glass', 'late-upper-glass.png', 25, 30],
    ['late-lower-glass', 'late-lower-glass.png', 25, 30],
  ];
  const ready = Promise.all(sources.map(([name, filename, fadeLeft, fadeRight]) => {
    const image = new Image();
    image.src = `assets/${filename}`;
    return image.decode().then(() => {
      const prepared = document.createElement('canvas');
      prepared.width = image.naturalWidth;
      prepared.height = image.naturalHeight;
      const g = prepared.getContext('2d');
      g.drawImage(image, 0, 0);
      g.globalCompositeOperation = 'destination-in';
      const mask = g.createLinearGradient(0, 0, prepared.width, 0);
      if (fadeLeft) {
        mask.addColorStop(0, 'rgba(255,255,255,0)');
        mask.addColorStop(fadeLeft / prepared.width, '#fff');
      } else mask.addColorStop(0, '#fff');
      if (fadeRight) {
        mask.addColorStop(1 - fadeRight / prepared.width, '#fff');
        mask.addColorStop(1, 'rgba(255,255,255,0)');
      } else mask.addColorStop(1, '#fff');
      g.fillStyle = mask;
      g.fillRect(0, 0, prepared.width, prepared.height);
      const vertical = g.createLinearGradient(0, 0, 0, prepared.height);
      const fadeTop = name.startsWith('late-') ? 5 : name === 'volume-end' ? 13 : 24;
      const fadeBottom = name.startsWith('late-') ? 5 : name === 'volume-end' ? 15 : 22;
      vertical.addColorStop(0, 'rgba(255,255,255,0)');
      vertical.addColorStop(fadeTop / prepared.height, '#fff');
      vertical.addColorStop(1 - fadeBottom / prepared.height, '#fff');
      vertical.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = vertical;
      g.fillRect(0, 0, prepared.width, prepared.height);
      materials[name] = prepared;
      draw(currentFrame);
    });
  }));
  window.__glassPrism = {render: draw, ready, capAnchors: anchors, materialNames: sources.map(x => x[0])};
})();
