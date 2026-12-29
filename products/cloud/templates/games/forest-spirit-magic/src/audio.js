const SCALE = [0, 2, 4, 7, 9];

export class ForestAudio {
  constructor() {
    this.muted = false;
  }

  wake() {
    if (this.muted || !window.AudioContext) return;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.out = this.ctx.createGain();
      this.out.gain.value = .72;
      this.out.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  mute() {
    this.muted = !this.muted;
    this.wake();
    if (this.ctx) this.out.gain.setTargetAtTime(this.muted ? 0 : .72, this.ctx.currentTime, .018);
    return this.muted;
  }

  pluck(note, at, length, volume, brightness = .4) {
    const ctx = this.ctx;
    const pitch = 440 * 2 ** ((note - 69) / 12);
    const string = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const modulation = ctx.createGain();
    const envelope = ctx.createGain();
    string.frequency.value = pitch;
    overtone.frequency.value = pitch * (brightness > .6 ? 2.01 : 3.01);
    modulation.gain.setValueAtTime(pitch * brightness, at);
    modulation.gain.exponentialRampToValueAtTime(pitch * .012, at + length * .7);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .011);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + length);
    overtone.connect(modulation).connect(string.frequency);
    string.connect(envelope).connect(this.out);
    string.start(at);
    overtone.start(at);
    string.stop(at + length);
    overtone.stop(at + length);
  }

  phrase(notes, step, volume, brightness) {
    if (this.muted || !this.ctx || this.ctx.state === 'closed') return;
    const start = this.ctx.currentTime + .012;
    notes.forEach((note, i) => this.pluck(note, start + i * step, .36 + (i % 3) * .08, volume, brightness));
  }

  begin() {
    this.phrase([55, 62, 67, 74], .068, .066, .24);
  }

  event(event) {
    switch (event.kind) {
      case 'cast': {
        const root = 60 + SCALE[event.particles[0].type];
        const notes = event.blooms ? [root, root + 7, root + 12, root + 16, root + 19] :
          event.grows ? [root - 12, root, root + 7, root + 12] : [root, root + 7, root + 9];
        this.phrase(notes, event.blooms ? .041 : .057, .06, event.blooms ? .81 : .38);
        break;
      }
      case 'miss':
        this.phrase([48], .06, .034, .37);
        break;
      case 'revive':
        this.phrase([57, 60, 64], .075, .045, .28);
        break;
      case 'victory':
        this.phrase([55, 62, 67, 71, 74, 79], .11, .073, .54);
        break;
      case 'gameover':
        this.phrase([64, 62, 57, 55], .135, .054, .16);
        break;
    }
  }
}
