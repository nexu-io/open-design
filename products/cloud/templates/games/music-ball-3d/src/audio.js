// A four-on-the-floor kit with offbeat bass and a tuned glass lead.
const frequency = (note) => 440 * 2 ** ((note - 69) / 12);
const ROOT_STEPS = [0, 0, -4, -5];

export class RhythmAudio {
  constructor() {
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    if (!this.context) {
      const context = this.context = new Context();
      this.master = context.createGain();
      this.master.gain.value = 0.62;
      const compressor = context.createDynamicsCompressor();
      compressor.threshold.value = -16;
      compressor.ratio.value = 5;
      this.master.connect(compressor).connect(context.destination);

      const length = Math.ceil(context.sampleRate * 0.2);
      this.hiss = context.createBuffer(1, length, context.sampleRate);
      const data = this.hiss.getChannelData(0);
      let seed = 27;
      for (let i = 0; i < length; i += 1) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        data[i] = seed / 2147483648 - 1;
      }
    }
    this.context.resume().catch(() => {});
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (enabled) this.unlock();
    if (this.master) this.master.gain.setTargetAtTime(enabled ? 0.62 : 0, this.context.currentTime, 0.018);
  }

  tone(type, time, length, pitch, endPitch, volume, attack = 0.007) {
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(pitch, time);
    oscillator.frequency.exponentialRampToValueAtTime(endPitch, time + length * 0.74);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + length);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(time);
    oscillator.stop(time + length + 0.01);
  }

  noise(time, length, pitch, volume, type) {
    const source = this.context.createBufferSource();
    source.buffer = this.hiss;
    const filter = this.context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = pitch;
    filter.Q.value = 0.75;
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + length);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(time);
    source.stop(time + length);
  }

  glass(time, midi, volume, length = 0.31) {
    const pitch = frequency(midi);
    this.tone('triangle', time, length, pitch, pitch * 0.999, volume, 0.012);
    this.tone('sine', time, length * 0.54, pitch * 2.76, pitch * 2.69, volume * 0.31);
    this.tone('sine', time + 0.084, length * 0.62, pitch * 1.5, pitch * 1.5, volume * 0.15);
  }

  cue(event, game) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const time = this.context.currentTime + 0.006;
    const { type, index } = event;
    const { root, melody } = game.stage;
    const bass = frequency(root - 12 + ROOT_STEPS[Math.floor(index / 4) % ROOT_STEPS.length]);
    if (type === 'beat') {
      if (index === 0) this.glass(time, root + 12, 0.18);
      this.tone('sine', time, 0.19, 144, 38, 0.48, 0.005);
      if (index % 2) {
        this.noise(time, 0.125, 1780, 0.14, 'bandpass');
        this.noise(time + 0.014, 0.07, 3600, 0.1, 'highpass');
      }
    } else if (type === 'offbeat') {
      this.noise(time, index % 2 ? 0.077 : 0.041, 7600, 0.12, 'highpass');
      this.tone('triangle', time, game.beatLength * 0.39, bass, bass * 0.995, 0.21, 0.017);
      this.tone('sine', time, 0.13, bass * 2, bass * 2, 0.066);
    } else if (event.points) {
      const note = root + 12 + melody[index % melody.length];
      this.glass(time, note, 0.2);
      if (event.tile.hit === 'perfect') this.glass(time + 0.023, note + 12, 0.075, 0.23);
    } else {
      this.tone('triangle', time, 0.23, 180, 47, 0.22, 0.021);
      this.noise(time, 0.095, 960, 0.16, 'bandpass');
    }
  }

  finish(won, root) {
    if (!won || !this.enabled || this.context?.state !== 'running') return;
    const time = this.context.currentTime + 0.12;
    [0, 3, 7, 12].forEach((note, i) => this.glass(time + i * 0.078, root + 12 + note, 0.13, 0.44));
  }
}
