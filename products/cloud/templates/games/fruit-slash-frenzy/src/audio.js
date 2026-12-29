export class ArcadeAudio {
  constructor(muted) {
    this.muted = muted;
    this.context = null;
    this.lastCut = -Infinity;
  }

  unlock() {
    if (this.muted) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!this.context) {
      const ctx = new Context();
      this.context = ctx;
      this.output = ctx.createGain();
      this.output.gain.value = 0.66;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -13;
      limiter.ratio.value = 6;
      this.output.connect(limiter).connect(ctx.destination);
      this.grit = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.55), ctx.sampleRate);
      const samples = this.grit.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.setTargetAtTime(muted ? 0 : 0.66, this.context.currentTime, 0.012);
    if (!muted) this.unlock();
  }

  pitch(at, start, end, length, volume, shape = 'sine') {
    const ctx = this.context;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(start, at);
    osc.frequency.exponentialRampToValueAtTime(end, at + length);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.linearRampToValueAtTime(volume, at + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    osc.connect(gain).connect(this.output);
    osc.start(at);
    osc.stop(at + length);
  }

  noise(at, start, end, length, volume, shape = 'bandpass') {
    const ctx = this.context;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = this.grit;
    filter.type = shape;
    filter.Q.value = 0.85;
    filter.frequency.setValueAtTime(start, at);
    filter.frequency.exponentialRampToValueAtTime(end, at + length);
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    source.connect(filter).connect(gain).connect(this.output);
    source.start(at);
    source.stop(at + length);
  }

  play(kind, combo = 1, fruit = 'o') {
    if (this.muted || this.context?.state !== 'running') return;
    const t = this.context.currentTime;
    if (kind === 'cut') {
      if (t - this.lastCut > 0.034) {
        this.noise(t, 3900, 520, 0.105, 0.26);
        this.lastCut = t;
      }
      const base = { w: 174, p: 248, o: 222, l: 282 }[fruit];
      const lift = 1 + Math.min(combo - 1, 9) * 0.09;
      this.pitch(t + 0.018, base * lift, base * lift * 0.56, 0.17, 0.21, 'triangle');
      if (combo >= 3) this.pitch(t + 0.043, 635 * lift, 810 * lift, 0.14, 0.105);
    } else if (kind === 'bomb') {
      this.noise(t, 1850, 105, 0.45, 0.64, 'lowpass');
      this.pitch(t, 126, 33, 0.43, 0.43, 'triangle');
      this.noise(t + 0.07, 3950, 880, 0.16, 0.19);
    } else if (kind === 'start' || kind === 'victory' || kind === 'gameover') {
      const notes = kind === 'victory' ? [392, 523, 659, 784, 1047] : kind === 'start' ? [330, 440, 659] : [330, 262, 196];
      notes.forEach((note, index) => {
        this.pitch(t + index * 0.085, note * 1.025, note, 0.18, 0.145, 'triangle');
        this.pitch(t + index * 0.085, note * 2, note * 1.9, 0.12, 0.048);
      });
    }
  }
}
