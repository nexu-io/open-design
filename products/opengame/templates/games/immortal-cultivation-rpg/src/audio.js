// A pentatonic zither, bronze temple bowls and a filtered air stroke.
const SCALE = [146.83, 164.81, 220, 246.94, 293.66, 329.63, 440, 493.88];

export class TempleAudio {
  muted = false;

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.volume = this.context.createGain();
        this.volume.gain.value = 0.36;
        this.volume.connect(this.context.destination);
        this.air = this.context.createBuffer(1, this.context.sampleRate * 0.18, this.context.sampleRate);
        const samples = this.air.getChannelData(0);
        for (let i = 0; i < samples.length; i += 1) samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // The game remains playable if Web Audio is unavailable.
    }
  }

  toggle() {
    this.muted = !this.muted;
    if (this.context) this.volume.gain.setTargetAtTime(this.muted ? 0 : 0.36, this.context.currentTime, 0.02);
    if (!this.muted) this.unlock();
    return this.muted;
  }

  partial(at, frequency, strength, duration, bend = 1) {
    const osc = this.context.createOscillator();
    const gain = this.context.createGain();
    osc.frequency.setValueAtTime(frequency, at);
    osc.frequency.exponentialRampToValueAtTime(frequency * bend, at + duration * 0.67);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(strength, at + 0.009);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(gain).connect(this.volume);
    osc.start(at);
    osc.stop(at + duration);
  }

  pluck(at, note, strength = 0.14) {
    const pitch = SCALE[note];
    this.partial(at, pitch * 1.018, strength, 0.47, 0.9823);
    this.partial(at, pitch * 2.01, strength * 0.48, 0.21, 0.995);
    this.partial(at, pitch * 3.97, strength * 0.12, 0.10);
  }

  bowl(at, fundamental, strength = 0.15) {
    this.partial(at, fundamental, strength, 0.93);
    this.partial(at, fundamental * 2.76, strength * 0.47, 0.48, 0.995);
    this.partial(at, fundamental * 5.41, strength * 0.13, 0.26);
  }

  wind(at, frequency, strength) {
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const gain = this.context.createGain();
    source.buffer = this.air;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(frequency * 0.44, at + 0.14);
    filter.Q.value = 0.8;
    gain.gain.value = strength;
    source.connect(filter).connect(gain).connect(this.volume);
    source.start(at);
  }

  play(event, combo) {
    if (!this.context || this.context.state !== 'running' || this.muted) return;
    const at = this.context.currentTime;
    if (event === 'meditate') {
      if (at - (this.previousTap ?? -1) < 0.055) return;
      this.previousTap = at;
      this.pluck(at, (combo - 1) % SCALE.length);
    } else if (event === 'forge') {
      this.bowl(at, 294);
      this.bowl(at + 0.07, 440, 0.09);
      this.wind(at, 4100, 0.16);
    } else if (event === 'hit' || event === 'hurt') {
      this.wind(at, event === 'hit' ? 2400 : 680, 0.35);
      this.partial(at, event === 'hit' ? 173 : 105, 0.20, 0.17, 0.54);
      if (combo) this.pluck(at + 0.03, 6);
    } else if (event === 'battle' || event === 'gameover') {
      this.bowl(at, event === 'battle' ? 147 : 88, 0.20);
      this.wind(at, 530, 0.25);
    } else if (event === 'start' || event === 'breakthrough' || event === 'victory') {
      const notes = event === 'victory' ? [2, 4, 5, 7] : [0, 2, 4];
      notes.forEach((note, index) => this.pluck(at + index * 0.105, note));
      if (event !== 'start') this.bowl(at + 0.18, 221);
    }
  }
}
