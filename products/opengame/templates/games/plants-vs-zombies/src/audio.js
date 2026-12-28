// Ceramic chimes for garden tools and a springy metal rattle for the yard machines.
export class GardenAudio {
  constructor() {
    this.muted = false;
    this.lastPlayed = new Map();
  }

  unlock() {
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      this.context = new Audio();
      this.volume = this.context.createGain();
      this.volume.gain.value = this.muted ? 0 : 0.32;
      const compressor = this.context.createDynamicsCompressor();
      this.volume.connect(compressor);
      compressor.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    this.unlock();
    if (this.volume) this.volume.gain.setTargetAtTime(this.muted ? 0 : 0.32, this.context.currentTime, 0.025);
    return this.muted;
  }

  note(start, frequency, end, duration, gain, type = 'sine') {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(end, start + duration * 0.75);
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(gain, start + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(envelope);
    envelope.connect(this.volume);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.01);
  }

  rustle(start, duration, frequency, gain) {
    const length = Math.ceil(this.context.sampleRate * duration);
    const buffer = this.context.createBuffer(1, length, this.context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = (Math.random() * 2 - 1) * (1 - i / length) ** 2;
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    source.buffer = buffer;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, start);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.38, start + duration);
    filter.Q.value = 0.9;
    envelope.gain.value = gain;
    source.connect(filter);
    filter.connect(envelope);
    envelope.connect(this.volume);
    source.start(start);
  }

  play(type) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    if (now - (this.lastPlayed.get(type) ?? -1) < 0.075) return;
    this.lastPlayed.set(type, now);
    switch (type) {
      case 'collect':
        this.note(now, 784, 776, 0.17, 0.2);
        this.note(now + 0.045, 1175, 1164, 0.24, 0.13);
        this.note(now + 0.087, 1568, 1552, 0.26, 0.08);
        break;
      case 'plant':
      case 'dig':
        this.rustle(now, 0.13, 1300, 0.24);
        this.note(now, 191, 104, 0.12, 0.19, 'triangle');
        break;
      case 'fire':
        this.note(now, 432, 232, 0.075, 0.09, 'triangle');
        break;
      case 'hit':
        this.rustle(now, 0.07, 1900, 0.12);
        break;
      case 'bite':
        this.rustle(now, 0.16, 820, 0.29);
        this.note(now, 158, 92, 0.12, 0.12, 'square');
        break;
      case 'blast':
      case 'sweep':
        this.rustle(now, 0.48, type === 'sweep' ? 930 : 330, 0.46);
        this.note(now, 128, 44, 0.38, 0.33, 'triangle');
        break;
      case 'break':
        this.rustle(now, 0.19, 2350, 0.18);
        this.note(now, 263, 128, 0.13, 0.13, 'triangle');
        break;
      case 'deny':
        this.note(now, 205, 160, 0.1, 0.11, 'triangle');
        break;
      case 'wave':
      case 'victory':
      case 'gameover': {
        const melody = type === 'victory' ? [392, 523, 659, 784] : type === 'wave' ? [294, 349, 392] : [349, 294, 196];
        melody.forEach((pitch, index) => {
          this.note(now + 0.13 * index, pitch, pitch * 0.985, 0.32, 0.16, 'triangle');
          this.note(now + 0.13 * index, pitch * 2.01, pitch * 2, 0.16, 0.055);
        });
        break;
      }
      default:
        break;
    }
  }
}
