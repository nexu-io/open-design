import { bootstrapGameSdk } from './sdk.js';
import { FIELD, SCORING, STAGES } from './config.js';
import { Game } from './game.js';
import { Renderer } from './renderer.js';
import { GameAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const ui = {
  canvas: byId('playfield'), title: byId('title-panel'), overlay: byId('state-panel'),
  kicker: byId('state-kicker'), headline: byId('state-title'), copy: byId('state-copy'),
  stage: byId('stage-select'), play: byId('play'), primary: byId('state-primary'), back: byId('back'),
  sound: byId('sound'), pause: byId('pause'), hint: byId('hint'), hud: byId('hud'),
  stageLabel: byId('stage-label'), stageName: byId('stage-name'), score: byId('score'),
  status: byId('status'), remaining: byId('throw-count'), ammo: byId('ammo'),
};

const game = new Game();
const renderer = new Renderer(ui.canvas);
const audio = new GameAudio();
const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
const number = new Intl.NumberFormat('en');
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let accumulator = 0;
let primaryAction = 'resume';
let shownStage = -1;

STAGES.forEach((stage, index) => {
  ui.stage.add(new Option(`${String(index + 1).padStart(2, '0')} · ${stage.name}${stage.boss ? ' (Boss)' : ''}`, index + 1));
});

function syncUI() {
  const title = game.state === 'title';
  const playing = game.state === 'playing';
  const paused = game.state === 'paused';
  const loss = game.state === 'gameover';
  const final = game.stageIndex === STAGES.length - 1;
  ui.title.hidden = !title;
  ui.overlay.hidden = title || playing;
  ui.hud.hidden = title;
  ui.status.hidden = !playing;
  ui.pause.hidden = !playing;
  ui.hint.textContent = playing ? (finePointer.matches ? 'CLICK OR SPACE TO THROW' : 'TAP TO THROW') : '';
  ui.stage.value = String(game.selected + 1);
  ui.stageLabel.textContent = `STAGE ${String(game.stageIndex + 1).padStart(2, '0')}`;
  ui.stageName.textContent = game.stage.name + (game.stage.boss ? ' · Boss' : '');
  ui.score.textContent = number.format(game.score);
  ui.remaining.textContent = `${game.remaining} LEFT`;
  if (shownStage !== game.stageIndex) {
    ui.ammo.replaceChildren(...Array.from({ length: game.stage.throws }, () => document.createElement('i')));
    shownStage = game.stageIndex;
  }
  Array.from(ui.ammo.children, (blade, index) => blade.classList.toggle('used', index >= game.remaining));

  if (title || playing) return;
  ui.kicker.textContent = paused ? game.stage.name : loss ? 'BLADE COLLISION' : final ? 'FINAL BOSS' : `+${game.stage.boss ? SCORING.boss : SCORING.clear} CLEAR BONUS`;
  ui.headline.textContent = paused ? 'Paused' : loss ? 'Blade clash!' : final ? 'Wheel master!' : game.stage.boss ? 'Boss defeated' : 'Stage clear';
  ui.copy.textContent = paused ? 'Ready when you are.' : loss
    ? 'Wait for a wider gap, then throw again.'
    : `${number.format(game.score)} points  ·  ${game.applesCut} bonus ${game.applesCut === 1 ? 'apple' : 'apples'}`;
  primaryAction = paused ? 'resume' : loss ? 'retry_stage' : final ? 'title' : 'next_level';
  ui.primary.textContent = paused ? 'Resume' : loss ? 'Retry stage' : final ? 'Stage select' : 'Next stage';
  ui.back.hidden = !paused && !loss && final;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const command = ['primary', 'tap', 'shoot', 'launch', 'space', 'throw_knife'].includes(type) ? 'throw' : type;
  if (command === 'select_stage') {
    const changed = game.selectStage(Number(action.level ?? action.stage));
    if (changed) {
      renderer.reset();
      syncUI();
    }
    return changed;
  }
  if (!game.action(command)) return false;
  if (['start', 'restart', 'retry_stage', 'next_level', 'title'].includes(command)) {
    renderer.reset();
    if (command !== 'title') audio.play('start');
  }
  if (command !== 'throw') {
    accumulator = 0;
    syncUI();
  }
  return true;
}

function getState() {
  const phase = phases[game.state];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: FIELD.x, z: game.flight?.y ?? FIELD.dock } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function advanceFlight(test) {
  for (let i = 0; i < 100 && test.flight; i += 1) test.step(FIELD.step);
}

function runSelfTests() {
  const tests = {};
  function check(name, detail, evaluate) {
    try {
      tests[name] = { pass: Boolean(evaluate()), detail };
    } catch (error) {
      tests[name] = { pass: false, detail: `${detail} ${String(error)}` };
    }
  }
  check('canvasReady', 'The live 2D playfield is mounted and sized.', () =>
    ui.canvas.isConnected && Boolean(renderer.ctx) && ui.canvas.width > 0 && ui.canvas.height > 0);
  check('stageCatalog', 'Ten selectable stages include three boss wheels and valid starting layouts.', () =>
    STAGES.length === 10 && STAGES.filter((stage) => stage.boss).length === 3 &&
    new Set(STAGES.map((stage) => stage.name)).size === STAGES.length &&
    STAGES.every((stage, index) => {
      const test = new Game();
      return test.selectStage(index + 1) && test.action('start') &&
        test.remaining === stage.throws && test.blades.length === stage.blades.length;
    }));
  check('flightAndHit', 'A thrown knife travels straight up, sticks in an open gap, and scores.', () => {
    const test = new Game();
    test.action('start');
    test.blades = [];
    test.apples = [];
    if (!test.action('throw') || test.action('throw')) return false;
    test.step(FIELD.step);
    const upward = test.flight.y < FIELD.dock;
    advanceFlight(test);
    return upward && !test.flight && test.blades.length === 1 && test.score === SCORING.hit && test.remaining === test.stage.throws - 1;
  });
  check('collisionAndRetry', 'An occupied lane ends the run and retry restores the stage.', () => {
    const test = new Game();
    test.action('start');
    test.blades = [{ angle: Math.PI / 2 + .47 - .13, obstacle: true }];
    test.action('throw');
    advanceFlight(test);
    const lost = test.state === 'gameover' && test.score === 0;
    return lost && test.action('retry_stage') && test.state === 'playing' && test.remaining === test.stage.throws;
  });
  check('appleAndProgression', 'An apple scores once, a clear unlocks the next stage, and its checkpoint survives retry.', () => {
    const test = new Game();
    test.action('start');
    test.remaining = 1;
    test.blades = [];
    test.apples = [Math.PI / 2 + .29];
    test.action('throw');
    advanceFlight(test);
    const points = SCORING.hit + SCORING.apple + SCORING.clear;
    const cleared = test.state === 'victory' && test.applesCut === 1 && test.score === points;
    if (!cleared || !test.action('next_level') || test.stageIndex !== 1) return false;
    test.state = 'gameover';
    test.score += 100;
    return test.action('retry_stage') && test.score === points && test.applesCut === 1 && test.stageIndex === 1;
  });
  check('pauseAndClock', 'Stats reads stay pure and a paused simulation leaves the flight and tick unchanged.', () => {
    const test = new Game();
    test.action('start');
    test.action('throw');
    test.step(FIELD.step);
    const y = test.flight.y;
    const tick = test.getStats().tick;
    test.action('pause');
    test.step(FIELD.step);
    if (tick !== 1 || test.getStats().tick !== tick || test.flight.y !== y || !test.action('resume')) return false;
    test.step(FIELD.step);
    return test.getStats().tick === tick + 1 && test.flight.y < y && test.action('restart') && test.getStats().tick === 0;
  });
  check('finalStage', 'Clearing the final boss awards its bonus and ends stage progression.', () => {
    const test = new Game(STAGES.length - 1);
    test.action('start');
    test.remaining = 1;
    test.blades = [];
    test.apples = [];
    test.action('throw');
    advanceFlight(test);
    return test.state === 'victory' && test.score === SCORING.hit + SCORING.boss && !test.action('next_level');
  });
  return tests;
}

window.__omGame = { getState, getStats: () => game.getStats(), sendAction, runSelfTests };

function gesture(command) {
  audio.unlock();
  if (!sendAction(command)) return false;
  if (command === 'pause') ui.primary.focus({ preventScroll: true });
  else if (command === 'title') ui.play.focus({ preventScroll: true });
  else if (command !== 'throw') ui.canvas.focus({ preventScroll: true });
  return true;
}

ui.play.addEventListener('click', () => gesture('start'));
ui.pause.addEventListener('click', () => gesture('pause'));
ui.primary.addEventListener('click', () => gesture(primaryAction));
ui.back.addEventListener('click', () => gesture('title'));
ui.sound.addEventListener('click', () => {
  const muted = audio.toggle();
  ui.sound.setAttribute('aria-pressed', String(muted));
  ui.sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});
ui.stage.addEventListener('change', () => sendAction({ type: 'select_stage', level: ui.stage.value }));
finePointer.addEventListener('change', syncUI);

document.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0 || event.target.closest('button, select')) return;
  if (game.state === 'playing') {
    event.preventDefault();
    gesture('throw');
  }
});

document.addEventListener('keydown', (event) => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === 'Escape') {
    if (game.state === 'playing') gesture('pause');
    else if (game.state === 'paused') gesture('resume');
    return;
  }
  if (event.code !== 'Space' || event.target.closest('button, select')) return;
  const command = game.state === 'title' ? 'start' : game.state === 'playing' ? 'throw' : primaryAction;
  if (gesture(command)) event.preventDefault();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state === 'playing') sendAction('pause');
});

new ResizeObserver(() => renderer.resize()).observe(ui.canvas);
syncUI();
renderer.draw(game);

let lastFrame = null;
function frame(now) {
  const dt = lastFrame === null ? 0 : Math.min((now - lastFrame) / 1000, FIELD.maxFrame);
  lastFrame = now;
  if (game.state === 'playing') {
    accumulator += dt;
    while (accumulator >= FIELD.step && game.state === 'playing') {
      game.step(FIELD.step);
      accumulator -= FIELD.step;
    }
  }
  const events = game.drainEvents();
  events.forEach((event) => {
    audio.play(event.type, event);
    renderer.react(event);
  });
  if (events.some(({ type }) => type !== 'throw')) syncUI();
  if (game.state !== 'paused') renderer.advance(dt);
  renderer.draw(game);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('knife-throw-frenzy');
