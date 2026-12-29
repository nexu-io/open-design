import { bootstrapGameSdk } from './sdk.js';
import { STAGES, PIECES } from './config.js';
import { Game, collectable, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { KittyAudio } from './audio.js';

const game = new Game();
const sound = new KittyAudio();
const dom = Object.fromEntries([...document.querySelectorAll('[id]')].map((node) => [node.id, node]));
const overlayPhases = new Set(['paused', 'victory', 'gameover']);
const phaseName = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
const format = new Intl.NumberFormat();
let selected = 0;
let focused = null;
let renderer;
let lastPhase;
let noticeTimer;
let visibilityPaused = false;

window.__omGame = {
  getState() {
    const phase = phaseName[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: 0, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

function clearNotice() {
  clearTimeout(noticeTimer);
  dom['board-note'].textContent = 'Pick the top pieces first.';
}

function showNotice(text) {
  clearTimeout(noticeTimer);
  dom['board-note'].textContent = text;
  dom.announcement.textContent = text;
  noticeTimer = setTimeout(clearNotice, 1450);
}

function updateMenu() {
  dom['stage-number'].textContent = `Stage ${String(selected + 1).padStart(2, '0')} / ${STAGES.length}`;
  dom['stage-name'].textContent = STAGES[selected].name;
  dom.previous.disabled = selected === 0;
  dom.following.disabled = selected === STAGES.length - 1;
}

function updateDock() {
  const n = game.stage.capacity;
  if (dom.dock.children.length !== n) {
    dom.dock.replaceChildren(...Array.from({ length: n }, () => document.createElement('li')));
    dom.dock.style.setProperty('--capacity', n);
  }
  [...dom.dock.children].forEach((slot, i) => {
    const piece = game.dock[i];
    if (slot.dataset.type === (piece?.type ?? '')) return;
    slot.dataset.type = piece?.type ?? '';
    slot.replaceChildren();
    if (piece && renderer) {
      const image = new Image();
      image.alt = PIECES[piece.type].name;
      image.src = renderer.icons[piece.type];
      slot.append(image);
    } else if (piece) {
      slot.textContent = PIECES[piece.type].name;
    } else {
      slot.setAttribute('aria-label', 'Empty slot');
    }
    if (piece) slot.removeAttribute('aria-label');
  });
  dom['dock-count'].textContent = `${game.dock.length}/${n}`;
  dom.dock.classList.toggle('danger', game.dock.length >= n - 1);
  dom['undo-pick'].disabled = !(game.undoLeft && game.lastPick && game.dock.includes(game.lastPick)) ||
    game.phase !== 'playing';
}

function updateCombo() {
  const streak = game.stats().streak;
  const text = streak > 1 ? `Combo ×${streak}` : '';
  if (text !== dom.combo.textContent) dom.combo.textContent = text;
}

function sync() {
  const phase = game.phase;
  const changed = phase !== lastPhase;
  const modal = overlayPhases.has(phase);
  dom.game.dataset.phase = phase;
  dom['title-screen'].hidden = phase !== 'title';
  dom.hud.hidden = phase === 'title';
  dom['pause-game'].hidden = phase === 'title';
  dom['pause-game'].disabled = modal;
  dom.overlay.hidden = !modal;
  for (const section of [dom.scene, dom.hud, document.querySelector('.toolbar')]) section.inert = modal;
  dom.scene.tabIndex = phase === 'playing' ? 0 : -1;
  if (phase === 'title') updateMenu();

  dom['hud-level'].textContent = `Stage ${String(game.level + 1).padStart(2, '0')}`;
  dom['hud-name'].textContent = game.stage.name;
  dom.score.textContent = format.format(game.score);
  const count = game.stage.groups.length;
  dom.progress.setAttribute('aria-valuemax', count);
  dom.progress.setAttribute('aria-valuenow', game.matches);
  dom.progress.firstElementChild.style.width = `${100 * game.matches / count}%`;
  dom.objective.textContent = `${game.matches} / ${count} triplets`;
  updateDock();
  updateCombo();
  renderer?.sync();
  renderer?.focus(phase === 'playing' ? focused : null);

  if (modal && changed) {
    const last = game.level === STAGES.length - 1;
    const labels = {
      paused: ['Taking a break?', 'Your kittens will be right here.', 'Resume'],
      victory: [last ? 'All stages clear!' : 'Stage clear!', `${format.format(game.score)} points · ${count} triplets`,
        last ? 'Choose a stage' : 'Next stage'],
      gameover: ['Tray full!', 'Make a triplet before the tray fills up.', 'Try again'],
    };
    const [title, copy, action] = labels[phase];
    dom['dialog-title'].textContent = title;
    dom['dialog-copy'].textContent = copy;
    dom['continue-game'].textContent = action;
    dom['restart-game'].hidden = phase !== 'paused';
    dom['stage-menu'].hidden = phase === 'victory' && last;
    dom['continue-game'].focus({ preventScroll: true });
  }
  lastPhase = phase;
}

function load(level, phase = 'playing') {
  game.load(level, phase);
  selected = game.level;
  focused = null;
  visibilityPaused = false;
  clearNotice();
  dom.announcement.textContent = '';
  dom.effects.replaceChildren();
  renderer?.load(game);
  sync();
}

function popup(x, y, text) {
  const note = document.createElement('div');
  note.className = 'popup';
  note.style.left = `${Math.max(73, Math.min(dom.game.clientWidth - 73, x))}px`;
  note.style.top = `${y}px`;
  note.textContent = text;
  dom.effects.append(note);
  note.addEventListener('animationend', () => note.remove(), { once: true });
}

function giveFeedback(event) {
  if (!event) return false;
  const { kind, piece } = event;
  const slot = dom.dock.children[event.slot]?.getBoundingClientRect();
  const bounds = dom.game.getBoundingClientRect();
  const target = slot && renderer?.world(slot.left - bounds.left + slot.width / 2,
    slot.top - bounds.top + slot.height / 2, 3);
  const at = renderer?.feedback(event, target);
  if (kind === 'blocked') {
    sound.play('blocked');
    showNotice('Collect the piece on top first.');
    return false;
  }

  if (kind === 'match') {
    sound.play('match', event.streak);
    const tray = dom.dock.closest('.dock-panel');
    tray.classList.remove('is-matching');
    void tray.offsetWidth;
    tray.classList.add('is-matching');
    if (at) popup(at.x, at.y, `+${event.points}${event.streak > 1 ? `  ×${event.streak}` : ''}`);
    dom.announcement.textContent = `${PIECES[piece.type].name} triplet. ${game.matches} of ${game.stage.groups.length}.`;
  } else {
    sound.play(kind, event.slot);
    dom.announcement.textContent = kind === 'undo' ? 'Piece returned.' : `${PIECES[piece.type].name} collected.`;
  }

  if (piece.id === focused) focused = null;
  sync();
  if (game.phase === 'gameover') sound.play('gameover');
  if (game.phase === 'victory') sound.play('victory');
  return true;
}

function sendAction(action) {
  const command = typeof action === 'string' ? action : action?.type ?? action?.action;
  switch (command) {
    case 'start': {
      const requested = typeof action === 'object' && Number.isInteger(action.level) ? action.level - 1 : selected;
      load(requested);
      sound.play('start');
      return true;
    }
    case 'restart':
      load(game.level);
      sound.play('start');
      return true;
    case 'pause':
      if (game.phase !== 'playing') return false;
      game.phase = 'paused';
      sync();
      return true;
    case 'resume':
      if (game.phase !== 'paused') return false;
      game.phase = 'playing';
      visibilityPaused = false;
      sync();
      return true;
    case 'next_level':
      if (game.phase !== 'victory' || game.level === STAGES.length - 1) return false;
      load(game.level + 1);
      sound.play('start');
      return true;
    case 'pick':
    case 'tap': {
      const id = action.id ?? action.pieceId;
      if (Number.isInteger(id)) return giveFeedback(game.pick(id));
      if (Number.isFinite(action.x) && Number.isFinite(action.y) && game.phase === 'playing') {
        const piece = renderer?.hit(action.x, action.y);
        return piece ? giveFeedback(game.pick(piece.id)) : false;
      }
      return false;
    }
    case 'undo':
      return giveFeedback(game.undo());
    default:
      return false;
  }
}

function click(id, callback) {
  dom[id].addEventListener('click', () => {
    sound.unlock();
    callback();
  });
}

click('play-game', () => {
  sendAction('start');
  dom.scene.focus();
});
click('pause-game', () => sendAction('pause'));
click('undo-pick', () => sendAction('undo'));
click('restart-game', () => {
  sendAction('restart');
  dom.scene.focus();
});
click('stage-menu', () => {
  load(game.level, 'title');
  dom['play-game'].focus();
});
click('sound', () => {
  sound.setMuted(!sound.muted);
  sound.unlock();
  dom.sound.setAttribute('aria-pressed', String(sound.muted));
  dom.sound.setAttribute('aria-label', sound.muted ? 'Unmute sound' : 'Mute sound');
});
click('previous', () => {
  selected = Math.max(0, selected - 1);
  updateMenu();
});
click('following', () => {
  selected = Math.min(STAGES.length - 1, selected + 1);
  updateMenu();
});
click('continue-game', () => {
  if (game.phase === 'paused') sendAction('resume');
  else if (game.phase === 'gameover') sendAction('restart');
  else if (!sendAction('next_level')) {
    load(game.level, 'title');
    dom['play-game'].focus();
    return;
  }
  dom.scene.focus();
});

dom.scene.addEventListener('pointerup', (event) => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  focused = null;
  renderer?.focus(null);
  sound.unlock();
  sendAction({ type: 'tap', x: event.clientX, y: event.clientY });
});
dom.scene.addEventListener('pointermove', (event) => {
  if (event.pointerType !== 'mouse' || game.phase !== 'playing') return;
  const piece = renderer?.hit(event.clientX, event.clientY);
  dom.scene.style.cursor = piece ? 'pointer' : 'default';
});
dom.scene.addEventListener('keydown', (event) => {
  if (game.phase !== 'playing') return;
  const available = game.pieces.filter((piece) => collectable(piece, game.pieces))
    .sort((a, b) => a.row - b.row || a.col - b.col);
  const index = available.findIndex((piece) => piece.id === focused);
  const direction = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
  if (direction && available.length) {
    event.preventDefault();
    const target = index < 0 ? 0 : (index + direction + available.length) % available.length;
    focused = available[target].id;
    renderer?.focus(focused);
    dom.announcement.textContent = `${PIECES[available[target].type].name}, row ${available[target].row + 1}.`;
  } else if ((event.key === 'Enter' || event.key === ' ') && index >= 0) {
    event.preventDefault();
    sound.unlock();
    sendAction({ type: 'pick', id: focused });
  }
});
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') {
      sendAction('resume');
      dom.scene.focus();
    }
  }
  if (event.key === 'Tab' && overlayPhases.has(game.phase)) {
    const buttons = [...dom.overlay.querySelectorAll('button:not([hidden])')];
    const first = buttons[0];
    const last = buttons.at(-1);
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
  if (document.hidden && game.phase === 'playing') visibilityPaused = sendAction('pause');
  else if (!document.hidden && visibilityPaused) {
    sendAction('resume');
    dom.scene.focus();
  }
});

try {
  renderer = new Renderer(dom.scene);
  renderer.load(game);
  new ResizeObserver(() => {
    renderer.resize();
    renderer.focus(focused);
  }).observe(dom.game);
} catch (error) {
  console.error('Kitty Match 3D could not initialize WebGL.', error);
  dom['render-error'].hidden = false;
  dom['play-game'].disabled = true;
}

sync();
let previousTime;
function frame(time) {
  const dt = Math.max(0, Math.min(.05, (time - (previousTime ?? time)) / 1000));
  previousTime = time;
  game.step(dt);
  updateCombo();
  renderer?.frame(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('kitty-match-3d');
