const semitone = (root, step) => root * 2 ** (step / 12);
const motif = [0, null, 7, null, 3, null, 10, 7, 0, null, 5, null, 3, 7, null, -2];

export class NightAudio {
  constructor() {
    this.muted = false;
    this.beat = 0;
    this.next = 0;
  }

  unlock() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!this.context) {
      this.context = new Context();
      const ctx = this.context;
      this.mix = ctx.createGain();
      this.mix.gain.value = this.muted ? 0 : .37;
      const limiter = ctx.createDynamicsCompressor();
      this.mix.connect(limiter).connect(ctx.destination);
      this.noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .6), ctx.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state !== 'running') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (this.context) this.mix.gain.setTargetAtTime(this.muted ? 0 : .37, this.context.currentTime, .025);
    return this.muted;
  }

  tone(at, start, end, duration, volume, wave) {
    const ctx = this.context;
    const osc = ctx.createOscillator();
    const envelope = ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(start, at);
    osc.frequency.exponentialRampToValueAtTime(end, at + duration);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .012);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    osc.connect(envelope).connect(this.mix);
    osc.start(at);
    osc.stop(at + duration + .01);
  }

  hush(at, duration, volume, from, to) {
    const ctx = this.context;
    const noise = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    noise.buffer = this.noise;
    filter.type = 'bandpass';
    filter.Q.value = .8;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    noise.connect(filter).connect(envelope).connect(this.mix);
    noise.start(at);
    noise.stop(at + duration);
  }

  pluck(at, note, volume = .14) {
    this.tone(at, note * 1.013, note, .39, volume, 'triangle');
    this.tone(at, note * 2.01, note * 2, .12, volume * .38, 'sine');
    this.tone(at, note * 3.01, note * 3, .07, volume * .16, 'sine');
  }

  update(dt, active, stage, events) {
    if (this.context?.state !== 'running' || this.muted) return;
    const at = this.context.currentTime;
    for (const { type } of events) {
      switch (type) {
        case 'jump': this.hush(at, .15, .13, 380, 1750); break;
        case 'double': this.hush(at, .23, .17, 680, 2650); this.pluck(at + .027, 622, .10); break;
        case 'dash': this.hush(at, .33, .38, 2400, 260); this.tone(at, 106, 49, .27, .17, 'triangle'); break;
        case 'throw': this.hush(at, .095, .2, 5100, 1250); break;
        case 'warning': this.pluck(at, 123, .23); break;
        case 'land': this.tone(at, 113, 52, .1, .12, 'sine'); break;
        case 'jade': this.pluck(at, 784); this.pluck(at + .07, 1175, .13); break;
        case 'vault': this.pluck(at, 392); this.pluck(at + .083, 587); break;
        case 'hit':
        case 'dodge': this.hush(at, .22, .3, 4110, 390); this.pluck(at, 294); break;
        case 'gameover': this.hush(at, .32, .24, 1680, 100); this.tone(at, 156, 39, .57, .22, 'triangle'); break;
        case 'victory': [0, 3, 7, 10, 12].forEach((note, i) => this.pluck(at + i * .12, semitone(349.2, note))); break;
      }
    }
    if (!active) return;
    this.next -= dt;
    if (this.next > 0) return;
    const beat = this.beat++ % motif.length;
    this.next += .29 - stage * .007;
    const root = stage % 2 ? 146.83 : 130.81;
    if (beat % 4 === 0) {
      this.tone(at, 97, 36, .24, beat % 8 ? .13 : .22, 'sine');
      this.hush(at, .12, .075, 390, 160);
    }
    if (beat % 4 === 2) this.hush(at, .08, .07, 4000, 780);
    if (motif[beat] !== null) this.pluck(at + .012, semitone(root * 2, motif[beat]), .09);
  }

  reset() {
    this.beat = 0;
    this.next = 0;
  }
}
