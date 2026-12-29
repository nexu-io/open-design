// Brick glass, paddle rubber and boost chimes use distinct synthesized envelopes.
export class ArcadeAudio {
  constructor() {
    this.muted = false;
    this.context = null;
    this.lastWall = -Infinity;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        const ctx = this.context;
        const limiter = ctx.createDynamicsCompressor();
        this.output = ctx.createGain();
        this.output.gain.value = 0.55;
        this.output.connect(limiter).connect(ctx.destination);
        this.grit = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.14), ctx.sampleRate);
        const samples = this.grit.getChannelData(0);
        for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state !== 'running') this.context.resume().catch(() => {});
    } catch {
      // Sound is optional when the host disallows audio.
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.setTargetAtTime(muted ? 0 : 0.55, this.context.currentTime, 0.012);
    if (!muted) this.unlock();
  }

  tone(time, from, to, duration, gain, waveform = 'sine') {
    const ctx = this.context;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = waveform;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + duration);
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.linearRampToValueAtTime(gain, time + 0.005);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(time);
    oscillator.stop(time + duration);
  }

  texture(time, frequency, duration, gain) {
    const ctx = this.context;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    source.buffer = this.grit;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 1.15;
    envelope.gain.setValueAtTime(gain, time);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    source.connect(filter).connect(envelope).connect(this.output);
    source.start(time);
    source.stop(time + duration);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const t = this.context.currentTime;
    switch (event.type) {
      case 'launch':
        this.tone(t, 170, 560, 0.15, 0.15, 'triangle');
        break;
      case 'paddle':
        this.tone(t, 260, 114, 0.087, 0.32, 'triangle');
        this.texture(t, 630, 0.035, 0.1);
        break;
      case 'wall':
        if (t - this.lastWall < 0.05) break;
        this.lastWall = t;
        this.tone(t, 430, 285, 0.046, 0.075);
        break;
      case 'chip':
        this.tone(t, 490 + event.hp * 75, 188, 0.095, 0.2, 'triangle');
        this.texture(t, 1600, 0.043, 0.14);
        break;
      case 'break': {
        const pitch = [523, 659, 784, 880, 1047][Math.min(event.combo - 1, 4)];
        this.tone(t, pitch, pitch * 0.88, 0.13, 0.2, 'triangle');
        this.tone(t, pitch * 2.76, pitch * 2.3, 0.075, 0.09);
        this.texture(t, 2800, 0.053, 0.11);
        break;
      }
      case 'multi':
      case 'wide':
        for (const [i, pitch] of (event.type === 'multi' ? [392, 587, 784, 1175] : [330, 440, 660]).entries()) {
          this.tone(t + i * 0.046, pitch, pitch * 1.015, 0.18, 0.16, 'triangle');
        }
        break;
      case 'miss':
        this.tone(t, 208, 58, 0.34, 0.26, 'triangle');
        this.tone(t + 0.05, 115, 45, 0.3, 0.15);
        break;
      case 'clear':
        for (const [i, pitch] of [523, 659, 784, 987, 1047].entries()) {
          this.tone(t + i * 0.084, pitch, pitch * 0.997, 0.36, 0.18, 'triangle');
        }
        break;
    }
  }
}
