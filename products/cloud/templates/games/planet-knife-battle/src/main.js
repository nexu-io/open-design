import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, PHYSICS, formatStage } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { DaggerAudio } from './audio.js';

const STORAGE_SLOT = 'planet-knife-battle.records.v2';
const shell = document.querySelector('#game');
const field = document.querySelector('#field');
const ui = Object.fromEntries(Array.from(shell.querySelectorAll('[id]'), (item) => [item.id, item]));
const previous = shell.querySelector('[data-action="previous_stage"]');
const following = shell.querySelector('[data-action="following_stage"]');
const numbers = new Intl.NumberFormat('en');

function readRecords() {
  try {
    const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    return {
      best: Number.isSafeInteger(saved?.best) && saved.best > 0 ? saved.best : 0,
      collection: Array.isArray(saved?.collection) ? saved.collection.filter((stage) =>
        Number.isInteger(stage) && stage >= 0 && stage < LEVELS.length) : [],
      sound: saved?.sound !== false,
    };
  } catch {
    return {};
  }
}

const saved = readRecords();
const game = new Game(saved);
const audio = new DaggerAudio();
audio.enabled = saved.sound !== false;
let renderer;
let accumulator = 0;
let lastFrame = null;
let showResultAt = 0;
let focusAfterOutcome = false;
const phaseNames = { title: 'ready', victory: 'win', gameover: 'loss' };

function saveRecords() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({
      best: game.best, collection: [...game.collection], sound: audio.enabled,
    }));
  } catch {
    // Records remain available for the current session when storage is unavailable.
  }
}

function updateSound() {
  const label = audio.enabled ? 'Sound on' : 'Sound off';
  ui.sound.setAttribute('aria-label', label);
  ui.sound.setAttribute('aria-pressed', String(audio.enabled));
  ui['sound-label'].textContent = label;
}

function updateUI(now = performance.now()) {
  const { phase, stage, level, score, remaining } = game;
  const title = phase === 'title';
  const paused = phase === 'paused';
  const won = phase === 'victory';
  const lost = phase === 'gameover';
  const showResult = paused || ((won || lost) && now >= showResultAt);
  const stageNumber = 'STAGE ' + formatStage(stage) + ' / ' + LEVELS.length;
  const last = stage === LEVELS.length - 1;

  ui.intro.hidden = !title;
  ui.hud.hidden = title;
  ui.hud.inert = phase !== 'playing';
  ui.outcome.hidden = !showResult;
  ui.pause.hidden = phase !== 'playing';
  ui.sound.hidden = showResult;

  if (title) {
    ui['stage-count'].textContent = stageNumber;
    ui['stage-name'].textContent = level.name;
    const recovered = game.collection.has(stage);
    ui['stage-reward'].textContent = level.dagger + (recovered ? ' · Recovered' : ' · Dagger reward');
    ui['stage-reward'].classList.toggle('recovered', recovered);
    ui['record-best'].textContent = numbers.format(game.best);
    ui['record-daggers'].textContent = game.collection.size + ' / ' + LEVELS.length;
    previous.disabled = stage === 0;
    following.disabled = last;
  } else {
    ui['hud-stage'].textContent = stageNumber;
    ui['hud-name'].textContent = level.name;
    ui['hud-score'].textContent = numbers.format(score);
    ui['ammo-label'].textContent = remaining + (remaining === 1 ? ' KNIFE LEFT' : ' KNIVES LEFT');
    const pips = ui['ammo-pips'];
    if (pips.childElementCount !== level.throws) {
      pips.replaceChildren(...Array.from({ length: level.throws }, () => document.createElement('i')));
    }
    Array.from(pips.children).forEach((pip, index) => pip.classList.toggle('spent', index >= remaining));
  }

  if (showResult) {
    const summary = paused ? ['IN ORBIT', 'PAUSED', 'Your throw can wait.', 'RESUME', 'resume'] :
      won ? [last ? 'FINAL PLANET CLEARED' : 'CORE SHATTERED', last ? 'ZENITH CLEARED' : 'STAGE CLEAR',
        level.dagger + ' recovered · ' + numbers.format(score) + ' points', last ? 'PLAY AGAIN' : 'NEXT STAGE', last ? 'title' : 'next_level'] :
        ['BLADE COLLISION', 'CLASH!', numbers.format(score) + ' points · Aim for an open gap', 'RETRY STAGE', 'restart'];
    const [tag, titleText, detail, label, action] = summary;
    ui['outcome-tag'].textContent = tag;
    ui['outcome-title'].textContent = titleText;
    ui['outcome-detail'].textContent = detail;
    ui['outcome-primary'].textContent = label;
    ui['outcome-primary'].dataset.action = action;
    ui.outcome.querySelector('.secondary').hidden = won && last;
    if (focusAfterOutcome) {
      focusAfterOutcome = false;
      ui['outcome-primary'].focus({ preventScroll: true });
    }
  }
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data) return false;
  let type = data.type ?? data.action;
  let stage = Number.isInteger(data.level) ? data.level - 1 : game.stage;
  if (type === 'previous_stage' || type === 'following_stage') {
    stage = game.stage + (type === 'previous_stage' ? -1 : 1);
    type = 'select_level';
  }
  if (type === 'select_stage') type = 'select_level';
  if (type === 'menu') type = 'title';
  if (['throw', 'tap', 'primary', 'fire', 'shoot'].includes(type)) type = 'launch';
  if (['sound', 'mute', 'toggle_mute'].includes(type)) {
    audio.enabled = typeof data.value === 'boolean' && type !== 'sound' ? !data.value : !audio.enabled;
    if (audio.enabled && navigator.userActivation?.isActive) audio.unlock();
    saveRecords();
    updateSound();
    return true;
  }

  if (!game.action(type, stage)) return false;
  if (navigator.userActivation?.isActive && ['start', 'restart', 'resume', 'next_level', 'launch'].includes(type)) {
    audio.unlock();
  }
  if (type === 'launch') return true;
  accumulator = 0;
  showResultAt = 0;
  focusAfterOutcome = type === 'pause';
  if (['start', 'restart', 'next_level', 'title', 'select_level'].includes(type)) renderer?.clearEffects();
  if (['start', 'restart', 'next_level'].includes(type)) audio.play({ type: 'start' });
  updateUI();
  if (game.phase === 'playing') field.focus({ preventScroll: true });
  if (type === 'title') ui.play.focus({ preventScroll: true });
  return true;
}

window.__omGame = Object.freeze({
  getState() {
    const phase = phaseNames[game.phase] ?? game.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats: () => ({
    score: game.score, level: game.stage + 1, tick: game.tick,
    hits: game.hits, remaining: game.remaining, combo: game.combo,
    daggers: game.collection.size, best: game.best,
  }),
  sendAction,
  runSelfTests,
});

renderer = new Renderer(field);
field.tabIndex = -1;
updateSound();
updateUI();

field.addEventListener('pointerdown', (event) => {
  if (event.isPrimary && event.button === 0) {
    event.preventDefault();
    sendAction('launch');
  }
});
shell.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (button) {
    sendAction(button.dataset.action);
    if (button.disabled && !ui.intro.hidden) ui.play.focus({ preventScroll: true });
  }
});

document.addEventListener('keydown', (event) => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === 'Space' && game.phase === 'playing' && !event.target.closest('button')) {
    event.preventDefault();
    sendAction('launch');
  } else if (event.code === 'Escape') {
    if (game.phase === 'playing' || game.phase === 'paused') {
      event.preventDefault();
      sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    }
  } else if (event.code === 'Tab' && !ui.outcome.hidden) {
    const buttons = Array.from(ui.outcome.querySelectorAll('button')).filter((button) => !button.hidden);
    const index = buttons.indexOf(document.activeElement);
    const delta = event.shiftKey ? -1 : 1;
    event.preventDefault();
    buttons[(index + delta + buttons.length) % buttons.length].focus();
  }
});

function suspend() {
  if (game.phase === 'playing') sendAction('pause');
  lastFrame = null;
}

document.addEventListener('visibilitychange', () => { if (document.hidden) suspend(); });
window.addEventListener('blur', suspend);
new ResizeObserver(() => renderer.resize()).observe(field);

function frame(now) {
  const dt = lastFrame === null ? 0 : Math.max(0, Math.min((now - lastFrame) / 1000, .05));
  lastFrame = now;
  if (game.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= PHYSICS.step && game.phase === 'playing') {
      game.step(PHYSICS.step);
      accumulator -= PHYSICS.step;
    }
  }

  if (game.events.length) {
    for (const event of game.events.splice(0)) {
      renderer.react(event, game);
      audio.play(event);
      if (event.type === 'hit' || event.type === 'break') saveRecords();
      if (event.type === 'break' || event.type === 'clash') {
        showResultAt = now + (event.type === 'break' ? 720 : 480);
        focusAfterOutcome = true;
      }
    }
    updateUI(now);
  }
  if (showResultAt && now >= showResultAt) {
    showResultAt = 0;
    updateUI(now);
  }

  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
bootstrapGameSdk('planet-knife-battle');
