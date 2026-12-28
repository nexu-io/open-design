import { bootstrapGameSdk } from './sdk.js';
import { HEIGHT, LEVELS, MAX_RANK, MODES, SKILL_COST, TOWERS, WIDTH } from './config.js';
import { SnackAudio } from './audio.js';
import { Game, distance, routePoint, upgradeCost } from './game.js';
import { Renderer } from './renderer.js';

const get = (id) => document.getElementById(id);
const canvas = get('field');
const renderer = new Renderer(canvas);
const audio = new SnackAudio();
const game = new Game((kind, data) => {
  renderer.event(kind, data);
  audio.play(kind, data);
});

const phaseMap = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const stage = get('stage');
const mode = get('mode');
const slots = get('slots');
const towerActions = get('tower-actions');
const dialog = get('dialog');
const gameUi = get('game-ui');
const title = get('title');
const mute = document.querySelector('[data-action="mute"]');
const rush = get('rush');
const wave = get('wave');
const pause = document.querySelector('[data-action="pause"]');

LEVELS.forEach((level, index) => stage.add(new Option(String(index + 1).padStart(2, '0') + ' · ' + level.name, index)));
Object.entries(MODES).forEach(([id, spec]) => mode.add(new Option(spec.name, id)));

let mountedSlots;
let shownControls;
let shownPhase;
let dialogReturnFocus;
let towerButtons = [];

function write(id, value) {
  const node = get(id);
  const text = String(value);
  if (node.textContent !== text) node.textContent = text;
}

function towerButton(label, detail, action, type) {
  const button = document.createElement('button');
  button.className = 'tower-action';
  button.dataset.action = action;
  if (type) {
    button.dataset.tower = type;
    button.classList.add('dot');
    button.style.setProperty('--tower', TOWERS[type].color);
  }
  const copy = document.createElement('span');
  const name = document.createElement('b');
  const note = document.createElement('small');
  name.textContent = label;
  note.textContent = detail;
  copy.append(name, note);
  button.append(copy);
  return button;
}

function updateSlots() {
  if (mountedSlots !== game.slots) {
    mountedSlots = game.slots;
    slots.replaceChildren(...game.slots.map((slot) => {
      const button = document.createElement('button');
      button.className = 'slot-button';
      button.style.left = slot.x / WIDTH * 100 + '%';
      button.style.top = slot.y / HEIGHT * 100 + '%';
      button.dataset.action = 'select_slot';
      button.dataset.slot = slot.id;
      return button;
    }));
  }
  game.slots.forEach((slot, index) => {
    const button = slots.children[index];
    const tower = slot.tower;
    const name = tower ? TOWERS[tower.type].name + ', rank ' + tower.rank : 'Empty tower slot ' + (index + 1);
    if (button.getAttribute('aria-label') !== name) button.setAttribute('aria-label', name);
    const pressed = String(game.selected === index);
    if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
  });
}

function updateDock() {
  const selected = game.slots[game.selected];
  const tower = selected?.tower;
  const merging = game.mergeFrom !== null;
  const match = tower && game.slots.some((slot) => game.canMerge(selected, slot));
  const signature = [game.selected, tower?.type, tower?.rank, merging].join(':');
  write('stage-name', 'STAGE ' + (game.levelIndex + 1) + ' / ' + LEVELS.length + ' · ' + game.level.name);
  write('status', merging ? 'Tap a matching tower to fuse' : tower ? TOWERS[tower.type].name + ' · Rank ' + tower.rank :
    selected ? 'Choose a turret' : game.active ? 'Defend the snack stash!' : 'Tap a + slot to build');
  get('dismiss').hidden = !selected;
  if (signature !== shownControls) {
    shownControls = signature;
    towerButtons = [];
    if (selected && !tower) {
      towerButtons = Object.entries(TOWERS).map(([type, spec]) =>
        towerButton(spec.name, spec.cost + ' · ' + spec.detail, 'build', type));
    } else if (tower && !merging) {
      towerButtons = [
        towerButton('Upgrade', tower.rank < MAX_RANK ? upgradeCost(tower) + ' coins' : 'Max rank', 'upgrade'),
        towerButton('Fuse', 'Same type + rank', 'merge'),
      ];
    }
    towerActions.replaceChildren(...towerButtons);
    towerActions.hidden = !towerButtons.length;
  }
  if (selected && !tower) {
    towerButtons.forEach((button) => { button.disabled = game.coins < TOWERS[button.dataset.tower].cost; });
  } else if (towerButtons.length) {
    towerButtons[0].disabled = tower.rank >= MAX_RANK || game.coins < upgradeCost(tower);
    towerButtons[1].disabled = !match;
  }
  rush.disabled = game.charge < SKILL_COST || !game.enemies.some((enemy) => enemy.progress > 34);
  write('charge', Math.floor(game.charge) + ' / ' + SKILL_COST + ' charge');
  wave.disabled = game.active;
  write('wave-label', game.active ? 'Wave ' + game.wave + ' / ' + game.level.waves.length : 'Send wave ' + (game.wave + 1));
  write('wave-note', game.active ? game.enemies.length + game.queue.length + ' invaders left' : 'Auto in ' + Math.ceil(game.prep) + 's');
}

function sync() {
  const previous = shownPhase;
  const phase = game.phase;
  if (phase !== shownPhase) {
    shownPhase = phase;
    title.hidden = phase !== 'title';
    gameUi.hidden = phase === 'title';
    const modal = phase === 'paused' || phase === 'victory' || phase === 'gameover';
    gameUi.inert = modal;
    dialog.hidden = !modal;
    if (modal) {
      dialogReturnFocus = document.activeElement;
      const outcome = {
        paused: ['INTERMISSION', 'Paused', 'Your snack stash is safe for now.', 'Resume', 'resume'],
        victory: ['STAGE CLEARED', 'Sweet victory!', game.score + ' points · Best combo ' + game.bestCombo + '×',
          game.levelIndex < LEVELS.length - 1 ? 'Next stage' : 'Stage select', game.levelIndex < LEVELS.length - 1 ? 'next_level' : 'title'],
        gameover: ['BASE OVERRUN', 'Snack attack!', game.score + ' points · Best combo ' + game.bestCombo + '×', 'Try again', 'restart'],
      }[phase];
      write('dialog-kicker', outcome[0]);
      write('dialog-heading', outcome[1]);
      write('dialog-note', outcome[2]);
      write('dialog-main', outcome[3]);
      get('dialog-main').dataset.action = outcome[4];
      get('dialog-restart').hidden = phase !== 'paused';
      dialog.lastElementChild.lastElementChild.hidden = outcome[4] === 'title';
      get('dialog-main').focus({ preventScroll: true });
    } else if (previous === 'paused' || previous === 'victory' || previous === 'gameover') {
      const restore = phase === 'title' ? stage : dialogReturnFocus?.isConnected && gameUi.contains(dialogReturnFocus) ? dialogReturnFocus : pause;
      restore.focus({ preventScroll: true });
    }
  }
  if (phase === 'title') {
    stage.value = String(game.levelIndex);
    mode.value = game.mode;
    return;
  }
  write('lives', game.lives);
  write('coins', game.coins);
  write('score', game.score);
  if (phase !== 'playing') return;
  updateSlots();
  updateDock();
}

function dispatch(action) {
  const options = typeof action === 'string' ? { type: action } : action;
  const type = options?.type ?? options?.action;
  if (typeof type !== 'string') return false;
  if (type === 'mute') {
    audio.muted = !audio.muted;
    if (!audio.muted) audio.unlock();
    mute.setAttribute('aria-pressed', String(audio.muted));
    mute.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
    return true;
  }
  const success = game.action(type, options);
  if (success) {
    if (['start', 'restart', 'title', 'next_level', 'select_level'].includes(type)) renderer.clear();
    sync();
  }
  return success;
}

function runSelfTests() {
  const results = {};
  const check = (name, detail, test) => {
    try { results[name] = { pass: Boolean(test()), detail }; }
    catch (error) { results[name] = { pass: false, detail: String(error) }; }
  };
  // Isolated fixtures keep the live run, audio and graphics untouched.
  check('stageRoutes', 'Eight complete routes and four waves per stage.', () => LEVELS.length === 8 &&
    LEVELS.every((level, index) => {
      const fixture = new Game();
      fixture.selectLevel(index);
      const end = routePoint(fixture.route, fixture.route.length);
      return fixture.route.length > 850 && end.y === 614 && level.slots.length >= 8 && level.waves.length === 4;
    }));
  check('deployUpgrade', 'Builds spend coins, occupied slots reject builds, and rank caps are enforced.', () => {
    const fixture = new Game();
    fixture.action('start');
    const start = fixture.coins;
    const build = fixture.action('build', { slot: 0, tower: 'pop' });
    const occupied = fixture.action('build', { slot: 0, tower: 'pop' });
    const price = upgradeCost(fixture.slots[0].tower);
    const upgrade = fixture.action('upgrade', { slot: 0 });
    const correctCost = fixture.coins === start - TOWERS.pop.cost - price;
    fixture.coins = 999;
    fixture.action('upgrade', { slot: 0 });
    return build && !occupied && upgrade && correctCost && !fixture.action('upgrade', { slot: 0 }) &&
      fixture.slots[0].tower.rank === MAX_RANK;
  });
  check('merge', 'Matching towers consume the source and rank up the target.', () => {
    const fixture = new Game();
    fixture.action('start');
    fixture.action('build', { slot: 1, tower: 'pop' });
    fixture.action('build', { slot: 2, tower: 'pop' });
    return fixture.action('merge', { slot: 1, target: 2 }) && fixture.slots[1].tower === null &&
      fixture.slots[2].tower.rank === 2 && fixture.charge === 48;
  });
  check('waveAndSkill', 'Waves spawn enemies, and Sugar Rush spends charge, scores and chains kills.', () => {
    const fixture = new Game();
    fixture.action('start');
    fixture.action('start_wave');
    for (let index = 0; index < 95; index++) fixture.update(.025);
    fixture.charge = 95;
    return fixture.wave === 1 && fixture.action('skill') && fixture.kills > 1 && fixture.score > 0 &&
      fixture.combo === fixture.kills && fixture.charge < 95;
  });
  check('liveTick', 'Reads and paused frames leave ticks alone. Playing frames advance them.', () => {
    const fixture = new Game();
    fixture.update(.03);
    fixture.action('start');
    fixture.update(.03);
    fixture.action('pause');
    fixture.update(.03);
    if (fixture.tick !== 1) return false;
    fixture.action('resume');
    fixture.update(.03);
    const first = window.__omGame.getStats().tick;
    const second = window.__omGame.getStats().tick;
    return fixture.tick === 2 && first === second;
  });
  check('outcomes', 'Base leaks cause loss and a cleared final wave advances to the next stage.', () => {
    const fixture = new Game();
    fixture.action('start');
    fixture.action('start_wave');
    fixture.lives = 1;
    fixture.spawn('blob');
    fixture.enemies[0].progress = fixture.route.length - .01;
    fixture.update(.03);
    if (fixture.phase !== 'gameover') return false;
    fixture.action('restart');
    fixture.wave = fixture.level.waves.length - 1;
    fixture.action('start_wave');
    fixture.queue = [];
    fixture.update(.03);
    return fixture.phase === 'victory' && fixture.action('next_level') && fixture.levelIndex === 1;
  });
  return results;
}

window.__omGame = {
  getState() {
    const phase = phaseMap[game.phase];
    const slot = game.slots[game.selected];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: slot?.x ?? 0, z: slot?.y ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return { score: game.score, level: game.levelIndex + 1, wave: game.wave, coins: game.coins, lives: game.lives,
      kills: game.kills, combo: game.combo, bestCombo: game.bestCombo, charge: game.charge, tick: game.tick };
  },
  sendAction: dispatch,
  runSelfTests,
};

get('cabinet').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  audio.unlock();
  const { action, slot, tower } = button.dataset;
  const returnToSlot = event.detail === 0 && (action === 'build' || action === 'cancel') ? game.selected : null;
  const success = dispatch({ type: action, slot: slot === undefined ? undefined : Number(slot), tower });
  if (success && returnToSlot !== null) slots.children[returnToSlot]?.focus({ preventScroll: true });
});
stage.addEventListener('change', () => dispatch({ type: 'select_level', level: Number(stage.value) }));
mode.addEventListener('change', () => dispatch({ type: 'select_mode', mode: mode.value }));

canvas.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing') return;
  const box = canvas.getBoundingClientRect();
  const pointer = { x: (event.clientX - box.left) * WIDTH / box.width, y: (event.clientY - box.top) * HEIGHT / box.height };
  const slot = game.slots.find((candidate) => distance(candidate, pointer) <= 28);
  audio.unlock();
  if (slot) dispatch({ type: 'select_slot', slot: slot.id });
  else dispatch('cancel');
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Tab' && !dialog.hidden) {
    const buttons = [...dialog.querySelectorAll('button')].filter((button) => !button.hidden);
    const first = buttons[0];
    const last = buttons.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
  if (event.key !== 'Escape' || event.repeat) return;
  if (game.phase === 'playing') dispatch(game.selected === null ? 'pause' : 'cancel');
  else if (game.phase === 'paused') dispatch('resume');
});

let previousTime;
function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.min(.035, Math.max(0, (now - previousTime) / 1000));
  previousTime = now;
  if (game.phase === 'playing') game.update(dt);
  renderer.render(game, dt);
  sync();
  requestAnimationFrame(frame);
}

sync();
requestAnimationFrame(frame);
bootstrapGameSdk('goofy-crazy-td');
