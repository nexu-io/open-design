import { bootstrapGameSdk } from './sdk.js';
import { STAGES, TABLE, clamp } from './config.js';
import { PoolGame, traceAim } from './game.js';
import { PoolAudio } from './audio.js';
import { Renderer } from './renderer.js';

const byId = id => document.getElementById(id);
const ui = Object.fromEntries([
  'game', 'canvas', 'table-frame', 'title', 'stage-count', 'stage-name', 'duel', 'solo', 'mode-note',
  'play', 'previous', 'next', 'hud', 'score-one', 'score-two', 'label-one', 'label-two',
  'player-one', 'player-two', 'round-count', 'round-name', 'prompt', 'power',
  'pause', 'sound', 'overlay', 'status-kicker', 'status-title', 'status-detail', 'continue', 'back'
].map(id => [id, byId(id)]));
const game = new PoolGame();
const audio = new PoolAudio();
const renderer = new Renderer(ui.canvas, ui['table-frame']);
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let gesture = null;
let lastPhase;
let lastFocus;
let lastPrompt = '';
let notice = '';
let noticeUntil = 0;

function reset(index, mode = game.mode, phase = 'playing') {
  gesture = null;
  notice = '';
  renderer.clearEffects();
  game.reset(index, mode, phase);
  syncUI();
  return true;
}

function setStage(index) {
  if (!Number.isInteger(index)) return false;
  return reset((index % STAGES.length + STAGES.length) % STAGES.length, game.mode, 'title');
}

function sendAction(action) {
  const input = typeof action === 'string' ? { type: action } : action;
  const type = input?.type ?? input?.action;
  switch (type) {
    case 'start': {
      const index = Number.isInteger(input.level) ? clamp(input.level - 1, 0, STAGES.length - 1) : game.index;
      const mode = ['solo', 'duel'].includes(input.mode) ? input.mode : game.mode;
      audio.unlock();
      return reset(index, mode);
    }
    case 'restart':
      audio.unlock();
      return reset(game.index);
    case 'next_level':
      audio.unlock();
      return reset((game.index + 1) % STAGES.length);
    case 'select_stage':
      return game.phase === 'title' && setStage(input.level - 1);
    case 'select_mode':
      return game.phase === 'title' && ['solo', 'duel'].includes(input.mode) && reset(game.index, input.mode, 'title');
    case 'menu':
      return setStage(game.index);
    case 'pause':
      if (game.phase !== 'playing') return false;
      gesture = null;
      game.phase = 'paused';
      syncUI();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      audio.unlock();
      game.phase = 'playing';
      syncUI();
      return true;
    case 'aim':
      return game.aim(input.angle, input.power);
    case 'shoot':
      if (!game.canShoot) return false;
      audio.unlock();
      return game.shoot(input.angle, input.power);
    default:
      return false;
  }
}

function getState() {
  const phase = phases[game.phase];
  return {
    selfId: 'player-1',
    players: { 'player-1': { connected: true, x: game.cue.pocketed ? 0 : game.cue.x, z: game.cue.pocketed ? 0 : game.cue.y } },
    phase,
    result: phase === 'win' || phase === 'loss' ? phase : null
  };
}

function getStats() {
  return {
    score: game.scores[0], player2Score: game.scores[1], level: game.index + 1, tick: game.tick,
    shots: game.shots, shotsLeft: game.shotsLeft, scratches: game.scratches, pocketed: game.pocketed,
    remaining: game.remaining, turn: game.turn + 1, power: game.power
  };
}

function runSelfTests() {
  const settle = test => {
    for (let i = 0; i < 600 && test.shot; i++) test.update(1 / 60);
    if (test.shot) throw new Error('Shot did not settle');
  };
  const fresh = (mode = 'duel', stage = 0) => {
    const test = new PoolGame();
    test.reset(stage, mode);
    return test;
  };
  const assert = (condition, detail) => {
    if (!condition) throw new Error(detail);
    return detail;
  };
  const checks = {
    'Valid stage layouts'() {
      const valid = STAGES.every((stage, index) => {
        const test = fresh('solo', index);
        return test.balls.every((ball, i) =>
          ball.x >= TABLE.left + TABLE.radius && ball.x <= TABLE.right - TABLE.radius &&
          ball.y >= TABLE.top + TABLE.radius && ball.y <= TABLE.bottom - TABLE.radius &&
          test.balls.slice(i + 1).every(other => Math.hypot(other.x - ball.x, other.y - ball.y) >= TABLE.radius * 2));
      });
      return assert(valid && STAGES.length === 10, 'Ten distinct playable layouts have no overlapping balls');
    },
    'Live tick and pause'() {
      const test = fresh();
      test.update(1 / 60);
      test.phase = 'paused';
      test.update(1 / 60);
      const snapshot = getStats().tick;
      return assert(test.tick === 1 && snapshot === getStats().tick, 'Only a playing update advances the tick');
    },
    'Aim, collision and pocket'() {
      const test = fresh();
      const target = traceAim(test).target;
      test.shoot();
      settle(test);
      return assert(target?.number === 1 && target.pocketed && test.scores[0] === 1 && test.turn === 0,
        'The opening shot pots ball one, scores a point and keeps the turn');
    },
    'Miss passes the turn'() {
      const test = fresh();
      test.shoot(Math.PI, .06);
      settle(test);
      return assert(test.turn === 1 && test.scores[0] === 0, 'A miss hands the cue to Player 2');
    },
    'Scratch and respot'() {
      const test = fresh('duel', 1);
      test.balls[1].pocketed = true;
      test.scores[0] = 1;
      test.shoot(Math.atan2(55 - test.cue.y, 480 - test.cue.x), .18);
      settle(test);
      return assert(test.scratches === 1 && !test.cue.pocketed && test.turn === 1 && test.scores[0] === 0,
        'A cue-ball scratch costs a point, passes the turn and respots the cue ball');
    },
    'Clear and shot limit'() {
      const test = fresh('solo');
      test.balls.slice(2).forEach(ball => { ball.pocketed = true; });
      test.shoot();
      settle(test);
      const other = fresh('solo');
      other.shots = other.stage.shots - 1;
      other.shoot(Math.PI, .06);
      settle(other);
      return assert(test.phase === 'victory' && other.phase === 'gameover', 'Clearing the table wins and exhausting shots loses');
    },
    'Duel tiebreak'() {
      const test = fresh();
      test.scores = [0, 1];
      test.balls.slice(2).forEach(ball => { ball.pocketed = true; });
      test.shoot();
      settle(test);
      return assert(test.phase === 'playing' && test.suddenDeath && test.remaining === 1 && test.turn === 1,
        'A tied rack respots one ball and passes the opening shot');
    }
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try { return [name, { pass: true, detail: check() }]; }
    catch (error) { return [name, { pass: false, detail: error.message }]; }
  }));
}

window.__omGame = { getState, getStats, sendAction, runSelfTests };

function putText(node, value) {
  if (node.textContent !== String(value)) node.textContent = value;
}

function syncUI() {
  const phaseChanged = lastPhase !== game.phase;
  const title = game.phase === 'title', playing = game.phase === 'playing';
  const modal = !title && !playing;
  const solo = game.mode === 'solo';
  if (phaseChanged) {
    ui.game.dataset.phase = game.phase;
    ui.title.hidden = !title;
    ui.hud.hidden = title;
    ui.pause.hidden = !playing;
    ui.prompt.hidden = !playing;
    ui.power.hidden = !playing;
    ui.overlay.hidden = !modal;
    ui.sound.closest('.utility').inert = modal;
    renderer.layout();
    if (modal) {
      lastFocus = document.activeElement;
      ui['continue'].focus({ preventScroll: true });
    } else if (lastPhase && lastPhase !== 'title') {
      const target = title ? ui.play : lastFocus === ui.pause ? ui.pause : ui.canvas;
      target.focus({ preventScroll: true });
    } else if (playing) {
      ui.canvas.focus({ preventScroll: true });
    }
    lastPhase = game.phase;
  }
  if (title) {
    putText(ui['stage-count'], `Stage ${String(game.index + 1).padStart(2, '0')} / ${STAGES.length}`);
    putText(ui['stage-name'], game.stage.name);
    putText(ui['mode-note'], solo ? `Clear the table in ${game.stage.shots} shots` : 'Local play · Share one screen');
    ui.solo.setAttribute('aria-pressed', solo);
    ui.duel.setAttribute('aria-pressed', !solo);
    return;
  }
  putText(ui['label-one'], solo ? 'Potted' : 'Player 1');
  putText(ui['label-two'], solo ? 'Shots left' : 'Player 2');
  putText(ui['round-count'], game.suddenDeath ? 'Tiebreak' : `Stage ${game.index + 1} / ${STAGES.length}`);
  putText(ui['round-name'], game.stage.name);
  putText(ui['score-one'], game.scores[0]);
  putText(ui['score-two'], solo ? game.shotsLeft : game.scores[1]);
  ui['player-one'].classList.toggle('active', solo || game.turn === 0);
  ui['player-two'].classList.toggle('active', !solo && game.turn === 1);
  if (playing) {
    const turn = solo ? '' : `Player ${game.turn + 1} · `;
    const prompt = notice && performance.now() < noticeUntil ? notice :
      game.shot ? `${turn}Balls in motion` : `${turn}Tap to shoot · Pull back for power`;
    if (prompt !== lastPrompt) { putText(ui.prompt, prompt); lastPrompt = prompt; }
    const power = `${Math.round(game.power * 100)}%`;
    if (ui.power.style.getPropertyValue('--power') !== power) ui.power.style.setProperty('--power', power);
  }
  if (modal && phaseChanged) {
    const paused = game.phase === 'paused', won = game.phase === 'victory';
    putText(ui['status-kicker'], paused ? game.stage.name : won ? 'Rack complete' : 'Out of shots');
    putText(ui['status-title'], paused ? 'Paused' : won ? (solo ? 'Table cleared' : `Player ${game.winner + 1} wins`) : 'Try the rack again');
    putText(ui['status-detail'], paused ? 'Resume when you’re ready to shoot.' : solo ?
      `${game.scores[0]} of ${game.stage.balls.length} balls potted.` : `Final score · ${game.scores[0]}–${game.scores[1]}`);
    putText(ui.continue, paused ? 'Resume' : won && game.index < STAGES.length - 1 ? 'Next stage' : 'Play again');
  }
}

function insideTable({ x, y }) {
  return x >= TABLE.left - 22 && x <= TABLE.right + 22 && y >= TABLE.top - 22 && y <= TABLE.bottom + 22;
}

function aimAt(point) {
  const dx = point.x - game.cue.x, dy = point.y - game.cue.y;
  if (Math.hypot(dx, dy) > 4) game.aim(Math.atan2(dy, dx));
}

ui.canvas.tabIndex = -1;
ui.canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || gesture || !game.canShoot) return;
  const point = renderer.point(event.clientX, event.clientY);
  if (!insideTable(point)) return;
  gesture = { id: event.pointerId, ...point, dragged: false };
  ui.canvas.setPointerCapture(event.pointerId);
  audio.unlock();
  aimAt(point);
});
function move(event) {
  const point = renderer.point(event.clientX, event.clientY);
  if (!gesture) {
    if (event.pointerType === 'mouse' && insideTable(point)) aimAt(point);
    return;
  }
  if (gesture.id !== event.pointerId) return;
  const dx = gesture.x - point.x, dy = gesture.y - point.y;
  const distance = Math.hypot(dx, dy);
  if (distance * renderer.scale >= 7) gesture.dragged = true;
  if (gesture.dragged && distance > 1) game.aim(Math.atan2(dy, dx), clamp(distance / 155, .14, 1));
}
ui.canvas.addEventListener('pointermove', move);
ui.canvas.addEventListener('pointerup', event => {
  if (gesture?.id !== event.pointerId) return;
  move(event);
  gesture = null;
  sendAction('shoot');
});
for (const name of ['pointercancel', 'lostpointercapture']) {
  ui.canvas.addEventListener(name, event => {
    if (gesture?.id === event.pointerId) gesture = null;
  });
}

ui.play.onclick = () => sendAction('start');
ui.previous.onclick = () => setStage(game.index - 1);
ui.next.onclick = () => setStage(game.index + 1);
ui.duel.onclick = () => sendAction({ type: 'select_mode', mode: 'duel' });
ui.solo.onclick = () => sendAction({ type: 'select_mode', mode: 'solo' });
ui.pause.onclick = () => sendAction('pause');
ui.back.onclick = () => sendAction('menu');
ui.continue.onclick = () => sendAction(game.phase === 'paused' ? 'resume' :
  game.phase === 'victory' && game.index < STAGES.length - 1 ? 'next_level' : 'restart');
ui.sound.onclick = () => {
  audio.setEnabled(!audio.enabled);
  ui.sound.setAttribute('aria-pressed', audio.enabled);
  ui.sound.setAttribute('aria-label', audio.enabled ? 'Sound on' : 'Sound off');
};
window.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  if (!ui.overlay.hidden && event.key === 'Tab') {
    event.preventDefault();
    (document.activeElement === ui.continue ? ui.back : ui.continue).focus();
  } else if (event.code === 'Escape' || event.code === 'KeyP') {
    if (!event.repeat) sendAction(game.phase === 'paused' ? 'resume' : 'pause');
  } else if (game.canShoot && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.code)) {
    event.preventDefault();
    if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
      game.aim(game.angle + (event.code === 'ArrowLeft' ? -.035 : .035));
    } else {
      game.aim(game.angle, game.power + (event.code === 'ArrowUp' ? .045 : -.045));
    }
  } else if (!event.repeat && !(event.target instanceof HTMLButtonElement) && event.code === 'Space') {
    event.preventDefault();
    sendAction(game.phase === 'title' ? 'start' : 'shoot');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});
new ResizeObserver(() => renderer.resize()).observe(ui.canvas);
renderer.resize();
syncUI();

let previous = null, time = 0;
function frame(now) {
  const dt = previous === null ? 0 : clamp((now - previous) / 1000, 0, .05);
  previous = now;
  if (game.phase === 'playing') game.update(dt);
  if (game.phase !== 'paused') time += dt;
  for (const event of game.events.splice(0)) {
    renderer.effect(event);
    audio.play(event);
    if (event.type === 'scratch') {
      notice = game.mode === 'solo' ? 'Scratch · Costs an extra shot' : 'Scratch · One-point penalty';
      noticeUntil = now + 1700;
    } else if (event.type === 'tiebreak') {
      notice = 'Tiebreak · Pot the last ball to win';
      noticeUntil = now + 2600;
    }
  }
  syncUI();
  renderer.draw(game, game.phase === 'paused' ? 0 : dt, time);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('pool-2pg');
