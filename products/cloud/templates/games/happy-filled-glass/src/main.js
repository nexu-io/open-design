import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, HEIGHT, LEVELS, WATER, WIDTH } from './config.js';
import { Game } from './game.js';
import { Renderer } from './renderer.js';
import { Audio } from './audio.js';

const STORAGE_SLOT = 'happy-filled-glass.v2';
const PLAYER = 'player-1';
const byId = id => document.getElementById(id);
const canvas = byId('board');
const game = new Game();
const centerCursor = () => [WIDTH / 2, HEIGHT / 2];
let cursor = centerCursor();
let pointerMode = 'mouse';
let activePointer = null;
let tapAnchor = null;
let pointerStart = null;
let accumulator = 0;

function getState(model) {
  return {
    selfId: PLAYER,
    players: { [PLAYER]: { connected: true, x: model.pointer?.[0] ?? 0, z: model.pointer?.[1] ?? 0 } },
    phase: model.phase,
    result: model.phase === 'win' || model.phase === 'loss' ? model.phase : null,
  };
}

function getStats(model) {
  return {
    score: model.score, level: model.index + 1, tick: model.tick, filled: model.filled,
    target: model.level.goal, ink: Math.round(model.ink), spilled: model.lost,
    combo: model.bestCombo, stars: model.stars,
  };
}

window.__omGame = {
  getState: () => getState(game),
  getStats: () => getStats(game),
  sendAction,
  runSelfTests,
};

const renderer = new Renderer(canvas);
const readSave = () => {
  try { return JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) ?? {}; } catch { return {}; }
};
const save = readSave();
const records = Array.isArray(save.records) ? save.records : [];
const audio = new Audio(save.sound !== false);
const stage = byId('stage');
const title = byId('title');
const hud = byId('hud');
const controls = byId('controls');
const overlay = byId('overlay');
const pourButton = byId('pour');
const undoButton = byId('undo');
const hintButton = byId('hint');
const soundButton = byId('sound');
const stageShort = byId('stage-short');
const resultMain = byId('result-main');
const resultRetry = byId('result-retry');
let lastPhase = '';
let lastHud = '';

function persist() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ records, sound: audio.enabled })); } catch {}
}

function updateStages() {
  const selected = stage.value || '0';
  stage.replaceChildren(...LEVELS.map(({ name }, i) => {
    const number = String(i + 1).padStart(2, '0');
    const rating = records[i] ? ' (' + records[i] + '/3)' : '';
    return new Option(number + ' · ' + name + rating, String(i));
  }));
  stage.value = selected;
  updateStageShort();
}

function updateStageShort() {
  stageShort.textContent = 'Stage ' + String(Number(stage.value) + 1).padStart(2, '0');
}

function load(index, phase) {
  game.load(index, phase);
  accumulator = 0;
  clearPointer();
  cursor = centerCursor();
  pointerMode = 'mouse';
  renderer.reset();
  stage.value = String(game.index);
  updateStageShort();
  updateUI();
  if (game.phase === 'playing') canvas.focus({ preventScroll: true });
  return true;
}

function clearPointer() {
  const captured = activePointer;
  activePointer = null;
  tapAnchor = null;
  pointerStart = null;
  if (captured !== null && canvas.hasPointerCapture(captured)) canvas.releasePointerCapture(captured);
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const x = action?.x ?? cursor[0];
  const y = action?.y ?? action?.z ?? cursor[1];
  let result;
  switch (type) {
    case 'start': return load(action?.level === undefined ? Number(stage.value) : Number(action.level) - 1, 'playing');
    case 'restart': return load(game.index, 'playing');
    case 'stages': return load(game.index, 'ready');
    case 'next_level': return game.index < LEVELS.length - 1 ? load(game.index + 1, 'playing') : load(game.index, 'ready');
    case 'pause':
      result = game.pause();
      clearPointer();
      break;
    case 'resume':
      result = game.resume();
      if (result) canvas.focus({ preventScroll: true });
      break;
    case 'draw_start': result = game.begin(x, y); break;
    case 'draw_move': result = game.extend(x, y); break;
    case 'draw_end': result = game.end(action?.x, action?.y ?? action?.z); break;
    case 'undo':
      tapAnchor = null;
      result = game.undo();
      break;
    case 'pour':
      clearPointer();
      result = game.pour();
      break;
    case 'hint':
      result = game.canDraw;
      if (result) game.hint = !game.hint;
      break;
    case 'move': result = Boolean(game.setPointer(x, y)); break;
    default: return false;
  }
  updateUI();
  return result;
}

function updateUI() {
  if (lastPhase !== game.phase) {
    const previousPhase = lastPhase;
    lastPhase = game.phase;
    const ready = game.phase === 'ready';
    const playing = game.phase === 'playing';
    const won = game.phase === 'win';
    title.hidden = !ready;
    hud.hidden = ready;
    controls.hidden = !playing;
    overlay.hidden = ready || playing;
    if (!overlay.hidden) {
      const paused = game.phase === 'paused';
      const finalStage = game.index === LEVELS.length - 1;
      byId('overlay-kicker').textContent = paused ? 'TAKE A BREATHER' : game.level.name;
      byId('overlay-title').textContent = paused ? 'Paused' : won ? 'Glass filled!' : 'Just a little short';
      const rating = byId('rating');
      rating.hidden = !won;
      Array.from(rating.children).forEach((star, i) => star.classList.toggle('earned', i < game.stars));
      rating.setAttribute('aria-label', game.stars + ' of 3 stars');
      byId('overlay-copy').textContent = paused ? 'Pick up where you left off.' : won
        ? game.score.toLocaleString('en') + ' points · ' + game.bestCombo + ' best streak'
        : game.filled + ' of ' + game.level.goal + ' drops reached the glass.';
      resultRetry.hidden = paused || !won;
      resultMain.textContent = paused ? 'Resume' : won ? (finalStage ? 'All stages' : 'Next stage') : 'Try again';
      resultMain.focus({ preventScroll: true });
    } else if (ready && previousPhase) {
      byId('play').focus({ preventScroll: true });
    }
  }

  const ink = Math.round((1 - game.ink / game.level.ink) * 100);
  const fill = Math.min(100, Math.floor(game.filled / game.level.goal * 100));
  const label = [game.phase, game.index, ink, fill, game.mode, game.hint, game.strokes.length, Boolean(game.active), pointerMode, Boolean(tapAnchor)].join('/');
  if (label === lastHud) return;
  lastHud = label;
  canvas.classList.toggle('keyboard-active', pointerMode === 'keyboard');
  byId('stage-number').textContent = 'STAGE ' + String(game.index + 1).padStart(2, '0') + ' / ' + LEVELS.length;
  byId('stage-name').textContent = game.level.name;
  byId('ink-value').textContent = ink + '%';
  byId('fill-value').textContent = fill + '%';
  byId('ink-bar').style.transform = 'scaleX(' + ink / 100 + ')';
  byId('fill-bar').style.transform = 'scaleX(' + fill / 100 + ')';
  byId('instruction').textContent = !game.canDraw ? 'Watch the water flow.'
    : tapAnchor ? 'Tap the endpoint to draw a ramp.'
    : pointerMode === 'keyboard' ? 'Arrows move · Space draws · Enter pours'
    : game.hint ? game.level.tip : 'Swipe or tap two points to draw a ramp.';
  pourButton.disabled = !game.canDraw;
  undoButton.disabled = !game.canDraw || Boolean(game.active) || (!game.strokes.length && !tapAnchor);
  hintButton.disabled = !game.canDraw;
  hintButton.setAttribute('aria-pressed', String(game.hint));
}

function point(event) {
  const bounds = canvas.getBoundingClientRect();
  return [(event.clientX - bounds.left) / bounds.width * WIDTH, (event.clientY - bounds.top) / bounds.height * HEIGHT];
}

canvas.addEventListener('pointerdown', event => {
  if (!game.canDraw || activePointer !== null || event.button !== 0) return;
  const [x, y] = point(event);
  if (x < FIELD.left || x > FIELD.right || y < FIELD.top || y > FIELD.bottom) return;
  audio.unlock();
  if (game.active) game.end();
  pointerMode = 'mouse';
  if (!game.begin(x, y)) return;
  activePointer = event.pointerId;
  pointerStart = [x, y];
  canvas.setPointerCapture(activePointer);
  updateUI();
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== activePointer) return;
  const coalesced = event.getCoalescedEvents?.() ?? [];
  for (const sample of coalesced.length ? coalesced : [event]) game.extend(...point(sample));
});
function endPointer(event) {
  if (event.pointerId !== activePointer) return;
  activePointer = null;
  const completed = event.type === 'pointerup';
  const drew = completed ? game.end(...point(event)) : game.end();
  if (drew || !completed) tapAnchor = null;
  else if (tapAnchor) {
    const start = tapAnchor;
    tapAnchor = null;
    game.begin(...start);
    game.end(...pointerStart);
  } else tapAnchor = pointerStart;
  pointerStart = null;
  updateUI();
}
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(event, endPointer);

const arrows = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
document.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.target.closest('select')) return;
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    if (!event.repeat) sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (!game.canDraw || activePointer !== null) return;
  const direction = arrows[event.key];
  const fromButton = event.target.closest('button');
  if (!direction && (fromButton || ![' ', 'Enter'].includes(event.key))) return;
  event.preventDefault();
  audio.unlock();
  tapAnchor = null;
  pointerMode = 'keyboard';
  canvas.focus({ preventScroll: true });
  if (direction) {
    const step = event.shiftKey ? 5 : 16;
    cursor = game.setPointer(cursor[0] + direction[0] * step, cursor[1] + direction[1] * step);
    if (game.active) game.extend(...cursor);
  } else if (!event.repeat && event.key === ' ') {
    if (game.active) game.end();
    else game.begin(...cursor);
  } else if (!event.repeat) sendAction('pour');
  updateUI();
});

function button(id, fn) {
  byId(id).addEventListener('click', () => {
    audio.unlock();
    fn();
  });
}

button('play', () => sendAction('start'));
button('pause', () => sendAction('pause'));
button('levels', () => sendAction('stages'));
button('result-back', () => sendAction('stages'));
button('result-retry', () => sendAction('restart'));
button('pour', () => sendAction('pour'));
button('undo', () => {
  if (tapAnchor) {
    tapAnchor = null;
    updateUI();
  } else sendAction('undo');
});
button('hint', () => sendAction('hint'));
button('result-main', () => sendAction(game.phase === 'paused' ? 'resume' : game.phase === 'win' ? 'next_level' : 'restart'));
button('sound', () => {
  audio.setEnabled(!audio.enabled);
  updateSound();
  persist();
});
function updateSound() {
  soundButton.setAttribute('aria-pressed', String(audio.enabled));
  soundButton.textContent = audio.enabled ? 'Sound on' : 'Sound off';
}

function runSelfTests() {
  const tests = {};
  const check = (name, detail, test) => {
    try { tests[name] = { pass: Boolean(test()), detail }; }
    catch (error) { tests[name] = { pass: false, detail: error.message }; }
  };
  const settle = model => {
    model.pour();
    for (let i = 0; i < 1200 && model.phase === 'playing'; i++) model.step(WATER.step);
  };
  function drawHint(model) {
    for (const [start, ...tail] of model.level.hint) {
      model.begin(...start);
      for (const p of tail) model.extend(...p);
      model.end();
    }
  }
  check('ready_contract', 'A fresh board exposes one connected player and no result.', () => {
    const state = getState(new Game());
    return state.selfId === PLAYER && state.players[PLAYER].connected && state.phase === 'ready' && state.result === null;
  });
  check('live_clock', 'Reads leave the tick untouched and a paused board stops stepping.', () => {
    const test = new Game();
    test.load(0);
    test.step(WATER.step);
    test.pause();
    test.step(WATER.step);
    const halted = getStats(test).tick === 1 && getStats(test).tick === 1;
    test.resume();
    test.step(WATER.step);
    return halted && test.tick === 2;
  });
  check('ink_and_undo', 'A long stroke clips to the budget, and undo refunds it.', () => {
    const test = new Game();
    test.load(0);
    test.begin(80, 200);
    test.end(1200, 300);
    return test.ink === test.level.ink && test.undo() && test.ink === 0;
  });
  check('empty_pour', 'A misplaced stream empties the reservoir and records a loss.', () => {
    const test = new Game();
    test.load(0);
    settle(test);
    return test.phase === 'loss' && test.filled === 0 && test.lost === test.level.supply;
  });
  check('all_stage_solutions', 'Every authored route clears its stage with three stars.', () => {
    return LEVELS.every((_, i) => {
      const test = new Game();
      test.load(i);
      drawHint(test);
      settle(test);
      if (test.phase !== 'win' || test.stars !== 3) throw Error('Stage ' + (i + 1) + ' ended in ' + test.phase + ' with ' + test.stars + ' stars.');
      return true;
    });
  });
  check('scoring_and_reset', 'Catches build a streak and reset clears the simulated board.', () => {
    const test = new Game();
    test.load(0);
    drawHint(test);
    settle(test);
    const scored = test.score > 0 && test.bestCombo === test.level.goal && getState(test).result === 'win';
    test.load(0);
    return scored && test.score === 0 && test.strokes.length === 0 && test.tick === 0 && test.drops.length === 0;
  });
  return tests;
}

let previous = performance.now();
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - previous) / 1000));
  previous = now;
  if (game.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= WATER.step && game.phase === 'playing') {
      accumulator -= WATER.step;
      game.step(WATER.step);
    }
  } else accumulator = 0;

  const events = game.drainEvents();
  if (events.length) {
    audio.react(events);
    renderer.react(events, game.level.cup);
    if (events.some(event => event.type === 'win') && game.stars > (records[game.index] ?? 0)) {
      records[game.index] = game.stars;
      persist();
      updateStages();
    }
  }
  updateUI();
  renderer.render(game, dt, tapAnchor ?? cursor, tapAnchor ? 'tap' : pointerMode);
  requestAnimationFrame(frame);
}

stage.addEventListener('change', updateStageShort);
updateStages();
updateSound();
updateUI();
renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);
requestAnimationFrame(frame);
bootstrapGameSdk('happy-filled-glass');
