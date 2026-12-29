import { bootstrapGameSdk } from './sdk.js';
(() => {
  const { config: C, Game, Renderer, Audio } = window.DrawToSmash;
  const id = name => document.getElementById(name);
  const cabinet = id('cabinet');
  const field = id('field');
  const picker = id('stage');
  const dialog = id('dialog');
  const continueButton = id('continue');
  const hintButton = id('hint');
  const soundButton = id('sound');
  const prompt = id('prompt');
  const inkBar = id('ink');
  const remaining = id('egg-count');
  const score = id('score');
  const audio = new Audio();
  const view = new Renderer(field);
  const game = new Game((type, data) => {
    view.event(type, data);
    audio.event(type, data);
  });

  let pointer = null;
  let keyboard = null;
  let shownPhase = 'ready';
  let stamp = '';
  let meter = -1;

  function setPointer(next) {
    const previousPointer = pointer;
    pointer = next;
    if (previousPointer !== null && field.hasPointerCapture(previousPointer)) field.releasePointerCapture(previousPointer);
    if (next !== null) field.setPointerCapture(next);
  }

  function hud() {
    const { phase } = game;
    if (shownPhase !== phase) {
      shownPhase = phase;
      cabinet.dataset.phase = phase;
      field.tabIndex = phase === 'playing' ? 0 : -1;
      id('hud').hidden = phase === 'ready';
      dialog.hidden = phase === 'playing' || phase === 'ready';
      cabinet.querySelector('.topbar').inert = !dialog.hidden;
      if (!dialog.hidden) {
        const final = game.index === C.levels.length - 1;
        const entry = {
          paused: ['Paused', 'Your shot is right where you left it.', 'Resume'],
          win: [final ? 'Grand slam!' : 'All cracked!', game.score.toLocaleString('en') + ' points', final ? 'Stage select' : 'Next stage'],
          loss: ['Missed a shell?', game.remaining === 1 ? 'One egg is still standing.' : game.remaining + ' eggs are still standing.', 'Try again']
        }[phase];
        id('result-title').textContent = entry[0];
        id('result-copy').textContent = entry[1];
        continueButton.textContent = entry[2];
        id('stages').hidden = final && phase === 'win';
        continueButton.focus({ preventScroll: true });
      } else {
        (phase === 'ready' ? id('play') : field).focus({ preventScroll: true });
      }
    }
    const nextStamp = [game.index, phase, game.remaining, game.score, game.hint, Boolean(game.body)].join('/');
    if (nextStamp !== stamp) {
      stamp = nextStamp;
      picker.value = String(game.index);
      id('stage-number').textContent = 'STAGE ' + String(game.index + 1).padStart(2, '0') + ' / ' + C.levels.length;
      id('stage-name').textContent = game.level.name;
      remaining.textContent = game.combo + ' / ' + game.eggs.length;
      score.textContent = game.score.toLocaleString('en');
      hintButton.disabled = Boolean(game.body);
      hintButton.setAttribute('aria-pressed', String(game.hint));
      prompt.textContent = game.hint ? game.level.cue
        : game.body ? 'Watch your shot.' : 'Drag to draw  ·  Release to drop';
    }
    const percent = Math.round((1 - game.ink / game.level.ink) * 100);
    if (percent !== meter) {
      meter = percent;
      inkBar.style.width = percent + '%';
      inkBar.parentElement.setAttribute('aria-valuenow', String(percent));
    }
  }

  function submit(target, points) {
    if (!Array.isArray(points) || !points.length || points.length > 1500 ||
        !points.every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y)) || !target.begin(points[0])) return false;
    for (const point of points.slice(1)) target.extend(point);
    return target.release();
  }

  // Bridge coordinates use the logical canvas size from config, independent of CSS size.
  function sendAction(action) {
    const type = typeof action === 'string' ? action : action?.type;
    const p = action?.point ?? action;
    let accepted;
    switch (type) {
      case 'start':
        game.load(action?.levelIndex ?? game.index);
        accepted = true;
        break;
      case 'select_stage':
        if (game.phase !== 'ready' || !Number.isInteger(action.index) || !C.levels[action.index]) return false;
        game.load(action.index, 'ready');
        accepted = true;
        break;
      case 'restart':
        game.restart();
        accepted = true;
        break;
      case 'pause': accepted = game.pause(); break;
      case 'resume': accepted = game.resume(); break;
      case 'next_level': accepted = game.next(); break;
      case 'title':
        game.load(game.index, 'ready');
        accepted = true;
        break;
      case 'hint':
        if (game.phase !== 'playing' || game.body) return false;
        game.hint = !game.hint;
        accepted = true;
        break;
      case 'draw_start':
      case 'drag_start': return game.begin(p);
      case 'draw_move':
      case 'drag_move':
        if (!game.drawing) return false;
        game.extend(p);
        return true;
      case 'draw_end':
      case 'drag_end':
      case 'drop':
        game.extend(p, 0);
        accepted = game.release();
        break;
      case 'draw_cancel':
      case 'drag_cancel':
        game.cancel();
        accepted = true;
        break;
      case 'draw': accepted = submit(game, action?.points); break;
      case 'tap': accepted = submit(game, [p]); break;
      default: return false;
    }
    if (accepted) {
      if (type !== 'hint') setPointer(null);
      if (!game.drawing && type !== 'hint') keyboard = null;
      hud();
    }
    return accepted;
  }

  function getState() {
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.body?.x ?? 0, z: game.body?.y ?? 0 } },
      phase: game.phase,
      result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null
    };
  }

  function getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick,
      eggs: game.eggs.length, cracked: game.combo, inkRemaining: Math.round(game.level.ink - game.ink)
    };
  }

  function runSelfTests() {
    // Use isolated fixtures so tests cannot overwrite a live attempt, tick or selection.
    const fixture = index => {
      const test = new Game();
      test.load(index);
      return test;
    };
    const settle = test => {
      for (let i = 0; i < 600 && test.phase === 'playing'; i++) test.advance(C.step);
    };
    const checks = [
      ['Draw bounds and budget', 'Rejects off-zone starts and caps long strokes at the ink budget.', () => {
        const test = fixture(0);
        if (test.begin({ x: 10, y: 10 }) || !test.begin({ x: 300, y: 210 })) return false;
        test.extend({ x: 4000, y: 210 });
        return test.ink === test.level.ink && test.line.at(-1).x === 300 + test.level.ink;
      }],
      ['Drop and scoring', 'A tap becomes falling ink and a single egg awards 100 points.', () => {
        const test = fixture(0);
        submit(test, test.level.path);
        settle(test);
        return test.phase === 'win' && test.score === 100 && test.remaining === 0;
      }],
      ['Miss and retry', 'A missed shot loses without scoring and Retry restores the eggs and ink.', () => {
        const test = fixture(0);
        submit(test, [{ x: 220, y: 210 }]);
        settle(test);
        if (test.phase !== 'loss' || test.score !== 0) return false;
        test.restart();
        return test.phase === 'playing' && test.remaining === 1 && test.body === null && test.ink === 0;
      }],
      ['Pause and resume', 'Pause holds position and simulation time until Resume.', () => {
        const test = fixture(0);
        submit(test, test.level.path);
        test.advance(C.step);
        const { y } = test.body;
        const tick = test.tick;
        test.pause();
        test.advance(C.step);
        if (test.body.y !== y || test.tick !== tick) return false;
        test.resume();
        test.advance(C.step);
        return test.tick === tick + 1 && test.body.y > y;
      }],
      ['Campaign progression', 'Advancing banks points, and a two-egg combo scores 300.', () => {
        const test = fixture(0);
        submit(test, test.level.path);
        settle(test);
        if (!test.next() || test.score !== 100 || test.index !== 1) return false;
        submit(test, test.level.path);
        settle(test);
        return test.phase === 'win' && test.score === 400;
      }],
      ['Stage solutions', 'Each stage can be cleared using its authored hint route.', () => C.levels.every((level, index) => {
        const test = fixture(index);
        submit(test, level.path);
        settle(test);
        return test.phase === 'win';
      })]
    ];
    return Object.fromEntries(checks.map(([name, detail, test]) => {
      try { return [name, { pass: test(), detail }]; }
      catch (error) { return [name, { pass: false, detail: error.message }]; }
    }));
  }

  window.__omGame = { getState, getStats, sendAction, runSelfTests };

  C.levels.forEach((level, index) => {
    const option = document.createElement('option');
    option.value = String(index);
    option.textContent = String(index + 1).padStart(2, '0') + ' · ' + level.name;
    picker.append(option);
  });
  picker.addEventListener('change', () => sendAction({ type: 'select_stage', index: +picker.value }));
  id('play').addEventListener('click', () => { audio.unlock(); sendAction('start'); });
  id('pause').addEventListener('click', () => sendAction('pause'));
  hintButton.addEventListener('click', () => sendAction('hint'));
  id('reset').addEventListener('click', () => sendAction('restart'));
  id('stages').addEventListener('click', () => sendAction('title'));
  continueButton.addEventListener('click', () => {
    if (game.phase === 'paused') sendAction('resume');
    else if (game.phase === 'win') {
      if (!sendAction('next_level')) sendAction('title');
    } else sendAction('restart');
  });
  soundButton.addEventListener('click', () => {
    audio.unlock();
    audio.toggle();
    const label = audio.muted ? 'Unmute sound' : 'Mute sound';
    soundButton.title = label;
    soundButton.setAttribute('aria-label', label);
    soundButton.setAttribute('aria-pressed', String(audio.muted));
  });

  function position(event) {
    const rect = field.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * C.width / rect.width, y: (event.clientY - rect.top) * C.height / rect.height };
  }

  field.addEventListener('pointerdown', event => {
    if (pointer !== null || event.button !== 0 || !game.begin(position(event))) return;
    field.focus({ preventScroll: true });
    keyboard = null;
    audio.unlock();
    setPointer(event.pointerId);
  });
  field.addEventListener('pointermove', event => {
    if (event.pointerId !== pointer) return;
    const samples = event.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [event]) game.extend(position(sample));
  });
  field.addEventListener('pointerup', event => {
    if (event.pointerId === pointer) sendAction({ type: 'draw_end', point: position(event) });
  });
  function cancelPointer(event) {
    if (event.pointerId === pointer) sendAction('draw_cancel');
  }
  field.addEventListener('pointercancel', cancelPointer);
  field.addEventListener('lostpointercapture', cancelPointer);
  field.addEventListener('blur', () => {
    if (keyboard && game.drawing) game.cancel();
    keyboard = null;
  });

  const arrows = { ArrowLeft: [-14, 0], ArrowRight: [14, 0], ArrowUp: [0, -14], ArrowDown: [0, 14] };
  field.addEventListener('keydown', event => {
    if (game.phase !== 'playing' || game.body || pointer !== null) return;
    const arrow = arrows[event.key];
    if (!arrow && event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    keyboard ??= { x: C.width / 2, y: C.drawZone.y + C.drawZone.h / 2 };
    if (arrow) {
      keyboard = game.point({ x: keyboard.x + arrow[0], y: keyboard.y + arrow[1] });
      game.extend(keyboard);
    } else if (!event.repeat) {
      audio.unlock();
      if (game.drawing) sendAction('draw_end');
      else game.begin(keyboard);
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.repeat) return;
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  });
  new ResizeObserver(() => view.resize()).observe(field);

  let previous;
  let accumulated = 0;
  let clock = 0;
  function frame(now) {
    const dt = previous === undefined ? 0 : Math.min(.05, Math.max(0, (now - previous) / 1000));
    previous = now;
    const live = game.phase === 'playing';
    if (live) {
      accumulated += dt;
      while (accumulated >= C.step && game.phase === 'playing') {
        game.advance(C.step);
        accumulated -= C.step;
      }
    } else accumulated = 0;
    if (game.phase !== 'paused') clock += dt;
    hud();
    view.draw(game, clock, game.phase === 'paused' ? 0 : dt, keyboard);
    requestAnimationFrame(frame);
  }

  hud();
  view.draw(game, 0, 0, null);
  requestAnimationFrame(frame);
})();
bootstrapGameSdk('draw-to-smash-logic-puzzle');
