const NOTES = [0, 3, 5, 7, 10, 12, 15];

export class ArcadeAudio {
  constructor() {
    this.enabled = true;
    this.lastHit = -Infinity;
    this.lastBreak = -Infinity;
    this.lastLaunch = -Infinity;
  }

  unlock() {
    if (!this.enabled) return;
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try {
        this.context = new Audio();
      } catch {
        return;
      }
      const ctx = this.context;
      this.master = ctx.createGain();
      this.master.gain.value = .44;
      const limiter = ctx.createDynamicsCompressor();
      this.master.connect(limiter).connect(ctx.destination);
      this.noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .11), ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (this.context.state !== 'running') this.context.resume().catch(() => {});
  }

  mute(muted) {
    this.enabled = !muted;
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : .44, this.context.currentTime, .015);
    if (!muted) this.unlock();
  }

  tone(at, hz, end, duration, volume, shape = 'sine') {
    const ctx = this.context;
    const voice = ctx.createOscillator();
    const envelope = ctx.createGain();
    voice.type = shape;
    voice.frequency.setValueAtTime(hz, at);
    voice.frequency.exponentialRampToValueAtTime(end, at + duration);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .006);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    voice.connect(envelope).connect(this.master);
    voice.start(at);
    voice.stop(at + duration + .01);
  }

  crack(at) {
    const ctx = this.context;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(3700, at);
    filter.frequency.exponentialRampToValueAtTime(940, at + .09);
    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(.21, at);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + .1);
    source.connect(filter).connect(envelope).connect(this.master);
    source.start(at);
  }

  play(events) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const at = this.context.currentTime;
    for (const { type, tint, combo, first } of events) {
      if (type === 'launch' && (first || at - this.lastLaunch > .083)) {
        this.lastLaunch = at;
        this.tone(at, first ? 192 : 270, 520, .071, first ? .21 : .033, 'triangle');
      }
      if (type === 'hit' && at - this.lastHit > .049) {
        this.lastHit = at;
        const hz = 410 * 2 ** (NOTES[tint] / 12);
        this.tone(at, hz * 2.06, hz * 1.76, .063, .105);
        this.tone(at, hz, hz * .92, .09, .075, 'triangle');
      }
      if (type === 'break' && at - this.lastBreak > .044) {
        this.lastBreak = at;
        const hz = 523.25 * 2 ** (NOTES[(combo - 1) % NOTES.length] / 12);
        this.crack(at);
        this.tone(at, hz, hz * .99, .21, .18, 'triangle');
        this.tone(at + .022, hz * 2, hz * 1.99, .18, .075);
      }
      if (type === 'settle') this.tone(at, 195, 105, .12, .08);
      if (type === 'win' || type === 'loss') {
        const chord = type === 'win' ? [392, 523.25, 659.25, 783.99, 1046.5] : [329.63, 261.63, 130.81];
        chord.forEach((hz, i) => this.tone(at + .08 * i, hz, hz * .99, .32, .17, 'triangle'));
      }
    }
  }
}
