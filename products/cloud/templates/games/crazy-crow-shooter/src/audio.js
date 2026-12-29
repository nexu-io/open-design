import { clamp } from './game.js';

export class OrchardAudio {
  muted = false;
  context = null;

  unlock() {
    try {
      if (this.muted) return;
      if (!this.context) {
        const Context = window.AudioContext || window.webkitAudioContext;
        if (!Context) return;
        this.context = new Context();
        const frames = Math.floor(this.context.sampleRate * 0.26);
        this.noise = this.context.createBuffer(1, frames, this.context.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < frames; i++) samples[i] = Math.random() * 2 - 1;
        this.output = this.context.createGain();
        this.output.gain.value = 0.6;
        this.output.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.muted = true;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.value = muted ? 0 : 0.6;
    if (!muted) this.unlock();
  }

  tone(at, duration, start, end, volume, shape = 'triangle') {
    const voice = this.context.createOscillator();
    const gain = this.context.createGain();
    voice.type = shape;
    voice.frequency.setValueAtTime(start, at);
    voice.frequency.exponentialRampToValueAtTime(end, at + duration);
    gain.gain.setValueAtTime(0.001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + 0.009);
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    voice.connect(gain).connect(this.output);
    voice.start(at);
    voice.stop(at + duration + 0.01);
  }

  burst(at, duration, frequency, volume, resonance = 0.8) {
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const gain = this.context.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.Q.value = resonance;
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.45, at + duration);
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    source.connect(filter).connect(gain).connect(this.output);
    source.start(at);
    source.stop(at + duration);
  }

  play(name, data) {
    if (this.muted || this.context?.state !== 'running') return;
    const at = this.context.currentTime + 0.012;
    switch (name) {
      case 'shot':
        this.burst(at, 0.13, 2500, 0.45);
        this.tone(at, 0.09, 170, 48, 0.11, 'sine');
        break;
      case 'dry':
        this.burst(at, 0.035, 4300, 0.12, 4);
        break;
      case 'hit': {
        const pitch = 440 * 2 ** (clamp(data.multiplier - 1, 0, 4) / 7);
        this.tone(at + 0.015, 0.095, 360, 145, 0.1, 'sawtooth');
        this.burst(at + 0.023, 0.14, 1250, 0.17);
        this.tone(at + 0.04, 0.19, pitch * 1.5, pitch, 0.12);
        if (data.type === 'gold') this.tone(at + 0.12, 0.24, pitch * 2.25, pitch * 2, 0.1, 'sine');
        break;
      }
      case 'crack':
        this.burst(at, 0.105, 3100, 0.26, 5);
        this.tone(at, 0.1, 215, 98, 0.12, 'square');
        break;
      case 'escape':
        this.tone(at, 0.14, 230, 108, 0.12, 'sawtooth');
        break;
      case 'reload':
        this.burst(at, 0.09, 4800, 0.22, 3);
        this.burst(at + 0.13, 0.06, 4100, 0.2, 4);
        break;
      case 'loaded':
      case 'clean':
        this.burst(at, 0.055, 3800, 0.27, 3);
        this.tone(at + 0.02, 0.11, 520, 380, 0.1);
        if (name === 'clean') this.tone(at + 0.08, 0.22, 1046, 880, 0.11);
        break;
      case 'wave':
        this.tone(at, 0.16, 330, 294, 0.1);
        this.tone(at + 0.12, 0.18, 530, 440, 0.1);
        break;
      case 'victory':
        [392, 494, 587, 784].forEach((pitch, i) => this.tone(at + i * 0.11, 0.48, pitch * 1.012, pitch, 0.11));
        break;
      case 'gameover':
        [330, 262, 165].forEach((pitch, i) => this.tone(at + i * 0.14, 0.4, pitch, pitch * 0.75, 0.13));
        break;
    }
  }
}
