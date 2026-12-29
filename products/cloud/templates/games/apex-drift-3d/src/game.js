import { LEVELS, TUNING } from './config.js';

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const approach = (from, to, rate, dt) => from + (to - from) * (1 - Math.exp(-rate * dt));

export function buildTrack(level) {
  const corners = level.corners.map(([start, length, degrees], index) => ({
    index, start, length, end: start + length, turn: degrees * Math.PI / 180,
    direction: Math.sign(degrees),
  }));
  const orbs = corners.flatMap(corner => TUNING.orbSpacing.map((progress, index) => ({
    id: corner.index * TUNING.orbSpacing.length + index,
    distance: corner.start + corner.length * progress,
    offset: corner.direction * TUNING.apexLine,
  })));
  const first = -48;
  const step = TUNING.sampleStep;
  const samples = [];
  const headingAt = distance => corners.reduce((heading, corner) => {
    const progress = clamp((distance - corner.start) / corner.length, 0, 1);
    return heading + corner.turn * (progress - Math.sin(2 * Math.PI * progress) / (2 * Math.PI));
  }, 0);
  let x = 0;
  let z = -first;
  for (let distance = first; distance <= level.length + 30; distance += step) {
    samples.push({ x, z, heading: headingAt(distance) });
    const heading = headingAt(distance + step / 2);
    x += Math.sin(heading) * step;
    z -= Math.cos(heading) * step;
  }
  function sample(distance, offset = 0) {
    const index = clamp((distance - first) / step, 0, samples.length - 1.001);
    const lower = Math.floor(index);
    const alpha = index - lower;
    const a = samples[lower];
    const b = samples[lower + 1];
    const heading = a.heading + (b.heading - a.heading) * alpha;
    return {
      x: a.x + (b.x - a.x) * alpha + Math.cos(heading) * offset,
      y: Math.sin(distance * 0.024) * level.elevation[0] + Math.sin(distance * 0.010) * level.elevation[1],
      z: a.z + (b.z - a.z) * alpha + Math.sin(heading) * offset,
      heading,
    };
  }
  return { level, corners, orbs, sample };
}

export function createGame() {
  const tracks = LEVELS.map(buildTrack);
  let state = 'title';
  let run;
  let events = [];

  function reset(levelIndex, bank = 0, mode = 'playing') {
    levelIndex = (levelIndex + tracks.length) % tracks.length;
    const track = tracks[levelIndex];
    run = {
      track, levelIndex, distance: 0, offset: 0, lateralSpeed: 0, score: bank, bank,
      speed: mode === 'title' ? 0 : TUNING.initialSpeed,
      combo: 0, perfects: 0, held: false, drift: 0, boost: 0, armed: -1, cleared: -1,
      cornerIndex: 0, slip: 0, time: 0, crashSide: 0,
      orbs: new Set(), nextOrb: 0, charge: 0, grade: 0, peakCombo: 0,
    };
    events = [];
    state = mode;
  }

  reset(0, 0, 'title');

  function timing() {
    const corner = run.track.corners[run.cornerIndex];
    if (!corner) return { phase: 'finish', corner: null, progress: 0 };
    const progress = (run.distance - corner.start) / corner.length;
    let phase = 'straight';
    if (run.cleared === corner.index) phase = 'cleared';
    else if (progress >= TUNING.exitOpen && progress <= TUNING.exitClose && run.armed === corner.index) phase = 'release';
    else if (progress >= 0.05 && progress <= TUNING.exitClose) phase = 'drift';
    else if (run.distance >= corner.start - TUNING.entryLead && progress < 0.05) phase = 'ready';
    return { phase, corner, progress };
  }

  function release() {
    if (!run.held) return;
    run.held = false;
    const { phase, corner } = timing();
    if (phase === 'release' && run.drift > 0.48) {
      run.cleared = corner.index;
      run.perfects += 1;
      run.combo += 1;
      run.peakCombo = Math.max(run.peakCombo, run.combo);
      run.boost = TUNING.boostSeconds + run.charge * TUNING.orbBoostSeconds;
      run.charge = 0;
      const points = TUNING.apexPoints * run.combo;
      run.score += points;
      events.push({ type: 'perfect', points, combo: run.combo });
    }
  }

  function sendAction(action) {
    if (state === 'title' && action === 'course_previous') reset(run.levelIndex - 1, 0, 'title');
    else if (state === 'title' && action === 'course_next') reset(run.levelIndex + 1, 0, 'title');
    else if (action === 'course_select') reset(run.levelIndex, 0, 'title');
    else if (action === 'start' && state === 'title') reset(run.levelIndex);
    else if (action === 'restart') reset(run.levelIndex, run.bank);
    else if (action === 'next_level' && state === 'victory') reset(run.levelIndex + 1, run.score);
    else if (action === 'pause' && state === 'playing') state = 'paused';
    else if (action === 'resume' && state === 'paused') state = 'playing';
    else if (action === 'drift_end' || action === 'release' || action === 'drift_off' || action === 'pointer_up') {
      if (state === 'playing') release();
      else run.held = false;
    } else if (action === 'cancel_drift') {
      run.held = false;
    } else if ((action === 'drift_start' || action === 'hold' || action === 'drift' || action === 'drift_on' || action === 'pointer_down') && state === 'playing') {
      if (!run.held) events.push({ type: 'drift' });
      run.held = true;
    }
    return state;
  }

  function step(dt) {
    if (state !== 'playing' || !Number.isFinite(dt) || dt <= 0) return;
    run.time += dt;
    const { corner, progress } = timing();
    const onBend = corner && progress >= 0 && progress <= 1 && run.cleared !== corner.index;
    const inEntry = corner && progress < 0 && run.distance >= corner.start - TUNING.entryLead;
    const workingDrift = run.held && (onBend || inEntry);
    if (workingDrift) run.armed = corner.index;
    run.drift = approach(run.drift, Number(run.held), run.held ? 10 : 13, dt);
    run.boost = Math.max(0, run.boost - dt);
    const targetSpeed = run.boost > 0 ? TUNING.boostSpeed : run.held ? TUNING.driftSpeed : TUNING.cruiseSpeed;
    run.speed = approach(run.speed, targetSpeed, run.boost > 0 ? 8 : 2.5, dt);
    const pressure = onBend ? Math.sin(Math.PI * progress) * Math.abs(corner.turn) * 7.4 : 0;
    const direction = corner?.direction ?? Math.sign(run.slip || 1);
    const driftLine = direction * (inEntry ? 0.7 : TUNING.apexLine);
    const targetLateral = workingDrift
      ? (driftLine - run.offset) * 4 - direction * pressure * (1 - run.drift) * 0.6
      : run.held
        ? direction * 8.8
        : onBend
          ? -direction * pressure - run.offset * 0.60
          : -run.offset * (run.boost > 0 ? 5 : 3);
    run.lateralSpeed = approach(run.lateralSpeed, targetLateral, workingDrift ? 8 : 6, dt);
    run.offset += run.lateralSpeed * dt;
    const targetSlip = run.held ? direction * (workingDrift ? 0.56 : 0.28) : 0;
    run.slip = approach(run.slip, targetSlip, 9, dt);
    run.distance = Math.min(run.track.level.length, run.distance + run.speed * dt);

    const nextOrb = run.track.orbs[run.nextOrb];
    if (nextOrb && run.distance >= nextOrb.distance - 0.8) {
      if (run.drift > 0.48 && Math.abs(run.offset - nextOrb.offset) < TUNING.orbRadius) {
        run.orbs.add(nextOrb.id);
        run.charge += 1;
        run.nextOrb += 1;
        events.push({ type: 'orb' });
      } else if (run.distance > nextOrb.distance + 0.8) {
        run.nextOrb += 1;
      }
    }
    if (onBend && workingDrift && run.drift > 0.48) {
      const grade = progress >= 0.53 ? 2 : progress >= 0.21 ? 1 : 0;
      if (grade > run.grade) {
        run.grade = grade;
        events.push({ type: grade === 1 ? 'good' : 'great' });
      }
    }

    if (Math.abs(run.offset) > TUNING.roadWidth / 2 + 0.16) {
      run.crashSide = Math.sign(run.offset);
      state = 'gameover';
      events.push({ type: 'crash' });
      return;
    }
    const exit = run.cleared === corner?.index ? 1 : TUNING.exitClose;
    if (corner && run.distance > corner.start + corner.length * exit) {
      if (run.cleared !== corner.index) {
        run.combo = 0;
        events.push({ type: 'miss' });
      }
      run.cornerIndex += 1;
      run.grade = 0;
      run.charge = 0;
    }
    if (run.distance >= run.track.level.length) {
      run.held = false;
      state = 'victory';
      run.score += 1000;
      events.push({ type: 'finish' });
    }
  }

  function getStats() {
    return {
      score: run.score, level: run.levelIndex + 1, lives: Number(state !== 'gameover'),
      speed: Math.round(run.speed * 5.2), combo: run.combo, perfects: run.perfects,
      orbs: run.orbs.size, charge: run.charge, peakCombo: run.peakCombo,
      distance: run.distance, progress: run.distance / run.track.level.length,
      drifting: run.drift, boosting: run.boost, offset: run.offset, held: Number(run.held),
      corner: run.cornerIndex + 1, cornerCount: run.track.corners.length,
    };
  }

  return {
    getState: () => state,
    getRun: () => run,
    timing, getStats, sendAction, step,
    takeEvents() {
      const pending = events;
      events = [];
      return pending;
    },
  };
}
