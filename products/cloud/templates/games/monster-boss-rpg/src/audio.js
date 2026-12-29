export class DungeonAudio {
  muted = false;

  unlock() {
    if (this.muted) return;
    try {
      if (!this.ctx) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        const ctx = this.ctx = new Audio();
        this.output = ctx.createGain();
        this.output.gain.value = .33;
        const limiter = ctx.createDynamicsCompressor();
        this.output.connect(limiter).connect(ctx.destination);
        this.noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .24), ctx.sampleRate);
        const wave = this.noise.getChannelData(0);
        for (let i = 0; i < wave.length; i++) wave[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      // Combat remains playable when the browser denies audio.
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.setTargetAtTime(muted ? 0 : .33, this.ctx.currentTime, .02);
    if (!muted) this.unlock();
  }

  tone(start, duration, from, to, volume, wave = 'sine') {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(from, start);
    osc.frequency.exponentialRampToValueAtTime(to, start + duration);
    gain.gain.setValueAtTime(.001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + .013);
    gain.gain.exponentialRampToValueAtTime(.001, start + duration);
    osc.connect(gain).connect(this.output);
    osc.start(start);
    osc.stop(start + duration);
  }

  grit(start, duration, from, to, volume) {
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.Q.value = .8;
    filter.frequency.setValueAtTime(from, start);
    filter.frequency.exponentialRampToValueAtTime(to, start + duration);
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(.001, start + duration);
    source.connect(filter).connect(gain).connect(this.output);
    source.start(start);
    source.stop(start + duration);
  }

  play({ type, critical, combo = 0 }) {
    if (this.muted || this.ctx?.state !== 'running') return;
    const t = this.ctx.currentTime;
    switch (type) {
      case 'slash':
        this.grit(t, .115, 650, 4500, .34);
        this.tone(t + .014, .13, 730 + combo % 4 * 110, 290, .15, 'triangle');
        if (critical) this.tone(t + .03, .19, 1540, 1490, .1);
        break;
      case 'skill':
        this.grit(t, .22, 4400, 360, .43);
        this.tone(t, .38, 164, 46, .34, 'triangle');
        this.tone(t + .053, .32, 659, 988, .16);
        this.tone(t + .095, .38, 880, 1319, .11);
        break;
      case 'boss':
        this.tone(t, .75, 81, 54, .37, 'triangle');
        this.tone(t + .14, .64, 116, 61, .22, 'triangle');
        this.grit(t, .21, 510, 140, .38);
        break;
      case 'warning':
        this.tone(t, .17, 270, 205, .22, 'triangle');
        this.tone(t + .12, .17, 236, 180, .17, 'triangle');
        break;
      case 'hurt':
        this.grit(t, .19, 780, 170, .47);
        this.tone(t, .23, 95, 39, .3, 'triangle');
        break;
      case 'kill':
        this.tone(t + .05, .12, 988, 940, .13, 'triangle');
        this.tone(t + .105, .16, 1319, 1260, .12);
        break;
      case 'loot':
      case 'upgrade':
        for (const [i, note] of [392, 587, 784, 1175].entries()) {
          this.tone(t + .075 * i, .31, note, note * .995, .14, i < 2 ? 'triangle' : 'sine');
        }
        break;
    }
  }
}
