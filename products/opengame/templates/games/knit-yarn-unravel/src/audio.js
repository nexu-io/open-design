import { YARN } from './config.js';

export class YarnAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || this.muted) return;
    if (!this.context) {
      this.context = new Audio();
      this.output = this.context.createGain();
      this.output.gain.value = 0.55;
      this.output.connect(this.context.destination);

      const frames = Math.floor(this.context.sampleRate * 0.1);
      this.fiber = this.context.createBuffer(1, frames, this.context.sampleRate);
      const channels = this.fiber.getChannelData(0);
      for (let i = 0; i < frames; i += 1) {
        channels[i] = (Math.random() * 2 - 1) * (1 - i / frames) ** 3;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.setTargetAtTime(muted ? 0 : 0.55, this.context.currentTime, 0.02);
  }

  pluck(at, pitch, volume = 0.11, length = 0.23) {
    const ctx = this.context;
    for (const [ratio, strength, wave] of [[1, 1, 'triangle'], [2.006, 0.16, 'sine']]) {
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(pitch * ratio * 1.018, at);
      osc.frequency.exponentialRampToValueAtTime(pitch * ratio, at + 0.08);
      amp.gain.setValueAtTime(0.0001, at);
      amp.gain.exponentialRampToValueAtTime(volume * strength, at + 0.012);
      amp.gain.exponentialRampToValueAtTime(0.0001, at + length / Math.sqrt(ratio));
      osc.connect(amp).connect(this.output);
      osc.start(at);
      osc.stop(at + length);
    }
  }

  brush(at, pitch = 900, volume = 0.16) {
    const ctx = this.context;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const amp = ctx.createGain();
    source.buffer = this.fiber;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(pitch, at);
    filter.frequency.exponentialRampToValueAtTime(pitch / 2, at + 0.09);
    filter.Q.value = 0.8;
    amp.gain.value = volume;
    source.connect(filter).connect(amp).connect(this.output);
    source.start(at);
  }

  play(events) {
    if (this.muted || this.context?.state !== 'running') return;
    const at = this.context.currentTime + 0.012;
    const pull = events.find(event => event.type === 'pull');
    if (pull) this.brush(at, 1800, 0.19);
    const matches = events.filter(event => event.type === 'wind');
    matches.slice(0, 5).forEach((event, i) => this.pluck(at + 0.035 + i * 0.048, YARN[event.color].note));
    if (events.some(event => event.type === 'park')) this.pluck(at + 0.035, 195.99, 0.08, 0.14);
    if (events.some(event => event.type === 'complete')) {
      [0, 1, 2].forEach(i => this.brush(at + 0.11 + i * 0.039, 1300 + i * 450, 0.1));
      this.pluck(at + 0.23, 783.99, 0.08, 0.32);
    }
    if (events.some(event => event.type === 'win')) {
      [523.25, 659.25, 783.99, 1046.5].forEach((note, i) => this.pluck(at + 0.3 + i * 0.105, note, 0.1, 0.52));
    }
    if (events.some(event => event.type === 'loss')) {
      this.brush(at + 0.12, 400, 0.21);
      this.pluck(at + 0.12, 146.83, 0.15, 0.28);
      this.pluck(at + 0.24, 110, 0.12, 0.34);
    }
  }
}
