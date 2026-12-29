import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, RULES } from './config.js';
import { ParkingGame, runSelfTests } from './game.js';
import { ParkingRenderer } from './renderer.js';
import { ParkingAudio } from './audio.js';

const ui = Object.fromEntries([
  'game', 'yard', 'effects', 'title', 'menu', 'hud', 'stage', 'stage-count', 'play', 'sound', 'pause',
  'district', 'stage-name', 'remaining', 'score', 'bumpers', 'drive-note', 'drive-title', 'drive-detail',
  'modal', 'result-kicker', 'result-title', 'result-detail', 'result-main', 'result-menu', 'error',
].map(id => [id, document.getElementById(id)]));

const game = new ParkingGame();
const sound = new ParkingAudio();
const SOUND_SLOT = 'parking-jam-hero:sound';
let renderer;
let messageUntil = 0;
let grab = null;
let modalAction = '';

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction: act,
  runSelfTests,
};

function text(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

function format(value) {
  return String(value).padStart(2, '0');
}

function note(title = 'Follow the arrows', detail = 'Tap a car or swipe in its marked direction.', duration = 0) {
  text(ui['drive-title'], title);
  text(ui['drive-detail'], detail);
  messageUntil = duration ? performance.now() + duration : 0;
}

function syncHUD() {
  const stats = game.getStats();
  text(ui.remaining, format(stats.remaining));
  text(ui.score, stats.score.toLocaleString('en-US'));
  const left = RULES.maxStrikes - stats.strikes;
  ui.bumpers.setAttribute('aria-label', `${left} bumpers left`);
  for (const [i, bar] of [...ui.bumpers.children].entries()) bar.classList.toggle('spent', i >= left);
}

function syncView(previousPhase) {
  const { phase, index } = game;
  const level = LEVELS[index];
  const ready = phase === 'ready';
  const playing = phase === 'playing';
  const modal = !ready && !playing;
  ui.game.dataset.phase = phase;
  ui.title.hidden = ui.menu.hidden = !ready;
  ui.hud.hidden = ready;
  ui['drive-note'].hidden = !playing;
  ui.pause.hidden = !playing;
  ui.modal.hidden = !modal;
  ui.sound.inert = modal;
  if (ready) {
    ui.stage.value = String(index + 1);
    text(ui['stage-count'], `${format(index + 1)} / ${LEVELS.length}`);
  }
  text(ui.district, `${level.district.toUpperCase()}  /  STAGE ${format(index + 1)}`);
  text(ui['stage-name'], level.name);
  syncHUD();

  if (modal) {
    const final = index === LEVELS.length - 1;
    const settings = {
      paused: ['SHIFT ON HOLD', 'Paused', 'Your lot is right where you left it.', 'RESUME', 'resume'],
      win: [game.strikes ? 'SHIFT COMPLETE' : 'PERFECT SHIFT', final ? 'City cleared!' : 'Lot cleared!',
        `${game.score.toLocaleString('en-US')} points · ${game.bestCombo} clean exits in a row`,
        final ? 'STAGE SELECT' : 'NEXT STAGE', final ? 'menu' : 'next_level'],
      loss: ['SHIFT ENDED', 'Out of bumpers', 'Clear the cars blocking the lane before you try again.', 'TRY AGAIN', 'restart'],
    };
    const [kicker, title, detail, button, action] = settings[phase];
    text(ui['result-kicker'], kicker);
    text(ui['result-title'], title);
    text(ui['result-detail'], detail);
    text(ui['result-main'], button);
    modalAction = action;
    ui['result-menu'].hidden = action === 'menu';
    if (previousPhase !== phase) ui['result-main'].focus();
  } else if (previousPhase === 'paused' && playing) {
    ui.pause.focus();
  } else if (previousPhase && previousPhase !== phase && ready) {
    ui.play.focus();
  }
}

function act(action) {
  const before = game.phase;
  const board = game.board;
  const outcome = game.send(action);
  if (!outcome) return false;
  if (game.board !== board) {
    grab = null;
    renderer?.setBoard(game.board);
    note();
    if (game.phase === 'playing') sound.play('start');
  }
  if (outcome.type === 'blocked') sound.play('blocked');
  if (outcome.type === 'drive') sound.play('drive');
  if (outcome.type === 'wrong') {
    sound.play('wrong');
    renderer?.pop(outcome.car, 'Check the arrow', '', true);
    note('Follow the arrow', 'Swipe in the direction marked on the car.', 1600);
  }
  if (game.phase !== before || game.board !== board) syncView(before);
  return true;
}

function toggleSound() {
  sound.setMuted(!sound.muted);
  text(ui.sound, sound.muted ? 'Sound on' : 'Mute');
  ui.sound.setAttribute('aria-pressed', String(!sound.muted));
  try { sdkStorage.setItem(SOUND_SLOT, String(!sound.muted)); } catch { /* Embedded storage can be unavailable. */ }
}

function down(event) {
  if (event.button !== 0 || !event.isPrimary || game.phase !== 'playing' || game.motion) return;
  const car = renderer?.pick(event.clientX, event.clientY);
  if (!car) return;
  grab = { id: event.pointerId, car, x: event.clientX, y: event.clientY };
  ui.yard.setPointerCapture(event.pointerId);
}

function up(event) {
  if (!grab || grab.id !== event.pointerId) return;
  const { car, x, y } = grab;
  grab = null;
  const dx = event.clientX - x;
  const dy = event.clientY - y;
  const swipe = Math.hypot(dx, dy) >= RULES.swipeThreshold;
  const direction = swipe ? renderer.headingForSwipe(car, dx, dy) : undefined;
  act({ type: swipe ? 'swipe' : 'tap', id: car.id, direction });
}

function finishMove(event) {
  const { car } = event;
  if (event.type === 'strike') {
    renderer?.burst(car, true);
    renderer?.pop(car, 'BLOCKED', 'BUMPER LOST', true);
    note('Lane blocked', 'Move the car in front to open this lane.', 1700);
  } else {
    renderer?.burst(car, false);
    renderer?.pop(car, `+${event.points}`, event.combo > 1 ? `COMBO ×${event.combo}` : 'CLEAN EXIT');
    if (event.combo > 1) note(`Clean streak ×${event.combo}`, 'Keep clearing open lanes to build your bonus.', 1400);
    sound.play('exit', event.combo);
  }
  syncHUD();
  if (game.phase === 'win' || game.phase === 'loss') {
    sound.play(game.phase);
    syncView('playing');
  }
}

function init() {
  try {
    renderer = new ParkingRenderer(ui.yard, ui.effects);
    renderer.setBoard(game.board);
  } catch (error) {
    console.warn('Parking Jam Hero could not initialize WebGL.', error);
    ui.error.hidden = false;
  }

  ui.bumpers.replaceChildren(...Array.from({ length: RULES.maxStrikes }, () => document.createElement('i')));
  ui.stage.replaceChildren(...LEVELS.map((level, i) => new Option(`${format(i + 1)}  ${level.name}`, i + 1)));
  try { sound.muted = sdkStorage.getItem(SOUND_SLOT) !== 'true'; } catch { /* Embedded storage can be unavailable. */ }
  text(ui.sound, sound.muted ? 'Sound on' : 'Mute');
  ui.sound.setAttribute('aria-pressed', String(!sound.muted));
  ui.sound.addEventListener('click', toggleSound);
  ui.stage.addEventListener('change', () => act({ type: 'select_level', level: Number(ui.stage.value) }));
  ui.play.addEventListener('click', () => { sound.unlock(); act('start'); });
  ui.pause.addEventListener('click', () => act('pause'));
  ui['result-main'].addEventListener('click', () => act(modalAction));
  ui['result-menu'].addEventListener('click', () => act('menu'));
  document.addEventListener('pointerdown', () => sound.unlock(), { passive: true });
  ui.yard.addEventListener('pointerdown', down);
  ui.yard.addEventListener('pointerup', up);
  ui.yard.addEventListener('lostpointercapture', () => { grab = null; });
  ui.yard.addEventListener('pointercancel', () => { grab = null; });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') act(game.phase === 'paused' ? 'resume' : 'pause');
    if (event.key === 'Tab' && !ui.modal.hidden) {
      const first = ui['result-main'];
      const last = ui['result-menu'].hidden ? first : ui['result-menu'];
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) act('pause');
  });
  new ResizeObserver(() => renderer?.resize(game.phase)).observe(ui.yard);
  syncView();

  let last = performance.now();
  function frame(now) {
    const dt = Math.max(0, Math.min(RULES.maxDelta, (now - last) / 1000));
    last = now;
    const event = game.update(dt);
    if (event) finishMove(event);
    if (messageUntil && now >= messageUntil) note();
    renderer?.draw(game, dt);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

init();
bootstrapGameSdk('parking-jam-hero');
