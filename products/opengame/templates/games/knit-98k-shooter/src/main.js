import { bootstrapGameSdk } from './sdk.js';
import { GRID, HEIGHT, LEVELS, PARTS, WIDTH } from './config.js';
import { createGame, targetPosition, tilePosition } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = createGame();
const { state } = game;
const phaseNames = { title: 'ready', victory: 'win', gameover: 'loss' };
const byId = (id) => document.getElementById(id);
const canvas = byId('field');
const stageSelect = byId('stage');
const title = byId('title');
const play = byId('play');
const modal = byId('modal');
const tiles = byId('tiles');
const continueButton = byId('continue');
const assembleButton = play.querySelector('[data-action="assemble"]');
const weaveButton = play.querySelector('[data-action="weave"]');

function getState(model = state) {
  const phase = phaseNames[model.phase] ?? model.phase;
  return { selfId: 'player-1', players: { 'player-1': { connected: true,
    x: model.aim?.x ?? 0, z: model.aim?.y ?? 0 } },
  phase, result: phase === 'win' || phase === 'loss' ? phase : null };
}

function getStats(model = state) {
  return { tick: model.tick, score: model.score, level: model.level + 1,
    combo: model.combo, bestCombo: model.bestCombo, hits: model.hits, misses: model.misses,
    shots: model.shots, yarn: model.reserve };
}

function runSelfTests() {
  const test = createGame();
  const model = test.state;
  const checks = {};
  function check(name, passed, detail) {
    checks[name] = { pass: Boolean(passed), detail };
  }

  check('initialState', getState(model).phase === 'ready' && getStats(model).tick === 0,
    'A new game exposes one connected player in ready phase.');
  const started = test.action('start');
  const invalid = test.action({ type: 'tile', index: -1 });
  const woven = test.action('weave');
  const beforeReserve = LEVELS[0].reserve;
  test.action({ type: 'tile', index: 0 });
  test.action({ type: 'tile', index: 1 });
  check('weaveAndMerge', started && !invalid && woven && model.board[1] === 2
    && model.board[0] === 0 && model.reserve === beforeReserve - 1 && model.score > 0,
  'Weaving spends one reserve and merging equal pieces frees a slot and awards points.');
  const assembled = test.action('assemble');
  check('assemble', assembled && model.mode === 'range' && model.board[1] === 0,
    'Assembly consumes the pattern and opens the target range.');
  const beforeTick = getStats(model).tick;
  test.update(.016);
  const afterTick = getStats(model).tick;
  test.action('pause');
  test.update(.016);
  const paused = getState(model).phase === 'paused' && getStats(model).tick === afterTick;
  test.action('resume');
  check('simulationClock', paused && afterTick === beforeTick + 1 && getStats(model).tick === afterTick,
    'Only a playing simulation update advances tick. Repeated stats reads are inert.');
  for (const target of model.targets) {
    test.action({ type: 'shoot', ...targetPosition(target, model.time) });
  }
  check('winAndAdvance', getState(model).result === 'win' && test.action('next_level')
    && getStats(model).level === 2 && getState(model).phase === 'playing',
  'Clearing the patches wins the stage and unlocks the next action.');
  test.action({ type: 'start', level: 1 });
  test.action('weave');
  test.action({ type: 'tile', index: 0 });
  test.action({ type: 'tile', index: 1 });
  test.action('assemble');
  test.action({ type: 'shoot', x: 30, y: 235 });
  test.action({ type: 'shoot', x: 30, y: 235 });
  check('loseAndRestart', getState(model).result === 'loss' && test.action('restart')
    && model.mode === 'loom' && model.misses === 0 && model.score === 0,
  'Missing beyond the allowance loses. Restart restores the initial board and counters.');
  check('stageCatalog', LEVELS.length >= 8 && LEVELS.length <= 12
    && LEVELS.every((level) => level.shots >= level.targets.reduce((sum, target) => sum + target.layers, 0)
      && level.recipe.every((tier) => PARTS[tier - 1])),
  'Every stage has a valid pattern and sufficient shots for its patches.');
  return checks;
}

window.__omGame = { getState: () => getState(), getStats: () => getStats(), sendAction, runSelfTests };

const renderer = createRenderer(canvas);
const audio = createAudio();
const tileButtons = state.board.map((_, index) => {
  const button = document.createElement('button');
  button.className = 'tile';
  button.type = 'button';
  button.dataset.action = 'tile';
  button.dataset.index = index;
  const { x, y } = tilePosition(index);
  Object.assign(button.style, {
    left: (x / WIDTH * 100) + '%', top: (y / HEIGHT * 100) + '%',
    width: (GRID.size / WIDTH * 100) + '%', height: (GRID.size / HEIGHT * 100) + '%',
  });
  tiles.append(button);
  return button;
});
LEVELS.forEach((level, index) => {
  stageSelect.add(new Option(String(index + 1).padStart(2, '0') + ' / ' + level.name, index + 1));
});

function setText(id, value) {
  byId(id).textContent = value;
}

function sync(focus = false) {
  const onTitle = state.phase === 'title';
  const atLoom = state.mode === 'loom';
  const playing = state.phase === 'playing';
  const finished = state.phase === 'victory';
  const paused = state.phase === 'paused';
  const level = LEVELS[state.level];
  title.hidden = !onTitle;
  play.hidden = onTitle;
  play.inert = !playing;
  modal.hidden = onTitle || playing;
  tiles.hidden = !atLoom;
  byId('craft').hidden = !atLoom;
  byId('range-note').hidden = atLoom;
  canvas.tabIndex = playing && !atLoom ? 0 : -1;
  if (onTitle) {
    stageSelect.value = state.level + 1;
    if (focus) title.querySelector('[data-action="start"]').focus();
    return;
  }
  setText('mission-label', 'STAGE ' + String(state.level + 1).padStart(2, '0') + (atLoom ? ' / WORKSHOP' : ' / TARGET RANGE'));
  setText('mission-title', atLoom ? level.name : level.tool);
  setText('mission-note', state.message);
  setText('score', state.score.toLocaleString('en'));
  setText('counter-label', atLoom ? 'YARN LEFT' : 'SHOTS LEFT');
  setText('counter', atLoom ? state.reserve : state.shots);
  setText('third-label', atLoom ? 'BEST COMBO' : 'PATCHES');
  setText('third', atLoom ? '×' + state.bestCombo : state.hits + '/' + state.targets.length);
  weaveButton.disabled = !state.reserve || !state.board.includes(0);
  assembleButton.disabled = !game.canAssemble();
  tileButtons.forEach((button, index) => {
    button.setAttribute('aria-label', (PARTS[state.board[index] - 1] ?? 'Empty') + ', slot ' + (index + 1));
    button.setAttribute('aria-pressed', String(index === state.selected));
  });
  if (modal.hidden) {
    if (focus) (atLoom ? tileButtons[0] : canvas).focus();
    return;
  }
  const hasNext = state.level + 1 < LEVELS.length;
  setText('modal-label', paused ? 'ON HOLD' : finished ? 'STAGE COMPLETE' : 'TRY AGAIN');
  setText('modal-title', paused ? 'Paused' : finished ? (hasNext ? 'Nice work!' : 'Master knitter!') : 'Threads crossed');
  setText('modal-text', paused ? 'Pick up where you left off.' : finished
    ? state.score.toLocaleString('en') + ' points · Best combo ×' + state.bestCombo : state.message);
  continueButton.dataset.action = paused ? 'resume' : finished ? (hasNext ? 'next_level' : 'title') : 'restart';
  continueButton.firstChild.nodeValue = paused ? 'RESUME ' : finished ? (hasNext ? 'NEXT STAGE ' : 'STAGE MENU ') : 'TRY AGAIN ';
  modal.querySelector('.result-actions [data-action="restart"]').hidden = !paused && !finished;
  modal.querySelector('.result-actions [data-action="title"]').hidden = finished && !hasNext;
  if (focus) continueButton.focus();
}

function sendAction(input) {
  const type = typeof input === 'string' ? input : input?.type ?? input?.action;
  if (type === 'sound') {
    const enabled = audio.toggle();
    document.querySelectorAll('.sound').forEach((button) => {
      button.textContent = enabled ? 'SOUND ON' : 'SOUND OFF';
      button.setAttribute('aria-pressed', String(enabled));
    });
    return true;
  }
  const phase = state.phase;
  const mode = state.mode;
  const accepted = game.action(input);
  if (accepted) {
    if (['start', 'title', 'restart', 'next_level'].includes(type)) renderer.clear();
    for (const event of state.events.splice(0)) {
      renderer.fx(event);
      audio.play(event.kind);
    }
    sync(phase !== state.phase || mode !== state.mode || type === 'restart' || type === 'start');
  }
  return accepted;
}

document.querySelector('.cabinet').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  audio.wake();
  const type = button.dataset.action;
  sendAction(type === 'start' ? { type, level: Number(stageSelect.value) }
    : type === 'tile' ? { type, index: Number(button.dataset.index) } : type);
});
canvas.addEventListener('pointerdown', (event) => {
  if (state.phase !== 'playing' || state.mode !== 'range' || !event.isPrimary || event.button !== 0) return;
  audio.wake();
  const bounds = canvas.getBoundingClientRect();
  sendAction({ type: 'shoot', x: (event.clientX - bounds.left) * WIDTH / bounds.width,
    y: (event.clientY - bounds.top) * HEIGHT / bounds.height });
});
canvas.addEventListener('keydown', (event) => {
  if (state.phase !== 'playing' || state.mode !== 'range') return;
  const x = state.aim?.x ?? 195;
  const y = state.aim?.y ?? 390;
  if (event.code === 'Space' || event.key === 'Enter') {
    event.preventDefault();
    audio.wake();
    sendAction({ type: 'shoot', x, y });
    return;
  }
  const delta = { ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -8], ArrowDown: [0, 8] }[event.key];
  if (!delta) return;
  event.preventDefault();
  state.aim = { x: Math.max(18, Math.min(372, x + delta[0])),
    y: Math.max(229, Math.min(552, y + delta[1])) };
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && (state.phase === 'playing' || state.phase === 'paused')) {
    event.preventDefault();
    sendAction(state.phase === 'playing' ? 'pause' : 'resume');
  }
  if (event.key === 'Tab' && !modal.hidden) {
    const buttons = [...modal.querySelectorAll('button:not([hidden])')];
    if (event.shiftKey && document.activeElement === buttons[0]) {
      event.preventDefault();
      buttons.at(-1).focus();
    } else if (!event.shiftKey && document.activeElement === buttons.at(-1)) {
      event.preventDefault();
      buttons[0].focus();
    }
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.phase === 'playing') sendAction('pause');
});

new ResizeObserver(renderer.resize).observe(canvas);
renderer.resize();
sync();
let previous = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min(.05, (now - previous) / 1000));
  previous = now;
  game.update(dt);
  renderer.render(state, state.mode === 'loom' && game.canAssemble(), dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('knit-98k-shooter');
