import { COLORS } from './config.js';

export class PopAudio {
  constructor(muted = false) {
    this.muted = muted;
    this.ctx = null;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.ctx) {
        this.ctx = new Audio();
        this.bus = this.ctx.createDynamicsCompressor();
        this.bus.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      this.muted = true;
    }
  }

  voice(at, from, to, length, volume, shape = 'sine') {
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + length * 0.83);
    env.gain.setValueAtTime(0.0001, at);
    env.gain.exponentialRampToValueAtTime(volume, at + 0.009);
    env.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(env).connect(this.bus);
    osc.start(at);
    osc.stop(at + length + 0.01);
  }

  play(type, event = {}) {
    if (this.muted || this.ctx?.state !== 'running') return;
    const at = this.ctx.currentTime + 0.004;
    const pitch = COLORS[event.color]?.tone ?? 659.25;
    switch (type) {
      case 'launch':
        this.voice(at, pitch * 0.48, pitch * 1.25, 0.12, 0.065, 'triangle');
        this.voice(at, 105, 67, 0.09, 0.08);
        break;
      case 'bank':
        this.voice(at, 680, 420, 0.08, 0.048, 'triangle');
        break;
      case 'place':
        this.voice(at, 185, 93, 0.15, 0.10);
        this.voice(at + 0.014, 420, 224, 0.07, 0.026, 'triangle');
        break;
      case 'pop': {
        const amount = Math.min(8, event.popped.length + event.dropped.length);
        const lift = Math.min(event.combo - 1, 4) * 0.065;
        for (let index = 0; index < amount; index++) {
          const note = pitch * (1 + lift) * [1, 1.25, 1.5, 2][index % 4];
          const onset = at + index * 0.034;
          this.voice(onset, note, note * 0.40, 0.15, 0.085, 'triangle');
          this.voice(onset, note * 2.1, note * 0.83, 0.055, 0.027);
        }
        if (event.dropped.length) this.voice(at + 0.11, 188, 48, 0.36, 0.11);
        break;
      }
      case 'pressure':
        this.voice(at, 138, 68, 0.28, 0.16, 'triangle');
        break;
      case 'win':
        [1, 1.25, 1.5, 2].forEach((interval, i) => this.voice(at + i * 0.082, 523.25 * interval, 529 * interval, 0.37, 0.065, 'triangle'));
        break;
      case 'loss':
        [0, 1, 2].forEach((i) => this.voice(at + i * 0.11, 328 / (1 + i * 0.34), 215 / (1 + i * 0.34), 0.24, 0.08, 'triangle'));
        break;
      case 'select':
        this.voice(at, 570, 890, 0.095, 0.045);
        break;
    }
  }
}
