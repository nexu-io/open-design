import { CARDS, ENERGY_CAP, FINISH, STAGES, STARTS, TIMING, TRACK, planePoint, trackIndex } from './config.js';

const onTrack = (progress) => progress >= 0 && progress < TRACK.length;
const distance = (a, b) => Math.min(Math.abs(a - b), TRACK.length - Math.abs(a - b));

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.tick = 0;
    this.reset(0, 'title');
  }

  reset(level = this.level, phase = 'playing') {
    this.level = Math.max(0, Math.min(STAGES.length - 1, level));
    this.stage = STAGES[this.level];
    this.phase = phase;
    this.fleets = this.stage.starts.map((positions, side) => ({
      energy: side ? this.stage.rivalEnergy : this.stage.energy,
      planes: positions.map(progress => ({ progress, shield: false })),
    }));
    this.turn = 0;
    this.step = 'roll';
    this.die = 0;
    this.card = null;
    this.focus = 0;
    this.extra = false;
    this.rolls = 0;
    this.score = 0;
    this.hits = 0;
    this.combo = 0;
    this.timer = 0;
    this.events = [];
    this.message = this.stage.launch === 1 ? 'Any roll clears an aircraft for takeoff.'
      : `Take off on a 1 or ${this.stage.launch}–6. Turbo clears any roll.`;
  }

  energy(side, amount) {
    const fleet = this.fleets[side];
    fleet.energy = Math.min(ENERGY_CAP, fleet.energy + amount);
  }

  options(card = this.card) {
    const side = this.turn;
    const enemies = this.fleets[1 - side].planes;
    return this.fleets[side].planes.flatMap((plane, slot) => {
      const { progress } = plane;
      if (progress === FINISH) return [];
      const launch = progress < 0;
      if (launch && this.die < this.stage.launch && this.die !== 1 && card !== 'turbo') return [];
      if (card === 'shield' && plane.shield) return [];
      const raw = (launch ? this.die - 1 : progress + this.die) + (card === 'turbo' ? CARDS.turbo.boost : 0);
      const landing = raw > FINISH ? FINISH * 2 - raw : raw;
      let to = landing;
      const tile = onTrack(landing) ? trackIndex(side, landing) : -1;
      const wind = this.stage.headwind.includes(tile);
      if (wind && !plane.shield && card !== 'shield') to = Math.max(0, landing - 2);
      const end = onTrack(to) ? trackIndex(side, to) : -1;
      const safe = STARTS.includes(end);
      const direct = enemy => end >= 0 && !safe && trackIndex(1 - side, enemy.progress) === end;
      const withinPulse = enemy => end >= 0 && !STARTS.includes(trackIndex(1 - side, enemy.progress))
        && distance(end, trackIndex(1 - side, enemy.progress)) <= (this.stage.range ?? CARDS.pulse.range);
      const targets = enemies.flatMap((enemy, i) =>
        onTrack(enemy.progress) && (direct(enemy) || (card === 'pulse' && withinPulse(enemy))) ? [i] : []);
      if (card === 'pulse' && !targets.length) return [];
      return [{ slot, from: progress, to, raw, landing, tile: end, wind, targets }];
    });
  }

  canUse(card) {
    return Object.hasOwn(CARDS, card) && this.fleets[this.turn].energy >= CARDS[card].cost && this.options(card).length > 0;
  }

  select(card) {
    if (this.phase !== 'playing' || this.turn !== 0 || this.step !== 'choose' || !this.canUse(card)) return false;
    this.card = this.card === card ? null : card;
    this.message = this.card ? `${CARDS[this.card].label} armed. Choose a highlighted aircraft.` : 'Choose a highlighted aircraft.';
    this.events.push({ type: 'arm' });
    return true;
  }

  roll() {
    if (this.phase !== 'playing' || this.step !== 'roll') return false;
    this.die = 1 + Math.floor(this.random() * 6);
    this.rolls += Number(this.turn === 0);
    if (this.die === 6) this.energy(this.turn, 1);
    this.step = 'rolling';
    this.timer = TIMING.roll;
    this.events.push({ type: 'roll' });
    this.message = this.turn ? 'Ember is rolling…' : 'Rolling…';
    return true;
  }

  resolveRoll() {
    this.events.push({ type: 'dice' });
    if (this.turn) {
      this.step = 'cpu';
      this.timer = TIMING.cpu;
    } else if (this.options().length || Object.keys(CARDS).some(card => this.canUse(card))) {
      this.step = 'choose';
      this.message = !this.options().length ? 'Arm Turbo to launch, or pass.'
        : this.die === 6 && !this.extra ? 'Six! Choose an aircraft, then roll again.' : 'Choose an aircraft or arm a power card.';
    } else {
      this.step = 'moving';
      this.timer = TIMING.pass;
      this.message = 'No clear runway. Passing to Ember.';
    }
  }

  move(slot, card = this.card) {
    if (this.phase !== 'playing' || this.step !== (this.turn ? 'cpu' : 'choose')) return false;
    if (card && !this.canUse(card)) return false;
    const choice = this.options(card).find(option => option.slot === slot);
    if (!choice) return false;
    const { from, to, raw, landing, tile, wind, targets } = choice;
    const side = this.turn;
    const fleet = this.fleets[side];
    const plane = fleet.planes[slot];
    let hits = 0;
    let blocked = 0;
    if (card) fleet.energy -= CARDS[card].cost;
    if (card === 'shield') plane.shield = true;
    if (wind && plane.shield) {
      plane.shield = false;
      blocked++;
    }
    plane.progress = to;
    if (this.stage.pads.includes(tile)) this.energy(side, this.stage.charge ?? 1);
    for (const index of targets) {
      const enemy = this.fleets[1 - side].planes[index];
      const point = planePoint(1 - side, index, enemy.progress);
      if (enemy.shield) {
        enemy.shield = false;
        blocked++;
        this.events.push({ type: 'block', point });
      } else {
        enemy.progress = -1;
        hits++;
        this.events.push({ type: 'hit', point });
      }
    }
    const home = to === FINISH;
    let points = 0;
    if (!side) {
      this.focus = slot;
      this.combo = hits ? this.combo + hits : 0;
      this.hits += hits;
      points = Math.max(0, to - from) * 10 + hits * 150 + Math.max(0, this.combo - 1) * 50 + (home ? 500 : 0);
      this.score += points;
    }
    this.events.push({ type: 'move', side, slot, from, to, raw, landing, card, hits, blocked, home, points, combo: this.combo, charge: this.stage.pads.includes(tile) });
    this.message = home ? `${side ? 'Ember' : 'Skyward'} landed an aircraft!`
      : hits ? `${hits === 1 ? 'Rival aircraft' : hits + ' aircraft'} sent back to the hangar!`
      : blocked ? 'Shield absorbed the impact.'
      : wind ? 'Headwind pushed the aircraft back.'
      : from < 0 ? 'Aircraft airborne.'
      : this.stage.pads.includes(tile) ? 'Charge pad collected.' : 'Flight path cleared.';
    this.card = null;
    this.step = 'moving';
    this.timer = TIMING.move + 0.035 * (Math.abs(landing - from) + Math.abs(landing - to));
    return true;
  }

  pass() {
    if (this.phase !== 'playing' || this.turn || this.step !== 'choose' || this.options(null).length) return false;
    this.card = null;
    this.finishTurn();
    return true;
  }

  cpu() {
    const cards = [null, ...Object.keys(CARDS).filter(card => this.canUse(card))];
    const choices = cards.flatMap(card => this.options(card).map(option => {
      const gain = option.to - option.from;
      const active = this.fleets[1].planes.filter(plane => onTrack(plane.progress)).length;
      const launch = option.from < 0 ? (active ? 4 : 9) : 0;
      const targets = option.targets.reduce((sum, index) => sum + (this.fleets[0].planes[index].shield ? 4 : 24), 0);
      const value = gain + launch + targets + (option.to === FINISH ? 32 : 0)
        + (this.stage.pads.includes(option.tile) ? 3 : 0)
        + (card === 'shield' ? (option.wind ? 4 : this.stage.ai * 2) : 0)
        - (card ? (3 - this.stage.ai) * CARDS[card].cost : 0);
      return { slot: option.slot, card, value: value + this.random() * (this.stage.ai === 0 ? 14 : 4) };
    }));
    const best = choices.reduce((top, choice) => !top || choice.value > top.value ? choice : top, null);
    if (best) this.move(best.slot, best.card);
    else {
      this.step = 'moving';
      this.timer = TIMING.pass;
      this.message = 'Ember has no clear runway.';
    }
  }

  finishTurn() {
    if (this.fleets[this.turn].planes.every(plane => plane.progress === FINISH)) {
      this.phase = this.turn ? 'gameover' : 'victory';
      this.events.push({ type: this.turn ? 'loss' : 'win' });
      return;
    }
    if (this.die === 6 && !this.extra) this.extra = true;
    else {
      this.turn = 1 - this.turn;
      this.extra = false;
    }
    this.step = 'roll';
    this.timer = this.turn ? TIMING.cpu : 0;
    this.message = this.turn ? 'Ember’s turn.' : this.extra ? 'Bonus roll cleared for takeoff.' : 'Your turn. Roll the dice.';
  }

  update(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (this.step === 'choose' || (this.step === 'roll' && !this.turn)) return;
    this.timer -= dt;
    if (this.timer > 0) return;
    if (this.step === 'rolling') this.resolveRoll();
    else if (this.step === 'cpu') this.cpu();
    else if (this.step === 'moving') this.finishTurn();
    else this.roll();
  }

  getState() {
    const phases = { title: 'ready', victory: 'win', gameover: 'loss' };
    const phase = phases[this.phase] ?? this.phase;
    const [x, z] = phase === 'ready' ? [0, 0] : planePoint(0, this.focus, this.fleets[0].planes[this.focus].progress);
    return { selfId: 'player-1', players: { 'player-1': { connected: true, x, z } }, phase,
      result: phase === 'win' || phase === 'loss' ? phase : null };
  }

  getStats() {
    const landed = side => this.fleets[side].planes.filter(plane => plane.progress === FINISH).length;
    return { score: this.score, level: this.level + 1, tick: this.tick, rolls: this.rolls, hits: this.hits,
      landed: landed(0), rivalLanded: landed(1), energy: this.fleets[0].energy, die: this.die };
  }
}

export function runSelfTests() {
  const output = {};
  const check = (name, detail, test) => {
    try {
      output[name] = { pass: Boolean(test(new Game(() => 0.99))), detail };
    } catch (error) {
      output[name] = { pass: false, detail: String(error) };
    }
  };
  check('launch', 'A six launches an aircraft and earns a bonus roll.', game => {
    game.reset(0);
    game.roll();
    game.update(1);
    if (!game.move(0)) return false;
    game.update(1);
    return game.fleets[0].planes[0].progress === 5 && game.turn === 0 && game.extra;
  });
  check('turbo', 'Turbo clears a closed runway and spends two energy.', game => {
    game.reset(9);
    game.fleets[0].planes[0].progress = -1;
    Object.assign(game, { die: 2, step: 'choose' });
    return !game.options().some(option => option.slot === 0) && game.select('turbo') && game.move(0)
      && game.fleets[0].planes[0].progress === 4 && game.fleets[0].energy === 3;
  });
  check('pulse', 'Pulse breaks a shield and sends an unprotected rival back.', game => {
    game.reset(0);
    game.fleets[0].planes[0].progress = 5;
    Object.assign(game.fleets[1].planes[0], { progress: 26, shield: true });
    game.fleets[1].planes[1].progress = 27;
    Object.assign(game, { die: 1, step: 'choose' });
    return game.select('pulse') && game.move(0) && !game.fleets[1].planes[0].shield
      && game.fleets[1].planes[0].progress === 26 && game.fleets[1].planes[1].progress === -1 && game.hits === 1;
  });
  check('weather', 'Headwind pushes aircraft back unless shielded.', game => {
    game.reset(1);
    game.fleets[0].planes[0].progress = 3;
    Object.assign(game, { die: 1, step: 'choose' });
    return game.options()[0].to === 2 && game.select('shield') && game.move(0)
      && game.fleets[0].planes[0].progress === 4 && !game.fleets[0].planes[0].shield;
  });
  check('finish', 'Overshoots bounce back, and landing the full fleet wins.', game => {
    game.reset(0);
    game.fleets[0].planes[0].progress = FINISH;
    game.fleets[0].planes[1].progress = FINISH - 1;
    Object.assign(game, { die: 3, step: 'choose' });
    if (game.options()[0].to !== FINISH - 2) return false;
    game.die = 1;
    game.move(1);
    game.update(1);
    return game.getState().result === 'win' && game.getStats().landed === 2;
  });
  check('rival', 'Ember completes a winning move through its ordinary turn.', game => {
    game.reset(0);
    game.fleets[1].planes[0].progress = FINISH;
    game.fleets[1].planes[1].progress = FINISH - 6;
    game.turn = 1;
    for (let i = 0; i < 70; i++) game.update(0.04);
    return game.getState().result === 'loss';
  });
  check('clock', 'Stats reads leave the tick unchanged and pausing freezes it.', game => {
    game.reset(0);
    game.update(0.016);
    game.phase = 'paused';
    game.update(0.016);
    return game.getStats().tick === 1 && game.getStats().tick === 1 && game.getState().phase === 'paused';
  });
  return output;
}
