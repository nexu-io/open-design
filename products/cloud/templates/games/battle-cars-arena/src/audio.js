export class ArenaAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock() {
    if (!this.context) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      this.context = new Context();
      const audio = this.context;
      this.master = audio.createGain();
      this.master.gain.value = this.muted ? 0 : 0.42;
      const limiter = audio.createDynamicsCompressor();
      this.master.connect(limiter).connect(audio.destination);

      this.noise = audio.createBuffer(1, audio.sampleRate * 0.6, audio.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;

      this.motor = audio.createOscillator();
      this.motor.type = 'sawtooth';
      this.motor.frequency.value = 32;
      this.motorFilter = audio.createBiquadFilter();
      this.motorFilter.type = 'lowpass';
      this.motorFilter.frequency.value = 95;
      this.motorGain = audio.createGain();
      this.motorGain.gain.value = 0;
      this.motor.connect(this.motorFilter).connect(this.motorGain).connect(this.master);
      this.motor.start();
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (this.context) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.42, this.context.currentTime, 0.025);
    return this.muted;
  }

  engine(speed, boosting, active) {
    if (!this.context || this.context.state !== 'running') return;
    const t = this.context.currentTime;
    this.motor.frequency.setTargetAtTime(33 + speed * 0.15, t, 0.08);
    this.motorFilter.frequency.setTargetAtTime(100 + speed * 0.62 + (boosting ? 210 : 0), t, 0.07);
    this.motorGain.gain.setTargetAtTime(active ? 0.055 + speed * 0.00022 : 0, t, 0.06);
  }

  voice(type, start, end, duration, volume, delay = 0) {
    const audio = this.context;
    const t = audio.currentTime + delay;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(start, t);
    oscillator.frequency.exponentialRampToValueAtTime(end, t + duration);
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(t);
    oscillator.stop(t + duration);
  }

  grit(frequency, finish, duration, volume, type = 'bandpass') {
    const audio = this.context;
    const t = audio.currentTime;
    const source = audio.createBufferSource();
    source.buffer = this.noise;
    const filter = audio.createBiquadFilter();
    filter.type = type;
    filter.Q.value = 0.85;
    filter.frequency.setValueAtTime(frequency, t);
    filter.frequency.exponentialRampToValueAtTime(finish, t + duration);
    const gain = audio.createGain();
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(t);
    source.stop(t + duration);
  }

  event(type) {
    if (!this.context || this.context.state !== 'running' || this.muted) return;
    switch (type) {
      case 'fire':
        this.grit(4200, 900, 0.085, 0.13);
        this.voice('triangle', 165, 65, 0.065, 0.12);
        break;
      case 'enemyFire':
        this.grit(2200, 650, 0.10, 0.11);
        break;
      case 'rocket':
        this.grit(5100, 960, 0.26, 0.24);
        this.voice('sawtooth', 140, 470, 0.16, 0.10);
        break;
      case 'boost':
        this.grit(780, 3700, 0.46, 0.24);
        this.voice('triangle', 68, 163, 0.38, 0.22);
        break;
      case 'ram':
      case 'slam':
      case 'blast':
      case 'wreck':
        this.grit(1300, 120, 0.42, 0.39, 'lowpass');
        this.voice('sine', 105, 33, 0.29, 0.36);
        this.voice('triangle', 763, 414, 0.18, 0.085, 0.033);
        break;
      case 'hurt':
        this.grit(480, 160, 0.17, 0.2);
        break;
      case 'scrap':
        this.voice('triangle', 990, 735, 0.13, 0.17);
        this.voice('sine', 1480, 1320, 0.15, 0.12, 0.048);
        break;
      case 'start':
      case 'upgrade':
      case 'win':
      case 'loss': {
        const riff = type === 'loss' ? [150, 118, 74] : type === 'win' ? [165, 247, 330, 494] : [110, 165, 220];
        riff.forEach((n, i) => {
          this.voice('triangle', n, n * 0.95, 0.23, 0.20, i * 0.092);
          this.voice('sawtooth', n / 2, n / 2 * 0.85, 0.12, 0.05, i * 0.092);
        });
        break;
      }
    }
  }
}
