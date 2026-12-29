import { bootstrapGameSdk } from './sdk.js';
import { CORE_HP, FIELD, LEVELS, PADS, TURRETS } from './config.js';
import { Battle, applyAction, padCost, readState, readStats, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { OutpostAudio } from './audio.js';

const battle = new Battle();
const audio = new OutpostAudio();
window.__omGame = {
  getState: () => readState(battle),
  getStats: () => readStats(battle),
  sendAction,
  runSelfTests,
};

const elements = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), node => [node.id, node]));
const renderer = new Renderer(elements.field);
const padButtons = PADS.map(({ x, y, type }, slot) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'pad';
  button.dataset.type = type;
  button.style.left = x / FIELD.width * 100 + '%';
  button.style.top = y / FIELD.height * 100 + '%';
  button.append(document.createElement('span'));
  bind(button, { type: 'build', slot });
  elements.pads.append(button);
  return button;
});
const scoreFormat = new Intl.NumberFormat('en');
const titleScreen = elements['title-screen'];
const combat = elements['combat-ui'];
const stage = elements.stage;
let lastPhase;

LEVELS.forEach((mission, index) => stage.add(new Option(mission.name, index)));
const number = value => String(value).padStart(2, '0');

function write(id, value) {
  const node = typeof id === 'string' ? elements[id] : id;
  const text = String(value);
  if (node.textContent !== text) node.textContent = text;
}

function drawScreen() {
  const phase = battle.phase;
  if (phase === lastPhase) return;
  lastPhase = phase;
  const title = phase === 'title';
  const active = phase === 'playing';
  elements.game.dataset.phase = phase;
  elements.masthead.hidden = titleScreen.hidden = !title;
  combat.hidden = !active;
  elements.overlay.hidden = title || active;
  if (title || active) return;

  const paused = phase === 'paused';
  const victory = phase === 'victory';
  const finalStage = battle.level === LEVELS.length - 1;
  write('overlay-tag', paused ? 'COMMAND MENU' : 'STAGE ' + number(battle.level + 1) + ' / ' + battle.mission.name.toUpperCase());
  write('overlay-title', paused ? 'Battle paused' : victory ? (finalStage ? 'Campaign cleared' : 'Outpost secured') : 'Core breached');
  write('overlay-detail', paused ? 'Tap a pad to deploy a turret. Tap it again to upgrade. Save support for heavy armor.' :
    'Score ' + scoreFormat.format(battle.score) + '  /  ' + battle.kills + ' destroyed  /  ' + battle.hp + '% core');
  write('continue', paused ? 'RESUME' : victory && !finalStage ? 'NEXT STAGE' : 'STAGE SELECT');
  elements.retry.hidden = false;
  elements.campaign.hidden = !paused && (!victory || finalStage);
  elements.mute.hidden = !paused;
  elements.continue.focus({ preventScroll: true });
}

function drawHud() {
  if (battle.phase === 'title') {
    stage.value = battle.level;
    elements.previous.disabled = battle.level === 0;
    elements.following.disabled = battle.level === LEVELS.length - 1;
    write('stage-count', 'STAGE ' + number(battle.level + 1) + ' / ' + LEVELS.length);
    return;
  }
  if (battle.phase !== 'playing') return;
  write('mission-number', 'STAGE ' + number(battle.level + 1) + ' / ' + LEVELS.length);
  write('mission-name', battle.mission.name);
  write('hp', battle.hp + '%');
  elements.health.max = CORE_HP;
  elements.health.value = battle.hp;
  elements.health.dataset.low = String(battle.hp <= 35);
  write('credits', battle.credits);
  write('score', scoreFormat.format(battle.score));

  const staging = battle.countdown > 0;
  const wave = staging ? battle.wave + 1 : battle.wave;
  const formation = battle.mission.waves[wave - 1];
  const boss = formation?.some(([type]) => type === 'boss');
  write('wave', 'WAVE ' + number(wave) + ' / ' + number(battle.mission.waves.length));
  write('wave-status', boss ? 'BOSS WAVE' : staging ? 'PREPARE DEFENSES' : 'INBOUND');
  elements['wave-status'].parentElement.dataset.boss = String(Boolean(boss));
  elements.launch.hidden = !staging;
  if (staging) {
    write('hint', (battle.wave ? 'Resupply and upgrade' : 'Tap a pad to deploy') + ' · ' + Math.ceil(battle.countdown) + 's');
  } else {
    write('hint', boss ? 'Boss wave · Use support' : 'Tap turrets to upgrade');
  }

  battle.pads.forEach((pad, index) => {
    const button = padButtons[index];
    const cost = padCost(pad);
    const label = TURRETS[pad.type].label;
    const action = !pad.rank ? 'Deploy' : cost ? 'Upgrade' : 'Max level';
    const description = action + ' ' + label + (cost ? ' for ' + cost + ' supply' : '') + ', pad ' + (index + 1);
    if (button.getAttribute('aria-label') !== description) {
      button.setAttribute('aria-label', description);
      button.title = description;
    }
    button.dataset.affordable = String(!cost || cost <= battle.credits);
    write(button.firstElementChild, cost ? (pad.rank ? 'UP ' : '') + cost : 'MAX');
  });

  const target = battle.enemies.some(enemy => enemy.y >= FIELD.approach);
  for (const [name, { charges, wait }] of Object.entries(battle.support)) {
    const count = charges + (charges === 1 ? ' charge' : ' charges');
    elements[name].disabled = !charges || wait > 0 || !target;
    write(name + '-status', !charges ? 'Depleted' : wait > 0 ? count + ' · ' + Math.ceil(wait) + 's' :
      count + (target ? ' · Ready' : ' · Standby'));
  }
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const accepted = applyAction(battle, action);
  if (!accepted) return false;
  if (['start', 'restart', 'next_level', 'menu', 'select_stage'].includes(type)) {
    renderer.fx = [];
    renderer.shake = 0;
  }
  drawScreen();
  drawHud();
  return true;
}

function bind(button, action) {
  button.addEventListener('click', () => {
    audio.arm();
    sendAction(typeof action === 'function' ? action() : action);
  });
}

bind(elements.play, 'start');
bind(elements.pause, 'pause');
bind(elements.retry, 'restart');
bind(elements.campaign, 'menu');
bind(elements.continue, () => battle.phase === 'paused' ? 'resume' :
  battle.phase === 'victory' && battle.level < LEVELS.length - 1 ? 'next_level' : 'menu');
bind(elements.previous, () => ({ type: 'select_stage', index: battle.level - 1 }));
bind(elements.following, () => ({ type: 'select_stage', index: battle.level + 1 }));
bind(elements.airstrike, 'airstrike');
bind(elements.emp, 'emp');
bind(elements.launch, 'launch_wave');

stage.addEventListener('change', () => sendAction({ type: 'select_stage', index: Number(stage.value) }));
elements.mute.addEventListener('click', () => {
  audio.mute(!audio.muted);
  audio.arm();
  elements.mute.setAttribute('aria-pressed', String(audio.muted));
  write('mute', audio.muted ? 'SOUND OFF' : 'SOUND ON');
});
window.addEventListener('keydown', event => {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
  const key = event.key.toLowerCase();
  if (key === 'escape' && (battle.phase === 'playing' || battle.phase === 'paused')) {
    event.preventDefault();
    audio.arm();
    sendAction(battle.phase === 'paused' ? 'resume' : 'pause');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && battle.phase === 'playing') sendAction('pause');
});

let previous = performance.now();
let hudAt = previous;
function frame(now) {
  const dt = Math.min(.034, Math.max(0, (now - previous) / 1000));
  previous = now;
  if (battle.phase === 'playing') battle.step(dt);
  const events = battle.drain();
  renderer.addEffects(events);
  events.forEach(event => audio.play(event));
  renderer.draw(battle, dt);
  if (battle.phase !== lastPhase) drawScreen();
  if (now >= hudAt || events.length) {
    hudAt = now + 110;
    drawHud();
  }
  requestAnimationFrame(frame);
}

new ResizeObserver(() => renderer.resize()).observe(elements.game);
renderer.resize();
drawScreen();
drawHud();
renderer.draw(battle, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('base-defense-battle');
