export class PipeAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      this.context = new Audio();
      const ctx = this.context;
      this.master = ctx.createGain();
      this.master.gain.value = 0.54;
      this.master.connect(ctx.destination);
      this.water = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const samples = this.water.getChannelData(0);
      let previous = 0;
      for (let i = 0; i < samples.length; i++) {
        previous = previous * 0.72 + (Math.random() * 2 - 1) * 0.28;
        samples[i] = previous;
      }

      const rush = ctx.createBufferSource();
      rush.buffer = this.water;
      rush.loop = true;
      this.filter = ctx.createBiquadFilter();
      this.filter.type = 'bandpass';
      this.filter.frequency.value = 630;
      this.filter.Q.value = 0.8;
      this.bed = ctx.createGain();
      this.bed.gain.value = 0;
      rush.connect(this.filter).connect(this.bed).connect(this.master);
      rush.start();
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  mute(muted) {
    this.muted = muted;
    if (!muted) this.unlock();
    if (this.context) this.master.gain.setTargetAtTime(muted ? 0 : 0.54, this.context.currentTime, 0.025);
  }

  pressure(amount, leaks, sealed) {
    const signature = [amount, leaks, sealed].join('/');
    if (!this.context || signature === this.signature) return;
    this.signature = signature;
    const time = this.context.currentTime;
    this.bed.gain.setTargetAtTime(amount * (sealed ? 0.22 : 0.035) + Math.min(leaks, 7) * 0.009, time, 0.08);
    this.filter.frequency.setTargetAtTime(sealed ? 510 : 620 + Math.min(leaks, 7) * 130, time, 0.09);
  }

  pulse(from, to, length, volume, delay = 0, type = 'sine') {
    const ctx = this.context;
    const start = ctx.currentTime + delay;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + length);
    envelope.gain.setValueAtTime(0.001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.001, start + length);
    oscillator.connect(envelope).connect(this.master);
    oscillator.start(start);
    oscillator.stop(start + length);
  }

  spray(frequency, duration, volume) {
    const ctx = this.context;
    const start = ctx.currentTime;
    const noise = ctx.createBufferSource();
    noise.buffer = this.water;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, start);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.42, start + duration);
    filter.Q.value = 1.6;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + duration);
    noise.connect(filter).connect(gain).connect(this.master);
    noise.start(start, Math.random() * 0.25, duration);
  }

  turn(combo) {
    if (!this.context || this.muted) return;
    this.spray(1600, 0.065, 0.36);
    this.pulse(181, 93, 0.12, 0.22, 0, 'triangle');
    for (let i = 0; i < Math.min(combo, 4); i++) {
      this.pulse(430 + i * 125, 590 + i * 175, 0.17, 0.105, 0.038 + i * 0.031);
    }
  }

  clear() {
    if (!this.context || this.muted) return;
    this.spray(950, 0.68, 0.38);
    [261.63, 392, 523.25, 659.25].forEach((pitch, i) => this.pulse(pitch * 0.83, pitch, 0.38, 0.12, i * 0.083));
  }

  runDry() {
    if (!this.context || this.muted) return;
    this.spray(750, 0.36, 0.22);
    this.pulse(245, 74, 0.32, 0.15, 0, 'triangle');
  }
}
