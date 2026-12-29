// A small synthesized war band: hide drums, iron strikes and signal horns.
export class WarAudio {
  constructor() {
    this.muted = false;
    this.last = new Map();
  }

  unlock() {
    if (this.muted) return;
    try {
      if (!this.context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        const context = new Audio();
        this.context = context;
        this.bus = context.createGain();
        this.bus.gain.value = 0.32;
        const limiter = context.createDynamicsCompressor();
        this.bus.connect(limiter).connect(context.destination);
        this.noise = context.createBuffer(1, context.sampleRate * 0.25, context.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
        this.nextBeat = context.currentTime;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch { this.muted = true; }
  }

  toggle() {
    this.muted = !this.muted;
    if (!this.muted) this.unlock();
    if (this.bus) this.bus.gain.setTargetAtTime(this.muted ? 0 : 0.32, this.context.currentTime, 0.018);
    return this.muted;
  }

  note(at, start, end, seconds, gain, type = 'sine', cutoff = 2400) {
    const ctx = this.context, osc = ctx.createOscillator(), filter = ctx.createBiquadFilter(), env = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(start, at);
    osc.frequency.exponentialRampToValueAtTime(end, at + seconds);
    filter.frequency.value = cutoff;
    env.gain.setValueAtTime(0.001, at);
    env.gain.exponentialRampToValueAtTime(gain, at + 0.013);
    env.gain.exponentialRampToValueAtTime(0.001, at + seconds);
    osc.connect(filter).connect(env).connect(this.bus);
    osc.start(at);
    osc.stop(at + seconds + 0.01);
  }

  texture(at, freq, duration, gain, q = 1.2) {
    const ctx = this.context, sample = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), env = ctx.createGain();
    sample.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    filter.Q.value = q;
    env.gain.setValueAtTime(gain, at);
    env.gain.exponentialRampToValueAtTime(0.001, at + duration);
    sample.connect(filter).connect(env).connect(this.bus);
    sample.start(at);
    sample.stop(at + duration);
  }

  horn(at, notes, interval) {
    notes.forEach((pitch, i) => {
      const time = at + i * interval;
      const length = i === notes.length - 1 ? 0.52 : 0.22;
      this.note(time, pitch * 0.985, pitch, length, 0.115, 'sawtooth', 860);
      this.note(time, pitch * 0.5, pitch * 0.5, length, 0.08, 'triangle');
    });
  }

  play(type, side = 0) {
    if (this.muted || this.context?.state !== 'running') return;
    const at = this.context.currentTime;
    if (at - (this.last.get(type) ?? -Infinity) < 0.07) return;
    this.last.set(type, at);
    if (type === 'start' || type === 'rally') this.horn(at, type === 'start' ? [146.8,196,220] : [196,246.9,293.7], 0.12);
    if (type === 'win' || type === 'loss') this.horn(at, type === 'win' ? [196,246.9,293.7,392] : [164.8,138.6,110], 0.18);
    if (type === 'spawn' && !side) {
      this.note(at, 137, 61, 0.13, 0.23, 'triangle');
      this.texture(at, 640, 0.095, 0.14);
    }
    if (type === 'arrow') this.texture(at, 2600, 0.09, 0.09, 2.5);
    if (type === 'hit') {
      this.texture(at, 2450, 0.12, 0.15, 2.6);
      this.note(at, 844, 818, 0.14, 0.045, 'triangle');
    }
    if (type === 'gate' || type === 'fall') {
      this.note(at, 104, 42, 0.2, 0.25, 'triangle');
      this.texture(at, 535, 0.17, 0.21);
    }
    if (type === 'denied') this.note(at, 135, 96, 0.12, 0.09, 'triangle');
  }

  pulse(playing, rising) {
    if (!playing || this.muted || this.context?.state !== 'running') return;
    const at = this.context.currentTime;
    if (at < this.nextBeat) return;
    this.nextBeat = at + (rising ? 1.95 : 2.9);
    this.note(at, 74, 37, 0.29, 0.11, 'triangle');
    this.texture(at, 175, 0.14, 0.055);
    this.note(at + 0.28, 79, 38, 0.19, 0.065, 'triangle');
  }
}
