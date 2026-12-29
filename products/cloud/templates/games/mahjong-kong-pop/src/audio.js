export class MahjongAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!this.context) {
      this.context = new Context();
      this.output = this.context.createGain();
      this.output.gain.value = .55;
      this.output.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  mute() {
    this.muted = !this.muted;
    if (this.output) this.output.gain.value = this.muted ? 0 : .55;
    return this.muted;
  }

  partial(frequency, at, duration, amplitude, end = frequency) {
    const { context, output } = this;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.frequency.setValueAtTime(frequency, at);
    oscillator.frequency.exponentialRampToValueAtTime(end, at + duration);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(amplitude, at + .004);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    oscillator.connect(envelope).connect(output);
    oscillator.start(at);
    oscillator.stop(at + duration + .01);
  }

  porcelain(frequency, at, volume = 1) {
    this.partial(frequency, at, .12, .18 * volume, frequency * .91);
    this.partial(frequency * 2.83, at, .055, .075 * volume);
    this.partial(frequency * 4.19, at + .009, .035, .042 * volume);
  }

  strike(kind, value = 0) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    if (kind === 'tile') {
      this.porcelain(470 + (value % 9) * 29, now, .65);
      return;
    }
    if (kind === 'undo' || kind === 'loss') {
      this.porcelain(390, now, .65);
      this.porcelain(288, now + .09, .6);
      return;
    }
    const notes = {
      Chow: [392, 494, 587], Pong: [349, 523, 698], Kong: [294, 440, 587, 784],
      start: [392, 523], win: [392, 494, 587, 784, 988], hint: [523, 659],
    }[kind];
    if (!notes) return;
    notes.forEach((pitch, i) => this.porcelain(pitch * (1 + value * .035), now + i * .073));
    if (kind === 'Kong' || kind === 'win') {
      this.partial(104, now + .06, .65, .13, 91);
      this.partial(238, now + .06, .38, .075, 220);
      this.partial(417, now + .07, .32, .04);
    }
  }
}
