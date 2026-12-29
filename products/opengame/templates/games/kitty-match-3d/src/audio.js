const PENTATONIC = [392, 440, 494, 587, 659, 784];

export class KittyAudio {
  muted = false;

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      this.context = new Audio();
      this.bus = this.context.createGain();
      this.bus.gain.value = .52;
      this.bus.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') void this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (!this.context) return;
    this.bus.gain.setTargetAtTime(muted ? 0 : .52, this.context.currentTime, .025);
  }

  note(freq, delay, length, volume, bend = 1, shape = 'sine') {
    const start = this.context.currentTime + delay;
    const voice = this.context.createOscillator();
    const envelope = this.context.createGain();
    voice.type = shape;
    voice.frequency.setValueAtTime(freq, start);
    voice.frequency.exponentialRampToValueAtTime(freq * bend, start + length * .75);
    envelope.gain.setValueAtTime(.001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, start + length);
    voice.connect(envelope).connect(this.bus);
    voice.start(start);
    voice.stop(start + length + .01);
  }

  play(kind, index = 0) {
    if (this.muted || !this.context) return;
    if (kind === 'pick') {
      const freq = PENTATONIC[index % PENTATONIC.length];
      this.note(freq, 0, .115, .16, 1.23, 'triangle');
      this.note(freq * 2, .016, .08, .04, 1.12);
    } else if (kind === 'match') {
      const root = 440 * 2 ** ((index - 1) / 12);
      [1, 1.25, 1.50, 2].forEach((ratio, i) => {
        this.note(root * ratio, .051 * i, .25, .14, 1, i % 2 ? 'sine' : 'triangle');
        this.note(root * ratio * 2.01, .051 * i, .15, .042);
      });
    } else if (kind === 'start' || kind === 'victory') {
      const tune = kind === 'victory' ? [392, 494, 587, 784, 988, 1175] : [392, 494, 587];
      tune.forEach((freq, i) => this.note(freq, .071 * i, .24, .145, 1.005, 'triangle'));
    } else if (kind === 'gameover') {
      [330, 294, 220].forEach((freq, i) => this.note(freq, i * .10, .23, .105, .98, 'triangle'));
    } else if (kind === 'undo') {
      this.note(330, 0, .21, .14, 1.55, 'triangle');
    } else {
      this.note(176, 0, .13, .10, .76, 'triangle');
      this.note(107, .016, .072, .05, .82);
    }
  }
}
