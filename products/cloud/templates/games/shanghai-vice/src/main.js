import { bootstrapGameSdk } from './sdk.js';
import { DRIVERS, MODES, ROAD, STAGES, TUNING } from './config.js';
import { advance, command, createGame, stateOf, statsOf } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const stage = byId('stage');
const mode = byId('mode');
const canvas = byId('world');
const audio = createAudio();
const keys = new Set();
const touches = new Map();
const remote = {};
let game = createGame();
let renderer;
let visiblePhase;
let visibleLevel;

const driveCodes = {
  KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down',
  KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
};
const gameCodes = { KeyF: 'interact', KeyV: 'transform', Digit5: 'fire', Numpad5: 'fire', Tab: 'switch' };
const aliases = {
  enter: 'interact', hijack: 'interact', mecha: 'transform', beam: 'fire',
  switch_protagonist: 'switch', swap: 'switch', accelerate: 'up', brake: 'down',
  steer_left: 'left', steer_right: 'right', shoot: 'fire',
};

function clearInput() {
  keys.clear();
  touches.clear();
  for (const name of Object.keys(remote)) delete remote[name];
  game.player.aim = false;
  game.player.aimX = null;
}

function openRun(level, type, phase = 'playing') {
  clearInput();
  game = createGame(level, type, phase);
  stage.value = String(level);
  mode.value = type;
  visiblePhase = undefined;
  visibleLevel = undefined;
  updateSelection();
  if (phase === 'playing') {
    audio.unlock();
    audio.effect('start');
  }
  syncView();
  telemetry();
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data || typeof data.type !== 'string') return false;
  const name = aliases[data.type] ?? data.type;
  switch (name) {
    case 'start': {
      const requested = Number(data.level);
      const level = Number.isInteger(requested) && requested >= 1 && requested <= STAGES.length ?
        requested - 1 : Number(stage.value);
      const type = Object.hasOwn(MODES, data.mode) ? data.mode : mode.value;
      openRun(level, type);
      return true;
    }
    case 'restart': openRun(game.level, game.mode); return true;
    case 'next_level':
      if (game.level >= STAGES.length - 1) return false;
      openRun(game.level + 1, game.mode);
      return true;
    case 'title': openRun(game.level, game.mode, 'title'); return true;
    case 'pause':
    case 'resume':
      if (!command(game, name)) return false;
      clearInput();
      syncView();
      return true;
    case 'move':
      if (game.phase !== 'playing') return false;
      for (const direction of ['up', 'down', 'left', 'right']) remote[direction] = !!data[direction];
      return true;
    case 'up':
    case 'down':
    case 'left':
    case 'right':
      if (game.phase !== 'playing') return false;
      remote[name] = data.pressed !== false && data.active !== false;
      return true;
    case 'aim':
      if (!command(game, name)) return false;
      if (Number.isFinite(data.x)) game.player.aimX = data.x;
      return true;
    default: return command(game, name);
  }
}

function runSelfTests() {
  const checks = {};
  function check(name, detail, verify) {
    try { checks[name] = { pass: !!verify(), detail }; }
    catch (error) { checks[name] = { pass: false, detail: error.message }; }
  }
  const fixture = () => createGame(0, 'story', 'playing');
  check('bridgePhases', 'Ready, paused, playing, win and loss use the public phase and result values.', () => {
    const run = fixture();
    if (!command(run, 'pause') || stateOf(run).phase !== 'paused') return false;
    if (!command(run, 'resume') || stateOf(run).phase !== 'playing') return false;
    return [['title', 'ready', null], ['victory', 'win', 'win'], ['gameover', 'loss', 'loss']].every(([phase, publicPhase, result]) => {
      run.phase = phase;
      const state = stateOf(run);
      return state.phase === publicPhase && state.result === result && state.players[state.selfId].connected;
    });
  });
  check('liveTick', 'Only advancing an active run changes simulation tick and player position.', () => {
    const run = fixture();
    const before = statsOf(run).tick;
    advance(run, .016, { up: true, right: true });
    const active = statsOf(run).tick === before + 1 && stateOf(run).players['player-1'].z < 0;
    command(run, 'pause');
    advance(run, .016, { up: true });
    return active && statsOf(run).tick === before + 1;
  });
  check('stageEscalation', 'Ten unique routes increase pressure and end at six stars.', () => {
    const finale = createGame(9, 'pursuit');
    return STAGES.length === 10 && new Set(STAGES.map(item => item.lanes.join())).size === 10 &&
      finale.heat === 6 && finale.finish < fixture().finish && finale.time < STAGES[9].time;
  });
  check('driverAndVehicle', 'A protagonist can hand off, step out and re-enter a nearby vehicle.', () => {
    const run = fixture();
    command(run, 'switch');
    command(run, 'interact');
    if (run.player.form !== 'foot') return false;
    command(run, 'interact');
    return run.player.form === 'car' && run.player.driver === 1 && run.entities.some(item => item.type === 'parked' && item.dead);
  });
  check('mechaAndBeam', 'Mecha mode uses charge and an aimed beam disables a target.', () => {
    const run = fixture();
    const target = { type: 'barrier', x: run.player.x, z: -28, speed: 0 };
    run.entities.unshift(target);
    command(run, 'transform');
    const transformed = run.player.form === 'mecha' && run.charge < 66;
    command(run, 'aim');
    command(run, 'fire');
    const hit = target.dead && statsOf(run).disabled === 1;
    command(run, 'transform');
    return transformed && hit && run.player.form === 'car';
  });
  check('gatesAndCombo', 'Two consecutive checkpoints increase score and combo.', () => {
    const run = fixture();
    for (const marker of run.gates.slice(0, 2)) {
      run.player.x = marker.x;
      run.player.z = marker.z - 1;
      advance(run, .016, {});
    }
    return run.cleared === 2 && run.combo === 2 && run.score > 500;
  });
  check('raceOutcomes', 'A qualified finish wins and a depleted timer loses.', () => {
    const win = fixture(), loss = fixture();
    win.player.z = win.finish - 1;
    win.nextGate = win.gates.length;
    win.cleared = STAGES[0].need;
    loss.time = .001;
    advance(win, .016, {});
    advance(loss, .016, {});
    return stateOf(win).result === 'win' && stateOf(loss).result === 'loss';
  });
  return checks;
}

window.__omGame = { getState: () => stateOf(game), getStats: () => statsOf(game), sendAction, runSelfTests };

function updateSelection() {
  const index = Number(stage.value);
  const selection = STAGES[index];
  byId('brief').textContent = selection.brief;
  document.querySelector('.button-end').textContent = String(index + 1).padStart(2, '0') + ' / ' + STAGES.length;
  document.documentElement.style.setProperty('--amber', selection.hue);
}

function syncSound() {
  for (const id of ['sound', 'sound-race']) {
    const toggle = byId(id);
    toggle.textContent = audio.isMuted() ? 'Sound off' : 'Sound on';
    toggle.setAttribute('aria-pressed', String(audio.isMuted()));
  }
}

function syncView() {
  if (visiblePhase === game.phase && visibleLevel === game.level) return;
  const previous = visiblePhase;
  visiblePhase = game.phase;
  visibleLevel = game.level;
  const phase = stateOf(game).phase;
  const title = phase === 'ready';
  const playing = phase === 'playing';
  const paused = phase === 'paused';
  document.body.dataset.phase = phase;
  byId('title-panel').hidden = !title;
  byId('hud').hidden = title;
  byId('overlay').hidden = title || playing;
  byId('touch').hidden = !playing;
  byId('dock').hidden = paused || phase === 'win' || phase === 'loss';
  byId('district').textContent = STAGES[game.level].district.toUpperCase();
  byId('mission-name').textContent = STAGES[game.level].name;
  byId('heat-value').textContent = game.heat + ' / 6 STARS';
  [...byId('heat-marks').children].forEach((mark, i) => mark.classList.toggle('lit', i < game.heat));
  const route = STAGES[game.level].lanes.map(lane => {
    const mark = document.createElement('i');
    mark.style.setProperty('--lane', lane);
    return mark;
  });
  byId('route').replaceChildren(...route);
  if (phase === 'win' || phase === 'loss') {
    clearInput();
    if (previous === 'playing') audio.effect(phase);
  }
  if (title || playing) return;
  const last = game.level === STAGES.length - 1;
  byId('overlay-caption').textContent = paused ? 'RUN PAUSED' : 'STAGE ' + String(game.level + 1).padStart(2, '0');
  byId('overlay-title').textContent = paused ? 'On hold' : phase === 'win' ? (last ? 'Bund Outlaw' : 'Run clear') : 'Run ended';
  byId('overlay-sub').textContent = paused ? STAGES[game.level].name + ' · ' + MODES[game.mode].name : game.reason;
  byId('overlay-stats').textContent = paused ? '' : game.score.toLocaleString() + ' SCORE  /  ' + game.cleared + ' GATES';
  byId('overlay-main').textContent = paused ? 'Resume run' : phase === 'win' ? (last ? 'Back to garage' : 'Next stage') : 'Try again';
  byId('retry').hidden = phase === 'loss';
  byId('garage').hidden = phase === 'win' && last;
  byId('overlay-main').focus();
}

function show(id, text) {
  const element = byId(id);
  if (element.textContent !== text) element.textContent = text;
}
function telemetry() {
  const stats = statsOf(game);
  const driver = DRIVERS[game.player.driver];
  show('pilot', driver.name.toUpperCase() + ' / ' + driver.role.toUpperCase());
  show('form', ['On foot', 'Street mode', 'Mecha mode'][stats.form]);
  show('gates', stats.gates + ' / ' + STAGES[game.level].need + ' GATES');
  show('timer', Math.floor(stats.time / 60) + ':' + String(stats.time % 60).padStart(2, '0') + ' LEFT');
  show('speed', String(stats.speed).padStart(3, '0'));
  show('score', String(stats.score).padStart(5, '0'));
  byId('armor').value = stats.armor;
  byId('charge').value = stats.charge;
  [...byId('route').children].forEach((mark, i) => {
    mark.classList.toggle('done', i < game.nextGate);
    mark.classList.toggle('current', i === game.nextGate);
  });
}

stage.replaceChildren(...STAGES.map((item, i) => new Option(String(i + 1).padStart(2, '0') + '  ' + item.name, i)));
mode.replaceChildren(...Object.entries(MODES).map(([value, item]) => new Option(item.name, value)));
for (const picker of [stage, mode]) picker.addEventListener('change', () => openRun(Number(stage.value), mode.value, 'title'));
byId('play').addEventListener('click', () => sendAction('start'));
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('garage').addEventListener('click', () => sendAction('title'));
byId('retry').addEventListener('click', () => sendAction('restart'));
byId('overlay-main').addEventListener('click', () => {
  const phase = stateOf(game).phase;
  sendAction(phase === 'paused' ? 'resume' : phase === 'win' ? (game.level < STAGES.length - 1 ? 'next_level' : 'title') : 'restart');
});
for (const id of ['sound', 'sound-race']) byId(id).addEventListener('click', () => { audio.toggle(); syncSound(); });
window.addEventListener('keydown', event => {
  if (event.code === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    event.preventDefault();
    if (!event.repeat) sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (game.phase !== 'playing' || event.altKey || event.metaKey || event.ctrlKey) return;
  if (driveCodes[event.code]) {
    event.preventDefault();
    keys.add(event.code);
  }
  if (gameCodes[event.code]) {
    event.preventDefault();
    if (!event.repeat) sendAction(gameCodes[event.code]);
  }
});
window.addEventListener('keyup', event => keys.delete(event.code));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function aimAt(event) {
  const position = (event.clientX - canvas.getBoundingClientRect().left) / canvas.clientWidth;
  const range = Math.max(23, canvas.clientWidth / canvas.clientHeight * 25);
  sendAction({ type: 'aim', x: (position - .5) * range + game.player.x * .55 });
}
canvas.addEventListener('contextmenu', event => event.preventDefault());
canvas.addEventListener('pointerdown', event => {
  if (event.button === 2 && game.phase === 'playing') {
    canvas.setPointerCapture(event.pointerId);
    aimAt(event);
  }
  if (event.button === 0 && game.player.aim) sendAction('fire');
});
canvas.addEventListener('pointermove', event => {
  if (game.player.aim) aimAt(event);
});
for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(event, input => {
    if (input.button === 2 || !(input.buttons & 2)) sendAction('release_aim');
  });
}
for (const button of document.querySelectorAll('[data-hold]')) {
  button.addEventListener('pointerdown', event => {
    event.preventDefault();
    button.setPointerCapture(event.pointerId);
    touches.set(event.pointerId, button.dataset.hold);
  });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    button.addEventListener(event, pointer => touches.delete(pointer.pointerId));
  }
}
for (const button of document.querySelectorAll('[data-command]')) {
  button.addEventListener('click', () => sendAction(button.dataset.command));
}

updateSelection();
syncSound();
syncView();
try { renderer = createRenderer(canvas, byId('popups')); }
catch { byId('render-status').hidden = false; }
let lastTime;
let hudTime = 0;
function frame(now) {
  const dt = lastTime === undefined ? 0 : Math.min(TUNING.maxDt, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  if (game.phase === 'playing') {
    const input = { ...remote };
    for (const code of keys) input[driveCodes[code]] = true;
    for (const direction of touches.values()) input[direction] = true;
    advance(game, dt, input);
  }
  const events = game.events.splice(0);
  if (events.length) {
    renderer?.feedback(events);
    for (const event of events) audio.effect(event.type);
  }
  syncView();
  if (now - hudTime > 55) {
    telemetry();
    hudTime = now;
  }
  audio.update(game);
  renderer?.draw(game, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('shanghai-vice');
