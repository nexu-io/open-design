const PASTURE_NOTES = [523.25, 587.33, 659.25, 783.99, 880, 987.77, 1046.5, 1174.66];

export class PastureAudio {
  constructor() {
    this.context = null;
    this.bus = null;
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        const limiter = this.context.createDynamicsCompressor();
        limiter.threshold.value = -16;
        this.bus = this.context.createGain();
        this.bus.gain.value = 0.48;
        this.bus.connect(limiter).connect(this.context.destination);
      }
      if (this.context.state === 'suspended') void this.context.resume().catch(() => {});
    } catch {
      this.context = null;
      this.bus = null;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.bus) this.bus.gain.setTargetAtTime(muted ? 0 : 0.48, this.context.currentTime, 0.025);
  }

  pluck(freq, time, { length = 0.18, volume = 0.15, shape = 'sine', glide = 1 } = {}) {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(freq, time);
    oscillator.frequency.exponentialRampToValueAtTime(freq * glide, time + length * 0.65);
    envelope.gain.setValueAtTime(0.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + length);
    oscillator.connect(envelope).connect(this.bus);
    oscillator.start(time);
    oscillator.stop(time + length + 0.015);
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
    };
  }

  chime(note, time, weight = 1) {
    this.pluck(note, time, { length: 0.27, volume: 0.16 * weight });
    this.pluck(note * 2.76, time + 0.002, { length: 0.105, volume: 0.035 * weight });
  }

  play(type, kind = 0, combo = 1) {
    if (!this.bus || this.muted) return;
    const t = this.context.currentTime + 0.012;
    const note = PASTURE_NOTES[kind];
    if (type === 'pick') {
      this.pluck(234, t, { shape: 'triangle', length: 0.085, glide: 0.56, volume: 0.11 });
      this.pluck(note * 0.75, t + 0.018, { length: 0.12, glide: 1.08, volume: 0.1 });
    } else if (type === 'blocked') {
      this.pluck(154, t, { shape: 'triangle', length: 0.095, glide: 0.65, volume: 0.11 });
    } else if (type === 'triple') {
      const root = note * (0.86 + Math.min(combo, 5) * 0.035);
      [1, 1.26, 1.5].forEach((interval, index) => this.chime(root * interval, t + 0.11 + index * 0.055));
    } else if (type === 'start') {
      [392, 493.88, 587.33].forEach((pitch, index) => this.chime(pitch, t + index * 0.072, 0.62));
    } else if (type === 'win') {
      [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((pitch, index) =>
        this.chime(pitch, t + 0.27 + index * 0.084, 0.85));
    } else if (type === 'loss') {
      [349, 293.66, 196].forEach((pitch, index) => this.pluck(pitch, t + 0.08 + index * 0.095,
        { shape: 'triangle', glide: 0.78, length: 0.29, volume: 0.09 }));
    }
  }
}
