const PENTATONIC = [196, 220, 246.94, 293.66, 329.63, 392, 440, 493.88, 587.33];

export class AcademyAudio {
  constructor(enabled) {
    this.enabled = enabled;
  }

  unlock() {
    if (!this.enabled) return;
    try {
      if (!this.context) {
        const Context = window.AudioContext || window.webkitAudioContext;
        if (!Context) return;
        this.context = new Context();
        this.output = this.context.createGain();
        this.output.gain.value = 0.52;
        this.output.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.enabled = false;
    }
  }

  voice(frequency, at, duration, strength, color = 'sine', bend = 1) {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = color;
    oscillator.frequency.setValueAtTime(frequency * bend, at);
    oscillator.frequency.exponentialRampToValueAtTime(frequency, at + 0.07);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(strength, at + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    oscillator.connect(envelope);
    envelope.connect(this.output);
    oscillator.start(at);
    oscillator.stop(at + duration + 0.02);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  }

  pluck(degree, at, strength = 0.16) {
    const note = PENTATONIC[degree];
    this.voice(note, at, 0.72, strength, 'triangle', 1.028);
    this.voice(note * 2.01, at, 0.29, strength * 0.32);
    this.voice(note * 3.02, at, 0.12, strength * 0.16);
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (enabled) this.unlock();
    if (this.output) this.output.gain.setTargetAtTime(enabled ? 0.52 : 0.0001, this.context.currentTime, 0.02);
  }

  play(type, streak = 0, words = 0) {
    if (!this.enabled || !this.context || this.context.state === 'closed') return;
    const now = this.context.currentTime + 0.012;
    if (type === 'wrong' || type === 'gameover') {
      this.voice(142, now, 0.19, 0.17, 'triangle', 1.65);
      this.voice(97, now + 0.055, 0.24, 0.15, 'sine', 1.16);
    } else if (type === 'victory') {
      this.voice(98, now, 1.15, 0.15);
      [0, 2, 4, 5, 8].forEach((note, index) => this.pluck(note, now + index * 0.105, 0.15));
      this.voice(1114, now + 0.44, 0.95, 0.045);
    } else if (type === 'start' || type === 'resume') {
      [0, 3, 5].forEach((note, index) => this.pluck(note, now + index * 0.08, 0.11));
    } else if (type === 'correct') {
      const degree = Math.min(7, Math.max(2, streak + 1));
      this.pluck(degree, now);
      if (words) this.pluck(Math.min(8, degree + 1), now + 0.09, 0.12);
    } else if (type === 'hint') {
      this.pluck(3, now, 0.095);
    } else if (type === 'select') {
      this.voice(530, now, 0.084, 0.055, 'triangle', 1.08);
    }
  }
}
