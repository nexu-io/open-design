import { bootstrapGameSdk } from './sdk.js';
import { RULES, STAGES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { PondAudio } from './audio.js';

const byId = id => document.getElementById(id);
const title = byId('title');
const hud = byId('hud');
const dialog = byId('dialog');
const camp = byId('camp');
const combat = byId('combat');
const stageSelect = byId('stage');
const continueButton = byId('continue');
const buttons = Object.fromEntries([...document.querySelectorAll('button[data-action]')]
  .map(button => [button.dataset.action, button]));
const audio = new PondAudio();
const renderer = new Renderer(byId('arena'));
const game = new Game(event => {
  renderer.event(event, game);
  audio.play(event.type);
});

for (const [index, stage] of STAGES.entries()) {
  stageSelect.add(new Option(String(index + 1).padStart(2, '0') + '   ' + stage.title, String(index)));
}

function label(id, value) {
  const element = byId(id);
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function meter(id, value, max) {
  const element = byId(id);
  if (element.max !== max) element.max = max;
  if (element.value !== value) element.value = value;
}

let lastView = '';
function updateHud() {
  const onTitle = game.phase === 'title';
  const showDialog = !onTitle && game.phase !== 'playing';
  const inCamp = game.round === 'camp';
  title.hidden = !onTitle;
  hud.hidden = onTitle;
  hud.inert = showDialog;
  dialog.hidden = !showDialog;
  camp.hidden = !inCamp;
  combat.hidden = inCamp;

  if (!onTitle) {
    label('round', 'STAGE ' + String(game.level + 1).padStart(2, '0') + ' / ' + STAGES.length);
    label('score', 'SCORE ' + game.score.toLocaleString('en'));
    label('player-hp', game.hp + '/' + game.maxHp);
    label('rival-name', game.stage.name);
    label('rival-hp', game.rivalHp + '/' + game.stage.hp);
    meter('player-meter', game.hp, game.maxHp);
    meter('rival-meter', game.rivalHp, game.stage.hp);
    if (inCamp) {
      label('coins', game.coins + ' coins');
      label('camp-tip', 'Drills add power and charge. Gear adds power and health.');
      label('drills', game.drills + '/' + RULES.drills + ' drills');
      label('gear', game.gear === RULES.gearCap ? 'Max level' : RULES.gearCost + ' coins · Lv ' + game.gear);
      buttons.train.disabled = game.drills === RULES.drills;
      buttons.upgrade.disabled = game.gear === RULES.gearCap || game.coins < RULES.gearCost;
    } else {
      label('cue', game.cue);
      byId('cue').dataset.danger = String(game.clock <= game.windup);
      label('energy-text', game.energy >= RULES.burstCost ? 'Burst ready' : 'Charge ' + game.energy + '%');
      meter('energy', game.energy, 100);
      buttons.guard.disabled = game.guardReset > 0;
      buttons.special.disabled = game.energy < RULES.burstCost;
    }
  }

  const view = game.phase + ':' + game.round;
  if (view === lastView) return;
  const oldView = lastView;
  lastView = view;

  if (showDialog) {
    const last = game.level === STAGES.length - 1;
    const score = game.score.toLocaleString('en');
    const content = {
      paused: ['TAKE A BREATHER', 'Paused', 'Your rival can wait.', 'Resume', 'resume'],
      victory: last
        ? ['GOLDEN POND', 'Pond Champion', 'You won the golden crown with ' + score + ' points.', 'Play Again', 'replay']
        : ['ROUND WON', 'Rival Defeated', game.stage.name + ' is out. Your score is ' + score + '.', 'Next Stage', 'next_level'],
      gameover: ['ROUND LOST', 'Duck Down', 'Get back in the ring and guard just before the strike.', 'Try Again', 'restart'],
    }[game.phase];
    const [status, heading, copy, actionText, action] = content;
    label('status-label', status);
    label('status-title', heading);
    label('status-copy', copy);
    label('continue', actionText);
    continueButton.dataset.action = action;
    continueButton.focus({ preventScroll: true });
  } else if (oldView) {
    const focus = onTitle ? buttons.start : inCamp ? buttons.fight : buttons.attack;
    focus.focus({ preventScroll: true });
  }
}

function sendAction(action) {
  const type = typeof action === 'string' ? action : action?.type;
  const level = typeof action === 'object' && action !== null && Number.isInteger(action.level)
    ? action.level - 1 : Number(stageSelect.value);
  const restartCampaign = type === 'replay';
  const accepted = game.action(restartCampaign ? 'start' : type, restartCampaign ? 0 : level);
  if (accepted) {
    stageSelect.value = String(game.level);
    updateHud();
  }
  return accepted;
}

window.__omGame = {
  getState: () => game.state(),
  getStats: () => game.stats(),
  sendAction,
  runSelfTests,
};

stageSelect.addEventListener('change', () => {
  game.level = Number(stageSelect.value);
  game.prepare();
});

document.querySelector('main').addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  audio.unlock();
  sendAction(button.dataset.action);
});

const shortcuts = { Digit1: 'attack', Digit2: 'guard', Digit3: 'special' };
window.addEventListener('keydown', event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const action = event.code === 'Escape' ? (game.phase === 'paused' ? 'resume' : 'pause') : shortcuts[event.code];
  if (!action || event.target === stageSelect) return;
  audio.unlock();
  if (sendAction(action)) event.preventDefault();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) sendAction('pause');
});

let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.min(RULES.maxFrame, (now - previous) / 1000);
  previous = now;
  game.step(dt);
  updateHud();
  renderer.draw(game, dt);
  requestAnimationFrame(frame);
}

updateHud();
requestAnimationFrame(frame);
bootstrapGameSdk('duck-king-arena');
