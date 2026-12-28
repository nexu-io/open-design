import { bootstrapGameSdk } from './sdk.js';
import { FIELD, MODES, RULES, STAGES, TOWERS } from './config.js';
import { Game, runSelfTests } from './game.js';
import { Renderer } from './renderer.js';
import { VillageAudio } from './audio.js';

const game = new Game();
const phases = { title: 'ready', playing: 'playing', paused: 'paused', victory: 'win', gameover: 'loss' };
let sync = () => {};

function sendAction(action) {
  const accepted = game.action(action);
  if (accepted) sync();
  return accepted;
}

window.__omGame = {
  getState() {
    const phase = phases[game.phase];
    const point = phase === 'ready' ? null : game.choice ?? game.guards ?? game.gatePoint;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: point?.x ?? 0, z: point?.y ?? 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  },
  getStats() {
    return {
      score: game.score, level: game.stageIndex + 1, tick: game.tick, wave: game.wave,
      gold: game.gold, lives: game.lives, kills: game.kills, combo: game.combo,
      towers: game.pads.filter(pad => pad.rank).length, enemies: game.enemies.length,
      barricade: game.gate, rallyCooldown: game.rallyCooldown,
    };
  },
  sendAction,
  runSelfTests,
};

const controls = Object.fromEntries(Array.from(document.querySelectorAll('[id]'), el => [el.id, el]));
const $ = id => controls[id];
const field = $('field');
const renderer = new Renderer(field);
const audio = new VillageAudio();
const stagePicker = $('stage-select');
const modePicker = $('mode-select');

STAGES.forEach((stage, index) => stagePicker.add(new Option(index + 1 + ' · ' + stage.name, index)));
Object.entries(MODES).forEach(([id, mode]) => modePicker.add(new Option(mode.name, id)));

function label(id, value) {
  const element = $(id);
  const text = String(value);
  if (element.textContent !== text) element.textContent = text;
}

function setStage() {
  sendAction({ type: 'select_stage', stage: Number(stagePicker.value), mode: modePicker.value });
}

let renderedPhase;
const outcome = {
  paused: ['Defense paused', 'Your village can wait.'],
  victory: ['Village secured', 'The palisade held until dawn.'],
  gameover: ['The gates fell', 'The raiders broke through the barricade.'],
};

sync = () => {
  const { phase, stageIndex, level, choice, gold } = game;
  const playing = phase === 'playing', title = phase === 'title';
  if (renderedPhase !== phase) {
    $('title-panel').hidden = !title;
    $('hud').hidden = title;
    $('controls').hidden = !playing;
    $('outcome').hidden = title || playing;
    $('sound').hidden = playing;
    if (outcome[phase]) {
      const [heading, caption] = outcome[phase];
      label('outcome-title', heading);
      label('outcome-note', caption);
      $('summary').hidden = phase === 'paused';
      label('score', game.score.toLocaleString());
      label('kills', game.kills);
      $('continue').hidden = phase === 'gameover' || (phase === 'victory' && stageIndex === STAGES.length - 1);
      label('continue', phase === 'paused' ? 'Resume' : 'Next stage');
      $('outcome-title').focus({ preventScroll: true });
    } else if (renderedPhase !== undefined && title) {
      $('play').focus({ preventScroll: true });
    }
    renderedPhase = phase;
  }
  if (title) {
    stagePicker.value = String(stageIndex);
    modePicker.value = game.mode;
    label('stage-note', level.note + ' · ' + level.waves.length + ' waves');
    return;
  }
  label('gold', gold);
  label('lives', game.lives + '/' + game.maxLives);
  label('wave', game.wave + '/' + level.waves.length);
  label('stage-name', level.name);
  const timer = Math.ceil(game.countdown);
  label('wave-note', game.waveActive ? 'Raid in progress' : (game.wave ? 'Next raid ' : 'First raid ') + 'in ' + timer + 's');
  if (!playing) return;

  $('send-wave').hidden = game.waveActive;
  $('build-choices').hidden = !choice || !!choice.rank;
  $('upgrade').hidden = !choice?.rank || choice.rank === 3;
  if (!choice) {
    label('command-title', 'Choose a tower pad');
    label('command-note', 'Cover two bends with one tower.');
  } else if (!choice.rank) {
    label('command-title', 'Build a defense');
    label('command-note', 'Arrows or splash damage');
    for (const type of ['bow', 'sling']) {
      const cost = TOWERS[type].cost[0];
      $(type).disabled = gold < cost;
      const price = $(type).querySelector('small');
      const value = cost + ' gold';
      if (price.textContent !== value) price.textContent = value;
    }
  } else {
    const tower = TOWERS[choice.kind];
    label('command-title', tower.name + ' · Lv ' + choice.rank);
    label('command-note', choice.rank === 3 ? 'Fully upgraded' : 'More range and damage');
    label('upgrade-cost', (tower.cost[choice.rank] ?? 0) + ' gold');
    $('upgrade').disabled = !(gold >= tower.cost[choice.rank]);
  }
  $('gate').disabled = !(gold >= game.gateCost);
  label('gate-cost', game.gateCost === undefined ? 'Max level' : game.gateCost + ' gold');
  $('rally').disabled = game.rallyCooldown > 0;
  label('rally-status', game.guards ? 'Holding position' : game.rallyCooldown > 0 ?
    'Ready in ' + Math.ceil(game.rallyCooldown) + 's' : choice ? 'Rally at selected pad' : 'Rally near gate');
};

stagePicker.onchange = setStage;
modePicker.onchange = setStage;
$('play').onclick = () => sendAction('start');
$('send-wave').onclick = () => sendAction('send_wave');
$('bow').onclick = () => sendAction({ type: 'build', tower: 'bow' });
$('sling').onclick = () => sendAction({ type: 'build', tower: 'sling' });
$('upgrade').onclick = () => sendAction('upgrade');
$('gate').onclick = () => sendAction('reinforce_gate');
$('rally').onclick = () => sendAction('reinforcements');
$('pause').onclick = () => sendAction('pause');
$('continue').onclick = () => sendAction(game.phase === 'paused' ? 'resume' : 'next_level');
$('retry').onclick = () => sendAction('restart');
$('stages').onclick = () => sendAction('title');
$('sound').onclick = () => {
  const enabled = audio.toggle();
  $('sound').setAttribute('aria-pressed', String(enabled));
  label('sound', enabled ? 'Sound on' : 'Sound off');
};

field.addEventListener('pointerup', event => {
  if (!event.isPrimary || event.button !== 0 || game.phase !== 'playing') return;
  const rect = field.getBoundingClientRect();
  const x = (event.clientX - rect.left) * FIELD.width / rect.width;
  const y = (event.clientY - rect.top) * FIELD.height / rect.height;
  let nearest = -1, best = 1;
  game.pads.forEach((pad, index) => {
    const d = Math.hypot((x - pad.x) / 28, (y - pad.y + (pad.rank ? 15 : 2)) / (pad.rank ? 34 : 24));
    if (d < best) {
      best = d;
      nearest = index;
    }
  });
  sendAction({ type: 'select_pad', pad: nearest });
});

document.addEventListener('keydown', event => {
  if (event.repeat || event.target instanceof HTMLSelectElement || event.ctrlKey || event.metaKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === 'escape') {
    if (game.phase === 'playing') sendAction('pause');
    else if (game.phase === 'paused') sendAction('resume');
    return;
  }
  if (game.phase !== 'playing') return;
  const map = { r: 'reinforcements', g: 'reinforce_gate', u: 'upgrade', w: 'send_wave' };
  if (Object.hasOwn(map, key)) sendAction(map[key]);
  if (key === 'b' || key === 's') sendAction({ type: 'build', tower: key === 'b' ? 'bow' : 'sling' });
  if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key)) {
    event.preventDefault();
    const move = key === 'arrowleft' || key === 'arrowup' ? -1 : 1;
    const count = game.pads.length;
    const pad = game.selected < 0 ? (move > 0 ? 0 : count - 1) : (game.selected + move + count) % count;
    sendAction({ type: 'select_pad', pad });
  }
});

let previous;
function frame(now) {
  const dt = previous === undefined ? 0 : Math.min(.05, Math.max(0, (now - previous) / 1000));
  previous = now;
  if (game.phase === 'playing') game.step(dt);
  for (const event of game.events) audio.play(event.type);
  renderer.draw(game, dt);
  sync();
  requestAnimationFrame(frame);
}

const observer = new ResizeObserver(() => renderer.resize());
observer.observe(field);
renderer.resize();
renderer.draw(game, 0);
sync();
requestAnimationFrame(frame);
bootstrapGameSdk('village-guard-td');
