import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { RULES, STAGES, STORAGE_SLOT } from './config.js';
import { act, createGame, progress, selectCourse, selfTests, step } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const nodes = Object.fromEntries([
  'flight', 'score', 'best', 'route', 'route-name', 'route-progress', 'route-fill',
  'intro', 'stage', 'stage-count', 'stage-name', 'pause', 'tip', 'overlay',
  'outcome-label', 'outcome', 'summary', 'continue', 'restart', 'menu',
].map(id => [id, byId(id)]));

const game = createGame();
const renderer = createRenderer(nodes.flight);
const audio = createAudio();
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const aliases = { hold: 'press', tap: 'press', jump: 'press', boost: 'press', swipe: 'press' };
const format = value => String(value).padStart(5, '0');
let best = readBest();
let lastPhase;
let lastScore = -1;
let accumulator = 0;
let lastTime = null;
let ambient = 0;
let pointerId = null;
let keyboardHeld = false;
let bridgeHeld = false;
let tapRemaining = 0;

function readBest() {
  try {
    const value = Number(sdkStorage.getItem(STORAGE_SLOT));
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  } catch {
    return 0;
  }
}

function finishRun() {
  if (game.score > best) {
    best = game.score;
    try { sdkStorage.setItem(STORAGE_SLOT, String(best)); } catch { /* Storage may be unavailable in embeds. */ }
  }
  console.info('Amama final score', game.score);
}

function renderHud() {
  const { phase, selection, endless, level, score, time } = game;
  const courseProgress = progress(game);
  if (phase !== lastPhase) {
    if (phase === 'victory' || phase === 'gameover') finishRun();
    nodes.intro.hidden = phase !== 'title';
    nodes.pause.hidden = phase !== 'playing';
    nodes.route.hidden = phase === 'title';
    nodes.overlay.hidden = phase === 'title' || phase === 'playing';
    if (!nodes.overlay.hidden) {
      const paused = phase === 'paused';
      const won = phase === 'victory';
      nodes['outcome-label'].textContent = paused ? 'Flight control' : won ? 'Route complete' : 'Signal lost';
      nodes.outcome.textContent = paused ? 'Paused' : won ? 'Stage cleared' : 'Flight ended';
      nodes.summary.textContent = paused ? STAGES[level].name : `${score.toLocaleString()} points · ${game.picked} collected`;
      nodes.continue.hidden = !paused && (!won || selection === STAGES.length - 1);
      nodes.continue.textContent = paused ? 'Resume' : 'Next stage';
      nodes.continue.dataset.action = paused ? 'resume' : 'next_level';
      nodes.restart.className = nodes.continue.hidden ? 'primary' : 'secondary';
      if (paused || document.activeElement?.closest('button')) {
        (nodes.continue.hidden ? nodes.restart : nodes.continue).focus({ preventScroll: true });
      }
    }
    nodes.best.textContent = format(best);
    lastPhase = phase;
  }
  if (lastScore !== score) {
    nodes.score.textContent = format(score);
    lastScore = score;
  }
  nodes.tip.hidden = phase !== 'playing' || time >= 3.4 || level !== 0;
  if (phase === 'title') return;
  nodes['route-name'].textContent = endless ? 'Endless · ' + STAGES[level].name : STAGES[level].name;
  nodes['route-progress'].textContent = endless ? Math.floor(game.distance / 10) + ' m' : Math.floor(courseProgress * 100) + '%';
  nodes['route-fill'].style.transform = `scaleX(${courseProgress})`;
}

function renderSelection() {
  const { selection } = game;
  const endless = selection === STAGES.length;
  nodes.stage.value = String(selection);
  nodes['stage-count'].textContent = endless ? 'Mode' : `Stage ${String(selection + 1).padStart(2, '0')} / ${STAGES.length}`;
  nodes['stage-name'].textContent = endless ? 'Endless Flight' : STAGES[selection].name;
}

function clearInput() {
  if (pointerId !== null && nodes.flight.hasPointerCapture(pointerId)) nodes.flight.releasePointerCapture(pointerId);
  pointerId = null;
  keyboardHeld = bridgeHeld = false;
  tapRemaining = 0;
  act(game, 'release');
}

function drainEvents() {
  for (const event of game.events.splice(0)) {
    renderer.respond(event);
    audio.respond(event);
  }
}

function dispatch(action) {
  if (action !== 'release') audio.unlock();
  const previous = game.phase;
  const accepted = act(game, action);
  if (!accepted) return false;
  if (['start', 'restart', 'next_level', 'menu', 'pause', 'resume'].includes(action)) {
    clearInput();
    accumulator = 0;
  }
  if (action === 'menu') renderer.reset();
  if (game.phase !== previous || action === 'restart') {
    renderSelection();
    renderHud();
    if (action === 'menu') byId('start').focus({ preventScroll: true });
    if (game.phase === 'playing' && action !== 'press') nodes.flight.focus({ preventScroll: true });
  }
  drainEvents();
  audio.holding(game.phase === 'playing' && game.held, game.player.vy);
  return true;
}

function updateHold() {
  return dispatch(pointerId !== null || keyboardHeld || bridgeHeld || tapRemaining > 0 ? 'press' : 'release');
}

window.__omGame = {
  getState() {
    const phase = phaseNames[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: game.player.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, best, level: game.level + 1,
      tick: game.tick, distance: game.distance, speed: game.speed, combo: game.combo, collected: game.picked,
    };
  },
  sendAction(request) {
    const name = typeof request === 'string' ? request : request?.action ?? request?.type;
    if (typeof name !== 'string') return false;
    const action = Object.hasOwn(aliases, name) ? aliases[name] : name;
    if (name === 'tap' || name === 'jump' || name === 'swipe') {
      if (game.phase !== 'title' && game.phase !== 'playing') return false;
      tapRemaining = .2;
      return updateHold();
    }
    if (action === 'press') {
      if (game.phase !== 'title' && game.phase !== 'playing') return false;
      bridgeHeld = true;
      return updateHold();
    }
    if (action === 'release') {
      bridgeHeld = false;
      tapRemaining = 0;
      return updateHold();
    }
    return dispatch(action);
  },
  runSelfTests: selfTests,
};

for (const [i, stage] of STAGES.entries()) nodes.stage.add(new Option(`${i + 1}. ${stage.name}`, i));
nodes.stage.add(new Option('Endless Flight', STAGES.length));
renderSelection();
renderHud();

function choose(index) {
  if (selectCourse(game, index)) renderSelection();
}
nodes.stage.addEventListener('change', () => choose(Number(nodes.stage.value)));
byId('previous-stage').addEventListener('click', () => choose((game.selection + STAGES.length) % (STAGES.length + 1)));
byId('next-stage').addEventListener('click', () => choose((game.selection + 1) % (STAGES.length + 1)));
byId('start').addEventListener('click', () => dispatch('start'));
nodes.pause.addEventListener('click', () => dispatch('pause'));
nodes.continue.addEventListener('click', () => dispatch(nodes.continue.dataset.action));
nodes.restart.addEventListener('click', () => dispatch('restart'));
nodes.menu.addEventListener('click', () => dispatch('menu'));

nodes.flight.addEventListener('pointerdown', event => {
  if (event.button !== 0 || pointerId !== null || !['title', 'playing'].includes(game.phase)) return;
  event.preventDefault();
  pointerId = event.pointerId;
  nodes.flight.setPointerCapture(pointerId);
  updateHold();
});
function endPointer(event) {
  if (event.pointerId !== pointerId) return;
  pointerId = null;
  updateHold();
}
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  nodes.flight.addEventListener(name, endPointer);
}

window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (game.phase !== 'playing' && game.phase !== 'paused') return;
    event.preventDefault();
    dispatch(game.phase === 'paused' ? 'resume' : 'pause');
  }
  if (event.code !== 'Space' && event.code !== 'ArrowUp') return;
  if (event.target.closest?.('button, select')) return;
  if (game.phase !== 'title' && game.phase !== 'playing') return;
  event.preventDefault();
  keyboardHeld = true;
  updateHold();
});
window.addEventListener('keyup', event => {
  if ((event.code === 'Space' || event.code === 'ArrowUp') && keyboardHeld) {
    keyboardHeld = false;
    updateHold();
  }
});
window.addEventListener('blur', () => dispatch('pause'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) dispatch('pause');
});

function animate(now) {
  const dt = lastTime === null ? 0 : Math.min((now - lastTime) / 1000, .05);
  lastTime = now;
  ambient += dt;
  if (game.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= RULES.step && game.phase === 'playing') {
      step(game, RULES.step);
      accumulator -= RULES.step;
      if (tapRemaining > 0) {
        tapRemaining -= RULES.step;
        if (tapRemaining <= 0 && pointerId === null && !keyboardHeld && !bridgeHeld) act(game, 'release');
      }
    }
    if (game.phase !== 'playing') clearInput();
  }
  drainEvents();
  audio.holding(game.phase === 'playing' && game.held, game.player.vy);
  renderHud();
  renderer.draw(game, ambient, dt);
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);
bootstrapGameSdk('d8lt05itpo7c73ed24e0-sv');
