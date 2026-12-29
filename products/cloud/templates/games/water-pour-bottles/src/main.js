import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, MAX_DT, PALETTE } from './config.js';
import { Game, isPure, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { PotionAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const ui = {
  title: byId('title-screen'), play: byId('play-screen'), select: byId('stage-select'),
  curtain: byId('curtain'), controls: byId('bottle-controls'), tip: byId('tip'),
  undo: byId('undo'), stageNumber: byId('stage-number'), stageName: byId('stage-name'),
  moves: byId('moves'), sorted: byId('sorted'), score: byId('score'),
  dialogLabel: byId('dialog-label'), dialogTitle: byId('dialog-title'),
  dialogDetail: byId('dialog-detail'), dialogAction: byId('dialog-action'),
  dialogRestart: byId('dialog-restart')
};
const renderer = new Renderer(byId('scene'), document.querySelector('.frame'));
const audio = new PotionAudio();
const game = new Game();
const phaseNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const number = (index) => String(index + 1).padStart(2, '0');
let buttons = [];
let feedback = '';
let feedbackUntil = 0;
let previousFocus;

window.__omGame = {
  getState() {
    const phase = phaseNames[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null
    };
  },
  getStats() {
    return {
      tick: game.tick, score: game.score, level: game.level + 1, moves: game.moves,
      sorted: game.bottles.filter(isPure).length, combo: game.combo, elapsed: game.elapsed
    };
  },
  sendAction,
  runSelfTests
};

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (type) {
    case 'start':
      return game.start(action.level ?? Number(ui.select.value));
    case 'restart':
      if (game.phase === 'title') return game.start(Number(ui.select.value));
      return game.start(game.level);
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      audio.cancel();
      refresh();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      refresh();
      return true;
    case 'next_level':
      if (game.phase !== 'victory') return false;
      return game.level + 1 < LEVELS.length ? game.start(game.level + 1) : showTitle();
    case 'select':
    case 'tap':
    case 'tap_bottle':
      return game.pick(action.index);
    case 'pour':
      return game.pour(action.from, action.to);
    case 'undo':
      return game.undo();
    default:
      return false;
  }
}

function showTitle() {
  game.phase = 'title';
  game.animation = null;
  audio.cancel();
  renderer.clear();
  refresh();
  byId('play').focus({ preventScroll: true });
  return true;
}

function flash(message) {
  feedback = message;
  feedbackUntil = renderer.time + 1.65;
}

game.emit = (kind, data) => {
  if (kind === 'reset' || kind === 'undo') {
    audio.cancel();
    renderer.clear();
    feedback = '';
  }
  if (kind === 'reset') ui.select.value = String(game.level);
  if (kind === 'reject') {
    renderer.reject(data.index);
    flash(data.reason);
  } else if (kind === 'land') {
    renderer.land(data, game);
    if (data.combo > 1) flash(data.combo + ' in a row!');
    else if (data.completed) flash('A pure flask!');
  } else if (kind === 'select' || kind === 'pour') {
    feedback = '';
  }
  audio.play(kind, data);
  refresh();
};

function positionButtons() {
  const points = renderer.layout(buttons.length);
  for (const [index, button] of buttons.entries()) {
    const { x, y, scale, gap } = points[index];
    const width = Math.min(gap, Math.max(42, 65 * scale));
    Object.assign(button.style, {
      left: (x - renderer.offset - width / 2) + 'px', top: (y - 10) + 'px',
      width: width + 'px', height: (scale * 140 + 16) + 'px'
    });
  }
}

function refreshFlasks(locked) {
  if (buttons.length !== game.bottles.length) {
    buttons = game.bottles.map((_, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'bottle-control';
      button.addEventListener('click', () => {
        audio.unlock();
        sendAction({ type: 'tap', index });
      });
      return button;
    });
    ui.controls.replaceChildren(...buttons);
    positionButtons();
  }
  buttons.forEach((button, index) => {
    const contents = game.bottles[index].map((color) => PALETTE[color].name).reverse();
    const label = contents.length ? contents.join(', ') + ' from top' : 'empty';
    button.setAttribute('aria-label', 'Flask ' + (index + 1) + ', ' + label);
    button.setAttribute('aria-pressed', String(game.selected === index));
    button.setAttribute('aria-disabled', String(locked || Boolean(game.animation)));
  });
}

function updateTip() {
  let tip = 'Choose a flask to lift it.';
  if (feedback) tip = feedback;
  else if (game.animation) tip = 'Pouring…';
  else if (game.selected >= 0) tip = 'Tap a matching or empty flask.';
  if (ui.tip.textContent !== tip) ui.tip.textContent = tip;
}

function refreshDialog() {
  const paused = game.phase === 'paused';
  const won = game.phase === 'victory';
  const final = won && game.level === LEVELS.length - 1;
  const show = paused || won || game.phase === 'gameover';
  const wasOpen = !ui.curtain.hidden;
  if (show && !wasOpen) previousFocus = document.activeElement;
  ui.curtain.hidden = !show;
  ui.play.inert = show;
  if (!show) {
    if (wasOpen && previousFocus instanceof HTMLElement && !ui.play.hidden && document.contains(previousFocus)) {
      previousFocus.focus({ preventScroll: true });
    }
    return;
  }

  ui.dialogLabel.textContent = paused ? 'STAGE ' + number(game.level) : won ? 'STAGE COMPLETE' : 'TRY AGAIN';
  ui.dialogTitle.textContent = paused ? 'Taking a break?' : final ? 'Perfect palette' : won ? 'Pure color!' : 'Out of pours';
  ui.dialogDetail.textContent = paused ? LEVELS[game.level].name
    : won ? game.moves + ' moves · ' + game.score.toLocaleString() + ' points'
    : 'Undo your last move or restart this stage.';
  ui.dialogAction.textContent = paused ? 'Resume' : final ? 'Choose a stage' : won ? 'Next stage' : 'Undo last pour';
  ui.dialogRestart.hidden = won;
  byId('stages').hidden = final;
  if (!wasOpen) ui.dialogAction.focus({ preventScroll: true });
}

function refresh() {
  const title = game.phase === 'title';
  ui.title.hidden = !title;
  ui.play.hidden = title;
  refreshDialog();
  if (title) return;
  const stage = LEVELS[game.level];
  ui.stageName.textContent = stage.name;
  ui.stageNumber.textContent = 'STAGE ' + number(game.level) + ' / ' + LEVELS.length;
  ui.moves.textContent = game.moves;
  ui.score.textContent = game.score.toLocaleString();
  ui.sorted.textContent = game.bottles.filter(isPure).length + ' / ' + stage.bottles.filter(Boolean).length;
  ui.undo.disabled = !game.history.length || Boolean(game.animation);
  refreshFlasks(game.phase !== 'playing');
  updateTip();
}

LEVELS.forEach(({ name }, index) => ui.select.add(new Option(number(index) + ' · ' + name, index)));
for (const [id, type] of [['play', 'start'], ['pause', 'pause'], ['undo', 'undo'],
  ['restart', 'restart'], ['dialog-restart', 'restart']]) {
  byId(id).addEventListener('click', () => {
    audio.unlock();
    sendAction(type);
    if (id === 'play') buttons[0]?.focus({ preventScroll: true });
  });
}
byId('stages').addEventListener('click', showTitle);
ui.dialogAction.addEventListener('click', () => {
  audio.unlock();
  const type = game.phase === 'paused' ? 'resume' : game.phase === 'victory' ? 'next_level' : 'undo';
  sendAction(type);
  if (type === 'next_level' && game.phase === 'playing') buttons[0]?.focus({ preventScroll: true });
});

document.addEventListener('keydown', (event) => {
  if (event.code === 'Escape') {
    if (game.phase === 'playing' && game.selected >= 0) game.pick(game.selected);
    else if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key === 'Tab' && !ui.curtain.hidden) {
    const controls = [...ui.curtain.querySelectorAll('button:not([hidden])')];
    const first = controls[0];
    const last = controls.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.phase === 'playing') sendAction('pause');
});
new ResizeObserver(() => {
  renderer.resize();
  positionButtons();
}).observe(byId('game'));

refresh();
let lastTime;
function frame(time) {
  const dt = lastTime === undefined ? 0 : Math.max(0, Math.min(MAX_DT, (time - lastTime) / 1000));
  lastTime = time;
  game.advance(dt);
  renderer.draw(game, dt);
  if (feedback && renderer.time >= feedbackUntil) {
    feedback = '';
    updateTip();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('water-pour-bottles');
