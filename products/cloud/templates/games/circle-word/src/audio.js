// Marimba-like letter taps resolve into a glass chord when a word lands.
export class WordAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      this.context ||= new Audio();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // The game can continue if an embedded browser blocks audio.
    }
  }

  toggle() {
    this.muted = !this.muted;
    if (this.muted && this.context?.state === 'running') this.context.suspend().catch(() => {});
    if (!this.muted) this.unlock();
    return this.muted;
  }

  bell(note, delay, length, gain, overtone = 2.76) {
    const ctx = this.context;
    const time = ctx.currentTime + delay;
    const hz = 440 * 2 ** ((note - 69) / 12);
    for (const [ratio, volume, tail] of [[1, gain, length], [overtone, gain * .22, length * .42]]) {
      const osc = ctx.createOscillator();
      const envelope = ctx.createGain();
      osc.frequency.setValueAtTime(hz * ratio, time);
      osc.frequency.exponentialRampToValueAtTime(hz * ratio * .988, time + tail);
      envelope.gain.setValueAtTime(.0001, time);
      envelope.gain.exponentialRampToValueAtTime(volume, time + .009);
      envelope.gain.exponentialRampToValueAtTime(.0001, time + tail);
      osc.connect(envelope).connect(ctx.destination);
      osc.start(time);
      osc.stop(time + tail + .01);
    }
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    switch (event.type) {
      case 'letter':
        this.bell([67, 69, 72, 74, 76, 79][event.length - 1], 0, .115, .075);
        break;
      case 'word': {
        const shift = Math.min(event.combo - 1, 4);
        [72, 76, 79, event.goal ? 88 : 84].forEach((note, i) =>
          this.bell(note + shift, i * .037, .29 + i * .05, .1 - i * .013));
        break;
      }
      case 'reject':
        this.bell(51, 0, .115, .065, 1.5);
        this.bell(47, .048, .16, .05, 1.5);
        break;
      case 'start':
      case 'win':
        [60, 67, 72, 76, 79].slice(0, event.type === 'win' ? 5 : 3).forEach((note, i) =>
          this.bell(note, .045 * i, .34 + .04 * i, .078));
        break;
      case 'loss':
        [67, 64, 60].forEach((note, i) => this.bell(note, .085 * i, .3, .07));
        break;
      case 'countdown':
        this.bell(55, 0, .1, .04);
        break;
    }
  }
}
