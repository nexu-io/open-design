import { DIRECTIONS } from './config.js';

const pitches = { R: 392, D: 329.63, L: 293.66, U: 440 };

export class PuzzleAudio {
  constructor(enabled) {
    this.enabled = enabled;
  }

  unlock() {
    if (!this.enabled || !window.AudioContext) return;
    if (!this.context) {
      this.context = new AudioContext();
      const ctx = this.context;
      this.bus = ctx.createGain();
      this.bus.gain.value = 0.64;
      this.bus.connect(ctx.destination);
      this.friction = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.12), ctx.sampleRate);
      const samples = this.friction.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.context) this.bus.gain.setTargetAtTime(this.enabled ? 0.64 : 0, this.context.currentTime, 0.015);
    return this.enabled;
  }

  tone(frequency, time, duration, volume, type = 'sine', landing = frequency) {
    const ctx = this.context;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, time);
    osc.frequency.exponentialRampToValueAtTime(landing, time + duration);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
    osc.connect(gain).connect(this.bus);
    osc.start(time);
    osc.stop(time + duration + 0.01);
  }

  slide(direction, combo) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const ctx = this.context;
    const now = ctx.currentTime;
    const { x, y } = DIRECTIONS[direction];
    const grain = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    grain.buffer = this.friction;
    filter.type = 'bandpass';
    filter.Q.value = 1.7;
    filter.frequency.setValueAtTime(x ? 980 : 720, now);
    filter.frequency.exponentialRampToValueAtTime(x + y > 0 ? 1900 : 390, now + 0.09);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.23, now + 0.021);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.115);
    grain.connect(filter).connect(gain).connect(this.bus);
    grain.start(now);
    const pitch = pitches[direction];
    this.tone(pitch * 1.18, now + 0.086, 0.12, 0.11, 'triangle', pitch);
    if (combo > 0) {
      const chime = pitch * (1.5 + 0.12 * Math.min(combo, 5));
      this.tone(chime, now + 0.14, 0.23, 0.10);
      this.tone(chime * 2, now + 0.145, 0.10, 0.025);
    }
  }

  outcome(won) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const now = this.context.currentTime + 0.24;
    const notes = won ? [392, 493.88, 587.33, 783.99] : [293.66, 220];
    notes.forEach((note, i) => {
      const time = now + i * 0.076;
      this.tone(note, time, 0.36, 0.12, 'triangle');
      if (won) this.tone(note * 2, time, 0.23, 0.033);
    });
  }
}
