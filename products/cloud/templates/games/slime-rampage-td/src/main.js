import { bootstrapGameSdk } from './sdk.js';
import { FIELD, LEVELS, RULES, UPGRADES } from './config.js';
import { createGame, applyAction, advance, upgradeCost } from './game.js';
import { createRenderer } from './renderer.js';
import { createAudio } from './audio.js';

const element = id => document.getElementById(id);
const canvas = element('arena');
const game = createGame();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const controls = new Set();
let pointer = null, previousTime, sceneTime = 0, lastPhase;

window.__omGame = Object.freeze({
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: FIELD.turretX, z: FIELD.turretY } },
      phase, result: phase === 'win' || phase === 'loss' ? phase : null
    };
  },
  getStats() {
    return {
      score: game.score, level: game.level + 1, stageCount: LEVELS.length, tick: game.tick,
      coins: game.coins, health: game.integrity, charge: game.charge, kills: game.kills,
      combo: game.combo, enemies: game.enemies.length, elapsed: game.time,
      rapid: game.upgrades.rapid, power: game.upgrades.power, chain: game.upgrades.chain
    };
  },
  sendAction,
  runSelfTests
});

const audio = createAudio();
const renderer = createRenderer(canvas);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const ui = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), node => [node.id, node]));
const digits = new Intl.NumberFormat('en');
const numbered = index => String(index + 1).padStart(2, '0');

const tally = Array.from({ length: FIELD.integrity }, () => document.createElement('i'));
ui.hearts.append(...tally);
LEVELS.forEach((level, index) => {
  const option = document.createElement('option');
  option.value = index + 1;
  option.textContent = numbered(index) + ' · ' + level.name;
  ui['stage-choice'].append(option);
  ui['stage-track'].append(document.createElement('i'));
});

const upgrades = Object.entries(UPGRADES).map(([id, upgrade]) => {
  const button = document.createElement('button');
  button.className = 'upgrade';
  const copy = document.createElement('span');
  const title = document.createElement('strong');
  const detail = document.createElement('small');
  detail.textContent = upgrade.description;
  copy.append(title, detail);
  const price = document.createElement('b');
  button.append(copy, price);
  button.addEventListener('click', () => sendAction({ type: 'upgrade', id }));
  ui.upgrades.append(button);
  return { id, button, title, price, upgrade };
});

function copy(node, value) {
  const text = String(value);
  if (node.textContent !== text) node.textContent = text;
}

function fill(node, fraction) {
  const width = Math.round(fraction * 100) + '%';
  if (node.style.width !== width) node.style.width = width;
}

function sync() {
  const { phase, level, integrity, coins, score, charge, combo } = game;
  const title = phase === 'title', playing = phase === 'playing';
  const won = phase === 'victory', lost = phase === 'gameover', paused = phase === 'paused';
  const final = won && level === LEVELS.length - 1;
  const stage = LEVELS[level];
  ui.title.hidden = !title;
  ui.hud.hidden = title;
  ui.hud.inert = !playing;
  ui.deck.hidden = !playing;
  ui.overlay.hidden = !(won || lost || paused);
  ui.sound.hidden = !title && !playing;
  canvas.tabIndex = playing ? 0 : -1;
  if (title) {
    ui['stage-choice'].value = level + 1;
    copy(ui['stage-region'], stage.region);
    ui.prev.disabled = level === 0;
    ui.next.disabled = level === LEVELS.length - 1;
    Array.from(ui['stage-track'].children).forEach((bar, index) => bar.classList.toggle('active', level === index));
  } else {
    copy(ui.wave, 'STAGE ' + numbered(level) + ' / ' + LEVELS.length);
    copy(ui['stage-name'], stage.name);
    copy(ui.health, integrity + ' of ' + FIELD.integrity);
    tally.forEach((pip, index) => pip.classList.toggle('spent', integrity <= index));
    copy(ui.score, digits.format(score));
    copy(ui.coins, coins);
    const percent = Math.floor(charge / RULES.pulseCost * 100);
    copy(ui.charge, percent === 100 ? 'READY' : percent + '%');
    ui.blast.disabled = percent < 100 || game.enemies.length === 0;
    fill(ui['charge-fill'], charge / RULES.pulseCost);
    fill(ui.progress, (game.spawnIndex - game.enemies.length) / game.schedule.length);
    ui.combo.hidden = combo < 2;
    copy(ui.combo, combo + ' POP STREAK');
  }
  if (won || lost || paused) {
    copy(ui['overlay-kicker'], won ? (final ? 'CAMPAIGN COMPLETE' : 'FIELD SECURED') : lost ? 'GATE BREACHED' : stage.name.toUpperCase());
    copy(ui['overlay-title'], won ? (final ? 'The Keep is safe' : 'Stage clear') : lost ? 'Overrun' : 'Paused');
    copy(ui['overlay-summary'], paused ? 'Your turret is on standby.' :
      digits.format(score) + ' points · ' + coins + ' coins' + (won && !final ? ' to spend' : ''));
    copy(ui.continue, paused ? 'RESUME' : lost ? 'TRY AGAIN' : final ? 'STAGE SELECT' : 'NEXT STAGE');
    ui.upgrades.hidden = !won || final;
    ui.restart.hidden = lost;
    ui.menu.hidden = final;
    if (won && !final) for (const { id, button, title: name, price, upgrade } of upgrades) {
      const cost = upgradeCost(game, id);
      const rank = game.upgrades[id];
      copy(name, upgrade.title + ' · ' + rank + '/' + upgrade.max);
      copy(price, rank >= upgrade.max ? 'MAX' : cost + ' coins');
      button.disabled = rank >= upgrade.max || coins < cost;
    }
  }
  if (lastPhase !== phase) {
    if (lastPhase !== undefined) (title ? ui.play : playing ? canvas : ui.continue).focus({ preventScroll: true });
    lastPhase = phase;
  }
}

function consumeEvents() {
  let coinSound = false;
  for (const event of game.events.splice(0)) {
    renderer.emit(event, reducedMotion.matches);
    if (event.type === 'coin' && coinSound) continue;
    audio.play(event);
    coinSound ||= event.type === 'coin';
  }
}

function clearInput() {
  const id = pointer;
  pointer = null;
  if (id !== null && canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  controls.clear();
}

function sendAction(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  const type = action?.type ?? action?.action;
  const started = type === 'start' || type === 'restart' || type === 'next_level';
  if (!applyAction(game, action)) return false;
  if (started || type === 'title' || type === 'pause') clearInput();
  if (started || type === 'title') renderer.reset();
  if (started) audio.play({ type: 'start' });
  consumeEvents();
  sync();
  return true;
}

function start(type) {
  audio.unlock();
  sendAction(type);
}

function selectStage(level) {
  sendAction({ type: 'select_stage', level });
}

ui['stage-choice'].addEventListener('change', event => selectStage(Number(event.target.value)));
ui.prev.addEventListener('click', () => selectStage(game.level));
ui.next.addEventListener('click', () => selectStage(game.level + 2));
ui.play.addEventListener('click', () => start('start'));
ui.pause.addEventListener('click', () => sendAction('pause'));
ui.restart.addEventListener('click', () => start('restart'));
ui.menu.addEventListener('click', () => sendAction('title'));
ui.blast.addEventListener('click', () => {
  if (sendAction('pulse')) canvas.focus({ preventScroll: true });
});
ui.continue.addEventListener('click', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'gameover') start('restart');
  else if (LEVELS[game.level + 1]) start('next_level');
  else sendAction('title');
});
ui.sound.addEventListener('click', () => {
  const muted = audio.toggle();
  ui.sound.setAttribute('aria-pressed', muted);
  ui.sound.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
  copy(ui['sound-label'], muted ? 'Sound off' : 'Sound on');
});

function point(event) {
  const box = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - box.left) / box.width * FIELD.width,
    y: (event.clientY - box.top) / box.height * FIELD.height
  };
}

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0 || pointer !== null) return;
  event.preventDefault();
  audio.unlock();
  canvas.focus({ preventScroll: true });
  pointer = event.pointerId;
  canvas.setPointerCapture(pointer);
  sendAction({ type: 'fire_start', ...point(event) });
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId === pointer || (pointer === null && event.pointerType === 'mouse')) {
    sendAction({ type: 'aim', ...point(event) });
  }
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (event.pointerId !== pointer) return;
    pointer = null;
    if (!controls.has(' ')) sendAction('fire_stop');
  });
}

const aimButtons = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
window.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    return;
  }
  if (game.phase !== 'playing' || document.activeElement !== canvas) return;
  if (aimButtons.includes(event.key) || event.key === ' ') {
    event.preventDefault();
    controls.add(event.key);
  }
  if (event.key === ' ' && !event.repeat) start('fire_start');
  if (event.key.toLowerCase() === 'x' && !event.repeat) start('pulse');
});
window.addEventListener('keyup', event => {
  if (controls.delete(event.key) && event.key === ' ' && pointer === null) sendAction('fire_stop');
});
window.addEventListener('blur', () => {
  sendAction('fire_stop');
  clearInput();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
  previousTime = undefined;
});

function frame(now) {
  const dt = previousTime === undefined ? 0 : Math.max(0, Math.min(.033, (now - previousTime) / 1000));
  previousTime = now;
  if (game.phase !== 'paused') sceneTime += dt;
  if (game.phase === 'playing') {
    const dx = Number(controls.has('ArrowRight')) - Number(controls.has('ArrowLeft'));
    const dy = Number(controls.has('ArrowDown')) - Number(controls.has('ArrowUp'));
    if (dx || dy) applyAction(game, { type: 'aim', x: game.cursor.x + dx * 250 * dt, y: game.cursor.y + dy * 250 * dt });
    advance(game, dt);
    if (game.phase !== 'playing') clearInput();
    consumeEvents();
    sync();
  }
  renderer.draw(game, game.phase === 'title' && reducedMotion.matches ? 0 : sceneTime, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}

function resize() {
  const { width, height } = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.round(width * dpr)), h = Math.max(1, Math.round(height * dpr));
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
}

function runSelfTests() {
  const results = {};
  function check(name, detail, verify) {
    const sample = createGame();
    try {
      results[name] = { pass: Boolean(verify(sample)), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }

  check('stageSelection', 'Ten stages include a valid late-game starter kit.', sample =>
    LEVELS.length === 10 && applyAction(sample, { type: 'select_stage', level: 10 }) &&
    applyAction(sample, 'start') && sample.schedule.length > 20 && sample.upgrades.power === 4);
  check('liveTick', 'Only active simulation steps advance the tick.', sample => {
    advance(sample, .02);
    applyAction(sample, 'start');
    advance(sample, .02);
    applyAction(sample, 'pause');
    advance(sample, .02);
    applyAction(sample, 'resume');
    advance(sample, .02);
    return sample.tick === 2;
  });
  check('turretAndCoins', 'Aimed shots defeat slimes and aiming picks up their coins.', sample => {
    applyAction(sample, 'start');
    for (let i = 0; i < 100; i += 1) {
      const first = sample.enemies[0];
      if (first) applyAction(sample, { type: 'fire_start', x: first.x, y: first.y - 17 });
      advance(sample, .016);
    }
    const drop = sample.drops[0];
    if (drop) applyAction(sample, { type: 'aim', x: drop.x, y: drop.y });
    return sample.kills === 1 && sample.score === 100 && sample.coins === 4;
  });
  check('elementChain', 'A charged blast hits multiple nearby targets and spends its charge.', sample => {
    applyAction(sample, 'start');
    for (let i = 0; i < 72; i += 1) advance(sample, .03);
    sample.enemies[1].x = sample.enemies[0].x + 35;
    sample.charge = RULES.pulseCost;
    return applyAction(sample, 'pulse') && sample.kills === 2 && sample.charge === 0 && !applyAction(sample, 'pulse');
  });
  check('lossAndRestart', 'Breaches can cause a loss and restart resets the gate and score.', sample => {
    applyAction(sample, 'start');
    for (let i = 0; i < 1300 && sample.phase === 'playing'; i += 1) advance(sample, .03);
    return sample.phase === 'gameover' && sample.integrity === 0 &&
      applyAction(sample, 'restart') && sample.integrity === FIELD.integrity && sample.score === 0;
  });
  check('shopAndProgression', 'A bought upgrade and campaign score survive the next stage and a retry.', sample => {
    sample.phase = 'victory';
    sample.coins = 60;
    sample.score = 700;
    return applyAction(sample, { type: 'upgrade', id: 'power' }) &&
      applyAction(sample, 'next_level') && applyAction(sample, 'restart') && sample.level === 1 && sample.coins === 36 &&
      sample.upgrades.power === 1 && sample.score === 700;
  });
  check('settlement', 'A cleared field awards a payout and unlocks the next stage.', sample => {
    applyAction(sample, 'start');
    sample.spawnIndex = sample.schedule.length;
    sample.drops.push({ x: 54, y: 110, life: 6, value: 4 });
    for (let i = 0; i < 32; i += 1) advance(sample, .03);
    return sample.phase === 'victory' && sample.coins === 4 + RULES.completionBonus && sample.drops.length === 0;
  });
  return results;
}

new ResizeObserver(resize).observe(canvas);
resize();
sync();
requestAnimationFrame(frame);
bootstrapGameSdk('slime-rampage-td');
