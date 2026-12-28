import { bootstrapGameSdk } from './sdk.js';
import { formatStage, REALMS, RELICS, RULES, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { TempleAudio } from './audio.js';

const byId = (id) => document.getElementById(id);
const canvas = byId('scene');
const renderer = new Renderer(canvas);
const audio = new TempleAudio();
const game = new Game((event, value, combo) => {
  renderer.effect(event, value, combo);
  audio.play(event, combo);
});

const title = byId('title-screen');
const play = byId('play-screen');
const utility = document.querySelector('.utility');
const overlay = byId('overlay');
const overlayAction = byId('overlay-action');
const stageSelect = byId('stage-select');
const pause = byId('pause');
const battle = byId('battle');
const forge = byId('forge');
const breakthrough = byId('breakthrough');

const textNodes = new Map();
function write(id, value) {
  if (!textNodes.has(id)) textNodes.set(id, byId(id));
  const node = textNodes.get(id);
  const string = String(value);
  if (node.textContent !== string) node.textContent = string;
}

function meter(id, value, max) {
  const node = byId(id);
  const current = String(value);
  const maximum = String(max);
  if (node.getAttribute('aria-valuenow') === current && node.getAttribute('aria-valuemax') === maximum) return;
  node.setAttribute('aria-valuenow', current);
  node.setAttribute('aria-valuemax', maximum);
  node.firstElementChild.style.transform = `scaleX(${value / max})`;
}

STAGES.forEach((stage, index) => stageSelect.add(new Option(stage.name, index)));

function renderStage() {
  stageSelect.value = game.selected;
  const number = formatStage(game.selected);
  write('trial-number', number);
  write('trial-story', game.stage.story);
  write('chapter-count', `Trial ${number} / ${STAGES.length}`);
  write('chapter-name', game.stage.name);
  write('chapter-story', game.stage.story);
  write('enemy-name', game.stage.enemy);
}

function renderHud() {
  write('health-text', game.health);
  write('enemy-text', game.enemyHealth);
  meter('health-meter', game.health, game.maxHealth);
  meter('enemy-meter', game.enemyHealth, game.stage.hp);

  write('realm', REALMS[game.rank]);
  write('relic', RELICS[game.forge]);
  write('qi', Math.floor(game.qi));
  write('tap-gain', `+${RULES.baseTap + game.rank * 2} Qi per tap`);
  write('forge-cost', game.forge === RELICS.length - 1 ? 'Masterwork' : `${game.forgeCost} Qi`);
  write('realm-cost', game.rank === REALMS.length - 1 ? 'Peak realm' : `${game.realmCost} Qi`);
  if (forge.disabled === game.canForge) forge.disabled = !game.canForge;
  if (breakthrough.disabled === game.canBreakthrough) breakthrough.disabled = !game.canBreakthrough;
  if (battle.disabled !== game.fighting) battle.disabled = game.fighting;
  write('battle', game.fighting ? 'Auto-battle in progress' : 'Begin auto-battle');
}

let previousPhase;
function renderPhase() {
  if (previousPhase === game.phase) return;
  const from = previousPhase;
  previousPhase = game.phase;
  const isTitle = game.phase === 'title';
  const dialog = !isTitle && game.phase !== 'playing';
  title.hidden = !isTitle;
  play.hidden = isTitle;
  pause.hidden = isTitle;
  overlay.hidden = !dialog;
  play.inert = dialog;
  utility.inert = dialog;

  if (!dialog) {
    if (from) {
      const target = isTitle ? title.querySelector('.play') : from === 'paused' ? pause : byId('meditate');
      target.focus({ preventScroll: true });
    }
    return;
  }

  const finalStage = game.selected === STAGES.length - 1;
  const outcomes = {
    paused: ['Rest', 'A moment of stillness', 'Your trial will wait for you.', 'Resume trial', 'resume'],
    victory: [finalStage ? 'Ascension' : 'Trial cleared', finalStage ? 'Immortal at last' : 'Guardian vanquished',
      `+${game.stage.reward} Spirit Qi · ${game.score} total score`, finalStage ? 'Choose a trial' : 'Next trial', finalStage ? 'title' : 'next_level'],
    gameover: ['Trial failed', 'Your spirit falters', 'Gather more Qi and strengthen your relic before trying the guardian again.', 'Retry trial', 'restart'],
  };
  const [label, name, description, button, action] = outcomes[game.phase];
  write('overlay-label', label);
  write('overlay-title', name);
  write('overlay-text', description);
  write('overlay-action', button);
  overlayAction.dataset.action = action;
  const selection = overlay.querySelector('.text-button');
  selection.hidden = action === 'title';
  overlayAction.focus({ preventScroll: true });
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type ?? action?.action;
  const oldStage = game.selected;
  const accepted = type === 'select_stage' ? game.select(Number(action?.level) - 1) : game.action(type);
  if (!accepted) return false;
  if (oldStage !== game.selected) renderStage();
  renderPhase();
  if (game.phase === 'playing') renderHud();
  return true;
}

window.__omGame = {
  getState: () => game.getState(),
  getStats: () => game.getStats(),
  sendAction,
  runSelfTests,
};

document.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  audio.unlock();
  sendAction(button.dataset.action);
});
byId('sound').addEventListener('click', (event) => {
  const muted = audio.toggle();
  event.currentTarget.setAttribute('aria-pressed', String(muted));
  event.currentTarget.setAttribute('aria-label', muted ? 'Unmute sound' : 'Mute sound');
});
stageSelect.addEventListener('change', () => sendAction({ type: 'select_stage', level: Number(stageSelect.value) + 1 }));
for (const [id, offset] of [['previous', -1], ['next', 1]]) {
  byId(id).addEventListener('click', () => {
    sendAction({ type: 'select_stage', level: (game.selected + offset + STAGES.length) % STAGES.length + 1 });
  });
}

canvas.addEventListener('pointerdown', (event) => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  audio.unlock();
  sendAction('meditate');
});

document.addEventListener('keydown', (event) => {
  if (event.code === 'Escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
  }
  if (event.key === 'Tab' && !overlay.hidden) {
    const buttons = [...overlay.querySelectorAll('button:not([hidden])')];
    const index = buttons.indexOf(document.activeElement);
    const next = (index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length;
    event.preventDefault();
    buttons[next].focus();
  }
  if (event.code === 'Space' && !event.repeat && game.phase === 'playing' && !event.target.closest('button, select')) {
    event.preventDefault();
    audio.unlock();
    sendAction('meditate');
  }
});

renderer.resize();
new ResizeObserver(() => renderer.resize()).observe(canvas);
renderStage();
renderPhase();

let lastFrame;
function frame(timestamp) {
  const dt = lastFrame === undefined ? 0 : Math.min(RULES.maxFrame, Math.max(0, (timestamp - lastFrame) / 1000));
  lastFrame = timestamp;
  const wasPlaying = game.phase === 'playing';
  game.update(dt);
  if (wasPlaying) renderHud();
  renderPhase();
  renderer.draw(game, game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('immortal-cultivation-rpg');
