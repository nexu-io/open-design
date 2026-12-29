import { bootstrapGameSdk } from './sdk.js';
import { FIELD, GRID, STAGES } from './config.js';
import { Game } from './game.js';
import { Renderer } from './renderer.js';
import { ArcadeAudio } from './audio.js';

const find = id => document.getElementById(id);
const ui = Object.fromEntries([
  'cabinet', 'field', 'hud', 'hud-stage', 'hud-score', 'hud-left', 'title-screen',
  'stage-prev', 'stage-next', 'stage-number', 'stage-name', 'play', 'status-screen',
  'result-stage', 'result-title', 'result-detail', 'result-primary', 'result-secondary',
  'result-menu', 'sound', 'hint', 'recall', 'pause',
].map(id => [id, find(id)]));
const game = new Game();
const audio = new ArcadeAudio();
let renderer;
let tick = 0;
let pointer = null;
let renderedView = '';

function runSelfTests() {
  // Use separate simulations so a live shot, score and HUD survive a diagnostic call.
  function check(detail, test) {
    try {
      return { pass: Boolean(test()), detail };
    } catch (error) {
      return { pass: false, detail: `${detail} (${error.message})` };
    }
  }
  const fresh = () => {
    const trial = new Game();
    trial.action('start');
    return trial;
  };
  return {
    stages: check('All ten layouts load and the final volley carries more than 50 balls.', () => {
      const trial = new Game();
      return STAGES.length === 10 && STAGES.every((stage, index) => {
        trial.load(index);
        return trial.remaining > 0 && stage.rows.every(row => /^[.1-7]{7}$/.test(row));
      }) && trial.stageData.balls > 50;
    }),
    guide: check('A shallow shot banks off a side wall and stays inside the arena.', () => {
      const trial = fresh();
      trial.action({ type: 'aim', angle: FIELD.maxAngle });
      const [, bank, onward] = trial.guide();
      return bank.x === FIELD.right - FIELD.radius && onward.x < bank.x && onward.y < bank.y;
    }),
    damage: check('A fired volley chips bricks, scores points and clears a one-brick board.', () => {
      const trial = fresh();
      trial.bricks = [{ x: trial.launchX - GRID.width / 2, y: 300, hp: 2, tint: 0 }];
      trial.remaining = 1;
      trial.action('fire');
      for (let i = 0; i < 90; i++) trial.update(1 / 120);
      return trial.hits === 2 && trial.broken === 1 && trial.score > 0 && trial.phase === 'win' &&
        trial.action('next_level') && trial.stage === 1;
    }),
    volley: check('All 64 balls launch and recall moves the fortress by one row.', () => {
      const trial = fresh();
      trial.load(STAGES.length - 1);
      const brick = trial.bricks[0], y = brick.y;
      trial.action({ type: 'fire', angle: FIELD.maxAngle });
      for (let i = 0; i < 241; i++) trial.update(1 / 120);
      const launches = trial.events.filter(event => event.type === 'launch').length;
      return launches === 64 && trial.action('recall') && brick.y === y + FIELD.descent && !trial.volley;
    }),
    landing: check('A nonvertical volley returns to the floor and relocates the launcher.', () => {
      const trial = fresh();
      const x = trial.launchX;
      trial.action({ type: 'fire', angle: .37 });
      for (let i = 0; i < 600 && trial.volley; i++) trial.update(1 / 120);
      return !trial.volley && trial.phase === 'playing' && trial.launchX !== x;
    }),
    breach: check('An uncleared brick crosses the breach line and restart resets the stage.', () => {
      const trial = fresh();
      trial.bricks.at(-1).y = FIELD.danger - GRID.height - 1;
      trial.action('fire');
      trial.volley.pending = 0;
      trial.update(1 / 120);
      return trial.phase === 'loss' && trial.action('restart') && trial.phase === 'playing' && trial.shots === 0;
    }),
    pause: check('Pause freezes the simulation and rejects fire until resumed.', () => {
      const trial = fresh();
      trial.action('pause');
      trial.update(.03);
      return trial.elapsed === 0 && !trial.action('fire') && trial.action('resume') && trial.action('fire');
    }),
  };
}

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.launchX, z: 0 } },
    phase: game.phase,
    result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
  }),
  getStats: () => ({
    score: game.score, level: game.stage + 1, tick, shots: game.shots, hits: game.hits,
    bricks: game.remaining, balls: game.stageData.balls, activeBalls: game.balls.length, bestCombo: game.bestCombo,
  }),
  sendAction: dispatch,
  runSelfTests,
};

renderer = new Renderer(ui.field);

function dispatch(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const accepted = game.action(action);
  if (accepted) {
    if (['start', 'restart', 'next_level', 'title'].includes(type)) renderer.reset();
    if (['pause', 'title', 'restart', 'start', 'next_level'].includes(type)) {
      if (pointer !== null && ui.field.hasPointerCapture(pointer)) ui.field.releasePointerCapture(pointer);
      pointer = null;
    }
    showUI();
  }
  return accepted;
}

function setText(id, value) {
  const string = String(value);
  if (ui[id].textContent !== string) ui[id].textContent = string;
}

function showUI() {
  const { phase, stage, stageData, score, remaining, bestCombo, volley, shots } = game;
  const ready = phase === 'ready';
  const live = phase === 'playing';
  const paused = phase === 'paused';
  const over = phase === 'win' || phase === 'loss';
  const stageNumber = String(stage + 1).padStart(2, '0');
  const view = `${phase}:${stage}`;

  if (view !== renderedView) {
    ui.cabinet.dataset.phase = phase;
    ui['title-screen'].hidden = !ready;
    ui.hud.hidden = ready;
    ui.pause.hidden = !live;
    ui['status-screen'].hidden = !(paused || over);
    setText('stage-number', `STAGE ${stageNumber} / ${STAGES.length} · ${stageData.balls} BALLS`);
    setText('stage-name', stageData.name);
    ui['stage-prev'].disabled = stage === 0;
    ui['stage-next'].disabled = stage === STAGES.length - 1;
    if (paused || over) {
      setText('result-stage', stageData.name.toUpperCase());
      const finalWin = phase === 'win' && stage === STAGES.length - 1;
      setText('result-title', paused ? 'Paused' : finalWin ? 'Crown claimed' : phase === 'win' ? 'Stage cleared' : 'Fortress breached');
      setText('result-detail', paused ? 'Your volley is on hold.' : `${score.toLocaleString()} points · Best chain ×${bestCombo}`);
      setText('result-primary', paused ? 'RESUME' : phase === 'win' && !finalWin ? 'NEXT STAGE' : 'PLAY AGAIN');
      setText('result-secondary', 'Restart stage');
      ui['result-secondary'].hidden = !paused;
    }
    renderedView = view;
  }

  setText('hud-stage', stageNumber);
  setText('hud-score', score.toLocaleString());
  setText('hud-left', remaining);
  ui.recall.hidden = !live || !volley || volley.pending > 0;
  ui.hint.hidden = !live || (!!volley && volley.pending === 0);
  setText('hint', volley ? 'Volley in flight' : shots ? 'Aim your next shot' : 'Drag to aim · Release to fire');
}

function click(id, action) {
  ui[id].addEventListener('click', () => {
    audio.unlock();
    dispatch(typeof action === 'function' ? action() : action);
  });
}

click('play', 'start');
click('stage-prev', () => ({ type: 'select_stage', level: game.stage }));
click('stage-next', () => ({ type: 'select_stage', level: game.stage + 2 }));
click('pause', 'pause');
click('recall', 'recall');
click('result-primary', () => {
  if (game.phase === 'paused') return 'resume';
  return game.phase === 'win' && game.stage < STAGES.length - 1 ? 'next_level' : 'restart';
});
click('result-secondary', 'restart');
click('result-menu', 'title');
ui.sound.addEventListener('click', () => {
  audio.mute(audio.enabled);
  ui.sound.setAttribute('aria-pressed', String(audio.enabled));
});

function aim(event) {
  const rect = ui.field.getBoundingClientRect();
  dispatch({
    type: 'aim', x: (event.clientX - rect.left) * FIELD.width / rect.width,
    y: (event.clientY - rect.top) * FIELD.height / rect.height,
  });
}

ui.field.addEventListener('pointerdown', event => {
  if (pointer !== null || event.button !== 0 || game.phase !== 'playing' || game.volley) return;
  event.preventDefault();
  audio.unlock();
  pointer = event.pointerId;
  ui.field.setPointerCapture(pointer);
  aim(event);
});
ui.field.addEventListener('pointermove', event => {
  if (pointer === event.pointerId) aim(event);
});
ui.field.addEventListener('pointerup', event => {
  if (pointer !== event.pointerId) return;
  aim(event);
  pointer = null;
  dispatch('fire');
});
for (const name of ['pointercancel', 'lostpointercapture']) {
  ui.field.addEventListener(name, event => {
    if (pointer !== event.pointerId) return;
    pointer = null;
    dispatch('cancel_aim');
  });
}

window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const onButton = event.target instanceof HTMLButtonElement;
  const { code } = event;
  let action;
  if (code === 'Escape' || code === 'KeyP') {
    if (event.repeat) return;
    if (game.phase === 'playing') action = 'pause';
    if (game.phase === 'paused') action = 'resume';
  }
  if (game.phase === 'playing' && (code === 'ArrowLeft' || code === 'ArrowRight')) {
    const change = code === 'ArrowLeft' ? -.06 : .06;
    action = { type: 'aim', angle: (game.angle ?? 0) + change };
  }
  if (!onButton && !event.repeat && (code === 'Space' || code === 'Enter')) {
    if (game.phase === 'ready') action = 'start';
    if (game.phase === 'playing' && pointer === null) action = 'fire';
  }
  if (action) {
    event.preventDefault();
    audio.unlock();
    dispatch(action);
  }
});

let previousTime;
function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.min(Math.max((now - previousTime) / 1000, 0), .033);
  previousTime = now;
  if (game.phase === 'playing' && dt > 0 && !document.hidden) {
    tick++;
    game.update(dt);
  }
  if (game.events.length) {
    renderer.consume(game.events);
    audio.play(game.events);
    game.events.length = 0;
  }
  renderer.draw(game, dt);
  showUI();
  requestAnimationFrame(frame);
}

showUI();
renderer.draw(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('king-brick-breaker');
