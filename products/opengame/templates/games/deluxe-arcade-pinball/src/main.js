import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { PHYSICS as P, FLIPPERS, RAMPS, LAUNCH, STAGES } from './config.js';
import { Pinball } from './game.js';
import { Renderer } from './renderer.js';
import { PinballAudio } from './audio.js';

const table = new Pinball();
const storageSlot = 'opengame.deluxe-arcade-pinball.v2';
const phases = { title: 'ready', victory: 'win', gameover: 'loss' };

function stateFor(game) {
  const phase = phases[game.phase] ?? game.phase;
  const ball = phase === 'playing' || phase === 'paused' ? game.ball : null;
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: ball?.x ?? 0, z: ball?.y ?? 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function apply(game, action) {
  const type = typeof action === 'string' ? action : action?.type;
  switch (type) {
    case 'start':
      if (game.phase !== 'title') return false;
      game.start();
      return true;
    case 'restart':
      game.start();
      return true;
    case 'select_stage':
      if (game.phase !== 'title' || !Number.isInteger(action.level) || !STAGES[action.level - 1]) return false;
      game.select(action.level - 1);
      return true;
    case 'stage_select':
      game.phase = 'title';
      game.select(game.level);
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.release();
      game.phase = 'paused';
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      return true;
    case 'next_level':
      if (game.phase !== 'victory' || game.level >= STAGES.length - 1) return false;
      game.select(game.level + 1);
      game.start();
      return true;
    case 'launch':
      return game.launch();
    case 'left':
    case 'flip_left':
      return game.flip(0, typeof action.pressed === 'boolean' ? action.pressed : undefined);
    case 'right':
    case 'flip_right':
      return game.flip(1, typeof action.pressed === 'boolean' ? action.pressed : undefined);
    default:
      return false;
  }
}

const readSave = () => {
  try { return JSON.parse(sdkStorage.getItem(storageSlot)) ?? {}; }
  catch { return {}; }
};

const save = readSave();
let best = Number.isFinite(save.best) ? Math.max(0, save.best) : 0;
const el = (id) => document.getElementById(id);
const canvas = el('table');
const overlay = el('overlay');
const primary = el('primary');
const secondary = el('secondary');
const stagePicker = el('stage');
const pause = el('pause');
const sound = el('sound');
const progress = document.querySelector('.progress');
const audio = new PinballAudio();
const pointers = new Map();
const keyboard = new Set();
const renderer = new Renderer(canvas);
let tick = 0;
let accumulator = 0;
let lastTime = null;
let lastHud = '';
let lastPhase = '';
let lastLevel = -1;

STAGES.forEach((stage, i) => stagePicker.add(new Option(`${String(i + 1).padStart(2, '0')}  ·  ${stage.name}`, i)));
audio.muted = save.muted === true;
sound.setAttribute('aria-pressed', audio.muted);
sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
sound.textContent = audio.muted ? 'Sound off' : 'Sound on';

window.__omGame = {
  getState: () => stateFor(table),
  getStats: () => ({
    score: table.score, level: table.level + 1, balls: table.balls, combo: table.comboTime > 0 ? table.combo : 0,
    rampShots: table.rampShots, banks: table.banks, strikes: table.strikes,
    best, tick, time: table.clock,
  }),
  sendAction,
  runSelfTests,
};

function store() {
  try { sdkStorage.setItem(storageSlot, JSON.stringify({ best, muted: audio.muted })); }
  catch { /* The game also runs without persistent storage. */ }
}

function clearInput() {
  keyboard.clear();
  pointers.clear();
  table.release();
}

function sendAction(action) {
  const before = table.phase;
  const type = typeof action === 'string' ? action : action?.type;
  const accepted = apply(table, action);
  if (!accepted) return false;
  if (before !== table.phase || ['restart', 'select_stage', 'stage_select'].includes(type)) {
    clearInput();
    accumulator = 0;
    lastTime = null;
    if (!['pause', 'resume'].includes(type)) renderer.clearEffects();
  }
  drawHud();
  return true;
}

function syncFlippers() {
  const touchSides = Array.from(pointers.values());
  table.flip(0, keyboard.has('KeyZ') || touchSides.includes(0));
  table.flip(1, keyboard.has('KeyM') || touchSides.includes(1));
}

function drawHud() {
  const { phase, stage, level, score, rampShots, strikes, balls } = table;
  const rampGoal = stage.rampGoal ?? 0;
  if (phase !== lastPhase || level !== lastLevel) {
    lastPhase = phase;
    lastLevel = level;
    stagePicker.value = level;
    el('stage-name').textContent = `${String(level + 1).padStart(2, '0')} · ${stage.name.toUpperCase()}`;
    overlay.hidden = phase === 'playing';
    pause.hidden = phase !== 'playing';
    el('scoreboard').hidden = phase === 'title';
    el('selection').hidden = phase !== 'title';
    secondary.hidden = phase !== 'victory' && phase !== 'gameover';
    const title = el('screen-title');
    title.classList.toggle('screen-message', phase !== 'title');
    const lead = title.firstElementChild;
    const display = title.lastElementChild;
    const final = level === STAGES.length - 1;
    const stageName = stage.name.toUpperCase();
    const screens = {
      title: ['THE ARCADE SERIES', 'Deluxe Arcade', 'Pinball', '', 'Play', 'start'],
      paused: [stageName, 'Game paused', '', 'Your ball is right where you left it.', 'Resume', 'resume'],
      victory: [stageName, final ? 'Circuit' : 'Stage', final ? 'Won' : 'Clear', `${score.toLocaleString()} points · ${table.balls} in play`, final ? 'Play again' : 'Next stage', final ? 'restart' : 'next_level'],
      gameover: [stageName, 'Game', 'Over', `${score.toLocaleString()} points · Best ${best.toLocaleString()}`, 'Try again', 'restart'],
    };
    if (screens[phase]) {
      const [eyebrow, heading, hero, copy, label, action] = screens[phase];
      el('eyebrow').textContent = eyebrow;
      lead.textContent = heading;
      display.textContent = hero;
      display.hidden = !hero;
      el('copy').textContent = copy;
      primary.firstChild.textContent = label;
      primary.dataset.action = action;
    }
  }
  const signature = [phase, level, score, rampShots, strikes, balls, best].join('|');
  if (signature === lastHud) return;
  lastHud = signature;
  if (phase === 'title') {
    const goal = stage.goal.toLocaleString();
    const flipGoal = `${stage.strikeGoal} flipper ${stage.strikeGoal === 1 ? 'hit' : 'hits'}`;
    el('copy').textContent = rampGoal
      ? `${goal} points · ${flipGoal} · ${rampGoal} ${rampGoal === 1 ? 'ramp' : 'ramps'}`
      : `${goal} points · ${flipGoal}`;
    return;
  }

  el('score').textContent = score.toLocaleString();
  el('balls').textContent = `${balls} ${balls === 1 ? 'BALL' : 'BALLS'} LEFT`;
  let label = 'TARGET';
  let objective = stage.goal.toLocaleString();
  let percent = Math.floor(100 * Math.min(1, score / stage.goal));
  if (score >= stage.goal && rampShots < rampGoal) {
    label = 'RAMP SHOTS';
    objective = `${rampShots} / ${rampGoal}`;
    percent = Math.floor(100 * rampShots / rampGoal);
  } else if (score >= stage.goal && strikes < stage.strikeGoal) {
    label = 'FLIPPER HITS';
    objective = `${strikes} / ${stage.strikeGoal}`;
    percent = Math.floor(100 * strikes / stage.strikeGoal);
  }
  el('objective-label').textContent = label;
  el('objective').textContent = objective;
  progress.setAttribute('aria-valuenow', percent);
  progress.firstElementChild.style.width = percent + '%';
}

canvas.addEventListener('pointerdown', event => {
  if (table.phase !== 'playing' || event.button !== 0) return;
  const rect = canvas.getBoundingClientRect();
  pointers.set(event.pointerId, event.clientX < rect.left + rect.width / 2 ? 0 : 1);
  canvas.setPointerCapture(event.pointerId);
  audio.unlock();
  syncFlippers();
});

function releasePointer(event) {
  if (pointers.delete(event.pointerId)) syncFlippers();
}
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(type, releasePointer);
canvas.addEventListener('contextmenu', event => event.preventDefault());

window.addEventListener('keydown', event => {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.target instanceof HTMLSelectElement && ['title', 'paused'].includes(table.phase)) return;
  if (['KeyZ', 'KeyM'].includes(event.code) && table.phase === 'playing') {
    event.preventDefault();
    if (!event.repeat) {
      keyboard.add(event.code);
      audio.unlock();
      syncFlippers();
    }
  } else if (!event.repeat && (event.code === 'Escape' || event.code === 'KeyP')) {
    if (sendAction(table.phase === 'paused' ? 'resume' : 'pause')) {
      event.preventDefault();
      if (table.phase === 'paused') primary.focus();
    }
  }
});

window.addEventListener('keyup', event => {
  if (keyboard.delete(event.code)) syncFlippers();
});
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && sendAction('pause')) primary.focus();
});
stagePicker.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(stagePicker.value) + 1 }));
primary.addEventListener('click', () => {
  audio.unlock();
  sendAction(primary.dataset.action);
});
secondary.addEventListener('click', () => {
  sendAction('stage_select');
  stagePicker.focus();
});
pause.addEventListener('click', () => {
  if (sendAction('pause')) primary.focus();
});
sound.addEventListener('click', () => {
  audio.setMuted(!audio.muted);
  sound.textContent = audio.muted ? 'Sound off' : 'Sound on';
  sound.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
  sound.setAttribute('aria-pressed', audio.muted);
  store();
});
new ResizeObserver(() => renderer.resize()).observe(canvas);

function frame(timestamp) {
  const dt = lastTime === null ? 0 : Math.min(.05, Math.max(0, (timestamp - lastTime) / 1000));
  lastTime = timestamp;
  if (table.phase === 'playing') {
    accumulator += dt;
    let stepped = false;
    while (accumulator >= P.step && table.phase === 'playing') {
      table.step(P.step);
      accumulator -= P.step;
      stepped = true;
    }
    if (stepped) tick += 1;
    if (table.phase !== 'playing') {
      clearInput();
      accumulator = 0;
    }
    if (table.score > best) {
      best = table.score;
      store();
    }
  }
  for (const event of table.events) {
    renderer.react(event);
    audio.play(event);
  }
  table.events.length = 0;
  drawHud();
  renderer.draw(table, dt, timestamp / 1000);
  requestAnimationFrame(frame);
}

function runSelfTests() {
  const tests = {
    stage_designs() {
      return STAGES.length === 10 && STAGES.every((stage, i) => stage.bumpers.length >= 3 &&
        stage.targets.length >= 3 && (i === 0 || stage.goal > STAGES[i - 1].goal));
    },
    phase_contract(game) {
      const ready = stateFor(game);
      if (ready.phase !== 'ready' || ready.result !== null || ready.selfId !== 'player-1' ||
        !ready.players[ready.selfId]?.connected || ready.players[ready.selfId].x !== 0 ||
        ready.players[ready.selfId].z !== 0 || !apply(game, 'start')) return false;
      const active = stateFor(game);
      if (active.phase !== 'playing' || active.result !== null || !active.players[active.selfId].connected) return false;
      apply(game, 'pause');
      const clock = game.clock;
      game.step(P.step);
      return stateFor(game).phase === 'paused' && game.clock === clock &&
        apply(game, 'resume') && stateFor(game).phase === 'playing';
    },
    launch_and_flippers(game) {
      apply(game, 'start');
      apply(game, 'left');
      apply(game, 'right');
      for (let i = 0; i < 14; i++) game.step(P.step);
      if (game.ball.vy >= -500 || game.ball.y >= LAUNCH.y || game.flippers.some(item => item.angle >= 0)) return false;
      game.release();
      for (let i = 0; i < 30; i++) game.step(P.step);
      if (!game.flippers.every(item => Math.abs(item.angle - P.flipperRest) < .001)) return false;
      Object.assign(game.ball, { x: FLIPPERS[0].x + 37, y: FLIPPERS[0].y - 5, vx: 0, vy: 200 });
      apply(game, 'left');
      for (let i = 0; i < 10; i++) game.step(P.step);
      return game.strikes === 1 && game.ball.vy < -500;
    },
    live_bumper_and_combo(game) {
      game.start();
      game.launch();
      for (const bumper of game.bumpers.slice(0, 2)) {
        Object.assign(game.ball, { x: bumper.x, y: bumper.y - bumper.r - P.radius + 2, vx: 0, vy: 340 });
        game.step(P.step);
        if (game.ball.vy >= 0) return false;
      }
      return game.combo === 2 && game.score === 975;
    },
    completed_ramp(game) {
      game.start();
      game.launch();
      Object.assign(game.ball, { x: RAMPS[0].x, y: RAMPS[0].y + 1, vx: 0, vy: -480 });
      game.step(P.step);
      if (!game.ramp) return false;
      for (let i = 0; i < 139; i++) game.step(P.step);
      return !game.ramp && game.rampShots === 1 && game.score === P.rampPoints;
    },
    save_drain_and_restart(game) {
      game.start();
      game.launch();
      const balls = game.balls;
      game.drain();
      if (game.balls !== balls || game.serveTime <= 0 || game.saveAvailable) return false;
      for (let i = 0; i < balls; i++) game.drain();
      return stateFor(game).result === 'loss' && apply(game, 'restart') && game.score === 0 && game.balls === balls;
    },
    stage_clear_and_advance(game) {
      game.start();
      game.launch();
      game.score = game.stage.goal;
      game.step(P.step);
      if (game.phase !== 'playing') return false;
      game.strikes = game.stage.strikeGoal;
      game.step(P.step);
      return stateFor(game).result === 'win' && apply(game, 'next_level') &&
        game.level === 1 && game.score === 0 && stateFor(game).phase === 'playing';
    },
  };
  return Object.fromEntries(Object.entries(tests).map(([name, check]) => {
    try {
      const pass = Boolean(check(new Pinball()));
      return [name, { pass, detail: pass ? 'Verified in an isolated simulation.' : 'The simulation returned an unexpected state.' }];
    } catch (error) {
      return [name, { pass: false, detail: String(error) }];
    }
  }));
}

drawHud();
renderer.draw(table, 0, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('deluxe-arcade-pinball');
