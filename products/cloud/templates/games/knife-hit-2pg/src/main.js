import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, MAX_FRAME, MODES, PLAYERS } from './config.js';
import { act, newGame, runSelfTests, selectStage, step } from './game.js';
import { createAudio } from './audio.js';
import { createRenderer } from './renderer.js';

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'game', 'scene', 'frame', 'sound', 'sound-label', 'pause', 'wordmark', 'setup',
  'stage', 'mode', 'play', 'scoreboard', 'round-label', 'player-one', 'player-two',
  'points-one', 'points-two', 'turn', 'turn-label', 'throw', 'throw-hint',
  'outcome', 'outcome-kicker', 'outcome-title', 'outcome-detail', 'continue', 'replay', 'menu',
].map(id => [id, byId(id)]));
const game = newGame();
const audio = createAudio();
const renderer = createRenderer(ui.scene, ui.frame, matchMedia('(prefers-reduced-motion: reduce)').matches);
const phaseMap = {
  title: 'ready', playing: 'playing', paused: 'paused', roundover: 'paused', victory: 'win', gameover: 'loss',
};
const playerPanels = [ui['player-one'], ui['player-two']];
const pips = playerPanels.map(node => node.querySelector('.pips'));
const pointLabels = [ui['points-one'], ui['points-two']];
const stageNumber = level => String(level + 1).padStart(2, '0');

function getState() {
  const phase = phaseMap[game.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    tick: game.tick, score: game.scores[0], opponentScore: game.scores[1],
    level: game.level + 1, round: game.round, activePlayer: game.turn + 1,
    hits: game.hits[0], opponentHits: game.hits[1], roundsWon: game.wins[0], opponentRoundsWon: game.wins[1],
  };
}

function sendAction(action) {
  const name = typeof action === 'string' ? action : (action?.type ?? action?.action);
  if (!act(game, name)) return false;
  if (!['throw', 'tap', 'swipe', 'pause', 'resume'].includes(name)) renderer.clearEffects();
  consumeEvents();
  updateHud();
  return true;
}

window.__omGame = {
  getState, getStats, sendAction, runSelfTests,
  start: () => sendAction('start'),
  restart: () => sendAction('restart'),
};

function consumeEvents() {
  for (const event of game.events) {
    audio.play(event);
    renderer.burst(event);
  }
  game.events.length = 0;
}

function updateHud() {
  const title = game.phase === 'title';
  const playing = game.phase === 'playing';
  const paused = game.phase === 'paused';
  const betweenRounds = game.phase === 'roundover';
  const canAdvanceStage = game.phase === 'victory' && game.level < LEVELS.length - 1;
  const showOutcome = !title && !playing;

  ui.game.dataset.phase = game.phase;
  ui.game.dataset.turn = game.turn;
  ui.wordmark.hidden = ui.setup.hidden = !title;
  ui.scoreboard.hidden = title;
  ui.pause.hidden = !playing;
  ui.turn.hidden = !playing;
  ui.outcome.hidden = !showOutcome;
  ui.stage.value = game.level;
  ui.stage.title = LEVELS[game.level].hint;
  ui['round-label'].textContent = LEVELS[game.level].name + ' · Round ' + game.round;
  for (let i = 0; i < PLAYERS.length; i++) {
    playerPanels[i].classList.toggle('active', playing && game.turn === i);
    playerPanels[i].setAttribute('aria-label', PLAYERS[i].name + ', ' + game.wins[i] + ' rounds won');
    pointLabels[i].textContent = game.scores[i];
    pips[i].replaceChildren(...Array.from({ length: MODES[game.mode].wins }, (_, index) => {
      const dot = document.createElement('i');
      dot.classList.toggle('filled', index < game.wins[i]);
      return dot;
    }));
  }
  if (playing) {
    ui.turn.style.setProperty('--turn-color', PLAYERS[game.turn].color);
    const turnName = PLAYERS[game.turn].name + '’s throw';
    if (ui['turn-label'].textContent !== turnName) ui['turn-label'].textContent = turnName;
    ui.throw.setAttribute('aria-disabled', Boolean(game.flight));
    ui['throw-hint'].textContent = game.throws === 0
      ? 'Aim for a gap. Tap or swipe to throw.'
      : 'Tap or swipe the field to throw.';
  }
  if (!showOutcome) return;

  ui['outcome-kicker'].textContent = paused ? 'Round ' + game.round : betweenRounds ? 'Round complete' : 'Match complete';
  ui['outcome-title'].textContent = paused ? 'Paused' : PLAYERS[game.winner].name + ' wins';
  ui['outcome-detail'].textContent = paused
    ? 'The target will stay where you left it.'
    : game.reason === 'clash' ? PLAYERS[1 - game.winner].name + ' struck a lodged blade.'
      : PLAYERS[game.winner].name + ' won on precision points.';
  ui.continue.hidden = !(paused || betweenRounds || canAdvanceStage);
  ui.continue.textContent = paused ? 'Resume' : betweenRounds ? 'Next round' : 'Next stage';
  ui.replay.hidden = betweenRounds;
  ui.replay.textContent = paused ? 'Restart match' : 'Rematch';
  ui.replay.classList.toggle('primary', ui.continue.hidden);
  ui.replay.classList.toggle('secondary', !ui.continue.hidden);
}

LEVELS.forEach(({ name }, index) => ui.stage.add(new Option(stageNumber(index) + ' · ' + name, index)));
Object.entries(MODES).forEach(([value, { name }]) => ui.mode.add(new Option(name, value)));

selectStage(game, 0);
ui.stage.addEventListener('change', () => {
  if (game.phase === 'title' && selectStage(game, Number(ui.stage.value))) updateHud();
});
ui.mode.addEventListener('change', () => {
  if (game.phase === 'title' && Object.hasOwn(MODES, ui.mode.value)) game.mode = ui.mode.value;
});

function bind(button, action, focus) {
  button.addEventListener('click', () => {
    audio.unlock();
    if (sendAction(typeof action === 'function' ? action() : action)) focus?.focus({ preventScroll: true });
  });
}

bind(ui.play, 'start');
bind(ui.throw, 'throw');
bind(ui.pause, 'pause', ui.continue);
bind(ui.continue, () => game.phase === 'paused' ? 'resume' : game.phase === 'roundover' ? 'next_round' : 'next_level', ui.throw);
bind(ui.replay, 'restart', ui.throw);
bind(ui.menu, 'title', ui.play);
ui.sound.addEventListener('click', () => {
  const enabled = audio.toggle();
  ui.sound.setAttribute('aria-pressed', enabled);
  ui['sound-label'].textContent = enabled ? 'Sound on' : 'Muted';
});

let pointer = null;
ui.scene.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || game.flight || !event.isPrimary || event.button !== 0) return;
  pointer = event.pointerId;
  audio.unlock();
  ui.scene.setPointerCapture(pointer);
});
ui.scene.addEventListener('pointerup', event => {
  if (event.pointerId !== pointer) return;
  pointer = null;
  sendAction('throw');
});
for (const name of ['pointercancel', 'lostpointercapture']) {
  ui.scene.addEventListener(name, event => {
    if (event.pointerId === pointer) pointer = null;
  });
}

document.addEventListener('keydown', event => {
  if (event.repeat) return;
  if (event.key === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    event.preventDefault();
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    (game.phase === 'paused' ? ui.continue : ui.throw).focus({ preventScroll: true });
  } else if (event.code === 'Space' && game.phase === 'playing' && !event.target.closest('button, select')) {
    event.preventDefault();
    audio.unlock();
    sendAction('throw');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    pointer = null;
    sendAction('pause');
  }
});

let lastTime;
function frame(now) {
  const dt = Math.min(MAX_FRAME, Math.max(0, (now - (lastTime ?? now)) / 1000));
  lastTime = now;
  step(game, dt);
  if (game.events.length) {
    consumeEvents();
    updateHud();
    if (game.phase !== 'playing') {
      (ui.continue.hidden ? ui.replay : ui.continue).focus({ preventScroll: true });
    }
  }
  renderer.render(game, dt);
  requestAnimationFrame(frame);
}

function resizeScene() {
  renderer.resize();
  renderer.render(game, 0);
}

updateHud();
resizeScene();
new ResizeObserver(resizeScene).observe(ui.game);
requestAnimationFrame(frame);
bootstrapGameSdk('knife-hit-2pg');
