export class PinballAudio {
  muted = false;

  unlock() {
    if (this.muted) return;
    try {
      const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Audio) return;
      if (!this.context) {
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = .33;
        const limiter = this.context.createDynamicsCompressor();
        this.output.connect(limiter).connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Audio can be unavailable in a restricted preview.
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.setValueAtTime(muted ? 0 : .33, this.context.currentTime);
    if (!muted) this.unlock();
  }

  tone(frequency, end, duration, volume, shape = 'sine', delay = 0) {
    const context = this.context;
    const start = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(end, start + duration);
    envelope.gain.setValueAtTime(.001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + Math.min(.008, duration / 4));
    envelope.gain.exponentialRampToValueAtTime(.001, start + duration);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(start);
    oscillator.stop(start + duration);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const t = this.tone.bind(this);
    const shimmer = 1 + ((event.combo ?? 1) - 1) * .14;
    switch (event.type) {
      case 'flip':
        t(event.side ? 162 : 144, 44, .07, .21, 'triangle');
        t(540, 180, .032, .04, 'square');
        break;
      case 'strike':
        t(249, 81, .085, .25, 'triangle');
        t(1140, 790, .048, .07);
        break;
      case 'launch':
        t(84, 470, .16, .18, 'triangle');
        t(820, 520, .095, .07, 'square', .115);
        break;
      case 'bumper':
        t(320 * shimmer, 124 * shimmer, .145, .35, 'triangle');
        t(932 * shimmer, 710 * shimmer, .19, .11);
        t(1740 * shimmer, 1220 * shimmer, .08, .065);
        break;
      case 'sling':
        t(230 * shimmer, 94, .10, .20, 'triangle');
        break;
      case 'target':
        t(698 * shimmer, 637 * shimmer, .16, .22, 'triangle');
        t(1872 * shimmer, 1412 * shimmer, .12, .08);
        break;
      case 'bank':
      case 'save':
        [392, 523, 659].forEach((note, i) => t(note, note * .994, .18, .16, 'triangle', i * .061));
        break;
      case 'ramp':
        [440, 587, 740, 880, 1175].forEach((note, i) => {
          t(note, note * .995, .21, .20, 'triangle', i * .057);
          t(note * 2.01, note * 1.96, .10, .055, 'sine', i * .057);
        });
        break;
      case 'drain':
      case 'loss':
        t(151, 47, .23, .24, 'triangle');
        if (event.type === 'loss') t(220, 109, .32, .13, 'sine', .16);
        break;
      case 'win':
        [392, 494, 587, 784, 988].forEach((note, i) => t(note, note * .994, .34, .21, 'triangle', i * .09));
        t(196, 196, .64, .16);
        break;
    }
  }
}
