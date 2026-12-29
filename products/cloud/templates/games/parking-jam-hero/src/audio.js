export class ParkingAudio {
  constructor() {
    this.muted = true;
  }

  unlock() {
    if (this.muted) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!this.context) {
      this.context = new Context();
      this.master = this.context.createGain();
      this.master.gain.value = 0.35;
      const limiter = this.context.createDynamicsCompressor();
      this.master.connect(limiter).connect(this.context.destination);

      const length = Math.ceil(this.context.sampleRate * 0.21);
      this.gravel = this.context.createBuffer(1, length, this.context.sampleRate);
      const samples = this.gravel.getChannelData(0);
      let seed = 1234;
      for (let i = 0; i < length; i++) {
        seed = (seed * 16807) % 2147483647;
        samples[i] = seed / 1073741824 - 1;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (!muted) this.unlock();
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : 0.35, this.context.currentTime, 0.018);
  }

  tone(wave, from, to, duration, volume, delay = 0, cutoff = 2200) {
    if (this.muted || this.context?.state !== 'running') return;
    const time = this.context.currentTime + delay;
    const oscillator = this.context.createOscillator();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, time);
    oscillator.frequency.exponentialRampToValueAtTime(to, time + duration);
    filter.frequency.value = cutoff;
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.016);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    oscillator.connect(filter).connect(envelope).connect(this.master);
    oscillator.start(time);
    oscillator.stop(time + duration + 0.01);
  }

  grit(frequency, volume) {
    if (this.muted || this.context?.state !== 'running') return;
    const time = this.context.currentTime;
    const noise = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const gain = this.context.createGain();
    noise.buffer = this.gravel;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, time);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.37, time + 0.18);
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.18);
    noise.connect(filter).connect(gain).connect(this.master);
    noise.start(time);
  }

  play(event, combo = 1) {
    switch (event) {
      case 'start':
        this.tone('square', 440, 438, 0.09, 0.13, 0, 1000);
        this.tone('square', 659, 656, 0.14, 0.14, 0.11, 1200);
        break;
      case 'drive':
        this.tone('sawtooth', 39, 113, 0.43, 0.24, 0, 350);
        this.tone('triangle', 78, 186, 0.33, 0.11, 0.02, 690);
        this.grit(510, 0.08);
        break;
      case 'blocked':
        this.tone('triangle', 108, 43, 0.14, 0.33, 0, 530);
        this.grit(1250, 0.24);
        this.tone('square', 340, 326, 0.12, 0.09, 0.09, 1030);
        this.tone('square', 402, 386, 0.12, 0.07, 0.09, 1030);
        break;
      case 'wrong':
        this.tone('triangle', 374, 255, 0.1, 0.12);
        break;
      case 'exit': {
        const pitch = 533 + Math.min(combo, 7) * 28;
        this.tone('sine', pitch, pitch, 0.12, 0.15);
        this.tone('triangle', pitch * 1.5, pitch * 1.49, 0.15, 0.095, 0.06);
        break;
      }
      case 'win':
        [392, 523, 659, 784].forEach((pitch, index) => this.tone('triangle', pitch, pitch, 0.27, 0.16, 0.11 * index));
        break;
      case 'loss':
        this.tone('sawtooth', 180, 80, 0.34, 0.18, 0.05, 360);
        break;
    }
  }
}
