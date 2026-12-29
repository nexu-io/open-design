(() => {
  'use strict';

  class GolfAudio {
    constructor() {
      this.muted = false;
      this.context = null;
    }

    unlock() {
      if (this.muted) return;
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try {
        if (!this.context) {
          const context = new Audio();
          this.context = context;
          this.master = context.createGain();
          this.master.gain.value = .38;
          this.master.connect(context.destination);
          this.grain = context.createBuffer(1, context.sampleRate / 3, context.sampleRate);
          const data = this.grain.getChannelData(0);
          for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
        }
        if (this.context.state === 'suspended') this.context.resume().catch(() => {});
      } catch {
        // Audio remains optional when the host disables it.
      }
    }

    mute(muted) {
      this.muted = muted;
      if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : .38, this.context.currentTime, .018);
    }

    tone(from, to, duration, level, at, shape = 'sine') {
      const ctx = this.context;
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = shape;
      oscillator.frequency.setValueAtTime(from, at);
      oscillator.frequency.exponentialRampToValueAtTime(to, at + duration);
      gain.gain.setValueAtTime(.001, at);
      gain.gain.linearRampToValueAtTime(level, at + Math.min(.012, duration * .2));
      gain.gain.exponentialRampToValueAtTime(.001, at + duration);
      oscillator.connect(gain).connect(this.master);
      oscillator.start(at);
      oscillator.stop(at + duration);
    }

    noise(from, to, duration, level, at, quality) {
      const ctx = this.context;
      const source = ctx.createBufferSource();
      source.buffer = this.grain;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = quality;
      filter.frequency.setValueAtTime(from, at);
      filter.frequency.exponentialRampToValueAtTime(to, at + duration);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(level, at);
      gain.gain.exponentialRampToValueAtTime(.001, at + duration);
      source.connect(filter).connect(gain).connect(this.master);
      source.start(at);
      source.stop(at + duration);
    }

    play({ type, value }) {
      if (this.muted || this.context?.state !== 'running') return;
      const at = this.context.currentTime;
      switch (type) {
        case 'putt':
          this.noise(3300, 820, .075, .32 + value * .15, at, 1.3);
          this.tone(625, 282, .09, .26, at, 'triangle');
          break;
        case 'bank':
          this.tone(310 + value * 130, 168, .075, .17 + value * .21, at, 'triangle');
          this.noise(1060, 430, .042, .29, at, 2.1);
          break;
        case 'splash':
          this.noise(1600, 240, .31, .66, at, .7);
          this.tone(183, 55, .22, .28, at + .02);
          this.tone(265, 94, .12, .13, at + .093);
          break;
        case 'cup':
          this.noise(2400, 540, .11, .48, at, 2.8);
          this.tone(280, 128, .19, .4, at + .018, 'triangle');
          this.tone(456, 305, .09, .14, at + .09);
          break;
        case 'win':
          [587.33, 739.99, 880, 1174.66].forEach((note, index) => {
            this.tone(note, note, .37, .22, at + index * .075);
            this.tone(note * 2.01, note * 2, .14, .054, at + index * .075);
          });
          break;
        case 'loss':
          this.tone(330, 246.94, .2, .14, at, 'triangle');
          this.tone(221, 196, .25, .15, at + .10);
          break;
        case 'start':
          this.tone(440, 440, .11, .11, at, 'triangle');
          this.tone(659.25, 659.25, .19, .12, at + .06);
          break;
      }
    }
  }

  window.GolfAudio = GolfAudio;
})();
