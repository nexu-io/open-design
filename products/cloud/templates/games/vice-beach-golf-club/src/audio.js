export class GolfAudio {
  muted = false;

  unlock() {
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (this.muted || !Audio) return;
    if (!this.ctx) {
      this.ctx = new Audio();
      this.master = this.ctx.createGain();
      this.master.gain.value = .48;
      this.master.connect(this.ctx.destination);
      const n = Math.floor(this.ctx.sampleRate * .55);
      this.noise = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < n; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : .48, this.ctx.currentTime, .035);
    if (!this.muted) this.unlock();
    return this.muted;
  }

  tone(at, length, from, to, volume, type = 'sine') {
    const { ctx, master } = this;
    const voice = ctx.createOscillator();
    const envelope = ctx.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(from, at);
    voice.frequency.exponentialRampToValueAtTime(to, at + length);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .008);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    voice.connect(envelope).connect(master);
    voice.start(at);
    voice.stop(at + length);
  }

  brush(at, length, from, to, amount, band = 'bandpass') {
    const { ctx, master } = this;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    source.buffer = this.noise;
    filter.type = band;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + length);
    envelope.gain.setValueAtTime(amount, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    source.connect(filter).connect(envelope).connect(master);
    source.start(at);
    source.stop(at + length);
  }

  play(event) {
    if (this.muted || this.ctx?.state !== 'running') return;
    const at = this.ctx.currentTime + .008;
    if (event.type === 'swing') {
      if (event.putt) {
        this.tone(at, .063, 570, 290, .28, 'triangle');
        this.brush(at + .032, .22, 1800, 460, .08);
      } else {
        this.brush(at, .13, 390, 2600, .29);
        this.brush(at + .035, .07, 2500, 720, .21);
        this.tone(at + .043, .14, event.clean ? 870 : 640, 360, .24, 'triangle');
      }
      if (event.clean) this.tone(at + .08, .25, 1319, 1280, .085);
    }
    if (event.type === 'land') {
      this.brush(at, event.lie === 'sand' ? .23 : .11, 980, 210, .24, 'lowpass');
      this.tone(at, .083, 135, 63, .19);
    }
    if (event.type === 'splash') {
      this.brush(at, .48, 3500, 390, .58, 'lowpass');
      for (let i = 0; i < 4; i++) this.tone(at + .055 * i, .12, 270 + 57 * i, 95 + i * 35, .075);
    }
    if (event.type === 'hole' && !event.pickedUp) {
      this.tone(at, .07, 670, 490, .21, 'triangle');
      this.tone(at + .05, .14, 295, 171, .18, 'triangle');
      [392, 494, 587, 784].forEach((hz, i) => this.tone(at + .20 + i * .075, .32, hz, hz * .996, .13));
    }
    if (event.type === 'select') this.tone(at, .068, 460, 340, .085, 'triangle');
    if (event.type === 'tee' || event.type === 'victory' || event.type === 'result') {
      const notes = event.type === 'tee' ? [392, 523, 659] : event.type === 'victory'
        ? [392, 494, 587, 784, 988] : [523, 440, 349];
      notes.forEach((hz, i) => {
        this.tone(at + i * .115, .43, hz, hz * .994, .12, 'triangle');
        this.tone(at + i * .115, .24, hz * 2, hz * 1.99, .043);
      });
    }
  }
}
