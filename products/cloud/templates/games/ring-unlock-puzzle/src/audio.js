export class MechanismAudio {
  constructor() {
    this.muted = false;
    this.lastRatchet = -Infinity;
  }

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || this.muted) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = 0.57;
        this.output.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // The puzzle remains playable when audio is unavailable.
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.value = muted ? 0 : 0.57;
  }

  strike(frequency, decay, strength, offset = 0, type = 'sine', end = frequency) {
    const ctx = this.context;
    if (this.muted || !ctx || ctx.state !== 'running') return;
    const time = ctx.currentTime + offset;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + decay);
    envelope.gain.setValueAtTime(0.0001, time);
    envelope.gain.exponentialRampToValueAtTime(strength, time + 0.003);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + decay);
    oscillator.connect(envelope);
    envelope.connect(this.output);
    oscillator.start(time);
    oscillator.stop(time + decay + 0.01);
  }

  ratchet(id) {
    const now = performance.now();
    if (now - this.lastRatchet < 34) return;
    this.lastRatchet = now;
    this.strike(1080 + id * 108, 0.028, 0.05, 0, 'triangle', 630);
    this.strike(2420 + id * 91, 0.014, 0.019);
  }

  release(id, combo) {
    const base = 370 * 2 ** ((id + Math.min(combo, 6)) / 12);
    this.strike(182, 0.1, 0.21, 0, 'triangle', 97);
    this.strike(base * 2.76, 0.14, 0.11, 0.025);
    this.strike(base * 1.5, 0.34, 0.16, 0.05);
    this.strike(base * 3.97, 0.24, 0.045, 0.058);
  }

  blocked() {
    this.strike(240, 0.08, 0.14, 0, 'triangle', 110);
    this.strike(715, 0.037, 0.05, 0.043, 'triangle');
  }

  finish(won) {
    if (!won) {
      this.strike(283, 0.32, 0.17, 0, 'triangle', 106);
      return;
    }
    [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => {
      this.strike(frequency, 0.55, 0.13, index * 0.092);
      this.strike(frequency * 2.72, 0.19, 0.036, index * 0.092);
    });
  }
}
