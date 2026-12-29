import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { BIOMES, HEIGHT, SAVE_SLOT, STAGES, TIERS, WIDTH, clamp } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { ReefAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const machine = byId('machine');
const canvas = byId('arena');
const title = byId('title-screen');
const hud = byId('hud');
const results = byId('result');
const primary = byId('result-primary');
const restart = byId('result-restart');
const menu = byId('result-title-screen');
const pause = byId('pause');
const mute = byId('mute');
const boost = byId('boost');
const stageButton = byId('stage-select');
const picker = byId('stage-picker');
const biomeButtons = Array.from(byId('biomes').querySelectorAll('button'));
const healthMarks = Array.from(byId('health').children);

const game = new Game();
const renderer = new Renderer(canvas);
const audio = new ReefAudio();
const controls = new Set();
const moveKeys = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyW', 'KeyA', 'KeyS', 'KeyD']);
let pointer = null;
let shownState = '';
let resultAt = 0;
let best = 0;
let previousStats = '';
let previousFrame = null;

function loadProgress() {
  try {
    const saved = JSON.parse(sdkStorage.getItem(SAVE_SLOT) || '{}');
    if (Number.isInteger(saved.unlocked)) game.unlocked = clamp(saved.unlocked, 1, STAGES.length);
    if (Number.isInteger(saved.best)) best = Math.max(0, saved.best);
    if (Number.isInteger(saved.biome)) game.selectBiome(saved.biome);
    audio.mute(saved.muted === true);
  } catch {
    // Storage can be blocked in an embedded preview.
  }
}

function saveProgress() {
  best = Math.max(game.score, best);
  try {
    sdkStorage.setItem(SAVE_SLOT, JSON.stringify({ unlocked: game.unlocked, best, biome: game.biome, muted: audio.muted }));
  } catch {
    // The current run continues in memory.
  }
}

function text(id, value) {
  const node = byId(id);
  if (node.textContent !== String(value)) node.textContent = value;
}

function padded(value, digits = 2) {
  return String(value).padStart(digits, '0');
}

function setPicker(open) {
  picker.hidden = !open;
  stageButton.setAttribute('aria-expanded', String(open));
  if (!open) return;
  const options = STAGES.map((stage, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.stage = i;
    button.disabled = i >= game.unlocked;
    button.setAttribute('aria-pressed', String(i === game.index));
    const name = document.createElement('span');
    name.textContent = padded(i + 1) + '  ' + stage.name;
    button.append(name);
    if (button.disabled) {
      const label = document.createElement('small');
      label.textContent = 'Locked';
      button.append(label);
    }
    return button;
  });
  picker.replaceChildren(...options);
}

function refreshTitle() {
  machine.style.setProperty('--accent', BIOMES[game.biome].accent);
  for (const button of biomeButtons) {
    button.setAttribute('aria-pressed', String(Number(button.dataset.biome) === game.biome));
  }
  text('stage-label', 'STAGE ' + padded(game.index + 1) + ' / ' + padded(STAGES.length));
  stageButton.setAttribute('aria-label', 'Stage ' + (game.index + 1) + ' of ' + STAGES.length + ', ' + game.stage.name);
  mute.setAttribute('aria-pressed', String(audio.muted));
  mute.setAttribute('aria-label', audio.muted ? 'Unmute sound' : 'Mute sound');
}

function refreshHud() {
  const stats = game.stats();
  const boss = game.boss;
  const cooldown = Math.ceil(stats.boostCooldown);
  const serialized = [stats.level, stats.xp, stats.health, stats.score, stats.biome, cooldown, stats.shield,
    Math.ceil(stats.magnet), boss?.phase, boss?.marks].join(',');
  if (serialized === previousStats) return;
  previousStats = serialized;
  text('tier-index', padded(stats.tier));
  text('tier-name', TIERS[stats.tier].name);
  text('hud-stage', 'STAGE ' + padded(stats.level) + ' / ' + padded(STAGES.length));
  text('score', padded(stats.score, 5));
  text('xp-value', stats.xp + ' / ' + stats.xpGoal + ' XP');
  const meter = byId('xp-meter');
  meter.setAttribute('aria-valuemax', stats.xpGoal);
  meter.setAttribute('aria-valuenow', stats.xp);
  byId('xp-fill').style.width = 100 * stats.xp / stats.xpGoal + '%';
  byId('health').setAttribute('aria-label', stats.health + ' health');
  healthMarks.forEach((mark, index) => mark.classList.toggle('lost', index >= stats.health));
  text('hud-biome', BIOMES[game.biome].name.toUpperCase());
  text('hud-tip', stats.magnet ? 'Magnet active · ' + Math.ceil(stats.magnet) + 's'
    : stats.shield ? 'Shield ready' : boss ? 'Dodge the charge, then bite' : stats.level >= 3 ? game.stage.name : 'Eat smaller creatures');
  boost.setAttribute('aria-disabled', String(cooldown > 0));
  text('boost-label', cooldown > 0 ? cooldown + 's' : 'DASH');
  const mission = byId('mission');
  mission.hidden = !boss || boss.marks === 0;
  mission.dataset.open = String(boss?.phase === 'open');
  if (boss) text('mission', boss.phase === 'open' ? 'Bite now · ' + boss.marks + ' left' : boss.name + ' · Dodge the charge');
}

function showResult(state) {
  const final = game.index === STAGES.length - 1;
  const score = 'Score ' + game.score.toLocaleString() + ' · Best ' + best.toLocaleString();
  if (state === 'paused') {
    text('result-kicker', game.stage.name.toUpperCase());
    text('result-title', 'Paused');
    text('result-copy', 'Your reef will be here when you’re ready.');
    primary.dataset.action = 'resume';
    primary.textContent = 'RESUME';
  } else if (state === 'gameover') {
    text('result-kicker', 'RUN ENDED');
    text('result-title', 'Predator’s prey');
    text('result-copy', score);
    primary.dataset.action = 'restart';
    primary.textContent = 'TRY AGAIN';
  } else {
    text('result-kicker', final ? 'CAMPAIGN COMPLETE' : 'STAGE CLEAR');
    text('result-title', final ? 'Apex King' : 'You evolved!');
    text('result-copy', final ? score : 'Next form: ' + TIERS[game.player.tier + 1].name);
    primary.dataset.action = final ? 'title' : 'next_level';
    primary.textContent = final ? 'MAIN MENU' : 'NEXT STAGE';
  }
  restart.hidden = state === 'gameover';
  menu.hidden = state === 'victory' && final;
  results.hidden = false;
  primary.focus({ preventScroll: true });
}

function refreshState(now) {
  if (game.state !== shownState) {
    const old = shownState;
    shownState = game.state;
    title.hidden = shownState !== 'title';
    hud.hidden = shownState === 'title';
    pause.hidden = shownState !== 'playing';
    results.hidden = true;
    mute.inert = shownState !== 'title' && shownState !== 'playing';
    boost.inert = shownState !== 'playing';
    if (shownState !== 'title') setPicker(false);
    if (shownState === 'victory' || shownState === 'gameover') {
      stopInput();
      saveProgress();
      resultAt = now + (shownState === 'victory' && !renderer.reduced ? 520 : 0);
    } else if (shownState === 'paused') {
      resultAt = now;
    } else if (shownState === 'title' && old) {
      byId('play').focus({ preventScroll: true });
    } else if (shownState === 'playing' && old) {
      canvas.focus({ preventScroll: true });
    }
  }
  if (results.hidden && (shownState === 'paused' || shownState === 'victory' || shownState === 'gameover') && now >= resultAt) {
    showResult(shownState);
  }
}

function stopInput() {
  if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  pointer = null;
  controls.clear();
  game.target = null;
  game.direction = { x: 0, y: 0 };
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  if (type === 'steer' || type === 'move' || type === 'drag') return game.steer(action.x, action.y);
  if (type === 'release' || type === 'stop') {
    stopInput();
    return true;
  }
  if (type === 'select_biome') {
    const index = typeof action.biome === 'string' ? BIOMES.findIndex((item) => item.id === action.biome) : action.biome;
    if (!game.selectBiome(index)) return false;
    refreshTitle();
    saveProgress();
    return true;
  }
  if (type === 'select_stage') {
    if (!game.selectStage(action.level - 1)) return false;
    setPicker(false);
    refreshTitle();
    return true;
  }
  if (type === 'mute') {
    audio.mute(typeof action.muted === 'boolean' ? action.muted : !audio.muted);
    if (!audio.muted) audio.unlock();
    refreshTitle();
    saveProgress();
    return true;
  }
  const old = game.state;
  if (!game.action(type)) return false;
  if (type === 'restart' || type === 'start' || type === 'next_level' || type === 'title') {
    renderer.resetEffects();
    stopInput();
    previousStats = '';
    refreshTitle();
  } else if (old !== game.state) {
    stopInput();
  }
  refreshHud();
  refreshState(performance.now());
  return true;
}

loadProgress();

let __omTick = 0;
function __omStateObj(raw) {
  const phase = raw === 'title' ? 'ready' : raw === 'victory' ? 'win' : raw === 'gameover' ? 'loss' : (raw || 'ready');
  return { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase, result: (phase === 'win' || phase === 'loss') ? phase : null };
}
window.__omGame = {
  getState: () => __omStateObj(game.state),
  getStats: () => ({ ...(({ ...game.stats(), best: Math.max(best, game.score) })), tick: ++__omTick }),
  sendAction,
  runSelfTests,
};

function activate(action) {
  audio.unlock();
  sendAction(action);
}

function updateDirection() {
  const has = (...keys) => Number(keys.some((key) => controls.has(key)));
  game.direction = { x: has('ArrowRight', 'KeyD') - has('ArrowLeft', 'KeyA'), y: has('ArrowDown', 'KeyS') - has('ArrowUp', 'KeyW') };
}

function movePointer(event) {
  const rect = canvas.getBoundingClientRect();
  game.steer((event.clientX - rect.left) / rect.width * WIDTH, (event.clientY - rect.top) / rect.height * HEIGHT);
}

canvas.addEventListener('pointerdown', (event) => {
  if (game.state !== 'playing' || pointer !== null || event.button !== 0) return;
  audio.unlock();
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  movePointer(event);
});
canvas.addEventListener('pointermove', (event) => {
  if (event.pointerId === pointer) movePointer(event);
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, (event) => {
    if (event.pointerId !== pointer) return;
    pointer = null;
    game.target = null;
  });
}

document.addEventListener('keydown', (event) => {
  if (event.code === 'Escape') {
    if (!picker.hidden) {
      setPicker(false);
      stageButton.focus();
    } else if (game.state === 'paused') activate('resume');
    else if (game.state === 'playing') activate('pause');
    return;
  }
  if (event.code === 'Tab' && !results.hidden) {
    const focusable = [primary, restart, menu].filter((node) => !node.hidden);
    const index = focusable.indexOf(document.activeElement);
    const next = (index + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length;
    event.preventDefault();
    focusable[next].focus();
    return;
  }
  if (game.state !== 'playing') return;
  if (moveKeys.has(event.code)) {
    event.preventDefault();
    controls.add(event.code);
    updateDirection();
  } else if (event.code === 'Space' && !event.repeat && !(event.target instanceof HTMLButtonElement && event.target.matches(':focus-visible'))) {
    event.preventDefault();
    activate('boost');
  }
});
document.addEventListener('keyup', (event) => {
  if (controls.delete(event.code)) updateDirection();
});
document.addEventListener('visibilitychange', () => {
  previousFrame = null;
  if (document.hidden && game.state === 'playing') sendAction('pause');
});
window.addEventListener('blur', stopInput);

byId('play').addEventListener('click', () => activate('start'));
pause.addEventListener('click', () => activate('pause'));
mute.addEventListener('click', () => sendAction('mute'));
boost.addEventListener('click', () => activate('boost'));
primary.addEventListener('click', () => activate(primary.dataset.action));
restart.addEventListener('click', () => activate('restart'));
menu.addEventListener('click', () => activate('title'));
stageButton.addEventListener('click', () => setPicker(picker.hidden));
picker.addEventListener('click', (event) => {
  const button = event.target.closest('[data-stage]');
  if (button && sendAction({ type: 'select_stage', level: Number(button.dataset.stage) + 1 })) stageButton.focus();
});
title.addEventListener('click', (event) => {
  if (!picker.hidden && !event.target.closest('#stage-picker, #stage-select')) setPicker(false);
});
for (const button of biomeButtons) {
  button.addEventListener('click', () => sendAction({ type: 'select_biome', biome: Number(button.dataset.biome) }));
}

function frame(now) {
  const dt = previousFrame === null ? 0 : clamp((now - previousFrame) / 1000, 0, .045);
  previousFrame = now;
  game.update(dt);
  for (const event of game.events.splice(0)) {
    renderer.receive(event);
    audio.play(event.type);
  }
  renderer.draw(game, game.state === 'paused' ? 0 : dt);
  if (game.state !== 'title') refreshHud();
  refreshState(now);
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.resize()).observe(canvas);
renderer.resize();
refreshTitle();
refreshState(performance.now());
renderer.draw(game, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('apex-food-chain');
