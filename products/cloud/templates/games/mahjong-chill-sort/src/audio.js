export class TileAudio {
  constructor(enabled) {
    this.enabled = enabled;
    this.context = null;
  }

  unlock() {
    if (!this.enabled || !window.AudioContext) return;
    try {
      this.context ??= new AudioContext();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  tone(at, frequency, level, decay, type = 'sine', bend = 1) {
    const context = this.context;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, at);
    oscillator.frequency.exponentialRampToValueAtTime(frequency * bend, at + decay);
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.linearRampToValueAtTime(level, at + 0.004);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + decay);
    oscillator.connect(envelope).connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + decay + 0.01);
  }

  play(type, variation = 0) {
    if (!this.enabled || !this.context || this.context.state === 'closed') return;
    const at = this.context.currentTime;
    if (type === 'pick' || type === 'blocked' || type === 'undo') {
      const pitch = type === 'blocked' ? 285 : 510 + variation * 34;
      // Two short resonances give each porcelain strike a core and a bright edge.
      this.tone(at, pitch, 0.067, 0.085, 'triangle', 0.82);
      this.tone(at + 0.003, pitch * 3.21, 0.036, 0.033, 'sine', 0.94);
      return;
    }
    const motifs = {
      start: [293.66, 440, 587.33],
      match: [440, 587.33, 659.25],
      hint: [659.25, 880],
      win: [293.66, 369.99, 440, 587.33, 739.99],
      loss: [440, 369.99, 293.66],
    };
    const shift = type === 'match' ? 1 + Math.min(variation, 6) * 0.023 : 1;
    motifs[type]?.forEach((pitch, index) => {
      const time = at + index * (type === 'win' ? 0.115 : 0.074);
      this.tone(time, pitch * shift, 0.055, 0.28);
      this.tone(time + 0.008, pitch * shift * 2.01, 0.019, 0.12);
    });
  }
}
