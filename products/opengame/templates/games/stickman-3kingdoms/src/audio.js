(() => {
  'use strict';

  class BattleAudio {
    constructor() {
      this.muted = false;
      this.context = null;
      this.lastImpact = -1;
    }

    unlock() {
      if (this.muted) return;
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      if (!this.context) {
        try {
          this.context = new Audio();
        } catch {
          return;
        }
        this.master = this.context.createGain();
        this.master.gain.value = 0.43;
        this.master.connect(this.context.destination);
        this.noise = this.context.createBuffer(1, this.context.sampleRate * 0.32, this.context.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    }

    toggle() {
      this.muted = !this.muted;
      if (!this.muted) this.unlock();
      if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.43, this.context.currentTime, 0.015);
      return this.muted;
    }

    tone(type, start, end, time, len, volume) {
      const ctx = this.context;
      const oscillator = ctx.createOscillator();
      const envelope = ctx.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(start, time);
      oscillator.frequency.exponentialRampToValueAtTime(end, time + len);
      envelope.gain.setValueAtTime(0.001, time);
      envelope.gain.exponentialRampToValueAtTime(volume, time + 0.012);
      envelope.gain.exponentialRampToValueAtTime(0.001, time + len);
      oscillator.connect(envelope).connect(this.master);
      oscillator.start(time);
      oscillator.stop(time + len + 0.02);
    }

    air(time, len, start, end, volume, q = 1) {
      const ctx = this.context;
      const source = ctx.createBufferSource();
      const filter = ctx.createBiquadFilter();
      const envelope = ctx.createGain();
      source.buffer = this.noise;
      filter.type = 'bandpass';
      filter.Q.value = q;
      filter.frequency.setValueAtTime(start, time);
      filter.frequency.exponentialRampToValueAtTime(end, time + len);
      envelope.gain.setValueAtTime(volume, time);
      envelope.gain.exponentialRampToValueAtTime(0.001, time + len);
      source.connect(filter).connect(envelope).connect(this.master);
      source.start(time);
      source.stop(time + len);
    }

    drum(time, pitch, volume) {
      this.tone('sine', pitch * 1.7, pitch, time, 0.28, volume);
      this.air(time, 0.11, 490, 159, volume * 0.44, 0.55);
    }

    gong(time, pitch, volume) {
      for (const [ratio, loudness, length] of [[1, 1, 0.67], [2.68, 0.33, 0.51], [4.12, 0.23, 0.27]]) {
        this.tone('sine', pitch * ratio, pitch * ratio * 0.975, time, length, volume * loudness);
      }
    }

    play(events) {
      if (this.muted || this.context?.state !== 'running') return;
      const t = this.context.currentTime;
      for (const event of events) {
        switch (event.type) {
          case 'slash':
            this.air(t, 0.18, 620 + event.combo * 340, 210, 0.25, 0.75);
            this.tone('triangle', 270 + event.combo * 110, 120, t, 0.15, 0.1);
            break;
          case 'sweep':
            this.drum(t, 52, 0.31);
            this.air(t, 0.31, 2850, 215, 0.48, 0.62);
            this.gong(t + 0.06, 217, 0.12);
            break;
          case 'hit':
          case 'block':
            if (t - this.lastImpact < 0.055) break;
            this.lastImpact = t;
            if (event.type === 'block') this.gong(t, 517, 0.12);
            else {
              this.drum(t, event.heavy ? 47 : 81, 0.17);
              this.air(t, 0.09, 1550, 420, 0.16);
            }
            break;
          case 'arrow':
            this.air(t, 0.14, 1120, 2120, 0.075, 2.3);
            break;
          case 'wave':
            this.drum(t, 59, 0.26);
            this.drum(t + 0.16, 53, 0.22);
            break;
          case 'rally':
            this.drum(t, 57, 0.38);
            this.drum(t + 0.18, 53, 0.27);
            this.tone('triangle', 219, 293, t + 0.13, 0.42, 0.14);
            this.gong(t + 0.37, 392, 0.17);
            break;
          case 'heal':
            this.gong(t, 392, 0.13);
            this.gong(t + 0.115, 587, 0.105);
            break;
          case 'victory':
            for (const [i, pitch] of [220, 293.7, 329.6, 440].entries()) this.gong(t + i * 0.13, pitch, 0.18);
            this.drum(t, 61, 0.22);
            break;
          case 'gameover':
            this.drum(t, 45, 0.35);
            this.gong(t + 0.19, 147, 0.19);
            break;
        }
      }
    }
  }

  Kingdoms.BattleAudio = BattleAudio;
})();
