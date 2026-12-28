import { LANES, RULES, STAGES, clamp, compileStage } from './config.js';

export class RhythmGame {
  constructor(onJudgment = () => {}) {
    this.onJudgment = onJudgment;
    this.tick = 0;
    this.configure(0);
  }

  configure(level = this.level) {
    this.level = level;
    this.stage = STAGES[level];
    this.chart = compileStage(this.stage);
    this.phase = 'title';
    this.cursor = 0;
    this.time = 0;
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.perfect = 0;
    this.good = 0;
    this.miss = 0;
    this.x = 0;
  }

  start(level = this.level) {
    this.configure(level);
    this.phase = 'playing';
  }

  get accuracy() {
    const judged = this.perfect + this.good + this.miss;
    return judged ? (this.perfect + this.good * RULES.goodAccuracy) / judged : 1;
  }

  get rank() {
    const accuracy = this.accuracy;
    if (accuracy >= 0.98 && !this.miss) return 'S';
    if (accuracy >= 0.9) return 'A';
    if (accuracy >= 0.8) return 'B';
    if (accuracy >= RULES.clearAccuracy) return 'C';
    return 'D';
  }

  get fullCombo() {
    return this.bestCombo === this.chart.notes.length;
  }

  get progress() {
    const { firstBeat, musicEnd } = this.chart;
    return clamp((this.time - firstBeat) / (musicEnd - firstBeat), 0, 1);
  }

  state() {
    const phase = { title: 'ready', victory: 'win', gameover: 'loss' }[this.phase] ?? this.phase;
    return {
      selfId: 'player-1',
      players: { 'player-1': { connected: true, x: this.x, z: 0 } },
      phase,
      result: phase === 'win' || phase === 'loss' ? phase : null,
    };
  }

  stats() {
    return {
      score: this.score, level: this.level + 1, tick: this.tick,
      combo: this.combo, bestCombo: this.bestCombo, perfect: this.perfect,
      good: this.good, miss: this.miss, accuracy: Number((this.accuracy * 100).toFixed(2)),
      progress: this.progress, time: this.time, notes: this.chart.notes.length,
    };
  }

  update(time) {
    if (this.phase !== 'playing') return;
    this.tick++;
    this.time = Math.max(this.time, time);
    this.expireNotes(this.time);
    if (this.time >= this.chart.musicEnd + RULES.endHold) {
      this.phase = this.accuracy >= RULES.clearAccuracy ? 'victory' : 'gameover';
    }
  }

  expireNotes(time) {
    const { notes } = this.chart;
    while (this.cursor < notes.length) {
      const note = notes[this.cursor];
      if (!note.judged && time <= note.time + RULES.goodWindow) break;
      this.cursor++;
      if (!note.judged) this.judge(note, 'Miss');
    }
  }

  tap(lane, time) {
    if (this.phase !== 'playing' || !Number.isInteger(lane) || !LANES[lane]) return false;
    this.x = lane - (LANES.length - 1) / 2;
    time = Math.max(this.time, time);
    this.expireNotes(time);
    let closest;
    let distance = RULES.goodWindow;
    const { notes } = this.chart;
    for (let index = this.cursor; index < notes.length; index++) {
      const note = notes[index];
      if (note.time - time > RULES.goodWindow) break;
      const offset = Math.abs(note.time - time);
      if (!note.judged && note.lane === lane && offset <= distance) {
        closest = note;
        distance = offset;
      }
    }
    if (!closest) {
      this.onJudgment({ type: 'Tap', lane });
      return true;
    }
    this.judge(closest, distance <= RULES.perfectWindow ? 'Perfect' : 'Good');
    return true;
  }

  judge(note, type) {
    note.judged = true;
    let points = 0;
    if (type === 'Miss') {
      this.miss++;
      this.combo = 0;
    } else {
      if (type === 'Perfect') this.perfect++;
      else this.good++;
      this.combo++;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      const multiplier = Math.min(RULES.maxMultiplier, 1 + Math.floor(this.combo / RULES.comboStep));
      points = (type === 'Perfect' ? 1000 : 650) * multiplier;
      this.score += points;
    }
    this.onJudgment({ type, lane: note.lane, combo: this.combo, points });
  }
}

export function runSelfTests() {
  const results = {};
  function check(name, detail, test) {
    try {
      results[name] = { pass: Boolean(test(new RhythmGame())), detail };
    } catch (error) {
      results[name] = { pass: false, detail: error.message };
    }
  }

  check('chartIntegrity', 'Ten escalating tracks compile to ordered, playable charts.', () =>
    STAGES.length === 10 && STAGES.every((stage, index) => {
      const chart = compileStage(stage);
      return chart.notes.length >= 18 &&
        (index === 0 || stage.bpm > STAGES[index - 1].bpm) &&
        chart.notes.every((note, i, notes) => Number.isFinite(note.time) && note.time < chart.musicEnd &&
          Boolean(LANES[note.lane]) && (i === 0 || note.time >= notes[i - 1].time));
    }));
  check('timingWindows', 'Early inputs stay pending and Perfect and Good score differently.', game => {
    game.start();
    const [first, second] = game.chart.notes;
    game.tap(first.lane, first.time - RULES.goodWindow - 0.01);
    if (first.judged) return false;
    game.tap(first.lane, first.time);
    game.tap(second.lane, second.time + 0.1);
    return game.perfect === 1 && game.good === 1 && game.score === 1650;
  });
  check('chordAndDuplicate', 'A chord accepts both lanes and cannot be scored twice.', game => {
    game.start(3);
    const notes = game.chart.notes;
    const index = notes.findIndex((note, i) => note.time === notes[i + 1]?.time);
    const pair = notes.slice(index, index + 2);
    for (const note of pair) {
      game.tap(note.lane, note.time);
      game.tap(note.lane, note.time);
    }
    return pair.every(note => note.judged) && game.perfect === 2 && game.combo === 2;
  });
  check('comboBreak', 'A missed note resets the combo once.', game => {
    game.start();
    const [first, second] = game.chart.notes;
    game.tap(first.lane, first.time);
    game.update(second.time + RULES.goodWindow + 0.01);
    game.update(second.time + RULES.goodWindow + 0.02);
    return game.bestCombo === 1 && game.combo === 0 && game.miss === 1;
  });
  check('tickAndPause', 'Only live updates advance tick. Reads and paused updates are inert.', game => {
    game.update(1);
    game.start();
    game.update(1);
    game.phase = 'paused';
    game.update(2);
    return game.stats().tick === 1 && game.stats().tick === 1 && game.time === 1 && game.state().phase === 'paused';
  });
  check('fullComboRank', 'An all-Perfect finish clears with S rank and full combo.', game => {
    game.start();
    for (const note of game.chart.notes) game.tap(note.lane, note.time);
    game.update(game.chart.musicEnd + RULES.endHold);
    return game.state().result === 'win' && game.fullCombo && game.rank === 'S';
  });
  check('lossAndReset', 'A missed chart maps to loss, and a fresh start clears score and judgments.', game => {
    game.start();
    game.update(game.chart.musicEnd + RULES.endHold);
    if (game.state().result !== 'loss' || game.miss !== game.chart.notes.length) return false;
    game.start();
    return game.state().result === null && game.score === 0 && game.miss === 0 && !game.chart.notes[0].judged;
  });
  return results;
}
