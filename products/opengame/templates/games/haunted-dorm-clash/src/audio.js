// Design the dorm soundscape with detuned glass tones and short filtered impacts.
export class DormAudio {
  constructor() {
    this.muted = false;
    this.lastShot = -Infinity;
    this.lastPulse = -Infinity;
  }

  unlock() {
    if (this.muted || !globalThis.AudioContext) return;
    if (!this.context) {
      const ctx = this.context = new AudioContext();
      this.output = ctx.createGain();
      this.output.gain.value = 0.38;
      this.output.connect(ctx.destination);
      this.noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.3), ctx.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(value) {
    this.muted = value;
    if (this.context) this.output.gain.setTargetAtTime(value ? 0 : 0.38, this.context.currentTime, 0.018);
  }

  tone(type, from, to, length, volume, delay = 0) {
    const ctx = this.context;
    const at = ctx.currentTime + delay;
    const voice = ctx.createOscillator();
    const envelope = ctx.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(from, at);
    voice.frequency.exponentialRampToValueAtTime(to, at + length);
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + length);
    voice.connect(envelope).connect(this.output);
    voice.start(at);
    voice.stop(at + length + 0.01);
  }

  impact(frequency, length, volume) {
    const ctx = this.context;
    const noise = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    const at = ctx.currentTime;
    noise.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 1.1;
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + length);
    noise.connect(filter).connect(envelope).connect(this.output);
    noise.start(at, 0, length);
  }

  play({ type, player, breached }) {
    if (this.muted || this.context?.state !== 'running') return;
    const time = this.context.currentTime;
    switch (type) {
      case 'start':
        this.tone('sine', 165, 103, 0.28, 0.24);
        this.tone('triangle', 246, 239, 0.26, 0.10, 0.045);
        break;
      case 'alarm':
        this.tone('sawtooth', 106, 53, 0.67, 0.14);
        this.tone('triangle', 149, 131, 0.58, 0.13, 0.12);
        break;
      case 'strike':
        this.impact(breached ? 610 : 330, 0.21, player ? 0.49 : 0.19);
        this.tone('triangle', 108, 43, 0.23, player ? 0.3 : 0.11);
        break;
      case 'shot':
        if (time - this.lastShot < 0.07) break;
        this.lastShot = time;
        this.tone('triangle', 960, 170, 0.1, 0.15);
        break;
      case 'claim':
      case 'build':
        this.impact(1250, 0.07, 0.15);
        this.tone('triangle', 439, 443, 0.14, 0.18);
        this.tone('sine', 659, 662, 0.17, 0.16, 0.075);
        break;
      case 'coin':
        this.tone('sine', 950, 1200, 0.085, 0.065);
        break;
      case 'freeze':
        this.impact(3200, 0.25, 0.22);
        this.tone('sine', 1600, 480, 0.28, 0.09);
        break;
      case 'denied':
        this.tone('triangle', 157, 95, 0.13, 0.12);
        break;
      case 'victory':
        [262, 330, 392, 523].forEach((hz, i) => this.tone('triangle', hz, hz * 1.007, 0.42, 0.14, i * 0.11));
        break;
      case 'gameover':
        [185, 147, 70].forEach((hz, i) => this.tone('triangle', hz, hz / 1.45, 0.45, 0.22, i * 0.13));
        break;
    }
  }

  pulse(urgent) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    if (now - this.lastPulse < (urgent ? 0.76 : 2.45)) return;
    this.lastPulse = now;
    this.tone('sine', 58, 41, 0.18, urgent ? 0.32 : 0.16);
    this.tone('sine', 54, 38, 0.19, urgent ? 0.22 : 0.09, 0.16);
  }
}
