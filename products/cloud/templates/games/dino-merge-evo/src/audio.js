// Procedural Foley: fern percussion, amber chimes and pitched dinosaur roars.
export class HerdAudio {
  constructor() {
    this.muted = false;
    this.lastBite = 0;
    this.beat = 0;
  }

  unlock() {
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try {
        this.context = new Audio();
      } catch {
        return;
      }
      this.master = this.context.createGain();
      this.master.gain.value = this.muted ? 0 : 0.42;
      const compressor = this.context.createDynamicsCompressor();
      this.master.connect(compressor).connect(this.context.destination);
      this.noise = this.context.createBuffer(1, this.context.sampleRate, this.context.sampleRate);
      const samples = this.noise.getChannelData(0);
      let drift = 0;
      for (let index = 0; index < samples.length; index++) {
        drift = (drift + (Math.random() * 2 - 1) * 0.08) / 1.08;
        samples[index] = drift * 3.2;
      }
      this.nextBeat = this.context.currentTime + 0.1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.42, this.context.currentTime, 0.025);
    return this.muted;
  }

  envelope(start, length, volume) {
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + Math.min(0.032, length / 4));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    gain.connect(this.master);
    return gain;
  }

  tone(time, length, frequency, end, volume, shape = 'sine') {
    const oscillator = this.context.createOscillator();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + length);
    oscillator.connect(this.envelope(time, length, volume));
    oscillator.start(time);
    oscillator.stop(time + length);
  }

  rustle(time, length, frequency, end, volume) {
    const source = this.context.createBufferSource();
    source.buffer = this.noise;
    const filter = this.context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.7;
    filter.frequency.setValueAtTime(frequency, time);
    filter.frequency.exponentialRampToValueAtTime(end, time + length);
    source.connect(filter).connect(this.envelope(time, length, volume));
    source.start(time, Math.random() * 0.18, length);
  }

  chord(time, notes, spacing, volume) {
    notes.forEach((note, index) => {
      this.tone(time + index * spacing, 0.46, note, note * 0.997, volume, 'triangle');
      this.tone(time + index * spacing, 0.2, note * 2.01, note * 2, volume * 0.24);
    });
  }

  handle(event) {
    if (!this.context || this.context.state !== 'running' || this.muted) return;
    const now = this.context.currentTime;
    switch (event.type) {
      case 'start': this.chord(now, [196, 293.66, 392], 0.08, 0.17); break;
      case 'move': this.rustle(now, 0.13, 730, 190, 0.36); break;
      case 'reject': this.tone(now, 0.16, 172, 117, 0.15, 'triangle'); break;
      case 'merge':
        this.rustle(now, 0.35, 290, 1900, 0.48);
        this.tone(now, 0.3, 109, 43, 0.55);
        this.chord(now + 0.055, [293.66, 369.99, 440, 587.33].map(note => note * Math.min(1.5, 1 + (event.combo - 1) * 0.09)), 0.055, 0.2);
        break;
      case 'fight':
        this.tone(now, 0.55, 91, 33, 0.64, 'triangle');
        this.rustle(now + 0.04, 0.65, 340, 71, 0.9);
        this.tone(now + 0.05, 0.57, 124, 47, 0.19, 'sawtooth');
        this.nextBeat = now + 0.29;
        break;
      case 'hit':
        if (now - this.lastBite < 0.08) break;
        this.lastBite = now;
        this.rustle(now, 0.19, 960, 123, 0.54);
        this.tone(now, 0.18, 112 - event.unit.tier * 7, 37, 0.33);
        break;
      case 'victory': this.chord(now, [196, 293.66, 369.99, 440, 587.33, 783.99], 0.11, 0.25); break;
      case 'gameover': this.chord(now, [246.94, 220, 164.81, 146.83], 0.15, 0.23); break;
    }
  }

  pulse(scene) {
    if (!this.context || this.context.state !== 'running' || this.muted || !['planning', 'battle', 'title'].includes(scene)) return;
    const now = this.context.currentTime;
    if (now + 0.03 < this.nextBeat) return;
    const time = Math.max(now, this.nextBeat);
    const fast = scene === 'battle';
    const step = this.beat++ % 8;
    const notes = [146.83, 196, 220, 293.66, 261.63, 196, 164.81, 220];
    this.nextBeat = time + (fast ? 0.255 : 0.49);
    if (step % 2 === 0) this.tone(time, 0.28, fast ? 81 : 63, 36, fast ? 0.27 : 0.12);
    if (step % 4 !== 2) this.tone(time + 0.025, 0.23, notes[step], notes[step] * 0.99, 0.055, 'triangle');
    if (fast || step % 2) this.rustle(time, 0.12, 880, 340, fast ? 0.17 : 0.07);
  }
}
