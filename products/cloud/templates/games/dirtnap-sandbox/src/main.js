import { bootstrapGameSdk } from './sdk.js';
import { WIDTH, DEPTH, TOOLS, LEVELS } from './config.js';
import { Sandbox, inBounds, runSelfTests } from './game.js';
import { SandboxRenderer } from './renderer.js';
import { TerrainAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const svg = (name) => `<svg aria-hidden="true"><use href="#icon-${name}"/></svg>`;
const canvas = byId('world');
const selector = byId('stage-select');
const toolBar = byId('tools');
const overlay = byId('overlay');
const audio = new TerrainAudio();
const game = new Sandbox();
const tools = Object.keys(TOOLS);
const directions = {
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
  up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0],
};
let renderer;
let pointer = null;
let previousPhase;
let hudElapsed = 0;

window.__omGame = {
  getState: () => ({
    selfId: 'player-1',
    players: { 'player-1': { connected: true, ...game.cursor } },
    phase: game.phase,
    result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
  }),
  getStats: () => ({
    score: game.score,
    level: game.level + 1,
    tick: game.tick,
    edits: game.edits,
    combo: game.combo,
    creatures: game.creatures.length,
    water: Math.round(game.water.reduce((sum, depth) => sum + depth, 0) * 100) / 100,
  }),
  sendAction,
  runSelfTests,
};

function setTool(tool) {
  if (!Object.hasOwn(TOOLS, tool) || game.phase !== 'playing') return false;
  game.tool = tool;
  paintToolBar();
  return true;
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  if (!input || typeof input !== 'object') return false;
  const { type, x = game.cursor.x, z = game.cursor.z, tool = game.tool } = input;
  switch (type) {
    case 'start':
      if (game.phase !== 'ready') return false;
      {
        const selection = Number(input.level ?? selector.value);
        if (!Number.isInteger(selection) || selection < -1 || selection >= LEVELS.length) return false;
        begin(selection);
      }
      return true;
    case 'restart':
      begin(game.phase === 'ready' ? Number(selector.value) : game.level);
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      syncPhase();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      syncPhase();
      return true;
    case 'next_level':
      if (game.phase !== 'win' || game.level < 0 || game.level + 1 >= LEVELS.length) return false;
      begin(game.level + 1);
      return true;
    case 'menu':
      selector.value = String(game.level);
      game.reset(game.level, 'ready');
      renderer?.reset(game);
      syncPhase();
      return true;
    case 'select_tool': return setTool(tool);
    case 'dig':
    case 'build':
    case 'water':
    case 'pour':
    case 'spawn':
      return apply(type === 'pour' ? 'water' : type, x, z);
    case 'apply':
    case 'tap':
      return apply(tool, x, z);
    case 'move':
      if (!Object.hasOwn(directions, input.direction)) return false;
      return move(...directions[input.direction]);
    default:
      return Object.hasOwn(directions, type) && move(...directions[type]);
  }
}

function move(dx, dz) {
  if (game.phase !== 'playing') return false;
  game.cursor.x = Math.max(0, Math.min(WIDTH - 1, game.cursor.x + dx));
  game.cursor.z = Math.max(0, Math.min(DEPTH - 1, game.cursor.z + dz));
  return true;
}

function apply(tool, x, z) {
  if (!game.use(tool, x, z)) return false;
  for (const event of game.events.splice(0)) {
    renderer?.emit(event);
    audio.play(event.tool, event.combo);
  }
  paintHUD();
  return true;
}

function paintToolBar() {
  for (const button of toolBar.children) {
    button.setAttribute('aria-pressed', String(button.dataset.tool === game.tool));
  }
  byId('tool-hint').textContent = TOOLS[game.tool].hint;
}

function paintHUD() {
  byId('score').textContent = game.score.toLocaleString('en-US');
  const progress = game.progress();
  for (const [i, row] of Array.from(byId('objectives').children).entries()) {
    const { count } = game.layout.goals[i];
    row.lastElementChild.textContent = `${Math.min(progress[i], count)}/${count}`;
    row.dataset.complete = String(progress[i] >= count);
  }
}

function buildHUD() {
  byId('stage-index').textContent = game.level < 0 ? 'Open sandbox' : `Stage ${String(game.level + 1).padStart(2, '0')} / ${LEVELS.length}`;
  byId('stage-name').textContent = game.layout.name;
  byId('free-hint').hidden = game.level >= 0;
  byId('objectives').replaceChildren(...game.layout.goals.map(({ tool, label }) => {
    const item = document.createElement('li');
    item.innerHTML = `${svg(tool)}<span></span><strong></strong>`;
    item.firstElementChild.style.color = TOOLS[tool].color;
    item.children[1].textContent = label;
    return item;
  }));
  paintToolBar();
  paintHUD();
}

function begin(level) {
  audio.unlock();
  game.reset(level);
  selector.value = String(level);
  renderer?.reset(game);
  buildHUD();
  syncPhase();
}

function syncPhase() {
  const { phase } = game;
  const ready = phase === 'ready';
  const playing = phase === 'playing';
  document.body.dataset.phase = phase;
  byId('landing').hidden = !ready;
  byId('hud').hidden = ready;
  byId('dock').hidden = !playing;
  byId('pause').hidden = !playing;
  overlay.hidden = ready || playing;
  pointer = null;
  for (const id of ['hud', 'dock', 'world', 'sound']) byId(id).inert = !overlay.hidden;
  if (!overlay.hidden) {
    const paused = phase === 'paused';
    const canAdvance = phase === 'win' && game.level + 1 < LEVELS.length;
    byId('overlay-kicker').textContent = paused ? game.layout.name : 'Stage complete';
    byId('overlay-title').textContent = paused ? 'Paused' : 'Beautiful work.';
    byId('overlay-detail').textContent = paused ? 'Your sandbox is right where you left it.' : `${game.score.toLocaleString('en-US')} points earned`;
    byId('continue').textContent = paused ? 'Resume' : canAdvance ? 'Next stage' : 'Stage menu';
    byId('continue').dataset.action = paused ? 'resume' : canAdvance ? 'next_level' : 'menu';
    byId('stage-menu').hidden = !paused && !canAdvance;
    byId('continue').focus();
  } else if (previousPhase && previousPhase !== phase) {
    (ready ? byId('play') : canvas).focus({ preventScroll: true });
  }
  previousPhase = phase;
}

selector.add(new Option('Free Play · Open sandbox', '-1'));
LEVELS.forEach((level, i) => selector.add(new Option(`${String(i + 1).padStart(2, '0')} · ${level.name}`, String(i))));
selector.value = '0';
for (const [i, tool] of tools.entries()) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tool';
  button.dataset.tool = tool;
  button.style.setProperty('--tool', TOOLS[tool].color);
  button.innerHTML = `${svg(tool)}<span>${TOOLS[tool].name}</span><kbd aria-hidden="true">${i + 1}</kbd>`;
  button.addEventListener('click', () => {
    audio.unlock();
    setTool(tool);
    canvas.focus({ preventScroll: true });
  });
  toolBar.append(button);
}

byId('play').addEventListener('click', () => sendAction('start'));
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('retry').addEventListener('click', () => sendAction('restart'));
byId('stage-menu').addEventListener('click', () => sendAction('menu'));
byId('continue').addEventListener('click', (event) => sendAction(event.currentTarget.dataset.action));
byId('sound').addEventListener('click', (event) => {
  const muted = audio.toggle();
  const button = event.currentTarget;
  const label = muted ? 'Unmute sound' : 'Mute sound';
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-pressed', String(muted));
  button.title = label;
  button.innerHTML = svg(muted ? 'mute' : 'sound');
});

window.addEventListener('keydown', (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === 'Escape' && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    if (!event.repeat) sendAction(game.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (!overlay.hidden && event.key === 'Tab') {
    const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
    const edge = event.shiftKey ? buttons[0] : buttons.at(-1);
    if (document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? buttons.at(-1) : buttons[0]).focus();
    }
    return;
  }
  if (game.phase !== 'playing' || event.target.closest('button, select')) return;
  if (Object.hasOwn(directions, event.key)) {
    event.preventDefault();
    move(...directions[event.key]);
  } else if (event.code === 'Space' || event.key === 'Enter') {
    event.preventDefault();
    audio.unlock();
    sendAction('apply');
  } else if (/^[1-4]$/.test(event.key)) {
    setTool(tools[Number(event.key) - 1]);
  }
});

function aim(clientX, clientY) {
  const target = renderer?.pick(clientX, clientY);
  if (!target || !inBounds(target.x, target.z)) return null;
  game.cursor = target;
  return target;
}

function stroke(clientX, clientY) {
  const target = aim(clientX, clientY);
  if (!target) return;
  const from = pointer.last ?? target;
  const steps = Math.max(1, Math.abs(target.x - from.x), Math.abs(target.z - from.z));
  for (let n = 0; n <= steps; n++) {
    const x = Math.round(from.x + (target.x - from.x) * n / steps);
    const z = Math.round(from.z + (target.z - from.z) * n / steps);
    const cell = z * WIDTH + x;
    if (pointer.visited.has(cell)) continue;
    pointer.visited.add(cell);
    apply(game.tool, x, z);
  }
  pointer.last = target;
}

canvas.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || pointer || event.button !== 0) return;
  audio.unlock();
  canvas.focus({ preventScroll: true });
  canvas.setPointerCapture(event.pointerId);
  pointer = { id: event.pointerId, visited: new Set(), last: null };
  stroke(event.clientX, event.clientY);
});
canvas.addEventListener('pointermove', (event) => {
  if (game.phase !== 'playing') return;
  if (pointer?.id === event.pointerId) stroke(event.clientX, event.clientY);
  else if (!pointer && event.pointerType === 'mouse') aim(event.clientX, event.clientY);
});
for (const eventName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(eventName, (event) => {
    if (pointer?.id === event.pointerId) pointer = null;
  });
}

try {
  renderer = new SandboxRenderer(canvas, byId('popups'));
  renderer.reset(game);
  new ResizeObserver(() => renderer.resize()).observe(canvas);
} catch (error) {
  byId('graphics-error').hidden = false;
  console.error(error);
}
syncPhase();

let lastFrame = performance.now();
let sceneTime = 0;
function frame(now) {
  const dt = Math.max(0, Math.min((now - lastFrame) / 1000, 0.05));
  lastFrame = now;
  if (game.phase !== 'paused') sceneTime += dt;
  game.step(dt);
  if (game.phase !== previousPhase) syncPhase();
  for (const event of game.events.splice(0)) {
    renderer?.emit(event);
    audio.play(event.tool);
  }
  if (renderer) renderer.render(game, game.phase === 'paused' ? 0 : dt, sceneTime);
  hudElapsed += dt;
  if (hudElapsed > 0.12 && game.phase !== 'ready') {
    paintHUD();
    hudElapsed = 0;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('dirtnap-sandbox');
