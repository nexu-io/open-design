export class TruckAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    this.ctx = new Audio();
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : .65;
    this.master.connect(ctx.destination);

    this.grit = ctx.createBuffer(1, ctx.sampleRate * .6, ctx.sampleRate);
    const noise = this.grit.getChannelData(0);
    for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;

    this.engine = ctx.createOscillator();
    this.engine.type = 'sawtooth';
    this.engine.frequency.value = 42;
    this.cam = ctx.createOscillator();
    this.cam.type = 'square';
    this.cam.frequency.value = 18;
    const camDepth = ctx.createGain();
    camDepth.gain.value = 4;
    this.cam.connect(camDepth).connect(this.engine.detune);

    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 145;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engine.connect(this.engineFilter).connect(this.engineGain).connect(this.master);
    this.engine.start();
    this.cam.start();
    ctx.resume().catch(() => {});
  }

  mute() {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : .65, this.ctx.currentTime, .025);
    return this.muted;
  }

  update(game) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const boost = game.boostTime > 0;
    this.engine.frequency.setTargetAtTime(27 + game.speed * .67, now, .08);
    this.cam.frequency.setTargetAtTime(10 + game.speed * .24, now, .1);
    this.engineFilter.frequency.setTargetAtTime(boost ? 335 : 138, now, .08);
    this.engineGain.gain.setTargetAtTime(game.phase === 'playing' ? boost ? .17 : .10 : 0, now, .07);
  }

  tone(start, from, to, duration, volume, wave = 'triangle') {
    const ctx = this.ctx;
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + duration);
    gain.gain.setValueAtTime(.001, start);
    gain.gain.linearRampToValueAtTime(volume, start + .012);
    gain.gain.exponentialRampToValueAtTime(.001, start + duration);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(start);
    oscillator.stop(start + duration);
  }

  burst(start, from, to, duration, volume) {
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = this.grit;
    filter.type = 'bandpass';
    filter.Q.value = .82;
    filter.frequency.setValueAtTime(from, start);
    filter.frequency.exponentialRampToValueAtTime(to, start + duration);
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(.001, start + duration);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(start);
    source.stop(start + duration);
  }

  play(event) {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    switch (event.type) {
      case 'boost':
        this.burst(now, 160, 1800, .42, .36);
        this.tone(now, 49, 114, .31, .19, 'sawtooth');
        break;
      case 'hit': {
        const crate = event.object === 'crate';
        this.burst(now, crate ? 1380 : 2300, crate ? 350 : 430, crate ? .16 : .28, .58);
        this.tone(now, 94, 39, .18, .32);
        if (event.combo > 1) this.tone(now + .07, 330 + Math.min(event.combo, 6) * 75, 585, .16, .105);
        break;
      }
      case 'damage':
        this.burst(now, 2500, 210, .37, .64);
        this.tone(now, 107, 29, .34, .46);
        break;
      case 'win':
        [130.81, 196, 261.63, 329.63].forEach((note, i) => this.tone(now + i * .105, note, note * 1.008, .36, .18));
        break;
      case 'loss':
        this.tone(now, 135, 43, .49, .24, 'triangle');
        break;
    }
  }
}
