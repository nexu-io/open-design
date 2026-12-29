export class ReefAudio {
  constructor() {
    this.context = null;
    this.output = null;
    this.muted = false;
    this.lastCurrent = -Infinity;
  }

  unlock() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext || this.muted) return;
    if (!this.context) {
      this.context = new AudioContext();
      this.output = this.context.createGain();
      this.output.gain.value = .34;
      this.output.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  mute(muted) {
    this.muted = muted;
    if (!muted) this.unlock();
    if (!this.output) return;
    this.output.gain.setTargetAtTime(muted ? 0 : .34, this.context.currentTime, .02);
  }

  bubble(at, start, end, duration, volume, shape = 'sine') {
    const ctx = this.context;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(start, at);
    oscillator.frequency.exponentialRampToValueAtTime(end, at + duration * .78);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .015);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(at);
    oscillator.stop(at + duration + .01);
  }

  react(events) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    for (const event of events) {
      switch (event.type) {
        case 'collect': {
          const pitch = (event.gold ? 640 : 380) * 1.14 ** (event.combo - 1);
          this.bubble(now, pitch * .66, pitch, .12, .28, 'triangle');
          this.bubble(now + .044, pitch * 1.32, pitch * 1.19, .12, .13);
          break;
        }
        case 'evolve':
          [392, 523, 659, 784].forEach((pitch, i) => this.bubble(now + i * .074, pitch * .72, pitch, .25, .17));
          break;
        case 'hit':
          this.bubble(now, 158, 59, .3, .4, 'triangle');
          this.bubble(now + .032, 85, 48, .3, .38);
          break;
        case 'start':
          [146, 220, 329].forEach((pitch, i) => this.bubble(now + i * .075, pitch * .69, pitch, .27, .18));
          break;
        case 'win':
          [523, 659, 784, 1047].forEach((pitch, i) => {
            this.bubble(now + .09 + i * .095, pitch * .96, pitch, .32, .19, 'triangle');
            this.bubble(now + .12 + i * .095, pitch * .5, pitch * .5, .33, .11);
          });
          break;
        case 'loss':
          [261, 196, 131].forEach((pitch, i) => this.bubble(now + .13 + i * .11, pitch, pitch * .67, .29, .18));
          break;
      }
    }
  }

  drift(elapsed) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    if (now - this.lastCurrent < 3.5) return;
    const notes = [73.4, 98, 82.4, 110];
    const note = notes[Math.floor(elapsed / 3.5) % notes.length];
    this.lastCurrent = now;
    this.bubble(now, note * .93, note, 1.9, .085);
    this.bubble(now + .2, note * 2, note * 1.87, 1.35, .03);
  }
}
