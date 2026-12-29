// Metallic partials and filtered grit give the orbiting weapons an audible edge.
export class BladeAudio {
  muted = false;
  last = new Map();

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || this.muted) return;
    try {
      if (!this.context) {
        const ctx = this.context = new Audio();
        this.output = ctx.createGain();
        this.output.gain.value = 0.34;
        const limiter = ctx.createDynamicsCompressor();
        this.output.connect(limiter).connect(ctx.destination);
        this.noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.36), ctx.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state !== 'running') this.context.resume().catch(() => {});
    } catch {
      this.muted = true;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.setTargetAtTime(muted ? 0 : 0.34, this.context.currentTime, 0.018);
    if (!muted) this.unlock();
  }

  voice(at, type, start, end, time, volume, filter = 0) {
    const ctx = this.context;
    const source = type === 'noise' ? ctx.createBufferSource() : ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + 0.009);
    gain.gain.exponentialRampToValueAtTime(0.001, at + time);
    gain.connect(this.output);
    if (type === 'noise') {
      source.buffer = this.noise;
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.setValueAtTime(filter, at);
      band.frequency.exponentialRampToValueAtTime(filter / 2.3, at + time);
      source.connect(band).connect(gain);
    } else {
      source.type = type;
      source.frequency.setValueAtTime(start, at);
      source.frequency.exponentialRampToValueAtTime(end, at + time);
      source.connect(gain);
    }
    source.start(at);
    source.stop(at + time + 0.005);
  }

  play(events) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    for (const { type } of events) {
      if (now - (this.last.get(type) ?? -1) < 0.055) continue;
      this.last.set(type, now);
      const tone = (shape, from, to, duration, gain, delay = 0) =>
        this.voice(now + delay, shape, from, to, duration, gain);
      const grit = (frequency, duration, gain) => this.voice(now, 'noise', 0, 0, duration, gain, frequency);
      switch (type) {
        case 'slice':
          grit(4900, 0.11, 0.19);
          tone('triangle', 1480, 480, 0.12, 0.13);
          break;
        case 'kill':
          grit(3500, 0.12, 0.22);
          tone('triangle', 240, 71, 0.14, 0.31);
          tone('sine', 920, 390, 0.1, 0.09);
          break;
        case 'gem':
          tone('sine', 1240, 1510, 0.09, 0.11);
          break;
        case 'upgrade':
          [440, 660, 880].forEach((f, i) => tone('triangle', f, f * 1.03, 0.21, 0.21, i * 0.055));
          break;
        case 'burst':
          grit(5900, 0.30, 0.41);
          tone('sawtooth', 340, 49, 0.32, 0.27);
          tone('triangle', 860, 182, 0.22, 0.21);
          break;
        case 'hurt':
          grit(700, 0.22, 0.28);
          tone('square', 119, 52, 0.19, 0.19);
          break;
        case 'wave':
          [164, 246, 329].forEach((f, i) => tone('triangle', f, f, 0.25, 0.16, i * 0.056));
          break;
        case 'win':
        case 'loss': {
          const notes = type === 'win' ? [262, 392, 523, 784] : [294, 220, 147];
          notes.forEach((f, i) => tone('triangle', f, f * 0.99, 0.36, 0.21, i * 0.095));
          break;
        }
      }
    }
  }
}
