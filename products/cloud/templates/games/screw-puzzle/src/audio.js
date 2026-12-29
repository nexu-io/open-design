import { COLORS } from './config.js';

const PITCH = { red: 296, blue: 392, yellow: 523, green: 330, purple: 440 };

export class WorkshopAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock() {
    if (this.muted) return;
    if (!this.context) {
      const AudioContext = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AudioContext) return;
      this.context = new AudioContext();
      this.output = this.context.createGain();
      this.output.gain.value = 0.48;
      this.output.connect(this.context.destination);
      this.grit = this.context.createBuffer(1, Math.ceil(this.context.sampleRate * 0.14), this.context.sampleRate);
      const samples = this.grit.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.context) {
      const now = this.context.currentTime;
      this.output.gain.cancelScheduledValues(now);
      this.output.gain.setTargetAtTime(muted ? 0 : 0.48, now, 0.015);
    }
  }

  tone(time, frequency, duration, volume, end = frequency, type = 'sine') {
    const wave = this.context.createOscillator();
    const envelope = this.context.createGain();
    wave.type = type;
    wave.frequency.setValueAtTime(frequency, time);
    wave.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.006);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    wave.connect(envelope).connect(this.output);
    wave.start(time);
    wave.stop(time + duration + 0.01);
  }

  scrape(time, pitch, duration, volume) {
    const grit = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    grit.buffer = this.grit;
    filter.type = 'bandpass';
    filter.Q.value = 2.3;
    filter.frequency.setValueAtTime(pitch, time);
    filter.frequency.exponentialRampToValueAtTime(pitch * 0.62, time + duration);
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    grit.connect(filter).connect(envelope).connect(this.output);
    grit.start(time);
    grit.stop(time + duration);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const t = this.context.currentTime + (event.delay || 0) + 0.008;
    switch (event.type) {
      case 'flight': {
        const pitch = PITCH[event.color];
        [0, 0.038, 0.067].forEach((step, i) => {
          this.scrape(t + step, 1600 + i * 490, 0.034, 0.18);
          this.tone(t + step, pitch * (1.6 + i * 0.27), 0.048, 0.075, pitch, 'triangle');
        });
        this.tone(t + 0.30, pitch * 1.28, 0.13, 0.18, pitch * 1.24);
        this.tone(t + 0.30, pitch * 2.61, 0.065, 0.07, pitch * 2.55);
        break;
      }
      case 'seal':
        this.scrape(t + 0.32, 680, 0.07, 0.5);
        this.tone(t + 0.34, 177, 0.14, 0.24, 69, 'triangle');
        [1, 1.26, 1.5].forEach((ratio, i) => this.tone(t + 0.36 + i * 0.04, PITCH[event.box.color] * ratio, 0.19, 0.12));
        break;
      case 'drop':
        this.tone(t + 0.14, 151, 0.18, 0.23, 58, 'triangle');
        this.scrape(t + 0.18, 960, 0.09, 0.34);
        this.scrape(t + 0.25, 1350, 0.043, 0.14);
        break;
      case 'blocked':
      case 'full':
        this.tone(t, 170, 0.09, 0.13, 93, 'triangle');
        break;
      case 'hammer':
        this.scrape(t, 710, 0.1, 0.6);
        this.tone(t, 120, 0.15, 0.28, 62, 'triangle');
        break;
      case 'boost':
        this.tone(t, 330, 0.19, 0.12, 610);
        this.tone(t + 0.12, 720, 0.12, 0.09, 810);
        break;
      case 'jam':
        [208, 156, 117].forEach((pitch, i) => this.tone(t + i * 0.092, pitch, 0.22, 0.19, pitch * 0.91, 'triangle'));
        break;
      case 'victory':
        Object.keys(COLORS).forEach((color, i) => this.tone(t + 0.37 + i * 0.095, PITCH[color] * (i === 4 ? 2 : 1), 0.36, 0.16));
        break;
    }
  }
}
