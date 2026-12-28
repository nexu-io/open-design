export class TowerAudio {
  constructor() {
    this.context = null;
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    try {
      this.context ??= new AudioContext();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Game input remains available without audio.
    }
  }

  tone(from, to, at, duration, volume, wave = 'sine') {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + duration);
    oscillator.connect(envelope).connect(this.context.destination);
    oscillator.start(at);
    oscillator.stop(at + duration);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  }

  play(type, streak = 0) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    if (type === 'miss') {
      this.tone(173, 36, now, 0.42, 0.17, 'triangle');
      this.tone(84, 42, now + 0.035, 0.34, 0.13);
    } else if (type === 'slice') {
      this.tone(980, 170, now, 0.105, 0.045, 'sawtooth');
      this.tone(132, 68, now, 0.115, 0.15);
    } else {
      const intervals = type === 'victory' ? [0, 4, 7, 12]
        : type === 'growth' ? [0, 7, 12]
          : type === 'perfect' ? [0, 7] : [0, 5];
      const pitch = 330 * 2 ** (Math.min(streak, 8) / 12);
      this.tone(165, 76, now, 0.15, 0.15);
      intervals.forEach((interval, index) => {
        const note = pitch * 2 ** (interval / 12);
        this.tone(note, note * 0.996, now + index * 0.057, 0.27, 0.09, 'triangle');
      });
    }
  }
}
