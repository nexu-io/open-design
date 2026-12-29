import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { FLOW_TIME, LEVELS, MATERIALS, STAGES, VIEW } from './config.js';
import { RescueGame, pinHandle } from './game.js';
import { Renderer } from './renderer.js';
import { ReefAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('ocean');
const title = byId('title-screen');
const gameUi = byId('game-ui');
const overlay = byId('overlay');
const stageSelect = byId('stage');
const dives = byId('dives');
const pinLayer = byId('pins');
const playButton = byId('play');
const pauseButton = byId('pause');
const soundButton = byId('sound');
const resultButton = byId('result-action');
const retryButton = byId('retry');
const announcement = byId('announcement');
const STORAGE_SLOT = 'opengame.mermaid-pin-rescue.v2';
const MAX_FRAME = .05;
const PHASE = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

const game = new RescueGame();
const renderer = new Renderer(canvas);
const audio = new ReefAudio();
const pinButtons = new Map();
let selection = 0;
let previousFrame = null;
let resumeFocus = null;

function loadProfile() {
  try {
    const data = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    return {
      complete: new Set(Array.isArray(data?.complete)
        ? data.complete.filter((index) => Number.isInteger(index) && LEVELS[index]) : []),
      muted: data?.muted === true,
    };
  } catch {
    return { complete: new Set(), muted: false };
  }
}

const profile = loadProfile();
audio.muted = profile.muted;

function saveProfile() {
  try {
    sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ complete: [...profile.complete], muted: audio.muted }));
  } catch {
    // Play remains available in previews where storage is disabled.
  }
}

for (const [index, name] of STAGES.entries()) stageSelect.add(new Option(name, index));

function text(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function updateSelection() {
  const chapter = Math.floor(selection / 2);
  stageSelect.value = chapter;
  for (const [index, input] of Array.from(dives.querySelectorAll('input')).entries()) {
    const levelIndex = chapter * 2 + index;
    input.checked = index === selection % 2;
    byId('dive-' + index).textContent = 'Dive ' + (index + 1) + (profile.complete.has(levelIndex) ? ' · Cleared' : '');
    input.setAttribute('aria-label', 'Dive ' + (index + 1) + ': ' + LEVELS[levelIndex].name +
      (profile.complete.has(levelIndex) ? ', cleared' : ''));
  }
  text(byId('progress'), profile.complete.size + '/' + LEVELS.length + ' cleared');
}

function updateSound() {
  soundButton.setAttribute('aria-pressed', String(audio.muted));
  soundButton.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
}

function renderHud() {
  text(byId('water'), game.delivered + '/' + game.level.goal);
  text(byId('traps'), String(game.hazards));
  text(byId('score'), String(game.score));
  const { level } = game;
  for (const pin of level.pins) {
    const button = pinButtons.get(pin.id);
    if (!button) continue;
    const from = level.nodes[pin.from];
    const to = level.nodes[pin.to];
    const direction = from.x === to.x ? (from.y < to.y ? 'down' : 'up') : (from.x < to.x ? 'right' : 'left');
    const material = MATERIALS[game.contents[from.id] || from.kind];
    const label = (material?.name || 'Passage') + ' ' + direction + ', pin ' + pin.id;
    if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
    button.hidden = game.open.has(pin.id);
    const busy = String(Boolean(game.flow));
    if (button.getAttribute('aria-disabled') !== busy) button.setAttribute('aria-disabled', busy);
  }
}

function showTitle() {
  game.load(selection, 'title');
  renderer.reset();
  updateSelection();
  overlay.hidden = true;
  gameUi.hidden = true;
  title.hidden = false;
  playButton.focus({ preventScroll: true });
}

function begin(index) {
  selection = index;
  game.load(index);
  renderer.reset();
  title.hidden = true;
  gameUi.hidden = false;
  gameUi.inert = false;
  overlay.hidden = true;
  text(byId('chapter-name'), STAGES[Math.floor(index / 2)] + ' · Dive ' + (index % 2 + 1));
  text(byId('level-name'), game.level.name);
  text(byId('hint'), game.level.hint);
  pinLayer.replaceChildren();
  pinButtons.clear();
  for (const pin of game.level.pins) {
    const { x, y } = pinHandle(game.level, pin);
    const button = document.createElement('button');
    button.className = 'pin-target';
    button.type = 'button';
    button.dataset.pin = pin.id;
    button.style.left = (x / VIEW.width * 100) + '%';
    button.style.top = (y / VIEW.height * 100) + '%';
    button.addEventListener('click', (event) => {
      if (sendAction({ type: 'pull_pin', pin: pin.id }) && event.detail === 0) {
        const next = [...pinButtons.values()].find((target) => !target.hidden);
        (next || pauseButton).focus({ preventScroll: true });
      }
    });
    pinButtons.set(pin.id, button);
    pinLayer.append(button);
  }
  renderHud();
  announcement.textContent = game.level.name + '. ' + game.level.hint;
  pauseButton.focus({ preventScroll: true });
}

function showOverlay() {
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const final = game.index === LEVELS.length - 1;
  if (won) {
    profile.complete.add(game.index);
    saveProfile();
  }

  text(byId('result-title'), paused ? 'Dive paused' : won ? 'Mermaid rescued!' : 'Current lost');
  text(byId('result-note'), paused ? game.level.name : won
    ? (final ? 'The little mermaid is home. ' : 'Safe water reached the mermaid. ') + game.score + ' points.'
    : game.reason);
  text(resultButton, paused ? 'Resume' : won ? (final ? 'Back to chapters' : 'Next dive') : 'Try again');
  resultButton.dataset.action = paused ? 'resume' : won ? 'next_level' : 'restart';
  retryButton.hidden = !paused;
  byId('menu').hidden = won && final;
  gameUi.inert = true;
  overlay.hidden = false;
  resultButton.focus({ preventScroll: true });
}

function processEvents() {
  for (const event of game.events) {
    renderer.effect(event);
    audio.play(event.type);
    if (event.type === 'steam') announcement.textContent = 'The lava cooled.';
    if (event.type === 'water') announcement.textContent = 'Water reached the mermaid.';
    if (event.type === 'win' || event.type === 'loss') showOverlay();
  }
  game.events.length = 0;
}

function sendAction(input) {
  const data = typeof input === 'string' ? { type: input } : input;
  if (!data) return false;
  const type = data.type ?? data.action;
  switch (type) {
    case 'start': {
      const index = data.level === undefined ? selection : Number(data.level) - 1;
      if (!Number.isInteger(index) || !LEVELS[index]) return false;
      audio.unlock();
      begin(index);
      return true;
    }
    case 'restart':
      audio.unlock();
      begin(game.index);
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      resumeFocus = document.activeElement;
      game.phase = 'paused';
      showOverlay();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      overlay.hidden = true;
      gameUi.inert = false;
      (gameUi.contains(resumeFocus) && !resumeFocus.hidden ? resumeFocus : pauseButton).focus({ preventScroll: true });
      return true;
    case 'next_level':
      if (game.phase !== 'victory') return false;
      if (game.index < LEVELS.length - 1) begin(game.index + 1);
      else showTitle();
      return true;
    case 'title':
      showTitle();
      return true;
    case 'select_level': {
      const index = Number(data.level) - 1;
      if (game.phase !== 'title' || !Number.isInteger(index) || !LEVELS[index]) return false;
      selection = index;
      game.load(index, 'title');
      updateSelection();
      return true;
    }
    case 'mute':
      audio.muted = !audio.muted;
      audio.unlock();
      updateSound();
      saveProfile();
      return true;
    case 'primary':
      if (game.phase === 'title') return sendAction('start');
      // Fall through so primary inputs can specify a pin as well.
    case 'pull':
    case 'pull_pin': {
      const value = data.pin ?? data.pinId ?? data.id ?? data.index;
      const firstClosed = () => game.level.pins.find(({ id }) => !game.open.has(id))?.id;
      const id = Number.isInteger(value) ? game.level.pins[value]?.id : value ?? firstClosed();
      if (!game.pull(id)) return false;
      audio.unlock();
      renderHud();
      processEvents();
      return true;
    }
    default:
      return false;
  }
}

// Independent simulations exercise the editable data without touching a live dive.
function runSelfTests() {
  const solutions = [
    'BE EH HK', 'AD DE EH', 'AD DE EH CF FE HK', 'CF FE ED EH BE', 'AD DE EH CF FI',
    'BE EH ED FE HI IL', 'AD EH CF FE HG HK DE', 'AD CF FE DE EH HI', 'AD DG GH BE EH HK',
    'AD DE CF FE EH HK GJ', 'CF FE ED EH BE DG HK', 'AD DE BE CF FI EH HK HG IH',
    'AD DE BE CF FE EH HI', 'CF FI IH HK HG EH', 'AD DE CF FE BE EH HK',
    'AD CF FE DE BE EH HK GJ', 'AD CF FE DE BE EH HK', 'AD BE EF DE CF FI IH HK',
    'AD DG GJ BE FI CF IH EH HK', 'AD CF FE DE BE GJ EH HK',
  ];
  function play(index, route) {
    const test = new RescueGame(index);
    test.load(index);
    for (const id of route.split(' ')) {
      test.pull(id);
      for (let count = 0; test.flow && count < Object.keys(test.level.nodes).length ** 2; count += 1) test.update(FLOW_TIME);
    }
    return test;
  }
  const check = (condition, detail) => ({ pass: Boolean(condition), detail });
  const finished = solutions.map((route, index) => play(index, route));
  const passed = finished.filter((test) => test.phase === 'victory').length;
  const protectedGame = new RescueGame();
  protectedGame.update(FLOW_TIME);
  const readyTick = protectedGame.tick;
  protectedGame.load(0);
  protectedGame.pull('BE');
  protectedGame.phase = 'paused';
  protectedGame.update(FLOW_TIME);
  const held = protectedGame.tick === readyTick && protectedGame.flow?.elapsed === 0;
  protectedGame.phase = 'playing';
  protectedGame.update(FLOW_TIME);
  const validGeometry = LEVELS.every(({ nodes, pins, home }) => home && new Set(pins.map(({ id }) => id)).size === pins.length &&
    pins.every(({ from, to }) => nodes[from] && nodes[to] &&
      nodes[from] !== nodes[to] &&
      Math.abs(nodes[from].x - nodes[to].x) + Math.abs(nodes[from].y - nodes[to].y) <= 109));
  const cold = play(7, 'CF FE');
  return {
    layouts: check(STAGES.length * 2 === LEVELS.length && validGeometry, 'Ten chapters with two dives and valid adjacent pin connections.'),
    campaign: check(passed === LEVELS.length, passed + ' of ' + LEVELS.length + ' handmade solutions reached victory.'),
    sharkLoss: check(play(4, 'EH FE CF').phase === 'gameover', 'A shark entering the mermaid chamber ends the dive.'),
    waterLoss: check(play(1, 'EF DE AD').phase === 'gameover', 'Diverting the only water drop into the drain ends the dive.'),
    neutralization: check(cold.hazards === 0 && cold.score > 0 && cold.delivered === 0, 'Lava stops a shark and scores a reaction before any delivery.'),
    clock: check(held && readyTick === 0 && protectedGame.tick === 1 && protectedGame.contents.E === 'w', 'Ready and pause freeze the tick and flow. Live updates resume both.'),
  };
}

window.__omGame = {
  getState: () => {
    const phase = PHASE[game.phase];
    const { x, y } = game.level.home;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x, z: y } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats: () => ({
    score: game.score, level: game.index + 1, stage: Math.floor(game.index / 2) + 1,
    tick: game.tick, pulled: game.open.size, remaining: game.level.pins.length - game.open.size,
    water: game.delivered, goal: game.level.goal, hazards: game.hazards,
    completed: profile.complete.size, muted: Number(audio.muted), moving: Number(Boolean(game.flow)),
  }),
  sendAction,
  runSelfTests,
};

stageSelect.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stageSelect.value) * 2 + 1 }));
dives.addEventListener('change', (event) => sendAction({
  type: 'select_level', level: Number(stageSelect.value) * 2 + Number(event.target.value) + 1,
}));
playButton.addEventListener('click', () => sendAction('start'));
pauseButton.addEventListener('click', () => sendAction('pause'));
soundButton.addEventListener('click', () => sendAction('mute'));
retryButton.addEventListener('click', () => sendAction('restart'));
resultButton.addEventListener('click', () => sendAction(resultButton.dataset.action));
byId('menu').addEventListener('click', () => sendAction('title'));

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key === 'Tab' && !overlay.hidden) {
    const controls = [...overlay.querySelectorAll('button')].filter((button) => !button.hidden);
    const edge = event.shiftKey ? controls[0] : controls.at(-1);
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? controls.at(-1) : controls[0]).focus();
    }
  }
});

document.addEventListener('visibilitychange', () => {
  previousFrame = null;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frame(now) {
  const dt = previousFrame === null ? 0 : Math.min(MAX_FRAME, Math.max(0, (now - previousFrame) / 1000));
  previousFrame = now;
  if (game.phase === 'playing') {
    game.update(dt);
    if (game.events.length) {
      renderHud();
      processEvents();
    }
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

updateSelection();
updateSound();
renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);
requestAnimationFrame(frame);
bootstrapGameSdk('mermaid-pin-rescue');
