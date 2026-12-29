import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FIELD, FLIGHT, MODES, SECTORS, clamp } from './config.js';
import { Game } from './game.js';
import { Renderer } from './renderer.js';
import { FlightAudio } from './audio.js';

const STORAGE_SLOT = 'star-frontier-war.records.v2';
const PHASES = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const PILOT = 'player-1';
const MOVEMENT = new Map([
  ['ArrowLeft', [-1, 0]], ['a', [-1, 0]], ['ArrowRight', [1, 0]], ['d', [1, 0]],
  ['ArrowUp', [0, -1]], ['w', [0, -1]], ['ArrowDown', [0, 1]], ['s', [0, 1]],
]);
const game = new Game();

function bridgeState(simulation) {
  const phase = PHASES[simulation.phase];
  const { x, y } = simulation.player;
  return {
    selfId: PILOT,
    players: { [PILOT]: { connected: true, x: phase === 'ready' ? 0 : x, z: phase === 'ready' ? 0 : y } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function bridgeStats(simulation) {
  return {
    tick: simulation.tick,
    score: simulation.score,
    level: simulation.level + 1,
    wave: simulation.wave + 1,
    kills: simulation.kills,
    hull: simulation.player.hull,
    power: simulation.player.power,
    combo: simulation.combo,
  };
}

function runSelfTests() {
  const checks = {};
  function verify(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test(new Game())), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: error.message };
    }
  }

  verify('readyContract', 'Ready reports a connected player, zero coordinates and no result.', sim => {
    const state = bridgeState(sim);
    return state.phase === 'ready' && state.result === null && state.selfId === PILOT &&
      state.players[PILOT].connected && state.players[PILOT].x === 0 && state.players[PILOT].z === 0;
  });
  verify('liveTick', 'Only playing simulation advances tick. Reading stats and stepping while paused preserve it.', sim => {
    sim.start();
    sim.step(1 / 60);
    const tick = bridgeStats(sim).tick;
    sim.phase = 'paused';
    sim.step(1 / 60);
    return tick === 1 && bridgeStats(sim).tick === tick && bridgeState(sim).phase === 'paused';
  });
  verify('pilotAndTurrets', 'Steering clamps coordinates and launches a pair of live plasma bolts.', sim => {
    sim.start();
    sim.move(-500, 1000);
    sim.step(1 / 30);
    const { x, z } = bridgeState(sim).players[PILOT];
    return x < FIELD.width / 2 && x >= 25 && z > FIELD.height - 112 && z <= FIELD.height - 54 &&
      sim.shots.length === 2 && sim.shots.every(shot => shot.friendly);
  });
  verify('fleetAndScoring', 'A deployed formation takes projectile damage and awards points for a kill.', sim => {
    sim.start();
    sim.deploy();
    sim.advanceEnemies(1 / 60);
    const target = sim.enemies[0];
    sim.shots.push({ x: target.x, y: target.y, vx: 0, vy: 0, r: 4, friendly: true, damage: 20 });
    sim.advanceShots(1 / 60);
    return target.hp <= 0 && sim.score > 0 && sim.kills === 1 && sim.combo === 1;
  });
  verify('plasmaUpgrade', 'Collecting a core upgrades turret power and removes the pickup.', sim => {
    sim.start();
    sim.drops.push({ x: sim.player.x, y: sim.player.y, r: 16, age: 0 });
    sim.advanceDrops(1 / 60);
    return sim.player.power === 2 && sim.drops.length === 0 && sim.score === 150;
  });
  verify('damageAndLoss', 'Invulnerability blocks repeat hits and hull depletion reports loss.', sim => {
    sim.start();
    sim.damage(0, 0);
    sim.damage(0, 0);
    if (sim.player.hull !== FLIGHT.hull - 1) return false;
    for (let i = 0; i < FLIGHT.hull - 1; i++) {
      sim.player.immunity = 0;
      sim.damage(0, 0);
    }
    return bridgeState(sim).result === 'loss' && bridgeState(sim).phase === 'loss';
  });
  verify('guardianAndProgression', 'Defeating a guardian reports win and opening the next sector carries upgrades and score.', sim => {
    sim.start();
    sim.wave = sim.sector.waves.length - 1;
    sim.deploy();
    sim.player.power = 3;
    sim.destroy(sim.enemies[0]);
    const score = sim.score;
    return bridgeState(sim).result === 'win' && sim.next() && sim.level === 1 &&
      sim.player.power === 3 && sim.score === score && bridgeState(sim).phase === 'playing';
  });
  return checks;
}

window.__omGame = {
  getState: () => bridgeState(game),
  getStats: () => bridgeStats(game),
  sendAction,
  runSelfTests,
};

const find = id => document.getElementById(id);
const field = find('field');
const title = find('title-screen');
const hud = find('hud');
const overlay = find('flight-overlay');
const selector = find('sector-select');
const sound = find('sound');
const pause = find('pause');
const continueButton = find('continue');
const retry = find('retry');
const weapon = find('weapon');
const hull = find('hull');
const score = find('score');
const bossMeter = find('boss-meter');
const bossHealth = find('boss-health');
const keyboard = new Set();
const renderer = new Renderer(field);
const audio = new FlightAudio();
let pointer = null;
let muted = false;
let best = 0;
let overlayAction = 'resume';

try {
  const records = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
  if (Number.isFinite(records?.best)) best = records.best;
  muted = records?.muted === true;
} catch {
  // The host may disable browser storage for embedded previews.
}

const digits = number => String(number).padStart(6, '0');
const sectorNumber = index => String(index + 1).padStart(2, '0');

function saveRecord() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ best, muted }));
  } catch {
    // Keep scores in memory when browser storage is unavailable.
  }
}

function setSound() {
  audio.setMuted(muted);
  sound.setAttribute('aria-pressed', String(!muted));
  sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  find('sound-label').textContent = muted ? 'MUTED' : 'SOUND';
}

function updateSelection() {
  selector.value = String(game.level);
  find('mission-name').textContent = game.sector.name;
  find('sector-index').textContent = 'SECTOR ' + sectorNumber(game.level) + ' / ' + SECTORS.length;
  find('patrol').setAttribute('aria-pressed', String(game.mode === 'patrol'));
  find('veteran').setAttribute('aria-pressed', String(game.mode === 'veteran'));
  find('best').textContent = digits(best);
}

function updateMeter(element, value) {
  if (Number(element.getAttribute('aria-valuenow')) === value && element.dataset.drawn) return;
  element.dataset.drawn = 'yes';
  element.setAttribute('aria-valuenow', String(value));
  Array.from(element.children).forEach((segment, index) => segment.classList.toggle('live', index < value));
}

function updateFlight() {
  const level = 'SECTOR ' + sectorNumber(game.level);
  const boss = game.enemies.find(enemy => enemy.type === 'boss');
  const wave = boss ? 'GUARDIAN' : game.wave >= 0 ? 'FLEET ' + (game.wave + 1) + ' / ' + game.sector.waves.length : 'APPROACH';
  const set = (element, value) => {
    if (element.textContent !== value) element.textContent = value;
  };
  set(score, digits(game.score));
  set(find('flight-sector'), level);
  set(find('flight-wave'), wave);
  updateMeter(hull, game.player.hull);
  updateMeter(weapon, game.player.power);
  bossMeter.hidden = !boss;
  if (boss) {
    set(find('boss-name'), game.sector.boss.toUpperCase());
    bossHealth.value = Math.max(0, boss.hp) / boss.maxHp;
  }
}

function clearInput() {
  keyboard.clear();
  if (pointer && field.hasPointerCapture(pointer.id)) field.releasePointerCapture(pointer.id);
  pointer = null;
}

function showPhase() {
  const phase = game.phase;
  title.hidden = phase !== 'title';
  hud.hidden = phase === 'title';
  pause.hidden = phase !== 'playing';
  overlay.hidden = phase === 'title' || phase === 'playing';
  if (phase === 'title') updateSelection();
  else updateFlight();
  if (overlay.hidden) return;

  const won = phase === 'victory';
  const paused = phase === 'paused';
  const last = game.level === SECTORS.length - 1;
  overlayAction = paused ? 'resume' : won ? (last ? 'title' : 'next_level') : 'restart';
  find('overlay-tag').textContent = game.sector.name.toUpperCase();
  find('overlay-title').textContent = paused ? 'Flight paused' : won ? (last ? 'Frontier secured' : 'Sector cleared') : 'Cruiser lost';
  find('overlay-detail').textContent = paused ? 'Resume when ready.' : 'Score ' + digits(game.score) + '  ·  ' + game.kills + ' ships down';
  continueButton.textContent = paused ? 'RESUME' : won ? (last ? 'MISSION SELECT' : 'NEXT SECTOR') : 'TRY AGAIN';
  retry.hidden = !paused && !won;
  find('menu').hidden = won && last;
  continueButton.focus({ preventScroll: true });
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  if (!input) return false;
  const type = input.type ?? input.action;
  const args = input.payload ?? input;
  switch (type) {
    case 'start':
    case 'restart': {
      const level = Number.isInteger(args.level) ? clamp(args.level - 1, 0, SECTORS.length - 1) : game.level;
      const mode = Object.hasOwn(MODES, args.mode) ? args.mode : game.mode;
      game.start(level, mode);
      break;
    }
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (!game.next()) return false;
      break;
    case 'title':
      game.reset(game.level, game.mode);
      break;
    case 'select_level':
      if (game.phase !== 'title' || !Number.isInteger(args.level)) return false;
      game.reset(clamp(args.level - 1, 0, SECTORS.length - 1), game.mode);
      break;
    case 'select_mode':
      if (game.phase !== 'title' || !Object.hasOwn(MODES, args.mode)) return false;
      game.reset(game.level, args.mode);
      break;
    case 'move':
    case 'drag':
    case 'aim':
      return game.move(args.x, args.y ?? args.z);
    case 'fire':
      return game.phase === 'playing';
    default:
      return false;
  }

  clearInput();
  if (['start', 'restart', 'next_level', 'title'].includes(type)) renderer.clearEffects();
  if (['start', 'restart', 'next_level', 'resume'].includes(type)) {
    audio.unlock();
    if (type !== 'resume') audio.play('launch');
  }
  showPhase();
  return true;
}

function relativePoint(event) {
  const bounds = field.getBoundingClientRect();
  return {
    x: (event.clientX - bounds.left) * FIELD.width / bounds.width,
    y: (event.clientY - bounds.top) * FIELD.height / bounds.height,
  };
}

field.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  const point = relativePoint(event);
  pointer = { id: event.pointerId, x: game.target.x - point.x, y: game.target.y - point.y };
  field.setPointerCapture(event.pointerId);
  audio.unlock();
});

field.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const point = relativePoint(event);
  game.move(point.x + pointer.x, point.y + pointer.y);
});

for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  field.addEventListener(type, event => {
    if (pointer?.id === event.pointerId) pointer = null;
  });
}

window.addEventListener('keydown', event => {
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (game.phase === 'playing' && MOVEMENT.has(key)) {
    event.preventDefault();
    keyboard.add(key);
  }
  if (!event.repeat && (key === 'Escape' || key === 'p')) {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
});
window.addEventListener('keyup', event => keyboard.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key));
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

for (const [index, sector] of SECTORS.entries()) {
  selector.add(new Option(sectorNumber(index) + ' · ' + sector.name, index));
}
function selectLevel(index) {
  const wrapped = (index + SECTORS.length) % SECTORS.length;
  sendAction({ type: 'select_level', level: wrapped + 1 });
}
selector.addEventListener('change', () => selectLevel(Number(selector.value)));
find('previous').addEventListener('click', () => selectLevel(game.level - 1));
find('following').addEventListener('click', () => selectLevel(game.level + 1));
for (const mode of Object.keys(MODES)) find(mode).addEventListener('click', () => sendAction({ type: 'select_mode', mode }));
find('play').addEventListener('click', () => sendAction('start'));
pause.addEventListener('click', () => sendAction('pause'));
continueButton.addEventListener('click', () => sendAction(overlayAction));
retry.addEventListener('click', () => sendAction('restart'));
find('menu').addEventListener('click', () => sendAction('title'));
sound.addEventListener('click', () => {
  muted = !muted;
  setSound();
  if (!muted) audio.unlock();
  saveRecord();
});

new ResizeObserver(() => renderer.resize()).observe(field);
setSound();
showPhase();

let previousTime = 0;
function frame(now) {
  const dt = previousTime ? clamp((now - previousTime) / 1000, 0, FLIGHT.maxStep) : 0;
  previousTime = now;
  if (game.phase === 'playing') {
    let dx = 0;
    let dy = 0;
    for (const key of keyboard) {
      const [x, y] = MOVEMENT.get(key);
      dx += x;
      dy += y;
    }
    const length = Math.hypot(dx, dy);
    if (length > 0) {
      const distance = FLIGHT.keyboardSpeed * dt / length;
      game.move(game.target.x + dx * distance, game.target.y + dy * distance);
    }
    game.step(dt);
    const events = game.drainEvents();
    renderer.ingest(events);
    for (const event of events) audio.play(event.type, event.power);
    if (game.score > best) {
      best = game.score;
      if (game.phase !== 'playing' || events.some(event => event.points || event.label)) saveRecord();
    }
    if (game.phase === 'playing') updateFlight();
    else {
      clearInput();
      showPhase();
    }
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('star-frontier-war');
