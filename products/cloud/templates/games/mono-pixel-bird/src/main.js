import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FLIGHT, STAGES } from './config.js';
import { createGame, runSelfTests } from './game.js';
import { createRenderer } from './renderer.js';
import { createArcadeAudio } from './audio.js';

const STORAGE_SLOT = 'mono-pixel-bird.progress.v2';
const PLAYER = 'player-1';
const PHASE = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const ui = Object.fromEntries([
  'field', 'stage-readout', 'best', 'flight-hud', 'score', 'goal', 'combo', 'overlay', 'eyebrow',
  'title', 'message', 'stage-picker', 'stages', 'primary', 'action-label', 'secondary',
  'sound', 'pause', 'hint', 'announcement',
].map((id) => [id, document.getElementById(id)]));
const progress = ui['flight-hud'].querySelector('.progress');
const audio = createArcadeAudio();
let renderer;
let accumulator = 0;
let previousFrame;
let primaryAction = 'start';
let muted = false;
const best = Array(STAGES.length).fill(0);

try {
  const save = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  STAGES.forEach((stage, index) => {
    const score = save?.best?.[index];
    if (Number.isInteger(score) && score > 0) best[index] = Math.min(score, stage.centers.length);
  });
  muted = save?.muted === true;
} catch {
  // Flight still works with unavailable or corrupt storage.
}

const game = createGame((event, x, y, combo) => {
  renderer?.event(event, x, y, combo);
  audio.play(event, combo);
  if (event === 'point' || event === 'perfect') {
    const { level, score } = game.run;
    if (score > best[level]) {
      best[level] = score;
      saveProgress();
    }
    updateHud();
  }
});

window.__omGame = {
  getState() {
    const { phase, bird } = game.run;
    return {
      selfId: PLAYER,
      players: { [PLAYER]: { connected: true, x: bird.x, z: bird.y } },
      phase: PHASE[phase],
      result: phase === 'victory' || phase === 'gameover' ? PHASE[phase] : null,
    };
  },
  getStats() {
    const { tick, score, combo, bestCombo, level, stage } = game.run;
    return { tick, score, combo, bestCombo, level: level + 1, goal: stage.centers.length, best: best[level] };
  },
  sendAction,
  runSelfTests,
};

function saveProgress() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ best, muted }));
  } catch {
    // Keep the session scores in memory.
  }
}

const pad = (number) => String(number).padStart(2, '0');

function updateHud() {
  const { level, score, stage, combo } = game.run;
  const goal = stage.centers.length;
  ui['stage-readout'].textContent = `STAGE ${pad(level + 1)}`;
  ui.best.textContent = `BEST ${pad(best[level])}`;
  ui.score.textContent = pad(score);
  ui.goal.textContent = `/ ${pad(goal)}`;
  ui.combo.textContent = combo > 1 ? `PERFECT ×${combo}` : '';
  progress.firstElementChild.style.transform = `scaleX(${score / goal})`;
  progress.setAttribute('aria-valuemax', goal);
  progress.setAttribute('aria-valuenow', score);
}

function setSound() {
  audio.setMuted(muted);
  const label = muted ? 'Unmute sound' : 'Mute sound';
  ui.sound.setAttribute('aria-label', label);
  ui.sound.setAttribute('aria-pressed', String(muted));
  ui.sound.title = label;
}

function refreshPhase(moveFocus) {
  const { phase, level, stage, score, bestCombo } = game.run;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  const won = phase === 'victory';
  const complete = won && level === STAGES.length - 1;
  ui.overlay.hidden = playing;
  ui['flight-hud'].hidden = title;
  ui['stage-picker'].hidden = !title;
  ui.pause.hidden = !playing;
  ui.secondary.hidden = title;
  ui.stages.value = String(level);
  ui.hint.textContent = playing || title ? 'TAP OR SPACE TO FLAP' : '';
  if (!playing) {
    const heading = title ? 'Mono Pixel Bird' : paused ? 'Paused' : complete ? 'Circuit clear' : won ? 'Stage clear' : 'Flight over';
    ui.eyebrow.lastChild.textContent = title ? ' MONOCHROME ARCADE' : ` STAGE ${pad(level + 1)} / ${stage.name.toUpperCase()}`;
    if (title) {
      delete ui.overlay.dataset.phase;
      ui.title.replaceChildren(...['MONO', 'PIXEL BIRD'].map((word) => {
        const line = document.createElement('span');
        line.textContent = word;
        return line;
      }));
    } else {
      ui.overlay.dataset.phase = phase;
      ui.title.textContent = heading;
    }
    ui.message.textContent = title ? 'Catch the rhythm. Clear the gates.'
      : paused ? 'Your flight is on hold.'
      : `${score} of ${stage.centers.length} gates cleared${bestCombo > 1 ? ` · Best combo ×${bestCombo}` : ''}`;
    primaryAction = title ? 'start' : paused ? 'resume' : complete ? 'menu' : won ? 'next_level' : 'restart';
    ui['action-label'].textContent = title ? 'PLAY' : paused ? 'RESUME' : complete ? 'CHOOSE STAGE' : won ? 'NEXT STAGE' : 'TRY AGAIN';
    ui.secondary.textContent = complete ? 'REPLAY FINAL STAGE' : 'CHOOSE STAGE';
    ui.announcement.textContent = title ? '' : `${heading}. ${ui.message.textContent}`;
  } else {
    ui.announcement.textContent = `Stage ${level + 1}, ${stage.name}.`;
  }
  updateHud();
  if (moveFocus) (playing ? ui.field : ui.primary).focus({ preventScroll: true });
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  const type = input?.type ?? input?.action;
  if (type === 'select_stage') {
    const level = input.level - 1;
    if (game.run.phase !== 'title' || !Number.isInteger(level) || !STAGES[level]) return false;
    game.select(level);
    refreshPhase(false);
    return true;
  }
  const move = type === 'primary' || type === 'tap' || type === 'jump' ? 'flap' : type;
  if (['start', 'restart', 'resume', 'next_level', 'flap'].includes(move)) audio.unlock();
  if (!game.action(move)) return false;
  if (move !== 'flap') {
    accumulator = 0;
    previousFrame = undefined;
    refreshPhase(true);
  }
  return true;
}

renderer = createRenderer(ui.field);
ui.field.tabIndex = -1;
STAGES.forEach((stage, index) => {
  ui.stages.add(new Option(`${pad(index + 1)} / ${stage.name}`, String(index)));
});
setSound();
refreshPhase(false);

ui.stages.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(ui.stages.value) + 1 }));
ui.primary.addEventListener('click', () => sendAction(primaryAction));
ui.secondary.addEventListener('click', () => sendAction(primaryAction === 'menu' ? 'restart' : 'menu'));
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.sound.addEventListener('click', () => {
  muted = !muted;
  setSound();
  if (!muted) audio.unlock();
  saveProgress();
});
ui.field.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !event.isPrimary || game.run.phase !== 'playing') return;
  event.preventDefault();
  ui.field.focus({ preventScroll: true });
  sendAction('flap');
});
window.addEventListener('keydown', (event) => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
  const { phase } = game.run;
  if (event.code === 'Escape' || event.code === 'KeyP') {
    if (sendAction(phase === 'playing' ? 'pause' : 'resume')) event.preventDefault();
    return;
  }
  if (!['Space', 'ArrowUp', 'KeyW'].includes(event.code) || phase !== 'playing') return;
  if (event.target.closest?.('select, button') && event.code === 'Space') return;
  event.preventDefault();
  sendAction('flap');
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

function frame(now) {
  const dt = previousFrame === undefined ? 0 : Math.min(FLIGHT.maxFrame, (now - previousFrame) / 1000);
  previousFrame = now;
  if (game.run.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= FLIGHT.step && game.run.phase === 'playing') {
      game.update(FLIGHT.step);
      accumulator -= FLIGHT.step;
    }
    if (game.run.phase !== 'playing') refreshPhase(true);
  }
  renderer.draw(game.run, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('mono-pixel-bird');
