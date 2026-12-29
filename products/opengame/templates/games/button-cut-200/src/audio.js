export class TailorAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.ctx) {
      try {
        this.ctx = new Audio();
      } catch {
        return;
      }
      this.output = this.ctx.createGain();
      this.output.gain.value = .34;
      this.output.connect(this.ctx.destination);
      this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate / 7, this.ctx.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setMuted(value) {
    this.muted = value;
    if (this.output) this.output.gain.setTargetAtTime(value ? 0 : .34, this.ctx.currentTime, .015);
  }

  ring(at, pitch, length, volume, type = 'sine', end = pitch) {
    const voice = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(pitch, at);
    voice.frequency.exponentialRampToValueAtTime(end, at + length);
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + .005);
    gain.gain.exponentialRampToValueAtTime(.0001, at + length);
    voice.connect(gain).connect(this.output);
    voice.start(at);
    voice.stop(at + length + .01);
  }

  brush(at, from, to, length, volume, pan) {
    const source = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    const stereo = this.ctx.createStereoPanner?.();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.Q.value = .85;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + length);
    gain.gain.setValueAtTime(.0001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + .009);
    gain.gain.exponentialRampToValueAtTime(.0001, at + length);
    source.connect(filter).connect(gain);
    if (stereo) {
      stereo.pan.value = pan;
      gain.connect(stereo).connect(this.output);
    } else gain.connect(this.output);
    source.start(at, 0, length + .006);
  }

  cut(count, pan) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    this.brush(t, 1350, 4900, .091, .38, pan);
    this.brush(t + .047, 6300, 1800, .065, .63, pan);
    this.ring(t + .049, 2660, .044, .11, 'sine', 1750);
    this.ring(t + .052, 4900, .034, .072, 'sine', 4270);
    for (let i = 0; i < count; i++) {
      const landing = t + .105 + i * .026;
      const pitch = 610 + (i % 4) * 104;
      this.ring(landing, pitch, .14, .15, 'triangle', pitch * .91);
      this.ring(landing + .003, pitch * 2.47, .055, .07);
    }
  }

  miss() {
    if (!this.ctx || this.muted) return;
    this.brush(this.ctx.currentTime, 1020, 440, .105, .2, 0);
  }

  finish() {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime + .29;
    [523, 659, 784, 1047].forEach((pitch, i) => {
      this.ring(t + i * .075, pitch, .24, .125, 'triangle');
      this.ring(t + i * .075, pitch * 2, .095, .044);
    });
  }
}
