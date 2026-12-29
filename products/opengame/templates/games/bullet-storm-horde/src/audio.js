(() => {
  'use strict';

  class HordeAudio {
    constructor() {
      this.enabled = true;
      this.last = {};
    }

    wake() {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!this.enabled || !Audio) return;
      try {
        if (!this.context) {
          const ctx = this.context = new Audio();
          const compressor = ctx.createDynamicsCompressor();
          compressor.threshold.value = -16;
          compressor.ratio.value = 6;
          this.master = ctx.createGain();
          this.master.gain.value = .38;
          this.master.connect(compressor);
          compressor.connect(ctx.destination);
          this.noiseBuffer = ctx.createBuffer(1, Math.round(ctx.sampleRate * .46), ctx.sampleRate);
          const noise = this.noiseBuffer.getChannelData(0);
          for (let i = 0; i < noise.length; i++) noise[i] = Math.random() * 2 - 1;
        }
        if (this.context.state !== 'running') this.context.resume().catch(() => {});
      } catch {
        this.context = null;
      }
    }

    toggle() {
      this.enabled = !this.enabled;
      if (this.enabled) this.wake();
      if (this.master && this.context) {
        this.master.gain.setTargetAtTime(this.enabled ? .38 : .0001, this.context.currentTime, .025);
      }
      return this.enabled;
    }

    sweep(start, end, duration, volume, wave = 'sine', delay = 0) {
      const ctx = this.context;
      const at = ctx.currentTime + delay;
      const oscillator = ctx.createOscillator();
      const envelope = ctx.createGain();
      oscillator.type = wave;
      oscillator.frequency.setValueAtTime(start, at);
      oscillator.frequency.exponentialRampToValueAtTime(end, at + duration);
      envelope.gain.setValueAtTime(.001, at);
      envelope.gain.exponentialRampToValueAtTime(volume, at + .009);
      envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
      oscillator.connect(envelope);
      envelope.connect(this.master);
      oscillator.start(at);
      oscillator.stop(at + duration + .012);
    }

    texture(from, to, duration, volume, type = 'bandpass') {
      const ctx = this.context;
      const at = ctx.currentTime;
      const buffer = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const envelope = ctx.createGain();
      buffer.buffer = this.noiseBuffer;
      filter.type = type;
      filter.Q.value = 1.2;
      filter.frequency.setValueAtTime(from, at);
      filter.frequency.exponentialRampToValueAtTime(to, at + duration);
      envelope.gain.setValueAtTime(volume, at);
      envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
      buffer.connect(filter);
      filter.connect(envelope);
      envelope.connect(this.master);
      buffer.start(at);
      buffer.stop(at + duration + .02);
    }

    cue(type, count = 1) {
      if (!this.enabled || this.context?.state !== 'running') return;
      const now = this.context.currentTime;
      if (now - (this.last[type] ?? -1) < .055) return;
      this.last[type] = now;
      switch (type) {
        case 'shoot':
          this.texture(2350, 350, .066, .48 + count * .035);
          this.sweep(155, 45, .086, .19, 'triangle');
          this.sweep(780, 320, .035, .065, 'square', .021);
          break;
        case 'spark': this.texture(1850, 780, .035, .15); break;
        case 'kill':
          this.texture(970, 180, .115, .37);
          this.sweep(106, 47, .10, .20, 'triangle');
          break;
        case 'pickup':
          this.sweep(512, 880, .07, .12, 'sine');
          this.sweep(1160, 1470, .07, .09, 'triangle', .035);
          break;
        case 'blast':
        case 'surge':
          this.texture(1200, 76, .34, .65, 'lowpass');
          this.sweep(98, 34, .40, .43);
          if (type === 'surge') this.sweep(580, 1530, .29, .15, 'triangle', .025);
          break;
        case 'damage':
          this.texture(350, 100, .17, .47, 'lowpass');
          this.sweep(146, 64, .23, .3, 'sawtooth');
          break;
        case 'boss':
          this.sweep(87, 64, .40, .27, 'sawtooth');
          this.sweep(96, 61, .36, .22, 'triangle', .24);
          break;
        case 'level':
        case 'equip':
        case 'start':
        case 'win':
          for (const [i, hz] of (type === 'win' ? [392, 523, 659, 784] : [330, 495, 660]).entries()) {
            this.sweep(hz, hz * 1.015, .17 + i * .015, .14, 'triangle', i * .068);
          }
          break;
        case 'loss':
          this.sweep(185, 55, .4, .2, 'triangle');
          break;
      }
    }
  }

  window.BulletStorm.HordeAudio = HordeAudio;
})();
