'use strict';

const NailRenderer = (() => {
  const { shades } = NailConfig;

  function create(canvas, regions) {
    const g = canvas.getContext('2d', { alpha: false });
    const background = new Image();
    background.src = './assets/bg.jpg';
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const particles = [];
    const popups = [];
    let shake = 0;
    let width = 0;
    let height = 0;
    let sceneScale = 1;
    let positions = [];

    function linear(x, y, ex, ey, colors) {
      const gradient = g.createLinearGradient(x, y, ex, ey);
      colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color));
      return gradient;
    }

    function glow(x, y, radius, color, edge = '#0000') {
      const gradient = g.createRadialGradient(x, y, 0, x, y, radius);
      gradient.addColorStop(0, color);
      gradient.addColorStop(1, edge);
      return gradient;
    }

    function rect(x, y, w, h, radius) {
      g.beginPath();
      g.roundRect(x, y, w, h, radius);
    }

    function ellipse(x, y, rx, ry, fill) {
      g.beginPath();
      g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      g.fillStyle = fill;
      g.fill();
    }

    function sparkle(x, y, size, color, alpha = 1) {
      g.save();
      g.globalAlpha *= alpha;
      g.translate(x, y);
      g.beginPath();
      g.moveTo(0, -size);
      g.quadraticCurveTo(size * .18, -size * .16, size * .66, 0);
      g.quadraticCurveTo(size * .17, size * .13, 0, size);
      g.quadraticCurveTo(-size * .16, size * .13, -size * .66, 0);
      g.quadraticCurveTo(-size * .16, -size * .16, 0, -size);
      g.fillStyle = color;
      g.fill();
      g.restore();
    }

    function backdrop() {
      g.fillStyle = linear(0, 0, width, height, ['#21101d', '#47202f', '#251628']);
      g.fillRect(0, 0, width, height);
      if (background.complete && background.naturalWidth) {
        const fit = Math.max(width / background.naturalWidth, height / background.naturalHeight);
        const w = background.naturalWidth * fit;
        const h = background.naturalHeight * fit;
        g.globalAlpha = .15;
        g.globalCompositeOperation = 'soft-light';
        g.drawImage(background, (width - w) / 2, (height - h) / 2, w, h);
        g.globalCompositeOperation = 'source-over';
        g.globalAlpha = 1;
      }
      g.fillStyle = glow(width * .72, height * .41, Math.max(width, height) * .66, '#ad495953');
      g.fillRect(0, 0, width, height);
      g.strokeStyle = '#ffbeb81a';
      g.beginPath();
      g.moveTo(width * .0435, height * .102);
      g.lineTo(width * .9565, height * .102);
      g.stroke();
    }

    function nailPath() {
      g.beginPath();
      g.moveTo(-.35, .435);
      g.bezierCurveTo(-.58, .34, -.48, .015, -.38, -.185);
      g.bezierCurveTo(-.29, -.366, -.127, -.5, 0, -.5);
      g.bezierCurveTo(.12, -.5, .28, -.366, .385, -.185);
      g.bezierCurveTo(.49, .02, .58, .34, .35, .435);
      g.bezierCurveTo(.19, .52, -.19, .52, -.35, .435);
      g.closePath();
    }

    function charm(tool, x, y, s) {
      g.save();
      g.translate(x, y);
      g.scale(s, s);
      g.shadowColor = '#49132cba';
      g.shadowBlur = 3;
      g.shadowOffsetY = 2;
      if (tool === 'star') {
        sparkle(0, 0, 1, '#fbe4a1');
        g.shadowBlur = 0;
        sparkle(-.12, -.18, .5, '#fff9de');
      } else if (tool === 'heart') {
        g.beginPath();
        g.moveTo(0, .82);
        g.bezierCurveTo(-1.9, -.35, -.65, -1.4, 0, -.58);
        g.bezierCurveTo(.65, -1.4, 1.9, -.35, 0, .82);
        g.fillStyle = linear(-1, -1, 1, 1, ['#ffe4b1', '#ef8ea4', '#ab4764']);
        g.fill();
      } else if (tool === 'flower') {
        for (let i = 0; i < 5; i += 1) {
          const angle = i * Math.PI * .4;
          ellipse(Math.sin(angle) * .62, Math.cos(angle) * .62, .36, .36, '#ffe6d0');
        }
        ellipse(0, 0, .29, .29, '#e69a57');
      } else {
        ellipse(0, 0, .77, .77, glow(-.22, -.31, 1.2, '#fffef0', '#c292a3'));
        ellipse(-.26, -.31, .19, .13, '#fffef8');
      }
      g.restore();
    }

    function nail(position, shade, decal, pattern, pulse, finished = false) {
      const { x, y, w, h, angle } = position;
      const [light, mid, dark] = shades[shade].colors;
      g.save();
      g.translate(x, y);
      g.rotate(angle);
      g.scale(w, h);
      nailPath();
      g.fillStyle = dark;
      g.shadowColor = '#1c080fbe';
      g.shadowBlur = w * .31;
      g.shadowOffsetY = w * .22;
      g.fill();
      g.shadowBlur = 0;
      g.shadowOffsetY = 0;
      g.save();
      g.clip();
      g.fillStyle = linear(-.54, -.25, .53, .3, [dark, light, mid, dark]);
      g.fillRect(-.56, -.52, 1.12, 1.04);
      g.fillStyle = glow(-.13, -.23, .74, light + 'b0');
      g.fillRect(-.55, -.51, 1.1, 1.02);

      if (pattern === 0 || pattern === 3) {
        for (let i = 0; i < 3; i += 1) {
          const v = i * .18;
          g.beginPath();
          g.moveTo(-.6, -.32 + v);
          g.bezierCurveTo(-.1, -.6 + v, -.07, .31 + v, .55, -.01 + v);
          g.lineWidth = i === 1 ? .045 : .016;
          g.strokeStyle = i === 1 ? '#ffe2acac' : '#fff1e88c';
          g.stroke();
        }
      } else if (pattern === 1 || pattern === 4) {
        g.beginPath();
        g.moveTo(-.53, -.07);
        g.bezierCurveTo(-.35, -.24, .13, -.14, .56, -.31);
        g.lineTo(.55, -.57);
        g.lineTo(-.55, -.57);
        g.closePath();
        g.fillStyle = linear(-.4, -.43, .47, -.08, [dark, mid, light]);
        g.fill();
        g.strokeStyle = '#ffe6aaaf';
        g.lineWidth = .017;
        g.stroke();
        for (let i = 0; i < 11; i += 1) {
          const px = Math.sin(i * 43.7) * .38;
          const py = Math.cos(i * 14.9) * .41;
          sparkle(px, py, .034, '#fff1b9', .38 + (i % 4) * .16);
        }
      }

      g.fillStyle = linear(-.35, -.38, -.04, .16, ['#fff9ef9c', '#fff4ed31', '#fff0ec00']);
      g.beginPath();
      g.moveTo(-.05, -.463);
      g.quadraticCurveTo(-.52, -.27, -.38, .24);
      g.quadraticCurveTo(-.22, -.27, -.05, -.463);
      g.fill();
      g.beginPath();
      g.moveTo(.17, -.4);
      g.quadraticCurveTo(.46, -.13, .44, .27);
      g.strokeStyle = '#fff6df54';
      g.lineWidth = .017;
      g.stroke();
      if (finished) {
        g.fillStyle = '#fff3d62b';
        g.fillRect(-.6, -.53, 1.2, 1.06);
      }
      g.restore();
      nailPath();
      g.strokeStyle = '#ffe2cf85';
      g.lineWidth = .015;
      g.stroke();
      g.scale(1 / w, 1 / h);
      if (decal) charm(decal, 0, h * .09, w * .235);
      if (pulse > 0) sparkle(-.16 * w, -.31 * h, w * .19, '#fff4d3', pulse);
      g.restore();
    }

    function box(region) {
      return { x: region.offsetLeft, y: region.offsetTop, w: region.offsetWidth, h: region.offsetHeight };
    }

    function displayTray(region, decorative) {
      const { x, y, w, h } = region;
      const radius = Math.min(w * .04, 32);
      g.save();
      g.shadowBlur = decorative ? 32 : 22;
      g.shadowOffsetY = 14;
      g.shadowColor = '#18091685';
      rect(x, y, w, h, radius);
      g.fillStyle = linear(x, y, x + w, y + h, decorative
        ? ['#85434f', '#b65268', '#6e304d', '#48243c']
        : ['#985569', '#6b3751', '#462741']);
      g.fill();
      g.shadowBlur = 0;
      g.shadowOffsetY = 0;
      g.strokeStyle = '#ffd3bb60';
      g.stroke();
      g.clip();
      g.fillStyle = glow(x + w * .52, y + h * .32, Math.max(w, h) * .69, decorative ? '#ffb0a45e' : '#e6a6c63e');
      g.fillRect(x, y, w, h);
      g.strokeStyle = '#ffdbc025';
      g.lineWidth = 1;
      for (let i = 0; i < 6; i += 1) {
        g.beginPath();
        g.ellipse(x + w * .56, y + h * .48, w * (.225 + i * .088), h * (.31 + i * .066), -.32, 0, Math.PI * 2);
        g.stroke();
      }
      g.restore();
      g.strokeStyle = '#ffe0c02e';
      rect(x + w * .028, y + h * .035, w * .944, h * .93, radius * .78);
      g.stroke();
    }

    function showcase(state, time) {
      const frame = box(regions.showcase);
      const { x, y, w, h } = frame;
      displayTray(frame, true);
      const tipW = Math.min(w * .141, h * .224);
      const tipH = Math.min(h * .51, tipW * 2.28);
      const spacing = w * .15;
      ellipse(x + w * .51, y + h * .73, w * .4, h * .105, glow(x + w * .51, y + h * .73, w * .45, '#3f143987'));
      for (let i = 0; i < 5; i += 1) {
        const d = i - 2;
        const phase = time * 1.7 + i * 1.8;
        const bob = reduced.matches ? 0 : Math.sin(phase) * h * .012;
        const tip = {
          x: x + w * .503 + spacing * d, y: y + h * (.486 + d * d * .026) + bob,
          w: tipW * (1 - Math.abs(d) * .065), h: tipH * (1 - Math.abs(d) * .07), angle: d * .16
        };
        nail(tip, state.level.look[i], state.level.art[i], i, .25 + .75 * Math.max(0, Math.sin(phase)));
      }
      for (const [i, fx, fy, size] of [[0,.14,.28,.027],[1,.79,.25,.02],[2,.9,.56,.027],[3,.22,.74,.019],[4,.59,.69,.014],[5,.39,.24,.013],[6,.75,.75,.012]]) {
        sparkle(x + fx * w, y + fy * h, w * size, '#ffe3b0', .58 + .36 * Math.sin(time * 1.9 + i));
      }
      g.strokeStyle = '#ffe6cb56';
      g.beginPath();
      g.moveTo(x + w * .06, y + h * .825);
      g.lineTo(x + w * .94, y + h * .825);
      g.stroke();
    }

    function workbench(state, time) {
      const frame = box(regions.workbench);
      const { x, y, w, h } = frame;
      displayTray(frame, false);
      const tipW = Math.min(w * .124, h * .312);
      const tipH = Math.min(h * .61, tipW * (width < height ? 2.48 : 2.06));
      positions = state.nails.map((item, index) => ({
        x: x + w * (.179 + index * .1605), y: y + h * .5,
        w: tipW * (1 - Math.abs(index - 2) * .035), h: tipH, angle: 0
      }));
      if (state.curing) {
        const beam = x + w * (.075 + .85 * state.lamp);
        g.fillStyle = glow(beam, y + h * .42, Math.min(w, h) * .74, '#cb9dfb78');
        g.fillRect(x, y, w, h);
      }
      positions.forEach((position, index) => {
        const item = state.nails[index];
        const complete = state.step === 'polish' ? item.coats === state.level.coats : item.charm === state.level.art[index];
        const target = state.step === 'polish' ? state.level.look[index] === state.tool : state.level.art[index] === state.tool;
        const { x: cx, y: cy, w: tw } = position;
        if (target && !complete) {
          ellipse(cx, cy, tw * .86, tipH * .58, glow(cx, cy, tipH * .66, '#ffc3b961'));
        }
        nail(position, item.coats ? state.level.look[index] : 'bare', item.charm,
          item.coats === state.level.coats ? index : -1,
          complete ? Math.max(0, Math.sin(time * 2 + index * 2)) * .38 : 0, state.phase === 'victory');
        const lineY = y + h * .862;
        const count = state.step === 'polish' ? state.level.coats : 1;
        const value = state.step === 'polish' ? item.coats : Number(complete);
        const pip = Math.max(2.2, Math.min(w * .007, 6.5));
        for (let i = 0; i < count; i += 1) {
          ellipse(cx + (i - (count - 1) / 2) * pip * 3, lineY, pip, pip, i < value ? '#ffe3af' : '#ffd2c653');
        }
      });
    }

    function resize() {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      sceneScale = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * sceneScale);
      canvas.height = Math.round(height * sceneScale);
    }

    function draw(state, time, dt) {
      if (!width || !height) return;
      g.setTransform(sceneScale, 0, 0, sceneScale, 0, 0);
      backdrop();
      g.save();
      if (shake > 0 && !reduced.matches) {
        g.translate(Math.sin(time * 110) * shake, Math.cos(time * 134) * shake * .45);
        shake = Math.max(0, shake - dt * 19);
      }
      if (state.phase === 'title') showcase(state, time);
      else workbench(state, time);
      for (let i = particles.length - 1; i >= 0; i -= 1) {
        const p = particles[i];
        p.life -= dt;
        if (p.life <= 0) { particles.splice(i, 1); continue; }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 150 * dt;
        sparkle(p.x, p.y, p.size, p.color, Math.min(1, p.life * 2.8));
      }
      for (let i = popups.length - 1; i >= 0; i -= 1) {
        const p = popups[i];
        p.life -= dt;
        if (p.life <= 0) { popups.splice(i, 1); continue; }
        g.globalAlpha = Math.min(1, p.life * 3);
        g.fillStyle = p.bad ? '#ffc0c7' : '#fff1c7';
        g.font = '750 ' + Math.max(12, Math.min(width * .016, 23)) + 'px system-ui';
        g.textAlign = 'center';
        g.shadowColor = '#371024';
        g.shadowBlur = 5;
        g.fillText(p.label, p.x, p.y - (reduced.matches ? 0 : (1 - p.life) * 38));
        g.shadowBlur = 0;
        g.globalAlpha = 1;
      }
      g.restore();
    }

    function hit(x, y) {
      return positions.findIndex(p => Math.abs(x - p.x) < p.w * .63 && Math.abs(y - p.y) < p.h * .55);
    }

    function effect(event) {
      if (event.kind === 'lamp' || event.kind === 'loss') return;
      const frame = box(regions.workbench);
      const { x, y, h } = positions[event.nail] || {
        x: frame.x + frame.w * .5, y: frame.y + frame.h * .53, h: frame.h * .5
      };
      const bad = event.kind === 'miss';
      if (!reduced.matches) {
        if (bad || event.kind === 'win') shake = bad ? 4 : 6;
        const count = event.kind === 'win' ? 62 : bad ? 7 : 17;
        for (let i = 0; i < count; i += 1) {
          const a = Math.random() * Math.PI * 2;
          const speed = 30 + Math.random() * (event.kind === 'win' ? 290 : 145);
          particles.push({
            x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed - 35,
            life: .35 + Math.random() * .7, size: 2 + Math.random() * 5,
            color: bad ? '#ff87ab' : ['#ffe09b', '#fff1dd', '#fb9ec0', '#d7a8fd'][i % 4]
          });
        }
      }
      if (event.label) {
        const inset = Math.min(64, frame.w * .19);
        popups.push({
          x: Math.max(frame.x + inset, Math.min(frame.x + frame.w - inset, x)),
          y: y - h * .32, life: 1, label: event.label, bad
        });
        if (popups.length > 9) popups.shift();
      }
    }

    function clear() {
      positions = [];
      particles.length = 0;
      popups.length = 0;
      shake = 0;
    }

    resize();
    return { draw, resize, effect, hit, clear };
  }

  return { create };
})();
