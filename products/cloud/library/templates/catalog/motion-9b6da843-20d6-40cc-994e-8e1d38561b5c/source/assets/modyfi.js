window.ModyfiType = {
  create(root, defaults) {
    const canvas = root.querySelector('canvas');
    const context = canvas.getContext('2d');
    const firstCut = 77 / 60;
    const secondCut = 135 / 60;
    let variables = defaults;
    const value = key => variables[key] ?? defaults[key];
    const number = key => Number(value(key));
    const clamp = value => Math.max(0, Math.min(1, value));
    const progress = (time, start, end) => clamp((time - start) / (end - start));
    const easeOut = value => 1 - Math.pow(1 - value, 4);
    const easeInOut = value => value < 0.5 ? 4 * value ** 3 : 1 - (-2 * value + 2) ** 3 / 2;
    const interpolate = (start, end, amount) => start + (end - start) * amount;

    // Font metrics keep the cap height and baseline independent of the wording.
    function setFont(capHeight) {
      context.font = `${number('fontWeight')} 100px ModyfiSans`;
      const ratio = context.measureText('H').actualBoundingBoxAscent / 100;
      const size = capHeight / ratio;
      context.font = `${number('fontWeight')} ${size}px ModyfiSans`;
      context.textBaseline = 'alphabetic';
      context.textAlign = 'left';
      context.letterSpacing = `${-size * 0.071}px`;
      return size;
    }

    function rail(y) {
      context.strokeStyle = value('railColor');
      context.lineWidth = 1.6;
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(1080, y);
      context.stroke();
    }

    function word(key, x, baseline, capHeight, referenceWidth, color) {
      context.save();
      setFont(capHeight);
      const reference = context.measureText(defaults[key]);
      const actual = context.measureText(String(value(key)));
      const referenceInk = reference.actualBoundingBoxRight + reference.actualBoundingBoxLeft;
      const actualInk = actual.actualBoundingBoxRight + actual.actualBoundingBoxLeft;
      let scale = referenceWidth / referenceInk * number('widthScale');
      scale = Math.min(scale, 1030 / Math.max(1, actualInk));
      context.translate(x, baseline);
      context.scale(scale, 1);
      context.fillStyle = color;
      context.fillText(String(value(key)), actual.actualBoundingBoxLeft, 0);
      context.restore();
    }

    function letterSpacingStudy(time) {
      const top = 477;
      const baseline = 902;
      const tightening = easeOut(progress(time, 0, 0.72));
      const closing = easeInOut(progress(time, 0.88, firstCut));
      const spacing = interpolate(108, 26, tightening) * number('motionAmount');
      context.save();
      setFont(425);
      context.letterSpacing = '0px';
      const m = context.measureText('M');
      const scale = 486 / (m.actualBoundingBoxRight + m.actualBoundingBoxLeft) * number('widthScale');
      const letters = Array.from(String(value('made')));
      let x = 26 - 38 * closing * number('motionAmount');
      for (let index = 0; index < letters.length; index++) {
        const glyph = letters[index];
        const metrics = context.measureText(glyph);
        const width = (metrics.actualBoundingBoxRight + metrics.actualBoundingBoxLeft) * scale;
        context.save();
        context.translate(x, baseline);
        context.scale(scale, 1);
        context.fillStyle = value('foreground');
        context.fillText(glyph, metrics.actualBoundingBoxLeft, 0);
        context.restore();
        const gap = index === 0 ? spacing : interpolate(104, 22, easeOut(progress(time, 0.15, 0.8))) * number('motionAmount');
        if (index === 0) {
          context.fillStyle = value('trackingColor');
          context.fillRect(x + width, top, gap, baseline - top);
        }
        x += width + gap;
      }
      context.restore();
      rail(top);
      rail(baseline);
    }

    function threeLinePhrase(time) {
      [193, 443, 548, 798, 903, 1153].forEach(rail);
      const enter = easeOut(progress(time, firstCut, 1.8));
      const leave = easeInOut(progress(time, 1.93, secondCut));
      const toX = 430 + 230 * enter - 150 * leave;
      word('made', 104, 443, 250, 894, value('foreground'));
      word('to', 430 + (toX - 430) * number('motionAmount'), 798, 250, 326, value('foreground'));
      word('move', 104, 1153, 250, 866, value('foreground'));
    }

    const actions = [
      { key: 'design', baseline: 312, width: 498, start: 154, landed: 182, end: 58, arrive: [2.25, 2.7], leave: [3.02, 3.5], color: 'muted' },
      { key: 'generate', baseline: 481, width: 708, start: 166, landed: 40, end: 338, arrive: [2.25, 2.68], leave: [3.00, 3.5], color: 'muted' },
      { key: 'collaborate', baseline: 650, width: 886, start: 78, landed: 184, end: 62, arrive: [2.25, 2.72], leave: [3.03, 3.5], gray: 0.76 },
      { key: 'animate', baseline: 819, width: 622, start: 324, landed: 34, end: 208, arrive: [2.28, 2.78], leave: [3.10, 3.5], gray: 0.76 },
      { key: 'explore', baseline: 988, width: 554, start: 60, landed: 180, end: 150, arrive: [2.33, 2.82], leave: [3.15, 3.5], color: 'foreground' },
      { key: 'remix', baseline: 1157, width: 448, start: 368, landed: 44, end: 94, arrive: [2.38, 2.9], leave: [3.10, 3.5], color: 'foreground' },
    ];

    function actionRows(time) {
      for (const action of actions) {
        const enter = easeOut(progress(time, ...action.arrive));
        const exit = easeInOut(progress(time, ...action.leave));
        const x = action.start + (action.landed - action.start) * enter + (action.end - action.landed) * exit;
        let color = value(action.color || 'foreground');
        if (action.gray) {
          context.save();
          context.globalAlpha = action.gray;
          word(action.key, action.start + (x - action.start) * number('motionAmount'), action.baseline, 119, action.width, color);
          context.restore();
        } else {
          word(action.key, action.start + (x - action.start) * number('motionAmount'), action.baseline, 119, action.width, color);
        }
        rail(action.baseline - 119);
        rail(action.baseline);
      }
    }

    function draw(time) {
      variables = { ...defaults, ...(window.__hyperframes?.getVariables?.() || {}) };
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.globalAlpha = 1;
      context.fillStyle = value('background');
      context.fillRect(0, 0, 1080, 1350);
      const frame = Math.round(time * 60);
      if (frame < 77) letterSpacingStudy(time);
      else if (frame < 135) threeLinePhrase(time);
      else actionRows(time);
      root.dataset.currentScene = frame < 77 ? 'spacing' : frame < 135 ? 'phrase' : 'actions';
      root.dataset.activeMade = value('made');
      root.dataset.activeExplore = value('explore');
      root.dataset.activeForeground = value('foreground');
      root.dataset.assetsReady = 'true';
    }
    root.captureFrame = () => canvas.toDataURL('image/png');
    return { draw };
  },
};
