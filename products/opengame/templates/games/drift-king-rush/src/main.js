import { bootstrapGameSdk, sdkStorage } from './sdk.js';
import { RIDES, STAGES } from './config.js';
import { Race } from './game.js';
import { RaceView } from './renderer.js';
import { TrackAudio } from './audio.js';

const STORAGE_SLOT = 'opengame.drift-king-rush.v2';
const format = new Intl.NumberFormat('en-US');
const padded = number => String(number).padStart(2, '0');

function loadProfile() {
  const profile = { credits: 0, ride: 0, unlocked: 0, best: 0 };
  try {
    const saved = JSON.parse(sdkStorage.getItem(STORAGE_SLOT));
    for (const field of Object.keys(profile)) {
      if (Number.isSafeInteger(saved?.[field]) && saved[field] >= 0) profile[field] = saved[field];
    }
    if (!RIDES[profile.ride]) profile.ride = 0;
    profile.unlocked = Math.min(profile.unlocked, STAGES.length - 1);
  } catch {
    // Private or embedded browsers may disable storage.
  }
  return profile;
}

function selfTests() {
  const tests = {};
  const check = (name, detail, test) => {
    try {
      const pass = Boolean(test());
      tests[name] = { pass, detail };
    } catch (error) {
      tests[name] = { pass: false, detail: error.message };
    }
  };
  const drive = (race, control) => {
    race.start();
    for (let i = 0; race.phase === 'playing' && i < 5000; i++) {
      race.held = control(race);
      race.step(1 / 60);
    }
    return race;
  };
  const guide = race => race.cue === 'hold';
  check('closedTrack', 'Nine closed routes have continuous start lines and valid corner zones.', () =>
    STAGES.every((_, i) => {
      const race = new Race();
      race.select(i);
      const track = race.track, a = track.sample(0), b = track.sample(track.length);
      return a.x === b.x && a.z === b.z && track.length > 250 &&
        track.corners.every((bend, j) => bend.start < bend.end &&
          bend.start > (track.corners[j - 1]?.end ?? 0));
    }));
  check('cornerHook', 'Holding through a bend engages drift and keeps the car inside the curb.', () => {
    const race = new Race();
    race.start();
    race.s = race.track.corners[0].start + 2;
    race.held = true;
    race.step(1 / 60);
    return race.drifting && race.armor === 100 && race.offset !== 0;
  });
  check('exitBoost', 'Releasing at a corner exit triggers boost and a feedback event.', () => {
    const race = new Race();
    race.start();
    race.s = race.track.corners[0].end - 4;
    race.held = true;
    race.step(1 / 60);
    race.held = false;
    race.step(1 / 60);
    return race.boost > 0 && !race.drifting && race.events.some(event => event.type === 'boost');
  });
  check('wallDamage', 'Ignoring corner inputs causes rail contact and eventually a loss.', () => {
    const race = drive(new Race(), () => false);
    return race.phase === 'loss' && race.armor < 100;
  });
  check('pauseAndReset', 'Paused races stay still, and restarting restores the grid and full bodywork.', () => {
    const race = new Race();
    race.start();
    race.step(1 / 60);
    const position = race.s;
    race.phase = 'paused';
    race.step(1 / 60);
    if (race.s !== position) return false;
    race.start();
    return race.s === 0 && race.armor === 100 && race.time === race.stage.time;
  });
  check('stageBalance', 'Following the cues clears all nine stages with the starter car.', () =>
    STAGES.every((_, i) => {
      const race = new Race();
      race.select(i);
      drive(race, guide);
      return race.phase === 'win' && race.score >= race.stage.target && race.lap === race.stage.laps;
    }));
  check('racePayout', 'A clear pays garage credits, advances progress and records the best score.', () => {
    const race = drive(new Race(), guide);
    return race.phase === 'win' && race.profile.credits >= RIDES[1].cost &&
      race.profile.best === race.score && race.profile.unlocked === 1 && race.maxCombo >= 2;
  });
  return tests;
}

export function boot(THREE) {
  const $ = id => document.getElementById(id);
  const canvas = $('race');
  const race = new Race(loadProfile());
  const audio = new TrackAudio();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let view, tick = 0, modalKind = '', pointer = null, keyHeld = false;
  let heldByBridge = false, lastFocus, lastFrame, hudElapsed = 1;

  function save() {
    try {
      sdkStorage.setItem(STORAGE_SLOT, JSON.stringify(race.profile));
    } catch {
      // The current play session remains usable without persistence.
    }
  }

  function clearInput() {
    if (pointer !== null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    pointer = null;
    keyHeld = heldByBridge = race.held = false;
  }

  function start() {
    clearInput();
    race.start();
    view?.resetCamera();
    $('burst').classList.remove('ping');
    closeModal(false);
    syncScreen();
    updateHUD();
    audio.signal('start');
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    return true;
  }

  function select(level) {
    if (!race.select(level)) return false;
    view?.setStage(race);
    updateStage();
    return true;
  }

  function home() {
    clearInput();
    race.reset();
    race.phase = 'ready';
    view?.resetCamera();
    closeModal(false);
    syncScreen();
    $('play').focus({ preventScroll: true });
  }

  function dispatch(action) {
    const name = typeof action === 'string' ? action : action?.type ?? action?.action;
    if (name === 'start' || name === 'restart') return start();
    if (name === 'next_level') {
      if (race.level + 1 >= STAGES.length) return false;
      select(race.level + 1);
      return start();
    }
    if (name === 'pause' && race.phase === 'playing') {
      race.phase = 'paused';
      clearInput();
      showModal('pause');
      return true;
    }
    if (name === 'resume' && race.phase === 'paused') {
      race.phase = 'playing';
      closeModal();
      return true;
    }
    if (race.phase !== 'playing') return false;
    if (['hold', 'press', 'drift', 'drift_start'].includes(name)) heldByBridge = action?.pressed ?? true;
    else if (['release', 'drift_end'].includes(name)) heldByBridge = false;
    else return false;
    return true;
  }

  window.__omGame = {
    getState: () => ({
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: race.x, z: race.z } },
      phase: race.phase,
      result: race.phase === 'win' || race.phase === 'loss' ? race.phase : null,
    }),
    getStats: () => ({
      tick, score: race.score, level: race.level + 1, lap: race.lap, combo: race.combo,
      maxCombo: race.maxCombo, speed: Math.round(race.speed * 4), armor: Math.round(race.armor),
      time: Math.ceil(race.time), credits: race.profile.credits, car: race.profile.ride + 1,
      bestScore: race.profile.best,
    }),
    sendAction: dispatch,
    runSelfTests: selfTests,
  };

  function updateStage() {
    $('stage-number').textContent = 'STAGE ' + padded(race.level + 1) + ' / ' + padded(STAGES.length);
    $('stage-name').textContent = race.stage.name;
    $('stage-spec').textContent = race.stage.laps + (race.stage.laps > 1 ? ' LAPS' : ' LAP') +
      '  ·  ' + format.format(race.stage.target) + ' PT TARGET';
    $('previous').disabled = !race.level;
    $('forward').disabled = race.level === STAGES.length - 1;
    prepareMap();
  }

  function syncScreen() {
    $('title').hidden = race.phase !== 'ready';
    $('hud').hidden = race.phase === 'ready';
    $('pause').hidden = race.phase !== 'playing';
    audio.update(race, !document.hidden);
  }

  const map = $('map'), mapContext = map.getContext('2d');
  const mapArt = document.createElement('canvas');
  mapArt.width = map.width;
  mapArt.height = map.height;
  let mapScale, mapX, mapY;

  function prepareMap() {
    const samples = race.track.samples;
    const xs = samples.map(p => p.x), zs = samples.map(p => p.z);
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...zs), bottom = Math.max(...zs);
    mapScale = Math.min((map.width - 14) / (right - left), (map.height - 14) / (bottom - top));
    mapX = (map.width - (left + right) * mapScale) / 2;
    mapY = (map.height - (top + bottom) * mapScale) / 2;
    const ctx = mapArt.getContext('2d');
    ctx.clearRect(0, 0, map.width, map.height);
    ctx.beginPath();
    samples.forEach((p, i) => {
      const x = mapX + p.x * mapScale, y = mapY + p.z * mapScale;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#211923c9';
    ctx.lineWidth = 9;
    ctx.stroke();
    ctx.strokeStyle = '#fff1e0b5';
    ctx.lineWidth = 3;
    ctx.stroke();
  }

  function updateHUD() {
    $('score').textContent = format.format(race.score);
    $('target').textContent = '/ ' + format.format(race.stage.target);
    $('lap').textContent = 'LAP ' + race.lap + ' / ' + race.stage.laps;
    $('speed').textContent = Math.round(race.speed * 4);
    $('time').textContent = padded(Math.ceil(race.time));
    $('armor').style.transform = 'scaleX(' + (race.armor / 100) + ')';
    $('armor').dataset.low = String(race.armor < 30);
    const cue = race.cue;
    $('cue').dataset.mode = cue;
    $('cue-text').textContent = cue === 'hold' ? 'HOLD TO DRIFT' :
      cue === 'release' ? 'RELEASE TO BOOST' : race.boost > 0 ? 'EXIT BOOST' : 'STRAIGHT AHEAD';
    mapContext.clearRect(0, 0, map.width, map.height);
    mapContext.drawImage(mapArt, 0, 0);
    mapContext.fillStyle = '#ffc64e';
    mapContext.beginPath();
    mapContext.arc(mapX + race.x * mapScale, mapY + race.z * mapScale, 5.5, 0, Math.PI * 2);
    mapContext.fill();
  }

  function refreshGarage() {
    $('modal-detail').textContent = race.profile.credits + ' credits available · Earn credits by clearing stages.';
    const list = $('rides');
    list.replaceChildren();
    RIDES.forEach((ride, index) => {
      const button = document.createElement('button');
      const label = document.createElement('span');
      const stat = document.createElement('small');
      const price = document.createElement('span');
      button.type = 'button';
      button.className = 'ride';
      label.textContent = ride.name;
      stat.textContent = index ? '+' + ride.speed * 4 + ' KM/H · MORE GRIP' : 'BALANCED STARTER';
      label.append(stat);
      button.disabled = index <= race.profile.ride || race.profile.credits < ride.cost;
      price.textContent = index === race.profile.ride ? 'EQUIPPED' :
        index < race.profile.ride ? 'UPGRADED' : ride.cost + ' CR';
      button.append(label, price);
      button.onclick = () => {
        if (index <= race.profile.ride || race.profile.credits < ride.cost) return;
        race.profile.credits -= ride.cost;
        race.profile.ride = index;
        save();
        refreshGarage();
        $('continue').focus();
      };
      list.append(button);
    });
  }

  function showModal(kind) {
    lastFocus = document.activeElement;
    modalKind = kind;
    const garage = kind === 'garage', pause = kind === 'pause', win = kind === 'win';
    $('title').inert = true;
    $('hud').inert = true;
    $('modal').hidden = false;
    $('modal-label').textContent = garage ? 'SUNSET CIRCUIT' : race.stage.name.toUpperCase();
    $('modal-title').textContent = garage ? 'Garage' : pause ? 'Race paused' : win ? 'Stage cleared' : 'Run over';
    $('modal-detail').textContent = pause ? 'Your run is on hold.' : win ? 'The next run is yours.' :
      race.reason + ' · Target ' + format.format(race.stage.target) + ' points.';
    $('results').hidden = garage || pause;
    $('rides').hidden = !garage;
    $('retry').hidden = garage;
    $('home').hidden = garage;
    $('continue').hidden = kind === 'loss' || (win && race.level === STAGES.length - 1);
    $('continue').textContent = garage ? 'BACK TO STAGES' : pause ? 'RESUME' : 'NEXT STAGE';
    $('final-score').textContent = format.format(race.score);
    $('final-chain').textContent = '×' + race.maxCombo;
    $('earned').textContent = '+' + race.earnings;
    if (garage) refreshGarage();
    if (pause) syncScreen();
    $($('continue').hidden ? 'retry' : 'continue').focus();
  }

  function closeModal(restoreFocus = true) {
    if (!modalKind) return;
    modalKind = '';
    $('modal').hidden = true;
    $('title').inert = false;
    $('hud').inert = false;
    syncScreen();
    if (restoreFocus && lastFocus instanceof HTMLElement) lastFocus.focus({ preventScroll: true });
  }

  $('previous').onclick = () => select(race.level - 1);
  $('forward').onclick = () => select(race.level + 1);
  $('play').onclick = () => { audio.unlock(); dispatch('start'); };
  $('garage').onclick = () => showModal('garage');
  $('pause').onclick = () => dispatch('pause');
  $('home').onclick = home;
  $('retry').onclick = () => { audio.unlock(); dispatch('restart'); };
  $('continue').onclick = () => {
    if (modalKind === 'garage') closeModal();
    else if (modalKind === 'pause') dispatch('resume');
    else if (modalKind === 'win') dispatch('next_level');
  };
  $('sound').onclick = () => {
    audio.muted = !audio.muted;
    if (!audio.muted) audio.unlock();
    $('sound').textContent = audio.muted ? 'SOUND OFF' : 'SOUND ON';
    $('sound').setAttribute('aria-pressed', String(audio.muted));
  };
  canvas.addEventListener('pointerdown', event => {
    if (race.phase !== 'playing' || pointer !== null || event.button !== 0) return;
    audio.unlock();
    pointer = event.pointerId;
    canvas.setPointerCapture(pointer);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, event => {
      if (event.pointerId === pointer) pointer = null;
    });
  }
  window.addEventListener('keydown', event => {
    if (modalKind && event.key === 'Tab') {
      const buttons = [...$('modal').querySelectorAll('button:not(:disabled)')].filter(button => !button.hidden);
      const first = buttons[0], last = buttons.at(-1);
      if ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
    if (event.key === 'Escape' && !event.repeat) {
      if (race.phase === 'playing') dispatch('pause');
      else if (race.phase === 'paused') dispatch('resume');
      else if (modalKind === 'garage') closeModal();
    }
    if (race.phase === 'playing' && ['Space', 'ArrowUp'].includes(event.code) &&
      !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault();
      if (!event.repeat) {
        audio.unlock();
        keyHeld = true;
      }
    }
  });
  window.addEventListener('keyup', event => {
    if (['Space', 'ArrowUp'].includes(event.code)) keyHeld = false;
  });
  window.addEventListener('blur', clearInput);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && race.phase === 'playing') dispatch('pause');
    audio.update(race, !document.hidden);
    lastFrame = undefined;
  });

  try {
    view = new RaceView(THREE, canvas);
    view.setStage(race);
    window.addEventListener('resize', () => view.resize());
  } catch {
    $('fatal').hidden = false;
  }
  updateStage();
  syncScreen();

  function frame(now) {
    const dt = lastFrame === undefined ? 0 : Math.min(0.05, Math.max(0, (now - lastFrame) / 1000));
    lastFrame = now;
    if (race.phase === 'playing' && dt > 0) {
      race.held = pointer !== null || keyHeld || heldByBridge;
      race.step(dt);
      tick++;
      hudElapsed += dt;
      if (hudElapsed >= 0.065 || race.phase !== 'playing') {
        hudElapsed = 0;
        updateHUD();
      }
      for (const event of race.events.splice(0)) {
        const burst = $('burst');
        burst.textContent = event.text;
        burst.dataset.type = event.type;
        burst.classList.remove('ping');
        void burst.offsetWidth;
        burst.classList.add('ping');
        audio.signal(event.type);
      }
      if (race.phase !== 'playing') {
        clearInput();
        save();
        audio.signal(race.phase);
        syncScreen();
        showModal(race.phase);
      }
    }
    audio.update(race, !document.hidden);
    view?.draw(race, race.phase === 'playing' || race.phase === 'ready' ? dt : 0, reducedMotion.matches);
    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}
bootstrapGameSdk('drift-king-rush');
