export class OrbitalAudio {
  muted = false;

  unlock() {
    if (this.muted || !window.AudioContext) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        const master = this.context.createGain();
        master.gain.value = .52;
        master.connect(this.context.destination);
        this.master = master;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // A blocked audio device leaves the game playable.
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : .52, this.context.currentTime, .012);
    if (!muted) this.unlock();
  }

  pulse(offset, from, to, duration, volume, wave = 'sine') {
    const ctx = this.context;
    const at = ctx.currentTime + offset;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .012);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    oscillator.connect(envelope).connect(this.master);
    oscillator.start(at);
    oscillator.stop(at + duration + .01);
  }

  play(type, side, combo) {
    if (!this.context || this.muted) return;
    switch (type) {
      case 'start':
        this.pulse(0, 150, 600, .34, .12, 'triangle');
        this.pulse(.14, 300, 900, .29, .08);
        break;
      case 'flip':
        this.pulse(0, side === 'rival' ? 405 : 620, side === 'rival' ? 175 : 310, .092, .12, 'triangle');
        this.pulse(.02, 1260, 920, .09, .033);
        break;
      case 'match': {
        const root = side === 'player' ? 440 * 2 ** (Math.min(combo - 1, 5) / 12) : 330;
        [1, 1.5, 2, 2.5].forEach((ratio, i) => this.pulse(i * .056, root * ratio, root * ratio * .994, .32, .13 - i * .019));
        break;
      }
      case 'timeout':
      case 'miss':
        this.pulse(0, 233, 126, .18, .13, 'triangle');
        this.pulse(.08, 144, 72, .23, .10);
        break;
      case 'victory':
        [392, 494, 587, 784, 988].forEach((note, i) => this.pulse(.22 + i * .10, note, note * .998, .55, .13, 'triangle'));
        break;
      case 'gameover':
        [349, 294, 220].forEach((note, i) => this.pulse(.24 + i * .115, note, note * .89, .40, .14, 'triangle'));
        break;
    }
  }
}
