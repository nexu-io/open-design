export class CannonAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted || !window.AudioContext) return;
    if (!this.context) {
      const context = new AudioContext();
      this.context = context;
      this.master = context.createGain();
      this.master.gain.value = 0.38;
      this.master.connect(context.destination);
      this.noise = context.createBuffer(1, context.sampleRate * 0.4, context.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (!this.muted) this.unlock();
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.38, this.context.currentTime, 0.025);
    return this.muted;
  }

  tone(from, to, duration, volume, shape = 'sine', delay = 0) {
    const context = this.context;
    const time = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + duration);
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    oscillator.connect(envelope).connect(this.master);
    oscillator.start(time);
    oscillator.stop(time + duration);
  }

  grit(frequency, duration, volume, type) {
    const context = this.context;
    const time = context.currentTime;
    const sound = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    sound.buffer = this.noise;
    filter.type = type;
    filter.frequency.setValueAtTime(frequency, time);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.35, time + duration);
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    sound.connect(filter).connect(envelope).connect(this.master);
    sound.start(time);
    sound.stop(time + duration);
  }

  play(type) {
    if (!this.context || this.context.state !== 'running' || this.muted) return;
    switch (type) {
      case 'fire':
        this.tone(146, 43, 0.25, 0.60, 'triangle');
        this.grit(760, 0.18, 0.38, 'lowpass');
        this.tone(420, 690, 0.16, 0.075, 'sine', 0.045);
        break;
      case 'gate':
        [587, 784, 1175].forEach((note, i) => this.tone(note, note * 1.03, 0.14, 0.105, 'sine', i * 0.041));
        break;
      case 'hit':
        this.tone(206, 101, 0.085, 0.17, 'triangle');
        this.grit(1500, 0.065, 0.16, 'bandpass');
        break;
      case 'break':
        this.tone(252, 77, 0.13, 0.23, 'triangle');
        this.grit(2150, 0.16, 0.28, 'bandpass');
        break;
      case 'blast':
        this.tone(113, 32, 0.34, 0.7, 'sine');
        this.grit(1300, 0.33, 0.55, 'lowpass');
        break;
      case 'win':
      case 'loss': {
        const notes = type === 'win' ? [392, 494, 587, 784] : [294, 220, 147];
        notes.forEach((note, i) => this.tone(note, note, i === notes.length - 1 ? 0.35 : 0.15, 0.18, 'triangle', i * 0.10));
        break;
      }
    }
  }
}
