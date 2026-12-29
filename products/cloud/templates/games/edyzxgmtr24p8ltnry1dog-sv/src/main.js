import { bootstrapGameSdk } from './sdk.js';
import { AMBIENT, PHYSICS, STAGES, clamp } from './config.js';
import { FusionGame } from './game.js';
import { FusionRenderer } from './renderer.js';
import { FusionAudio } from './audio.js';

const byId = id => document.getElementById(id);
const app = byId('app');
const canvas = byId('field');
const title = byId('title');
const hud = byId('hud');
const overlay = byId('overlay');
const selector = byId('level');
const pauseButton = byId('pause');
const playButton = byId('play');
const continueButton = byId('continue');
const score = byId('score');
const timer = byId('timer');
const progress = byId('target');
const game = new FusionGame();
const renderer = new FusionRenderer(canvas);
const audio = new FusionAudio();
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const phases = { title: 'ready', victory: 'win', gameover: 'loss' };
let pointerId = null;

function resize() {
  const { width, height } = app.getBoundingClientRect();
  game.resize(...renderer.layout(width, height, game.phase === 'title'));
  renderer.clear();
  renderer.draw(game, 0, reducedMotion.matches);
}

function setHint(message) {
  const dot = document.createElement('span');
  dot.setAttribute('aria-hidden', 'true');
  byId('hint').replaceChildren(dot, ' ' + message);
}

function describeLevel() {
  const stage = STAGES[Number(selector.value)];
  byId('experiment').textContent = stage
    ? `Fuse for ${stage.goal.toLocaleString('en-US')} points in ${stage.seconds} seconds.`
    : 'Drift and fuse at your own pace.';
}

function refreshStats() {
  const nextScore = game.level < 0
    ? `${game.fusions} ${game.fusions === 1 ? 'fusion' : 'fusions'}`
    : game.score.toLocaleString('en-US');
  if (score.textContent !== nextScore) score.textContent = nextScore;
  const left = Math.ceil(game.remaining);
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  if (timer.textContent !== clock) timer.textContent = clock;
  if (game.stage.goal) progress.value = game.score;
}

function renderPhase(focus = false) {
  const { phase, stage, level } = game;
  app.dataset.phase = phase;
  title.hidden = phase !== 'title';
  hud.hidden = phase === 'title';
  pauseButton.hidden = phase !== 'playing';
  overlay.hidden = phase === 'title' || phase === 'playing';
  document.querySelector('.controls').inert = !overlay.hidden;
  if (phase === 'title') {
    setHint('Hold and drag an orb to pull others in.');
    if (focus) playButton.focus();
    return;
  }
  byId('stage-name').textContent = level < 0 ? AMBIENT.name : stage.name;
  byId('goal-box').hidden = progress.hidden = level < 0;
  byId('goal-score').textContent = stage.goal ? `/ ${stage.goal.toLocaleString('en-US')}` : '';
  progress.max = stage.goal ?? 1;
  setHint(level < 0 ? 'Hold an orb, then drift into its neighbors.' : 'Link several orbs in one drag to build a combo.');
  refreshStats();
  if (overlay.hidden) return;

  const paused = phase === 'paused';
  const won = phase === 'victory';
  const finalStage = level === STAGES.length - 1;
  byId('overlay-title').textContent = paused ? 'Paused' : won ? (finalStage ? 'Experiments complete' : 'Experiment complete') : 'Time’s up';
  byId('summary').textContent = paused
    ? 'The field will be here when you return.'
    : `${game.score.toLocaleString('en-US')} points · ${game.fusions} fusions · Best link ${game.bestCombo}×`;
  continueButton.textContent = paused ? 'Resume' : won && !finalStage ? 'Next experiment' : 'Play again';
  if (focus) byId('overlay-title').focus();
}

function releasePointer() {
  const id = pointerId;
  pointerId = null;
  if (id !== null && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
}

function openLevel(level, phase = 'playing', focus = false) {
  releasePointer();
  const selected = Number.isInteger(level) ? clamp(level, -1, STAGES.length - 1) : 0;
  selector.value = selected;
  describeLevel();
  game.reset(selected, phase);
  resize();
  renderPhase(focus);
  if (phase === 'playing') audio.unlock();
  return true;
}

function setPaused(paused) {
  const required = paused ? 'playing' : 'paused';
  if (game.phase !== required) return false;
  releasePointer();
  game.release(true);
  game.phase = paused ? 'paused' : 'playing';
  renderPhase(paused);
  if (!paused) pauseButton.focus();
  return true;
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  if (!input) return false;
  const type = input.type ?? input.action;
  switch (type) {
    case 'start': return openLevel(input.level ?? Number(selector.value));
    case 'restart': return openLevel(game.level);
    case 'next_level': return openLevel(clamp(game.level + 1, 0, STAGES.length - 1));
    case 'pause': return setPaused(true);
    case 'resume': return setPaused(false);
    case 'title': return openLevel(game.level, 'title', true);
    case 'grab':
    case 'drag_start':
    case 'tap': {
      const ball = game.balls[0];
      audio.unlock();
      const hit = game.grab(input.x ?? ball.x, input.z ?? input.y ?? ball.y);
      if (hit && type === 'tap') game.release();
      return hit;
    }
    case 'drag':
    case 'drag_move': return game.move(input.x, input.z ?? input.y);
    case 'release':
    case 'drag_end':
      game.release();
      return true;
    default: return false;
  }
}

function getState() {
  const phase = phases[game.phase] ?? game.phase;
  const ball = game.grip?.ball ?? game.balls[0];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: ball.x, z: ball.y } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    score: game.score, level: game.level + 1, tick: game.tick, fusions: game.fusions,
    combo: game.combo, bestCombo: game.bestCombo, timeLeft: game.remaining,
  };
}

function runSelfTests() {
  const results = {};
  const check = (name, detail, test) => {
    try {
      results[name] = { pass: Boolean(test(new FusionGame())), detail };
    } catch (error) {
      results[name] = { pass: false, detail: String(error) };
    }
  };
  const arrange = test => {
    test.reset(0);
    const [first, second] = test.balls;
    second.x = first.x + 12;
    second.y = first.y;
    test.grab(first.x, first.y);
    return first;
  };
  check('stageCatalog', 'Ten escalating challenges plus Free Drift.', () =>
    STAGES.length === 10 && STAGES.every((stage, i) => !i || stage.goal > STAGES[i - 1].goal && stage.seconds < STAGES[i - 1].seconds));
  check('field', 'The field contains 25 drifting orbs.', test => {
    const { x, y } = test.balls[0];
    test.step(1 / 60);
    return test.balls.length === PHYSICS.count && (test.balls[0].x !== x || test.balls[0].y !== y);
  });
  check('liveTick', 'Only active simulation steps advance the tick.', test => {
    test.step(1 / 60);
    test.reset(0);
    test.step(1 / 60);
    test.phase = 'paused';
    test.step(1 / 60);
    return test.tick === 1;
  });
  check('drag', 'Grabbing enlarges an orb and tracks the drag target.', test => {
    test.reset(0);
    const ball = test.balls[0];
    const oldX = ball.x;
    if (!test.grab(oldX, ball.y)) return false;
    test.move(oldX + 52, ball.y);
    test.step(1 / 60);
    return ball.radius > ball.base && ball.x > oldX;
  });
  check('fusion', 'A close contact scores, pulses and cannot be counted twice in one drag.', test => {
    const ball = arrange(test);
    test.step(1 / 60);
    const openingScore = test.score;
    test.step(1 / 60);
    return ball.pulse > 0 && openingScore > 0 && test.score === openingScore;
  });
  check('win', 'Reaching the target completes the experiment.', test => {
    arrange(test);
    test.score = test.stage.goal - 1;
    test.step(1 / 60);
    return test.phase === 'victory' && !test.grip;
  });
  check('timeAndAmbient', 'A timed run can end while Free Drift keeps running.', test => {
    test.reset(0);
    test.remaining = 0.01;
    test.step(1 / 60);
    if (test.phase !== 'gameover') return false;
    test.reset(-1);
    test.step(1 / 60);
    return test.phase === 'playing' && test.remaining === 0;
  });
  return results;
}

window.__omGame = Object.freeze({ getState, getStats, sendAction, runSelfTests });

STAGES.forEach((stage, i) => selector.add(new Option(`${String(i + 1).padStart(2, '0')}  /  ${stage.name}`, i)));
selector.add(new Option(AMBIENT.name, -1));
selector.addEventListener('change', () => openLevel(Number(selector.value), 'title'));
playButton.addEventListener('click', () => sendAction('start'));
pauseButton.addEventListener('click', () => sendAction('pause'));
byId('menu').addEventListener('click', () => sendAction('title'));
continueButton.addEventListener('click', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'victory' && game.level < STAGES.length - 1) sendAction('next_level');
  else sendAction('restart');
});
byId('sound').addEventListener('click', event => {
  const enabled = audio.toggle();
  event.currentTarget.textContent = enabled ? 'Sound on' : 'Sound off';
  event.currentTarget.setAttribute('aria-pressed', String(enabled));
});

function eventPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return renderer.point(event.clientX - rect.left, event.clientY - rect.top);
}
canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointerId !== null || event.button !== 0) return;
  const rect = canvas.getBoundingClientRect();
  if (event.clientX > rect.right - 104 && event.clientY < rect.top + 48) return;
  pointerId = event.pointerId;
  canvas.setPointerCapture(pointerId);
  audio.unlock();
  game.grab(...eventPoint(event));
});
canvas.addEventListener('pointermove', event => {
  if (pointerId === event.pointerId) game.move(...eventPoint(event));
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (pointerId !== event.pointerId) return;
    pointerId = null;
    game.release(type !== 'pointerup');
  });
}
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !event.repeat) {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    else if (!overlay.hidden) sendAction('title');
  }
});
window.addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => {
  previous = 0;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

let previous = 0;
function frame(now) {
  const dt = previous ? clamp((now - previous) / 1000, 0, 0.033) : 0;
  previous = now;
  const phase = game.phase;
  if (dt && !document.hidden) {
    game.step(dt);
    for (const event of game.events.splice(0)) {
      renderer.emit(event, game);
      audio.play(event);
    }
    if (game.phase !== phase) {
      releasePointer();
      renderPhase(true);
    }
    if (game.phase === 'playing') refreshStats();
    if (phase !== 'paused' && (phase === 'title' || phase === 'playing' || renderer.effects.length)) {
      renderer.draw(game, dt, reducedMotion.matches);
    }
  }
  requestAnimationFrame(frame);
}

openLevel(0, 'title');
requestAnimationFrame(frame);
bootstrapGameSdk('edyzxgmtr24p8ltnry1dog-sv');
