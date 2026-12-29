(() => {
  class Audio {
    constructor() {
      this.context = null;
      this.muted = false;
      this.lastThud = -1;
    }

    unlock() {
      if (!this.context) {
        const Context = window.AudioContext || window.webkitAudioContext;
        if (!Context) return;
        try {
          this.context = new Context();
          this.output = this.context.createGain();
          this.output.gain.value = this.muted ? 0 : .42;
          this.output.connect(this.context.destination);
          const length = this.context.sampleRate * .18 | 0;
          this.shell = this.context.createBuffer(1, length, this.context.sampleRate);
          const data = this.shell.getChannelData(0);
          for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2;
        } catch {
          this.context = null;
          return;
        }
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    }

    toggle() {
      this.muted = !this.muted;
      if (this.context) this.output.gain.setTargetAtTime(this.muted ? 0 : .42, this.context.currentTime, .025);
    }

    tone(time, start, end, duration, volume, wave = 'sine') {
      const ctx = this.context;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(start, time);
      osc.frequency.exponentialRampToValueAtTime(end, time + duration);
      gain.gain.setValueAtTime(.001, time);
      gain.gain.linearRampToValueAtTime(volume, time + .008);
      gain.gain.exponentialRampToValueAtTime(.001, time + duration);
      osc.connect(gain).connect(this.output);
      osc.start(time);
      osc.stop(time + duration + .01);
    }

    event(type, data) {
      if (!this.context || this.context.state !== 'running' || this.muted) return;
      const ctx = this.context;
      const now = ctx.currentTime;
      if (type === 'drop') this.tone(now, 420, 125, .24, .16, 'triangle');
      if (type === 'ink') this.tone(now, 360, 300, .05, .05, 'triangle');
      if (type === 'thud' && now - this.lastThud > .09) {
        this.lastThud = now;
        this.tone(now, 150, 49, .11, .21);
      }
      if (type === 'crack') {
        const burst = ctx.createBufferSource();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();
        burst.buffer = this.shell;
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1900, now);
        filter.frequency.exponentialRampToValueAtTime(540, now + .12);
        filter.Q.value = 1.25;
        gain.gain.value = .74;
        burst.connect(filter).connect(gain).connect(this.output);
        burst.start(now);
        this.tone(now + .022, 290 + data.combo * 95, 170 + data.combo * 95, .15, .24, 'triangle');
      }
      if (type === 'win') [523, 659, 784, 1047].forEach((note, i) => {
        this.tone(now + i * .077, note, note * .997, .22, .17, 'triangle');
      });
      if (type === 'loss') this.tone(now, 240, 87, .33, .15, 'triangle');
    }
  }

  window.DrawToSmash.Audio = Audio;
})();
