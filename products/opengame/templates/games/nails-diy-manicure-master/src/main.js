'use strict';

import { bootstrapGameSdk } from './sdk.js';
(() => {
  const { levels, shades, decals, tuning } = NailConfig;
  const $ = id => document.getElementById(id);
  const canvas = $('scene');
  const game = NailGame.create();
  const audio = NailAudio.create();
  const renderer = NailRenderer.create(canvas, { showcase: $('showcase'), workbench: $('workbench') });
  const scoreFormat = new Intl.NumberFormat('en-US');
  const steps = ['polish', 'charm', 'cure'];
  const stepLabels = {
    polish: ['01 / POLISH', 'Pick a shade, then tap or swipe across matching nails.'],
    charm: ['02 / DECORATE', 'Pick a charm and tap the matching nails.'],
    cure: ['03 / CURE', 'Start the lamp, then lock it in the gold zone.']
  };
  const stage = $('stage');
  const palette = $('palette');
  const stepsList = [...$('steps').children];
  let overlayPhase;
  let previousState;
  let previousStep;
  let statsLabel = '';
  let stroke;
  let lastFrame = 0;

  const number = value => String(value).padStart(2, '0');
  const lacquer = shade => 'linear-gradient(135deg,' + shades[shade].colors.join(',') + ')';

  levels.forEach((level, i) => {
    stage.add(new Option(number(i + 1) + '  ·  ' + level.name, i + 1));
  });

  function refreshOrder(state) {
    const { level } = state;
    stage.value = state.index + 1;
    $('look-number').textContent = number(state.index + 1) + ' / ' + number(levels.length);
    $('look-name').textContent = level.name;
    $('appointment').textContent = 'APPOINTMENT ' + number(state.index + 1) + ' / ' + number(levels.length);
    $('order-name').textContent = level.name;
    $('brief').textContent = level.coats + (level.coats === 1 ? ' coat' : ' coats') + ' per nail. Match this look from left to right.';
    const samples = level.look.map((shade, i) => {
      const mark = level.art[i];
      const sample = document.createElement('span');
      sample.className = 'sample';
      sample.style.setProperty('--shade', lacquer(shade));
      sample.title = shades[shade].name + (mark ? ' + ' + decals[mark].name : '');
      sample.setAttribute('aria-label', 'Nail ' + (i + 1) + ', ' + sample.title);
      if (mark) sample.textContent = decals[mark].glyph;
      const label = document.createElement('i');
      label.textContent = i + 1;
      label.setAttribute('aria-hidden', 'true');
      sample.append(label);
      return sample;
    });
    $('samples').replaceChildren(...samples);
    $('sweet-spot').style.left = (tuning.lampCenter - level.window / 2) * 100 + '%';
    $('sweet-spot').style.width = level.window * 100 + '%';
  }

  function refreshTools(state) {
    const [label, hint] = stepLabels[state.step];
    $('step').textContent = label;
    $('hint').textContent = hint;
    $('cure-controls').hidden = state.step !== 'cure';
    palette.hidden = state.step === 'cure';
    const tools = state.step === 'polish' ? state.level.palette : [...new Set(state.level.art.filter(Boolean))];
    palette.replaceChildren(...tools.map(tool => {
      const polish = state.step === 'polish';
      const item = polish ? shades[tool] : decals[tool];
      const button = document.createElement('button');
      button.className = 'tool';
      button.dataset.tool = tool;
      const swatch = document.createElement('i');
      swatch.className = 'swatch';
      swatch.setAttribute('aria-hidden', 'true');
      if (polish) swatch.style.setProperty('--shade', lacquer(tool));
      else swatch.textContent = item.glyph;
      button.append(swatch, item.name);
      return button;
    }));
  }

  function resultScreen(state) {
    const paused = state.phase === 'paused';
    const won = state.phase === 'victory';
    const finalSet = won && state.index === levels.length - 1;
    $('overlay').hidden = false;
    $('overlay-kicker').textContent = paused ? 'APPOINTMENT ON HOLD' : won ? 'APPOINTMENT COMPLETE' : 'APPOINTMENT ENDED';
    $('overlay-title').textContent = paused ? 'On a break.' : finalSet ? 'Masterpiece.' : won ? 'Flawless finish.' : state.failure + '.';
    $('overlay-detail').textContent = paused ? 'Your manicure is ready when you are.' :
      won ? scoreFormat.format(state.score) + ' points · Best combo ×' + state.bestCombo :
      'Rebook ' + state.level.name + ' for another try.';
    const primary = $('overlay-primary');
    primary.textContent = paused ? 'Resume' : won && !finalSet ? 'Next appointment' : 'Play again';
    primary.dataset.action = paused ? 'resume' : won && !finalSet ? 'next_level' : 'restart';
    $('overlay-secondary').textContent = 'Restart';
    $('overlay-secondary').dataset.action = 'restart';
    $('overlay-secondary').hidden = primary.dataset.action === 'restart';
    primary.focus({ preventScroll: true });
  }

  function updateHud() {
    const state = game.state;
    const title = state.phase === 'title';
    const modal = !title && state.phase !== 'playing';
    const newOrder = state !== previousState;
    const phaseChanged = state.phase !== overlayPhase;
    const stepChanged = previousStep !== state.step;
    if (phaseChanged) {
      $('title-screen').hidden = !title;
      $('game-screen').hidden = title;
      $('game-screen').inert = modal;
      $('sound').inert = modal;
      if (modal) resultScreen(state);
      else {
        $('overlay').hidden = true;
        if (overlayPhase) (title ? $('play') : $('pause')).focus({ preventScroll: true });
      }
    }
    if (newOrder) refreshOrder(state);
    if (newOrder || stepChanged) refreshTools(state);
    previousState = state;
    previousStep = state.step;
    if (stepChanged || phaseChanged) {
      const active = title ? -1 : steps.indexOf(state.step);
      stepsList.forEach((item, i) => {
        item.dataset.status = state.phase === 'victory' || i < active ? 'done' : i === active ? 'active' : '';
      });
    }
    overlayPhase = state.phase;

    if (title) return;
    const seconds = Math.ceil(state.time);
    const current = [state.score, seconds, state.misses, state.level.misses, state.tool, state.curing].join('/');
    if (statsLabel !== current || newOrder || phaseChanged || stepChanged) {
      statsLabel = current;
      $('score').textContent = scoreFormat.format(state.score);
      $('clock').textContent = Math.floor(seconds / 60) + ':' + number(seconds % 60);
      $('clock').classList.toggle('low', seconds <= 10);
      $('chances').setAttribute('aria-label', (state.level.misses - state.misses) + ' remaining');
      $('chances').replaceChildren(...Array.from({ length: state.level.misses }, (_, i) => {
        const pip = document.createElement('i');
        if (i < state.misses) pip.className = 'spent';
        return pip;
      }));
      for (const button of palette.children) button.setAttribute('aria-pressed', String(button.dataset.tool === state.tool));
      $('cure').textContent = state.curing ? 'Lock finish' : 'Start lamp';
    }
    if (state.step === 'cure') $('needle').style.left = state.lamp * 100 + '%';
  }

  function effects() {
    for (const event of game.drain()) {
      renderer.effect(event);
      audio.play(event.kind, game.state.combo);
    }
  }

  function sendAction(action) {
    const oldState = game.state;
    if (!game.dispatch(action)) return false;
    if (game.state !== oldState) {
      renderer.clear();
      stroke = null;
    }
    if (game.state.phase !== 'playing') stroke = null;
    effects();
    updateHud();
    renderer.draw(game.state, lastFrame / 1000, 0);
    return true;
  }

  window.__omGame = Object.freeze({
    getState: game.getState,
    getStats: game.getStats,
    sendAction,
    runSelfTests: NailGame.runSelfTests
  });

  function position(event, rect = canvas.getBoundingClientRect()) {
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function applyAt(point, rect) {
    const nail = renderer.hit(point.x, point.y);
    if (nail < 0) {
      stroke.nail = -1;
      return;
    }
    const distance = Math.hypot(point.x - stroke.mark.x, point.y - stroke.mark.y);
    if (nail === stroke.nail && (stroke.wrong || distance < tuning.swipeStep * (rect.width < 540 ? .72 : 1))) return;
    stroke.nail = nail;
    stroke.mark = point;
    const state = game.state;
    const required = state.step === 'polish' ? state.level.look[nail] : state.level.art[nail];
    stroke.wrong = state.tool !== required;
    sendAction({ type: 'apply', nail, x: point.x / rect.width, z: point.y / rect.height });
  }

  canvas.addEventListener('pointerdown', event => {
    if (game.state.phase !== 'playing' || event.button !== 0 || stroke) return;
    const rect = canvas.getBoundingClientRect();
    const point = position(event, rect);
    stroke = { id: event.pointerId, nail: -1, mark: point, last: point, wrong: false };
    canvas.setPointerCapture(event.pointerId);
    applyAt(point, rect);
  });

  canvas.addEventListener('pointermove', event => {
    if (stroke?.id !== event.pointerId) return;
    const rect = canvas.getBoundingClientRect();
    const point = position(event, rect);
    const { last } = stroke;
    const samples = Math.ceil(Math.hypot(point.x - last.x, point.y - last.y) / 12);
    for (let i = 1; stroke && i <= samples; i += 1) {
      applyAt({ x: last.x + (point.x - last.x) * i / samples, y: last.y + (point.y - last.y) * i / samples }, rect);
    }
    if (stroke) stroke.last = point;
  });

  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, event => {
      if (stroke?.id === event.pointerId) stroke = null;
    });
  }

  stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stage.value) }));
  $('studio').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.id === 'sound') {
      const muted = audio.toggle();
      button.setAttribute('aria-pressed', String(muted));
      button.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
      return;
    }
    audio.unlock();
    if (button.dataset.tool) {
      if (sendAction({ type: 'select_tool', tool: button.dataset.tool })) audio.play('select', 0);
    } else if (sendAction(button.dataset.action) && button.dataset.action === 'start') {
      audio.play('select', 0);
    }
  });

  window.addEventListener('keydown', event => {
    if (event.repeat || event.target.tagName === 'SELECT') return;
    if (event.code === 'Escape') {
      sendAction(game.state.phase === 'paused' ? 'resume' : 'pause');
      return;
    }
    if (/^Digit[1-5]$/.test(event.code)) {
      audio.unlock();
      sendAction({ type: 'apply', nail: Number(event.code.slice(-1)) - 1 });
    }
    if (event.code === 'Space' && event.target.tagName !== 'BUTTON' && game.state.step === 'cure') {
      event.preventDefault();
      audio.unlock();
      sendAction('cure');
    }
    if (event.code === 'Tab' && !$('overlay').hidden) {
      const buttons = [...$('overlay').querySelectorAll('button:not([hidden])')];
      const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
      if (event.target === edge) {
        event.preventDefault();
        (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
      }
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && game.state.phase === 'playing') sendAction('pause');
  });
  new ResizeObserver(() => {
    renderer.resize();
    renderer.draw(game.state, lastFrame / 1000, 0);
  }).observe($('studio'));

  function frame(now) {
    const dt = lastFrame ? Math.min(tuning.maxDt, (now - lastFrame) / 1000) : 0;
    lastFrame = now;
    game.update(dt);
    effects();
    updateHud();
    renderer.draw(game.state, now / 1000, dt);
    requestAnimationFrame(frame);
  }

  updateHud();
  renderer.draw(game.state, 0, 0);
  requestAnimationFrame(frame);
})();
bootstrapGameSdk('nails-diy-manicure-master');
