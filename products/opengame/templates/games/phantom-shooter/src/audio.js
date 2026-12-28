'use strict';

const PhantomAudio = (() => {
  class Audio {
    constructor() {
      this.context = null;
      this.muted = false;
    }

    unlock() {
      if (this.muted) return;
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      if (!this.context) {
        try {
          this.context = new Context();
        } catch {
          return;
        }
        const ctx = this.context;
        this.bus = ctx.createDynamicsCompressor();
        this.output = ctx.createGain();
        this.bus.connect(this.output).connect(ctx.destination);
        this.noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.17), ctx.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    }

    setMuted(muted) {
      this.muted = muted;
      if (this.output) this.output.gain.setTargetAtTime(muted ? 0 : 1, this.context.currentTime, 0.015);
    }

    tone(time, from, to, length, volume, shape = 'sine') {
      const ctx = this.context;
      const osc = ctx.createOscillator();
      const envelope = ctx.createGain();
      osc.type = shape;
      osc.frequency.setValueAtTime(from, time);
      osc.frequency.exponentialRampToValueAtTime(to, time + length);
      envelope.gain.setValueAtTime(0.001, time);
      envelope.gain.linearRampToValueAtTime(volume, time + 0.004);
      envelope.gain.exponentialRampToValueAtTime(0.001, time + length);
      osc.connect(envelope).connect(this.bus);
      osc.start(time);
      osc.stop(time + length);
    }

    grit(time, frequency, end, duration, amount) {
      const ctx = this.context;
      const grain = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const envelope = ctx.createGain();
      grain.buffer = this.noise;
      filter.type = 'bandpass';
      filter.Q.value = 0.8;
      filter.frequency.setValueAtTime(frequency, time);
      filter.frequency.exponentialRampToValueAtTime(end, time + duration);
      envelope.gain.setValueAtTime(amount, time);
      envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
      grain.connect(filter).connect(envelope).connect(this.bus);
      grain.start(time);
      grain.stop(time + duration);
    }

    play(event) {
      if (!this.context || this.muted) return;
      const t = this.context.currentTime;
      switch (event.type) {
        case 'shot':
          this.grit(t, 3400, 420, 0.083, 0.34);
          this.tone(t, 170, 43, 0.112, 0.2, 'triangle');
          event.path.segments.filter(segment => segment.ricochet).forEach((_, index) => {
            const delay = t + 0.044 + index * 0.046;
            this.tone(delay, 1940, 670, 0.095, 0.067, 'triangle');
          });
          break;
        case 'armor':
          this.grit(t + 0.024, 3900, 1700, 0.12, 0.16);
          this.tone(t + 0.028, 620, 164, 0.16, 0.105, 'triangle');
          break;
        case 'hit': {
          const pitch = 330 * 1.25 ** Math.min(5, event.combo);
          this.tone(t + event.combo * 0.055, pitch * 1.98, pitch, 0.12, 0.12, 'triangle');
          this.tone(t + event.combo * 0.055, pitch / 2, 80, 0.14, 0.09);
          break;
        }
        case 'start':
          [164.8, 246.9, 329.6].forEach((note, i) => this.tone(t + i * 0.055, note, note * 0.99, 0.18, 0.075, 'triangle'));
          break;
        case 'victory':
          [220, 277.2, 329.6, 440].forEach((note, i) => this.tone(t + 0.2 + i * 0.078, note, note, 0.31, 0.09, 'triangle'));
          break;
        case 'gameover':
          this.tone(t + 0.16, 164.8, 55, 0.48, 0.135, 'triangle');
          this.grit(t + 0.18, 1350, 205, 0.14, 0.06);
          break;
      }
    }
  }

  return Audio;
})();
