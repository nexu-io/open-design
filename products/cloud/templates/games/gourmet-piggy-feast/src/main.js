'use strict';

import { bootstrapGameSdk, sdkStorage } from './sdk.js';
(() => {
  const elements = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
  const renderer = new FeastRenderer(elements.field);
  const audio = new KitchenAudio();
  const STORAGE_SLOT = 'gourmet-piggy-feast.medals.v2';
  const medals = readMedals();
  const held = new Set();
  const mappedPhase = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
  let pointer = null;
  let sceneTime = 0;
  let lastFrame;
  let overlayAction = 'resume';
  const game = new FeastGame(onGameEvent);

  function readMedals() {
    try {
      const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT) || '[]');
      return new Set(saved.filter(level => Number.isInteger(level) && level >= 0 && level < Festival.levels.length));
    }
    catch { return new Set(); }
  }

  function onGameEvent(type, event) {
    if (type !== 'phase') {
      renderer.splash(type, event);
      audio.play(type, event);
      return;
    }
    if (event.phase === 'victory') {
      medals.add(game.level);
      try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify([...medals])); }
      catch { /* Medals are still available during this session. */ }
    }
    if (event.phase === 'victory' || event.phase === 'gameover') audio.play(event.phase);
  }

  function write(element, text) {
    if (element.textContent !== text) element.textContent = text;
  }

  function updateSelection() {
    write(elements['stage-count'], `Stage ${game.level + 1} of ${Festival.levels.length}${medals.has(game.level) ? ' · Cleared' : ''}`);
    write(elements['stage-name'], game.stage.name);
  }

  function updateHud() {
    write(elements.shift, `Shift ${game.level + 1} · ${game.stage.name}`);
    write(elements.score, String(game.score));
    write(elements.goal, `${game.stage.goal} to clear`);
    write(elements.clock, `${Math.ceil(game.time)}s left`);
    write(elements.patience, `Patience ${game.patience}/${game.stage.patience}`);
    write(elements.streak, game.combo > 1 ? `${game.combo} streak` : `${game.served} served`);
    if (elements.orders.max !== game.stage.goal) elements.orders.max = game.stage.goal;
    if (elements.orders.value !== game.score) elements.orders.value = game.score;
    elements.coach.hidden = ![0, 2].includes(game.level) || game.elapsed >= 2.7;
    if (!elements.coach.hidden) write(elements.coach, game.level === 0 ? 'Catch dishes on your tray.' : 'Dodge dark bites marked ×.');
    const cost = Festival.trayCosts[game.tray];
    elements.upgrade.disabled = game.tray >= Festival.maxTray || game.coins < cost;
    elements.rush.disabled = game.charge < Festival.rushGoal || game.rush > 0;
    write(elements['upgrade-info'], cost ? `${game.coins}/${cost} tips · ${game.tray === 0 ? 'Wider reach' : 'Bonus points'}` : 'Signature tray ready');
    write(elements['rush-info'], game.rush > 0 ? `Double points · ${Math.ceil(game.rush)}s` : `${game.charge}/${Festival.rushGoal} catches`);
  }

  function showPhase(focus = true) {
    const title = game.phase === 'title';
    const playing = game.phase === 'playing';
    const paused = game.phase === 'paused';
    const won = game.phase === 'victory';
    const finalStage = game.level === Festival.levels.length - 1;
    elements.title.hidden = !title;
    elements.hud.hidden = !playing;
    elements.tools.hidden = !playing;
    elements.overlay.hidden = title || playing;
    if (title) {
      updateSelection();
      if (focus) elements.play.focus({ preventScroll: true });
    } else if (playing) {
      updateHud();
      if (focus) elements.field.focus({ preventScroll: true });
    } else {
      held.clear();
      pointer = null;
      write(elements.overline, `SHIFT ${game.level + 1} · ${game.stage.name.toUpperCase()}`);
      write(elements.headline, paused ? 'Service paused' : won ? (finalStage ? 'Grand feast complete!' : 'Shift complete!') : 'Kitchen closed');
      write(elements.summary, paused
        ? 'Your kitchen will be here when you return.'
        : `${game.score} / ${game.stage.goal} points · ${game.served} served · Best streak ${game.best}`);
      overlayAction = paused ? 'resume' : won ? (finalStage ? 'menu' : 'next_level') : 'restart';
      write(elements.continue, paused ? 'Resume' : won ? (finalStage ? 'Back to stages' : 'Next stage') : 'Try again');
      elements.replay.hidden = !paused && !won;
      elements.menu.hidden = won && finalStage;
      if (focus) elements.continue.focus({ preventScroll: true });
    }
  }

  function begin(level) {
    held.clear();
    pointer = null;
    renderer.reset();
    game.begin('playing', level);
    audio.play('start');
    showPhase();
    return true;
  }

  function sendAction(action, payload) {
    const input = typeof action === 'string' ? { ...payload, type: action } : action;
    if (typeof input?.type !== 'string') return false;
    const type = input.type.trim().toLowerCase();
    switch (type) {
      case 'start': {
        const stage = input.level ?? input.stage ?? game.level + 1;
        return Number.isInteger(stage) && stage >= 1 && stage <= Festival.levels.length ? begin(stage - 1) : false;
      }
      case 'restart':
        return begin(game.level);
      case 'next_level':
        return game.phase === 'victory' && game.level < Festival.levels.length - 1 ? begin(game.level + 1) : false;
      case 'pause':
      case 'resume':
        if (game.phase !== (type === 'pause' ? 'playing' : 'paused')) return false;
        game.setPhase(type === 'pause' ? 'paused' : 'playing');
        showPhase();
        return true;
      case 'menu':
        renderer.reset();
        game.begin('title');
        showPhase();
        return true;
      case 'move':
      case 'drag':
      case 'tap':
        return game.aim(input.x);
      case 'left':
      case 'right':
        return game.aim(game.x + (type === 'left' ? -76 : 76));
      case 'upgrade':
        return game.upgrade();
      case 'serve':
      case 'rush':
        return game.serve();
      default:
        return false;
    }
  }

  window.__omGame = Object.freeze({
    getState() {
      const phase = mappedPhase[game.phase];
      return {
        selfId: 'player-1',
        players: { 'player-1': { connected: true, x: game.x, z: 0 } },
        phase,
        result: phase === 'win' || phase === 'loss' ? phase : null,
      };
    },
    getStats() {
      return {
        score: game.score, level: game.level + 1, tick: game.tick, time: game.time,
        served: game.served, combo: game.combo, bestCombo: game.best, tips: game.coins,
        tray: game.tray, rush: game.rush, charge: game.charge, patience: game.patience,
        goal: game.stage.goal, playerX: game.x,
      };
    },
    sendAction,
    runSelfTests: feastSelfTests,
  });

  function connect(id, operation) {
    elements[id].addEventListener('click', () => {
      audio.unlock();
      operation();
    });
  }

  const cycle = delta => {
    game.begin('title', (game.level + delta + Festival.levels.length) % Festival.levels.length);
    updateSelection();
    audio.play('select');
  };
  connect('previous', () => cycle(-1));
  connect('next', () => cycle(1));
  connect('play', () => sendAction('start'));
  connect('pause', () => sendAction('pause'));
  connect('continue', () => sendAction(overlayAction));
  connect('replay', () => sendAction('restart'));
  connect('menu', () => sendAction('menu'));
  connect('upgrade', () => sendAction('upgrade'));
  connect('rush', () => sendAction('rush'));

  const canvas = elements.field;
  canvas.tabIndex = -1;
  function follow(event) {
    const bounds = canvas.getBoundingClientRect();
    sendAction({ type: 'move', x: (event.clientX - bounds.left) / bounds.width * Festival.width });
  }
  canvas.addEventListener('pointerdown', event => {
    if (game.phase !== 'playing' || pointer !== null || event.button !== 0) return;
    audio.unlock();
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
    follow(event);
  });
  canvas.addEventListener('pointermove', event => {
    if (event.pointerId === pointer) follow(event);
  });
  canvas.addEventListener('lostpointercapture', event => {
    if (event.pointerId === pointer) pointer = null;
  });

  const left = ['ArrowLeft', 'KeyA'];
  const right = ['ArrowRight', 'KeyD'];
  window.addEventListener('keydown', event => {
    if (event.code === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
      event.preventDefault();
      if (!event.repeat) sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    } else if (game.phase === 'playing' && (left.includes(event.code) || right.includes(event.code))) {
      event.preventDefault();
      held.add(event.code);
    } else if (game.phase === 'playing' && event.code === 'Space' && event.target.tagName !== 'BUTTON') {
      event.preventDefault();
      if (!event.repeat) {
        audio.unlock();
        sendAction('serve');
      }
    }
  });
  window.addEventListener('keyup', event => held.delete(event.code));
  window.addEventListener('blur', () => held.clear());
  document.addEventListener('visibilitychange', () => {
    lastFrame = undefined;
    if (document.hidden && game.phase === 'playing') sendAction('pause');
  });

  function resize() {
    renderer.resize();
    renderer.draw(game, sceneTime, 0);
  }
  resize();
  new ResizeObserver(resize).observe(canvas);
  showPhase(false);

  function frame(now) {
    const dt = lastFrame === undefined ? 0 : clamp((now - lastFrame) / 1000, 0, .045);
    lastFrame = now;
    if (game.phase !== 'paused') sceneTime += dt;
    const phase = game.phase;
    const direction = Number(right.some(code => held.has(code))) - Number(left.some(code => held.has(code)));
    game.step(dt, direction);
    if (game.phase !== phase) showPhase();
    if (game.phase === 'playing') updateHud();
    renderer.draw(game, sceneTime, game.phase === 'paused' ? 0 : dt);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
bootstrapGameSdk('gourmet-piggy-feast');
