import { bootstrapGameSdk } from './sdk.js';
import { LEVELS, MAT, RULES, VIEW } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { PaperAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const frame = byId('frame');
const stage = byId('stage');
const canvas = byId('art');
const title = byId('title-screen');
const play = byId('play-screen');
const overlay = byId('overlay');
const select = byId('stage-select');
const nextButton = byId('continue');
const sound = byId('sound');
const game = new Game();
const stateNames = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let activePointer = null;
let shownPhase;

window.__omGame = {
  getState() {
    const phase = stateNames[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return { score: game.score, level: game.index + 1, attempts: game.attempts, match: game.match, combo: game.combo, tick: game.tick };
  },
  sendAction,
  runSelfTests,
};

const view = new Renderer(canvas);
const audio = new PaperAudio();

select.replaceChildren(...LEVELS.map((level, i) => new Option(level.name, i)));
paintHUD();

function paintHUD() {
  const { phase, index, level } = game;
  const phaseChanged = shownPhase !== phase;
  const fromOverlay = !overlay.hidden;
  const showOverlay = ['paused', 'victory', 'gameover'].includes(phase);
  const stageNumber = String(index + 1).padStart(2, '0');
  shownPhase = phase;
  stage.dataset.phase = phase;
  title.hidden = phase !== 'title';
  play.hidden = phase === 'title';
  play.inert = showOverlay;
  overlay.hidden = !showOverlay;

  select.value = index;
  byId('edition').textContent = `STAGE ${stageNumber} / ${LEVELS.length}`;
  byId('previous').disabled = index === 0;
  byId('following').disabled = index === LEVELS.length - 1;
  byId('chapter-label').textContent = `STAGE ${stageNumber}  /  ${level.tier.toUpperCase()}`;
  byId('chapter-name').textContent = level.name;
  byId('score').textContent = game.score.toLocaleString();
  byId('cuts').textContent = game.attempts;
  byId('goal').textContent = `${level.goal}%`;
  const feedback = game.feedback || 'Ready to cut';
  if (byId('feedback').textContent !== feedback) byId('feedback').textContent = feedback;
  byId('instruction').textContent = game.match
    ? `${game.match}% match · ${level.goal}% goal`
    : level.guide ? 'Trace the dashed line from edge to edge.' : 'Use the target preview to line up your cut.';
  if (showOverlay) {
    const finished = index === LEVELS.length - 1;
    const copy = {
      paused: ['TAKE YOUR TIME', 'Paused', 'Your sheet is right where you left it.', 'Resume'],
      victory: [
        finished ? 'FINAL STAGE' : 'TARGET MATCHED',
        finished ? 'Masterwork!' : game.feedback,
        `${game.match}% match · +${game.award} points`,
        finished ? 'Play again' : 'Next stage',
      ],
      gameover: ['CUTS USED', 'Fresh sheet?', `Your last match was ${game.match}%. This shape needs ${level.goal}%.`, 'Try again'],
    }[phase];
    ['overlay-kicker', 'overlay-title', 'overlay-note', 'continue'].forEach((id, i) => {
      byId(id).textContent = copy[i];
    });
    if (phaseChanged) nextButton.focus({ preventScroll: true });
  } else if (phaseChanged && fromOverlay) {
    byId(phase === 'title' ? 'play' : 'pause').focus({ preventScroll: true });
  }
}

function pointFrom(action) {
  const source = action.point ?? action;
  if (!Number.isFinite(source.x) || !Number.isFinite(source.y)) return null;
  return { x: source.x, y: source.y };
}

function applyCut(a, b) {
  const accepted = game.submit(a, b);
  if (accepted) {
    view.burst(game);
    audio.cut(game.award > 0, game.match >= RULES.precision);
  }
  return accepted;
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  let accepted;
  switch (type) {
    case 'start':
    case 'restart':
      accepted = game.start(type === 'start' ? action?.levelIndex : undefined);
      break;
    case 'next_level':
      accepted = game.next();
      break;
    case 'select_stage':
      accepted = game.select(action.index);
      break;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.drag = null;
      game.phase = 'paused';
      accepted = true;
      break;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      accepted = true;
      break;
    case 'title':
      game.load(game.index);
      game.phase = 'title';
      accepted = true;
      break;
    case 'drag_start': {
      const p = pointFrom(action);
      if (!game.canCut || !p) return false;
      game.drag = { a: p, b: p };
      return true;
    }
    case 'drag_move': {
      const p = pointFrom(action);
      if (!game.drag || !p) return false;
      game.drag.b = p;
      return true;
    }
    case 'drag_end':
      if (!game.drag) return false;
      accepted = applyCut(game.drag.a, typeof action === 'string' ? game.drag.b : pointFrom(action) ?? game.drag.b);
      break;
    case 'drag_cancel':
      game.drag = null;
      return true;
    case 'cut':
    case 'slice':
      accepted = applyCut(action.from, action.to);
      break;
    default:
      return false;
  }
  paintHUD();
  return accepted;
}

function fit() {
  const zoom = Math.min(innerWidth / VIEW.width, innerHeight / VIEW.height, 1.22);
  frame.style.width = `${VIEW.width * zoom}px`;
  frame.style.height = `${VIEW.height * zoom}px`;
  stage.style.transform = `scale(${zoom})`;
  view.resize(Math.min(3, Math.max(1, devicePixelRatio * zoom)));
}

function paperPoint(event) {
  const bounds = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - bounds.left) * VIEW.width / bounds.width - MAT.paperX,
    y: (event.clientY - bounds.top) * VIEW.height / bounds.height - MAT.paperY,
  };
}

canvas.addEventListener('pointerdown', (event) => {
  if (activePointer !== null || event.button !== 0 || !game.canCut) return;
  const point = paperPoint(event);
  if (!sendAction({ type: 'drag_start', point })) return;
  audio.unlock();
  activePointer = event.pointerId;
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener('pointermove', (event) => {
  if (activePointer === event.pointerId) sendAction({ type: 'drag_move', point: paperPoint(event) });
});
canvas.addEventListener('pointerup', (event) => {
  if (activePointer !== event.pointerId) return;
  activePointer = null;
  sendAction({ type: 'drag_end', point: paperPoint(event) });
});
for (const type of ['lostpointercapture', 'pointercancel']) {
  canvas.addEventListener(type, (event) => {
    if (activePointer !== event.pointerId) return;
    activePointer = null;
    sendAction('drag_cancel');
  });
}

byId('previous').onclick = () => sendAction({ type: 'select_stage', index: game.index - 1 });
byId('following').onclick = () => sendAction({ type: 'select_stage', index: game.index + 1 });
select.onchange = () => sendAction({ type: 'select_stage', index: Number(select.value) });
byId('play').onclick = () => {
  audio.unlock();
  sendAction('start');
  byId('pause').focus({ preventScroll: true, focusVisible: false });
};
byId('pause').onclick = () => sendAction('pause');
byId('reset').onclick = () => sendAction('restart');
byId('stage-menu').onclick = () => sendAction('title');
nextButton.onclick = () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'victory' && game.index + 1 < LEVELS.length) sendAction('next_level');
  else if (game.phase === 'victory') sendAction({ type: 'start', levelIndex: 0 });
  else sendAction('restart');
};
sound.onclick = () => {
  audio.enabled = !audio.enabled;
  if (audio.enabled) audio.unlock();
  sound.setAttribute('aria-pressed', audio.enabled);
  sound.textContent = audio.enabled ? 'Sound on' : 'Sound off';
};
window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.defaultPrevented || event.target === select) return;
  if (game.drag) sendAction('drag_cancel');
  else if (game.phase === 'playing') sendAction('pause');
  else if (game.phase === 'paused') sendAction('resume');
});

let last = 0;
function loop(now) {
  const dt = last ? Math.min((now - last) / 1000, RULES.maxDelta) : 0;
  last = now;
  game.step(dt);
  if (game.phase !== shownPhase) paintHUD();
  view.draw(game, now / 1000);
  requestAnimationFrame(loop);
}

window.addEventListener('resize', fit);
fit();
view.draw(game, 0);
requestAnimationFrame(loop);
bootstrapGameSdk('paper-cut-master');
