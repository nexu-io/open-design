import { bootstrapGameSdk } from './sdk.js';
import { RULES, STAGES } from './config.js';
import { Game, selfTests } from './game.js';
import { Renderer } from './renderer.js';
import { GardenAudio } from './audio.js';

const byId = id => document.getElementById(id);
const game = new Game();
const sound = new GardenAudio();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const actions = new Set(['start', 'restart', 'pause', 'resume', 'next_level', 'jump', 'dash', 'action']);
const cabinet = byId('cabinet');
const course = byId('course');
const canvas = byId('field');
const modal = byId('modal');
const primary = byId('result-primary');
const renderer = new Renderer(canvas);
let primaryAction = 'resume';
let lastPhase = game.phase;
let lastIndex = game.index;
let healthShown = -1;
let progressShown = -1;

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.index + 1, tick: game.tick, health: game.health,
      time: game.time, dew: game.dew, combo: game.combo, y: game.player.y,
      progress: Math.min(1, game.player.x / game.course.finish),
    };
  },
  sendAction(action) {
    const name = typeof action === 'string' ? action : action?.type;
    if (!actions.has(name)) return false;
    const previous = game.player;
    game.action(name);
    if (previous !== game.player) {
      renderer.reset();
      sound.play('start');
    }
    updateUI();
    return true;
  },
  runSelfTests: selfTests,
};

const bridge = window.__omGame;
const stageNumber = index => String(index + 1).padStart(2, '0');
const number = new Intl.NumberFormat('en-US');
const timeLabel = seconds => Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');

function setText(element, value) {
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

const elements = Object.fromEntries([
  'hud-stage', 'hud-course', 'hud-score', 'hud-time', 'hud-progress',
  'hud-health', 'progress', 'charge', 'course-count', 'course-area', 'result-course',
  'result-title', 'result-summary', 'retry', 'stages', 'pause', 'hud', 'controls',
  'title-screen', 'sound', 'play',
].map(id => [id, byId(id)]));

function updateUI() {
  const { phase, index, score, time, health, player, course: race } = game;
  if (phase !== lastPhase || index !== lastIndex) {
    const wasModal = lastPhase === 'paused' || lastPhase === 'victory' || lastPhase === 'gameover';
    lastPhase = phase;
    lastIndex = index;
    const title = phase === 'title';
    const playing = phase === 'playing';
    const showModal = !title && !playing;
    cabinet.dataset.phase = phase;
    elements['title-screen'].hidden = !title;
    elements.hud.hidden = title;
    elements.controls.hidden = !playing;
    elements.pause.hidden = !playing;
    modal.hidden = !showModal;
    for (const id of ['title-screen', 'controls', 'pause', 'sound']) elements[id].inert = showModal;
    course.value = String(index);
    setText(elements['course-count'], stageNumber(index));
    setText(elements['course-area'], race.spec.area);
    setText(elements['hud-stage'], 'STAGE ' + stageNumber(index));
    setText(elements['hud-course'], race.spec.name);
    if (showModal) {
      const final = index === STAGES.length - 1;
      primaryAction = phase === 'paused' ? 'resume' : phase === 'victory' ? (final ? 'title' : 'next_level') : 'restart';
      setText(primary, { resume: 'Resume', next_level: 'Next stage', title: 'Stages', restart: 'Try again' }[primaryAction]);
      setText(elements['result-title'], phase === 'paused' ? 'Paused' :
        phase === 'victory' ? (final ? 'Summit reached!' : 'Stage clear!') : 'Run ended');
      setText(elements['result-course'], race.spec.name);
      setText(elements['result-summary'], phase === 'paused' ? 'Ready when you are.' :
        number.format(score) + ' points · ' + game.dew + ' dew · ' + timeLabel(time));
      elements.retry.hidden = phase === 'gameover';
      elements.stages.hidden = primaryAction === 'title';
      primary.focus({ preventScroll: true });
    } else if (wasModal) {
      if (title) elements.play.focus({ preventScroll: true });
      else canvas.focus({ preventScroll: true });
    }
  }

  if (phase === 'title') return;
  setText(elements['hud-score'], number.format(score));
  setText(elements['hud-time'], timeLabel(time));
  if (health !== healthShown) {
    healthShown = health;
    elements['hud-health'].setAttribute('aria-label', health + (health === 1 ? ' life' : ' lives'));
    [...elements['hud-health'].children].forEach((leaf, i) => leaf.classList.toggle('empty', i >= health));
  }
  const progress = Math.max(0, Math.min(1, (player.x - 106) / (race.finish - 106)));
  const percent = Math.floor(progress * 100);
  if (percent !== progressShown) {
    progressShown = percent;
    elements['hud-progress'].style.transform = 'scaleX(' + progress + ')';
    elements.progress.setAttribute('aria-valuenow', String(percent));
  }
  elements.charge.style.transform = 'scaleX(' + (1 - player.cooldown / RULES.dashCooldown) + ')';
}

for (const [index, stage] of STAGES.entries()) course.add(new Option(stage.name, String(index)));
canvas.tabIndex = -1;
course.addEventListener('change', () => {
  game.load(Number(course.value), 'title');
  renderer.reset();
  updateUI();
});

function choose(name) {
  sound.unlock();
  if (name === 'title') {
    game.load(game.index, 'title');
    renderer.reset();
    updateUI();
    return;
  }
  const starting = ['start', 'restart', 'next_level', 'resume'].includes(name);
  bridge.sendAction(name);
  if (starting && game.phase === 'playing') canvas.focus({ preventScroll: true });
}

elements.play.addEventListener('click', () => choose('start'));
elements.pause.addEventListener('click', () => choose('pause'));
elements.retry.addEventListener('click', () => choose('restart'));
elements.stages.addEventListener('click', () => choose('title'));
primary.addEventListener('click', () => choose(primaryAction));
elements.sound.setAttribute('aria-pressed', 'false');
elements.sound.addEventListener('click', () => {
  sound.setMuted(!sound.muted);
  const label = sound.muted ? 'Unmute sound' : 'Mute sound';
  elements.sound.setAttribute('aria-pressed', String(sound.muted));
  elements.sound.setAttribute('aria-label', label);
  elements.sound.title = label;
});

for (const button of document.querySelectorAll('[data-action]')) {
  button.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    choose(button.dataset.action);
  });
  button.addEventListener('click', event => {
    if (event.detail === 0) choose(button.dataset.action);
  });
}

canvas.addEventListener('pointerdown', event => {
  if (event.button === 0 && game.phase === 'playing') choose('jump');
});

window.addEventListener('keydown', event => {
  if (event.code === 'Tab' && !modal.hidden) {
    const available = [...modal.querySelectorAll('button:not([hidden])')];
    const at = available.indexOf(document.activeElement);
    if (at === -1 || (event.shiftKey && at === 0) || (!event.shiftKey && at === available.length - 1)) {
      event.preventDefault();
      available[event.shiftKey ? available.length - 1 : 0].focus();
    }
    return;
  }
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.target === course) return;
  const name = event.code;
  if (name === 'Escape' || name === 'KeyP') {
    if (game.phase === 'playing' || game.phase === 'paused') {
      event.preventDefault();
      choose(game.phase === 'playing' ? 'pause' : 'resume');
    }
    return;
  }
  if (name === 'Space' && event.target instanceof HTMLButtonElement) return;
  if (game.phase === 'title' && name === 'Space') {
    event.preventDefault();
    choose('start');
  } else if (game.phase === 'playing') {
    if (['Space', 'ArrowUp', 'KeyW'].includes(name)) {
      event.preventDefault();
      choose('jump');
    } else if (['ShiftLeft', 'ShiftRight', 'KeyX', 'ArrowRight'].includes(name)) {
      event.preventDefault();
      choose('dash');
    }
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') bridge.sendAction('pause');
});

const STEP = 1 / 120;
let previousTime;
let remainder = 0;
function frame(time) {
  const dt = Math.min(0.05, Math.max(0, (time - (previousTime ?? time)) / 1000));
  previousTime = time;
  if (game.phase === 'playing') {
    remainder += dt;
    while (remainder >= STEP && game.phase === 'playing') {
      game.step(STEP);
      remainder -= STEP;
    }
    sound.ambience();
  } else {
    remainder = 0;
  }
  if (game.events.length) {
    renderer.consume(game.events);
    for (const event of game.events) sound.play(event.kind, game.combo);
    game.events.length = 0;
  }
  renderer.draw(game, dt);
  updateUI();
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
requestAnimationFrame(frame);
bootstrapGameSdk('bug-sprint-2d');
