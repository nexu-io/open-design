import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { CARS, LANES, RACE, ROAD, STAGES, clamp } from './config.js';
import { DriftGame } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const STORAGE_SLOT = 'daily-drift-3d:v2';
const byId = id => document.getElementById(id);
const ui = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), element => [element.id, element]));
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const popupNames = { boost: 'Turbo', hit: 'Traffic hit', drift: 'Drift', close: 'Near miss', pass: 'Overtake' };

function load() {
  try { return JSON.parse(sdkStorage.getItem(STORAGE_SLOT)) || {}; }
  catch { return {}; }
}
const saved = load();
let muted = saved.muted === true;
const game = new DriftGame(saved.garage);
game.select(saved.level);
const audio = createAudio();
audio.setMuted(muted);

function save() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ garage: game.garage, level: game.level, muted })); }
  catch { /* Progress remains available for this session. */ }
}

let garageOpen = false;
let renderedView = '';
let renderer;
let pointer;

function showNotice(message) {
  ui.notice.textContent = message;
  ui.notice.hidden = false;
}

function setText(element, value) {
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function updateGarage(message = '') {
  const { cars, credits, equipped } = game.garage;
  setText(ui['garage-credits'], credits + ' CR');
  setText(ui.buy, 'Buy Kestrel · ' + RACE.cratePrice + ' CR');
  ui.buy.disabled = credits < RACE.cratePrice;
  setText(ui['garage-message'], message);
  ui.inventory.replaceChildren(...CARS.map((car, tier) => {
    const row = document.createElement('div');
    row.className = 'car-row';
    row.style.setProperty('--paint', car.trim);
    const info = document.createElement('div');
    info.className = 'car-info';
    const stripe = document.createElement('i');
    stripe.setAttribute('aria-hidden', 'true');
    const name = document.createElement('strong');
    name.textContent = car.name;
    const count = document.createElement('small');
    count.textContent = cars[tier] + ' owned · Tier ' + (tier + 1);
    info.append(stripe, name, count);
    const actions = document.createElement('div');
    actions.className = 'car-actions';
    const equip = document.createElement('button');
    equip.type = 'button';
    equip.textContent = tier === equipped ? 'Equipped' : 'Equip';
    equip.setAttribute('aria-label', car.name + ' · ' + equip.textContent);
    equip.disabled = cars[tier] === 0 || tier === equipped;
    equip.addEventListener('click', () => {
      if (game.equip(tier)) {
        save();
        updateGarage(car.name + ' equipped.');
        ui['garage-close'].focus({ preventScroll: true });
      }
    });
    actions.append(equip);
    if (tier < CARS.length - 1) {
      const merge = document.createElement('button');
      merge.type = 'button';
      merge.className = 'merge';
      merge.textContent = 'Merge ×2';
      merge.setAttribute('aria-label', 'Merge two ' + car.name + ' cars');
      merge.disabled = cars[tier] < 2;
      merge.addEventListener('click', () => {
        if (game.merge(tier)) {
          audio.effect('merge');
          save();
          updateGarage(CARS[tier + 1].name + ' unlocked and equipped.');
          ui['garage-close'].focus({ preventScroll: true });
        }
      });
      actions.append(merge);
    }
    row.append(info, actions);
    return row;
  }));
}

function updateView() {
  const view = garageOpen ? 'garage' : game.phase;
  ui.game.dataset.phase = phases[game.phase];
  ui['title-screen'].hidden = view !== 'title';
  ui['race-hud'].hidden = game.phase === 'title';
  ui['race-hud'].inert = game.phase !== 'playing';
  ui['pause-screen'].hidden = view !== 'paused';
  ui['result-screen'].hidden = view !== 'victory' && view !== 'gameover';
  ui['garage-screen'].hidden = !garageOpen;
  setText(ui['stage-meta'], 'STAGE ' + String(game.level + 1).padStart(2, '0') + ' / ' + STAGES.length + ' · ' + (game.garage.marks[game.level] ? 'CLEARED' : game.stage.area));
  setText(ui['stage-name'], game.stage.name);
  setText(ui['race-name'], game.stage.name);
  setText(ui.wallet, game.garage.credits + ' CR');
  setText(ui.sound, 'Sound ' + (muted ? 'off' : 'on'));
  ui.sound.setAttribute('aria-pressed', String(muted));
  if (view === 'gameover' || view === 'victory') {
    const won = view === 'victory';
    const last = game.level === STAGES.length - 1;
    setText(ui['result-kicker'], game.stage.name + ' · P' + game.rank + ' / 4');
    setText(ui['result-title'], won ? (last ? 'Crown won' : 'First place') : 'Race complete');
    setText(ui['result-score'], game.score.toLocaleString());
    setText(ui['result-time'], game.time.toFixed(1) + ' s');
    setText(ui['result-credits'], '+' + game.payout);
    setText(ui['result-primary'], won ? (last ? 'Stage select' : 'Next stage') : 'Try again');
    ui['result-replay'].hidden = !won;
  }
  if (view !== renderedView) {
    const focus = { garage: 'garage-close', paused: 'resume', victory: 'result-primary', gameover: 'result-primary' }[view];
    if (focus) byId(focus).focus({ preventScroll: true });
    if (view === 'title' && renderedView) ui.play.focus({ preventScroll: true });
    renderedView = view;
  }
}

const progress = ui['race-hud'].querySelector('.progress');
const progressFill = progress.firstElementChild;
function updateHud() {
  const stats = game.stats();
  const percent = Math.floor(clamp(stats.progress, 0, 1) * 100);
  setText(ui.rank, stats.rank);
  setText(ui.distance, Math.max(0, game.stage.length * RACE.metersPerUnit - stats.distance) + ' m to finish');
  setText(ui.speed, stats.speed);
  setText(ui.score, stats.score.toLocaleString());
  progressFill.style.transform = 'scaleX(' + stats.progress + ')';
  if (+progress.getAttribute('aria-valuenow') !== percent) progress.setAttribute('aria-valuenow', percent);
  ui.turbo.style.setProperty('--charge', stats.charge.toFixed(3));
  ui.turbo.disabled = stats.charge < 1 || game.phase !== 'playing';
  ui['race-hint'].hidden = game.time > 3.3 || game.phase !== 'playing';
  ui.game.classList.toggle('boosting', game.player.turbo > 0 && game.phase === 'playing');
}

function floatingScore(event) {
  const name = popupNames[event.type];
  if (!name) return;
  const popup = document.createElement('div');
  popup.className = 'popup';
  popup.dataset.type = event.type;
  const multiplier = event.combo > 1 ? ' · ×' + Math.min(5, event.combo) : '';
  popup.textContent = name + (event.points ? ' +' + event.points + multiplier : '');
  popup.style.top = (ui.popups.childElementCount % 3) * 18 + 'px';
  ui.popups.append(popup);
  popup.addEventListener('animationend', () => popup.remove(), { once: true });
}

function syncEvents(events) {
  for (const event of events) {
    audio.effect(event.type);
    floatingScore(event);
    if (event.type === 'win' || event.type === 'loss') {
      save();
      endDrag();
      updateView();
    }
  }
}

function endDrag() {
  if (!pointer) return;
  const { id } = pointer;
  pointer = undefined;
  if (ui.track.hasPointerCapture(id)) ui.track.releasePointerCapture(id);
}

function startRace(next = false) {
  endDrag();
  garageOpen = false;
  if (next) game.next();
  else game.start();
  audio.unlock();
  audio.effect('start');
  ui.popups.replaceChildren();
  updateView();
  updateHud();
  save();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

function toTitle(returnToGarage = false) {
  endDrag();
  garageOpen = returnToGarage;
  game.select(game.level);
  ui.popups.replaceChildren();
  updateView();
  updateHud();
  if (garageOpen) updateGarage();
}

function selectStage(level) {
  const index = (level + STAGES.length) % STAGES.length;
  game.select(index);
  updateView();
  save();
}

function runSelfTests() {
  const checks = {};
  const test = (name, detail, fn) => {
    try { checks[name] = { pass: Boolean(fn()), detail }; }
    catch { checks[name] = { pass: false, detail }; }
  };
  test('stageCatalog', 'Ten playable courses with legal pad lanes and increasing lengths.', () =>
    STAGES.length === 10 && STAGES.every((stage, index) => stage.pads.every(lane => LANES[lane] !== undefined)
      && (!index || stage.length > STAGES[index - 1].length)));
  test('liveTick', 'Only a playing simulation step advances the tick and distance.', () => {
    const sample = new DriftGame();
    sample.step(.02);
    if (sample.tick) return false;
    sample.start();
    sample.step(.02);
    sample.pause();
    sample.step(.02);
    return sample.stats().tick === 1 && sample.stats().tick === 1 && sample.player.z > 0;
  });
  test('steering', 'Steering moves the car and clamps it inside the road.', () => {
    const sample = new DriftGame();
    sample.start();
    sample.steer(99);
    for (let i = 0; i < 30; i++) sample.step(1 / 60);
    return sample.player.x > LANES[2] && sample.player.x <= ROAD.steeringLimit;
  });
  test('turboPad', 'Driving over a pad delivers turbo, charge and points once.', () => {
    const sample = new DriftGame();
    sample.start();
    const [pad] = sample.pads;
    Object.assign(sample.player, { x: pad.x, target: pad.x, z: pad.z - 3.3 });
    sample.step(.035);
    sample.step(.035);
    return pad.used && sample.boosts === 1 && sample.player.turbo > 0 && sample.player.charge > 0 && sample.score === 100;
  });
  test('trafficHit', 'Traffic contact cuts speed and records exactly one collision.', () => {
    const sample = new DriftGame();
    sample.start();
    const [traffic] = sample.traffic;
    Object.assign(sample.player, { x: traffic.x, target: traffic.x, z: traffic.z - 2.6 });
    sample.step(.035);
    sample.step(.035);
    return sample.hits === 1 && sample.player.speed < 24 && sample.player.impact > 0;
  });
  test('finishAndAdvance', 'First place rewards credits, later places lose, and next starts a clean course.', () => {
    const sample = new DriftGame();
    sample.start();
    sample.player.z = sample.stage.length - .15;
    sample.step(.035);
    if (sample.phase !== 'victory' || sample.payout <= 0) return false;
    sample.next();
    sample.player.z = sample.stage.length - .15;
    sample.rivals[0].z = sample.stage.length + 1;
    sample.step(.035);
    return sample.phase === 'gameover' && sample.level === 1 && sample.rank === 2 && sample.tick === 1;
  });
  test('garageMerge', 'Buying and merging two cars spends credits and equips the upgrade.', () => {
    const sample = new DriftGame();
    return sample.buy() && sample.merge(0) && sample.garage.cars[0] === 0
      && sample.garage.cars[1] === 1 && sample.garage.equipped === 1 && sample.garage.credits === 0;
  });
  return checks;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  switch (type) {
    case 'start':
    case 'restart': startRace(); return true;
    case 'next_level': startRace(true); return true;
    case 'pause': game.pause(); endDrag(); break;
    case 'resume': game.resume(); break;
    case 'left': game.shift(-1); break;
    case 'right': game.shift(1); break;
    case 'steer': game.steer(action.x ?? action.value ?? 0); break;
    case 'boost':
    case 'turbo': return game.boost();
    case 'select_level':
      if (!Number.isInteger(action.level) || action.level < 1 || action.level > STAGES.length) return false;
      garageOpen = false;
      endDrag();
      selectStage(action.level - 1);
      return true;
    default: return false;
  }
  updateView();
  updateHud();
  return true;
}

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: game.player.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

ui.track.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pointer || (event.pointerType === 'mouse' && event.button !== 0)) return;
  pointer = { id: event.pointerId, origin: event.clientX, x: game.player.x };
  ui.track.setPointerCapture(event.pointerId);
  event.preventDefault();
});
ui.track.addEventListener('pointermove', event => {
  if (pointer?.id !== event.pointerId) return;
  const scale = ROAD.steeringLimit * 2 / (Math.max(150, ui.track.clientWidth) * .66);
  game.steer(pointer.x + (event.clientX - pointer.origin) * scale);
});
for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  ui.track.addEventListener(eventName, event => { if (pointer?.id === event.pointerId) endDrag(); });
}

window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  switch (event.code) {
    case 'ArrowLeft':
    case 'KeyA':
    case 'ArrowRight':
    case 'KeyD': {
      const direction = event.code === 'ArrowLeft' || event.code === 'KeyA' ? -1 : 1;
      if (game.phase === 'playing') game.shift(direction);
      else if (game.phase === 'title' && !garageOpen) selectStage(game.level + direction);
      else return;
      break;
    }
    case 'Space':
      if (game.phase !== 'playing' || document.activeElement?.tagName === 'BUTTON') return;
      game.boost();
      break;
    case 'Escape':
      if (garageOpen) toTitle();
      else if (game.phase === 'playing') sendAction('pause');
      else if (game.phase === 'paused') sendAction('resume');
      else return;
      break;
    default: return;
  }
  event.preventDefault();
});

ui['stage-prev'].onclick = () => selectStage(game.level - 1);
ui['stage-next'].onclick = () => selectStage(game.level + 1);
ui.play.onclick = () => startRace();
ui.pause.onclick = () => sendAction('pause');
ui.resume.onclick = () => {
  sendAction('resume');
  ui.resume.blur();
};
ui['pause-retry'].onclick = () => startRace();
ui['pause-menu'].onclick = ui['result-menu'].onclick = () => toTitle();
ui['result-replay'].onclick = () => startRace();
ui['result-primary'].onclick = () => {
  if (game.phase === 'victory' && game.level === STAGES.length - 1) toTitle();
  else startRace(game.phase === 'victory');
};
ui.turbo.onclick = () => {
  game.boost();
  ui.turbo.blur();
};
ui['garage-open'].onclick = () => { audio.unlock(); toTitle(true); };
ui['garage-close'].onclick = () => toTitle();
ui.buy.onclick = () => {
  if (game.buy()) {
    save();
    updateGarage('Kestrel added to your garage.');
    if (ui.buy.disabled) ui.inventory.querySelector('.merge:not(:disabled)')?.focus({ preventScroll: true });
  }
};
ui.sound.onclick = () => {
  muted = !muted;
  audio.unlock();
  audio.setMuted(muted);
  save();
  updateView();
};

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

updateView();
updateHud();
try {
  renderer = createRenderer(ui.track);
  new ResizeObserver(() => renderer.resize()).observe(ui.track);
} catch {
  showNotice('3D graphics are unavailable on this device.');
}
ui.track.addEventListener('webglcontextlost', () => {
  sendAction('pause');
  showNotice('3D graphics interrupted. Reload to return to the race.');
});

let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : clamp((now - previous) / 1000, 0, .05);
  previous = now;
  if (!document.hidden) {
    game.step(dt);
    const events = game.events.splice(0);
    syncEvents(events);
    renderer?.draw(game, dt, events);
    if (game.phase === 'playing' || events.length) updateHud();
    audio.engineSpeed(game.player.speed, game.player.turbo > 0, game.phase === 'playing', game.time);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('daily-drift-3d');
