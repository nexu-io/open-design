import { bootstrapGameSdk } from './sdk.js';
(() => {
  'use strict';
  const C = window.GolfConfig;
  const game = new window.GolfGame();
  const byId = id => document.getElementById(id);
  const ids = ['shell', 'course', 'sound', 'menu', 'stage', 'play', 'preview-number', 'preview-name',
    'preview-par', 'hud', 'hole-label', 'hole-name', 'par', 'strokes', 'score', 'pause',
    'hint-text', 'power', 'power-fill', 'overlay', 'result-label', 'result-title', 'result-detail',
    'continue', 'retry', 'back'];
  const ui = Object.fromEntries(ids.map(id => [id, byId(id)]));
  const renderer = new window.GolfRenderer(ui.course);
  const audio = new window.GolfAudio();
  const pad = value => String(value).padStart(2, '0');
  let drag = null;
  let hover = null;
  let previousPhase = null;
  let previousHud = '';
  let pauseAt = 0;
  let winDelay = 0;

  function getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.ball.x, z: game.ball.z } },
      phase: game.phase,
      result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
    };
  }

  function getStats() {
    return {
      score: game.score, level: game.levelIndex + 1, tick: game.tick, strokes: game.shots,
      par: game.level.par, penalties: game.penalties, combo: game.combo, holesCompleted: game.completed,
    };
  }

  function clearInput() {
    const pointer = drag?.pointer;
    drag = null;
    hover = null;
    if (pointer !== undefined && ui.course.hasPointerCapture(pointer)) ui.course.releasePointerCapture(pointer);
  }

  function sendAction(action) {
    const type = typeof action === 'string' ? action : action?.type;
    let changed = true;
    switch (type) {
      case 'start':
        if (game.phase !== 'ready') return false;
        game.start();
        audio.unlock();
        audio.play({ type: 'start' });
        break;
      case 'restart':
        game.restart();
        audio.unlock();
        break;
      case 'pause':
        if (game.phase !== 'playing') return false;
        game.phase = 'paused';
        pauseAt = performance.now();
        break;
      case 'resume':
        if (game.phase !== 'paused') return false;
        game.phase = 'playing';
        break;
      case 'next_level':
        changed = game.next();
        break;
      case 'select_level':
        if (!Number.isInteger(action.level) || action.level < 1 || action.level > C.levels.length || game.phase !== 'ready') return false;
        game.select(action.level - 1);
        break;
      case 'menu':
        game.load(game.levelIndex, 'ready');
        break;
      case 'putt':
        if (!game.readyForShot()) return false;
        audio.unlock();
        return game.putt(action.x, action.z, action.power);
      case 'tap':
        if (!game.readyForShot()) return false;
        audio.unlock();
        return game.tap(action.x ?? game.level.pin[0], action.z ?? game.level.pin[1]);
      default:
        return false;
    }
    if (!changed) return false;
    if (type !== 'pause' && type !== 'resume') {
      renderer.reset();
      winDelay = 0;
    }
    clearInput();
    renderer.layout(game.phase === 'ready');
    syncHud(true);
    return true;
  }

  function runSelfTests() {
    const results = {};
    const sim = () => new window.GolfGame();
    const settle = game => {
      for (let i = 0; i < 800 && game.phase === 'playing' && game.moving; i += 1) game.update(1 / 60);
    };
    const check = (name, detail, test) => {
      try {
        results[name] = { pass: Boolean(test()), detail };
      } catch (error) {
        results[name] = { pass: false, detail: String(error) };
      }
    };
    check('bridge_state', 'Reports the live single player and stable numeric stats.', () => {
      const first = getStats();
      const state = getState();
      return state.selfId === 'player-1' && state.players[state.selfId].connected
        && Object.values(first).every(Number.isFinite) && first.tick === getStats().tick;
    });
    check('course_catalog', 'Nine holes have valid tee, pin and stroke limits.', () =>
      C.levels.length === 9 && C.levels.every(level => [level.tee, level.pin].every(([x, z]) =>
        x > C.rail && x < C.width - C.rail && z > C.rail && z < C.depth - C.rail) && level.limit > level.par));
    check('simulation_clock', 'Only active updates advance ticks and a paused shot stays still.', () => {
      const s = sim();
      s.update(1 / 60);
      s.start();
      s.putt(1, 0, .5);
      s.update(1 / 60);
      const x = s.ball.x;
      s.phase = 'paused';
      s.update(.05);
      return s.tick === 1 && x > s.level.tee[0] && s.ball.x === x;
    });
    check('bank_and_roll', 'Rails reflect the ball and turf rolling friction brings it to rest.', () => {
      const s = sim();
      s.start();
      s.putt(-1, 0, .7);
      settle(s);
      return s.events.some(event => event.type === 'bank') && !s.moving && s.ball.vx === 0 && s.shots === 1;
    });
    check('water_penalty', 'A water ball adds a stroke and returns to the previous lie.', () => {
      const s = sim();
      s.start(2);
      s.tap(405, 226);
      settle(s);
      return s.penalties === 1 && s.shots === 2 && s.ball.x === s.level.tee[0] && s.phase === 'playing';
    });
    check('cup_and_progression', 'A clean opening putt scores points and unlocks the next hole in the round.', () => {
      const s = sim();
      s.start();
      s.tap(...s.level.pin);
      settle(s);
      return s.phase === 'win' && s.score > 0 && s.completed === 1 && s.next() && s.levelIndex === 1 && s.shots === 0;
    });
    check('stroke_limit_and_retry', 'The stroke limit ends the hole and replay starts from the tee.', () => {
      const s = sim();
      s.start();
      s.shots = s.level.limit - 1;
      s.putt(-1, 0, .1);
      settle(s);
      if (s.phase !== 'loss') return false;
      s.restart();
      return s.phase === 'playing' && s.shots === 0 && s.ball.x === s.level.tee[0];
    });
    return results;
  }

  window.__omGame = { getState, getStats, sendAction, runSelfTests };

  function text(id, value) {
    ui[id].textContent = value;
  }

  function syncHud(force = false) {
    const phase = game.phase;
    const showOverlay = phase === 'paused' || phase === 'loss' || (phase === 'win' && winDelay <= 0);
    const signature = [phase, showOverlay, game.levelIndex, game.shots, game.score, game.moving, game.resetTime > 0].join('|');
    if (!force && signature === previousHud) return;
    previousHud = signature;
    ui.shell.dataset.phase = phase;
    ui.menu.hidden = phase !== 'ready';
    ui.hud.hidden = phase === 'ready';
    ui.pause.hidden = phase !== 'playing';
    const number = pad(game.levelIndex + 1);
    const { name, par, limit } = game.level;
    ui.stage.value = String(game.levelIndex + 1);
    text('preview-number', number);
    text('preview-name', name);
    text('preview-par', `PAR ${par}`);
    text('hole-label', `HOLE ${number} / ${pad(C.levels.length)}`);
    text('hole-name', name);
    text('par', par);
    text('score', game.score);
    text('strokes', `${game.shots} / ${limit}`);
    text('hint-text', game.resetTime > 0 ? 'Water hazard · One-stroke penalty' :
      game.moving ? 'Ball in motion' : 'Tap to putt · Drag back for power');
    const overlayWasHidden = ui.overlay.hidden;
    ui.overlay.hidden = !showOverlay;
    ui.sound.hidden = showOverlay;
    if (showOverlay) {
      const paused = phase === 'paused';
      const won = phase === 'win';
      const last = game.levelIndex === C.levels.length - 1;
      const label = won && last ? 'ROUND COMPLETE' : `HOLE ${number} · PAR ${par}`;
      const title = paused ? 'Paused' : won ? (last ? 'Well played' :
        game.shots === 1 ? 'Hole in one' : game.shots < par ? 'Under par' :
          game.shots === par ? 'On par' : 'Holed out') : 'Out of strokes';
      text('result-label', label);
      text('result-title', title);
      text('result-detail', paused ? 'Take a breather. Your ball stays where you left it.' :
        won ? `${game.shots} ${game.shots === 1 ? 'stroke' : 'strokes'} · +${game.earned} points${game.combo > 1 ? ` · ${game.combo}× streak` : ''}` :
          'Give this hole another go.');
      text('continue', paused ? 'RESUME' : won ? (last ? 'HOLE SELECT' : 'NEXT HOLE') : 'TRY AGAIN');
      ui.retry.hidden = !won;
      ui.back.hidden = won && last;
      if (overlayWasHidden) ui.continue.focus({ preventScroll: true });
    } else if (!overlayWasHidden || (phase === 'playing' && previousPhase === 'ready')) {
      (phase === 'ready' ? ui.play : ui.pause).focus({ preventScroll: true });
    }
    previousPhase = phase;
  }

  C.levels.forEach((level, index) => {
    const option = document.createElement('option');
    option.value = String(index + 1);
    option.textContent = `${pad(index + 1)}  ·  ${level.name}  /  Par ${level.par}`;
    ui.stage.append(option);
  });
  ui.stage.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(ui.stage.value) }));
  ui.play.addEventListener('click', () => sendAction('start'));
  ui.pause.addEventListener('click', () => sendAction('pause'));
  ui.retry.addEventListener('click', () => sendAction('restart'));
  ui.back.addEventListener('click', () => sendAction('menu'));
  ui.continue.addEventListener('click', () => {
    if (game.phase === 'paused') sendAction('resume');
    else if (game.phase === 'loss') sendAction('restart');
    else if (!sendAction('next_level')) sendAction('menu');
  });
  ui.sound.addEventListener('click', () => {
    audio.mute(!audio.muted);
    if (!audio.muted) audio.unlock();
    ui.sound.setAttribute('aria-pressed', String(audio.muted));
    ui.sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  });

  function pointerPosition(event) {
    const rect = ui.course.getBoundingClientRect();
    return renderer.unproject(event.clientX - rect.left, event.clientY - rect.top);
  }

  function aimFrom(point) {
    if (!point || !game.readyForShot()) return null;
    if (drag?.pulled) {
      const x = drag.origin.x - point.x;
      const z = drag.origin.z - point.z;
      return { x, z, power: Math.min(1, Math.hypot(x, z) / C.dragMax) };
    }
    const x = point.x - game.ball.x;
    const z = point.z - game.ball.z;
    return { x, z, power: Math.min(1, Math.sqrt(2 * C.roll * Math.hypot(x, z)) / C.maxSpeed) };
  }

  ui.course.addEventListener('pointerdown', event => {
    if (!game.readyForShot() || drag || event.button !== 0) return;
    audio.unlock();
    const point = pointerPosition(event);
    if (point.x < 0 || point.x > C.width || point.z < 0 || point.z > C.depth) return;
    drag = { pointer: event.pointerId, origin: point, startX: event.clientX, startY: event.clientY, pulled: false };
    hover = point;
    ui.course.setPointerCapture(event.pointerId);
  });
  ui.course.addEventListener('pointermove', event => {
    if (drag && drag.pointer !== event.pointerId) return;
    hover = pointerPosition(event);
    if (drag && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 8) drag.pulled = true;
  });
  ui.course.addEventListener('pointerup', event => {
    if (drag?.pointer !== event.pointerId) return;
    const point = pointerPosition(event);
    const aim = aimFrom(point);
    const pulled = drag.pulled;
    clearInput();
    if (pulled && aim) sendAction({ type: 'putt', ...aim });
    else sendAction({ type: 'tap', x: point.x, z: point.z });
  });
  ui.course.addEventListener('pointercancel', event => {
    if (drag?.pointer === event.pointerId) clearInput();
  });
  ui.course.addEventListener('lostpointercapture', event => {
    if (drag?.pointer === event.pointerId) clearInput();
  });
  ui.course.addEventListener('pointerleave', () => { if (!drag) hover = null; });
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      if (game.phase === 'playing') sendAction('pause');
      else if (game.phase === 'paused' && performance.now() - pauseAt > 130) sendAction('resume');
    }
    if (event.code === 'Space' && !event.repeat && game.readyForShot() && !event.target.closest('button, select')) {
      event.preventDefault();
      sendAction('tap');
    }
  });

  function resize() {
    renderer.resize();
    renderer.layout(game.phase === 'ready');
    clearInput();
  }

  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && game.phase === 'playing') sendAction('pause');
  });
  resize();
  syncHud(true);
  let last = performance.now();

  function frame(now) {
    const dt = Math.min(.05, Math.max(0, (now - last) / 1000));
    last = now;
    if (game.phase === 'playing') game.update(dt);
    winDelay = Math.max(0, winDelay - dt);
    for (const event of game.events.splice(0)) {
      renderer.effect(event, game.combo);
      audio.play(event);
      if (event.type === 'win') winDelay = 1.0;
    }
    const aim = aimFrom(hover);
    ui.power.hidden = !drag || !aim;
    if (aim && drag) ui['power-fill'].style.transform = `scaleX(${aim.power})`;
    renderer.draw(game, game.phase === 'paused' ? 0 : dt, now / 1000, aim);
    syncHud();
    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
})();
bootstrapGameSdk('golf');
