const SEMITONE = 2 ** (1 / 12);

export class TableAudio {
  constructor() {
    this.on = true;
  }

  wake() {
    if (!this.on) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.ctx) {
        this.ctx = new Audio();
        this.output = this.ctx.createGain();
        this.output.gain.value = .38;
        this.output.connect(this.ctx.destination);
        const size = Math.floor(this.ctx.sampleRate * .13);
        this.paper = this.ctx.createBuffer(1, size, this.ctx.sampleRate);
        const samples = this.paper.getChannelData(0);
        for (let i = 0; i < size; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / size) ** 2;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      // The game remains playable when the device cannot open an audio context.
    }
  }

  setOn(on) {
    this.on = on;
    if (on) this.wake();
    if (this.output) this.output.gain.setTargetAtTime(on ? .38 : 0, this.ctx.currentTime, .02);
  }

  flick(at, frequency) {
    const source = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    source.buffer = this.paper;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(frequency / 2, at + .09);
    gain.gain.value = .34;
    source.connect(filter).connect(gain).connect(this.output);
    source.start(at);
  }

  pluck(at, note, duration, amount, type = 'sine') {
    const voice = this.ctx.createOscillator();
    const envelope = this.ctx.createGain();
    voice.type = type;
    voice.frequency.value = 261.63 * SEMITONE ** note;
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(amount, at + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    voice.connect(envelope).connect(this.output);
    voice.start(at);
    voice.stop(at + duration + .015);
  }

  play(kind, streak = 1) {
    if (!this.on || this.ctx?.state !== 'running') return;
    const now = this.ctx.currentTime + .008;
    if (kind === 'flip' || kind === 'park') {
      this.flick(now, kind === 'flip' ? 2150 : 1050);
      this.pluck(now + .028, kind === 'flip' ? -5 : -12, .095, .085, 'triangle');
    } else if (kind === 'miss') {
      this.flick(now, 700);
      this.pluck(now, -10, .11, .13, 'triangle');
      this.pluck(now + .055, -15, .14, .10);
    } else {
      const notes = { start: [0, 7, 12], complete: [4, 7, 11, 16], win: [0, 4, 7, 12, 16, 19] };
      const tune = notes[kind] ?? [7 + 2 * Math.min(streak, 4), 14 + 2 * Math.min(streak, 4)];
      tune.forEach((note, i) => {
        this.pluck(now + i * .057, note, .28, .17, 'triangle');
        this.pluck(now + i * .057, note + 12, .11, .035);
      });
    }
  }
}
