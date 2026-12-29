import { POUR_TIME } from './config.js';

const pitches = { P: 440, R: 523.25, A: 587.33, T: 659.25, B: 392, N: 349.23, L: 493.88, C: 698.46 };

export class PotionAudio {
  unlock() {
    if (!window.AudioContext) return;
    if (!this.context) {
      this.context = new AudioContext();
      this.output = this.context.createGain();
      this.output.gain.value = .46;
      this.output.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  tone(from, to, delay, duration, volume, type = 'sine') {
    const context = this.context;
    if (context?.state !== 'running') return;
    const time = context.currentTime + delay;
    const wave = context.createOscillator();
    const envelope = context.createGain();
    wave.type = type;
    wave.frequency.setValueAtTime(from, time);
    wave.frequency.exponentialRampToValueAtTime(to, time + duration);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + Math.min(.014, duration / 4));
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    wave.connect(envelope).connect(this.output);
    wave.start(time);
    wave.stop(time + duration);
  }

  cancel() {
    if (!this.context) return;
    this.output.disconnect();
    this.output = this.context.createGain();
    this.output.gain.value = .46;
    this.output.connect(this.context.destination);
  }

  play(kind, data = {}) {
    const pitch = pitches[data.color] ?? 440;
    if (kind === 'pour') {
      // Small rising bubbles create a pitched trickle beneath the pour.
      const bubbles = 4 + data.amount;
      for (let i = 0; i < bubbles; i++) {
        const frequency = pitch * (.55 + (i % 3) * .08);
        this.tone(frequency, frequency * 1.55, POUR_TIME * .29 + i * .36 / bubbles, .087, .085);
      }
    } else if (kind === 'land') {
      this.tone(pitch * .66, pitch * .52, 0, .13, .09);
      if (data.completed) {
        this.tone(pitch * 2, pitch * 1.99, .04, .29, .08);
        this.tone(pitch * 3, pitch * 2.99, .095, .27, .033);
      }
    } else if (kind === 'select' && data.index >= 0) {
      this.tone(590, 630, 0, .09, .055);
      this.tone(1740, 1690, 0, .035, .017);
    } else if (kind === 'reject') {
      this.tone(196, 147, 0, .12, .055, 'triangle');
    } else if (kind === 'undo') {
      this.tone(510, 270, 0, .17, .061);
    } else if (kind === 'victory') {
      [523.25, 659.25, 783.99, 1046.50].forEach((note, i) =>
        this.tone(note, note * .998, .09 + i * .095, .36, .08, 'triangle'));
    }
  }
}
