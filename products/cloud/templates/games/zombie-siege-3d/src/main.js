import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, ARENA, clamp } from './config.js';
import { Siege, selfTests } from './game.js';
import { SiegeRenderer } from './renderer.js';
import { OutpostAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('scene');
const stage = byId('stage');
const title = byId('title-screen');
const hud = byId('hud');
const modal = byId('modal');
const pulse = byId('pulse');
const audio = new OutpostAudio();
const game = new Siege();
const keys = new Set();
const heldInput = { pointer: null, origin: null, player: null };
const headings = {
  paused: ['Battle paused', 'The outpost is holding. Resume when you’re ready.', 'RESUME'],
  victory: ['Relay secured', 'The outpost survived every wave.', 'NEXT OPERATION'],
  gameover: ['Relay lost', 'The swarm overran the outpost.', 'TRY AGAIN'],
};
const phaseNames = { title: 'ready', victory: 'win', gameover: 'loss' };
let renderer;
let lastPhase;
let signal = { text: '', until: 0 };

function releaseInput() {
  keys.clear();
  if (heldInput.pointer !== null && canvas.hasPointerCapture(heldInput.pointer)) canvas.releasePointerCapture(heldInput.pointer);
  heldInput.pointer = null;
  game.player.target = null;
  game.player.moving = false;
}

function launch(level = game.level) {
  releaseInput();
  game.reset(level);
  stage.value = String(level);
  signal = { text: '', until: 0 };
  renderer?.clear();
  return true;
}

function operations() {
  releaseInput();
  game.reset(game.level, 'title');
  signal = { text: '', until: 0 };
  renderer?.clear();
  updateStage();
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  switch (type) {
    case 'start':
    case 'restart':
      return launch();
    case 'next_level':
      return game.level + 1 < LEVELS.length && launch(game.level + 1);
    case 'pause':
      if (game.phase !== 'playing') return false;
      releaseInput();
      game.phase = 'paused';
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      return true;
    case 'move':
      return game.move(action?.x, action?.z);
    case 'pulse':
    case 'fire':
      return game.pulse();
    default:
      return false;
  }
}

window.__omGame = {
  getState() {
    const phase = phaseNames[game.phase] || game.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.player.x, z: game.player.z } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      tick: game.tick, score: game.score, level: game.level + 1, wave: game.wave,
      waves: game.stage.waves.length, health: game.core, scrap: game.scrap, kills: game.kills,
      enemies: game.enemies.length, combo: game.combo, charge: game.charge, time: game.time,
      tower: game.builds[0].rank, trap: game.builds[1].rank,
      wall: game.builds[2].rank, weapon: game.builds[3].rank,
    };
  },
  sendAction,
  runSelfTests: selfTests,
};

try {
  renderer = new SiegeRenderer(canvas, byId('world-ui'));
  window.addEventListener('resize', () => renderer.resize());
} catch (error) {
  const notice = byId('notice');
  notice.textContent = 'The battlefield needs WebGL 2 to display.';
  notice.hidden = false;
  console.error(error);
}

const stageText = (item, index) => String(index + 1).padStart(2, '0') + ' / ' + item.name;
LEVELS.forEach((item, i) => stage.add(new Option(stageText(item, i), i)));

function updateStage() {
  byId('stage-note').textContent = game.stage.note + ' · ' + game.stage.waves.length + ' waves';
}

stage.addEventListener('change', () => {
  game.reset(Number(stage.value), 'title');
  updateStage();
});
updateStage();

function toggleSound() {
  const on = audio.toggle();
  for (const id of ['title-sound', 'modal-sound']) {
    const button = byId(id);
    button.textContent = on ? 'SOUND ON' : 'SOUND OFF';
    button.setAttribute('aria-pressed', String(on));
  }
}

byId('title-sound').addEventListener('click', toggleSound);
byId('modal-sound').addEventListener('click', toggleSound);
byId('play').addEventListener('click', () => {
  audio.unlock();
  launch(Number(stage.value));
});
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('modal-restart').addEventListener('click', () => launch());
byId('modal-title-back').addEventListener('click', operations);
byId('modal-primary').addEventListener('click', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'victory' && !sendAction('next_level')) operations();
  else if (game.phase === 'gameover') launch();
});
pulse.addEventListener('click', () => sendAction('pulse'));

canvas.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || !renderer || event.button !== 0 || heldInput.pointer !== null) return;
  audio.unlock();
  heldInput.pointer = event.pointerId;
  heldInput.origin = renderer.worldPoint(event.clientX, event.clientY);
  heldInput.player = { x: game.player.x, z: game.player.z };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== heldInput.pointer) return;
  const pointer = renderer.worldPoint(event.clientX, event.clientY);
  const { origin, player } = heldInput;
  game.move(player.x + (pointer.x - origin.x), player.z + (pointer.z - origin.z));
});
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(type, event => {
    if (heldInput.pointer !== event.pointerId) return;
    heldInput.pointer = null;
    if (type !== 'pointerup') game.player.target = null;
  });
}

const directions = {
  ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0],
  ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1],
};
window.addEventListener('keydown', event => {
  if (event.code === 'Escape') {
    if (!event.repeat) sendAction(game.phase === 'paused' ? 'resume' : 'pause');
    return;
  }
  if (game.phase !== 'playing') return;
  if (directions[event.code]) {
    event.preventDefault();
    keys.add(event.code);
  } else if (event.code === 'Space' && !event.target.closest?.('button')) {
    event.preventDefault();
    if (!event.repeat) sendAction('pulse');
  }
});
window.addEventListener('keyup', event => {
  if (keys.delete(event.code) && !keys.size && heldInput.pointer === null) game.player.target = null;
});
window.addEventListener('blur', releaseInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

function keyboardMove() {
  if (!keys.size || heldInput.pointer !== null) return;
  let x = 0;
  let z = 0;
  for (const code of keys) {
    x += directions[code][0];
    z += directions[code][1];
  }
  const length = Math.hypot(x, z);
  if (length) game.move(game.player.x + 1.5 * x / length, game.player.z + 1.5 * z / length);
  else game.player.target = null;
}

const view = Object.fromEntries([
  'callsign', 'integrity', 'health-fill', 'wave', 'scrap', 'score', 'mission', 'hint', 'signal',
  'charge', 'modal-label', 'modal-title', 'modal-copy', 'modal-primary', 'modal-restart',
  'result-stats', 'final-score', 'final-kills', 'final-core',
].map(id => [id, byId(id)]));

function display(node, value) {
  const text = String(value);
  if (node.textContent !== text) node.textContent = text;
}

function updateHud() {
  if (game.phase !== lastPhase) {
    const isTitle = game.phase === 'title';
    const wasTitle = lastPhase === 'title';
    const outcome = headings[game.phase];
    title.hidden = view.callsign.hidden = !isTitle;
    hud.hidden = isTitle;
    modal.hidden = !outcome;
    hud.inert = Boolean(outcome);
    if (outcome) {
      const paused = game.phase === 'paused';
      display(view['modal-title'], outcome[0]);
      display(view['modal-copy'], outcome[1]);
      display(view['modal-primary'].firstElementChild,
        game.phase === 'victory' && game.level === LEVELS.length - 1 ? 'OPERATIONS' : outcome[2]);
      view['modal-restart'].hidden = game.phase === 'gameover';
      view['result-stats'].hidden = paused;
      display(view['final-score'], game.score.toLocaleString('en'));
      display(view['final-kills'], game.kills);
      display(view['final-core'], game.core + '%');
      view['modal-primary'].focus({ preventScroll: true });
    } else if (isTitle && lastPhase) {
      byId('play').focus({ preventScroll: true });
    } else if (!isTitle && (wasTitle || headings[lastPhase])) {
      document.activeElement?.blur();
    }
    lastPhase = game.phase;
  }
  if (game.phase === 'title') return;
  display(view.mission, stageText(game.stage, game.level));
  display(view.integrity, game.core + '%');
  view['health-fill'].style.transform = `scaleX(${game.core / ARENA.coreHealth})`;
  view['health-fill'].classList.toggle('danger', game.core <= 30);
  display(view.wave, 'WAVE ' + Math.max(1, game.wave) + ' / ' + game.stage.waves.length);
  display(view.scrap, game.scrap);
  display(view.score, String(game.score).padStart(6, '0'));
  display(view.charge, game.charge >= 100 ? 'READY' : Math.floor(game.charge) + '%');
  pulse.disabled = game.charge < 100 || game.phase !== 'playing';
  const zone = game.zone;
  const cost = zone?.cost[zone.rank];
  let hint = 'Drag to move · Stand on a pad to build';
  if (zone && game.builtHere) hint = zone.name + ' upgraded · Leave pad to build again';
  else if (zone && cost === undefined) hint = zone.name + ' fully upgraded';
  else if (zone && game.scrap < cost) hint = zone.name + ' needs ' + (cost - game.scrap) + ' more scrap';
  else if (zone) hint = 'Building ' + zone.name + '…';
  display(view.hint, hint);
  const message = signal.until > game.time ? signal.text :
    game.timer > 0 ? 'INCOMING WAVE IN ' + Math.ceil(game.timer) : '';
  display(view.signal, message);
}

let previous = performance.now();
function frame(now) {
  const dt = clamp((now - previous) / 1000, 0, 0.05);
  previous = now;
  if (game.phase === 'playing') {
    keyboardMove();
    game.step(dt);
  }
  for (const event of game.events.splice(0)) {
    if (event.type === 'wave') signal = { text: 'WAVE ' + event.wave + ' · CONTACT', until: game.time + 1.8 };
    if (event.type === 'clear') signal = { text: 'WAVE CLEARED · +12 SCRAP', until: game.time + 2.3 };
    renderer?.event(event);
    audio.event(event);
  }
  updateHud();
  renderer?.render(game, game.phase === 'paused' ? 0 : dt, now / 1000);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
bootstrapGameSdk('zombie-siege-3d');
