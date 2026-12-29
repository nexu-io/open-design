import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { LEVELS, PALETTE } from './config.js';
import { HarborGame, selfTests } from './game.js';
import { HarborRenderer } from './renderer.js';
import { HarborAudio } from './audio.js';

const el = id => document.getElementById(id);
const ui = Object.fromEntries([
  'harbor', 'effects', 'hud', 'stage-name', 'score', 'pause', 'sound', 'title', 'stage-count',
  'stage-select', 'previous', 'next', 'play', 'guide', 'instruction', 'progress', 'fill',
  'notice', 'tip', 'live', 'overlay', 'end-label', 'end-title', 'end-copy', 'continue', 'restart', 'home',
].map(id => [id, el(id)]));

const game = new HarborGame();
const audio = new HarborAudio();
const displayNumber = new Intl.NumberFormat('en');
const STORAGE_SLOT = 'river-pals-sail-sound';
const phaseNames = { title: 'ready', victory: 'win', gameover: 'loss' };
let renderer;
let noticeUntil = 0;
let renderedPhase;
let noticeVersion = '';
let renderFailed = false;

window.__omGame = {
  getState() {
    const phase = phaseNames[game.phase] ?? game.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      tick: game.tick, score: game.score, level: game.level + 1,
      moves: game.moves, boarded: game.boarded, remaining: game.queue.length,
      sailed: game.sailed, boats: game.boats.length, combo: game.streak, bestCombo: game.bestStreak,
    };
  },
  sendAction,
  runSelfTests: selfTests,
};

function setup(stage, play = false) {
  if (play) game.start(stage);
  else game.reset(stage);
  renderer?.build(game);
  noticeUntil = 0;
  noticeVersion = '';
  ui.notice.hidden = true;
  ui.live.textContent = '';
  renderedPhase = undefined;
  if (play) audio.play('start');
  refresh();
}

function sendAction(action) {
  const request = typeof action === 'string' ? { type: action } : action;
  if (!request || typeof request !== 'object') return false;
  switch (request.type) {
    case 'start':
      setup(request.level === undefined ? game.level : Number(request.level) - 1, true);
      return true;
    case 'restart':
      setup(game.level, true);
      return true;
    case 'select_level':
      if (game.phase !== 'title') return false;
      setup(Number(request.level) - 1);
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      break;
    case 'next_level':
      if (game.phase !== 'victory' || game.level >= LEVELS.length - 1) return false;
      setup(game.level + 1, true);
      return true;
    case 'home':
      setup(game.level);
      return true;
    case 'tap':
    case 'launch':
    case 'dispatch':
      if (request.lane != null) return game.launch(game.front(Number(request.lane))?.id);
      return (request.boatId ?? request.id) != null && game.launch(Number(request.boatId ?? request.id));
    default:
      return false;
  }
  refresh();
  return true;
}

function setSound(mute) {
  audio.mute(mute);
  ui.sound.setAttribute('aria-pressed', String(mute));
  ui.sound.setAttribute('aria-label', mute ? 'Unmute sound' : 'Mute sound');
}

function refresh() {
  const { phase } = game;
  const title = phase === 'title';
  const dialog = ['paused', 'victory', 'gameover'].includes(phase);
  if (renderedPhase !== phase) {
    const previous = renderedPhase;
    renderedPhase = phase;
    ui.title.hidden = !title;
    ui.hud.hidden = ui.guide.hidden = title;
    ui.hud.inert = dialog;
    ui.overlay.hidden = !dialog;
    if (title) {
      ui['stage-select'].value = game.level;
      ui['stage-count'].textContent = `${String(game.level + 1).padStart(2, '0')} / ${LEVELS.length}`;
      ui.previous.disabled = game.level === 0;
      ui.next.disabled = game.level === LEVELS.length - 1;
      if (previous === undefined && document.activeElement === ui.home) ui.play.focus();
    }
    if (dialog) {
      const last = game.level === LEVELS.length - 1;
      const messages = {
        paused: ['ON A BREAK', 'At anchor', 'Your harbor will be here when you’re ready.', 'RESUME'],
        victory: [last ? 'CAMPAIGN COMPLETE' : 'PIER CLEARED', last ? 'Regatta champion!' : 'Smooth sailing!', `${game.boarded} pals set sail. You scored ${displayNumber.format(game.score)} points.`, last ? 'STAGE SELECT' : 'NEXT STAGE'],
        gameover: ['HARBOR JAM', 'No room to dock', `The next ${PALETTE[game.queue[0]].name} has no matching berth. Try a different launch order.`, 'TRY AGAIN'],
      }[phase];
      ['end-label', 'end-title', 'end-copy', 'continue'].forEach((name, i) => { ui[name].textContent = messages[i]; });
      ui.restart.hidden = phase === 'gameover';
      ui.home.hidden = phase === 'victory' && last;
      ui.continue.focus();
    } else if (previous === 'paused') ui.pause.focus();
  }
  if (title) return;
  ui['stage-name'].textContent = `STAGE ${String(game.level + 1).padStart(2, '0')} · ${game.stage.name.toUpperCase()}`;
  ui.score.textContent = displayNumber.format(game.score);
  ui.progress.textContent = `${game.sailed} / ${game.boats.length} sailed`;
  ui.fill.style.width = `${game.sailed / game.boats.length * 100}%`;
  ui.tip.hidden = game.moves > 0 || game.level > 0;
  const head = PALETTE[game.queue[0]];
  const open = game.berths.filter(boat => !boat).length;
  const message = head
    ? `Next: ${head.name} · ${open} of ${game.berths.length} berths open`
    : 'All passengers aboard';
  ui.instruction.textContent = message;
  if (noticeVersion !== message) {
    ui.live.textContent = message;
    noticeVersion = message;
  }
}

LEVELS.forEach(({ name }, index) => ui['stage-select'].add(new Option(name, index)));
try { setSound(sdkStorage.getItem(STORAGE_SLOT) === 'muted'); } catch { setSound(false); }
try {
  renderer = new HarborRenderer(ui.harbor, ui.effects);
} catch {
  renderFailed = true;
}
setup(0);

function bind(name, action) {
  ui[name].addEventListener('click', () => {
    audio.unlock();
    sendAction(typeof action === 'function' ? action() : action);
  });
}
bind('play', 'start');
bind('pause', 'pause');
bind('restart', 'restart');
bind('home', 'home');
bind('previous', () => ({ type: 'select_level', level: game.level }));
bind('next', () => ({ type: 'select_level', level: game.level + 2 }));
bind('continue', () => {
  if (game.phase === 'paused') return 'resume';
  if (game.phase === 'gameover') return 'restart';
  return game.level === LEVELS.length - 1 ? 'home' : 'next_level';
});
ui['stage-select'].addEventListener('change', event => setup(Number(event.target.value)));
ui.sound.addEventListener('click', () => {
  setSound(!audio.muted);
  audio.unlock();
  try { sdkStorage.setItem(STORAGE_SLOT, audio.muted ? 'muted' : 'on'); } catch {}
});

ui.harbor.addEventListener('pointerdown', event => {
  if (game.phase !== 'playing' || event.button !== 0) return;
  audio.unlock();
  const id = renderer?.pick(event);
  if (id !== undefined) sendAction({ type: 'tap', id });
});

window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === 'Tab' && !ui.overlay.hidden) {
    const buttons = [ui.continue, ui.restart, ui.home].filter(button => !button.hidden);
    const index = buttons.indexOf(document.activeElement);
    buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
    event.preventDefault();
  } else if (event.key === 'Escape') {
    sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  } else if (game.phase === 'playing' && /^[1-5]$/.test(event.key)) {
    audio.unlock();
    sendAction({ type: 'launch', lane: Number(event.key) - 1 });
  }
});

let last = 0;
function frame(now) {
  const dt = last ? Math.min((now - last) / 1000, .05) : 0;
  last = now;
  game.step(dt);
  for (const event of game.drainEvents()) {
    renderer?.event(event);
    audio.play(event.type, event.boat, event.seat);
    if (event.type === 'reject') {
      ui.notice.textContent = event.reason;
      noticeUntil = now + 1200;
    }
  }
  ui.notice.hidden = !renderFailed && now >= noticeUntil;
  if (renderFailed) ui.notice.textContent = '3D is unavailable. Use keys 1–5 to launch boats.';
  if (game.phase !== 'title') refresh();
  renderer?.draw(game, dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('river-pals-sail');
