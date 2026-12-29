import { RULES, STAGES, TEAMS, TRACK, trackIndex, safe, location } from './config.js';

export class Game {
  constructor(random = Math.random) {
    this.random = random;
    this.reset(0, 'ready');
  }

  reset(stage, phase = 'playing') {
    this.stage = stage;
    this.level = STAGES[stage];
    this.phase = phase;
    this.order = [0, ...this.level.rivals];
    this.fleets = TEAMS.map((_, team) => Array.from({ length: RULES.fleetSize },
      (_, plane) => this.level.setup?.[team]?.[plane] ?? -1));
    this.turn = 0;
    this.step = 'roll';
    this.die = 0;
    this.timer = 0;
    this.motion = null;
    this.events = [];
    this.tick = 0;
    this.score = 0;
    this.rolls = 0;
    this.captures = 0;
    this.shortcuts = 0;
    this.lastPlane = 0;
    this.notice = '';
  }

  get team() { return this.order[this.turn]; }

  home(team) {
    return this.fleets[team].filter(progress => progress === RULES.finish).length;
  }

  targets(team, progress) {
    if (progress > RULES.approach) return [];
    const index = trackIndex(team, progress);
    if (safe(index)) return [];
    return this.order.filter(rival => rival !== team).flatMap(rival =>
      this.fleets[rival].flatMap((position, plane) => position >= 0 && position <= RULES.approach &&
        trackIndex(rival, position) === index ? [{ team: rival, plane }] : []));
  }

  plan(team, plane, die) {
    const from = this.fleets[team]?.[plane];
    if (!Number.isInteger(die) || die < 1 || die > 6 || from === undefined) return null;
    if (from < 0 && die !== RULES.launch) return null;
    const landing = from < 0 ? 0 : from + die;
    if (landing > RULES.finish) return null;
    const to = RULES.shortcuts[landing] ?? landing;
    const path = Array.from({ length: landing - from }, (_, step) => ({
      progress: from + step + 1, duration: RULES.hopTime,
    }));
    if (to !== landing) path.push({ progress: to, duration: RULES.flightTime, flight: true });
    return { team, plane, from, to, path, launch: from < 0, jump: to - landing, targets: this.targets(team, to) };
  }

  choices() {
    return this.fleets[this.team].flatMap((_, plane) => this.plan(this.team, plane, this.die) ?? []);
  }

  roll() {
    if (this.phase !== 'playing' || this.step !== 'roll') return false;
    const firstRoll = this.team === 0 && this.rolls === 0;
    this.die = (firstRoll && this.level.opening) || 1 + Math.floor(this.random() * 6);
    if (this.team === 0) this.rolls++;
    this.step = 'rolling';
    this.timer = RULES.rollTime;
    this.notice = '';
    this.events.push({ type: 'roll' });
    return true;
  }

  move(plane) {
    if (this.phase !== 'playing' || this.step !== 'choose' || !Number.isInteger(plane)) return false;
    const plan = this.plan(this.team, plane, this.die);
    if (!plan) return false;
    if (this.team === 0) this.lastPlane = plane;
    this.motion = { ...plan, segment: 0, elapsed: 0 };
    this.step = 'moving';
    this.notice = '';
    return true;
  }

  rivalChoice() {
    const options = this.choices();
    if (this.random() > this.level.skill) return options[Math.floor(this.random() * options.length)].plane;
    const value = move => {
      const danger = move.to <= RULES.approach && !safe(trackIndex(move.team, move.to))
        ? this.order.filter(team => team !== move.team).reduce((count, team) =>
          count + this.fleets[team].filter(progress => {
            if (progress < 0 || progress > RULES.approach) return false;
            const distance = (trackIndex(move.team, move.to) - trackIndex(team, progress) + TRACK.length) % TRACK.length;
            return distance > 0 && distance <= 6 && progress + distance <= RULES.approach;
          }).length, 0) : 0;
      return (move.to === RULES.finish ? 70 : 0) + move.targets.length * 35 +
        move.jump * 2 + (move.launch ? 15 : 0) + move.to * 0.18 - danger * 9;
    };
    return options.reduce((best, option) => value(option) > value(best) ? option : best).plane;
  }

  advance(dt) {
    if (this.phase !== 'playing') return;
    this.tick++;
    if (this.step === 'moving') {
      this.advanceMotion(dt);
      return;
    }
    if (this.team === 0 && (this.step === 'roll' || this.step === 'choose')) return;
    this.timer -= dt;
    if (this.timer > 0) return;
    switch (this.step) {
      case 'roll':
        this.roll();
        break;
      case 'rolling':
        if (this.choices().length) {
          this.step = 'choose';
          this.timer = RULES.rivalDelay * 0.6;
        } else {
          this.step = 'pass';
          this.notice = 'No move available';
          this.timer = RULES.passDelay;
        }
        break;
      case 'choose':
        this.move(this.rivalChoice());
        break;
      case 'pass':
        this.endTurn(this.die === RULES.launch);
        break;
    }
  }

  advanceMotion(dt) {
    const move = this.motion;
    move.elapsed += dt;
    while (move.elapsed >= move.path[move.segment].duration) {
      const segment = move.path[move.segment];
      move.elapsed -= segment.duration;
      move.segment++;
      if (move.segment === move.path.length) {
        this.land(move);
        break;
      }
      this.events.push({ type: 'hop' });
    }
  }

  planePosition(team, plane) {
    const move = this.motion;
    if (move?.team !== team || move.plane !== plane) {
      return { point: location(team, plane, this.fleets[team][plane]), lift: 0 };
    }
    const segment = move.path[move.segment];
    const from = location(team, plane, move.path[move.segment - 1]?.progress ?? move.from);
    const to = location(team, plane, segment.progress);
    const t = move.elapsed / segment.duration;
    return {
      point: from.map((value, axis) => value + (to[axis] - value) * t),
      lift: Math.sin(t * Math.PI) * (segment.flight ? 24 : move.launch ? 15 : 6),
      angle: Math.atan2(to[1] - from[1], to[0] - from[0]) + Math.PI / 2,
    };
  }

  land(move) {
    const { team, plane, to, targets, launch, jump } = move;
    this.fleets[team][plane] = to;
    for (const target of targets) this.fleets[target.team][target.plane] = -1;
    this.motion = null;

    const arrived = to === RULES.finish;
    const won = this.home(team) === RULES.fleetSize;
    const points = (launch ? RULES.points.launch : 0) +
      (jump ? (jump > 4 ? RULES.points.express : RULES.points.hop) : 0) +
      targets.length * RULES.points.bump + (arrived ? RULES.points.home : 0);
    if (team === 0) {
      this.score += points + (won ? RULES.points.win : 0);
      this.captures += targets.length;
      this.shortcuts += Number(jump > 0);
    }

    const labels = [];
    if (jump) labels.push(jump > 4 ? 'Express flight' : 'Color jump');
    if (targets.length) labels.push(targets.length > 1 ? `${targets.length} rivals bumped` : 'Rival bumped');
    if (arrived) labels.push('Home safe');
    if (launch) labels.push('Takeoff');
    this.events.push({ type: 'land', team, point: location(team, plane, to), launch, arrived, jump,
      bumps: targets.length, points: team === 0 ? points : 0, label: labels.join(' + ') });

    if (won) {
      this.phase = team === 0 ? 'win' : 'loss';
      this.events.push({ type: this.phase });
    } else {
      this.endTurn(this.die === RULES.launch);
    }
  }

  endTurn(extra) {
    if (!extra) this.turn = (this.turn + 1) % this.order.length;
    this.step = 'roll';
    this.timer = RULES.rivalDelay;
    this.notice = extra ? 'Six earns another roll' : '';
  }
}

export function runSelfTests() {
  const checks = {
    launch() {
      const game = new Game(() => 0);
      game.reset(0);
      if (game.plan(0, 0, 5) || !game.roll() || game.roll()) return false;
      game.advance(0.5);
      if (!game.move(0)) return false;
      game.advance(0.2);
      return game.fleets[0][0] === 0 && game.team === 0;
    },
    shortcuts() {
      const game = new Game();
      game.fleets[0][0] = 13;
      const express = game.plan(0, 0, 3);
      game.fleets[0][0] = 2;
      return express.to === 28 && express.path.at(-1).flight && game.plan(0, 0, 2).to === 8;
    },
    captureAndSafety() {
      const game = new Game();
      game.reset(4);
      game.fleets[0][0] = 9;
      game.fleets[1][0] = 1;
      game.fleets[1][1] = 0;
      const safeMove = game.plan(0, 0, 4);
      game.land(game.plan(0, 0, 5));
      return !safeMove.targets.length && game.fleets[1][0] === -1 &&
        game.fleets[1][1] === 0 && game.captures === 1;
    },
    exactLanding() {
      const game = new Game();
      game.fleets[0][0] = 54;
      return game.plan(0, 0, 3) === null && game.plan(0, 0, 2).to === RULES.finish;
    },
    turnPass() {
      const game = new Game(() => 0);
      game.reset(2);
      game.fleets[0].fill(-1);
      game.roll();
      game.advance(0.5);
      if (game.step !== 'pass') return false;
      game.advance(0.5);
      return game.team === 1 && game.step === 'roll';
    },
    raceResults() {
      return [0, 2].every(team => {
        const game = new Game();
        game.reset(0);
        game.fleets[team] = [56, 56, 56, 55];
        game.land(game.plan(team, 3, 1));
        return game.phase === (team === 0 ? 'win' : 'loss');
      });
    },
    liveTick() {
      const game = new Game();
      game.advance(0.02);
      if (game.tick !== 0) return false;
      game.reset(0);
      game.advance(0.02);
      game.phase = 'paused';
      game.advance(0.02);
      return game.tick === 1;
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = Boolean(check());
      return [name, { pass, detail: pass ? 'Verified on an isolated game.' : 'Unexpected game state.' }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}
