import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, MODES, RULES, VIEW } from './config.js';
import { action, advance, createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const element = id => document.getElementById(id);
const root = element('game');
const canvas = element('world');
const hud = element('hud');
const titlePanel = element('title-panel');
const region = element('region');
const stagePicker = element('stage');
const modePicker = element('mode');
const playButton = element('play');
const pauseButton = element('pause');
const soundButton = element('sound');
const score = element('score');
const stageLabel = element('stage-label');
const progress = element('progress');
const hearts = element('hearts');
const combo = element('combo');
const controls = element('controls');
const modal = element('modal');
const modalKicker = element('modal-kicker');
const modalTitle = element('modal-title');
const summary = element('summary');
const continueButton = element('continue');
const retryButton = element('retry');
const stagesButton = element('stages');
const renderer = createRenderer(canvas);
const audio = createAudio();
const touchLayout = matchMedia('(any-pointer: coarse), (orientation: portrait)');
const phases = { title: 'ready', victory: 'win', gameover: 'loss' };
const format = new Intl.NumberFormat('en');
let game = createGame();
let muted = false;
let frameBefore = 0;
let accumulator = 0;
let visiblePhase = '';
let visibleScore = -1;
let visibleHearts = '';
let visibleProgress = -1;
let visibleCombo = -1;
let nextAction = '';

window.__omGame = {
  getState() {
    const phase = phases[game.phase] || game.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.x, z: VIEW.ground - game.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.levelIndex + 1, tick: game.tick, time: game.time,
      coins: game.collected - game.relics, relics: game.relics, meters: game.meters,
      hearts: game.hearts, combo: game.combo, bestCombo: game.bestCombo,
      progress: Math.min(1, game.x / game.finish),
    };
  },
  sendAction,
  runSelfTests,
};

function openStage(index, mode, phase) {
  game = createGame(index, mode, phase);
  stagePicker.value = String(index);
  modePicker.value = mode;
  stageLabel.textContent = `Stage ${index + 1} / ${LEVELS.length}`;
  region.textContent = game.level.zone;
  visiblePhase = '';
  accumulator = 0;
  renderer.reset();
  sync();
}

function sendAction(input) {
  const type = typeof input === 'string' ? input : input?.type;
  switch (type) {
    case 'start':
    case 'restart': {
      const index = Number.isInteger(input?.level) && LEVELS[input.level - 1] ? input.level - 1 : game.levelIndex;
      const mode = Object.hasOwn(MODES, input?.mode) ? input.mode : game.mode;
      audio.begin();
      openStage(index, mode, 'playing');
      canvas.focus({ preventScroll: true });
      return true;
    }
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      accumulator = 0;
      sync();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      audio.unlock();
      game.phase = 'playing';
      accumulator = 0;
      sync();
      canvas.focus({ preventScroll: true });
      return true;
    case 'next_level':
      if (game.phase !== 'victory') return false;
      if (game.levelIndex === LEVELS.length - 1) return sendAction('stages');
      return sendAction({ type: 'start', level: game.levelIndex + 2 });
    case 'stages':
      openStage(game.levelIndex, game.mode, 'title');
      playButton.focus({ preventScroll: true });
      return true;
    case 'jump':
    case 'slide':
      if (!action(game, type)) return false;
      audio.unlock();
      return true;
    default:
      return false;
  }
}

function syncPhase(phase) {
  root.dataset.phase = phase;
  titlePanel.hidden = phase !== 'ready';
  hud.hidden = phase === 'ready';
  pauseButton.hidden = phase !== 'playing';
  const showResult = phase === 'paused' || phase === 'win' || phase === 'loss';
  modal.hidden = !showResult;
  hud.inert = showResult;
  element('sound').inert = showResult;
  if (!showResult) return;

  modalKicker.textContent = `Stage ${game.levelIndex + 1} · ${game.level.name}`;
  const final = game.levelIndex === LEVELS.length - 1;
  modalTitle.textContent = phase === 'paused' ? 'Run paused' :
    phase === 'win' ? (final ? 'Jungle conquered' : 'Stage cleared') : 'Run over';
  const relicText = game.relics === 1 ? 'Relic recovered' : 'Relic undiscovered';
  summary.textContent = phase === 'paused' ? `${game.meters} m covered` :
    `${format.format(game.score)} points · ${game.collected - game.relics} coins · ${relicText}`;
  nextAction = phase === 'paused' ? 'resume' : phase === 'win' ? 'next_level' : 'restart';
  continueButton.textContent = phase === 'paused' ? 'Resume' : phase === 'win' ? (final ? 'Stage select' : 'Next stage') : 'Try again';
  retryButton.hidden = phase === 'loss';
  stagesButton.hidden = phase === 'win' && final;
  continueButton.focus({ preventScroll: true });
}

function sync() {
  const phase = phases[game.phase] || game.phase;
  if (phase !== visiblePhase) {
    visiblePhase = phase;
    syncPhase(phase);
  }
  controls.hidden = phase !== 'playing' || !touchLayout.matches;
  if (phase === 'ready') return;
  if (game.score !== visibleScore) {
    visibleScore = game.score;
    score.value = format.format(game.score);
  }
  const total = MODES[game.mode].hearts;
  const health = `${game.hearts}/${total}`;
  if (health !== visibleHearts) {
    visibleHearts = health;
    hearts.setAttribute('aria-label', `${game.hearts} of ${total} hearts`);
    hearts.replaceChildren(...Array.from({ length: total }, (_, i) => {
      const pip = document.createElement('span');
      pip.className = i < game.hearts ? 'heart' : 'heart spent';
      return pip;
    }));
  }
  const percent = Math.floor(Math.min(1, game.x / game.finish) * 100);
  if (percent !== visibleProgress) {
    visibleProgress = percent;
    progress.value = percent;
  }
  if (game.combo !== visibleCombo) {
    visibleCombo = game.combo;
    combo.hidden = game.combo < 2;
    combo.textContent = `${game.combo} chain`;
  }
}

function frame(timestamp) {
  const elapsed = frameBefore ? Math.min(.05, Math.max(0, (timestamp - frameBefore) / 1000)) : 0;
  frameBefore = timestamp;
  if (game.phase === 'playing') {
    accumulator += elapsed;
    while (accumulator >= RULES.step && game.phase === 'playing') {
      advance(game, RULES.step);
      accumulator -= RULES.step;
    }
    for (const event of game.events.splice(0)) {
      renderer.effect(event);
      audio.play(event.type, event.combo);
    }
    sync();
  }
  audio.update(game.phase === 'playing', game.level.speed);
  renderer.draw(game, timestamp / 1000);
  requestAnimationFrame(frame);
}

function bindMove(id) {
  const button = element(id);
  button.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    sendAction(id);
  });
  button.addEventListener('click', event => {
    if (event.detail === 0) sendAction(id);
  });
}

stagePicker.replaceChildren(...LEVELS.map((level, index) =>
  new Option(`${String(index + 1).padStart(2, '0')} · ${level.name}`, index)));
modePicker.replaceChildren(...Object.entries(MODES).map(([mode, info]) => new Option(info.name, mode)));
stagePicker.addEventListener('change', () => openStage(Number(stagePicker.value), game.mode, 'title'));
modePicker.addEventListener('change', () => openStage(game.levelIndex, modePicker.value, 'title'));
playButton.addEventListener('click', () => sendAction('start'));
pauseButton.addEventListener('click', () => sendAction('pause'));
continueButton.addEventListener('click', () => sendAction(nextAction));
retryButton.addEventListener('click', () => sendAction('restart'));
stagesButton.addEventListener('click', () => sendAction('stages'));
soundButton.addEventListener('click', () => {
  muted = !muted;
  const label = muted ? 'Unmute audio' : 'Mute audio';
  soundButton.setAttribute('aria-pressed', String(muted));
  soundButton.setAttribute('aria-label', label);
  soundButton.title = label;
  audio.setMuted(muted);
  if (!muted) audio.unlock();
});
bindMove('jump');
bindMove('slide');
canvas.addEventListener('pointerdown', event => {
  if (event.isPrimary && event.button === 0 && sendAction('jump')) event.preventDefault();
});

document.addEventListener('keydown', event => {
  if (event.code === 'Tab' && !modal.hidden) {
    const buttons = [...modal.querySelectorAll('button:not([hidden])')];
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
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (sendAction(game.phase === 'paused' ? 'resume' : 'pause')) event.preventDefault();
    return;
  }
  if (game.phase !== 'playing') return;
  if (event.code === 'Space' && event.target.closest?.('button')) return;
  const keys = { Space: 'jump', ArrowUp: 'jump', KeyW: 'jump', ArrowDown: 'slide', KeyS: 'slide' };
  if (keys[event.code]) {
    event.preventDefault();
    sendAction(keys[event.code]);
  }
});

document.addEventListener('visibilitychange', () => {
  frameBefore = 0;
  if (document.hidden) sendAction('pause');
});
touchLayout.addEventListener('change', sync);
openStage(0, 'trail', 'title');
requestAnimationFrame(frame);
bootstrapGameSdk('tribal-jungle-run');
