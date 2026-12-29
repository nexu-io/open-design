import { bootstrapGameSdk } from './sdk.js';
(() => {
  const { levels, opening, maxDt, names } = XiangqiConfig;
  const { Game, parse, selfTests, xy, RED } = XiangqiGame;
  const byId = id => document.getElementById(id);
  const canvas = byId('board');
  const ui = Object.fromEntries(
    ['frame', 'hud', 'overlay', 'overlay-title', 'overlay-kicker', 'overlay-copy', 'overlay-seal', 'primary', 'secondary',
      'stage-picker', 'level', 'stage-number', 'stage-name', 'score', 'status', 'hint', 'pause', 'mute'].map(id => [id, byId(id)])
  );
  const game = new Game();
  const demo = parse(opening);
  const audio = new XiangqiAudio.CourtAudio();
  const renderer = new XiangqiRenderer.Renderer(canvas, ui.frame, matchMedia('(prefers-reduced-motion: reduce)').matches);
  const phaseName = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
  const runSelfTests = selfTests;
  let screen, playerSquare = -1, keyboardSquare = 85, keyboardActive = false, lastTime = performance.now();

  const pad = value => String(value).padStart(2, '0');
  const setText = (element, text) => { if (element.textContent !== text) element.textContent = text; };

  function updateHud() {
    const level = levels[game.level];
    const red = game.turn === RED;
    let status = red ? 'Red to move' : 'Jade is thinking';
    let hint = red ? level.tip : 'Watch the highlighted squares for Jade’s last move.';
    if (game.phase === 'victory' || game.phase === 'gameover') {
      status = game.phase === 'victory' ? 'Red wins' : 'Jade wins';
      hint = game.reason;
    } else if (game.checked && game.phase === 'playing') {
      status = red ? 'Your general is in check' : 'Jade is in check';
      if (red) hint = 'Move your general, block the attack, or capture the attacker.';
    } else if (game.selected >= 0) {
      status = 'Selected ' + names[game.board[game.selected].type];
      hint = game.moves.length ? 'Tap a highlighted intersection to move or capture.' : 'This piece has no legal moves.';
    }
    if (game.phase === 'playing' && keyboardActive) {
      const piece = game.board[keyboardSquare];
      hint = 'Cursor ' + 'ABCDEFGHI'[keyboardSquare % 9] + (10 - Math.floor(keyboardSquare / 9)) +
        (piece ? ', ' + (piece.side === RED ? 'red ' : 'jade ') + names[piece.type] : ', empty') + '. ' + hint;
    }
    ui.status.parentElement.parentElement.dataset.side = red ? 'red' : 'jade';
    setText(ui['stage-number'], 'STAGE ' + pad(game.level + 1) + ' / ' + pad(levels.length));
    setText(ui['stage-name'], level.name);
    setText(ui.score, String(game.score));
    setText(ui.status, status);
    setText(ui.hint, hint);
  }

  function updateScreen() {
    const phase = phaseName[game.phase];
    ui.hud.hidden = phase === 'ready';
    ui.overlay.hidden = phase === 'playing';
    ui.overlay.dataset.phase = phase;
    ui.hud.inert = phase !== 'playing';
    canvas.tabIndex = phase === 'playing' ? 0 : -1;
    ui['stage-picker'].hidden = phase !== 'ready';
    ui.secondary.hidden = phase === 'ready' || phase === 'playing';
    if (phase === 'ready') {
      ui['overlay-title'].replaceChildren('Chinese Chess', document.createElement('br'), 'Solo');
      setText(ui['overlay-kicker'], '中國象棋 · 單機');
      ui['overlay-kicker'].lang = 'zh';
      setText(ui['overlay-copy'], 'Outplay the Jade General.');
    } else {
      ui['overlay-kicker'].lang = 'en';
      setText(ui['overlay-kicker'], 'STAGE ' + pad(game.level + 1) + ' · ' + levels[game.level].name.toUpperCase());
      setText(ui['overlay-title'], { paused: 'Match paused', win: 'Victory', loss: 'Jade wins' }[phase] || '');
      setText(ui['overlay-copy'], phase === 'paused' ? 'Your board is right where you left it.' :
        game.reason + (phase === 'win' ? ' · ' + game.score + ' points' : ''));
    }
    setText(ui['overlay-seal'], { ready: '弈', paused: '休', win: '勝', loss: '棋' }[phase] || '弈');
    setText(ui.primary, { ready: 'Play', paused: 'Resume', win: game.level + 1 < levels.length ? 'Next stage' : 'Play again', loss: 'Try again' }[phase] || '');
    setText(ui.secondary, phase === 'paused' ? 'Back to stage select' : 'Stage select');
    screen = phase;
    if ((phase === 'win' || phase === 'loss') && document.activeElement === canvas) ui.primary.focus({ preventScroll: true });
  }

  function renderUi() {
    if (phaseName[game.phase] !== screen) updateScreen();
    if (game.phase !== 'title') updateHud();
  }

  function isLevel(level) {
    return Number.isInteger(level) && level >= 1 && level <= levels.length;
  }

  function reset(level, phase) {
    game.reset(level, phase);
    renderer.reset();
    playerSquare = -1;
    keyboardSquare = 85;
    keyboardActive = false;
    ui.level.value = String(level + 1);
  }

  function flushEvents() {
    if (!game.events.length) return false;
    for (const event of game.events.splice(0)) {
      if (event.type === 'move' && event.piece.side === RED) playerSquare = event.move.to;
      renderer.event(event);
      audio.play(event);
    }
    return true;
  }

  function square(point) {
    if (Number.isInteger(point)) return point >= 0 && point < 90 ? point : -1;
    const x = point?.col ?? point?.x, y = point?.row ?? point?.z ?? point?.y;
    return Number.isInteger(x) && x >= 0 && x < 9 && Number.isInteger(y) && y >= 0 && y < 10 ? xy(x, y) : -1;
  }

  function sendAction(input) {
    const action = typeof input === 'string' ? { type: input } : input ?? {};
    const type = action.type ?? action.action;
    if (type === 'start') reset(isLevel(action.level) ? action.level - 1 : game.level, 'playing');
    else if (type === 'restart') reset(game.level, 'playing');
    else if (type === 'pause' && game.phase === 'playing') game.phase = 'paused';
    else if (type === 'resume' && game.phase === 'paused') game.phase = 'playing';
    else if (type === 'next_level' && game.phase === 'victory' && game.level + 1 < levels.length) reset(game.level + 1, 'playing');
    else if (type === 'stage_select') reset(game.level, 'title');
    else if (type === 'select_level' && game.phase === 'title' && isLevel(action.level)) reset(action.level - 1, 'title');
    else if (type === 'tap' || type === 'select') {
      const accepted = game.tap(square(action.square ?? action));
      flushEvents();
      renderUi();
      return accepted;
    } else if (type === 'move') {
      if (game.phase !== 'playing' || game.turn !== RED) return false;
      if (action.from !== undefined && square(action.from) !== game.selected) {
        const from = square(action.from);
        if (game.board[from]?.side !== RED) return false;
        game.tap(from);
      }
      const to = square(action.to ?? action);
      if (!game.moves.some(move => move.to === to)) {
        flushEvents();
        renderUi();
        return false;
      }
      game.tap(to);
    } else return false;
    flushEvents();
    renderUi();
    return true;
  }

  window.__omGame = Object.freeze({
    getState() {
      const phase = phaseName[game.phase], current = game.selected >= 0 ? game.selected : playerSquare;
      return {
        selfId: 'player-1',
        players: { 'player-1': { connected: true, x: current < 0 ? 0 : current % 9, z: current < 0 ? 0 : Math.floor(current / 9) } },
        phase, result: phase === 'win' || phase === 'loss' ? phase : null,
      };
    },
    getStats() {
      return { score: game.score, level: game.level + 1, stages: levels.length, moves: game.plies,
        captures: game.captures, combo: game.combo, elapsed: game.elapsed, tick: game.tick };
    },
    sendAction,
    runSelfTests,
  });

  levels.forEach(({ name, han }, i) => ui.level.add(new Option(pad(i + 1) + '  ·  ' + name + '  /  ' + han, i + 1)));
  ui.level.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(ui.level.value) }));
  ui.primary.addEventListener('click', () => {
    audio.unlock();
    const action = { ready: 'start', paused: 'resume', win: game.level + 1 < levels.length ? 'next_level' : 'restart', loss: 'restart' }[screen];
    sendAction(action);
    canvas.focus({ preventScroll: true });
  });
  ui.secondary.addEventListener('click', () => { sendAction('stage_select'); ui.level.focus(); });
  ui.pause.addEventListener('click', () => { sendAction('pause'); ui.primary.focus(); });
  ui.mute.addEventListener('click', () => {
    audio.unlock();
    audio.mute(!audio.muted);
    ui.mute.setAttribute('aria-pressed', String(audio.muted));
    setText(ui.mute, audio.muted ? 'Sound off' : 'Sound on');
  });

  canvas.addEventListener('pointerdown', event => {
    if (game.phase !== 'playing' || !event.isPrimary || event.button !== 0) return;
    keyboardActive = false;
    audio.unlock();
    canvas.focus({ preventScroll: true });
    const target = renderer.hit(event.clientX, event.clientY);
    if (target >= 0) {
      keyboardSquare = target;
      sendAction({ type: 'tap', square: target });
    } else updateHud();
  });
  canvas.addEventListener('blur', () => {
    if (!keyboardActive) return;
    keyboardActive = false;
    if (game.phase === 'playing') updateHud();
  });
  canvas.addEventListener('keydown', event => {
    if (game.phase !== 'playing') return;
    const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (direction) {
      event.preventDefault();
      keyboardActive = true;
      keyboardSquare = xy(Math.min(8, Math.max(0, keyboardSquare % 9 + direction[0])),
        Math.min(9, Math.max(0, Math.floor(keyboardSquare / 9) + direction[1])));
      updateHud();
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      keyboardActive = true;
      audio.unlock();
      sendAction({ type: 'tap', square: keyboardSquare });
    } else if (event.key === 'Escape') {
      sendAction('pause');
      ui.primary.focus();
    }
  });
  window.addEventListener('resize', () => renderer.resize());

  function frame(now) {
    const dt = Math.min(maxDt, Math.max(0, (now - lastTime) / 1000));
    lastTime = now;
    game.step(dt);
    if (flushEvents()) renderUi();
    renderer.draw(dt, game, demo, keyboardActive ? keyboardSquare : -1);
    requestAnimationFrame(frame);
  }

  renderUi();
  renderer.draw(0, game, demo, -1);
  requestAnimationFrame(frame);
})();
bootstrapGameSdk('chinese-chess-solo');
