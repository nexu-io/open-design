import { bootstrapGameSdk } from './sdk.js';
import { STAGES } from './config.js';
import { Battle, runSelfTests } from './game.js';
import { Renderer, siteLabel } from './renderer.js';
import { FieldAudio } from './audio.js';

const battle = new Battle();
const $ = id => document.getElementById(id);
const stage = document.querySelector('.stage');
const canvas = $('field');
const audio = new FieldAudio();
const compact = matchMedia('(orientation: portrait)');
const title = document.querySelector('.title-screen');
const hud = document.querySelector('.battle-hud');
const modal = document.querySelector('.modal');
const forceButtons = [...document.querySelectorAll('[data-force]')];
const modalButtons = [$('modal-main'), $('retry'), $('stage-menu')];
const field = new Renderer(canvas);
let gesture = null;
let notice = '';
let noticeUntil = 0;
let modalAction = 'resume';
let lastFrame = null;

window.__omGame = Object.freeze({
  getState: () => battle.state(),
  getStats: () => battle.stats(),
  sendAction: command,
  runSelfTests,
});

const stageNumber = index => String(index + 1).padStart(2, '0');
for (const [index, level] of STAGES.entries()) {
  $('level').add(new Option(`${stageNumber(index)}  /  ${level.name}`, index + 1));
}

function setText(id, value) {
  const node = $(id);
  const text = String(value);
  if (node.textContent !== text) node.textContent = text;
}

function present() {
  const { phase, index, selected, stage: mission } = battle;
  const isTitle = phase === 'title';
  const hasModal = phase === 'paused' || phase === 'victory' || phase === 'gameover';
  stage.dataset.phase = phase;
  canvas.tabIndex = phase === 'playing' ? 0 : -1;
  title.hidden = !isTitle;
  hud.hidden = isTitle;
  hud.inert = hasModal;
  modal.hidden = !hasModal;
  field.setView(phase, compact.matches);
  $('level').value = index + 1;
  $('previous').disabled = index === 0;
  $('following').disabled = index === STAGES.length - 1;
  setText('region', mission.region);
  setText('site-total', `${mission.sites.length} strongholds`);
  setText('battle-stage', `STAGE ${stageNumber(index)} / ${STAGES.length}`);
  setText('battle-name', mission.name);
  setText('order-label', selected === null ? 'FIELD ORDERS' : siteLabel(battle.sites[selected]));
  for (const button of forceButtons) button.setAttribute('aria-pressed', Number(button.dataset.force) === battle.force);
  refreshHud();

  if (!hasModal) return;
  if (phase === 'paused') {
    setText('modal-label', `STAGE ${stageNumber(index)}`);
    setText('modal-title', 'Battle paused');
    setText('modal-detail', mission.briefing);
    setText('modal-main', 'RESUME');
    modalAction = 'resume';
  } else if (phase === 'victory') {
    const final = index === STAGES.length - 1;
    setText('modal-label', final ? 'CAMPAIGN COMPLETE' : 'STAGE COMPLETE');
    setText('modal-title', final ? 'War Master' : 'Victory');
    setText('modal-detail', `${battle.score.toLocaleString('en-US')} points · ${battle.captures} captured`);
    setText('modal-main', final ? 'BACK TO STAGES' : 'NEXT STAGE');
    modalAction = final ? 'title' : 'next_level';
  } else {
    setText('modal-label', `STAGE ${stageNumber(index)}`);
    setText('modal-title', 'Defeat');
    setText('modal-detail', 'Your army fell. Claim nearby outposts and keep an eye on enemy marches.');
    setText('modal-main', 'TRY AGAIN');
    modalAction = 'restart';
  }
  $('retry').hidden = modalAction === 'restart';
  $('stage-menu').hidden = modalAction === 'title';
}

function refreshHud() {
  if (battle.phase === 'title') return;
  setText('score', battle.score.toLocaleString('en-US'));
  setText('enemy-count', battle.sites.filter(site => site.owner === 'enemy').length);
  const source = battle.sites[battle.selected];
  const target = battle.sites[battle.focus];
  const message = notice && battle.elapsed < noticeUntil ? notice : source
    ? 'Choose a linked stronghold. Select your source again to clear it.'
    : battle.orders === 0 ? 'Tap a teal castle, then a linked target. You can also swipe or use arrows and Enter.'
      : battle.stage.briefing;
  const focus = target && target.id !== battle.selected ? ` · ${siteLabel(target)}` : '';
  setText('instruction', message + focus);
}

function collectEvents() {
  for (const event of battle.events.splice(0)) {
    field.effect(event);
    audio.play(event.type, event.owner);
    if (event.type === 'launch' && event.owner === 'player') {
      notice = `${event.troops} troops on the march.`;
      noticeUntil = battle.elapsed + 1.9;
    } else if (event.type === 'invalid' || event.type === 'selectSource') {
      notice = event.type === 'selectSource' ? 'Start with a teal castle.' : 'Choose a castle on a highlighted road.';
      noticeUntil = battle.elapsed + 2.2;
    } else if (event.type === 'select') {
      notice = '';
    }
  }
}

function focusForPhase() {
  if (battle.phase === 'playing') canvas.focus({ preventScroll: true });
  else if (battle.phase === 'title') $('play').focus({ preventScroll: true });
  else $('modal-main').focus({ preventScroll: true });
}

function command(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const oldPhase = battle.phase;
  const changed = battle.action(action);
  if (['start', 'restart', 'next_level', 'select_level', 'title'].includes(type) && changed) {
    field.resetEffects();
    gesture = null;
    notice = '';
  }
  collectEvents();
  present();
  if (oldPhase !== battle.phase || (type === 'restart' && changed)) focusForPhase();
  return changed;
}

$('play').addEventListener('click', () => { audio.unlock(); command('start'); });
$('previous').addEventListener('click', () => command({ type: 'select_level', level: battle.index }));
$('following').addEventListener('click', () => command({ type: 'select_level', level: battle.index + 2 }));
$('level').addEventListener('change', event => command({ type: 'select_level', level: Number(event.target.value) }));
$('audio').addEventListener('click', () => {
  audio.setEnabled(!audio.enabled);
  $('audio').setAttribute('aria-pressed', audio.enabled);
  setText('audio', audio.enabled ? 'SOUND ON' : 'SOUND OFF');
});
$('pause').addEventListener('click', () => command('pause'));
$('modal-main').addEventListener('click', () => command(modalAction));
$('retry').addEventListener('click', () => command('restart'));
$('stage-menu').addEventListener('click', () => command('title'));
for (const button of forceButtons) {
  button.addEventListener('click', () => command({ type: 'force', value: Number(button.dataset.force) }));
}

canvas.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || battle.phase !== 'playing') return;
  audio.unlock();
  canvas.focus({ preventScroll: true });
  canvas.setPointerCapture(event.pointerId);
  gesture = { id: event.pointerId, site: field.hit(event, battle), x: event.clientX, y: event.clientY };
});
canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId || battle.phase !== 'playing') return;
  const start = gesture;
  gesture = null;
  const end = field.hit(event, battle);
  if (end === null) return;
  const swipe = start.site !== end && start.site !== null &&
    Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 12;
  command(swipe ? { type: 'swipe', from: start.site, to: end } : { type: 'select', site: end });
});
canvas.addEventListener('lostpointercapture', () => { gesture = null; });

const arrows = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
document.addEventListener('keydown', event => {
  if (!modal.hidden && event.key === 'Tab') {
    const buttons = modalButtons.filter(button => !button.hidden);
    const index = buttons.indexOf(document.activeElement);
    const offset = event.shiftKey ? -1 : 1;
    buttons[(index + offset + buttons.length) % buttons.length].focus();
    event.preventDefault();
    return;
  }
  if (event.key === 'Escape' && (battle.phase === 'playing' || battle.phase === 'paused')) {
    event.preventDefault();
    command(battle.phase === 'playing' ? 'pause' : 'resume');
    return;
  }
  if (battle.phase !== 'playing' || event.altKey || event.ctrlKey || event.metaKey) return;
  const direction = arrows[event.key];
  const confirm = (event.key === 'Enter' || event.key === ' ') && event.target === canvas && !event.repeat;
  if (!direction && !confirm) return;
  event.preventDefault();
  audio.unlock();
  if (direction) canvas.focus({ preventScroll: true });
  command(direction ? { type: 'move', direction } : 'confirm');
});

document.addEventListener('visibilitychange', () => { lastFrame = null; });
new ResizeObserver(() => field.resize()).observe(canvas);
compact.addEventListener('change', () => field.setView(battle.phase, compact.matches));
field.resize();
present();

function frame(time) {
  const dt = lastFrame === null ? 0 : Math.min(0.05, Math.max(0, (time - lastFrame) / 1000));
  lastFrame = time;
  const oldPhase = battle.phase;
  if (oldPhase === 'playing' && !document.hidden) {
    battle.step(dt);
    collectEvents();
    if (battle.phase !== oldPhase) {
      present();
      focusForPhase();
    } else {
      refreshHud();
    }
  }
  field.draw(battle, time / 1000, dt, compact.matches);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('war-master');
