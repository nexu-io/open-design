export class FlightAudio {
  unlock() {
    if (!window.AudioContext) return;
    if (!this.context) {
      this.context = new AudioContext();
      const ctx = this.context;
      this.mix = ctx.createGain();
      this.mix.gain.value = 0.44;
      const limiter = ctx.createDynamicsCompressor();
      this.mix.connect(limiter).connect(ctx.destination);
      this.noise = ctx.createBuffer(1, ctx.sampleRate * 0.65, ctx.sampleRate);
      const samples = this.noise.getChannelData(0);
      let rumble = 0;
      for (let i = 0; i < samples.length; i++) {
        const grain = Math.random() * 2 - 1;
        rumble = 0.77 * rumble + 0.23 * grain;
        samples[i] = grain * 0.48 + rumble * 0.52;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  sweep(wave, start, end, volume, length, delay = 0, pan = 0) {
    const ctx = this.context;
    const at = ctx.currentTime + delay;
    const voice = ctx.createOscillator();
    const envelope = ctx.createGain();
    const stereo = ctx.createStereoPanner();
    voice.type = wave;
    voice.frequency.setValueAtTime(start, at);
    voice.frequency.exponentialRampToValueAtTime(end, at + length);
    stereo.pan.value = pan;
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.007);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + length);
    voice.connect(envelope).connect(stereo).connect(this.mix);
    voice.start(at);
    voice.stop(at + length + 0.01);
  }

  blast(length, cutoff, volume) {
    const ctx = this.context;
    const now = ctx.currentTime;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    source.buffer = this.noise;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, now);
    filter.frequency.exponentialRampToValueAtTime(95, now + length);
    envelope.gain.setValueAtTime(volume, now);
    envelope.gain.exponentialRampToValueAtTime(0.001, now + length);
    source.connect(filter).connect(envelope).connect(this.mix);
    source.start(now);
    source.stop(now + length);
  }

  play(event) {
    if (this.context?.state !== 'running') return;
    switch (event.type) {
      case 'laser':
        this.sweep('triangle', 1420, 410, 0.045, 0.073);
        if (event.weapon > 1) {
          this.sweep('sine', 2200, 710, 0.025, 0.093, 0.008, -0.64);
          this.sweep('sine', 1950, 620, 0.025, 0.095, 0.012, 0.64);
        }
        break;
      case 'burst':
        this.blast(event.boss ? 0.59 : 0.18, event.boss ? 2200 : 1350, event.boss ? 0.42 : 0.16);
        this.sweep('sine', event.boss ? 148 : 207, 37, 0.21, event.boss ? 0.53 : 0.18);
        break;
      case 'bomb':
        this.blast(0.6, 3800, 0.53);
        this.sweep('sine', 106, 29, 0.52, 0.6);
        this.sweep('triangle', 710, 90, 0.18, 0.43);
        break;
      case 'hit':
        this.blast(0.33, 1230, 0.3);
        this.sweep('sawtooth', 164, event.fatal ? 27 : 49, 0.12, 0.34);
        break;
      case 'pickup':
        [523, 784, 1047, 1568].forEach((note, i) => this.sweep('triangle', note, note * 1.012, 0.12, 0.19, i * 0.047));
        break;
      case 'warning':
        for (const delay of [0, 0.25, 0.5]) this.sweep('sawtooth', 169, 220, 0.12, 0.19, delay);
        break;
      case 'volley':
        this.sweep('triangle', 190, 64, 0.085, 0.2);
        break;
      case 'stage':
        [261.6, 392, 523.3].forEach((note, i) => this.sweep('triangle', note, note, 0.12, 0.23, i * 0.095));
        break;
      case 'victory':
        [392, 523.3, 659.3, 784, 1046.5].forEach((note, i) => this.sweep('triangle', note, note, 0.15, 0.34, 0.15 + i * 0.103));
        break;
    }
  }
}
