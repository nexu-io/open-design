import { bootstrapGameSdk } from './sdk.js';
import { HEIGHT, MODES, STAGES, TUNING, UPGRADES, WIDTH } from './config.js';
import { Game, clamp } from './game.js';
import { Renderer } from './renderer.js';
import { ArenaAudio } from './audio.js';

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'arena', 'title', 'stage', 'mode', 'play', 'hud', 'wave', 'score', 'health', 'hull', 'scrap',
  'pause', 'mute', 'controls', 'boost', 'rocket', 'announcement', 'result', 'dialog-kicker',
  'dialog-title', 'dialog-detail', 'upgrades', 'continue', 'restart', 'menu',
].map(id => [id, byId(id)]));

const audio = new ArenaAudio();
const renderer = new Renderer(ui.arena);
const game = new Game({
  onEvent(type, at, value) {
    if (type === 'start') renderer.clear();
    renderer.event(type, at, value);
    audio.event(type);
  },
});
const keys = new Set();
let pointer = null;
let bridgeDrive = { x: 0, y: 0 };
let shownState = '';
let shownLevel = 0;
let resultAction = '';
let lastFrame = 0;

function option(select, label, value) {
  const choice = document.createElement('option');
  choice.value = value;
  choice.textContent = label;
  select.append(choice);
}

const waveNumber = n => String(n).padStart(2, '0');
STAGES.forEach(({ name }, index) => option(ui.stage, waveNumber(index + 1) + ' / ' + name, index + 1));
Object.entries(MODES).forEach(([key, mode]) => option(ui.mode, mode.label, key));
ui.stage.addEventListener('change', () => { game.selected = Number(ui.stage.value); game.level = game.selected; });
ui.mode.addEventListener('change', () => { game.mode = ui.mode.value; });

const upgradeButtons = Object.fromEntries(Object.entries(UPGRADES).map(([key, spec]) => {
  const button = document.createElement('button');
  button.type = 'button';
  const name = document.createElement('strong');
  const description = document.createElement('small');
  const cost = document.createElement('b');
  name.textContent = spec.name;
  description.textContent = spec.description;
  button.append(name, description, cost);
  button.addEventListener('click', () => sendAction('upgrade_' + key));
  ui.upgrades.append(button);
  return [key, { button, cost }];
}));

function updateGarage() {
  for (const [key, spec] of Object.entries(UPGRADES)) {
    const rank = game.upgrades[key];
    const price = spec.cost + rank * 2;
    const { button, cost } = upgradeButtons[key];
    cost.textContent = rank === TUNING.maxUpgrade ? 'MAX RANK' : price + ' SCRAP · RANK ' + rank;
    button.disabled = rank === TUNING.maxUpgrade || game.scrap < price;
  }
  ui['dialog-detail'].textContent = game.scrap + ' scrap available for upgrades';
}

function refreshScreen() {
  const { state, level } = game;
  if (state === shownState && level === shownLevel) return;
  const previous = shownState;
  shownState = state;
  shownLevel = level;
  const inRun = state !== 'title';
  const garage = state === 'victory' && level < STAGES.length;
  ui.title.hidden = inRun;
  ui.hud.hidden = !inRun;
  ui.controls.hidden = state !== 'playing';
  ui.result.hidden = state === 'title' || state === 'playing';
  ui.upgrades.hidden = !garage;
  ui.pause.disabled = state !== 'playing';
  ui.pause.hidden = state !== 'playing';
  ui.wave.textContent = 'WAVE ' + waveNumber(level);
  if (!inRun) {
    ui.stage.value = game.selected;
    ui.mode.value = game.mode;
    if (previous) ui.play.focus({ preventScroll: true });
    return;
  }
  if (ui.result.hidden) return;
  const layouts = {
    paused: ['PIT STOP', 'Paused', STAGES[level - 1].name + ' · Wave ' + level, 'Resume', 'resume'],
    victory: garage
      ? ['WAVE ' + waveNumber(level) + ' CLEARED', 'Pit Garage', '', 'Next Wave', 'next_level']
      : ['CIRCUIT COMPLETE', 'King of the Pit', game.score.toLocaleString() + ' points · ' + game.wrecks + ' wrecks', 'Run Again', 'restart'],
    gameover: ['WAVE ' + waveNumber(level), 'Rig Wrecked', game.score.toLocaleString() + ' points · ' + game.wrecks + ' wrecks', 'Try Again', 'restart'],
  };
  const [kicker, headline, detail, label, action] = layouts[state];
  ui['dialog-kicker'].textContent = kicker;
  ui['dialog-title'].textContent = headline;
  ui['dialog-detail'].textContent = detail;
  ui.continue.textContent = label;
  ui.restart.hidden = action === 'restart';
  resultAction = action;
  if (garage) updateGarage();
  ui.continue.focus({ preventScroll: true });
}

function ability(button, charge, duration) {
  button.classList.toggle('is-charging', charge > 0);
  button.style.setProperty('--cooldown', 100 * charge / duration + '%');
  button.querySelector('small').textContent = charge > 0 ? charge.toFixed(1) + 's' : 'READY';
}

function refreshHud() {
  if (game.state === 'title') {
    ui.announcement.hidden = true;
    return;
  }
  const { score, health, maxHealth, scrap, boost, rocket } = game.stats();
  ui.score.textContent = String(score).padStart(6, '0');
  ui.hull.textContent = Math.ceil(health) + ' HULL';
  ui.scrap.textContent = scrap + ' SCRAP';
  ui.health.setAttribute('aria-valuemax', String(maxHealth));
  ui.health.setAttribute('aria-valuenow', String(Math.ceil(health)));
  ui.health.style.setProperty('--health', 100 * health / maxHealth + '%');
  ui.health.classList.toggle('low', health < maxHealth * 0.32);
  ability(ui.boost, boost, TUNING.boostCooldown);
  ability(ui.rocket, rocket, TUNING.rocketCooldown - game.upgrades.rockets * 0.55);
  ui.announcement.hidden = game.state !== 'playing' || game.announce <= 0;
  if (!ui.announcement.hidden) {
    ui.announcement.firstElementChild.textContent = 'WAVE ' + waveNumber(game.level);
    ui.announcement.lastElementChild.textContent = STAGES[game.level - 1].name;
    ui.announcement.style.opacity = Math.min(1, game.announce * 3);
  }
}

function releaseInput() {
  if (pointer && ui.arena.hasPointerCapture(pointer.id)) ui.arena.releasePointerCapture(pointer.id);
  pointer = null;
  keys.clear();
  bridgeDrive = { x: 0, y: 0 };
}

function sendAction(raw) {
  const action = typeof raw === 'string' ? raw : raw?.type ?? raw?.action;
  if (typeof action !== 'string') return false;
  if (action === 'drive' || action === 'steer') {
    if (game.state !== 'playing' || typeof raw !== 'object') return false;
    if (!Number.isFinite(raw.x) || !Number.isFinite(raw.y)) return false;
    bridgeDrive = { x: clamp(raw.x, -1, 1), y: clamp(raw.y, -1, 1) };
    return true;
  }
  if (action.startsWith('upgrade_')) {
    const applied = game.upgrade(action.slice(8));
    if (applied) { updateGarage(); refreshHud(); }
    return applied;
  }
  if (action === 'mute') {
    const muted = audio.toggle();
    ui.mute.setAttribute('aria-pressed', String(muted));
    ui.mute.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
    ui.mute.title = muted ? 'Unmute (M)' : 'Mute (M)';
    return true;
  }
  const oldState = game.state;
  const applied = game.action(action);
  if (applied && (game.state !== oldState || action === 'restart')) releaseInput();
  if (applied && action === 'title') renderer.clear();
  if (applied) { refreshScreen(); refreshHud(); }
  return applied;
}

function runSelfTests() {
  const tests = {};
  const check = (name, validate) => {
    try {
      const pass = Boolean(validate());
      tests[name] = { pass, detail: pass ? 'Passed' : 'Unexpected simulation result' };
    } catch (error) {
      tests[name] = { pass: false, detail: String(error) };
    }
  };

  check('stageProgression', () => STAGES.length === 10 && STAGES.every(stage => stage.groups.every(group =>
    group.length >= 1 && group.length <= 3)) && STAGES[9].groups.flat().includes('monster'));
  check('startPauseResume', () => {
    const sample = new Game();
    if (!sample.action('start') || !sample.action('pause')) return false;
    const start = sample.player.x;
    sample.update(1 / 60, { x: 1, y: 0 });
    return sample.player.x === start && sample.action('resume') && sample.state === 'playing';
  });
  check('driftAndArenaBounds', () => {
    const sample = new Game();
    sample.action('start');
    sample.delay = 10;
    for (let frame = 0; frame < 150; frame++) sample.update(1 / 60, { x: 1, y: 1 });
    return sample.player.x > WIDTH / 2 && sample.player.x < 342 && sample.player.y < 614;
  });
  check('nitroImpact', () => {
    const sample = new Game();
    sample.action('start');
    sample.spawnGroup();
    const [rival, nearby] = sample.enemies;
    const before = nearby.hp;
    Object.assign(nearby, { x: rival.x + 60, y: rival.y });
    Object.assign(sample.player, { x: rival.x, y: rival.y + 22, vy: -350 });
    if (!sample.action('boost') || sample.action('boost')) return false;
    sample.collide(sample.player, rival, true);
    return rival.stun > 0 && nearby.hp < before && nearby.vx > 0;
  });
  check('rocketAndScrap', () => {
    const sample = new Game();
    sample.action('start');
    sample.spawnGroup();
    const rival = sample.enemies[0];
    Object.assign(rival, { x: sample.player.x, y: sample.player.y - 33 });
    const before = sample.scrap;
    if (!sample.action('fire') || sample.action('fire')) return false;
    for (let frame = 0; frame < 18; frame++) sample.update(1 / 60);
    return rival.hp === 0 && sample.scrap > before;
  });
  check('waveClearAndUpgrade', () => {
    const sample = new Game();
    sample.action('start');
    sample.group = STAGES[0].groups.length;
    sample.update(1);
    return sample.state === 'victory' && sample.upgrade('armor') &&
      sample.player.maxHp > TUNING.hp && sample.action('next_level') && sample.level === 2;
  });
  check('lossAndCleanRestart', () => {
    const sample = new Game();
    sample.selected = 4;
    sample.action('start');
    sample.damage(sample.player, TUNING.hp);
    sample.update(1 / 60);
    return sample.state === 'gameover' && sample.action('restart') && sample.level === 4 &&
      sample.state === 'playing' && sample.player.hp === TUNING.hp && sample.score === 0;
  });
  return tests;
}


let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = { getState: () => __omStateObj(game.state), getStats: () => ({ ...game.stats(), tick: ++__omTick }), sendAction, runSelfTests };

for (const [id, action] of Object.entries({
  play: 'start', pause: 'pause', mute: 'mute', boost: 'boost', rocket: 'rocket', restart: 'restart', menu: 'title',
})) {
  ui[id].addEventListener('click', () => { audio.unlock(); sendAction(action); });
}
ui.continue.addEventListener('click', () => { audio.unlock(); sendAction(resultAction); });

function locationOnCanvas(event) {
  const rect = ui.arena.getBoundingClientRect();
  return { x: (event.clientX - rect.left) * WIDTH / rect.width, y: (event.clientY - rect.top) * HEIGHT / rect.height };
}
ui.arena.addEventListener('pointerdown', event => {
  if (game.state !== 'playing' || pointer || event.button !== 0) return;
  audio.unlock();
  pointer = { ...locationOnCanvas(event), id: event.pointerId, dx: 0, dy: 0 };
  ui.arena.setPointerCapture(event.pointerId);
});
ui.arena.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const at = locationOnCanvas(event);
  const dx = at.x - pointer.x;
  const dy = at.y - pointer.y;
  const divisor = Math.max(34, Math.hypot(dx, dy));
  pointer.dx = dx / divisor;
  pointer.dy = dy / divisor;
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  ui.arena.addEventListener(type, event => {
    if (pointer?.id === event.pointerId) pointer = null;
  });
}

const steeringKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight']);
window.addEventListener('keydown', event => {
  const { code, target } = event;
  if (target instanceof HTMLSelectElement) return;
  const playing = game.state === 'playing';
  if (playing && steeringKeys.has(code)) {
    event.preventDefault();
    keys.add(code);
    return;
  }
  const action = code === 'Escape' || code === 'KeyP' ? (game.state === 'paused' ? 'resume' : 'pause')
    : code === 'KeyM' ? 'mute'
    : playing && code === 'Space' ? 'boost'
    : playing && (code === 'KeyE' || code === 'KeyF') ? 'rocket' : null;
  if (!action || event.repeat) return;
  event.preventDefault();
  audio.unlock();
  sendAction(action);
});
window.addEventListener('keyup', event => {
  keys.delete(event.code);
  if (event.code === 'Space' && game.state === 'playing') event.preventDefault();
});
window.addEventListener('blur', releaseInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    releaseInput();
    sendAction('pause');
    audio.engine(0, false, false);
  }
  lastFrame = 0;
});

function inputVector() {
  if (pointer) return { x: pointer.dx, y: pointer.dy };
  if (!keys.size) return bridgeDrive;
  const right = keys.has('KeyD') || keys.has('ArrowRight');
  const left = keys.has('KeyA') || keys.has('ArrowLeft');
  const down = keys.has('KeyS') || keys.has('ArrowDown');
  const up = keys.has('KeyW') || keys.has('ArrowUp');
  return { x: Number(right) - Number(left), y: Number(down) - Number(up) };
}

function frame(timestamp) {
  const dt = lastFrame ? clamp((timestamp - lastFrame) / 1000, 0, 0.033) : 0;
  lastFrame = timestamp;
  if (dt > 0) {
    const input = inputVector();
    game.update(dt / 2, input);
    game.update(dt / 2, input);
  }
  if (game.state !== 'paused') renderer.update(dt, game);
  renderer.draw(game, pointer);
  audio.engine(Math.hypot(game.player.vx, game.player.vy), game.boost > 0, game.state === 'playing');
  const stateChanged = shownState !== game.state;
  if (shownState === 'playing' && stateChanged) releaseInput();
  refreshScreen();
  if (stateChanged || game.state === 'playing') refreshHud();
  requestAnimationFrame(frame);
}

refreshScreen();
refreshHud();
requestAnimationFrame(frame);
bootstrapGameSdk('battle-cars-arena');
