'use strict';

import { bootstrapGameSdk } from './sdk.js';
(() => {
  const game = createGame();
  const byId = id => document.getElementById(id);
  const canvas = byId('scene');
  const renderer = createRenderer(canvas);
  const audio = createAudio();
  const menu = byId('menu'), hud = byId('hud'), judgments = byId('judgments');
  const brand = byId('brand'), guidance = byId('guidance'), overlay = byId('overlay');
  const levels = byId('levels'), advanceButton = byId('continue'), announcer = byId('announcer');
  const score = byId('score'), stageNumber = byId('stage'), combo = byId('combo');
  const fake = byId('fake'), real = byId('real'), play = byId('play');
  let lastPhase, lastFeedback, lastTime, pointer;

  window.__omGame = {
    getState: game.getState,
    getStats: game.getStats,
    sendAction: dispatch,
    runSelfTests: runGameSelfTests
  };

  CONFIG.levels.forEach((stage, index) => {
    levels.add(new Option(String(index + 1).padStart(2, '0') + ' · ' + stage.name, String(index)));
  });

  function refresh() {
    const state = game.view;
    const phase = state.phase;
    if (phase !== lastPhase) {
      menu.hidden = brand.hidden = phase !== 'title';
      hud.hidden = judgments.hidden = phase !== 'playing';
      overlay.hidden = phase === 'playing' || phase === 'title';
      guidance.hidden = !overlay.hidden;
      guidance.classList.toggle('center', phase === 'playing');
      guidance.textContent = phase === 'title' ? 'TAP, SWIPE, OR USE THE ARROW KEYS'
        : 'SWIPE LEFT FOR FAKE · SWIPE RIGHT FOR GENUINE';
      if (phase === 'title') levels.value = state.level;
      if (!overlay.hidden) {
        const won = phase === 'victory';
        const paused = phase === 'paused';
        const finalStage = state.level === CONFIG.levels.length - 1;
        byId('outcome').textContent = paused ? 'On a break' : won ? (finalStage ? 'Collection cleared' : 'Stage cleared') : 'Shipment failed';
        byId('summary').textContent = paused ? game.stage().name + ' · Inspection paused'
          : state.correct + '/' + game.stage().cases.length + ' correct · ' + state.score + ' points · Best streak ' + state.bestCombo;
        advanceButton.textContent = paused ? 'RESUME' : won ? (finalStage ? 'PLAY AGAIN' : 'NEXT STAGE') : 'TRY AGAIN';
        advanceButton.dataset.action = paused ? 'resume' : won && !finalStage ? 'next_level' : 'restart';
        advanceButton.focus({ preventScroll: true });
      } else if (lastPhase !== undefined) {
        (phase === 'title' ? play : byId('pause')).focus({ preventScroll: true });
      }
      if (phase === 'victory' || phase === 'gameover') audio.cue(phase === 'victory' ? 'win' : 'loss');
      lastPhase = phase;
    }
    score.textContent = String(state.score).padStart(4, '0');
    stageNumber.textContent = String(state.level + 1).padStart(2, '0');
    combo.textContent = state.combo;
    for (const button of [fake, real]) button.setAttribute('aria-disabled', String(Boolean(state.feedback)));
    if (state.feedback && lastFeedback !== state.feedback) {
      const feedback = state.feedback;
      renderer.burst(feedback, state.combo);
      audio.cue(feedback.timedOut ? 'timeout' : feedback.correct ? 'correct' : 'wrong', state.combo);
      announcer.textContent = (feedback.timedOut ? 'Time expired. ' : feedback.correct ? 'Correct. ' : 'Incorrect. ') + feedback.reason + '.';
    }
    lastFeedback = state.feedback;
  }

  function dispatch(input) {
    const action = typeof input === 'string' ? input : input?.action ?? input?.type;
    const level = typeof input === 'object' && input !== null ? input.level : undefined;
    const changed = game.send(action, level);
    if (changed) {
      if (['start', 'restart', 'next_level', 'title', 'select_stage'].includes(action)) {
        renderer.clear();
        if (action !== 'title' && action !== 'select_stage') audio.cue('start');
      }
      refresh();
    }
    return changed;
  }

  function interact(action) { audio.unlock(); dispatch(action); }
  play.addEventListener('click', () => interact('start'));
  levels.addEventListener('change', () => dispatch({ action: 'select_stage', level: Number(levels.value) }));
  byId('pause').addEventListener('click', () => interact('pause'));
  fake.addEventListener('click', () => interact('fake'));
  real.addEventListener('click', () => interact('genuine'));
  advanceButton.addEventListener('click', () => interact(advanceButton.dataset.action));
  byId('back').addEventListener('click', () => dispatch('title'));

  window.addEventListener('keydown', event => {
    if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.target === levels) return;
    const phase = game.view.phase;
    let action;
    if (event.key === 'ArrowLeft' && phase === 'playing') action = 'fake';
    if (event.key === 'ArrowRight' && phase === 'playing') action = 'genuine';
    if (event.key === 'Escape' && phase === 'playing') action = 'pause';
    if (event.key === 'Escape' && phase === 'paused') action = 'resume';
    if (action) { event.preventDefault(); interact(action); }
  });

  canvas.addEventListener('pointerdown', event => {
    if (game.view.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
    audio.unlock();
  });
  canvas.addEventListener('pointerup', event => {
    if (pointer?.id !== event.pointerId) return;
    const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
    pointer = null;
    if (Math.abs(dx) >= CONFIG.swipeThreshold && Math.abs(dx) > Math.abs(dy)) {
      dispatch(dx < 0 ? 'fake' : 'genuine');
    }
  });
  canvas.addEventListener('pointercancel', () => { pointer = null; });
  document.addEventListener('visibilitychange', () => {
    lastTime = undefined;
    if (document.hidden && game.view.phase === 'playing') dispatch('pause');
  });

  function frame(now) {
    const dt = lastTime === undefined ? 0 : Math.min(CONFIG.maxDelta, Math.max(0, (now - lastTime) / 1000));
    lastTime = now;
    game.step(dt);
    if (game.view.phase !== lastPhase || game.view.feedback !== lastFeedback) refresh();
    renderer.draw(game, dt);
    requestAnimationFrame(frame);
  }

  refresh();
  renderer.draw(game, 0);
  requestAnimationFrame(frame);
})();
bootstrapGameSdk('fake-or-break-sg');
