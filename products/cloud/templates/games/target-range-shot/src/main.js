import { bootstrapGameSdk } from './sdk.js';
import { FIELD, LEVELS, stageLabel } from './config.js';
import { RangeGame, runSelfTests } from './game.js';
import { RangeRenderer } from './renderer.js';
import { RangeAudio } from './audio.js';

const game = new RangeGame();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.x, z: game.y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const { tick, score, level, ammo, shots, hits, perfect, streak, bestStreak, time } = game;
    return { tick, score, level: level + 1, goal: game.stage.goal, ammo, shots, hits, perfect, streak, bestStreak, time };
  },
  sendAction,
  runSelfTests,
};

const element = (id) => document.getElementById(id);
const canvas = element('board');
const renderer = new RangeRenderer(canvas, matchMedia('(prefers-reduced-motion: reduce)').matches);
const audio = new RangeAudio();
const ui = {
  range: element('range'), title: element('title-screen'), stage: element('stage'), play: element('play'),
  note: element('stage-note'), menuFooter: element('menu-footer'), hud: element('game-hud'),
  stageIndex: element('stage-index'), stageName: element('stage-name'), score: element('score'),
  goal: element('goal'), progress: element('progress'), ammo: element('ammo'), rounds: element('rounds'),
  streak: element('streak'), pause: element('pause'), overlay: element('overlay'), resultStage: element('result-stage'),
  resultTitle: element('result-title'), resultCopy: element('result-copy'), primary: element('result-main'),
  replay: element('replay'), stageList: element('stage-list'),
};
const soundButtons = [element('sound-menu'), element('sound-live')];
const directions = new Map([
  ['ArrowLeft', [-1, 0]], ['ArrowRight', [1, 0]], ['ArrowUp', [0, -1]], ['ArrowDown', [0, 1]],
]);
const held = new Set();
let showReticle = false;
let primaryAction = 'resume';
let titleTime = 0;
let lastFrame;

for (const [index, stage] of LEVELS.entries()) {
  ui.stage.add(new Option(`${stageLabel(index)}  /  ${stage.name}`, index));
}

function syncHud() {
  ui.score.textContent = game.score;
  ui.goal.textContent = game.stage.goal;
  ui.ammo.textContent = game.ammo;
  ui.streak.textContent = game.streak;
  ui.progress.style.transform = `scaleX(${Math.min(1, game.score / game.stage.goal)})`;
  Array.from(ui.rounds.children).forEach((round, index) => round.classList.toggle('spent', index >= game.ammo));
}

function syncPhase(focus = true) {
  const { phase, level, stage } = game;
  const title = phase === 'title';
  const playing = phase === 'playing';
  const modal = !title && !playing;
  ui.range.dataset.phase = phase;
  ui.title.hidden = ui.menuFooter.hidden = !title;
  ui.hud.hidden = title;
  ui.hud.inert = modal;
  ui.overlay.hidden = !modal;
  canvas.inert = !playing;
  ui.stage.value = String(level);
  ui.note.textContent = stage.note;
  ui.stageIndex.textContent = `STAGE ${stageLabel(level)}`;
  ui.stageName.textContent = stage.name;
  if (ui.rounds.children.length !== stage.ammo) {
    ui.rounds.replaceChildren(...Array.from({ length: stage.ammo }, () => document.createElement('i')));
  }
  syncHud();

  if (modal) {
    const paused = phase === 'paused';
    const won = phase === 'victory';
    const final = won && level === LEVELS.length - 1;
    ui.resultStage.textContent = `STAGE ${stageLabel(level)} / ${stage.name}`;
    ui.resultTitle.textContent = paused ? 'Range paused' : final ? 'Range cleared' : won ? 'Stage cleared' : 'Out of ammo';
    ui.resultCopy.textContent = paused ? 'Resume when you’re ready to take the next shot.'
      : `${game.score} / ${stage.goal} points · ${game.perfect} bullseyes · Best streak ${game.bestStreak}`;
    primaryAction = paused ? 'resume' : final ? 'title' : won ? 'next_level' : 'restart';
    ui.primary.textContent = paused ? 'Resume' : final ? 'Choose stage' : won ? 'Next stage' : 'Try again';
    ui.replay.hidden = phase === 'gameover';
    ui.stageList.hidden = final;
  }
  if (focus) (modal ? ui.primary : title ? ui.play : canvas).focus({ preventScroll: true });
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  if (type === 'select_stage') {
    if (!game.select(action.level - 1)) return false;
    syncPhase(false);
    return true;
  }
  if (type === 'aim' || type === 'move') {
    const aimed = game.aim(action.x, action.y ?? action.z);
    if (aimed) showReticle = true;
    return aimed;
  }
  if (type === 'fire' || type === 'shoot' || type === 'tap') {
    const phase = game.phase;
    const event = game.fire(action.x, action.y ?? action.z);
    if (!event) return false;
    showReticle = true;
    renderer.shot(event);
    audio.shot(event);
    if (phase !== game.phase) syncPhase();
    else syncHud();
    return true;
  }

  if (type === 'start' && action.level !== undefined && !game.select(action.level - 1)) return false;
  if (!game.act(type)) return false;
  held.clear();
  if (type !== 'pause' && type !== 'resume') {
    renderer.clear();
    showReticle = false;
  }
  if (game.phase === 'playing') audio.unlock();
  syncPhase();
  return true;
}

ui.stage.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(ui.stage.value) + 1 }));
ui.play.addEventListener('click', () => sendAction('start'));
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.primary.addEventListener('click', () => sendAction(primaryAction));
ui.replay.addEventListener('click', () => sendAction('restart'));
ui.stageList.addEventListener('click', () => sendAction('title'));
for (const button of soundButtons) {
  button.addEventListener('click', () => {
    const enabled = audio.toggle();
    for (const control of soundButtons) {
      control.textContent = enabled ? 'Sound on' : 'Sound off';
      control.setAttribute('aria-pressed', enabled);
    }
  });
}

function pointerAction(type, event) {
  const rect = canvas.getBoundingClientRect();
  sendAction({
    type,
    x: (event.clientX - rect.left) * FIELD.width / rect.width,
    y: (event.clientY - rect.top) * FIELD.height / rect.height,
  });
}

canvas.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  event.preventDefault();
  canvas.focus({ preventScroll: true });
  pointerAction('fire', event);
});
canvas.addEventListener('pointermove', (event) => {
  if (event.isPrimary) pointerAction('aim', event);
});
canvas.addEventListener('pointerleave', () => { showReticle = false; });
canvas.addEventListener('pointercancel', () => { showReticle = false; });

window.addEventListener('keydown', (event) => {
  if (event.code === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    if (!event.repeat) sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (event.code === 'Tab' && !ui.overlay.hidden) {
    const buttons = [ui.primary, ui.replay, ui.stageList].filter((button) => !button.hidden);
    const index = buttons.indexOf(document.activeElement);
    const next = index + (event.shiftKey ? -1 : 1);
    if (index < 0 || next < 0 || next >= buttons.length) {
      event.preventDefault();
      buttons[event.shiftKey ? buttons.length - 1 : 0].focus();
    }
    return;
  }
  if (game.phase !== 'playing' || event.target.closest?.('button, select')) return;
  if (directions.has(event.code)) {
    event.preventDefault();
    held.add(event.code);
    showReticle = true;
  } else if (event.code === 'Space') {
    event.preventDefault();
    if (!event.repeat) sendAction('fire');
  }
});
window.addEventListener('keyup', (event) => held.delete(event.code));
window.addEventListener('blur', () => held.clear());
document.addEventListener('visibilitychange', () => {
  lastFrame = undefined;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(.05, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  if (game.phase === 'title') titleTime += dt;
  if (game.phase === 'playing') {
    let dx = 0;
    let dy = 0;
    for (const code of held) {
      const [x, y] = directions.get(code);
      dx += x;
      dy += y;
    }
    const distance = Math.hypot(dx, dy);
    if (distance) game.aim(game.x + dx / distance * FIELD.aimSpeed * dt, game.y + dy / distance * FIELD.aimSpeed * dt);
    game.step(dt);
  }
  renderer.draw(game, dt, titleTime, showReticle);
  requestAnimationFrame(frame);
}

syncPhase(false);
renderer.draw(game, 0, titleTime, showReticle);
requestAnimationFrame(frame);
bootstrapGameSdk('target-range-shot');
