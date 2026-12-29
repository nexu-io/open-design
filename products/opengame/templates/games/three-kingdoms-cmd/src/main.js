import { bootstrapGameSdk } from './sdk.js';
import { FIELD, SKILLS, STAGES, TROOPS } from './config.js';
import { Game, runSelfTests } from './game.js';
import { drawInsignia, Renderer } from './renderer.js';
import { BattleAudio } from './audio.js';

const game = new Game();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    const lead = game.units.reduce((front, unit) =>
      unit.side === 1 && unit.hp > 0 && (!front || unit.y < front.y) ? unit : front, null);
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: lead ? FIELD.lanes[lead.lane] : 0, z: lead?.y ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    const troops = game.units.filter(unit => unit.side === 1 && unit.hp > 0).length;
    return {
      score: game.score, level: game.stage + 1, stageCount: STAGES.length, tick: game.tick,
      orders: Math.floor(game.orders), kills: game.kills, combo: game.comboTime > 0 ? game.combo : 0,
      troops, enemies: game.units.filter(unit => unit.side === 0 && unit.hp > 0).length,
      playerWall: Math.ceil(game.wall[1]), enemyWall: Math.ceil(game.wall[0]),
    };
  },
  sendAction,
  runSelfTests,
};

const $ = id => document.getElementById(id);
const stage = $('stage');
const canvas = $('battlefield');
const hud = $('hud');
const title = $('title-screen');
const modal = $('modal');
const modalPrimary = $('modal-primary');
const audio = new BattleAudio();
const renderer = new Renderer(canvas);
const lanes = [...document.querySelectorAll('[data-lane]')];
const pips = Array.from({ length: FIELD.maxOrders }, () => $('pips').appendChild(document.createElement('span')));
const cards = [];

const crest = $('crest-art').getContext('2d');
crest.translate(54, 54);
crest.strokeStyle = '#edca83';
crest.lineWidth = 2;
crest.strokeRect(-33, -33, 66, 66);
crest.rotate(Math.PI / 4);
const foil = crest.createLinearGradient(-42, -42, 42, 42);
foil.addColorStop(0, '#b55243');
foil.addColorStop(0.55, '#723138');
foil.addColorStop(1, '#3c2231');
crest.fillStyle = foil;
crest.fillRect(-36, -36, 72, 72);
crest.strokeRect(-36, -36, 72, 72);
crest.rotate(-Math.PI / 4);
drawInsignia(crest, 'guan', 0, 0, 1.8, '#ffde9c');

for (const [kind, spec] of Object.entries({ ...TROOPS, ...SKILLS })) {
  const isSkill = Object.hasOwn(SKILLS, kind);
  const button = document.createElement('button');
  button.className = 'card';
  button.dataset.kind = kind;
  button.title = spec.hint ?? (kind === 'guan' ? 'Strike a whole lane and chip the enemy gate' : 'Heal and hasten allied formations');
  button.setAttribute('aria-label', spec.name + ', ' + (spec.move ? spec.move + ', ' : '') + spec.cost + ' orders');
  const icon = document.createElement('canvas');
  icon.width = icon.height = 72;
  icon.setAttribute('aria-hidden', 'true');
  drawInsignia(icon.getContext('2d'), kind, 36, 36, 2, isSkill ? '#c0ecdc' : '#f9d795');
  const copy = document.createElement('span');
  const name = document.createElement('b');
  name.textContent = spec.name;
  const caption = document.createElement('small');
  caption.textContent = spec.move ?? 'vs ' + TROOPS[spec.beats].name;
  copy.append(name, caption);
  const cost = document.createElement('span');
  cost.className = 'cost';
  cost.textContent = spec.cost;
  const timer = document.createElement('span');
  timer.className = 'card-timer';
  button.append(icon, copy, cost, timer);
  $(isSkill ? 'skills' : 'troops').append(button);
  button.addEventListener('click', () => sendAction({ type: isSkill ? 'skill' : 'deploy', kind }));
  cards.push({ button, timer, kind, spec, isSkill });
}

const enemyWall = $('enemy-wall');
const allyWall = $('ally-wall');
const orderValue = $('orders');
const enemyValue = $('enemy-value');
const allyValue = $('ally-value');
const scoreValue = $('score');
const number = value => String(value).padStart(2, '0');
let hudTime = 0;

function setText(element, value) {
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function syncHud() {
  const available = Math.floor(game.orders);
  setText(orderValue, available);
  pips.forEach((pip, index) => pip.classList.toggle('active', index < available));
  enemyWall.value = game.wall[0];
  allyWall.value = game.wall[1];
  setText(enemyValue, Math.ceil(game.wall[0]));
  setText(allyValue, Math.ceil(game.wall[1]));
  setText(scoreValue, game.score);
  lanes.forEach((button, index) => button.setAttribute('aria-pressed', String(index === game.lane)));
  for (const { button, timer, kind, spec, isSkill } of cards) {
    const cooldown = isSkill ? Math.ceil(game.cooldowns[kind]) : 0;
    button.disabled = available < spec.cost || cooldown > 0 || (!isSkill && game.deployLock > 0);
    setText(timer, cooldown ? cooldown + 's' : '');
  }
}

function syncView(focus = false) {
  const phase = game.phase;
  const entry = STAGES[game.stage];
  const atTitle = phase === 'title';
  const showModal = phase === 'paused' || phase === 'victory' || phase === 'gameover';
  const wasOpen = !modal.hidden;
  stage.dataset.phase = phase;
  title.hidden = !atTitle;
  hud.hidden = atTitle;
  hud.inert = showModal;
  modal.hidden = !showModal;
  if (atTitle) {
    setText($('stage-position'), 'Stage ' + number(game.stage + 1) + ' / ' + STAGES.length);
    setText($('stage-name'), entry.name);
    setText($('stage-region'), entry.region);
    $('previous').disabled = game.stage === 0;
    $('forward').disabled = game.stage === STAGES.length - 1;
    if (focus) $('play').focus({ preventScroll: true });
    return;
  }
  setText($('battle-number'), 'Stage ' + number(game.stage + 1));
  setText($('battle-name'), entry.name);
  enemyWall.max = entry.wall;
  allyWall.max = FIELD.playerWall;
  syncHud();
  if (showModal) {
    const victory = phase === 'victory';
    const paused = phase === 'paused';
    setText($('modal-label'), entry.name);
    setText($('modal-title'), paused ? 'Battle paused' : victory ? 'Gate captured' : 'Your gate fell');
    setText($('modal-detail'), paused ? 'Your formations await your orders.' :
      game.score + ' points · ' + game.kills + (game.kills === 1 ? ' formation defeated' : ' formations defeated'));
    const next = victory && game.stage < STAGES.length - 1;
    modalPrimary.dataset.action = paused ? 'resume' : next ? 'next_level' : victory ? 'stage_select' : 'restart';
    setText(modalPrimary, paused ? 'Resume' : next ? 'Next stage' : victory ? 'Stage select' : 'Retry');
    $('modal-retry').hidden = !paused && !victory;
    $('modal-title-button').hidden = victory && !next;
    if (!wasOpen) modalPrimary.focus({ preventScroll: true });
  } else if (focus || wasOpen) {
    $('pause').focus({ preventScroll: true });
  }
}

function load(index, phase) {
  if (!Number.isInteger(index) || !STAGES[index]) return false;
  game.stage = index;
  game.reset(phase);
  renderer.effects.length = 0;
  renderer.shake = 0;
  syncView(phase === 'playing' || !modal.hidden);
  if (phase === 'playing') audio.play('start');
  return true;
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  const type = input?.type ?? input?.action;
  const kind = input?.kind ?? input?.unit ?? input?.skill;
  switch (type) {
    case 'start': return load(input.level === undefined ? game.stage : input.level - 1, 'playing');
    case 'restart': return load(game.stage, 'playing');
    case 'next_level': return load(game.stage + 1, 'playing');
    case 'stage_select': return load(input.level === undefined ? game.stage : input.level - 1, 'title');
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      syncView();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      syncView();
      return true;
    default:
      if (game.phase !== 'playing') return false;
      if (type === 'lane' || type === 'select_lane') {
        if (!game.selectLane(input.lane)) return false;
      } else if (type === 'deploy' || Object.hasOwn(TROOPS, type)) {
        if (!game.deploy(kind ?? type, input.lane)) return false;
      } else if (type === 'skill' || Object.hasOwn(SKILLS, type)) {
        if (!game.skill(kind ?? type, input.lane)) return false;
      } else return false;
      syncHud();
      return true;
  }
}

const bind = (id, action) => $(id).addEventListener('click', () => sendAction(action));
bind('play', 'start');
bind('pause', 'pause');
bind('modal-retry', 'restart');
bind('modal-title-button', 'stage_select');
$('previous').addEventListener('click', () => sendAction({ type: 'stage_select', level: game.stage }));
$('forward').addEventListener('click', () => sendAction({ type: 'stage_select', level: game.stage + 2 }));
modalPrimary.addEventListener('click', () => sendAction(modalPrimary.dataset.action));
$('sound').addEventListener('click', () => {
  audio.muted = !audio.muted;
  $('sound').setAttribute('aria-pressed', String(audio.muted));
  setText($('sound'), audio.muted ? 'Sound off' : 'Sound on');
  if (!audio.muted) audio.unlock();
});
for (const [index, button] of lanes.entries()) {
  button.addEventListener('click', () => sendAction({ type: 'lane', lane: index }));
}
canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0) return;
  const bounds = canvas.getBoundingClientRect();
  const y = (event.clientY - bounds.top) * FIELD.height / bounds.height;
  if (y < FIELD.gates[0] || y > FIELD.gates[1]) return;
  const x = (event.clientX - bounds.left) * FIELD.width / bounds.width;
  const lane = x < 157.5 ? 0 : x < 262.5 ? 1 : 2;
  sendAction({ type: 'lane', lane });
});
stage.addEventListener('pointerdown', () => audio.unlock(), { capture: true });
stage.addEventListener('keydown', () => audio.unlock(), { capture: true });
document.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.key === 'Escape') {
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (game.phase !== 'playing') return;
  const kinds = ['cavalry', 'archers', 'siege', 'guan', 'zhao'];
  const kind = kinds[Number(event.key) - 1];
  if (kind) {
    event.preventDefault();
    audio.unlock();
    sendAction(kind);
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault();
    sendAction({ type: 'lane', lane: Math.min(2, Math.max(0, game.lane + (event.key === 'ArrowLeft' ? -1 : 1))) });
  }
});

const sizeObserver = new ResizeObserver(() => {
  renderer.resize();
  renderer.render(game, 0);
});
sizeObserver.observe(canvas);
renderer.resize();
syncView();
renderer.render(game, 0);
let last = 0;
function frame(now) {
  const dt = last ? Math.min(0.045, Math.max(0, (now - last) / 1000)) : 0;
  last = now;
  if (game.phase === 'playing') {
    game.advance(dt);
    hudTime += dt;
    if (hudTime > 0.065) {
      syncHud();
      hudTime = 0;
    }
    if (game.phase !== 'playing') {
      syncView();
      audio.play(game.phase);
    }
  }
  const events = game.events.splice(0);
  for (const event of events) {
    if (event.type === 'deploy' && event.side === 1) audio.play(event.kind);
    if (event.type === 'guan' || event.type === 'zhao' || event.type === 'gate') audio.play(event.type);
  }
  renderer.consume(events);
  renderer.render(game, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('three-kingdoms-cmd');
