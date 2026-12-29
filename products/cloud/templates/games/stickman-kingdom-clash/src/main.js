import { bootstrapGameSdk } from './sdk.js';
import { FIELD, RULES, STAGES, TROOPS } from './config.js';
import { Clash, runSelfTests } from './game.js';
import { Renderer, drawTroopIcon } from './renderer.js';
import { WarAudio } from './audio.js';

const $ = id => document.getElementById(id);
const game = new Clash();
const arena = $('field');
const shell = document.querySelector('.game');
const stageSelect = $('stage-select');
const renderer = new Renderer(arena);
const audio = new WarAudio();
let notice = '', noticeUntil = 0, resultAction = '', gesture;
let lastFrame;
const recruitButtons = [];

function dispatch(action) {
  const order = typeof action === 'string' ? { type: action } : action;
  if (!order || typeof order !== 'object') return false;
  const previous = game.phase, previousLevel = game.level;
  const accepted = game.act(order);
  if (accepted && (game.phase !== previous || game.level !== previousLevel || order.type === 'restart')) {
    gesture = undefined;
    if (['start', 'restart', 'next_level', 'title', 'select_stage'].includes(order.type)) {
      renderer.clear();
      noticeUntil = 0;
    }
    if (['start', 'restart', 'next_level'].includes(order.type)) audio.play('start');
    syncPhase();
    syncHud();
  }
  return accepted;
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction: dispatch,
  runSelfTests,
};

const labels = {
  paused: ['Battle paused', 'Hold position', 'Your troops will wait for your order.', 'Resume', 'resume'],
  loss: ['Gate fallen', 'Defeat', '', 'Try again', 'restart'],
  win: ['Gate captured', 'Victory', '', 'Next stage', 'next_level'],
};
const numbers = new Intl.NumberFormat('en-US');
const pad = value => String(value).padStart(2, '0');

for (const [index, stage] of STAGES.entries()) {
  stageSelect.add(new Option(pad(index + 1) + '  ' + stage.name, String(index)));
}
for (const [index, [kind, troop]] of Object.entries(TROOPS).entries()) {
  const button = document.createElement('button');
  button.className = 'recruit';
  button.type = 'button';
  button.title = troop.role + ' · ' + 'QWE'[index];
  button.setAttribute('aria-label', troop.name + ', ' + troop.role + ', ' + troop.cost + ' supply');
  const icon = document.createElement('canvas');
  icon.width = 58; icon.height = 65;
  icon.setAttribute('aria-hidden', 'true');
  drawTroopIcon(icon, kind);
  const caption = document.createElement('span');
  const name = document.createElement('strong');
  name.textContent = troop.name;
  const cost = document.createElement('small');
  cost.textContent = troop.cost + ' supply';
  caption.append(name, cost);
  button.append(icon, caption);
  button.addEventListener('click', () => dispatch({ type: 'select_unit', unit: kind }));
  $('recruits').append(button);
  recruitButtons.push({ button, kind, cost: troop.cost });
}

function write(id, value) {
  const element = $(id), label = String(value);
  if (element.textContent !== label) element.textContent = label;
}

function syncPhase() {
  const { phase, level, stage } = game;
  const ready = phase === 'ready', dialog = labels[phase];
  shell.dataset.phase = phase;
  $('title').hidden = $('campaign').hidden = !ready;
  $('battle-hud').hidden = $('command').hidden = ready;
  $('battle-hud').inert = $('command').inert = Boolean(dialog);
  $('overlay').hidden = !dialog;
  stageSelect.value = String(level);
  $('prev-stage').disabled = level === 0;
  $('next-stage').disabled = level === STAGES.length - 1;
  write('chapter-count', pad(level + 1) + ' / ' + STAGES.length);
  write('stage-brief', stage.brief);
  write('battle-index', 'Stage ' + pad(level + 1) + ' · ' + stage.scene);
  write('battle-name', stage.name);
  if (dialog) {
    const [label, title, detail, primary, action] = dialog;
    const finalWin = phase === 'win' && level === STAGES.length - 1;
    write('result-label', finalWin ? 'Campaign complete' : label);
    write('result-title', finalWin ? 'Throne secured' : title);
    write('result-detail', detail || numbers.format(game.score) + ' score · ' + game.kills + ' defeated · ×' + game.bestCombo + ' best combo');
    write('primary-result', finalWin ? 'Play again' : primary);
    resultAction = finalWin ? 'restart' : action;
    $('primary-result').focus({ preventScroll: true });
  }
}

function setMeter(id, value) {
  const node = $(id), fill = Math.max(0, Math.min(100, value)).toFixed(1) + '%';
  if (node.style.getPropertyValue('--fill') !== fill) node.style.setProperty('--fill', fill);
}

function syncHud() {
  if (game.phase === 'ready') return;
  const stats = game.getStats();
  write('score', numbers.format(stats.score));
  write('ally-value', stats.gateHp);
  write('foe-value', stats.enemyGateHp);
  write('supply-value', stats.supply);
  setMeter('ally-meter', game.gates[0] / RULES.gateHp * 100);
  setMeter('foe-meter', game.gates[1] / game.stage.hp * 100);
  setMeter('supply-meter', game.supply / RULES.supplyCap * 100);
  const cooling = Math.ceil(game.rallyAt - game.time);
  const rally = game.time < game.rallyUntil;
  write('rally-price', rally ? 'Active' : cooling > 0 ? cooling + 's' : RULES.rallyCost + ' supply');
  $('rally').disabled = phaseLocked() || cooling > 0 || game.supply < RULES.rallyCost;
  for (const { button, kind, cost } of recruitButtons) {
    button.setAttribute('aria-pressed', String(game.recruit === kind));
    button.dataset.affordable = String(game.supply >= cost);
  }
  const waiting = game.time < noticeUntil;
  write('tactics-tag', rally ? 'Rally active' : game.combo > 1 ? '×' + game.combo + ' combo' : 'Orders');
  write('battle-tip', waiting ? notice : game.orderCount === 0 ? 'Choose a troop, then tap or swipe a road.' :
    rally ? 'Your troops deal extra damage.' : game.gates[0] < RULES.gateHp * 0.3 ? 'Your gate is in danger. Reinforce the roads.' :
      TROOPS[game.recruit].name + ' ready · Choose a road to deploy');
}

function phaseLocked() { return game.phase !== 'playing'; }

function showNotice(message) {
  notice = message;
  noticeUntil = game.time + 1.75;
}

function chooseStage(level) {
  dispatch({ type: 'select_stage', level });
}

stageSelect.addEventListener('change', () => chooseStage(Number(stageSelect.value)));
$('prev-stage').addEventListener('click', () => chooseStage(game.level - 1));
$('next-stage').addEventListener('click', () => chooseStage(game.level + 1));
$('play').addEventListener('click', () => { audio.unlock(); dispatch('start'); });
$('pause').addEventListener('click', () => dispatch('pause'));
$('sound').addEventListener('click', () => {
  const muted = audio.toggle();
  $('sound').setAttribute('aria-pressed', String(muted));
  const label = muted ? 'Unmute sound' : 'Mute sound';
  $('sound').setAttribute('aria-label', label);
  $('sound').title = label;
});
$('rally').addEventListener('click', () => dispatch('rally'));
$('primary-result').addEventListener('click', () => { audio.unlock(); dispatch(resultAction); });
$('exit-result').addEventListener('click', () => {
  dispatch('title');
  $('play').focus({ preventScroll: true });
});
document.querySelectorAll('[data-lane]').forEach(button => {
  button.addEventListener('click', () => dispatch({ type: 'deploy', lane: Number(button.dataset.lane) }));
});

function getRoad(event) {
  const rect = arena.getBoundingClientRect();
  const y = (event.clientY - rect.top) * FIELD.height / rect.height;
  if (y < FIELD.lanes[0] - 54 || y > FIELD.lanes.at(-1) + 33) return -1;
  return FIELD.lanes.reduce((closest, lane, index) => Math.abs(lane-y) < Math.abs(FIELD.lanes[closest]-y) ? index : closest, 0);
}

arena.addEventListener('pointerdown', event => {
  if (phaseLocked() || !event.isPrimary || event.button !== 0) return;
  audio.unlock();
  renderer.hover = getRoad(event);
  gesture = { pointer: event.pointerId, lane: renderer.hover };
  arena.setPointerCapture(event.pointerId);
});
arena.addEventListener('pointermove', event => {
  if (phaseLocked() || !event.isPrimary) return;
  renderer.hover = getRoad(event);
  if (gesture?.pointer === event.pointerId && renderer.hover >= 0) gesture.lane = renderer.hover;
});
arena.addEventListener('pointerup', event => {
  if (gesture?.pointer !== event.pointerId) return;
  const lane = getRoad(event);
  const target = lane < 0 ? gesture.lane : lane;
  if (target >= 0) dispatch({ type: 'deploy', lane: target });
  else showNotice('Tap or swipe one of the three roads.');
  gesture = undefined;
  if (event.pointerType !== 'mouse') renderer.hover = -1;
});
arena.addEventListener('pointercancel', () => { gesture = undefined; renderer.hover = -1; });
arena.addEventListener('pointerleave', () => { if (!gesture) renderer.hover = -1; });

document.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === 'Tab' && !$('overlay').hidden) {
    const target = event.shiftKey ? $('primary-result') : $('exit-result');
    if (document.activeElement === target) {
      event.preventDefault();
      (event.shiftKey ? $('exit-result') : $('primary-result')).focus();
    }
    return;
  }
  if (event.key === 'Escape') {
    if (game.phase === 'playing') dispatch('pause');
    else if (game.phase === 'paused') {
      dispatch('resume');
      $('pause').focus({ preventScroll: true });
    }
    return;
  }
  if (event.target.closest('select,input,textarea')) return;
  if (phaseLocked()) return;
  const lane = ['1','2','3'].indexOf(event.key);
  const unit = ['q','w','e'].indexOf(event.key.toLowerCase());
  if (lane >= 0) dispatch({ type: 'deploy', lane });
  if (unit >= 0) dispatch({ type: 'select_unit', unit: recruitButtons[unit].kind });
  if (event.key.toLowerCase() === 'r') dispatch('rally');
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') dispatch('pause');
  lastFrame = undefined;
});

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(RULES.maxStep, Math.max(0, (now - lastFrame) / 1000));
  lastFrame = now;
  const phase = game.phase;
  if (phase === 'playing') game.step(dt);
  for (const event of game.events.splice(0)) {
    renderer.event(event);
    audio.play(event.type, event.side);
    if (event.type === 'denied') showNotice(game.supply < event.cost ? 'Gathering supply…' : 'Order sent. Give your troops a moment.');
    if (event.type === 'spawn' && !event.side) noticeUntil = 0;
  }
  if (phase !== game.phase) syncPhase();
  audio.pulse(game.phase === 'playing', game.wave > 2);
  syncHud();
  renderer.draw(game, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}

syncPhase();
new ResizeObserver(() => renderer.resize()).observe(arena);
renderer.resize();
requestAnimationFrame(frame);
bootstrapGameSdk('stickman-kingdom-clash');
