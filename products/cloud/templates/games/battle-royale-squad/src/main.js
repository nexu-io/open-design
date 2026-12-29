import { bootstrapGameSdk } from './sdk.js';
import { HEIGHT, MAX_STEP, PLAYER, STAGES, WEAPONS, WIDTH } from './config.js';
import { Blitz, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { BlitzAudio } from './audio.js';

const get = (id) => document.getElementById(id);
const field = get('field');
const select = get('stage-select');
const title = get('title-screen');
const hud = get('hud');
const result = get('result-screen');
const game = new Blitz();
const audio = new BlitzAudio();
const held = new Set();
let movePointer = null;
let aimPointer = null;
let previousPhase = 'title';

function sendAction(input) {
  const action = typeof input === 'string' ? { type: input } : input;
  if (!game.action(action)) return false;
  switch (action.type) {
    case 'start':
    case 'restart':
    case 'next_level':
    case 'select_level':
    case 'title':
      renderer.clear();
      clearInput();
      break;
    case 'pause':
      clearInput();
      break;
  }
  syncHud();
  return true;
}

window.__omGame = Object.freeze({
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
});

const renderer = new Renderer(field);
const resize = () => renderer.resize();
new ResizeObserver(resize).observe(field);
resize();

for (const [index, stage] of STAGES.entries()) select.add(new Option(stage.name, String(index + 1)));

function write(id, text) {
  const node = get(id);
  const string = String(text);
  if (node.textContent !== string) node.textContent = string;
}

function timeLabel(seconds) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function setMeter(id, value) {
  const meter = get(id);
  if (meter.value !== value) meter.value = value;
}

function syncHud() {
  const { phase, player, stage, index, ring, warning } = game;
  title.hidden = phase !== 'title';
  hud.hidden = phase === 'title';
  hud.inert = phase !== 'playing';
  const modal = phase === 'paused' || phase === 'victory' || phase === 'gameover';
  result.hidden = !modal;
  if (phase === 'title') {
    select.value = index + 1;
    write('sector-id', String(index + 1).padStart(2, '0'));
    write('sector-name', stage.name);
    write('briefing', stage.briefing);
  } else {
    const stats = game.getStats();
    const outside = Math.hypot(player.x - ring.x, player.y - ring.y) > ring.radius;
    const countdown = warning ? stats.ringTime : Math.max(0, Math.ceil(stage.hold - game.elapsed));
    write('zone-name', stage.name);
    write('squads', stats.squads);
    write('ring-label', outside ? 'IN THE STORM' : !warning ? 'RING CLOSES IN' : countdown ? 'RING CLOSING' : 'FINAL RING');
    write('ring-time', timeLabel(countdown));
    const ringStatus = get('ring-status');
    const ringState = outside ? 'danger' : warning ? 'closing' : 'safe';
    if (ringStatus.dataset.state !== ringState) ringStatus.dataset.state = ringState;
    write('score', stats.score.toLocaleString('en-US'));
    const weapon = WEAPONS[player.weapon];
    write('tier', weapon.tier);
    const tier = get('tier');
    if (tier.dataset.tier !== weapon.tier) tier.dataset.tier = weapon.tier;
    write('weapon', weapon.name);
    setMeter('health', stats.health);
    setMeter('armor', stats.armor);
    write('hp-text', stats.health);
    write('armor-text', stats.armor);
    write('kit-count', player.kits);
    get('medkit').disabled = !player.kits || player.hp >= PLAYER.health;
    if (modal) paintResult(stats);
  }

  if (previousPhase !== phase) {
    if (modal) get('result-primary').focus({ preventScroll: true });
    else if (phase === 'title') get('play').focus({ preventScroll: true });
    previousPhase = phase;
  }
}

function paintResult(stats) {
  const paused = game.phase === 'paused';
  const victory = game.phase === 'victory';
  const finalStage = game.index + 1 === STAGES.length;
  write('result-zone', game.stage.name.toUpperCase());
  write('result-title', paused ? 'Paused' : victory ? 'Last one standing' : 'Squad down');
  write('result-note', paused ? 'Move with WASD, arrows or a drag. Auto-fire locks onto visible rivals. Hold a second touch or right mouse button to aim manually.' :
    victory ? finalStage ? 'You cleared the final deployment zone.' : 'Zone secured. Your next deployment is ready.' :
    'Redeploy and look for armor or a higher-tier rifle.');
  write('final-score', stats.score.toLocaleString('en-US'));
  write('final-kills', stats.kills);
  write('result-action', paused ? 'Resume' : victory && !finalStage ? 'Next stage' : 'Play again');
  get('result-stats').hidden = paused;
  get('retry').hidden = !victory || finalStage;
}

function clearInput() {
  held.clear();
  for (const pointer of [movePointer, aimPointer]) {
    if (pointer !== null && field.hasPointerCapture(pointer)) field.releasePointerCapture(pointer);
  }
  movePointer = aimPointer = null;
}

function pointerAction(type, event) {
  const rect = field.getBoundingClientRect();
  return game.action({
    type, x: (event.clientX - rect.left) * WIDTH / rect.width,
    z: (event.clientY - rect.top) * HEIGHT / rect.height,
  });
}

field.addEventListener('pointerdown', (event) => {
  if (game.phase !== 'playing' || (event.button !== 0 && event.button !== 2)) return;
  const aimOnly = event.button === 2 || movePointer !== null;
  if (aimOnly && aimPointer !== null) return;
  event.preventDefault();
  audio.unlock();
  field.setPointerCapture(event.pointerId);
  if (aimOnly) {
    aimPointer = event.pointerId;
    pointerAction('aim', event);
  } else {
    movePointer = event.pointerId;
    held.clear();
    pointerAction('move', event);
  }
});
field.addEventListener('pointermove', (event) => {
  if (event.pointerId === aimPointer) pointerAction('aim', event);
  else if (event.pointerId === movePointer) pointerAction('move', event);
});
function releasePointer(event) {
  if (event.pointerId === aimPointer) {
    aimPointer = null;
    game.action('auto_aim');
  }
  if (event.pointerId === movePointer) {
    movePointer = null;
    if (event.type === 'pointercancel') game.action('stop');
  }
}
field.addEventListener('pointerup', releasePointer);
field.addEventListener('pointercancel', releasePointer);
field.addEventListener('lostpointercapture', releasePointer);
field.addEventListener('contextmenu', (event) => event.preventDefault());

const arrows = {
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
};

function keyboardDirection() {
  let x = 0;
  let z = 0;
  for (const code of held) {
    x += arrows[code][0];
    z += arrows[code][1];
  }
  game.action({ type: 'direction', x, z });
}

window.addEventListener('keydown', (event) => {
  if (event.code === 'Escape' && !event.repeat && (game.phase === 'playing' || game.phase === 'paused')) {
    event.preventDefault();
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (game.phase !== 'playing') return;
  if (event.code === 'KeyE' && !event.repeat) sendAction('heal');
  if (!arrows[event.code]) return;
  event.preventDefault();
  held.add(event.code);
  keyboardDirection();
});
window.addEventListener('keyup', (event) => {
  if (held.delete(event.code)) keyboardDirection();
});
window.addEventListener('blur', () => sendAction('pause'));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

select.addEventListener('change', () => sendAction({ type: 'select_level', level: Number(select.value) }));
get('play').addEventListener('click', () => {
  audio.unlock();
  sendAction('start');
});
get('sound').addEventListener('click', (event) => {
  const enabled = audio.toggle();
  event.currentTarget.setAttribute('aria-pressed', enabled);
  write('sound', enabled ? 'Sound on' : 'Sound off');
});
get('medkit').addEventListener('click', () => sendAction('heal'));
get('pause').addEventListener('click', () => sendAction('pause'));
get('menu').addEventListener('click', () => sendAction('title'));
get('retry').addEventListener('click', () => sendAction('restart'));
get('result-primary').addEventListener('click', () => {
  audio.unlock();
  if (game.phase === 'paused') sendAction('resume');
  else if (!sendAction('next_level')) sendAction('restart');
});

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let previous = null;
let hudTime = 0;
function frame(now) {
  const dt = previous === null ? 0 : Math.min(MAX_STEP, Math.max(0, (now - previous) / 1000));
  previous = now;
  game.update(dt);
  const events = game.events.splice(0);
  renderer.consume(events);
  if (reducedMotion.matches) renderer.shake = 0;
  for (const event of events) audio.sound(event);
  renderer.draw(game, dt, now / 1000);
  if (game.phase !== previousPhase || (game.phase === 'playing' && now >= hudTime)) {
    syncHud();
    hudTime = now + 90;
  }
  requestAnimationFrame(frame);
}

syncHud();
renderer.draw(game, 0, 0);
requestAnimationFrame(frame);
bootstrapGameSdk('battle-royale-squad');
