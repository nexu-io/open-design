export class NetAudio {
  unlock() {
    try {
      if (!this.ctx) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        this.ctx = new Audio();
        this.bus = this.ctx.createDynamicsCompressor();
        this.bus.connect(this.ctx.destination);
        this.harmonics = this.ctx.createPeriodicWave(
          new Float32Array(6),
          new Float32Array([0, 1, 0.22, 0.4, 0.12, 0.17]),
        );
        this.fiber = this.ctx.createBuffer(1, Math.round(this.ctx.sampleRate * 0.1), this.ctx.sampleRate);
        const data = this.fiber.getChannelData(0);
        for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      this.ctx = null;
    }
  }

  string(frequency, start, decay, volume, pan = 0) {
    const { ctx } = this;
    const voice = ctx.createOscillator();
    const envelope = ctx.createGain();
    const stereo = ctx.createStereoPanner();
    voice.setPeriodicWave(this.harmonics);
    voice.frequency.setValueAtTime(frequency * 1.036, start);
    voice.frequency.exponentialRampToValueAtTime(frequency, start + 0.045);
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + decay);
    stereo.pan.value = pan;
    voice.connect(envelope).connect(stereo).connect(this.bus);
    voice.start(start);
    voice.stop(start + decay + 0.01);
  }

  snap(start, strength) {
    const { ctx } = this;
    const noise = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    noise.buffer = this.fiber;
    filter.type = 'bandpass';
    filter.Q.value = 1.15;
    filter.frequency.setValueAtTime(2900, start);
    filter.frequency.exponentialRampToValueAtTime(720, start + 0.075);
    envelope.gain.setValueAtTime(strength, start);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + 0.083);
    noise.connect(filter).connect(envelope).connect(this.bus);
    noise.start(start);
  }

  play({ type, x = 200, stretch = 0, combo = 1 }) {
    if (this.ctx?.state !== 'running') return;
    const now = this.ctx.currentTime;
    const pan = Math.max(-0.85, Math.min(0.85, (x - 200) / 205));
    if (type === 'grab') this.string(131, now, 0.12, 0.035, pan);
    if (type === 'pluck') this.string(146 + stretch * 165, now, 0.26, 0.065 + stretch * 0.04, pan);
    if (type === 'cut') {
      const pitch = Math.min(combo, 8);
      this.snap(now, 0.12 / Math.sqrt(pitch));
      this.string(180 * 2 ** ((pitch - 1) / 7), now, 0.15, 0.067, pan);
    }
    if (type === 'free') this.string(352, now, 0.42, 0.08, pan);
    if (type === 'miss') {
      this.snap(now, 0.12);
      this.string(82, now, 0.38, 0.12, pan);
    }
    if (type === 'land' || type === 'start') {
      const notes = type === 'land' ? [262, 349, 440, 523] : [165, 247];
      notes.forEach((frequency, index) => this.string(frequency, now + index * 0.065, 0.41, 0.105, pan));
    }
  }
}
