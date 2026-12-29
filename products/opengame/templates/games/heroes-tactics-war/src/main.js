import { bootstrapGameSdk } from './sdk.js';
import { STAGES, MODES, TROOPS, UPGRADES } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer, drawPortrait } from './renderer.js';
import { BattleAudio } from './audio.js';

const $ = id => document.getElementById(id);
const game = new Game();
const phases = { title:'ready', playing:'playing', paused:'paused', victory:'win', gameover:'loss' };
let sendAction = input => game.action(input);

window.__omGame = {
  getState() {
    const unit = game.active || game.living(true)[0];
    const phase = phases[game.phase];
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: game.phase === 'title' ? 0 : unit?.c ?? 0, z: game.phase === 'title' ? 0 : unit?.r ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return { score: game.score, level: game.stage + 1, tick: game.tick, round: game.round, troops: game.living(true).length, enemies: game.living(false).length, combo: game.combo };
  },
  sendAction(input) { return sendAction(input); },
  runSelfTests,
};

const canvas = $('world');
const renderer = new Renderer(canvas,$('arena'));
const audio = new BattleAudio();
const shell = $('shell');
const stageSelect = $('stage');
const modeSelect = $('mode');
const dialog = $('outcome');
const cards = new Map();
let shownUnits;
let shownOutcome;
let shownStage;
let shownPhase;

const label = (id, value) => {
  const element = $(id);
  if (element.textContent !== value) element.textContent = value;
};
const option = (value, text) => new Option(text,value);
STAGES.forEach((stage,i) => stageSelect.add(option(i,stage.name)));
Object.entries(MODES).forEach(([id,name]) => modeSelect.add(option(id,name)));

function roster() {
  if (shownUnits !== game.units) {
    shownUnits = game.units;
    cards.clear();
    $('roster').replaceChildren();
    for (const unit of game.units.filter(u => u.ally)) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'troop-card';
      const portrait = document.createElement('canvas');
      portrait.width = 60;
      portrait.height = 47;
      portrait.setAttribute('aria-hidden','true');
      drawPortrait(portrait,unit.type);
      const text = document.createElement('span');
      const name = document.createElement('strong');
      name.textContent = TROOPS[unit.type].name;
      const role = document.createElement('small');
      text.append(name,role);
      const hp = document.createElement('span');
      hp.className = 'hp';
      card.append(portrait,text,hp);
      card.onclick = () => sendAction({ type:'select', id:unit.id });
      $('roster').append(card);
      cards.set(unit,{ card, role, hp });
    }
  }
  for (const [unit, {card,role,hp}] of cards) {
    card.disabled = !unit.hp || game.turn === 'enemy';
    card.setAttribute('aria-pressed',String(unit === game.active));
    role.textContent = unit.hp ? unit.acted ? 'Acted' : TROOPS[unit.type].role : 'Fallen';
    hp.textContent = unit.hp + '/' + unit.max;
  }
}

function outcome() {
  const { phase, stage, score, round } = game;
  const showing = ['paused','gameover','victory'].includes(phase);
  if (!showing) {
    shownOutcome = null;
    if (dialog.open) dialog.close();
    return;
  }
  const signature = [phase,stage,game.chosen].join('/');
  if (shownOutcome === signature) return;
  shownOutcome = signature;
  const paused = phase === 'paused';
  const won = phase === 'victory';
  const finale = stage === STAGES.length - 1;
  label('outcome-kicker',game.level.name);
  label('outcome-title',paused ? 'Battle paused' : won ? finale ? 'The crown is yours' : 'Battle won' : 'Your legion fell');
  label('outcome-note',paused ? 'Your orders are held until you return.' :
    won ? score.toLocaleString() + ' points · ' + round + ' rounds' + (finale ? ' · Campaign complete' : ' · Choose one reinforcement.') :
      'Reform your legion and try this battlefield again.');
  label('outcome-main',paused ? 'Resume battle' : won ? finale ? 'Campaign map' : 'Next battlefield' : 'Try again');
  $('outcome-main').onclick = () => sendAction(paused ? 'resume' : won ? finale ? 'title' : 'next_level' : 'restart');
  $('return-title').hidden = won && finale;
  $('rewards').replaceChildren();
  if (won && !finale) {
    for (const [id, upgrade] of Object.entries(UPGRADES)) {
      if (id === 'recruit' && game.upgrades.recruit && game.chosen !== id) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'reward';
      const name = document.createElement('strong');
      name.textContent = upgrade.name;
      const detail = document.createElement('span');
      detail.textContent = upgrade.detail;
      button.append(name,detail);
      button.disabled = Boolean(game.chosen);
      button.setAttribute('aria-pressed',String(game.chosen === id));
      button.onclick = () => {
        if (sendAction({type:'upgrade',name:id})) $('outcome-main').focus();
      };
      $('rewards').append(button);
    }
  }
  if (!dialog.open) dialog.showModal();
}

function hud() {
  const { phase, turn, stage, level, round, active } = game;
  const title = phase === 'title';
  const returningToTitle = shownPhase && shownPhase !== phase && title;
  shownPhase = phase;
  shell.dataset.phase = phase;
  $('title-panel').hidden = !title;
  $('command').hidden = title;
  $('title-foot').hidden = !title;
  $('battle-foot').hidden = title;
  $('pause').hidden = phase !== 'playing';
  stageSelect.value = stage;
  modeSelect.value = game.mode;
  if (stage !== shownStage) {
    shownStage = stage;
    label('stage-number','Battlefield ' + (stage + 1) + ' / ' + STAGES.length);
    $('stage-progress').replaceChildren(...STAGES.map((_,i) => {
      const dot = document.createElement('i');
      dot.classList.toggle('current',i === stage);
      return dot;
    }));
  }
  label('arena-kicker',title ? level.region : turn === 'deploy' ? 'Deployment zone' : turn === 'enemy' ? 'Enemy turn' : 'Your turn');
  label('arena-name',title ? level.name : 'Field of battle');
  label('ally-count',game.living(true).length + ' Allied');
  label('enemy-count',game.living(false).length + ' Enemy');
  if (!title) {
    label('region',level.region);
    label('battle-title',level.name);
    label('stage-note',level.note);
    label('round',turn === 'deploy' ? 'Formation' : 'Round ' + round);
    label('orders',game.message);
    label('score',game.score.toLocaleString());
    roster();
    const skill = $('skill');
    skill.hidden = turn === 'deploy' || !active;
    skill.disabled = turn !== 'player' || !active || active.acted || Boolean(active.cooldown);
    skill.setAttribute('aria-pressed',String(game.targeting === 'skill'));
    skill.title = active ? TROOPS[active.type].tip : '';
    label('skill',active ? TROOPS[active.type].skill + (active.cooldown ? ' · ' + active.cooldown : '') : '');
    const advance = $('advance');
    advance.disabled = turn === 'enemy';
    label('advance',turn === 'deploy' ? 'Begin battle' : turn === 'enemy' ? 'Enemy turn' : 'End turn');
  }
  outcome();
  if (returningToTitle && document.activeElement === document.body) $('play').focus({preventScroll:true});
}

sendAction = input => {
  const before = game.units;
  const result = game.action(input);
  if (before !== game.units) {
    renderer.reset();
    renderer.hover = null;
  }
  hud();
  return result;
};

function fromUser(input) {
  audio.arm();
  return sendAction(input);
}

$('play').onclick = () => fromUser('start');
$('pause').onclick = () => fromUser('pause');
$('return-title').onclick = () => fromUser('title');
$('advance').onclick = () => fromUser(game.turn === 'deploy' ? 'deploy' : 'end_turn');
$('skill').onclick = () => fromUser('skill');
$('sound').onclick = () => {
  const muted = audio.mute();
  $('sound').setAttribute('aria-pressed',String(muted));
  label('sound',muted ? 'Sound off' : 'Sound on');
};
stageSelect.onchange = () => fromUser({type:'stage',stage:Number(stageSelect.value)});
modeSelect.onchange = () => fromUser({type:'mode',mode:modeSelect.value});
dialog.addEventListener('cancel',event => {
  event.preventDefault();
  if (game.phase === 'paused') fromUser('resume');
});

canvas.addEventListener('pointerdown',event => {
  if (!event.isPrimary || event.button !== 0) return;
  audio.arm();
  renderer.layout();
  const cell = renderer.cellAt(event.clientX,event.clientY);
  if (cell) sendAction({type:'tap',...cell});
});
canvas.addEventListener('pointermove',event => {
  if (event.pointerType === 'mouse') renderer.hover = renderer.cellAt(event.clientX,event.clientY);
});
canvas.addEventListener('pointerleave',() => { renderer.hover = null; });
window.addEventListener('keydown',event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || dialog.open || event.target instanceof HTMLSelectElement) return;
  if (event.key === 'Escape' && game.phase === 'playing') fromUser('pause');
  if (game.phase !== 'playing') return;
  if (event.key.toLowerCase() === 's') fromUser('skill');
  if (/^[1-4]$/.test(event.key)) fromUser({type:'select',id:'a'+(Number(event.key)-1)});
});

new ResizeObserver(() => renderer.resize()).observe(shell);
hud();
renderer.draw(game,0);
let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.min(.05,Math.max(0,(now-previous)/1000));
  previous = now;
  const phase = game.phase;
  const turn = game.turn;
  game.update(dt);
  const events = game.events.splice(0);
  if (events.length) {
    renderer.receive(events);
    for (const {kind} of events) audio.play(kind);
  }
  if (events.length || phase !== game.phase || turn !== game.turn) hud();
  renderer.draw(game,game.phase === 'paused' ? 0 : dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
bootstrapGameSdk('heroes-tactics-war');
