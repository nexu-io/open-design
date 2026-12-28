import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { GAME_ID, POINTS, ROUND_SECONDS, STAGES, STORAGE_SLOT, VIEW, formatPoints } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { SnackAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('field');
const stageSelect = byId('stage');
const titleScreen = byId('title-screen');
const hud = byId('game-hud');
const modal = byId('modal');
const footer = document.querySelector('.footer');
const pause = byId('pause');
const resultPrimary = byId('result-primary');
const resultStats = byId('result-stats');
const replay = byId('replay');
const stageMenu = byId('stage-menu');
const time = byId('time');
const timeFill = byId('time-fill');
const goal = byId('goal');
const combo = byId('combo');
const renderer = new Renderer(canvas);
const audio = new SnackAudio();
const pointers = new Map();

function readBest() {
  try {
    const value = Number(sdkStorage.getItem(STORAGE_SLOT));
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

async function submitBest(stats) {
  const leaderboard = (window.seaverse ?? window.Seaverse)?.leaderboard;
  if (typeof leaderboard?.upsert !== 'function') return;
  try {
    await leaderboard.upsert({ gameId: GAME_ID, score: stats.best });
  } catch {
    // The local record is already saved when the host is unavailable.
  }
}

const game = new Game({
  best: readBest(),
  onHit(event) {
    renderer.impact(event);
    audio.play(event.kind, event.combo);
    updateHUD();
  },
  onEnd(stats, result) {
    try {
      sdkStorage.setItem(STORAGE_SLOT, String(Math.max(readBest(), stats.best)));
    } catch {
      // The in-memory record still works with storage disabled.
    }
    void submitBest(stats);
    audio.play(result);
    syncScreen();
  },
});

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction: dispatch,
  runSelfTests,
};

function setText(node, value) {
  const text = String(value);
  if (node.textContent !== text) node.textContent = text;
}

const score = byId('score');
const best = byId('best');
const titleBest = byId('title-best');
const stageName = byId('stage-name');
const prompt = byId('prompt');

function updateHUD() {
  const seconds = Math.ceil(game.remaining);
  const cleared = game.score >= game.stage.goal;
  setText(score, game.score);
  setText(best, game.best);
  setText(titleBest, game.best);
  setText(time, Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'));
  setText(stageName, game.stage.name);
  setText(goal, cleared ? 'Goal reached' : 'Goal ' + game.stage.goal);
  goal.classList.toggle('met', cleared);
  time.classList.toggle('urgent', seconds <= 8);
  timeFill.classList.toggle('urgent', seconds <= 8);
  timeFill.style.transform = 'scaleX(' + game.remaining / ROUND_SECONDS + ')';
  combo.hidden = game.combo < 2;
  setText(combo, game.combo + ' HIT COMBO');
  setText(prompt, seconds <= 5 && seconds > 0 ? 'Last chance!' : 'Tap mice · Dodge decoys');
}

function syncScreen() {
  const title = game.phase === 'title';
  const playing = game.phase === 'playing';
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const showDialog = !title && !playing;
  titleScreen.hidden = !title;
  hud.hidden = title;
  byId('title-footer').hidden = !title;
  pause.hidden = !playing;
  stageSelect.value = String(game.level);
  modal.hidden = !showDialog;
  footer.inert = showDialog;
  updateHUD();

  if (!showDialog) {
    if (title) byId('play').focus({ preventScroll: true });
    if (playing) canvas.focus({ preventScroll: true });
    return;
  }

  const hasNext = won && game.level + 1 < STAGES.length;
  setText(byId('result-eyebrow'), paused ? game.stage.name : game.newBest ? 'New personal best' : game.stage.name);
  setText(byId('result-title'), paused ? 'On a break' : won ? hasNext ? 'Stage cleared!' : 'Island champion!' : 'Time’s up!');
  setText(byId('result-copy'), paused ? 'Your timer is frozen.' :
    won ? 'You made off with the snacks.' : 'Collect ' + game.stage.goal + ' bananas to clear this stage.');
  resultStats.hidden = paused;
  replay.hidden = !hasNext;
  setText(byId('final-score'), game.score);
  setText(byId('final-combo'), game.peakCombo);
  setText(byId('final-best'), game.best);
  setText(resultPrimary, paused ? 'Resume' : hasNext ? 'Next stage' : 'Replay stage');
  resultPrimary.dataset.action = paused ? 'resume' : hasNext ? 'next_level' : 'restart';
  resultPrimary.focus({ preventScroll: true });
}

function dispatch(input) {
  const type = typeof input === 'string' ? input : input?.type;
  if (!game.action(input)) return false;
  if (type === 'hit' || type === 'tap' || type === 'swipe') return true;
  if (type === 'select_level') {
    stageSelect.value = String(game.level);
    return true;
  }
  pointers.clear();
  if (type !== 'pause' && type !== 'resume') renderer.reset();
  if (type === 'start' || type === 'restart' || type === 'next_level') {
    void audio.unlock().then(() => {
      if (game.phase === 'playing') audio.play('start');
    });
  }
  syncScreen();
  return true;
}

setText(byId('round-length'), ROUND_SECONDS + '-second challenge');
for (const [kind, points] of Object.entries(POINTS)) setText(byId(kind + '-points'), formatPoints(points));
STAGES.forEach((stage, i) => {
  const option = document.createElement('option');
  option.value = i;
  option.textContent = String(i + 1).padStart(2, '0') + ' · ' + stage.name;
  stageSelect.append(option);
});
stageSelect.addEventListener('change', () => dispatch({ type: 'select_level', level: Number(stageSelect.value) }));
byId('play').addEventListener('click', () => dispatch('start'));
pause.addEventListener('click', () => dispatch('pause'));
resultPrimary.addEventListener('click', () => dispatch(resultPrimary.dataset.action));
replay.addEventListener('click', () => dispatch('restart'));
stageMenu.addEventListener('click', () => dispatch('title'));
const sound = byId('sound');
sound.addEventListener('click', () => {
  const enabled = audio.toggle();
  sound.setAttribute('aria-pressed', String(enabled));
  setText(byId('sound-label'), enabled ? 'Sound on' : 'Sound off');
});

canvas.tabIndex = -1;
function fieldPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * VIEW.width / rect.width,
    y: (event.clientY - rect.top) * VIEW.height / rect.height,
  };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0) return;
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  const point = fieldPoint(event);
  pointers.set(event.pointerId, point);
  dispatch({ type: 'tap', ...point });
});
canvas.addEventListener('pointermove', event => {
  const from = pointers.get(event.pointerId);
  if (!from || game.phase !== 'playing') return;
  const to = fieldPoint(event);
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (length < 5) return;
  const steps = Math.min(96, Math.ceil(length / 11));
  for (let i = 1; i <= steps; i++) {
    dispatch({ type: 'swipe', x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps });
  }
  pointers.set(event.pointerId, to);
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => pointers.delete(event.pointerId));
}

document.addEventListener('keydown', event => {
  if (!modal.hidden && event.key === 'Tab') {
    const buttons = [resultPrimary, replay, stageMenu].filter(button => !button.hidden);
    const index = buttons.indexOf(document.activeElement);
    event.preventDefault();
    buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
    return;
  }
  if (event.repeat || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.key === 'Escape' || event.key.toLowerCase() === 'p') {
    if (game.phase === 'playing') dispatch('pause');
    else if (game.phase === 'paused') dispatch('resume');
    return;
  }
  if (game.phase === 'playing' && /^[1-9]$/.test(event.key)) {
    dispatch({ type: 'hit', hole: Number(event.key) - 1 });
  }
});
document.addEventListener('visibilitychange', () => {
  previous = null;
  if (document.hidden) dispatch('pause');
});

renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);
let previous = null;
let visualTime = 0;
let elapsedDebt = 0;
let priorSecond = ROUND_SECONDS;

function frame(now) {
  const elapsed = previous === null ? 0 : Math.max(0, (now - previous) / 1000);
  const dt = Math.min(0.05, elapsed);
  previous = now;
  visualTime += dt;
  if (game.phase === 'playing') {
    elapsedDebt = Math.min(0.25, elapsedDebt + elapsed);
    while (elapsedDebt > 0 && game.phase === 'playing') {
      const step = Math.min(0.05, elapsedDebt);
      game.update(step);
      elapsedDebt -= step;
    }
    const seconds = Math.ceil(game.remaining);
    if (seconds !== priorSecond && seconds > 0 && seconds <= 5) audio.play('tick');
    priorSecond = seconds;
    updateHUD();
  } else {
    elapsedDebt = 0;
    priorSecond = Math.ceil(game.remaining);
  }
  renderer.draw(game, visualTime, dt);
  requestAnimationFrame(frame);
}
updateHUD();
requestAnimationFrame(frame);
bootstrapGameSdk('d8kdki4ce6kc739nd08g-sv');
