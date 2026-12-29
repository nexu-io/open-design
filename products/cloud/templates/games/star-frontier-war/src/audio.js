export class FlightAudio {
  constructor() {
    this.muted = false;
    this.nextShot = 0;
  }

  unlock() {
    if (this.muted || !window.AudioContext) return;
    if (!this.context) {
      this.context = new AudioContext();
      const ctx = this.context;
      this.bus = ctx.createGain();
      this.bus.gain.value = 0.41;
      this.bus.connect(ctx.destination);
      this.debris = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.64), ctx.sampleRate);
      const data = this.debris.getChannelData(0);
      let rumble = 0;
      for (let i = 0; i < data.length; i++) {
        const grit = Math.random() * 2 - 1;
        rumble = 0.89 * rumble + 0.11 * grit;
        data[i] = rumble * 0.75 + grit * 0.25;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.context) this.bus.gain.setTargetAtTime(muted ? 0 : 0.41, this.context.currentTime, 0.02);
  }

  tone(wave, from, to, length, volume, delay = 0, pan = 0) {
    const ctx = this.context;
    const now = ctx.currentTime + delay;
    const voice = ctx.createOscillator();
    const envelope = ctx.createGain();
    const stereo = ctx.createStereoPanner();
    voice.type = wave;
    voice.frequency.setValueAtTime(from, now);
    voice.frequency.exponentialRampToValueAtTime(to, now + length);
    envelope.gain.setValueAtTime(0.001, now);
    envelope.gain.exponentialRampToValueAtTime(volume, now + Math.min(length / 3, 0.012));
    envelope.gain.exponentialRampToValueAtTime(0.001, now + length);
    stereo.pan.value = pan;
    voice.connect(envelope).connect(stereo).connect(this.bus);
    voice.start(now);
    voice.stop(now + length + 0.01);
  }

  impact(length, frequency, volume) {
    const ctx = this.context;
    const now = ctx.currentTime;
    const debris = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    debris.buffer = this.debris;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(frequency, now);
    filter.frequency.exponentialRampToValueAtTime(125, now + length);
    envelope.gain.setValueAtTime(volume, now);
    envelope.gain.exponentialRampToValueAtTime(0.001, now + length);
    debris.connect(filter).connect(envelope).connect(this.bus);
    debris.start();
    debris.stop(now + length);
  }

  play(type, power = 1) {
    if (this.muted || this.context?.state !== 'running') return;
    switch (type) {
      case 'launch':
        this.tone('sine', 65, 202, 0.33, 0.26);
        this.tone('triangle', 226, 452, 0.24, 0.12, 0.14);
        break;
      case 'plasma':
        if (this.context.currentTime < this.nextShot) break;
        this.nextShot = this.context.currentTime + 0.12;
        this.tone('triangle', 770 + power * 160, 155, 0.105, 0.095, 0, -0.36);
        this.tone('sine', 577 + power * 120, 135, 0.088, 0.12, 0.021, 0.36);
        break;
      case 'burst':
        this.impact(0.19, 1570, 0.36);
        this.tone('sine', 128, 49, 0.17, 0.22);
        break;
      case 'damage':
        this.impact(0.34, 770, 0.72);
        this.tone('sawtooth', 111, 42, 0.26, 0.16);
        break;
      case 'warning':
        for (const delay of [0, 0.28]) this.tone('triangle', 210, 138, 0.24, 0.21, delay);
        break;
      case 'volley':
        this.tone('sine', 184, 57, 0.18, 0.16);
        break;
      case 'supply':
        [523.25, 659.25, 783.99, 1046.5].forEach((frequency, i) => {
          this.tone('triangle', frequency, frequency, 0.16, 0.18, i * 0.054);
        });
        break;
      case 'boss-down':
        this.impact(0.6, 2250, 0.82);
        this.tone('sine', 81, 30, 0.52, 0.39);
        [261.63, 392, 523.25].forEach((frequency, i) => {
          this.tone('triangle', frequency, frequency, 0.3, 0.16, 0.23 + i * 0.1);
        });
        break;
    }
  }
}
