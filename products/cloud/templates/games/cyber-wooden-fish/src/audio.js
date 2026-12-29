import { TONES } from './config.js';

export class FishAudio {
  constructor() {
    this.context = null;
    this.voices = new Set();
  }

  unlock() {
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      if (!this.context) {
        this.context = new AudioContext();
        this.output = this.context.createGain();
        this.output.gain.value = 0.42;
        const limiter = this.context.createDynamicsCompressor();
        limiter.threshold.value = -14;
        this.output.connect(limiter).connect(this.context.destination);
        const length = Math.ceil(this.context.sampleRate * 0.035);
        this.transient = this.context.createBuffer(1, length, this.context.sampleRate);
        const samples = this.transient.getChannelData(0);
        for (let i = 0; i < length; i++) {
          samples[i] = (Math.random() * 2 - 1) * Math.exp(-i / length * 8);
        }
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  mute(muted) {
    if (this.context) this.output.gain.setTargetAtTime(muted ? 0 : 0.42, this.context.currentTime, 0.02);
  }

  strike(tone, soft = false) {
    const context = this.context;
    if (!context || context.state === 'closed') return;
    const preset = TONES[tone];
    const now = context.currentTime;
    const pitch = preset.pitch * (0.987 + Math.random() * 0.026);
    const level = soft ? 0.68 : 1;
    if (this.voices.size >= 12) {
      const oldest = this.voices.values().next().value;
      for (const node of oldest) node.stop(now);
      this.voices.delete(oldest);
    }
    const sources = [];
    this.voices.add(sources);
    let tail = 0;

    for (const [ratio, gain, decay] of preset.modes) {
      const mode = context.createOscillator();
      const envelope = context.createGain();
      mode.frequency.setValueAtTime(pitch * ratio * 1.013, now);
      mode.frequency.exponentialRampToValueAtTime(pitch * ratio, now + 0.022);
      envelope.gain.setValueAtTime(0.0001, now);
      envelope.gain.exponentialRampToValueAtTime(gain * level, now + 0.006);
      envelope.gain.exponentialRampToValueAtTime(0.0001, now + decay);
      mode.connect(envelope).connect(this.output);
      mode.start(now);
      mode.stop(now + decay + 0.015);
      sources.push(mode);
      if (decay > tail) {
        mode.onended = () => this.voices.delete(sources);
        tail = decay;
      }
    }

    const knock = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    knock.buffer = this.transient;
    filter.type = 'bandpass';
    filter.frequency.value = pitch * 4.2;
    filter.Q.value = 0.75;
    gain.gain.value = preset.air * level;
    knock.connect(filter).connect(gain).connect(this.output);
    knock.start(now);
    sources.push(knock);
  }
}
