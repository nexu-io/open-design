import { bootstrapGameSdk } from './sdk.js';
import { HEIGHT, MAX_RANK, MODES, STAGES, TOWERS, WIDTH, upgradeCost } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { InkAudio } from './audio.js';

const game = new Game();
const audio = new InkAudio();
const get = id => document.getElementById(id);
const ui = Object.fromEntries([
  'field', 'hud', 'chapter', 'mode-label', 'health', 'gold', 'wave', 'pause', 'sound',
  'pads', 'dock', 'selection', 'tip', 'shop', 'launch', 'title', 'stage', 'mode', 'play',
  'dialog', 'dialog-title', 'dialog-copy', 'dialog-seal', 'continue', 'retry', 'stages',
].map(id => [id, get(id)]));
const renderer = new Renderer(ui.field);
const towerTypes = Object.keys(TOWERS);
let displayedMap;
let summary = '';
let shopLayout = '';

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  if (!game.action(action)) return false;
  if (['start', 'restart', 'resume', 'next_level', 'send_wave', 'build', 'upgrade'].includes(type)) audio.unlock();
  if (['start', 'restart', 'title', 'next_level', 'select_stage'].includes(type)) renderer.reset();
  sync();
  return true;
}

function getState() {
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: 0, z: 0 } },
    phase: game.phase,
    result: game.phase === 'win' || game.phase === 'loss' ? game.phase : null,
  };
}

window.__omGame = {
  getState, getStats: () => game.getStats(), sendAction, runSelfTests,
  start: () => sendAction('start'), restart: () => sendAction('restart'),
};

STAGES.forEach(({ name }, index) => ui.stage.add(new Option(String(index + 1).padStart(2, '0') + ' · ' + name, index)));
for (const [id, { name }] of Object.entries(MODES)) ui.mode.add(new Option(name, id));

function shopButton(type, title, caption, action) {
  const { glyph, color } = TOWERS[type];
  const button = document.createElement('button');
  button.type = 'button';
  button.style.setProperty('--tower', color);
  const mark = document.createElement('span');
  mark.className = 'glyph';
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = glyph;
  const body = document.createElement('span');
  const name = document.createElement('strong');
  const price = document.createElement('small');
  name.textContent = title;
  price.textContent = caption;
  body.append(name, price);
  button.append(mark, body);
  button.title = TOWERS[type].role;
  button.addEventListener('click', () => sendAction(action));
  return button;
}

function sync() {
  const stats = game.getStats();
  const { phase, selected, active } = game;
  const key = [phase, selected, active, stats.level, game.mode, stats.health, stats.gold, stats.wave, stats.score, stats.bestCombo, game.towers[selected]?.rank].join('|');
  if (key === summary) return;
  summary = key;
  const isReady = phase === 'ready';
  const isPlaying = phase === 'playing';
  const wasDialog = !ui.dialog.hidden;
  const wasTitle = !ui.title.hidden;
  ui.title.hidden = !isReady;
  ui.hud.hidden = ui.dock.hidden = isReady;
  ui.hud.inert = ui.dock.inert = !isPlaying;
  ui.pads.hidden = !isPlaying;
  ui.dialog.hidden = isReady || isPlaying;
  ui.stage.value = game.level;
  ui.mode.value = game.mode;
  ui.chapter.textContent = String(stats.level).padStart(2, '0') + ' / ' + game.stage.name;
  ui['mode-label'].textContent = MODES[game.mode].name + ' · ' + stats.score.toLocaleString('en') + ' pts';
  ui.health.textContent = stats.health;
  ui.gold.textContent = stats.gold;
  ui.wave.textContent = stats.wave + '/' + stats.waves;
  ui.launch.disabled = active || !isPlaying;
  ui.launch.textContent = active ? 'Wave ' + stats.wave + ' in progress'
    : stats.wave < stats.waves ? 'Send wave ' + (stats.wave + 1) : 'Waves cleared';

  if (displayedMap !== game.map) {
    displayedMap = game.map;
    ui.pads.replaceChildren(...game.map.pads.map(([x, y], pad) => {
      const button = document.createElement('button');
      button.className = 'site';
      button.type = 'button';
      button.style.left = x / WIDTH * 100 + '%';
      button.style.top = y / HEIGHT * 100 + '%';
      button.addEventListener('click', () => sendAction({ type: 'select_pad', pad }));
      return button;
    }));
  }
  Array.from(ui.pads.children).forEach((button, pad) => {
    const tower = game.towers[pad];
    button.setAttribute('aria-pressed', String(pad === selected));
    button.setAttribute('aria-label', 'Tile ' + (pad + 1) + (tower
      ? ', ' + TOWERS[tower.type].name + ' rank ' + tower.rank : ', empty'));
  });

  const tower = game.towers[selected];
  const layout = tower ? tower.type + tower.rank : 'choices';
  if (shopLayout !== layout) {
    shopLayout = layout;
    const focused = ui.shop.contains(document.activeElement);
    if (tower) {
      const label = tower.rank < MAX_RANK ? upgradeCost(tower.type, tower.rank) + ' gold' : 'Max rank';
      ui.shop.replaceChildren(shopButton(tower.type, tower.rank < MAX_RANK ? 'Upgrade ' + TOWERS[tower.type].name : TOWERS[tower.type].name, label, 'upgrade'));
    } else {
      ui.shop.replaceChildren(...towerTypes.map(type => shopButton(type, TOWERS[type].name, TOWERS[type].cost + ' gold', { type: 'build', tower: type })));
    }
    if (focused) ui.shop.firstChild.focus({ preventScroll: true });
  }
  if (tower) {
    ui.selection.textContent = TOWERS[tower.type].name + ' · Rank ' + tower.rank;
    ui.tip.textContent = TOWERS[tower.type].role;
    ui.shop.firstChild.disabled = tower.rank >= MAX_RANK || stats.gold < upgradeCost(tower.type, tower.rank);
  } else {
    ui.selection.textContent = selected < 0 ? 'Tower workshop' : 'Tile ' + (selected + 1);
    ui.tip.textContent = selected < 0 ? 'Select a marked tile' : 'Choose a tower';
    Array.from(ui.shop.children).forEach((button, index) => {
      button.disabled = selected < 0 || stats.gold < TOWERS[towerTypes[index]].cost;
    });
  }

  if (!ui.dialog.hidden) {
    const paused = phase === 'paused';
    const won = phase === 'win';
    const last = game.level === STAGES.length - 1;
    ui['dialog-seal'].textContent = paused ? '墨' : won ? '勝' : '破';
    ui['dialog-title'].textContent = paused ? 'Paused' : won ? (last ? 'The scroll is safe' : 'Stage cleared') : 'The gate fell';
    ui['dialog-copy'].textContent = paused ? game.stage.name
      : stats.score.toLocaleString('en') + ' points · ' + stats.kills + ' defeated · Best combo ' + stats.bestCombo;
    ui.continue.hidden = !paused && !won;
    ui.continue.textContent = paused ? 'Resume' : last ? 'Stage selection' : 'Next stage';
    ui.stages.hidden = won && last;
    if (!wasDialog) (ui.continue.hidden ? ui.retry : ui.continue).focus({ preventScroll: true });
  } else if (isReady && wasDialog) {
    ui.play.focus({ preventScroll: true });
  } else if (isPlaying && (wasDialog || wasTitle)) {
    (wasTitle ? ui.pads.firstChild : ui.launch.disabled ? ui.pause : ui.launch).focus({ preventScroll: true });
  }
}

const updateSelection = () => sendAction({ type: 'select_stage', stage: Number(ui.stage.value), mode: ui.mode.value });
ui.stage.addEventListener('change', updateSelection);
ui.mode.addEventListener('change', updateSelection);
ui.play.addEventListener('click', () => sendAction('start'));
ui.launch.addEventListener('click', () => sendAction('send_wave'));
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.retry.addEventListener('click', () => sendAction('restart'));
ui.stages.addEventListener('click', () => sendAction('title'));
ui.continue.addEventListener('click', () => sendAction(game.phase === 'paused' ? 'resume' : game.level === STAGES.length - 1 ? 'title' : 'next_level'));
ui.sound.addEventListener('click', () => {
  const muted = audio.toggle();
  ui.sound.setAttribute('aria-pressed', String(muted));
  ui.sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});
ui.field.addEventListener('pointerdown', () => sendAction({ type: 'select_pad', pad: -1 }));

document.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.target.tagName === 'SELECT') return;
  const key = event.key.toLowerCase();
  let handled = false;
  if (key === 'escape' || key === 'p') handled = sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  else if (key === 'enter' && event.target === document.body) handled = sendAction('start');
  else if (key === 'w') handled = sendAction('send_wave');
  else if (key === 'u') handled = sendAction('upgrade');
  else if (['1', '2', '3'].includes(key)) handled = sendAction({ type: 'build', tower: towerTypes[Number(key) - 1] });
  if (handled) event.preventDefault();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
window.addEventListener('resize', () => renderer.resize());

let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.max(0, Math.min((now - previous) / 1000, .05));
  previous = now;
  game.update(dt);
  const events = game.events.splice(0);
  if (events.length) {
    renderer.react(events);
    audio.play(events);
    sync();
  }
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}
renderer.resize();
sync();
renderer.draw(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('word-tower-defense');
