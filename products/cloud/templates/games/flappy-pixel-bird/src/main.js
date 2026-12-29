import { bootstrapGameSdk } from './sdk.js';
import { FIELD, FLIGHT, STAGES, clamp } from './config.js';
import { Game, pipeEdges } from './game.js';
import { Renderer } from './renderer.js';
import { createAudio } from './audio.js';

const game = new Game();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

function getState() {
  const phase = phases[game.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.player.x, z: game.player.y } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function getStats() {
  return {
    tick: game.tick, score: game.score, level: game.tier + 1, goal: game.goal,
    combo: game.combo, perfects: game.perfects, seconds: game.seconds,
  };
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  if (!game.action(type, action)) return false;
  if (['start', 'restart', 'title', 'next_level'].includes(type)) renderer.clear();
  if (['start', 'restart', 'next_level', 'pause', 'resume'].includes(type)) accumulator = 0;
  playEvents();
  syncInterface();
  return true;
}

function runSelfTests() {
  const results = {};
  function check(name, detail, verify) {
    try {
      results[name] = { pass: Boolean(verify(new Game(() => .85))), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }

  check('stageDesign', 'Ten authored routes increase speed and tighten gaps within the court.', test =>
    STAGES.length === 10 && STAGES.every((stage, index) => {
      if (!test.action('select_level', { level: index + 1 }) || test.stage !== stage) return false;
      const prev = STAGES[index - 1];
      return (!prev || stage.speed > prev.speed && stage.gap < prev.gap && stage.spacing < prev.spacing)
        && stage.route.every(offset => {
          const edges = pipeEdges({ y: FLIGHT.startY + offset, gap: stage.gap });
          return edges.top > FIELD.ceiling && edges.bottom < FIELD.floor;
        });
    }));

  check('simulationClock', 'Only active simulation steps advance time and ticks.', test => {
    test.step(FLIGHT.step);
    test.action('start');
    test.step(FLIGHT.step);
    test.action('pause');
    test.step(FLIGHT.step);
    test.action('resume');
    test.step(FLIGHT.step);
    return test.tick === 2 && test.seconds === 2 * FLIGHT.step;
  });

  check('flightControls', 'A flap lifts the bird, then gravity brings it back down.', test => {
    test.action('start');
    test.step(FLIGHT.step);
    const lift = test.player.y < FLIGHT.startY;
    for (let i = 0; i < 55; i += 1) test.step(FLIGHT.step);
    return lift && test.player.velocity > 0 && test.action('flap') && test.player.velocity === FLIGHT.lift;
  });

  check('pipeCollision', 'An edge hit ends the run and retry clears the course state.', test => {
    test.action('start');
    const pipe = test.pipes[0];
    pipe.x = FLIGHT.x + 7;
    test.player.y = pipeEdges(pipe).top;
    test.step(FLIGHT.step);
    return test.phase === 'gameover' && test.events.at(-1).type === 'hit'
      && test.action('restart') && test.phase === 'playing' && test.score === 0 && test.pipes[0].x === FLIGHT.firstPipe;
  });

  check('gateScoring', 'A perfect gate counts once and a regular clearance breaks the combo.', test => {
    test.action('start');
    const pass = (pipe, offset) => {
      pipe.x = FLIGHT.x - FLIGHT.pipeWidth - FLIGHT.radius - 1;
      test.player.y = pipe.y + offset;
      test.step(FLIGHT.step);
    };
    const first = test.pipes[0];
    pass(first, 0);
    test.step(FLIGHT.step);
    const perfect = test.score === 1 && test.combo === 1 && test.perfects === 1;
    const second = test.pipes[1];
    if (!second) return false;
    pass(second, FLIGHT.perfectRadius + 8);
    return perfect && test.score === 2 && test.combo === 0 && test.perfects === 1;
  });

  check('campaign', 'The last gate wins and continuing loads the next authored course.', test => {
    test.action('start');
    for (let i = 0; i < 3200 && test.phase === 'playing'; i += 1) {
      const gate = test.pipes.find(pipe => !pipe.cleared);
      const y = gate.x < FLIGHT.x + 105 ? gate.y : FLIGHT.startY;
      if (test.player.y > y + 18 && test.player.velocity > 0) test.action('flap');
      test.step(FLIGHT.step);
    }
    return test.phase === 'victory' && test.score === STAGES[0].route.length
      && test.action('next_level') && test.level === 1 && test.score === 0;
  });

  check('endlessMode', 'Endless flights replenish pipes and increase difficulty with score.', test => {
    test.action('select_level', { mode: 'endless' });
    test.action('start');
    test.score = 5;
    test.pipes[0].x = 150;
    const spawned = test.spawned;
    test.step(FLIGHT.step);
    return test.tier === 1 && test.goal === 0 && test.phase === 'playing'
      && test.spawned > spawned && test.pipes.at(-1).gap === STAGES[1].gap;
  });
  return results;
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };

const find = id => document.getElementById(id);
const cabinet = find('cabinet');
const canvas = find('flight');
const menu = find('menu');
const result = find('result');
const hud = find('hud');
const course = find('course');
const pause = find('pause');
const sound = find('sound');
const resultAction = find('result-action');
const audio = createAudio();
const renderer = new Renderer(canvas, window.matchMedia('(prefers-reduced-motion: reduce)'));

let accumulator = 0;
let lastFrame;
let ambient = 0;
let primaryAction = 'restart';
let previousInterface = '';
const twoDigits = number => String(number).padStart(2, '0');

for (const [index, stage] of STAGES.entries()) {
  course.add(new Option(`${twoDigits(index + 1)} / ${stage.name}`, index + 1));
}
course.add(new Option('Endless Flight', 'endless'));

function syncInterface() {
  const { phase, score, tier, goal, endless } = game;
  const signature = [phase, score, tier, endless].join('/');
  if (signature === previousInterface) return;
  previousInterface = signature;
  cabinet.dataset.phase = phase;
  menu.hidden = phase !== 'title';
  hud.hidden = phase === 'title';
  pause.hidden = phase !== 'playing' && phase !== 'paused';
  pause.setAttribute('aria-label', phase === 'paused' ? 'Resume game' : 'Pause game');
  result.hidden = phase === 'title' || phase === 'playing';
  find('route-label').textContent = `${endless ? 'WAVE' : 'STAGE'} ${twoDigits(tier + 1)}`;
  find('score').textContent = twoDigits(score);
  find('goal').textContent = `/ ${twoDigits(goal)}`;
  find('goal').parentElement.hidden = endless;
  if (phase === 'title') course.value = endless ? 'endless' : game.level + 1;
  if (result.hidden) return;

  const won = phase === 'victory';
  const paused = phase === 'paused';
  const final = won && game.level === STAGES.length - 1;
  const gates = `${score} ${score === 1 ? 'gate' : 'gates'} cleared`;
  find('result-label').textContent = endless ? 'ENDLESS FLIGHT' : game.stage.name.toUpperCase();
  find('result-title').textContent = paused ? 'Flight paused' : final ? 'All routes cleared' : won ? 'Course clear!' : 'Flight over';
  find('result-note').textContent = paused ? 'Resume when you’re ready.' : `${gates} · ${game.perfects} perfect`;
  primaryAction = paused ? 'resume' : final ? 'title' : won ? 'next_level' : 'restart';
  resultAction.textContent = paused ? 'Resume' : final ? 'Back to courses' : won ? 'Next stage' : 'Try again';
  find('courses').hidden = final;
}

function playEvents() {
  for (const event of game.events) {
    renderer.react(event);
    audio.cue(event.type, event.combo);
  }
  game.events.length = 0;
}

function fromInput(action) {
  audio.unlock();
  sendAction(action);
}

find('play').addEventListener('click', () => fromInput('start'));
find('courses').addEventListener('click', () => fromInput('title'));
resultAction.addEventListener('click', () => fromInput(primaryAction));
pause.addEventListener('click', event => {
  if (event.detail) pause.blur();
  fromInput(game.phase === 'paused' ? 'resume' : 'pause');
});
course.addEventListener('change', () =>
  sendAction({ type: 'select_level', level: course.value === 'endless' ? 'endless' : Number(course.value) }));
sound.addEventListener('click', event => {
  if (event.detail) sound.blur();
  const muted = audio.toggle();
  sound.setAttribute('aria-pressed', String(muted));
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});

window.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  if (game.phase === 'playing' && !event.target.closest?.('button, select')) fromInput('flap');
  if (game.phase === 'title' && event.target === canvas) fromInput('start');
});

window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && (game.phase === 'playing' || game.phase === 'paused') && !event.repeat) {
    fromInput(game.phase === 'paused' ? 'resume' : 'pause');
  }
  if (event.code !== 'Space' || event.target.closest?.('button, select')) return;
  event.preventDefault();
  if (event.repeat) return;
  const action = game.phase === 'playing' ? 'flap' : game.phase === 'title' ? 'start' : primaryAction;
  fromInput(action);
});

document.addEventListener('visibilitychange', () => {
  lastFrame = undefined;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frame(now) {
  const dt = clamp((now - (lastFrame ?? now)) / 1000, 0, FLIGHT.maxFrame);
  lastFrame = now;
  if (game.phase === 'playing') {
    accumulator += dt;
    while (accumulator >= FLIGHT.step && game.phase === 'playing') {
      game.step(FLIGHT.step);
      accumulator -= FLIGHT.step;
      playEvents();
    }
  }
  if (game.phase !== 'paused') {
    ambient += dt;
    renderer.update(dt);
  }
  syncInterface();
  renderer.draw(game, ambient);
  requestAnimationFrame(frame);
}

renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(cabinet);
syncInterface();
requestAnimationFrame(frame);
bootstrapGameSdk('flappy-pixel-bird');
