import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { AwakeAudio } from './audio.js';

const game = new Game();
const audio = new AwakeAudio();
const STORAGE_SLOT = 'stay-awake-dash.v2';
const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'title-screen', 'sound', 'pause', 'previous', 'following', 'stage-number', 'stage-name', 'play',
  'hud', 'score', 'progress', 'run-stage', 'energy', 'energy-value', 'cue', 'cue-word', 'cue-time',
  'announcement', 'actions', 'left', 'right', 'overlay', 'overlay-stage', 'overlay-title',
  'overlay-description', 'results', 'final-score', 'best-score', 'continue', 'retry', 'stages'
].map(id => [id, byId(id)]));

function loadProfile() {
  try {
    const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    if (saved && typeof saved === 'object') {
      return {
        muted: saved.muted === true,
        best: STAGES.map((_, i) => {
          const score = saved.best?.[i];
          return Number.isSafeInteger(score) && score > 0 ? score : 0;
        })
      };
    }
  } catch {
    // Embedded previews may disable storage.
  }
  return { muted: false, best: STAGES.map(() => 0) };
}

const profile = loadProfile();
const number = new Intl.NumberFormat('en-US');
const phaseName = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let renderer;
let previousPhase;
let previousView = '';
let primaryAction = 'resume';

function saveProfile() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(profile));
  } catch {
    // The run remains playable without persistent storage.
  }
}

function showSound() {
  audio.mute(profile.muted);
  ui.sound.setAttribute('aria-pressed', String(profile.muted));
  ui.sound.setAttribute('aria-label', profile.muted ? 'Unmute sound' : 'Mute sound');
}

function stageText() {
  return `STAGE ${String(game.level + 1).padStart(2, '0')}`;
}

function renderScreen() {
  const { phase, level } = game;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  const result = phase === 'victory' || phase === 'gameover';
  ui['title-screen'].hidden = !title;
  ui.hud.hidden = title;
  ui.actions.hidden = !playing;
  ui.pause.hidden = !playing;
  ui.overlay.hidden = title || playing;
  ui.results.hidden = !result;

  ui['stage-number'].textContent = `${stageText()} / ${STAGES.length}`;
  ui['stage-name'].textContent = game.stage.name;
  ui.previous.disabled = level === 0;
  ui.following.disabled = level === STAGES.length - 1;
  ui['run-stage'].textContent = `${stageText()} · DODGES`;

  if (paused || result) {
    const victory = phase === 'victory';
    ui['overlay-stage'].textContent = `${stageText()} · ${game.stage.name}`;
    if (paused) {
      ui['overlay-title'].textContent = 'Paused';
      ui['overlay-description'].textContent = 'Your next cue will wait.';
      primaryAction = 'resume';
    } else {
      ui['overlay-title'].textContent = victory ? 'Stage clear!' : 'Out of steam!';
      ui['overlay-description'].textContent = !victory && game.energy === 0
        ? 'The sleepy waves got you.'
        : `${game.hits} of ${game.stage.pattern.length} waves dodged. ${victory ? `Best streak ×${game.bestStreak}.` : `You need ${game.stage.target} to clear this stage.`}`;
      ui['final-score'].textContent = number.format(game.score);
      ui['best-score'].textContent = number.format(profile.best[level]);
      primaryAction = victory && level < STAGES.length - 1 ? 'next_level' : 'restart';
    }
    ui.continue.textContent = { resume: 'RESUME', next_level: 'NEXT STAGE', restart: 'PLAY AGAIN' }[primaryAction];
    ui.retry.hidden = primaryAction === 'restart';
  }

  if (previousPhase !== undefined && previousPhase !== phase) {
    if (paused || result) ui.continue.focus({ preventScroll: true });
    else if (title) ui.play.focus({ preventScroll: true });
    else if (playing) ui.pause.focus({ preventScroll: true });
  }
  previousPhase = phase;
}

function updateHud() {
  const cue = game.phase === 'playing' ? game.cue : null;
  const view = `${game.phase}/${game.level}/${game.score}/${game.energy}/${game.hits}/${cue?.side}/${cue?.taps}/${cue?.done}`;
  if (view !== previousView) {
    previousView = view;
    ui.score.textContent = number.format(game.score);
    ui.progress.textContent = `${game.hits} / ${game.stage.pattern.length}`;
    ui.energy.value = game.energy;
    ui['energy-value'].textContent = `${game.energy}%`;
    ui.cue.hidden = !cue;
    for (const side of ['left', 'right']) ui[side].classList.toggle('is-cued', cue?.side === side);
    if (cue) {
      ui.cue.dataset.side = cue.side;
      ui['cue-word'].textContent = cue.taps === 1
        ? cue.side.toUpperCase()
        : `${cue.side.toUpperCase()} ${cue.done ? '×1' : '×2'}`;
    }
  }
  if (cue) ui['cue-time'].style.transform = `scaleX(${Math.max(0, cue.left / cue.duration)})`;
}

function sync() {
  for (const event of game.drain()) {
    audio.play(event);
    renderer?.event(event);
    if (event.type === 'cue') {
      ui.announcement.textContent = `${event.side}, ${event.taps === 2 ? 'tap twice' : 'tap once'}`;
    } else if (event.type === 'hit') {
      ui.announcement.textContent = `Dodged. ${event.points} points.`;
    } else if (event.type === 'wrong' || event.type === 'miss') {
      ui.announcement.textContent = event.type === 'wrong' ? 'Wrong side' : 'Missed';
    }
    if ((event.type === 'win' || event.type === 'loss') && game.score > profile.best[game.level]) {
      profile.best[game.level] = game.score;
      saveProfile();
    }
  }
  if (previousPhase !== game.phase) renderScreen();
  updateHud();
}

function sendAction(action) {
  const accepted = game.act(action);
  if (accepted) sync();
  return accepted;
}

window.__omGame = {
  getState() {
    const phase = phaseName[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.x, z: game.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, tick: game.tick, energy: game.energy,
      streak: game.streak, bestStreak: game.bestStreak, hits: game.hits,
      misses: game.misses, waves: game.shown, target: game.stage.target
    };
  },
  sendAction,
  runSelfTests
};

renderer = new Renderer(byId('scene'));

function perform(action) {
  audio.unlock();
  sendAction(action);
}

function changeStage(direction) {
  if (!game.select(game.level + direction)) return;
  renderScreen();
  updateHud();
  ui.announcement.textContent = `${stageText()}, ${game.stage.name}`;
}

ui.sound.addEventListener('click', () => {
  profile.muted = !profile.muted;
  showSound();
  audio.unlock();
  saveProfile();
});
ui.previous.addEventListener('click', () => changeStage(-1));
ui.following.addEventListener('click', () => changeStage(1));
ui.play.addEventListener('click', () => perform('start'));
ui.pause.addEventListener('click', () => perform('pause'));
ui.continue.addEventListener('click', () => perform(primaryAction));
ui.retry.addEventListener('click', () => perform('restart'));
ui.stages.addEventListener('click', () => perform('title'));

for (const side of ['left', 'right']) {
  ui[side].addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    perform(side);
  });
  ui[side].addEventListener('click', event => {
    if (event.detail === 0) perform(side);
  });
}

const shortcuts = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };
window.addEventListener('keydown', event => {
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  const side = shortcuts[event.code];
  if (side && game.phase === 'playing') {
    event.preventDefault();
    if (!event.repeat) perform(side);
  } else if (!event.repeat && (event.code === 'Escape' || event.code === 'KeyP')) {
    if (game.phase === 'playing' || game.phase === 'paused') {
      event.preventDefault();
      perform(game.phase === 'playing' ? 'pause' : 'resume');
    }
  }
});

let lastFrame;
function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min((now - lastFrame) / 1000, FIELD.maxFrame);
  lastFrame = now;
  game.step(dt);
  sync();
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange', () => {
  lastFrame = undefined;
  if (document.hidden) sendAction('pause');
});

showSound();
sync();
renderer.draw(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('stay-awake-dash');
