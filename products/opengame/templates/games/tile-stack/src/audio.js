// Short resonant taps, bottle notes and a small plucked harvest fanfare.
export class FarmAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  wake() {
    if (this.muted) return;
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try {
        this.context = new Audio();
        this.bus = this.context.createGain();
        this.bus.gain.value = .36;
        this.bus.connect(this.context.destination);
      } catch {
        this.context = null;
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.bus) {
      const now = this.context.currentTime;
      this.bus.gain.cancelScheduledValues(now);
      this.bus.gain.setTargetAtTime(muted ? 0 : .36, now, .015);
    }
    if (!muted) this.wake();
  }

  partial(frequency, at, duration, gain, shape = 'sine', endFrequency = frequency) {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(frequency, at);
    oscillator.frequency.exponentialRampToValueAtTime(endFrequency, at + duration);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(gain, at + .006);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    oscillator.connect(envelope);
    envelope.connect(this.bus);
    oscillator.start(at);
    oscillator.stop(at + duration + .01);
  }

  pluck(note, at, strength = .24) {
    const root = 440 * 2 ** ((note - 69) / 12);
    this.partial(root, at, .24, strength, 'triangle');
    this.partial(root * 2.02, at, .11, strength * .31);
    this.partial(root * 4.14, at, .044, strength * .1);
  }

  play(type, event = {}) {
    if (this.muted || !this.context || this.context.state === 'closed') return;
    const at = this.context.currentTime + .012;
    switch (type) {
      case 'pick': {
        const root = 195 + event.kind * 13 + event.count * 55;
        this.partial(root * 1.6, at, .077, .27, 'triangle', root);
        this.partial(root * 4.3, at, .039, .10, 'sine', root * 2.9);
        break;
      }
      case 'blocked':
        this.partial(173, at, .09, .18, 'triangle', 92);
        break;
      case 'match':
        [72, 76, 81].forEach((note, i) => this.pluck(note, at + .14 + i * .045));
        break;
      case 'undo':
        [76, 72, 67].forEach((note, i) => this.pluck(note, at + i * .045, .15));
        break;
      case 'pop_out':
        [55, 62, 69].forEach((note, i) => {
          const frequency = 440 * 2 ** ((note - 69) / 12);
          this.partial(frequency, at + i * .054, .124, .24, 'sine', frequency * 1.27);
        });
        break;
      case 'shuffle':
        [62, 68, 65, 73, 77].forEach((note, i) => this.pluck(note, at + i * .037, .14));
        break;
      case 'start':
        [64, 69, 74].forEach((note, i) => this.pluck(note, at + i * .064, .16));
        break;
      case 'victory':
        [72, 76, 79, 84, 83, 84].forEach((note, i) => this.pluck(note, at + .36 + i * .083, .23));
        this.pluck(60, at + .36, .18);
        this.pluck(65, at + .61, .16);
        break;
      case 'gameover':
        [65, 61, 57].forEach((note, i) => this.pluck(note, at + .15 + i * .086, .14));
        break;
    }
  }
}
