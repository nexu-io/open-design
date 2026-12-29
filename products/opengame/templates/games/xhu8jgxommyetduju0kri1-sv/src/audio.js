const SCALE = [392, 466.16, 523.25, 587.33, 698.46, 783.99, 932.33];

export class ArenaAudio {
  constructor() {
    this.muted = false;
    this.engine = null;
  }

  unlock() {
    try {
      if (!this.context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = this.muted ? 0 : .42;
        this.output.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Sound is optional on devices with Web Audio disabled.
    }
  }

  mute(muted) {
    this.muted = muted;
    if (this.context && this.output) {
      this.output.gain.setTargetAtTime(muted ? 0 : .42, this.context.currentTime, .02);
    }
  }

  sweep(from, to, duration, volume, type, delay = 0) {
    const { context, output } = this;
    if (!output || context.state !== 'running' || this.muted) return;
    const start = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + duration);
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + .012);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + duration);
    oscillator.connect(envelope).connect(output);
    oscillator.start(start);
    oscillator.stop(start + duration + .02);
  }

  play(event, combo = 1) {
    switch (event) {
      case 'eat': {
        const base = SCALE[Math.min(combo - 1, SCALE.length - 1)];
        this.sweep(base * .8, base, .11, .17, 'triangle');
        this.sweep(base * 2.02, base * 2, .19, .045, 'sine', .021);
        break;
      }
      case 'start':
        this.sweep(160, 390, .12, .15, 'triangle');
        this.sweep(390, 585, .17, .12, 'sine', .08);
        break;
      case 'crash':
        this.sweep(175, 38, .42, .29, 'sawtooth');
        this.sweep(75, 30, .48, .30, 'sine', .025);
        this.sweep(882, 114, .22, .08, 'triangle');
        break;
      case 'win':
        [392, 523.25, 587.33, 783.99].forEach((note, i) => {
          this.sweep(note, note, .34, .13, 'triangle', i * .085);
          this.sweep(note * 2, note * 2, .24, .04, 'sine', i * .085 + .015);
        });
        break;
    }
  }

  boost(active) {
    const { context, output } = this;
    if (!output || context.state !== 'running' || Boolean(this.engine) === active) return;
    const now = context.currentTime;
    if (active) {
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      const filter = context.createBiquadFilter();
      oscillator.type = 'sawtooth';
      oscillator.frequency.setValueAtTime(47, now);
      oscillator.frequency.exponentialRampToValueAtTime(89, now + .36);
      filter.type = 'lowpass';
      filter.frequency.value = 220;
      envelope.gain.setValueAtTime(.0001, now);
      envelope.gain.exponentialRampToValueAtTime(.14, now + .14);
      oscillator.connect(filter).connect(envelope).connect(output);
      oscillator.start(now);
      this.engine = { oscillator, envelope };
    } else {
      const { oscillator, envelope } = this.engine;
      envelope.gain.cancelScheduledValues(now);
      envelope.gain.setTargetAtTime(.0001, now, .035);
      oscillator.stop(now + .18);
      this.engine = null;
    }
  }
}
