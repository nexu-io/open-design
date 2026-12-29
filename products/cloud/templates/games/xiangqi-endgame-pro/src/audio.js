export class XiangqiAudio {
  constructor() {
    this.enabled = true;
    this.context = null;
    this.output = null;
  }

  unlock() {
    if (!this.enabled) return;
    try {
      if (!this.context) {
        const Context = window.AudioContext || window.webkitAudioContext;
        if (!Context) return;
        this.context = new Context();
        this.output = this.context.createGain();
        this.output.gain.value = .62;
        this.output.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.output) this.output.gain.setTargetAtTime(this.enabled ? .62 : 0, this.context.currentTime, .012);
    if (this.enabled) this.unlock();
    return this.enabled;
  }

  // Inharmonic partials emulate a polished wooden piece ringing against the board.
  wood(at, pitch, strength) {
    for (const [ratio, level, decay] of [[1,.31,.12],[1.68,.15,.052],[3.19,.11,.026],[5.71,.04,.014]]) {
      this.partial(at, pitch * ratio, strength * level, decay, true);
    }
  }

  partial(at, frequency, volume, duration, falling = false) {
    const ctx = this.context;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.setValueAtTime(frequency, at);
    if (falling) osc.frequency.exponentialRampToValueAtTime(frequency * .79, at + duration);
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + .004);
    gain.gain.exponentialRampToValueAtTime(.0001, at + duration);
    osc.connect(gain);
    gain.connect(this.output);
    osc.start(at);
    osc.stop(at + duration + .004);
  }

  pluck(at, frequency, volume, duration) {
    for (const [ratio, level, decay] of [[1,1,1],[2,.28,.62],[3,.13,.33],[5,.07,.15]]) {
      this.partial(at, frequency * ratio, volume * level, duration * decay);
    }
  }

  play(event) {
    if (!this.enabled || !this.context || this.context.state !== 'running') return;
    const now = this.context.currentTime + .006;
    switch (event.type) {
      case 'select':
        this.wood(now, 670, .3);
        break;
      case 'move':
        this.wood(now, event.side === 'r' ? 320 : 245, event.captured ? .82 : .52);
        if (event.captured) this.wood(now + .041, 175, .64);
        if (event.check) {
          this.pluck(now + .07, 523.25, .13, .34);
          this.pluck(now + .15, 783.99, .1, .39);
        }
        break;
      case 'hint':
        this.pluck(now, 587.33, .13, .32);
        this.pluck(now + .11, 880, .09, .34);
        break;
      case 'start':
        [293.66, 440, 587.33].forEach((f, i) => this.pluck(now + i * .075, f, .09, .44));
        break;
      case 'win':
        [293.66, 440, 523.25, 587.33, 880].forEach((f, i) => this.pluck(now + i * .092, f, .15, .62));
        this.wood(now + .26, 140, .55);
        break;
      case 'loss':
        this.wood(now, 195, .34);
        this.pluck(now + .09, 349.23, .1, .34);
        this.pluck(now + .24, 261.63, .1, .38);
        break;
    }
  }
}
