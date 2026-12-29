'use strict';

import { bootstrapGameSdk, sdkStorage } from './sdk.js';
(() => {
  const { levels, width, height, storageSlot, arena } = PHANTOM_CONFIG;
  const get = id => document.getElementById(id);
  const canvas = get('field');
  const game = new PhantomGame.Game();
  const renderer = new PhantomRenderer(canvas);
  const audio = new PhantomAudio();
  const ui = {
    title: get('title-screen'), hud: get('hud'), stage: get('stage'), stageNumber: get('stage-number'),
    missionNumber: get('mission-number'), mission: get('mission-title'), guidance: get('guidance'),
    score: get('score'), ammo: get('ammo'), remaining: get('remaining'), play: get('play'),
    pause: get('pause'), sound: get('sound'), modal: get('modal'), label: get('modal-label'),
    heading: get('modal-title'), summary: get('modal-summary'), primary: get('modal-primary'),
    missions: get('modal-title-screen')
  };
  let activePointer = null;
  let keyboardSight = null;
  let resultDelay = 0;
  let modalAction = '';
  let lastFrame = null;

  const pad = (value, digits = 2) => String(value).padStart(digits, '0');

  // The bridge is ready as soon as this entry script executes, before the first frame.
  window.__omGame = {
    getState: () => game.getState(),
    getStats: () => game.getStats(),
    sendAction,
    runSelfTests: PhantomGame.runSelfTests
  };

  for (const [index, level] of levels.entries()) {
    ui.stage.add(new Option(level.name, String(index + 1)));
  }

  function recordVictory() {
    try {
      const records = JSON.parse(sdkStorage.getItem(storageSlot) || '{}') || {};
      const best = Math.max(game.score, Number(records[game.level + 1]) || 0);
      sdkStorage.setItem(storageSlot, JSON.stringify({ ...records, [game.level + 1]: best }));
      return best;
    } catch {
      return game.score;
    }
  }

  let best = 0;
  function consume() {
    for (const event of game.events.splice(0)) {
      renderer.consume(event);
      audio.play(event);
      if (event.type === 'victory' || event.type === 'gameover') {
        resultDelay = renderer.reduced.matches ? 0 : 0.62;
        if (event.type === 'victory') best = recordVictory();
      }
    }
  }

  function sync() {
    const title = game.phase === 'title';
    const modal = game.phase === 'paused' ||
      (resultDelay <= 0 && (game.phase === 'victory' || game.phase === 'gameover'));
    const wasModal = !ui.modal.hidden;
    ui.title.hidden = !title;
    ui.hud.hidden = title;
    ui.pause.hidden = game.phase !== 'playing';
    ui.sound.hidden = modal;
    ui.hud.inert = modal;
    canvas.inert = title || modal;
    ui.modal.hidden = !modal;
    ui.stage.value = String(game.level + 1);
    ui.stageNumber.textContent = pad(game.level + 1);
    ui.missionNumber.textContent = 'Mission ' + pad(game.level + 1) + ' / ' + levels.length;
    ui.mission.textContent = game.stage.name;
    ui.guidance.textContent = game.stage.hint;
    ui.score.textContent = pad(game.score, 4);
    ui.remaining.textContent = pad(game.remaining);
    ui.ammo.textContent = pad(game.ammo);
    if (!modal) return;

    const lastMission = game.level + 1 === levels.length;
    if (game.phase === 'paused') {
      ui.label.textContent = game.stage.name;
      ui.heading.textContent = 'Mission paused';
      ui.summary.textContent = 'Resume when you’re ready.';
      ui.primary.textContent = 'Resume';
      modalAction = 'resume';
    } else if (game.phase === 'victory') {
      ui.label.textContent = lastMission ? 'Campaign complete' : 'Mission complete';
      ui.heading.textContent = lastMission ? 'Last rooftop cleared' : 'Rooftop secured';
      ui.summary.textContent = game.score + ' points · ' + game.getStats().accuracy + '% accuracy · Best ' + best;
      ui.primary.textContent = lastMission ? 'Replay mission' : 'Next mission';
      modalAction = lastMission ? 'restart' : 'next_level';
    } else {
      ui.label.textContent = 'Mission failed';
      ui.heading.textContent = 'Out of rounds';
      ui.summary.textContent = game.remaining + (game.remaining === 1 ? ' target left' : ' targets left') +
        ' · ' + game.score + ' points';
      ui.primary.textContent = 'Retry mission';
      modalAction = 'restart';
    }
    if (!wasModal) ui.primary.focus({ preventScroll: true });
  }

  function clearPointer() {
    const previous = activePointer;
    activePointer = null;
    if (previous !== null && canvas.hasPointerCapture(previous)) canvas.releasePointerCapture(previous);
  }

  function sendAction(action) {
    const name = typeof action === 'string' ? action : action?.type ?? action?.action;
    const previous = game.phase;
    const accepted = game.dispatch(name, typeof action === 'object' && action !== null ? action : undefined);
    if (!accepted) return false;
    if (name === 'aim' || name === 'cancel_aim') return true;
    if (['title', 'select_level', 'start', 'restart', 'next_level'].includes(name)) {
      clearPointer();
      resultDelay = 0;
      keyboardSight = null;
      renderer.reset();
    }
    if (name === 'pause') clearPointer();
    consume();
    sync();
    if (game.phase === 'playing' && (previous !== 'playing' || name === 'restart')) canvas.focus({ preventScroll: true });
    if (name === 'title') ui.stage.focus({ preventScroll: true });
    return true;
  }

  function activate(action) {
    audio.unlock();
    return sendAction(action);
  }

  function position(event) {
    const bounds = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - bounds.left) * width / bounds.width,
      y: (event.clientY - bounds.top) * height / bounds.height
    };
  }

  canvas.addEventListener('pointerdown', event => {
    if (game.phase !== 'playing' || activePointer !== null || event.button !== 0) return;
    const point = position(event);
    if (point.y < arena.top - 12 || point.y > arena.bottom + 24) return;
    event.preventDefault();
    audio.unlock();
    canvas.focus({ preventScroll: true });
    activePointer = event.pointerId;
    canvas.setPointerCapture(activePointer);
    sendAction({ type: 'aim', ...point });
  });
  canvas.addEventListener('pointermove', event => {
    if (event.pointerId === activePointer) sendAction({ type: 'aim', ...position(event) });
  });
  canvas.addEventListener('pointerup', event => {
    if (event.pointerId !== activePointer) return;
    clearPointer();
    sendAction({ type: 'release', ...position(event) });
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, event => {
      if (event.pointerId !== activePointer) return;
      clearPointer();
      sendAction('cancel_aim');
    });
  }

  ui.stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(ui.stage.value) }));
  ui.play.addEventListener('click', () => activate('start'));
  ui.pause.addEventListener('click', () => sendAction('pause'));
  ui.primary.addEventListener('click', () => activate(modalAction));
  ui.missions.addEventListener('click', () => sendAction('title'));
  ui.sound.addEventListener('click', () => {
    audio.setMuted(!audio.muted);
    ui.sound.setAttribute('aria-pressed', String(audio.muted));
    const label = audio.muted ? 'Unmute sound' : 'Mute sound';
    ui.sound.setAttribute('aria-label', label);
    ui.sound.title = label;
    if (!audio.muted) audio.unlock();
  });

  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  canvas.addEventListener('keydown', event => {
    if (game.phase !== 'playing') return;
    const direction = directions[event.key];
    if (!direction && event.code !== 'Space') return;
    event.preventDefault();
    const point = game.aim ?? keyboardSight ?? { x: game.origin.x, y: 310 };
    if (direction) {
      const step = event.shiftKey ? 3 : 12;
      keyboardSight = {
        x: Math.max(0, Math.min(width, point.x + direction[0] * step)),
        y: Math.max(arena.top, Math.min(arena.bottom - 12, point.y + direction[1] * step))
      };
      sendAction({ type: 'aim', ...keyboardSight });
    } else if (!event.repeat) {
      activate({ type: 'fire', ...point });
    }
  });
  canvas.addEventListener('blur', () => {
    clearPointer();
    sendAction('cancel_aim');
  });
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      if (game.phase === 'playing') sendAction('pause');
      else if (game.phase === 'paused') sendAction('resume');
    }
    if (event.key === 'Tab' && !ui.modal.hidden) {
      const first = ui.primary;
      const last = ui.missions;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && game.phase === 'playing') sendAction('pause');
    lastFrame = null;
  });

  function frame(now) {
    const dt = lastFrame === null ? 0 : Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
    lastFrame = now;
    game.update(dt);
    if (game.phase !== 'paused') renderer.update(dt);
    if (resultDelay > 0) {
      resultDelay = Math.max(0, resultDelay - dt);
      if (resultDelay === 0) sync();
    }
    renderer.draw(game);
    requestAnimationFrame(frame);
  }

  sync();
  renderer.resize();
  new ResizeObserver(() => renderer.resize()).observe(canvas);
  requestAnimationFrame(frame);
})();
bootstrapGameSdk('phantom-shooter');
