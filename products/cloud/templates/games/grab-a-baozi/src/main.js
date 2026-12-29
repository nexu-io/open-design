import { bootstrapGameSdk } from './sdk.js';
import { BOARD, LEVELS } from './config.js';
import { createAudio } from './audio.js';
import { createGame, orbitPoint, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';

const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const target = orbitPoint(BOARD.catchAngle);
let onEvent = () => {};
const game = createGame(event => onEvent(event));

window.__omGame = {
  getState() {
    const phase = phaseNames[game.state.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: target.x, z: target.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const { score, level, tick, remaining, catches, streak, bestStreak, misses, perfects } = game.state;
    return { score, level: level + 1, tick, remaining, catches, streak, bestStreak, misses, perfects };
  },
  sendAction: action,
  runSelfTests,
};

const byId = id => document.getElementById(id);
const canvas = byId('playfield');
const renderer = createRenderer(canvas);
const audio = createAudio();
const title = byId('title');
const selector = byId('stage');
const overlay = byId('overlay');
const hud = byId('hud');
const controls = byId('controls');
const utility = document.querySelector('.utility');
const play = byId('play');
const grab = byId('grab');
const pause = byId('pause');
const sound = byId('sound');
const advance = byId('continue');
const retry = byId('retry');
const stages = byId('stages');
const roundName = byId('round-name');
const score = byId('score');
const time = byId('time');
const buns = byId('buns');
const timer = byId('timer-fill');
const combo = byId('combo');
const hint = byId('hint');
const resultStage = byId('result-stage');
const resultTitle = byId('result-title');
const resultSummary = byId('result-summary');
let muted = false;
let uiState = null;
let previous = null;
let resultDelay = 0;

for (const [index, stage] of LEVELS.entries()) {
  const label = String(index + 1).padStart(2, '0') + ' · ' + stage.name;
  selector.add(new Option(label, index));
}

onEvent = event => {
  renderer.effect(event);
  audio.play(event);
  if (event.type === 'victory' || event.type === 'gameover') resultDelay = 0.48;
};

function action(input) {
  const handled = game.action(input);
  if (handled) sync();
  return handled;
}

function setText(element, value) {
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function sync() {
  const state = game.state;
  const { phase, level, stage } = state;
  const ready = phase === 'title';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  const won = phase === 'victory';
  const last = level === LEVELS.length - 1;
  const modal = paused || (!ready && !playing && resultDelay <= 0);
  const layout = [phase, level, modal].join('/');
  if (layout !== uiState) {
    const previousLayout = uiState;
    uiState = layout;
    title.hidden = !ready;
    hud.hidden = ready;
    controls.hidden = !playing;
    pause.hidden = !playing;
    overlay.hidden = !modal;
    overlay.setAttribute('role', modal ? 'dialog' : 'region');
    overlay.setAttribute('aria-modal', String(modal));
    utility.inert = modal;
    utility.setAttribute('aria-hidden', String(modal));
    if (ready) {
      selector.value = level;
      if (previousLayout && !previousLayout.startsWith('title/')) play.focus({ preventScroll: true });
    }
    if (playing && previousLayout && !previousLayout.startsWith('playing/')) grab.focus({ preventScroll: true });

    const stageLabel = 'Stage ' + String(level + 1).padStart(2, '0') + ' · ' + stage.name;
    roundName.textContent = stageLabel;
    hint.textContent = level >= 4 ? 'Catch buns in the ring. Skip the chili!' : 'Tap as a baozi crosses the ring';
    if (modal) {
      resultStage.textContent = stageLabel;
      resultTitle.textContent = paused ? 'On a break' : won ? last ? 'Master of Steam!' : 'Order up!' : 'Time’s up';
      resultSummary.textContent = paused
        ? 'Your steamer is waiting.'
        : state.catches + ' / ' + stage.goal + ' buns · ' + state.score.toLocaleString() + ' points'
          + (state.bestStreak > 1 ? ' · Best streak ×' + state.bestStreak : '');
      advance.hidden = !paused && (!won || last);
      advance.textContent = paused ? 'Resume' : 'Next stage';
      (advance.hidden ? retry : advance).focus({ preventScroll: true });
    }
  }

  if (ready) return;
  setText(score, state.score.toLocaleString());
  setText(time, Math.ceil(state.remaining) + 's');
  setText(buns, state.catches + '/' + stage.goal);
  setText(combo, state.streak > 1 ? 'Streak ×' + state.streak : '');
  hud.dataset.low = String(state.remaining <= 5);
  timer.style.transform = 'scaleX(' + state.remaining / stage.time + ')';
}

function useAction(input) {
  audio.unlock();
  return action(input);
}

selector.addEventListener('change', () => action({ type: 'select', level: Number(selector.value) }));
play.addEventListener('click', () => useAction('start'));
grab.addEventListener('click', () => useAction('grab'));
pause.addEventListener('click', () => action('pause'));
retry.addEventListener('click', () => useAction('restart'));
stages.addEventListener('click', () => action('title'));
advance.addEventListener('click', () => useAction(game.state.phase === 'paused' ? 'resume' : 'next_level'));
sound.addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  if (!muted) audio.unlock();
  sound.setAttribute('aria-pressed', String(muted));
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  sound.title = muted ? 'Unmute sound' : 'Mute sound';
});

canvas.addEventListener('pointerdown', event => {
  if (event.isPrimary && event.button === 0 && useAction('grab')) event.preventDefault();
});

window.addEventListener('keydown', event => {
  if (event.code === 'Tab' && !overlay.hidden) {
    const buttons = [advance, retry, stages].filter(button => !button.hidden);
    const first = buttons[0];
    const last = buttons.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
    return;
  }
  if (event.repeat) {
    if (game.state.phase === 'playing' && (event.code === 'Space' || event.code === 'Enter')) event.preventDefault();
    return;
  }
  if (event.code === 'Escape') {
    if (action(game.state.phase === 'paused' ? 'resume' : 'pause')) event.preventDefault();
    return;
  }
  if (event.code !== 'Space' && event.code !== 'Enter') return;
  if (event.target instanceof Element && event.target.closest('button, select')) return;
  if (useAction(game.state.phase === 'title' ? 'start' : 'grab')) event.preventDefault();
});

document.addEventListener('visibilitychange', () => {
  previous = null;
  if (document.hidden) action('pause');
});
window.addEventListener('resize', renderer.resize);
new ResizeObserver(renderer.resize).observe(canvas);

function frame(now) {
  const dt = previous === null ? 0 : Math.min(Math.max((now - previous) / 1000, 0), 0.05);
  previous = now;
  resultDelay = Math.max(0, resultDelay - dt);
  game.step(dt);
  renderer.draw(game.state, dt);
  sync();
  requestAnimationFrame(frame);
}

sync();
renderer.draw(game.state, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('grab-a-baozi');
