import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { Quest, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { TowerAudio } from './audio.js';

const byId = id => document.getElementById(id);
const canvas = byId('field');
const select = byId('stage');
const roomControls = byId('room-controls');
const quest = new Quest();
const renderer = new Renderer(canvas);
const audio = new TowerAudio();
const input = { drag: null, target: -1 };
const defaults = 'Drag your hero or tap a room.';
const roomNames = { slime: 'Slime', goblin: 'Goblin', wisp: 'Wisp', ogre: 'Ogre', wyvern: 'Wyvern', chest: 'Treasure' };
let tick = 0;
let notice = 0;
let resultDelay = 0;
let pendingPointer = null;
let lastTime = null;
let view = '';

for (const [index, stage] of LEVELS.entries()) {
  select.add(new Option(`${String(index+1).padStart(2, '0')}  ·  ${stage.name}`, index));
}

const board = () => renderer.layout(quest.rooms.length, quest.phase === 'ready');

function clearInput() {
  if (pendingPointer && canvas.hasPointerCapture(pendingPointer.id)) canvas.releasePointerCapture(pendingPointer.id);
  pendingPointer = null;
  input.drag = null;
  input.target = -1;
}

function placeRoomControls() {
  const layout = board();
  [...roomControls.children].forEach((button, index) => {
    const r = layout.rooms[index] ?? layout.summit;
    button.style.left = `${r.x/RULES.width*100}%`;
    button.style.top = `${r.y/renderer.height*100}%`;
    button.style.width = `${r.w/RULES.width*100}%`;
    button.style.height = `${r.h/renderer.height*100}%`;
  });
}

function buildRoomControls() {
  const buttons = Array.from({ length: quest.rooms.length+1 }, (_, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'room-button';
    button.addEventListener('click', () => {
      audio.unlock();
      sendAction({ type: 'enter_room', index });
    });
    return button;
  });
  roomControls.replaceChildren(...buttons);
  placeRoomControls();
}

function refreshStats() {
  byId('tower-count').textContent = `Tower ${quest.level+1} of ${LEVELS.length}`;
  byId('tower-name').textContent = quest.stage.name;
  byId('power').textContent = quest.power;
  byId('cleared').textContent = `${quest.cleared} / ${quest.rooms.length}`;
  for (const [index, button] of [...roomControls.children].entries()) {
    const room = quest.rooms[index];
    button.disabled = Boolean(room?.cleared);
    const description = room ? `${roomNames[room.kind]}, ${room.type === 'chest' ? '+' : ''}${room.power} power` : 'Rescue the ally';
    button.setAttribute('aria-label', quest.locked(index) ? `${description}, sealed` : description);
  }
}

function syncView(focus = true) {
  const { phase } = quest;
  const title = phase === 'ready';
  const playing = phase === 'playing';
  const showOverlay = phase === 'paused' || ((phase === 'win' || phase === 'loss') && resultDelay <= 0);
  const nextView = showOverlay ? phase : title ? 'title' : 'field';
  byId('title').hidden = !title;
  byId('hud').hidden = title;
  byId('hud').inert = !playing;
  byId('foot').inert = showOverlay;
  byId('hint').hidden = title;
  roomControls.hidden = !playing;
  byId('overlay').hidden = !showOverlay;
  refreshStats();

  if (showOverlay) {
    const final = quest.level === LEVELS.length-1;
    const content = {
      paused: [quest.stage.name, 'Quest paused', 'Your hero will be here when you return.', 'Resume'],
      loss: [quest.stage.name, 'Overpowered', 'Choose foes with strictly lower power than your hero.', 'Try again'],
      win: ['Ally rescued', final ? 'Summit conquered' : 'Tower conquered', `Power ${quest.power}  ·  Score ${quest.score.toLocaleString('en-US')}`, final ? 'Tower selection' : 'Next tower'],
    }[phase];
    ['overlay-tag', 'overlay-title', 'overlay-detail', 'continue'].forEach((id, index) => {
      byId(id).textContent = content[index];
    });
    byId('return').hidden = phase === 'win' && final;
    if (focus && view !== nextView) byId('continue').focus({ preventScroll: true });
  } else if (focus && view !== nextView) {
    (title ? byId('play') : byId('pause')).focus({ preventScroll: true });
  }
  view = nextView;
}

function reset(level, phase) {
  clearInput();
  quest.reset(level, phase);
  select.value = level;
  renderer.effects.length = 0;
  renderer.shake = 0;
  notice = 0;
  resultDelay = 0;
  byId('hint').textContent = defaults;
  byId('announcement').textContent = '';
  buildRoomControls();
  syncView(phase !== 'ready' || view !== 'title');
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  switch (type) {
    case 'start':
    case 'restart':
      if (type === 'start' && quest.phase !== 'ready') return false;
      reset(quest.level, 'playing');
      audio.play('start');
      return true;
    case 'pause':
    case 'resume':
      if (quest.phase !== (type === 'pause' ? 'playing' : 'paused')) return false;
      clearInput();
      quest.phase = type === 'pause' ? 'paused' : 'playing';
      syncView();
      return true;
    case 'next_level':
      if (quest.phase !== 'win' || quest.level+1 >= LEVELS.length) return false;
      reset(quest.level+1, 'playing');
      audio.play('start');
      return true;
    case 'select_stage':
      if (quest.phase !== 'ready' || !Number.isInteger(action.index) || !LEVELS[action.index]) return false;
      reset(action.index, 'ready');
      return true;
    case 'title':
      reset(quest.level, 'ready');
      return true;
    case 'enter_room':
    case 'attack':
    case 'drag':
    case 'move':
      return quest.enter(action.index ?? action.room ?? action.target);
    default:
      return false;
  }
}

window.__omGame = {
  getState() {
    const pos = renderer.heroPosition(quest, board());
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: input.drag?.x ?? pos.cx, z: input.drag?.y ?? pos.cy } },
      phase: quest.phase,
      result: quest.phase === 'win' || quest.phase === 'loss' ? quest.phase : null,
    };
  },
  getStats() {
    return { score: quest.score, level: quest.level+1, tick, power: quest.power, cleared: quest.cleared, rooms: quest.rooms.length, combo: quest.chain };
  },
  sendAction,
  runSelfTests,
};

function point(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: (event.clientX-rect.left)/rect.width*RULES.width, y: (event.clientY-rect.top)/rect.height*renderer.height };
}

canvas.addEventListener('pointerdown', event => {
  if (quest.phase !== 'playing' || quest.move || pendingPointer || event.button !== 0) return;
  const pos = point(event);
  const hero = renderer.spot(board(), quest.hero);
  const drag = Math.abs(pos.x-hero.cx) < 34 && Math.abs(pos.y-hero.cy-2) < 44;
  pendingPointer = { id: event.pointerId, drag, ...pos };
  if (drag) input.drag = pos;
  canvas.setPointerCapture(event.pointerId);
  audio.unlock();
});
canvas.addEventListener('pointermove', event => {
  if (quest.phase !== 'playing' || quest.move) return;
  const pos = point(event);
  if (pendingPointer?.id === event.pointerId && pendingPointer.drag) input.drag = pos;
  if (input.drag || event.pointerType === 'mouse') input.target = renderer.locate(board(), pos.x, pos.y);
});
canvas.addEventListener('pointerup', event => {
  if (pendingPointer?.id !== event.pointerId) return;
  const { x, y } = point(event);
  const { drag, x: startX, y: startY } = pendingPointer;
  clearInput();
  if (drag || Math.hypot(x-startX, y-startY) < 16) {
    sendAction({ type: 'enter_room', index: renderer.locate(board(), x, y) });
  }
});
canvas.addEventListener('pointerleave', () => { if (!input.drag) input.target = -1; });
canvas.addEventListener('pointercancel', clearInput);
canvas.addEventListener('lostpointercapture', event => { if (pendingPointer?.id === event.pointerId) clearInput(); });

select.addEventListener('change', () => sendAction({ type: 'select_stage', index: Number(select.value) }));
byId('play').addEventListener('click', () => { audio.unlock(); sendAction('start'); });
byId('pause').addEventListener('click', () => sendAction('pause'));
byId('return').addEventListener('click', () => sendAction('title'));
byId('continue').addEventListener('click', () => {
  const actions = { paused: 'resume', loss: 'restart', win: quest.level+1 === LEVELS.length ? 'title' : 'next_level' };
  sendAction(actions[quest.phase]);
});
byId('sound').addEventListener('click', event => {
  audio.muted = !audio.muted;
  if (!audio.muted) audio.unlock();
  if (audio.output) audio.output.gain.value = audio.muted ? 0 : .5;
  if (!audio.muted) audio.play('start');
  const text = audio.muted ? 'Unmute sound' : 'Mute sound';
  event.currentTarget.setAttribute('aria-pressed', String(audio.muted));
  event.currentTarget.setAttribute('aria-label', text);
  event.currentTarget.title = text;
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (quest.phase === 'playing' || quest.phase === 'paused')) {
    sendAction(quest.phase === 'playing' ? 'pause' : 'resume');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && quest.phase === 'playing') sendAction('pause');
  lastTime = null;
});

function processEvents() {
  for (const event of quest.events.splice(0)) {
    renderer.effect(event, board());
    audio.play(event.type, event.chain);
    const messages = {
      foe: `Monster defeated. Power ${quest.power}.`,
      chest: `Treasure opened. Power ${quest.power}.`,
      win: 'Ally rescued.', loss: 'Your hero was overpowered.',
    };
    const message = event.type !== 'locked' ? messages[event.type] : event.index === quest.rooms.length
      ? 'Clear the tower to unlock the summit.'
      : `Defeat room ${String.fromCharCode(65+quest.rooms[event.index].ward)} to break the seal.`;
    const focusedRoom = roomControls.children[event.index] === document.activeElement;
    byId('announcement').textContent = message;
    byId('hint').textContent = event.type === 'foe' && quest.cleared === quest.rooms.length
      ? 'The summit is open. Rescue your ally.' : message;
    notice = 2.4;
    if (event.type === 'win' || event.type === 'loss') resultDelay = .7;
    syncView(false);
    if (focusedRoom && quest.rooms[event.index]?.cleared) {
      roomControls.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
    }
  }
}

function frame(now) {
  const dt = lastTime === null ? 0 : Math.min(RULES.frameLimit, Math.max(0, (now-lastTime)/1000));
  lastTime = now;
  if (quest.phase === 'playing') {
    tick++;
    quest.step(dt);
  }
  if (resultDelay > 0) {
    resultDelay -= dt;
    if (resultDelay <= 0) syncView();
  }
  if (notice > 0 && quest.phase === 'playing') {
    notice -= dt;
    if (notice <= 0) byId('hint').textContent = quest.cleared === quest.rooms.length ? 'Rescue your ally at the summit.' : defaults;
  }
  processEvents();
  renderer.draw(quest, quest.phase === 'paused' ? 0 : dt, input);
  requestAnimationFrame(frame);
}

function resize() {
  renderer.resize();
  placeRoomControls();
}

new ResizeObserver(resize).observe(canvas);
resize();
buildRoomControls();
syncView(false);
renderer.draw(quest, 0, input);
requestAnimationFrame(frame);
bootstrapGameSdk('tower-climb-rpg');
