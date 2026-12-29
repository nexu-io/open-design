import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, RULES, TRAY } from './config.js';
import { Game, stateOf, statsOf } from './game.js';
import { Renderer } from './renderer.js';
import { PopAudio } from './audio.js';

const STORAGE_SLOT = 'bouncy-ball-pop.v2';
const node = (id) => document.getElementById(id);
const canvas = node('scene');
const game = new Game();
const bestLabel = node('best');
const stage = node('stage');
const mode = node('mode');
const pause = node('pause');
const sound = node('sound');
const tip = node('tip');
const modal = node('modal');
const continueButton = node('continue');
const retry = node('retry');
const play = node('play');
const idleTip = 'Tap ' + RULES.minGroup + '+ matching balls';
const formatScore = new Intl.NumberFormat('en');
const emptyHighlight = new Set();

const save = { best: 0, muted: false };
try {
  const stored = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  if (Number.isFinite(stored?.best) && stored.best >= 0) save.best = stored.best;
  save.muted = stored?.muted === true;
} catch {
  // Storage can be unavailable in a sandboxed preview.
}

const persist = () => {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(save));
  } catch {
    // The current round remains playable without storage.
  }
};
const audio = new PopAudio(save.muted);
const renderer = new Renderer(canvas);
const setText = (element, value) => {
  if (element.textContent !== value) element.textContent = value;
};

let simulationTime = 0;
let lastFrame;
let pointer;
let keyboardId;
let hint = '';
let hintTime = 0;
let roundAge = 0;
let shownPhase;
let cachedHud = '';
let highlighted = emptyHighlight;

function stageName(index) {
  return String(index + 1).padStart(2, '0') + ' · ' + LEVELS[index].name;
}

stage.replaceChildren(...LEVELS.map((level, index) => new Option(stageName(index), index + 1)));
canvas.tabIndex = -1;
canvas.setAttribute('aria-label', 'Ball playfield. Use the arrow keys to select a cluster and Enter to pop it.');

function syncSound() {
  sound.setAttribute('aria-pressed', String(audio.muted));
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
}

function syncHud() {
  const zen = game.mode === 'zen';
  const status = [game.index, zen, game.score, game.popped, game.moves].join('|');
  if (status !== cachedHud) {
    cachedHud = status;
    setText(node('stage-label'), zen ? 'ZEN · ' + game.level.name.toUpperCase() : 'STAGE ' + stageName(game.index).toUpperCase());
    setText(node('score'), formatScore.format(game.score));
    setText(node('progress-label'), zen ? String(game.popped) : game.popped + ' / ' + game.level.goal);
    setText(node('moves-label'), zen ? 'MODE' : 'MOVES');
    setText(node('moves'), zen ? '∞' : String(game.moves));
    node('track').hidden = zen;
    node('progress').style.width = Math.min(100, game.popped / game.level.goal * 100) + '%';
  }
  setText(tip, hint || (game.busy ? 'Watch for a chain reaction' : idleTip));
}

function syncPhase() {
  syncHud();
  if (shownPhase === game.phase) return;
  shownPhase = game.phase;
  const title = game.phase === 'title';
  const active = game.phase === 'playing';
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const lastStage = game.index === LEVELS.length - 1;
  node('title').hidden = !title;
  node('hud').hidden = title;
  node('dock').hidden = !active;
  modal.hidden = title || active;
  if (title) {
    setText(bestLabel, formatScore.format(save.best));
    return;
  }
  if (active) return;

  setText(node('result-label'), paused ? stageName(game.index) : (won ? 'STAGE CLEARED' : 'OUT OF MOVES'));
  setText(node('result-title'), paused ? 'On a break' : won ? (lastStage ? 'Paradise cleared!' : 'Nicely popped!') : 'So close');
  const roundResult = formatScore.format(game.score) + ' points · ' + game.popped + ' balls popped';
  setText(node('result-detail'), paused ? 'Your round is ready when you are.' : roundResult);
  setText(continueButton, paused ? 'Resume' : won ? (lastStage ? 'Stage select' : 'Next stage') : 'Try again');
  retry.hidden = game.phase === 'gameover';
}

function resetRound(index, selectedMode, phase = 'playing') {
  game.load(index, selectedMode, phase);
  renderer.reset();
  simulationTime = 0;
  roundAge = 0;
  keyboardId = undefined;
  pointer = undefined;
  hint = '';
  hintTime = 0;
  highlighted = emptyHighlight;
  stage.value = String(game.index + 1);
  mode.value = game.mode;
  if (phase === 'playing') audio.play({ type: 'start' });
}

function sendAction(action, payload = {}) {
  const data = typeof action === 'string' ? { ...payload, type: action } : action;
  const level = data?.level ?? data?.stage;
  const index = Number.isInteger(Number(level)) && Number(level) >= 1 ? Number(level) - 1 : game.index;
  const selectedMode = data?.mode ?? (game.phase === 'title' ? mode.value : game.mode);
  switch (data?.type ?? data?.action) {
    case 'start':
      resetRound(level == null && game.phase === 'title' ? Number(stage.value) - 1 : index, selectedMode);
      break;
    case 'restart':
      resetRound(index, selectedMode);
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      simulationTime = 0;
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      simulationTime = 0;
      break;
    case 'next_level':
      if (game.index === LEVELS.length - 1) return false;
      resetRound(game.index + 1, selectedMode);
      break;
    case 'menu':
      resetRound(game.index, game.mode, 'title');
      break;
    case 'tap':
    case 'pop': {
      const accepted = game.pop(data.x, data.y ?? data.z, data.id);
      processEvents();
      syncPhase();
      return accepted;
    }
    default:
      return false;
  }
  syncPhase();
  return true;
}

function processEvents() {
  for (const event of game.events.splice(0)) {
    renderer.react(event);
    audio.play(event);
    if (event.type === 'pop') {
      roundAge = 0;
      hint = event.chain === 1 ? '' : 'Chain ×' + event.chain;
      hintTime = .9;
      if (game.score > save.best) {
        save.best = game.score;
        persist();
      }
    } else if (event.type === 'reject') {
      hint = 'Match ' + RULES.minGroup + ' touching balls of one color';
      hintTime = 1.5;
    } else if (event.type === 'refresh') {
      hint = 'A fresh match rolled in';
      hintTime = 1.6;
    }
  }
}

function runSelfTests() {
  const test = new Game();
  const firstStageSize = LEVELS[0].rows.join('').length;
  const checks = {};
  function check(name, detail, assert) {
    try {
      checks[name] = { pass: Boolean(assert()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: detail + ' (' + error.message + ')' };
    }
  }
  const advance = (seconds) => {
    for (let elapsed = 0; elapsed < seconds; elapsed += RULES.step) test.step(RULES.step);
  };
  check('bridge_state', 'Ready state and passive numeric stats match the bridge contract.', () => {
    const state = stateOf(test);
    return state.phase === 'ready' && state.result === null && state.players[state.selfId].connected &&
      Object.values(statsOf(test)).every(Number.isFinite) && test.tick === 0;
  });
  check('opening_matches', 'All stages open with at least two legal moves and ascending goals.', () => LEVELS.every((level, index) => {
    test.load(index, 'stage');
    return test.groups().filter((group) => group.length >= RULES.minGroup).length >= 2 &&
      (!index || level.goal > LEVELS[index - 1].goal);
  }));
  check('linked_pop', 'A valid tap removes the whole cluster, spends one move and scores.', () => {
    test.load(0, 'stage');
    const group = test.groups().find((candidate) => candidate.length >= RULES.minGroup);
    const { x, y } = group[0];
    return test.pop(x, y) && test.moves === LEVELS[0].moves - 1 && test.score > 0 && test.popped === group.length &&
      group.every((ball) => !test.balls.includes(ball));
  });
  check('gravity_refill', 'Refills fall under gravity and restore the ball count.', () => {
    advance(.2);
    const spawned = test.balls.find((ball) => ball.id > firstStageSize);
    if (!spawned) return false;
    const y = spawned.y;
    advance(.095);
    const fell = spawned.y > y;
    advance(16);
    return fell && test.balls.length === firstStageSize && !test.busy && test.balls.every((ball) =>
      ball.x >= TRAY.left + TRAY.radius - .001 && ball.x <= TRAY.right - TRAY.radius + .001 && ball.y <= TRAY.floor);
  });
  check('new_chain', 'A newly joined cluster bursts and multiplies its points without spending a move.', () => {
    test.load(0, 'stage');
    test.balls = [];
    const group = [0, 1, 2, 3].map((i) => test.addBall('G', 55 + i * 47, 580));
    test.chain = 1;
    test.previousGroups.set(group[0].id, [group[0]]);
    test.resolve();
    return test.chain === 2 && test.score === 180 && test.moves === LEVELS[0].moves;
  });
  check('round_outcomes', 'Goals win, emptied moves lose, and paused balls stay still.', () => {
    test.load(0, 'stage', 'paused');
    const y = test.balls[0].y;
    advance(.1);
    const frozen = y === test.balls[0].y && stateOf(test).phase === 'paused';
    test.phase = 'playing';
    test.moves = 0;
    test.chain = RULES.maxChain + 1;
    test.resolve();
    const lost = stateOf(test).result === 'loss';
    test.phase = 'playing';
    test.popped = test.level.goal;
    test.resolve();
    return frozen && lost && stateOf(test).result === 'win';
  });
  check('zen_mode', 'Zen scores pops with no move budget or round-ending goal.', () => {
    test.load(0, 'zen');
    const group = test.groups().find((candidate) => candidate.length >= RULES.minGroup);
    const popped = test.pop(0, 0, group[0].id);
    advance(16);
    return popped && test.score > 0 && statsOf(test).moves === 0 && statsOf(test).goal === 0 &&
      test.moves === test.level.moves && test.phase === 'playing';
  });
  return checks;
}

window.__omGame = { getState: () => stateOf(game), getStats: () => statsOf(game), sendAction, runSelfTests };

function useAction(type, payload, focus) {
  audio.unlock();
  if (sendAction(type, payload)) focus?.focus({ preventScroll: true });
}

play.addEventListener('click', () => useAction('start', { level: +stage.value, mode: mode.value }, canvas));
pause.addEventListener('click', () => useAction('pause', {}, continueButton));
sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  save.muted = audio.muted;
  persist();
  syncSound();
});
continueButton.addEventListener('click', () => {
  if (game.phase === 'paused') useAction('resume', {}, canvas);
  if (game.phase === 'gameover') useAction('restart', {}, canvas);
  if (game.phase !== 'victory') return;
  if (game.index === LEVELS.length - 1) useAction('menu', {}, play);
  else useAction('next_level', {}, canvas);
});
retry.addEventListener('click', () => useAction('restart', {}, canvas));
node('menu').addEventListener('click', () => useAction('menu', {}, play));

canvas.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  event.preventDefault();
  canvas.focus({ preventScroll: true });
  keyboardId = undefined;
  useAction('tap', renderer.point(event.clientX, event.clientY));
});
canvas.addEventListener('pointermove', (event) => {
  if (event.pointerType === 'mouse') pointer = renderer.point(event.clientX, event.clientY);
});
canvas.addEventListener('pointerleave', () => { pointer = undefined; });

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') useAction('pause', {}, continueButton);
    else if (game.phase === 'paused') useAction('resume', {}, canvas);
    return;
  }
  if (event.target !== canvas || game.phase !== 'playing') return;
  const groups = game.groups().filter((group) => group.length >= RULES.minGroup);
  if (!groups.length) return;
  const index = groups.findIndex((group) => group.some((ball) => ball.id === keyboardId));
  if (event.key.startsWith('Arrow')) {
    event.preventDefault();
    const delta = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
    const next = index < 0 ? 0 : (index + delta + groups.length) % groups.length;
    keyboardId = groups[next][0].id;
    pointer = undefined;
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    useAction('tap', { id: groups[Math.max(0, index)][0].id });
  }
});

function updateHighlight() {
  if (game.phase !== 'playing' || game.busy) {
    highlighted = emptyHighlight;
    return;
  }
  const target = pointer ? game.hit(pointer.x, pointer.y) : game.balls.find((ball) => ball.id === keyboardId);
  if (!target && (roundAge < 3 || game.popped > 0)) {
    highlighted = emptyHighlight;
    return;
  }
  const groups = game.groups();
  const group = target ? groups.find((candidate) => candidate.includes(target)) :
    groups.find((candidate) => candidate.length >= RULES.minGroup);
  highlighted = group?.length >= RULES.minGroup ? new Set(group.map((ball) => ball.id)) : emptyHighlight;
}

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  const oldPhase = game.phase;
  if (game.phase === 'playing') {
    simulationTime += dt;
    roundAge += dt;
    if (hintTime > 0 && (hintTime -= dt) <= 0) hint = '';
    while (simulationTime >= RULES.step && game.phase === 'playing') {
      game.tick++;
      game.step(RULES.step);
      simulationTime -= RULES.step;
    }
  }
  processEvents();
  syncPhase();
  if (oldPhase !== game.phase && (game.phase === 'victory' || game.phase === 'gameover')) {
    continueButton.focus({ preventScroll: true });
  }
  updateHighlight();
  renderer.draw(game, game.phase === 'paused' ? 0 : dt, now / 1000, highlighted);
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.resize()).observe(canvas);
syncPhase();
syncSound();
renderer.draw(game, 0, 0, emptyHighlight);
requestAnimationFrame(frame);
bootstrapGameSdk('bubble-ball-pop');
