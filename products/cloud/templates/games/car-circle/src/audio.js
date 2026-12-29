export class RaceAudio {
  enabled = true;

  unlock() {
    if (!this.enabled) return;
    try {
      if (!this.context) this.build();
      return this.context.state === 'running' ? Promise.resolve() : this.context.resume().catch(() => {});
    } catch {
      this.enabled = false;
    }
  }

  build() {
    const context = this.context = new AudioContext();
    this.master = context.createGain();
    this.master.gain.value = 0.38;
    this.master.connect(context.destination);

    const throttle = context.createGain();
    throttle.gain.value = 0;
    this.throttle = throttle;
    const muffler = context.createBiquadFilter();
    muffler.type = 'lowpass';
    muffler.frequency.value = 420;
    muffler.Q.value = 1.8;
    muffler.connect(throttle).connect(this.master);

    this.engine = ['sawtooth', 'triangle'].map((wave, index) => {
      const oscillator = context.createOscillator();
      const weight = context.createGain();
      oscillator.type = wave;
      oscillator.frequency.value = 48 * (index + 1);
      weight.gain.value = index ? 0.38 : 0.63;
      oscillator.connect(weight).connect(muffler);
      oscillator.start();
      return oscillator;
    });

    this.grit = context.createBuffer(1, Math.round(context.sampleRate * 0.32), context.sampleRate);
    const data = this.grit.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (enabled) this.unlock();
    if (this.master) this.master.gain.setTargetAtTime(this.enabled ? 0.38 : 0, this.context.currentTime, 0.025);
  }

  drive(race) {
    if (!this.throttle || this.context.state !== 'running') return;
    const now = this.context.currentTime;
    const moving = race.phase === 'playing' && this.enabled;
    const acceleration = 1 - Math.exp(-race.time * 3);
    const pitch = 38 + acceleration * (14 + race.level * 1.9)
      + Math.sin(race.progress * Math.PI * 4) * 4.5 + (race.lane + 1) * 4;
    this.engine.forEach((oscillator, i) => oscillator.frequency.setTargetAtTime(pitch * (i + 1), now, 0.07));
    this.throttle.gain.setTargetAtTime(moving ? 0.12 : 0, now, 0.055);
  }

  tone(offset, from, to, duration, volume, wave = 'triangle') {
    const context = this.context;
    const start = context.currentTime + offset;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + duration);
    envelope.gain.setValueAtTime(0.001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + 0.013);
    envelope.gain.exponentialRampToValueAtTime(0.001, start + duration);
    oscillator.connect(envelope).connect(this.master);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.02);
  }

  scrape() {
    const context = this.context;
    const start = context.currentTime;
    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    noise.buffer = this.grit;
    filter.type = 'bandpass';
    filter.Q.value = 1.4;
    filter.frequency.setValueAtTime(1550, start);
    filter.frequency.exponentialRampToValueAtTime(220, start + 0.24);
    envelope.gain.setValueAtTime(0.55, start);
    envelope.gain.exponentialRampToValueAtTime(0.001, start + 0.27);
    noise.connect(filter).connect(envelope).connect(this.master);
    noise.start();
    this.tone(0, 87, 35, 0.23, 0.28, 'sawtooth');
  }

  cue(type) {
    if (!this.enabled || this.context?.state !== 'running') return;
    switch (type) {
      case 'start':
        this.tone(0, 44, 97, 0.41, 0.21, 'sawtooth');
        this.tone(0.18, 147, 220, 0.23, 0.14);
        break;
      case 'hit':
        this.scrape();
        break;
      case 'pickup':
        this.tone(0, 659, 988, 0.11, 0.14);
        this.tone(0.055, 988, 1318, 0.14, 0.13, 'sine');
        break;
      case 'dodge':
        this.tone(0, 215, 470, 0.12, 0.095);
        break;
      case 'lap':
      case 'victory':
        (type === 'victory' ? [392, 494, 587, 784] : [392, 523]).forEach((note, index) => {
          this.tone(index * 0.09, note, note * 1.015, 0.23, 0.16);
        });
        break;
      case 'gameover':
        this.tone(0.09, 165, 65, 0.39, 0.16);
        break;
    }
  }
}
