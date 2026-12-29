import { bootstrapGameSdk } from './sdk.js';
import { FIELD, LEVELS, MODES, TOWERS } from './config.js';
import { Game, runGameChecks, upgradeCost } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('battlefield');
const title = byId('title-screen');
const battle = byId('battle-ui');
const overlay = byId('overlay');
const sites = byId('sites');
const stageSelect = byId('stage-select');
const modeSelect = byId('mode-select');
const notice = byId('notice');
const heroButton = byId('hero');
const launchButton = byId('launch');
const resumeButton = byId('continue');
const upgradeButton = byId('upgrade');
const buildButtons = [...document.querySelectorAll('[data-tower]')];
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const game = new Game();
const renderer = createRenderer(canvas);
const audio = createAudio();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

let level = 0;
let mode = 'standard';
let selected = -1;
let armed = false;
let target = null;
let muted = false;
let message = '';
let messageUntil = 0;
let lastFrame = 0;
let renderedPhase;
let siteButtons = [];

function readState(source) {
  const phase = phases[source.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null,
  };
}

function readStats(source) {
  return {
    score: source.score, level: source.level + 1, tick: source.tick, wave: source.wave,
    gold: source.gold, lives: source.lives, kills: source.kills, bestCombo: source.bestCombo,
    towers: source.nodes.filter(node => node.tower).length, enemies: source.enemies.length,
    leaks: source.leaks, heroCooldown: Math.ceil(source.hero),
  };
}

window.__omGame = {
  getState: () => readState(game),
  getStats: () => readStats(game),
  sendAction,
  runSelfTests() {
    const checks = runGameChecks();
    const sample = new Game();
    const expected = [
      ['title', 'ready', null], ['playing', 'playing', null], ['paused', 'paused', null],
      ['victory', 'win', 'win'], ['gameover', 'loss', 'loss'],
    ];
    const passes = expected.every(([internal, phase, result]) => {
      sample.phase = internal;
      const state = readState(sample);
      return state.phase === phase && state.result === result && state.players[state.selfId]?.connected;
    });
    const stable = readStats(sample).tick === 0 && readStats(sample).tick === 0;
    return { ...checks, bridge: { pass: passes && stable, detail: 'OpenGame phase and result mappings are correct and stats reads leave tick untouched' } };
  },
};

function setText(element, value) {
  const next = String(value);
  if (element.textContent !== next) element.textContent = next;
}

function setAttr(element, name, value) {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

function showMessage(text, duration = 2.4) {
  message = text;
  messageUntil = game.time + duration;
}

function arm(value) {
  armed = value;
  target = null;
}

function reset(phase) {
  game.reset(level, mode, phase);
  renderer.reset();
  selected = -1;
  arm(false);
  message = '';
  messageUntil = 0;
  lastFrame = 0;
  mountSites();
  updateTitle();
  refresh();
  if (phase === 'playing') siteButtons[0]?.focus({ preventScroll: true, focusVisible: false });
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action;
  if (!data || typeof data.type !== 'string') return false;
  let changed;
  const index = Number.isInteger(data.index) ? data.index : selected;
  switch (data.type) {
    case 'start':
      if (game.phase !== 'title') return false;
      reset('playing');
      return true;
    case 'restart':
      reset('playing');
      return true;
    case 'title':
      reset('title');
      byId('play').focus({ preventScroll: true });
      return true;
    case 'select_level':
      if (game.phase !== 'title' || !Number.isInteger(data.level) || !LEVELS[data.level - 1]) return false;
      level = data.level - 1;
      reset('title');
      return true;
    case 'select_mode':
      if (game.phase !== 'title' || !Object.hasOwn(MODES, data.mode)) return false;
      mode = data.mode;
      reset('title');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      arm(false);
      changed = true;
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      lastFrame = 0;
      changed = true;
      break;
    case 'next_level':
      if (game.phase !== 'victory' || level >= LEVELS.length - 1) return false;
      level++;
      reset('playing');
      return true;
    case 'select_node':
      if (game.phase !== 'playing' || !game.nodes[index]) return false;
      selected = index;
      changed = true;
      break;
    case 'build':
      changed = game.build(index, data.tower ?? data.towerType);
      if (changed) {
        // Clear the built site so the next tap can immediately open another build menu.
        selected = -1;
      }
      break;
    case 'upgrade':
      changed = game.upgrade(index);
      break;
    case 'launch_wave':
      changed = game.launch();
      break;
    case 'hero':
    case 'cast_hero':
      changed = game.strike(data.x === undefined && data.y === undefined ? undefined : { x: data.x, y: data.y });
      if (changed) arm(false);
      break;
    default:
      return false;
  }
  if (changed) {
    drainEvents();
    refresh();
  }
  return Boolean(changed);
}

function updateTitle() {
  stageSelect.value = level;
  modeSelect.value = mode;
  setText(byId('stage-count'), String(level + 1).padStart(2, '0') + ' / ' + LEVELS.length);
  setText(byId('stage-brief'), LEVELS[level].brief);
  byId('previous').disabled = level === 0;
  byId('next').disabled = level === LEVELS.length - 1;
}

function mountSites() {
  siteButtons = game.nodes.map((node, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.style.left = node.x / FIELD.width * 100 + '%';
    button.style.top = node.y / FIELD.height * 100 + '%';
    button.addEventListener('click', () => activate(armed ? { type: 'hero', x: node.x, y: node.y } : { type: 'select_node', index }));
    return button;
  });
  sites.replaceChildren(...siteButtons);
}

function drainEvents() {
  for (const event of game.events.splice(0)) {
    audio.play(event.type);
    renderer.addFx(event, reduced.matches);
    if (event.type === 'wave') showMessage('Wave ' + event.wave + ' incoming', 1.9);
    if (event.type === 'clear') showMessage('Wave cleared · Reinforcements funded', 2.3);
    if (event.type === 'leak') showMessage('Gate damaged', 1.1);
    if (event.type === 'hero') showMessage('Starfall unleashed', 1.25);
  }
}

function refreshOverlay(phase) {
  title.hidden = phase !== 'title';
  battle.hidden = phase === 'title';
  battle.inert = phase !== 'playing';
  sites.hidden = phase !== 'playing';
  overlay.hidden = phase === 'playing' || phase === 'title';
  if (overlay.hidden) return;
  const win = phase === 'victory';
  const paused = phase === 'paused';
  const next = level < LEVELS.length - 1;
  setText(byId('overlay-tag'), paused ? 'BATTLE PAUSED' : win ? 'STAGE CLEARED' : 'DEFENSE LOST');
  setText(byId('overlay-title'), paused ? game.stage.name : win ? 'Gate secured' : 'Gate breached');
  setText(byId('overlay-text'), paused ? 'Your towers are holding position.' :
    game.score.toLocaleString('en-US') + ' score · ' + game.kills + ' defeated · ×' + game.bestCombo + ' best combo');
  setText(resumeButton, paused ? 'Resume' : win ? (next ? 'Next stage' : 'Stage select') : 'Try again');
  byId('retry').hidden = !paused && (!win || !next);
  byId('leave').hidden = win && !next;
  resumeButton.focus({ preventScroll: true });
}

function refresh() {
  const { phase } = game;
  if (renderedPhase !== phase) {
    const resume = renderedPhase === 'paused' && phase === 'playing';
    renderedPhase = phase;
    refreshOverlay(phase);
    if (resume) byId('pause').focus({ preventScroll: true });
  }
  if (phase === 'title') return;
  setText(byId('battle-stage'), 'STAGE ' + String(level + 1).padStart(2, '0') + ' · ' + MODES[mode].name.toUpperCase());
  setText(byId('battle-name'), game.stage.name);
  setText(byId('lives'), game.lives);
  setText(byId('gold'), game.gold);
  setText(byId('wave'), game.wave + ' / ' + game.stage.waves.length);
  setText(byId('score'), 'Score ' + game.score.toLocaleString('en-US'));
  const tower = game.nodes[selected]?.tower;
  const info = tower && TOWERS[tower.type];
  byId('shop').hidden = Boolean(tower);
  byId('upgrade-row').hidden = !tower;
  setText(byId('dock-label'), tower ? info.name + ' · Rank ' + tower.rank :
    selected >= 0 ? 'Site ' + (selected + 1) + ' · Build a tower' : 'Tap a build site');
  if (tower) {
    setText(byId('tower-role'), info.role);
    const max = tower.rank === FIELD.maxRank;
    setText(upgradeButton, max ? 'Max rank' : 'Upgrade · ' + upgradeCost(tower) + ' gold');
    upgradeButton.disabled = max || game.gold < upgradeCost(tower);
  }
  for (const button of buildButtons) {
    const spec = TOWERS[button.dataset.tower];
    button.disabled = selected < 0 || game.gold < spec.cost;
  }
  siteButtons.forEach((button, i) => {
    const placed = game.nodes[i].tower;
    const instruction = placed ? TOWERS[placed.type].name + ', rank ' + placed.rank : 'Empty';
    setAttr(button, 'aria-label', 'Site ' + (i + 1) + ' · ' + instruction);
    setAttr(button, 'aria-pressed', String(selected === i));
  });
  launchButton.disabled = game.inWave;
  setText(launchButton.lastElementChild, game.inWave ? 'Wave active' : 'Send wave · ' + Math.max(0, Math.ceil(game.prep)) + 's');
  heroButton.disabled = game.hero > 0 || !game.enemies.length;
  setAttr(heroButton, 'aria-pressed', String(armed));
  setText(byId('hero-status'), game.hero > 0 ? Math.ceil(game.hero) + 's' : armed ? 'Aim' : game.enemies.length ? 'Ready' : '');
  const hint = armed ? 'Tap the battlefield to cast Starfall' :
    messageUntil > game.time ? message : game.combo >= 4 ? '×' + game.combo + ' combo' : '';
  notice.hidden = !hint;
  setText(notice, hint);
}

function activate(action) {
  audio.unlock();
  return sendAction(action);
}

LEVELS.forEach((stage, index) => stageSelect.add(new Option(stage.name, index)));
for (const button of buildButtons) {
  const spec = TOWERS[button.dataset.tower];
  button.title = spec.role;
  button.setAttribute('aria-description', spec.role);
  setText(button.querySelector('span'), spec.name);
  setText(button.querySelector('small'), spec.cost + ' gold');
  button.addEventListener('click', () => activate({ type: 'build', tower: button.dataset.tower }));
}
stageSelect.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(stageSelect.value) + 1 }));
modeSelect.addEventListener('change', () => sendAction({ type: 'select_mode', mode: modeSelect.value }));
byId('previous').addEventListener('click', () => sendAction({ type: 'select_level', level }));
byId('next').addEventListener('click', () => sendAction({ type: 'select_level', level: level + 2 }));
byId('play').addEventListener('click', () => activate('start'));
byId('pause').addEventListener('click', () => activate('pause'));
byId('retry').addEventListener('click', () => activate('restart'));
byId('leave').addEventListener('click', () => activate('title'));
upgradeButton.addEventListener('click', () => activate('upgrade'));
launchButton.addEventListener('click', () => activate('launch_wave'));
resumeButton.addEventListener('click', () => activate(game.phase === 'paused' ? 'resume' :
  game.phase === 'gameover' ? 'restart' : level < LEVELS.length - 1 ? 'next_level' : 'title'));
heroButton.addEventListener('click', () => {
  audio.unlock();
  arm(!armed);
  refresh();
});
byId('sound').addEventListener('click', event => {
  audio.unlock();
  muted = !muted;
  audio.mute(muted);
  event.currentTarget.setAttribute('aria-pressed', String(muted));
  event.currentTarget.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});

const tapField = event => {
  if (event.button !== 0 || game.phase !== 'playing') return;
  if (armed) {
    activate({ type: 'hero', ...renderer.point(event) });
  } else {
    selected = -1;
    refresh();
  }
};
canvas.addEventListener('pointerdown', tapField);
canvas.addEventListener('pointermove', event => {
  if (armed && event.pointerType === 'mouse') target = renderer.point(event);
});
canvas.addEventListener('pointerleave', () => { target = null; });
window.addEventListener('keydown', event => {
  if (event.repeat || event.target instanceof HTMLSelectElement || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === 'Escape') {
    if (armed) {
      arm(false);
      refresh();
    } else activate(game.phase === 'paused' ? 'resume' : 'pause');
  }
  if (event.key.toLowerCase() === 'q') activate('hero');
});
document.addEventListener('visibilitychange', () => {
  lastFrame = 0;
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});

function frame(now) {
  requestAnimationFrame(frame);
  const dt = lastFrame ? Math.max(0, Math.min(FIELD.maxStep, (now - lastFrame) / 1000)) : 0;
  lastFrame = now;
  if (document.hidden) return;
  if (game.phase === 'playing') {
    game.step(dt);
    if (!game.enemies.length && armed) arm(false);
    drainEvents();
    refresh();
  }
  renderer.render(game, dt, selected, target, reduced.matches);
}

reset('title');
if (location.hash === '#start') sendAction('start');
requestAnimationFrame(frame);
bootstrapGameSdk('invincible-tower-td');
