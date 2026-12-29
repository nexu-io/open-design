const ROOT = 261.626;
const SCALE = [0, 2, 4, 7, 9];
const pitch = step => ROOT * 2 ** ((SCALE[step % SCALE.length] + Math.floor(step / SCALE.length) * 12) / 12);

export class CandyAudio {
  constructor(muted = false) {
    this.muted = muted;
    this.context = null;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      this.context = new Audio();
      this.mix = this.context.createGain();
      this.mix.gain.value = .38;
      const compressor = this.context.createDynamicsCompressor();
      this.mix.connect(compressor).connect(this.context.destination);
      const duration = .14;
      const length = Math.ceil(this.context.sampleRate * duration);
      this.crackle = this.context.createBuffer(1, length, this.context.sampleRate);
      const data = this.crackle.getChannelData(0);
      for (let i = 0; i < length; i++) {
        const envelope = (1 - i / length) ** 3;
        data[i] = (Math.random() * 2 - 1) * envelope;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.context) this.mix.gain.setTargetAtTime(muted ? 0 : .38, this.context.currentTime, .02);
  }

  voice(time, frequency, end, duration, gain, type = 'sine') {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + duration * .8);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(gain, time + .009);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    oscillator.connect(envelope).connect(this.mix);
    oscillator.start(time);
    oscillator.stop(time + duration + .014);
  }

  bell(time, step, strength = 1, duration = .23) {
    const hz = pitch(step);
    this.voice(time, hz, hz * .995, duration, .23 * strength);
    this.voice(time, hz * 2.76, hz * 2.72, duration * .56, .075 * strength);
    this.voice(time, hz * 4.07, hz * 4.03, duration * .32, .027 * strength);
  }

  fizz(time, emphasis) {
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const volume = this.context.createGain();
    source.buffer = this.crackle;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2900, time);
    filter.frequency.exponentialRampToValueAtTime(770, time + .11);
    filter.Q.value = .8;
    volume.gain.value = emphasis;
    source.connect(filter).connect(volume).connect(this.mix);
    source.start(time);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const t = this.context.currentTime + .012;
    if (event.type === 'select') this.voice(t, 680, 475, .08, .10);
    if (event.type === 'swap') this.voice(t, 370, 835, .11, .13, 'triangle');
    if (event.type === 'invalid') this.voice(t, 300, 171, .16, .14, 'triangle');
    if (event.type === 'start') [0, 2, 4, 5].forEach((note, i) => this.bell(t + i * .07, note, .62));
    if (event.type === 'shuffle') [6, 4, 5].forEach((note, i) => this.bell(t + i * .08, note, .47));
    if (event.type === 'clear') {
      const base = Math.min(6, event.combo - 1) + 3;
      const count = Math.min(5, 2 + Math.floor(event.pieces.length / 3));
      for (let i = 0; i < count; i++) this.bell(t + i * .027, base + i, .71 - i * .055);
      if (event.effects.length) {
        this.fizz(t, .4);
        this.voice(t, 184, 48, .28, .32);
        this.bell(t + .16, base + 7, .56, .35);
      } else if (event.crafted.length) {
        this.bell(t + .105, base + 5, .65, .32);
      }
    }
    if (event.type === 'victory') {
      [0, 2, 3, 5, 7, 8, 10].forEach((note, i) => this.bell(t + i * .081, note, .75, .43));
      [0, 2, 3].forEach(note => this.bell(t + .47, note, .34, .59));
    }
    if (event.type === 'gameover') [6, 4, 2, 0].forEach((note, i) => this.bell(t + i * .12, note, .55, .34));
  }
}
