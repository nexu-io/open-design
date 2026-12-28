import { bootstrapGameSdk } from './sdk.js';
import { HEIGHT, WIDTH, STEP, WATER, LAVA, GLASS, BRICK, CLAY, levels, materials, routeX, tools } from './config.js';
import { ParticleWorld } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const host = byId('game');
const canvas = byId('canvas');
const select = byId('levels');
const toolbar = byId('toolbar');
const overlay = byId('overlay');
const game = new ParticleWorld();
const audio = createAudio();
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
let renderer, demo, goalViews = [], pressed = null, cursor = null, muted = false;
let lastTime, nextPaint = 0, demoTime = 0, announcedPhase;
const number = new Intl.NumberFormat();
const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

function openRoute(model, patch = true) {
  for (const lane of model.lanes) {
    if (lane.drain && patch) model.brush(...lane.drain, 'build');
    for (const row of lane.gates) model.brush(routeX(lane.route, row), row, 'dig');
  }
}

function getState() {
  const phase = phaseNames[game.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.cursor.x, z: game.cursor.y } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null
  };
}

function getStats() {
  return {
    score: game.score,
    level: game.level + 1,
    tick: game.tick,
    collected: game.lanes.reduce((total, lane) => total + lane.collected, 0),
    target: game.lanes.reduce((total, lane) => total + lane.goal, 0),
    combo: game.time - game.lastCatch < .4 ? game.combo : 0,
    spilled: game.spilled,
    reactions: game.reactions,
    bricks: game.bricks
  };
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  const type = input?.type ?? input?.action;
  const stage = Number(input?.level ?? input?.stage) - 1;
  const validStage = Number.isInteger(stage) && stage >= 0 && stage < levels.length;
  switch (type) {
    case 'start':
      startLevel(validStage ? stage : game.level);
      return true;
    case 'restart':
      startLevel(game.level);
      return true;
    case 'next_level':
      startLevel(Math.min(game.level + 1, levels.length - 1));
      return true;
    case 'select_level':
      if (!validStage || game.phase !== 'title') return false;
      game.load(stage, 'title');
      resetDemo(stage);
      sync();
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      pressed = null;
      sync(true);
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      sync(true);
      return true;
    case 'title':
      game.load(game.level, 'title');
      pressed = cursor = null;
      resetDemo(game.level === 0 ? 7 : game.level);
      sync(true);
      return true;
    case 'select_tool':
      if (game.phase !== 'playing' || !game.select(input.tool)) return false;
      syncTools();
      return true;
    case 'dig':
    case 'build':
    case 'sand':
    case 'water':
    case 'lava':
    case 'brush': {
      const x = input.x ?? game.cursor.x;
      const y = input.y ?? input.z ?? game.cursor.y;
      const changed = game.brush(x, y, type === 'brush' ? input.tool : type);
      if (changed) cursor = game.cursor;
      return changed;
    }
    case 'move': {
      const vector = moves[input.direction];
      if (!Array.isArray(vector) || game.phase !== 'playing') return false;
      moveCursor(...vector);
      return true;
    }
    default:
      return false;
  }
}

function runSelfTests() {
  const checks = {};
  function check(name, detail, test) {
    try {
      checks[name] = { pass: Boolean(test()), detail };
    } catch (error) {
      checks[name] = { pass: false, detail: `${detail} (${error.message})` };
    }
  }
  const run = (model, limit) => {
    for (let i = 0; i < limit; i++) model.advance(STEP);
  };
  check('phaseAndClock', 'The clock advances only while playing and resets on load.', () => {
    const model = new ParticleWorld();
    run(model, 6);
    if (model.tick !== 0) return false;
    model.load(0);
    run(model, 6);
    model.phase = 'paused';
    run(model, 6);
    if (model.tick !== 6) return false;
    model.load(0);
    return model.tick === 0;
  });
  check('digSeal', 'Dig clears a copper seal without removing the basalt walls.', () => {
    const model = new ParticleWorld(0, 'playing');
    const at = 11 * WIDTH + 18;
    return model.grid[at] === CLAY && model.brush(18, 11) && model.grid[at] === 0 && model.grid[at - 2] === 1;
  });
  check('reusableAlloy', 'A brick seals a drain and removing it refunds one unit.', () => {
    const model = new ParticleWorld(5, 'playing');
    const [x, y] = model.lanes[0].drain;
    return model.brush(x, y, 'build') && model.grid[y * WIDTH + x] === BRICK &&
      model.bricks === 8 && model.brush(x, y, 'dig') && model.bricks === 9;
  });
  check('reaction', 'Adjacent water and lava cool into obsidian.', () => {
    const model = new ParticleWorld(9, 'playing');
    const at = 8 * WIDTH + 17;
    model.grid[at] = WATER;
    model.grid[at + WIDTH] = LAVA;
    model.grid[at + WIDTH * 2] = BRICK;
    model.grid[at + WIDTH * 2 - 1] = BRICK;
    model.grid[at + WIDTH * 2 + 1] = BRICK;
    model.grid[at + WIDTH - 1] = BRICK;
    model.grid[at + WIDTH + 1] = BRICK;
    run(model, 1);
    return model.grid[at + WIDTH] === GLASS && model.reactions === 1;
  });
  check('leakLoss', 'An open drain exhausts the nine-particle spill allowance.', () => {
    const model = new ParticleWorld(5, 'playing');
    openRoute(model, false);
    run(model, 240);
    return model.phase === 'gameover' && model.spilled >= 9;
  });
  check('challengeSolutions', 'All nine collector challenges can be won with a positive score.', () => {
    return levels.every((level, i) => {
      if (level.free) return true;
      const model = new ParticleWorld(i, 'playing');
      openRoute(model);
      run(model, 260);
      return model.phase === 'victory' && model.score > 0;
    });
  });
  check('freeLab', 'Free Lab allows material painting without a win or loss condition.', () => {
    const model = new ParticleWorld(9, 'playing');
    if (!model.select('water') || !model.brush(15, 4)) return false;
    run(model, 75);
    return model.phase === 'playing' && model.grid.includes(WATER);
  });
  return checks;
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };

function startLevel(level) {
  audio.unlock();
  game.load(level);
  pressed = cursor = null;
  makeGoals();
  sync(true);
}

function resetDemo(level) {
  demo = new ParticleWorld(level, 'playing');
  openRoute(demo);
  demoTime = 0;
  demo.events.length = 0;
}

function moveCursor(dx, dy) {
  cursor = {
    x: clamp(game.cursor.x + dx, 1, WIDTH - 2),
    y: clamp(game.cursor.y + dy, 1, HEIGHT - 2)
  };
  game.cursor = cursor;
}

function makeGoals() {
  goalViews = game.lanes.map(lane => {
    const goal = document.createElement('div');
    const line = document.createElement('p');
    const name = document.createElement('span');
    const count = document.createElement('span');
    const bar = document.createElement('progress');
    name.textContent = materials[lane.kind].name;
    bar.setAttribute('aria-label', `${name.textContent} collected`);
    bar.max = lane.goal;
    goal.className = 'goal';
    goal.style.setProperty('--material', materials[lane.kind].color);
    line.append(name, count);
    goal.append(line, bar);
    return { goal, count, bar };
  });
  byId('goals').replaceChildren(...goalViews.map(view => view.goal));
}

const toolButtons = tools.map((tool, i) => {
  const button = document.createElement('button');
  const icon = document.createElement('span');
  button.type = 'button';
  button.className = 'tool';
  button.title = `${tool.name} (${i + 1})`;
  button.setAttribute('aria-keyshortcuts', String(i + 1));
  icon.textContent = tool.icon;
  icon.setAttribute('aria-hidden', 'true');
  button.append(icon, tool.name);
  button.style.setProperty('--material', tool.color);
  button.addEventListener('click', () => {
    sendAction({ type: 'select_tool', tool: tool.id });
    canvas.focus({ preventScroll: true });
  });
  toolbar.append(button);
  return button;
});

function syncTools() {
  tools.forEach((tool, i) => {
    toolButtons[i].hidden = Boolean(tool.material && !game.layout.free);
    toolButtons[i].setAttribute('aria-pressed', String(tool.id === game.tool));
    if (tool.id === game.tool) renderer?.setBrushColor(tool.color);
  });
}

function text(id, value) {
  const el = byId(id);
  if (el.textContent !== value) el.textContent = value;
}

function updateHud() {
  if (game.phase === 'title') return;
  text('score', number.format(game.score));
  text('supply-name', game.layout.free ? 'Reactions' : 'Alloy');
  text('supply', String(game.layout.free ? game.reactions : game.bricks));
  goalViews.forEach(({ count, bar }, i) => {
    const lane = game.lanes[i];
    const value = Math.min(lane.collected, lane.goal);
    const label = `${value} / ${lane.goal}`;
    if (count.textContent !== label) count.textContent = label;
    if (bar.value !== value) bar.value = value;
  });
}

function sync(focus = false) {
  announcedPhase = game.phase;
  const title = game.phase === 'title';
  const live = game.phase === 'playing';
  const paused = game.phase === 'paused';
  const win = game.phase === 'victory';
  host.dataset.screen = title ? 'title' : 'play';
  byId('title').hidden = !title;
  byId('hud').hidden = title;
  toolbar.hidden = byId('pause').hidden = title;
  overlay.hidden = title || live;
  byId('controls').inert = !overlay.hidden;
  canvas.tabIndex = live ? 0 : -1;
  select.value = String(game.level + 1);
  byId('play').firstChild.textContent = game.layout.free ? 'Enter lab ' : 'Play ';
  text('stage-number', game.layout.free ? 'Sandbox' : `Stage ${String(game.level + 1).padStart(2, '0')} / 09`);
  text('mission', game.layout.name);
  text('hint', game.layout.hint);
  syncTools();
  updateHud();
  if (!overlay.hidden) {
    text('dialog-kicker', paused ? 'Paused' : win ? 'Experiment complete' : 'Spill limit reached');
    text('dialog-title', paused ? game.layout.name : win ? 'Collectors full' : 'Containment lost');
    text('dialog-copy', paused ? 'Your experiment is on hold.' :
      win ? `${number.format(game.score)} points earned in ${game.layout.name}.` : 'Cap red drains with Build before opening the clay seals.');
    text('continue', paused ? 'Resume' : win ? game.level === 8 ? 'Open Free Lab' : 'Next stage' : 'Try again');
    byId('retry').hidden = !paused && !win;
  }
  renderer?.resize();
  if (focus) (title ? byId('play') : live ? canvas : byId('continue')).focus({ preventScroll: true });
}

function stroke(cell) {
  if (!cell) {
    if (pressed) pressed.cell = null;
    return;
  }
  const from = pressed?.cell ?? cell;
  const dx = cell.x - from.x;
  const dy = cell.y - from.y;
  const segments = Math.max(Math.abs(dx), Math.abs(dy), 1);
  for (let i = 1; i <= segments; i++) {
    game.brush(Math.round(from.x + dx * i / segments), Math.round(from.y + dy * i / segments));
  }
  game.cursor = cursor = cell;
  if (pressed) pressed.cell = cell;
}

levels.forEach((level, i) => {
  select.add(new Option(level.free ? 'Free Lab · Sandbox' : `${String(i + 1).padStart(2, '0')} · ${level.name}`, i + 1));
});
select.addEventListener('change', () => sendAction({ type: 'select_level', level: select.value }));
byId('play').addEventListener('click', () => sendAction('start'));
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('retry').addEventListener('click', () => sendAction('restart'));
byId('back').addEventListener('click', () => sendAction('title'));
byId('continue').addEventListener('click', () => {
  sendAction(game.phase === 'paused' ? 'resume' : game.phase === 'victory' ? 'next_level' : 'restart');
});
byId('sound').addEventListener('click', () => {
  muted = !muted;
  audio.setMuted(muted);
  byId('sound').setAttribute('aria-pressed', String(muted));
  byId('sound').setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  text('sound', muted ? 'Sound off' : 'Sound on');
});

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || pressed || event.button !== 0) return;
  const cell = renderer?.pick(event.clientX, event.clientY);
  if (!cell) return;
  event.preventDefault();
  canvas.focus({ preventScroll: true });
  audio.unlock();
  canvas.setPointerCapture(event.pointerId);
  pressed = { id: event.pointerId, cell: null };
  nextPaint = 0;
  stroke(cell);
});
canvas.addEventListener('pointermove', event => {
  if (game.phase !== 'playing' || (pressed && pressed.id !== event.pointerId)) return;
  const cell = renderer?.pick(event.clientX, event.clientY);
  if (pressed) stroke(cell);
  cursor = cell;
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, event => {
    if (pressed?.id === event.pointerId) pressed = null;
  });
}
canvas.addEventListener('pointerleave', () => {
  if (!pressed) cursor = null;
});

window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && ['playing', 'paused'].includes(game.phase)) {
    event.preventDefault();
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (event.key === 'Tab' && !overlay.hidden) {
    const available = [...overlay.querySelectorAll('button:not([hidden])')];
    const current = available.indexOf(document.activeElement);
    if (current === -1 || (!event.shiftKey && current === available.length - 1) || (event.shiftKey && current === 0)) {
      event.preventDefault();
      available[event.shiftKey ? available.length - 1 : 0].focus();
    }
    return;
  }
  if (game.phase !== 'playing' || event.altKey || event.ctrlKey || event.metaKey) return;
  const vector = moves[event.key];
  if (Array.isArray(vector)) {
    event.preventDefault();
    moveCursor(...vector);
  } else if (event.code === 'Space' && event.target === canvas) {
    event.preventDefault();
    audio.unlock();
    stroke(game.cursor);
  } else if (/^[1-5]$/.test(event.key)) {
    sendAction({ type: 'select_tool', tool: tools[Number(event.key) - 1].id });
  }
});
document.addEventListener('visibilitychange', () => {
  lastTime = undefined;
  if (document.hidden) sendAction('pause');
});

try {
  renderer = createRenderer(canvas, byId('stage'), byId('effects'));
  new ResizeObserver(() => renderer.resize()).observe(host);
} catch {
  byId('graphics-error').hidden = false;
  byId('play').disabled = true;
}
resetDemo(7);
sync();

function frame(time) {
  const dt = Math.min(.05, Math.max(0, (time - (lastTime ?? time)) / 1000));
  lastTime = time;
  if (game.phase === 'title') {
    demoTime += dt;
    if (demoTime > 3.8) resetDemo(demo.level);
    if (demo.layout.free && demo.tick % 6 === 0) {
      demo.brush(10, 5, 'sand');
      demo.brush(23, 5, 'water');
      demo.brush(26, 6, 'lava');
    }
    demo.advance(dt);
    for (const event of demo.events.splice(0)) {
      if (event.type === 'react' || event.complete) renderer?.emit(event);
    }
    renderer?.draw(demo, dt, false, null, motion.matches);
  } else {
    if (game.phase === 'playing' && pressed?.cell) {
      nextPaint -= dt;
      if (nextPaint <= 0) {
        stroke(pressed.cell);
        nextPaint = .065;
      }
    }
    game.advance(dt);
    for (const event of game.events.splice(0)) {
      renderer?.emit(event);
      audio.play(event);
    }
    if (announcedPhase !== game.phase) sync(true);
    updateHud();
    renderer?.draw(game, dt, game.phase === 'playing', cursor, motion.matches);
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('sandbox-particle-world');
