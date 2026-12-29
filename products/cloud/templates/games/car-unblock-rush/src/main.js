import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { DIRECTIONS, RULES, VEHICLES, VIEW } from './config.js';
import { LEVELS } from './levels.js';
import { Game, inspectLane, solveLevel } from './game.js';
import { Renderer } from './renderer.js';
import { TrafficAudio } from './audio.js';

const byId = id => document.getElementById(id);
const stage = byId('stage');
const canvas = byId('lot');
const overlay = byId('overlay');
const panel = byId('panel');
const levelGrid = byId('level-grid');
const titleGrid = byId('title-grid');
const storageKey = 'car-unblock-rush-progress-v2';

function readProgress() {
  let data;
  try {
    data = JSON.parse(sdkStorage.getItem(storageKey));
  } catch {
    data = null;
  }
  let previousMute = false;
  if (!data) {
    try {
      previousMute = JSON.parse(sdkStorage.getItem('car-unblock-rush-progress-v1'))?.muted === true;
    } catch {
      // Older preferences may be missing or disabled by the host.
    }
  }
  return {
    muted: data ? data.muted === true : previousMute,
    stars: LEVELS.map((_, index) => {
      const stars = data?.stars?.[index];
      return Number.isInteger(stars) && stars >= 1 && stars <= RULES.hearts ? stars : 0;
    }),
  };
}

const progress = readProgress();
const game = new Game();
const renderer = new Renderer(canvas);
const audio = new TrafficAudio(progress.muted);
let modal = null;
let returnFocus;
let dialogActions = [];
let resultDelay = 0;
let gesture = null;
let selected = null;

function save() {
  try {
    sdkStorage.setItem(storageKey, JSON.stringify(progress));
  } catch {
    // Progress stays available in memory in storage-restricted embeds.
  }
}

function announce(message) {
  byId('announcement').textContent = message;
}

function markRating(container, value) {
  container.setAttribute('aria-label', `${value} of ${RULES.hearts} stars`);
  [...container.querySelectorAll('svg')].forEach((icon, index) => {
    icon.classList.toggle('empty', index >= value);
  });
}

function makeLevelTiles(grid) {
  grid.replaceChildren();
  LEVELS.forEach((level, index) => {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'button level-tile';
    tile.dataset.level = String(index + 1);
    const stars = progress.stars[index];
    tile.setAttribute('aria-label', `Level ${index + 1}, ${level.name}, ${stars} of ${RULES.hearts} stars`);
    if (game.level === index + 1 && game.state !== 'title') {
      tile.classList.add('current');
      tile.setAttribute('aria-current', 'true');
    }
    const number = document.createElement('span');
    number.textContent = String(index + 1).padStart(2, '0');
    tile.append(number);
    const rating = document.createElement('span');
    rating.className = 'tile-stars';
    rating.setAttribute('aria-hidden', 'true');
    for (let star = 0; star < RULES.hearts; star++) {
      const icon = byId('rating').children[star].cloneNode(true);
      icon.classList.toggle('empty', star >= stars);
      rating.append(icon);
    }
    tile.append(rating);
    tile.addEventListener('click', () => sendAction({ type: 'select_level', level: index + 1 }));
    grid.append(tile);
  });
}

function showModal(mode) {
  if (!modal) returnFocus = document.activeElement;
  modal = mode;
  const stats = game.stats();
  const last = game.level === LEVELS.length;
  const copy = {
    levels: ['Level select', 'Choose a lot', 'Your best star rating is saved for each lot.'],
    paused: [game.layout.name, 'Paused', 'Ready to get the lot moving again?'],
    victory: [`Level ${game.level} cleared`, last ? 'All lots cleared!' : 'Lot cleared!', `${stats.score.toLocaleString('en-US')} points in ${stats.moves} moves.`],
    gameover: [game.layout.name, 'Out of hearts', 'Undo the last bump or give the lot another go.'],
  };

  const [label, title, detail] = copy[mode];
  byId('dialog-label').textContent = label;
  byId('dialog-title').textContent = title;
  byId('dialog-copy').textContent = detail;
  byId('rating').hidden = mode !== 'victory';
  byId('close').hidden = mode !== 'levels' && mode !== 'paused';
  levelGrid.hidden = mode !== 'levels';
  byId('panel-actions').hidden = mode === 'levels';
  if (mode === 'levels') {
    makeLevelTiles(levelGrid);
  } else {
    if (mode === 'victory') {
      markRating(byId('rating'), stats.stars);
      dialogActions = [last ? ['Levels', 'levels'] : ['Next level', 'next_level'], ['Replay', 'restart']];
    } else if (mode === 'gameover') {
      dialogActions = [['Restart', 'restart'], ['Undo', 'undo']];
    } else {
      dialogActions = [['Resume', 'resume'], ['Levels', 'levels']];
    }
    byId('dialog-main').textContent = dialogActions[0][0];
    byId('dialog-alt').textContent = dialogActions[1][0];
  }
  overlay.hidden = false;
  syncHud();
  panel.focus();
}

function hideModal() {
  modal = null;
  overlay.hidden = true;
}

function syncHud() {
  const { level, lives, moves, score, remaining, par } = game.stats();
  const title = game.state === 'title';
  stage.dataset.state = game.state;
  byId('title-screen').hidden = !title;
  for (const id of ['hud', 'footer']) byId(id).hidden = title;
  for (const element of [byId('hud'), byId('title-screen'), byId('footer'), canvas]) {
    element.inert = Boolean(modal);
  }
  canvas.tabIndex = game.state === 'playing' && !modal ? 0 : -1;
  byId('level-number').textContent = `Level ${String(level).padStart(2, '0')} / ${LEVELS.length}`;
  byId('level-name').textContent = game.layout.name;
  byId('score').textContent = score.toLocaleString('en-US');
  byId('remaining').textContent = remaining;
  byId('moves').textContent = `${moves} / ${par}`;
  byId('hearts').setAttribute('aria-label', `${lives} hearts`);
  [...byId('hearts').children].forEach((heart, index) => heart.classList.toggle('empty', index >= lives));
  byId('undo').disabled = game.state !== 'playing' || !game.history.length;
  byId('hint').disabled = game.state !== 'playing';
  byId('pause').disabled = game.state !== 'playing';
  byId('mute').setAttribute('aria-pressed', String(progress.muted));
  byId('mute').setAttribute('aria-label', progress.muted ? 'Unmute audio' : 'Mute audio');
  byId('mute').querySelector('use').setAttribute('href', progress.muted ? '#icon-muted' : '#icon-sound');
}

function enterLevel() {
  const focusBoard = Boolean(modal) || byId('title-screen').contains(document.activeElement);
  hideModal();
  renderer.reset();
  resultDelay = 0;
  gesture = null;
  selected = null;
  syncHud();
  announce(`Level ${game.level}, ${game.layout.name}. ${game.cars.length} vehicles and ${game.lives} hearts.`);
  if (focusBoard) canvas.focus();
}

function move(id, reverse = false) {
  if (modal) return false;
  const effect = game.move(id ?? game.hint()?.id, reverse);
  if (!effect) return false;
  selected = effect.type === 'exit' ? null : effect.car.id;
  const duration = renderer.react(effect, game.layout.size);
  audio.play(effect.type, reverse);
  if (game.state === 'victory') {
    progress.stars[game.level - 1] = Math.max(progress.stars[game.level - 1], game.stats().stars);
    save();
    resultDelay = Math.max(duration, renderer.departureTime());
    announce('Level cleared.');
  } else if (effect.type === 'bump') {
    if (game.state === 'gameover') resultDelay = duration;
    announce(`Blocked. ${game.lives} hearts left.`);
  } else {
    announce(`Vehicle cleared. ${game.cars.length} vehicles left.`);
  }
  syncHud();
  return { type: effect.type, vehicleId: effect.car.id };
}

function closeLevels() {
  hideModal();
  if (game.state === 'paused') game.resume();
  syncHud();
  if (game.state === 'victory' || game.state === 'gameover') {
    resultDelay = 0;
    showModal(game.state);
  } else {
    restoreFocus();
  }
  return true;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  if (typeof type !== 'string') return false;
  const [name, argument] = type.split(':');
  switch (name) {
    case 'start':
      if (game.state !== 'title' || !game.reset(1)) return false;
      enterLevel();
      return true;
    case 'restart':
      if (!game.reset()) return false;
      enterLevel();
      return true;
    case 'select_level': {
      const level = argument ?? action.level;
      if (!['number', 'string'].includes(typeof level) || !game.reset(Number(level))) return false;
      enterLevel();
      return true;
    }
    case 'next_level':
      if (!game.next()) return false;
      enterLevel();
      return true;
    case 'pause':
      if (!game.pause()) return false;
      showModal('paused');
      return true;
    case 'resume':
      if (!game.resume()) return false;
      hideModal();
      syncHud();
      restoreFocus();
      return true;
    case 'levels':
      if (game.state === 'playing') game.pause();
      showModal('levels');
      return true;
    case 'close':
      if (modal === 'levels') return closeLevels();
      return modal === 'paused' && sendAction('resume');
    case 'move':
    case 'tap':
    case 'swipe': {
      const id = argument ?? action.vehicleId ?? action.id;
      if (id != null && typeof id !== 'number' && typeof id !== 'string') return false;
      const reverse = name === 'swipe' && (action.reverse === true || ['backward', 'backwards', 'reverse'].includes(action.direction));
      return move(id === undefined ? undefined : Number(id), reverse);
    }
    case 'hint': {
      if (modal) return false;
      const car = game.hint();
      if (!car) return false;
      selected = car.id;
      renderer.hint(car);
      audio.play('hint');
      announce(`Hint. The ${VEHICLES[car.kind].name} can exit ${DIRECTIONS[car.direction].name}.`);
      return car.id;
    }
    case 'undo': {
      if (!game.undo()) return false;
      const wasOpen = Boolean(modal);
      hideModal();
      renderer.reset();
      resultDelay = 0;
      selected = null;
      syncHud();
      if (wasOpen) canvas.focus();
      announce('Last move undone.');
      return true;
    }
    case 'mute':
      progress.muted = !progress.muted;
      audio.mute(progress.muted);
      save();
      syncHud();
      return true;
    default:
      return false;
  }
}

function restoreFocus() {
  if (returnFocus instanceof HTMLElement && !returnFocus.hidden && !returnFocus.matches(':disabled')) {
    returnFocus.focus();
  } else if (game.state === 'playing') {
    canvas.focus();
  }
}

function runSelfTests() {
  const tests = {
    canvasMounted() {
      if (!canvas.isConnected || !renderer.ctx) throw Error('Canvas 2D is unavailable.');
      return 'Mounted Canvas 2D surface.';
    },
    levelSolvableOrInit() {
      LEVELS.forEach((layout, index) => {
        const solution = solveLevel(layout);
        if (solution?.length !== layout.cars.length) throw Error(`Lot ${index + 1} has no complete solution.`);
        const sample = new Game();
        sample.reset(index + 1);
        for (const id of solution) {
          if (sample.move(id)?.type !== 'exit') throw Error(`Lot ${index + 1} has an invalid exit.`);
        }
        if (sample.state !== 'victory' || sample.stats().stars !== RULES.hearts) {
          throw Error(`Lot ${index + 1} did not reach a perfect clear.`);
        }
      });
      return `Replayed all ${LEVELS.length} solutions to three-star victory.`;
    },
    startTransitionsToPlaying() {
      const sample = new Game();
      if (sample.state !== 'title' || !sample.reset(1) || sample.state !== 'playing') throw Error('Start did not enter play.');
      if (!sample.pause() || !sample.resume() || sample.state !== 'playing') throw Error('Pause/resume failed.');
      return 'Title, start, pause and resume transition correctly.';
    },
    coreActionUpdatesState() {
      const sample = new Game();
      sample.reset(1);
      const blocked = sample.cars.find(car => !inspectLane(car, sample.cars, sample.layout.size).clear);
      for (let retry = 0; retry < RULES.hearts; retry++) sample.move(blocked.id);
      if (sample.state !== 'gameover' || !sample.undo() || sample.state !== 'playing') throw Error('Game-over recovery failed.');
      const before = sample.stats();
      const opening = sample.hint();
      if (!opening || sample.move(opening.id)?.type !== 'exit') throw Error('Hint did not lead to an exit.');
      if (sample.cars.length !== before.remaining - 1 || sample.score <= before.score) throw Error('Exit stats did not update.');
      sample.undo();
      for (const [key, value] of Object.entries(before)) if (sample.stats()[key] !== value) throw Error(`Undo did not restore ${key}.`);
      return 'Bump, game over, hint, scoring and undo behave correctly.';
    },
    reverseAndMoveRatings() {
      const sample = new Game();
      sample.reset(1);
      const blocked = sample.cars.find(car => !inspectLane(car, sample.cars, sample.layout.size).clear);
      if (sample.move(blocked.id, true)?.type !== 'exit' || !sample.undo()) {
        throw Error('A lane clear only in reverse failed to exit and undo.');
      }
      for (const missedMoves of [1, 2]) {
        sample.reset(1);
        for (let i = 0; i < missedMoves; i++) sample.move(blocked.id);
        while (sample.state === 'playing') {
          const car = sample.hint();
          if (!car || sample.move(car.id)?.type !== 'exit') throw Error('Hint stranded the lot.');
        }
        const stats = sample.stats();
        if (stats.stars !== 3 - missedMoves || stats.moves !== stats.par + missedMoves) {
          throw Error('The rating did not reflect moves over par.');
        }
      }
      return 'Reverse exits, undo and move-based ratings behave correctly.';
    },
    restartResetsCleanly() {
      const sample = new Game();
      sample.reset(2);
      sample.move(sample.hint()?.id);
      sample.reset();
      const stats = sample.stats();
      if (stats.level !== 2 || stats.score || stats.moves || stats.combo || sample.history.length ||
          stats.lives !== RULES.hearts || stats.remaining !== stats.totalCars) throw Error('Restart kept stale state.');
      return 'Restart clears moves, score and history and restores vehicles and hearts.';
    },
  };
  return Object.fromEntries(Object.entries(tests).map(([name, verify]) => {
    try {
      return [name, { pass: true, detail: verify() }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}

window.__omGame = {
  getState: () => game.state,
  getStats: () => game.stats(),
  getCars: () => game.cars.map(car => ({
    ...car, clear: inspectLane(car, game.cars, game.layout.size).clear,
    reverseClear: inspectLane(car, game.cars, game.layout.size, true).clear,
  })),
  sendAction,
  runSelfTests,
};

function point(event) {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - bounds.left) / bounds.width * VIEW.width,
    y: (event.clientY - bounds.top) / bounds.height * VIEW.height,
  };
}

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || game.state !== 'playing' || modal) return;
  const start = point(event);
  const car = renderer.hit(start.x, start.y, game);
  if (!car) return;
  gesture = { start, car, pointer: event.pointerId };
  canvas.setPointerCapture(event.pointerId);
});

canvas.addEventListener('pointerup', event => {
  if (gesture?.pointer !== event.pointerId) return;
  const { start, car } = gesture;
  gesture = null;
  const end = point(event);
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const direction = DIRECTIONS[car.direction];
  const projected = dx * direction.x + dy * direction.y;
  const sideways = Math.abs(dx * direction.y - dy * direction.x);
  if (Math.hypot(dx, dy) < 14) {
    move(car.id);
  } else if (Math.abs(projected) >= 8 && Math.abs(projected) >= sideways * 1.1) {
    move(car.id, projected < 0);
  } else {
    renderer.hint(car);
    announce('Swipe along the lane to drive forward or reverse.');
  }
});

for (const name of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (gesture?.pointer === event.pointerId) gesture = null;
  });
}

canvas.addEventListener('keydown', event => {
  if (game.state !== 'playing' || modal) return;
  if (event.key.startsWith('Arrow')) {
    event.preventDefault();
    const index = game.cars.findIndex(car => car.id === selected);
    const backwards = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
    const offset = backwards ? -1 : 1;
    const nextIndex = index < 0 && backwards ? game.cars.length - 1 : (index + offset + game.cars.length) % game.cars.length;
    const car = game.cars[nextIndex];
    selected = car.id;
    renderer.hint(car);
    announce(`${VEHICLES[car.kind].name} ${car.id}, facing ${DIRECTIONS[car.direction].name}.`);
  } else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    move(selected ?? game.cars[0]?.id, event.shiftKey);
  }
});

for (const [id, action] of [
  ['play', 'start'], ['mute', 'mute'], ['restart', 'restart'], ['pause', 'pause'],
  ['undo', 'undo'], ['hint', 'hint'], ['close', 'close'],
]) {
  byId(id).addEventListener('click', () => sendAction(action));
}
for (const button of stage.querySelectorAll('[data-action="levels"]')) {
  button.addEventListener('click', () => sendAction('levels'));
}
byId('dialog-main').addEventListener('click', () => sendAction(dialogActions[0][1]));
byId('dialog-alt').addEventListener('click', () => sendAction(dialogActions[1][1]));

window.addEventListener('pointerdown', event => { if (event.isTrusted) audio.unlock(); });
window.addEventListener('keydown', event => {
  if (event.isTrusted) audio.unlock();
  if (event.key === 'Escape') {
    if (modal) sendAction('close');
    else if (game.state === 'playing') sendAction('pause');
  }
  if (event.key !== 'Tab' || !modal) return;
  const buttons = [...panel.querySelectorAll('button')].filter(button => button.getClientRects().length);
  const first = buttons[0];
  const last = buttons.at(-1);
  if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
});

let lastTime = performance.now();
function frame(now) {
  const dt = Math.max(0, Math.min(.05, (now - lastTime) / 1000));
  lastTime = now;
  if (resultDelay > 0) {
    resultDelay -= dt;
    if (resultDelay <= 0 && !modal && (game.state === 'victory' || game.state === 'gameover')) {
      showModal(game.state);
      if (game.state === 'victory') audio.play('victory');
    }
  }
  renderer.render(game, game.state === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}

makeLevelTiles(titleGrid);
syncHud();
renderer.fit();
renderer.render(game, 0);
new ResizeObserver(() => {
  renderer.fit();
  renderer.render(game, 0);
}).observe(canvas);
requestAnimationFrame(frame);
bootstrapGameSdk('car-unblock-rush');
