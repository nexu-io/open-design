import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { ACHIEVEMENTS, BOARD, SIMULATION, STAGES, STORAGE_SLOT, UPGRADES } from './config.js';
import { clamp, createProfile, PlinkoGame } from './game.js';
import { PlinkoRenderer } from './renderer.js';
import { MarbleAudio } from './audio.js';

const byId = id => document.getElementById(id);
const machine = document.querySelector('.machine');
const intro = document.querySelector('.intro');
const consolePanel = document.querySelector('.console');
const dialog = byId('overlay');
const board = byId('board');
const stageSelect = byId('stage-select');
const sound = byId('sound');
const fullNumber = new Intl.NumberFormat('en-US');
const shortNumber = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const stageNumber = i => String(i + 1).padStart(2, '0');

function load() {
  try { return JSON.parse(sdkStorage.getItem(STORAGE_SLOT)); }
  catch { return null; }
}

const saved = load();
const game = new PlinkoGame(createProfile(saved?.profile));
const renderer = new PlinkoRenderer(byId('scene'), board);
const audio = new MarbleAudio();
audio.enabled = saved?.sound !== false;
let panelMode = '';
let carry = 0;
let previousTime;
let lastHud = '';

function save() {
  try { sdkStorage.setItem(STORAGE_SLOT, JSON.stringify({ profile: game.profile, sound: audio.enabled })); }
  catch { /* Play continues when browser storage is unavailable. */ }
}

for (const [index, stage] of STAGES.entries()) {
  stageSelect.add(new Option(stageNumber(index) + ' · ' + stage.name, String(index)));
}

const upgradeViews = UPGRADES.map((upgrade, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'upgrade';
  button.title = upgrade.description;
  const icon = document.createElement('span');
  icon.className = 'upgrade-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = ['◈', '↓', '↻', '×'][index];
  const text = document.createElement('span');
  const name = document.createElement('strong');
  const level = document.createElement('small');
  const price = document.createElement('span');
  name.textContent = upgrade.name;
  price.className = 'upgrade-price';
  text.append(name, level);
  button.append(icon, text, price);
  button.addEventListener('click', () => sendAction({ type: 'buy', id: upgrade.id }));
  byId('upgrades').append(button);
  return { upgrade, button, level, price };
});

function set(id, text) {
  byId(id).textContent = text;
}

function updateSound() {
  sound.textContent = audio.enabled ? 'Sound on' : 'Sound off';
  sound.setAttribute('aria-pressed', String(audio.enabled));
}

function refreshHud(force = false) {
  const { phase, stage, stageIndex, score, gold, combo, comboTimer, profile, ranks } = game;
  const activeCombo = comboTimer > 0 && combo > 1 && phase === 'playing' ? combo : 0;
  const signature = [phase, stageIndex, score, gold, activeCombo, profile.prestige, profile.bought, ...Object.values(ranks)].join('/');
  if (!force && signature === lastHud) return;
  lastHud = signature;
  const title = phase === 'title';
  machine.dataset.phase = phase;
  intro.hidden = !title;
  consolePanel.hidden = title;
  stageSelect.value = String(stageIndex);
  set('stage-count', stageNumber(stageIndex) + ' / ' + STAGES.length);
  set('stage-name', stage.name);
  set('board-stage', stageNumber(stageIndex) + ' / ' + stage.name.toUpperCase());
  set('board-status', title ? 'DEMO RUNNING' : activeCombo ? 'COMBO ×' + activeCombo : ({ playing: 'IN PLAY', paused: 'PAUSED', victory: 'STAGE CLEARED', gameover: 'RUN ENDED' })[phase]);
  set('board-hint', title ? 'PRACTICE BOARD' : 'TAP THE BOARD TO AIM & DROP');
  set('keyboard-hint', title ? 'SPACE TO PLAY' : 'SPACE TO DROP  ·  ← → TO AIM');
  if (title) return;
  set('run-stage', 'STAGE ' + stageNumber(stageIndex));
  set('run-name', stage.name);
  set('gold', shortNumber.format(gold));
  byId('gold').title = fullNumber.format(gold);
  set('progress-label', shortNumber.format(score) + ' / ' + shortNumber.format(stage.goal));
  const fraction = Math.min(1, score / stage.goal);
  const progress = byId('progress');
  progress.firstElementChild.style.transform = 'scaleX(' + fraction + ')';
  progress.setAttribute('aria-valuenow', String(Math.round(fraction * 100)));
  set('prestige-label', '+' + fullNumber.format(profile.prestige * 25) + '% PERMANENT GOLD');
  set('medals', game.achievements.length + ' / ' + ACHIEVEMENTS.length);
  byId('drop').disabled = phase !== 'playing';
  byId('pause').disabled = phase !== 'playing';
  for (const { upgrade, button, level, price } of upgradeViews) {
    const rank = ranks[upgrade.id];
    const cost = game.cost(upgrade);
    const done = rank >= upgrade.cap;
    level.textContent = 'Lv ' + rank + ' / ' + upgrade.cap;
    price.textContent = done ? 'MAX' : shortNumber.format(cost) + ' G';
    button.disabled = phase !== 'playing' || done || gold < cost;
  }
}

function closePanel() {
  panelMode = '';
  if (dialog.open) dialog.close();
}

function openPanel(mode) {
  panelMode = mode;
  const actions = byId('panel-actions');
  const list = byId('achievement-list');
  const add = (name, action, primary = false) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = primary ? 'primary' : 'quiet';
    button.textContent = name;
    button.addEventListener('click', () => sendAction(action));
    actions.append(button);
  };
  actions.replaceChildren();
  list.hidden = mode !== 'achievements';
  byId('close-panel').hidden = mode === 'victory';
  if (mode === 'achievements') {
    set('panel-title', 'Achievements');
    set('panel-summary', game.achievements.length + ' of ' + ACHIEVEMENTS.length + ' unlocked. Milestones carry between runs.');
    list.replaceChildren();
    for (const item of ACHIEVEMENTS) {
      const row = document.createElement('li');
      const title = document.createElement('strong');
      const count = document.createElement('span');
      const current = Math.min(item.target, game.profile[item.stat]);
      title.textContent = item.name + (current === item.target ? ' · Unlocked' : '');
      count.textContent = item.description + ' · ' + fullNumber.format(current) + ' / ' + fullNumber.format(item.target);
      row.append(title, count);
      list.append(row);
    }
    add('Back to the board', 'resume', true);
  } else if (mode === 'paused') {
    set('panel-title', 'Taking a break');
    set('panel-summary', 'Your marbles and automatic drops are paused.');
    add('Resume', 'resume', true);
    add('Restart stage', 'restart');
    add('Stage select', 'menu');
  } else {
    const final = game.stageIndex === STAGES.length - 1;
    set('panel-title', final ? 'Crownworks cleared' : 'Stage cleared');
    set('panel-summary', 'You earned ' + fullNumber.format(game.score) + ' gold in ' + game.stage.name + '. Prestige starts a new run with +25% permanent gold.');
    if (!final) add('Next stage · ' + STAGES[game.stageIndex + 1].name, 'next_level', true);
    add('Prestige · +25% gold', 'prestige', final);
    add('Stage select', 'menu');
  }
  if (!dialog.open) dialog.showModal();
  actions.firstElementChild?.focus();
}

function sendAction(action) {
  const data = typeof action === 'string' ? { type: action } : action ?? {};
  const type = data.type ?? data.action;
  const medals = game.achievements.length;
  switch (type) {
    case 'select_stage':
      if (game.phase !== 'title' || !game.selectStage(data.index)) return false;
      renderer.clearEffects();
      break;
    case 'start':
      if (game.phase !== 'title') return false;
      if (data.index !== undefined && !game.selectStage(data.index)) return false;
      audio.unlock();
      game.start();
      renderer.clearEffects();
      closePanel();
      break;
    case 'restart':
      audio.unlock();
      game.start();
      renderer.clearEffects();
      closePanel();
      break;
    case 'pause':
    case 'achievements':
      if (!game.pause()) return false;
      carry = 0;
      openPanel(type === 'pause' ? 'paused' : type);
      break;
    case 'resume':
      if (!game.resume()) return false;
      audio.unlock();
      closePanel();
      break;
    case 'next_level':
      if (!game.advance()) return false;
      renderer.clearEffects();
      closePanel();
      break;
    case 'prestige':
      if (!game.prestige()) return false;
      save();
      renderer.clearEffects();
      closePanel();
      break;
    case 'menu':
      game.selectStage(game.stageIndex);
      renderer.clearEffects();
      closePanel();
      break;
    case 'aim':
      if (game.phase !== 'playing' || !Number.isFinite(data.x)) return false;
      game.setAim(data.x);
      return true;
    case 'drop':
    case 'tap':
      if (game.phase !== 'playing') return false;
      audio.unlock();
      game.setAim(data.x);
      return game.drop();
    case 'buy':
    case 'upgrade':
      if (!game.buy(data.id)) return false;
      audio.unlock();
      save();
      break;
    case 'sound':
      audio.enabled = !audio.enabled;
      if (audio.enabled) audio.unlock();
      updateSound();
      save();
      return true;
    default:
      return false;
  }
  if (game.achievements.length > medals) game.events.push({ kind: 'achievement' });
  refreshHud();
  return true;
}

function runSelfTests() {
  const results = {};
  const fresh = () => {
    let seed = 31;
    return new PlinkoGame(createProfile(), () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    });
  };
  const check = (name, detail, test) => {
    try { results[name] = { pass: Boolean(test()), detail }; }
    catch (error) { results[name] = { pass: false, detail: String(error) }; }
  };
  const settle = test => {
    for (let step = 0; step < 1440 && test.balls.length; step += 1) test.step(SIMULATION.step);
  };
  check('stage_geometry', 'Ten escalating stages have playable pegs and nine paying buckets each.', () => {
    const test = fresh();
    return STAGES.length === 10 && STAGES.every((stage, index) =>
      test.selectStage(index) && stage.goal > (STAGES[index - 1]?.goal ?? 0) &&
      stage.rewards.length === 9 && stage.rewards.every(value => value > 0) &&
      test.pegs.every(peg => peg.x - peg.r > BOARD.left && peg.x + peg.r < BOARD.right && peg.y < BOARD.bottom));
  });
  check('live_clock', 'Only playing steps advance the clock. Pause freezes the marbles.', () => {
    const test = fresh();
    test.step(SIMULATION.step);
    test.start();
    test.step(SIMULATION.step);
    test.pause();
    const y = test.balls[0].y;
    test.step(SIMULATION.step);
    if (test.tick !== 1 || test.balls[0].y !== y) return false;
    test.resume();
    test.step(SIMULATION.step);
    return test.tick === 2 && test.balls[0].y > y;
  });
  check('drop_and_land', 'In every stage a real simulated drop hits a pin, pays gold and records the first achievement.', () =>
    STAGES.every((_, index) => {
      const test = fresh();
      test.selectStage(index);
      test.start();
      settle(test);
      return test.landed === 1 && test.score === test.gold && test.gold > 0 &&
        test.events.some(event => event.kind === 'pin') && test.achievements.some(item => item.id === 'first');
    }));
  check('upgrade_cost_and_batch', 'Extra balls cost gold and add a marble to the next release.', () => {
    const test = fresh();
    test.start();
    if (test.buy('batch')) return false;
    test.gold = 50;
    if (!test.buy('batch') || test.gold !== 32 || test.ranks.batch !== 1) return false;
    test.balls.length = 0;
    test.cooldown = 0;
    return test.drop() && test.balls.length === 2;
  });
  check('automation_and_gravity', 'Auto drop releases a new marble and gravity accelerates it.', () => {
    const test = fresh();
    const base = fresh();
    test.start();
    base.start();
    test.gold = 100;
    if (!test.buy('auto') || !test.buy('gravity')) return false;
    test.step(SIMULATION.step);
    base.step(SIMULATION.step);
    return test.balls.length === 2 && test.balls[0].vy > base.balls[0].vy;
  });
  check('clear_and_advance', 'Reaching the goal wins the stage. Advancing carries gold and upgrades into a new goal.', () => {
    const test = fresh();
    test.start();
    test.gold = 100;
    test.buy('boost');
    test.score = test.stage.goal;
    test.step(SIMULATION.step);
    return test.phase === 'victory' && test.advance() && test.stageIndex === 1 &&
      test.score === 0 && test.gold === 75 && test.ranks.boost === 1 && test.phase === 'playing';
  });
  check('prestige_bonus', 'Prestige resets stage upgrades and permanently increases later payouts.', () => {
    const test = fresh();
    test.start();
    test.gold = 100;
    test.buy('boost');
    test.score = test.stage.goal;
    test.step(SIMULATION.step);
    if (!test.prestige()) return false;
    test.land({ x: BOARD.left + 10 }, false);
    return test.stageIndex === 0 && test.ranks.boost === 0 && test.gold === 25 &&
      test.bonus === 1.25 && test.achievements.some(item => item.id === 'reborn');
  });
  return results;
}

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.phase === 'title' ? 0 : game.aim, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, tick: game.tick, level: game.stageIndex + 1, gold: game.gold,
      balls: game.balls.length, landed: game.landed, goal: game.stage.goal,
      prestige: game.profile.prestige, achievements: game.achievements.length,
    };
  },
  sendAction,
  runSelfTests,
};

byId('previous').addEventListener('click', () => sendAction({ type: 'select_stage', index: (game.stageIndex + STAGES.length - 1) % STAGES.length }));
byId('next').addEventListener('click', () => sendAction({ type: 'select_stage', index: (game.stageIndex + 1) % STAGES.length }));
stageSelect.addEventListener('change', () => sendAction({ type: 'select_stage', index: Number(stageSelect.value) }));
for (const id of ['pause', 'achievements', 'sound', 'drop', 'play']) {
  byId(id).addEventListener('click', () => sendAction(id === 'play' ? 'start' : id));
}
byId('close-panel').addEventListener('click', () => sendAction('resume'));
dialog.addEventListener('cancel', event => {
  event.preventDefault();
  if (panelMode !== 'victory') sendAction('resume');
});

function boardX(event) {
  const rect = board.getBoundingClientRect();
  return (event.clientX - rect.left) * BOARD.width / rect.width;
}
board.addEventListener('pointermove', event => {
  if (event.pointerType === 'mouse') sendAction({ type: 'aim', x: boardX(event) });
});
board.addEventListener('pointerdown', event => {
  if (event.button === 0) sendAction({ type: 'drop', x: boardX(event) });
});
window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.code === 'Escape' && game.phase === 'playing') {
    event.preventDefault();
    sendAction('pause');
    return;
  }
  if (event.target.closest?.('select') || dialog.open) return;
  if (event.code === 'Space' && !event.target.closest?.('button')) {
    event.preventDefault();
    sendAction(game.phase === 'title' ? 'start' : 'drop');
  }
  if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
    if (game.phase !== 'playing') return;
    event.preventDefault();
    sendAction({ type: 'aim', x: game.aim + (event.code === 'ArrowLeft' ? -36 : 36) });
  }
});
document.addEventListener('visibilitychange', () => {
  previousTime = undefined;
  carry = 0;
  if (document.hidden) save();
});

function frame(now) {
  const dt = previousTime === undefined ? 0 : clamp((now - previousTime) / 1000, 0, SIMULATION.maxFrame);
  previousTime = now;
  carry += dt;
  while (carry >= SIMULATION.step) {
    game.step(SIMULATION.step);
    carry -= SIMULATION.step;
  }
  let earned = false;
  for (const event of game.drainEvents()) {
    renderer.handle(event);
    audio.play(event);
    if (event.kind === 'land' && event.combo) earned = true;
    if (event.kind === 'achievement') set('announcement', 'Achievement unlocked. ' + game.achievements.length + ' of ' + ACHIEVEMENTS.length + '.');
    if (event.kind === 'victory') openPanel('victory');
  }
  if (earned) save();
  refreshHud();
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

updateSound();
refreshHud(true);
requestAnimationFrame(frame);
bootstrapGameSdk('plinko-idle-aku');
