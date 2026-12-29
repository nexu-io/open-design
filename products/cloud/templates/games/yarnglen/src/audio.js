const C = 261.63;
const D = 293.66;
const E = 329.63;
const G = 392;
const A = 440;

export class YarnAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const Context = window.AudioContext ?? window.webkitAudioContext;
    if (!Context) return;
    try {
      if (!this.ctx) {
        this.ctx = new Context();
        this.output = this.ctx.createGain();
        this.output.gain.value = .64;
        this.output.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      this.ctx = null;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.setTargetAtTime(muted ? 0 : .64, this.ctx.currentTime, .015);
    if (!muted) this.unlock();
  }

  pluck(frequency, time, duration = .25, volume = .075, soft = false) {
    const { ctx, output } = this;
    // The body and bright just-intonation partial decay at different rates, like a plucked thread.
    for (const [multiple, strength, decay] of [[1, 1, 1], [2.005, .35, .65], [3.01, .15, .35]]) {
      const osc = ctx.createOscillator();
      const envelope = ctx.createGain();
      const end = time + duration * decay;
      osc.type = multiple === 1 && !soft ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(frequency * multiple * 1.014, time);
      osc.frequency.exponentialRampToValueAtTime(frequency * multiple, time + .025);
      envelope.gain.setValueAtTime(.0001, time);
      envelope.gain.exponentialRampToValueAtTime(volume * strength, time + .007);
      envelope.gain.exponentialRampToValueAtTime(.0001, end);
      osc.connect(envelope);
      envelope.connect(output);
      osc.start(time);
      osc.stop(end + .01);
    }
  }

  play(event) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime + .012;
    const melody = (notes, space, length, strength) =>
      notes.forEach((note, i) => this.pluck(note, t + i * space, length, strength, true));
    switch (event.type) {
      case 'start': melody([C, E, G, C * 2], .083, .32, .09); break;
      case 'step': this.pluck((event.x + event.z) % 2 ? C * .5 : G * .5, t, .12, .04, true); break;
      case 'stitch':
        this.pluck(event.cost === 2 ? C * .5 : G * .5, t, .24, .12);
        this.pluck(E, t + .042, .21, .052, true);
        break;
      case 'spool': melody([E, A, C * 2], .05, .25, .076); break;
      case 'bloom': melody(event.combo > 1 ? [G, A, E * 2, G * 2] : [C, G, D * 2, E * 2], .068, .40, .082); break;
      case 'blocked': this.pluck(115, t, .13, .058); break;
      case 'rewind': melody([A, G, E, G], .047, .21, .064); break;
      case 'loss': melody([E, D, A * .5], .132, .47, .075); break;
      case 'win':
        melody([C, G, A, C * 2, E * 2, G * 2], .085, .51, .091);
        this.pluck(C * .5, t + .34, .64, .1, true);
        break;
    }
  }
}
