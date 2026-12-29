import { CRYSTALS } from './config.js';

export class CoveAudio {
  muted = false;

  unlock() {
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine || this.muted) return;
    try {
      if (!this.context) {
        const ctx = this.context = new AudioEngine();
        this.master = ctx.createGain();
        this.master.gain.value = .58;
        this.master.connect(ctx.destination);
        this.air = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .16), ctx.sampleRate);
        const samples = this.air.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Play remains available when the host disables audio.
    }
  }

  toggle() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : .58, this.context.currentTime, .015);
    if (!this.muted) this.unlock();
    return this.muted;
  }

  tone(time, frequency, end, duration, volume, wave = 'sine') {
    const ctx = this.context;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .012);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    oscillator.connect(envelope).connect(this.master);
    oscillator.start(time);
    oscillator.stop(time + duration + .018);
  }

  splash(time, pitch, duration, volume) {
    const ctx = this.context;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    source.buffer = this.air;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(pitch, time);
    filter.frequency.exponentialRampToValueAtTime(pitch * .47, time + duration);
    filter.Q.value = 1.6;
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    source.connect(filter).connect(envelope).connect(this.master);
    source.start(time);
    source.stop(time + duration);
  }

  play(type, info = {}) {
    if (!this.master || this.context.state !== 'running' || this.muted) return;
    const now = this.context.currentTime;
    const note = CRYSTALS[info.color]?.note ?? 659.25;
    switch (type) {
      case 'launch':
        this.tone(now, 165, 510, .15, .18, 'triangle');
        this.splash(now + .02, 1450, .12, .26);
        break;
      case 'bounce':
        this.tone(now, 1150, 610, .105, .15);
        break;
      case 'stick':
        this.tone(now, note * .73, note * .49, .12, .16, 'triangle');
        break;
      case 'swap':
        this.tone(now, note * .75, note, .12, .16);
        break;
      case 'pop': {
        const count = Math.min(info.popped.length, 6);
        const intervals = [1, 1.25, 1.5, 2, 2.5, 3];
        for (let i = 0; i < count; i++) {
          const t = now + i * .043;
          const pitch = note * intervals[i] * Math.min(1.55, 1 + (info.combo - 1) * .08);
          this.tone(t, pitch, pitch * .97, .19, .145);
          this.splash(t, 2300, .072, .16);
        }
        if (info.fallen.length) this.tone(now + .09, 340, 73, .34, .2, 'triangle');
        break;
      }
      case 'drop':
        this.tone(now, 149, 52, .33, .19, 'triangle');
        this.splash(now, 460, .15, .33);
        break;
      case 'start':
      case 'victory':
        (type === 'start' ? [392, 587.33, 783.99] : [523.25, 659.25, 783.99, 1046.5, 1318.51])
          .forEach((pitch, i) => this.tone(now + i * .075, pitch, pitch, .28, .147, 'triangle'));
        break;
      case 'gameover':
        [392, 329.63, 261.63].forEach((pitch, i) => this.tone(now + i * .1, pitch, pitch * .86, .28, .13));
        break;
    }
  }
}
