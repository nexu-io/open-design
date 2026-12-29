// Short field signals combine struck metal, hide drums and a brass-like victory call.
export class FieldAudio {
  constructor() {
    this.enabled = true;
    this.context = null;
  }

  unlock() {
    if (!this.enabled || !window.AudioContext) return;
    if (!this.context) {
      this.context = new AudioContext();
      this.master = this.context.createGain();
      this.master.gain.value = 0.52;
      this.master.connect(this.context.destination);
      const rate = this.context.sampleRate;
      this.noise = this.context.createBuffer(1, Math.floor(rate * 0.3), rate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (enabled) this.unlock();
    if (this.context) this.master.gain.setTargetAtTime(enabled ? 0.52 : 0, this.context.currentTime, 0.018);
  }

  tone(time, frequency, end, duration, volume, type = 'sine') {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    oscillator.connect(envelope).connect(this.master);
    oscillator.start(time);
    oscillator.stop(time + duration + 0.02);
  }

  strike(time, frequency, duration, volume) {
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 0.9;
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    source.connect(filter).connect(envelope).connect(this.master);
    source.start(time);
    source.stop(time + duration);
  }

  play(type, owner) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    const drum = (time, force) => {
      this.tone(time, 122, 44, 0.22, force);
      this.strike(time, 370, 0.13, force * 0.7);
    };
    switch (type) {
      case 'select':
        this.tone(now, 760, 680, 0.085, 0.15, 'triangle');
        break;
      case 'invalid':
      case 'selectSource':
        this.tone(now, 200, 91, 0.13, 0.1, 'triangle');
        break;
      case 'launch':
        drum(now, owner === 'enemy' ? 0.12 : 0.24);
        drum(now + 0.087, 0.11);
        break;
      case 'clash':
        this.strike(now, 2600, 0.16, 0.29);
        this.tone(now, 545, 420, 0.19, 0.12, 'triangle');
        break;
      case 'reinforce':
        this.tone(now, 330, 370, 0.13, 0.12, 'triangle');
        break;
      case 'capture':
        drum(now, 0.26);
        for (const [i, note] of (owner === 'player' ? [293.66, 440, 587.33] : [220, 196]).entries()) {
          this.tone(now + i * 0.067, note, note * 0.995, 0.26, 0.19, 'triangle');
        }
        break;
      case 'victory':
      case 'gameover': {
        const notes = type === 'victory' ? [196, 293.66, 392, 493.88, 392] : [220, 196, 146.83];
        for (const [i, note] of notes.entries()) {
          const time = now + i * 0.135;
          if (i % 2 === 0) drum(time, 0.23);
          this.tone(time, note, note * 0.997, 0.41, 0.22, 'triangle');
          this.tone(time, note * 2, note * 1.993, 0.29, 0.048, 'sawtooth');
        }
        break;
      }
    }
  }
}
