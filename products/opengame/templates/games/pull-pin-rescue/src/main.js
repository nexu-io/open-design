import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, PIECES, TIMING, VIEW } from './config.js';
import { Game } from './game.js';
import { pinHandle, Renderer } from './renderer.js';
import { VaultAudio } from './audio.js';

const game = new Game();
const audio = new VaultAudio();
const byId = (id) => document.getElementById(id);
const canvas = byId('vault');
const overlay = byId('overlay');
const primary = byId('primary');
const secondary = byId('secondary');
const select = byId('stage-select');
const pause = byId('pause');
const sound = byId('sound');
const pinGroup = byId('pins');
const score = byId('score');
const announcement = byId('announcement');
const title = byId('panel-title');
const subtitle = byId('panel-copy');
const pinButtons = new Map();

let renderer;
let pointer = null;
let hovered;
let resultDelay = 0;

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction(action) {
    const type = typeof action === 'string' ? action : action?.type ?? action?.action;
    const candidate = action?.pinId ?? action?.pin ?? action?.id ?? action?.value;
    const value = typeof candidate === 'string' && /^\d+$/.test(candidate) ? Number(candidate) : candidate;
    return dispatch(type === 'pull_pin' ? 'pull' : type, value);
  },
  runSelfTests,
};

renderer = new Renderer(canvas);
renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);
LEVELS.forEach(({ name }, index) => select.add(new Option(`${String(index + 1).padStart(2, '0')} · ${name}`, index)));
select.addEventListener('change', () => dispatch('select', Number(select.value)));
primary.addEventListener('click', () => {
  audio.unlock();
  const action = { ready: 'start', paused: 'resume', loss: 'restart', win: game.level < LEVELS.length - 1 ? 'next_level' : 'menu' }[game.phase];
  dispatch(action);
});
secondary.addEventListener('click', () => dispatch(game.phase === 'paused' ? 'restart' : 'menu'));
pause.addEventListener('click', () => dispatch(game.phase === 'paused' ? 'resume' : 'pause'));
sound.addEventListener('click', toggleSound);

function toggleSound() {
  audio.mute(!audio.muted);
  const label = audio.muted ? 'Unmute audio' : 'Mute audio';
  sound.setAttribute('aria-label', label);
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.title = label;
  if (!audio.muted) audio.unlock();
}

function dispatch(type, value) {
  const previous = game.phase;
  const focusedPin = pinGroup.contains(document.activeElement);
  const pulls = game.moves;
  if (!game.action(type, value)) return false;
  if (type === 'pull') {
    syncPins(focusedPin);
  } else {
    pointer = null;
    hovered = undefined;
    resultDelay = 0;
    if (type !== 'pause' && type !== 'resume') {
      renderer.reset();
      announcement.textContent = '';
    }
    syncScreen(previous !== game.phase || pulls !== game.moves);
  }
  return true;
}

function syncScreen(moveFocus = false) {
  const level = LEVELS[game.level];
  const playing = game.phase === 'playing';
  const paused = game.phase === 'paused';
  const ready = game.phase === 'ready';
  const won = game.phase === 'win';
  const last = game.level === LEVELS.length - 1;
  byId('chapter').textContent = `STAGE ${String(game.level + 1).padStart(2, '0')} / ${LEVELS.length}`;
  byId('stage-name').textContent = level.name;
  byId('guide-title').textContent = ready ? 'HOW TO PLAY' : 'VAULT CLUE';
  byId('guide-copy').textContent = ready ? 'Tap or drag a golden pin to pull it.' : level.guide;
  score.value = game.score.toLocaleString('en');
  select.value = game.level;
  overlay.hidden = playing || resultDelay > 0;
  pause.hidden = !playing && !paused;
  pause.setAttribute('aria-label', paused ? 'Resume' : 'Pause');
  pause.title = paused ? 'Resume' : 'Pause';
  pinGroup.hidden = !playing;
  canvas.style.cursor = '';
  syncPins();

  if (!overlay.hidden) {
    byId('level-picker').hidden = !ready;
    secondary.hidden = ready || (won && last);
    secondary.textContent = paused ? 'Restart stage' : 'Stage select';
    byId('panel-label').textContent = ready ? 'THE VAULT PUZZLES' : level.name.toUpperCase();
    if (ready) {
      title.innerHTML = 'Pull the Pin <em>Rescue</em>';
      subtitle.innerHTML = 'Pull the gold pins. Outsmart the traps.<br>Bring her and the treasure home.';
      primary.textContent = 'Play';
    } else if (paused) {
      title.textContent = 'Paused';
      subtitle.textContent = 'The vault will be here when you’re ready.';
      primary.textContent = 'Resume';
    } else if (won) {
      title.textContent = last ? 'Vault Master' : 'Rescue Complete';
      subtitle.textContent = `Safe with the treasure in ${game.moves} pulls.`;
      primary.textContent = last ? 'Stage select' : 'Next stage';
    } else {
      title.textContent = 'Try Again';
      subtitle.textContent = game.reason;
      primary.textContent = 'Retry stage';
    }
  }
  if (moveFocus && !overlay.hidden) primary.focus({ preventScroll: true });
  if (moveFocus && playing) pause.focus({ preventScroll: true });
}

function syncPins(advanceFocus = false) {
  for (const [id, button] of pinButtons) {
    if (game.pins.some((pin) => pin.id === id && !pin.open)) continue;
    button.remove();
    pinButtons.delete(id);
  }
  if (game.phase !== 'playing') return;
  for (const pin of game.pins) {
    if (pin.open) continue;
    let button = pinButtons.get(pin.id);
    if (!button) {
      const { x, y } = pinHandle(pin);
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'pin-control';
      button.style.left = `${100 * x / VIEW.width}%`;
      button.style.top = `${100 * y / VIEW.height}%`;
      button.addEventListener('click', () => {
        audio.unlock();
        dispatch('pull', pin.id);
      });
      pinGroup.append(button);
      pinButtons.set(pin.id, button);
    }
    const contents = pin.pieces.map(({ type }) => PIECES[type].name).join(' and ') || 'empty';
    button.setAttribute('aria-label', `Pull row ${pin.row + 1}, ${['left', 'middle', 'right'][pin.column]} pin, ${contents}`);
  }
  if (advanceFocus && document.activeElement === document.body) {
    (pinButtons.values().next().value ?? pause).focus({ preventScroll: true });
  }
}

function point(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * VIEW.width / rect.width,
    y: (event.clientY - rect.top) * VIEW.height / rect.height,
  };
}

function hitPin({ x, y }) {
  if (game.phase !== 'playing' || game.fall) return undefined;
  return game.pins.find((pin) => {
    if (pin.open) return false;
    const handle = pinHandle(pin);
    return x >= handle.x - 78 && x <= handle.x + 21 && Math.abs(y - handle.y) <= 22;
  });
}

canvas.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0) return;
  const start = point(event);
  const pin = hitPin(start);
  if (!pin) return;
  audio.unlock();
  pointer = { id: event.pointerId, pin: pin.id, start };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', (event) => {
  const location = point(event);
  if (pointer?.id === event.pointerId && location.x - pointer.start.x > 20) {
    dispatch('pull', pointer.pin);
    pointer = null;
  }
  hovered = hitPin(location)?.id;
  canvas.style.cursor = hovered === undefined ? '' : 'grab';
});
canvas.addEventListener('pointerup', (event) => {
  if (pointer?.id !== event.pointerId) return;
  const location = point(event);
  if (Math.hypot(location.x - pointer.start.x, location.y - pointer.start.y) < 22) dispatch('pull', pointer.pin);
  pointer = null;
  hovered = hitPin(location)?.id;
});
canvas.addEventListener('lostpointercapture', (event) => {
  if (pointer?.id === event.pointerId) pointer = null;
});
canvas.addEventListener('pointerleave', () => { hovered = undefined; });

document.addEventListener('keydown', (event) => {
  if (event.repeat || event.target === select) return;
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    dispatch(game.phase === 'paused' ? 'resume' : 'pause');
  }
});

let previousTime = performance.now();
let visualTime = 0;
function frame(now) {
  const dt = Math.max(0, Math.min(TIMING.frameLimit, (now - previousTime) / 1000));
  previousTime = now;
  if (game.phase !== 'paused') visualTime += dt;
  const playing = game.phase === 'playing';
  const before = game.fall;
  if (playing) game.step(dt);
  if (before && !game.fall) syncPins();

  for (const event of game.events.splice(0)) {
    renderer.burst(event);
    audio.play(event.sound);
    if (event.label) announcement.textContent = event.label;
  }

  if (playing && game.phase !== 'playing') {
    resultDelay = game.phase === 'win' ? .85 : .65;
    syncScreen();
  } else if (resultDelay > 0) {
    resultDelay -= dt;
    if (resultDelay <= 0) syncScreen(true);
  }
  const displayScore = game.score.toLocaleString('en');
  if (score.value !== displayScore) score.value = displayScore;
  const active = [...pinButtons].find(([, button]) => button === document.activeElement)?.[0];
  renderer.draw(game, visualTime, game.phase === 'paused' ? 0 : dt, active ?? hovered);
  requestAnimationFrame(frame);
}
syncScreen();
requestAnimationFrame(frame);

function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }
  const run = (session, pins) => {
    for (const id of pins) {
      if (!session.action('pull', id)) return false;
      for (let step = 0; step < 40 && session.fall; step += 1) session.step(1 / 60);
    }
    return true;
  };
  const solutions = [
    [0, 7, 8], [2, 6, 8, 3], [0, 4, 5, 7], [2, 4, 6, 7], [0, 2, 7, 8],
    [3, 4, 5, 1, 2], [1, 3, 0, 5, 6, 8], [2, 3, 0, 4, 5, 8, 1, 6],
    [4, 1, 5, 7, 8, 2, 6, 3, 0], [3, 0, 4, 5, 6, 7, 1, 8, 2],
  ];

  check('stageRoutes', 'All ten stage routes end in a rescue with the treasure secured.', () =>
    solutions.length === LEVELS.length && solutions.every((route, index) => {
      const session = new Game(index);
      session.action('start');
      return run(session, route) && session.getState().result === 'win' && session.getStats().score >= 750;
    }));
  check('waterAndCombo', 'Water clears fire and consecutive reactions multiply the score.', () => {
    const session = new Game(4);
    session.action('start');
    return run(session, [0, 2]) && session.bestCombo === 2 && session.score === 480;
  });
  check('unsafeTreasure', 'A treasure drop into live flames ends the run.', () => {
    const session = new Game();
    session.action('start');
    return run(session, [3, 8]) && session.getState().result === 'loss';
  });
  check('tickAndPause', 'The clock reads consistently and moves only during live steps.', () => {
    const session = new Game();
    session.step(.04);
    if (session.getStats().tick !== 0) return false;
    session.action('start');
    session.step(.04);
    session.action('pause');
    session.step(.04);
    if (session.getStats().tick !== 1 || session.getState().phase !== 'paused') return false;
    session.action('resume');
    session.step(.04);
    return session.getStats().tick === 2;
  });
  check('livePlayer', 'The player coordinates follow the heroine through a fall.', () => {
    const session = new Game();
    const before = session.getState().players['player-1'];
    session.action('start');
    session.action('pull', 7);
    for (let step = 0; step < 7; step += 1) session.step(.05);
    const after = session.getState().players['player-1'];
    return after.connected && after.x > before.x && after.z > before.z && after.z < VIEW.basin;
  });
  check('stageProgression', 'Next stage carries the score and retry restores the stage entry score.', () => {
    const session = new Game();
    session.action('start');
    run(session, solutions[0]);
    const bank = session.score;
    if (!session.action('next_level') || session.getStats().level !== 2 || session.score !== bank) return false;
    run(session, [2, 6, 8]);
    return session.score > bank && session.action('restart') && session.score === bank && session.moves === 0;
  });
  return results;
}
bootstrapGameSdk('pull-pin-rescue');
