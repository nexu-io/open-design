import { STAGES } from './config.js';

const SWAP_DELAY = .48;
const SHOW_PAIR = .48;
const SHOW_MISS = .88;
const MAX_STEP = .05;

export class Duel {
  constructor(random = Math.random) {
    this.random = random;
    this.level = 0;
    this.events = [];
    this.home();
  }

  get stage() { return STAGES[this.level]; }
  get canFlip() { return this.phase === 'playing' && this.step === 'pick' && this.side === 'player'; }

  select(level) {
    if (this.phase !== 'title' || !Number.isInteger(level) || !STAGES[level]) return false;
    this.level = level;
    return true;
  }

  start() {
    const deck = Array.from({ length: this.stage.pairs * 2 }, (_, index) => index % this.stage.pairs);
    for (let index = deck.length - 1; index > 0; index--) {
      const other = Math.floor(this.random() * (index + 1));
      [deck[index], deck[other]] = [deck[other], deck[index]];
    }
    this.cards = deck.map(symbol => ({ symbol, owner: null }));
    this.memory = new Map();
    this.selected = [];
    this.score = { player: 0, rival: 0 };
    this.moves = 0;
    this.streak = 0;
    this.bestCombo = 0;
    this.tick = 0;
    this.elapsed = 0;
    this.events.length = 0;
    this.side = 'player';
    this.phase = 'playing';
    this.step = 'preview';
    this.wait = this.stage.preview;
    this.clock = this.stage.turn;
  }

  home() {
    this.phase = 'title';
    this.events.length = 0;
    this.cards = [];
    this.score = { player: 0, rival: 0 };
    this.moves = 0;
    this.streak = 0;
    this.bestCombo = 0;
    this.tick = 0;
    this.elapsed = 0;
  }

  pause() {
    if (this.phase !== 'playing') return false;
    this.phase = 'paused';
    return true;
  }

  resume() {
    if (this.phase !== 'paused') return false;
    this.phase = 'playing';
    return true;
  }

  next() {
    if (this.phase !== 'victory' || this.level + 1 >= STAGES.length) return false;
    this.level++;
    this.start();
    return true;
  }

  flip(index) { return this.canFlip && this.reveal(index); }

  reveal(index) {
    const card = this.cards[index];
    if (!Number.isInteger(index) || !card || card.owner || this.selected.includes(index)) return false;
    this.selected.push(index);
    this.memory.set(index, card.symbol);
    this.events.push({ type: 'flip', side: this.side, index });
    if (this.selected.length === 2) {
      const [first, second] = this.selected;
      this.matched = this.cards[first].symbol === this.cards[second].symbol;
      this.step = 'resolve';
      this.wait = this.matched ? SHOW_PAIR : SHOW_MISS;
      if (this.side === 'player') this.moves++;
    }
    return true;
  }

  setTurn(side) {
    this.side = side;
    this.selected = [];
    this.clock = this.stage.turn;
    this.step = side === 'player' ? 'pick' : 'think';
    this.wait = this.stage.delay;
  }

  handOff() {
    this.selected = [];
    this.step = 'swap';
    this.wait = SWAP_DELAY;
  }

  resolve() {
    const indices = this.selected;
    if (!this.matched) {
      if (this.side === 'player') this.streak = 0;
      this.events.push({ type: 'miss', side: this.side, indices });
      this.handOff();
      return;
    }
    for (const index of indices) {
      this.cards[index].owner = this.side;
      this.memory.delete(index);
    }
    this.score[this.side]++;
    if (this.side === 'player') {
      this.streak++;
      this.bestCombo = Math.max(this.bestCombo, this.streak);
    }
    this.events.push({ type: 'match', side: this.side, indices, combo: this.streak });
    this.selected = [];
    if (this.score.player + this.score.rival === this.stage.pairs) {
      this.phase = this.score.player > this.score.rival ? 'victory' : 'gameover';
      this.events.push({ type: this.phase });
    } else {
      this.setTurn(this.side);
    }
  }

  rivalPick() {
    const hidden = this.cards.flatMap((card, index) => !card.owner && !this.selected.includes(index) ? [index] : []);
    if (this.random() < this.stage.memory) {
      const known = hidden.filter(index => this.memory.has(index));
      if (this.selected.length) {
        const match = known.find(index => this.memory.get(index) === this.memory.get(this.selected[0]));
        if (match !== undefined) return match;
      } else {
        const seen = new Map();
        for (const index of known) {
          const symbol = this.memory.get(index);
          if (seen.has(symbol)) return index;
          seen.set(symbol, index);
        }
      }
      const unknown = hidden.filter(index => !this.memory.has(index));
      if (unknown.length) return unknown[Math.floor(this.random() * unknown.length)];
    }
    return hidden[Math.floor(this.random() * hidden.length)];
  }

  update(dt) {
    if (this.phase !== 'playing' || !(dt > 0)) return;
    const step = Math.min(dt, MAX_STEP);
    this.tick++;
    this.elapsed += step;
    if (this.step === 'pick') {
      this.clock = Math.max(0, this.clock - step);
      if (this.clock === 0) {
        this.streak = 0;
        this.events.push({ type: 'timeout', side: this.side, indices: this.selected });
        this.handOff();
      }
      return;
    }
    this.wait -= step;
    if (this.wait > 0) return;
    switch (this.step) {
      case 'preview': this.setTurn('player'); break;
      case 'resolve': this.resolve(); break;
      case 'swap': this.setTurn(this.side === 'player' ? 'rival' : 'player'); break;
      case 'think':
        this.reveal(this.rivalPick());
        if (this.step === 'think') this.wait = this.stage.delay * .72;
        break;
    }
  }

  faceUp(index) {
    return this.step === 'preview' || this.selected.includes(index) || !!this.cards[index].owner;
  }
}

export function runSelfTests() {
  const advance = (duel, seconds) => {
    for (let i = 0; i < Math.ceil(seconds / .04); i++) duel.update(.04);
  };
  const begin = (level = 0) => {
    const duel = new Duel(() => .02);
    duel.select(level);
    duel.start();
    advance(duel, duel.stage.preview + .05);
    return duel;
  };
  const pairOf = (duel, symbol) => duel.cards.flatMap((card, index) => card.symbol === symbol ? [index] : []);
  const checks = {
    'Ten valid decks': () => STAGES.length === 10 && STAGES.every((stage, level) => {
      const duel = begin(level);
      return duel.cards.length === stage.pairs * 2
        && Array.from({ length: stage.pairs }, (_, symbol) => pairOf(duel, symbol).length).every(count => count === 2);
    }),
    'Preview and duplicate input guard': () => {
      const duel = new Duel();
      duel.start();
      if (duel.flip(0) || !duel.faceUp(0)) return false;
      advance(duel, duel.stage.preview + .05);
      return !duel.faceUp(0) && duel.flip(0) && !duel.flip(0) && !duel.flip(-1);
    },
    'Claimed pair keeps the turn': () => {
      const duel = begin();
      const [first, second] = pairOf(duel, 0);
      if (!duel.flip(first) || !duel.flip(second) || duel.flip(pairOf(duel, 1)[0])) return false;
      advance(duel, .55);
      return duel.canFlip && duel.score.player === 1 && !duel.flip(first);
    },
    'Mismatch hands control to the rival': () => {
      const duel = begin();
      duel.flip(pairOf(duel, 0)[0]);
      duel.flip(pairOf(duel, 1)[0]);
      advance(duel, SHOW_MISS + SWAP_DELAY + .05);
      if (duel.side !== 'rival' || duel.canFlip || duel.selected.length !== 0) return false;
      advance(duel, duel.stage.delay + .08);
      return duel.selected.length === 1 && !duel.flip(0);
    },
    'Pause freezes the simulation': () => {
      const duel = begin();
      const { tick, clock } = duel;
      duel.pause();
      advance(duel, 2);
      if (duel.tick !== tick || duel.clock !== clock || duel.flip(0)) return false;
      duel.resume();
      advance(duel, duel.stage.turn + .08);
      return duel.tick > tick && duel.step === 'swap';
    },
    'A board sweep wins and advances': () => {
      const duel = begin();
      for (let symbol = 0; symbol < duel.stage.pairs; symbol++) {
        pairOf(duel, symbol).forEach(index => duel.flip(index));
        advance(duel, .56);
      }
      return duel.phase === 'victory' && duel.bestCombo === 3 && duel.next() && duel.level === 1 && duel.tick === 0;
    },
    'Rival sweep ends the round': () => {
      const duel = begin();
      duel.cards.forEach((card, index) => duel.memory.set(index, card.symbol));
      duel.setTurn('rival');
      advance(duel, 8);
      return duel.phase === 'gameover' && duel.score.rival === 3 && !duel.next();
    },
  };
  return Object.fromEntries(Object.entries(checks).map(([name, check]) => {
    try {
      const pass = check();
      return [name, { pass, detail: pass ? 'Verified in an isolated duel.' : 'Unexpected duel state.' }];
    } catch (error) {
      return [name, { pass: false, detail: error.message }];
    }
  }));
}
