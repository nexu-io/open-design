const SILENCE = 0.0001;

export class SiegeAudio {
  constructor() {
    this.muted = false;
    this.last = new Map();
  }

  unlock() {
    if (this.muted) return;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    try {
      if (!this.context) {
        const context = new Context();
        this.bus = context.createGain();
        this.bus.gain.value = 0.53;
        const limiter = context.createDynamicsCompressor();
        limiter.threshold.value = -15;
        limiter.ratio.value = 7;
        this.bus.connect(limiter).connect(context.destination);

        const length = Math.ceil(context.sampleRate * 0.34);
        this.grit = context.createBuffer(1, length, context.sampleRate);
        const samples = this.grit.getChannelData(0);
        let low = 0;
        for (let i = 0; i < length; i++) {
          const white = Math.random() * 2 - 1;
          low += (white - low) * 0.19;
          samples[i] = white * 0.66 + low * 0.34;
        }
        this.context = context;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Audio availability does not affect deployment or gameplay.
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (!this.context) return;
    const at = this.context.currentTime;
    this.bus.gain.cancelScheduledValues(at);
    this.bus.gain.setTargetAtTime(muted ? 0 : 0.53, at, 0.012);
  }

  voice(connect, at, duration, volume, pan, attack = 0.004) {
    const context = this.context;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(SILENCE, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + attack);
    envelope.gain.exponentialRampToValueAtTime(SILENCE, at + duration);
    const output = context.createStereoPanner();
    output.pan.value = pan;
    envelope.connect(output).connect(this.bus);
    const source = connect(envelope);
    source.onended = () => {
      source.disconnect();
      envelope.disconnect();
      output.disconnect();
    };
    source.start(at);
    source.stop(at + duration + 0.006);
  }

  sweep(at, duration, volume, pan, type, from, to, attack) {
    this.voice((destination) => {
      const oscillator = this.context.createOscillator();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(from, at);
      oscillator.frequency.exponentialRampToValueAtTime(to, at + duration);
      oscillator.connect(destination);
      return oscillator;
    }, at, duration, volume, pan, attack);
  }

  gritSweep(at, duration, volume, pan, type, from, to, q, attack) {
    this.voice((destination) => {
      const source = this.context.createBufferSource();
      source.buffer = this.grit;
      const filter = this.context.createBiquadFilter();
      filter.type = type;
      filter.Q.value = q;
      filter.frequency.setValueAtTime(from, at);
      filter.frequency.exponentialRampToValueAtTime(to, at + duration);
      source.connect(filter).connect(destination);
      return source;
    }, at, duration, volume, pan, attack);
  }

  weapon(at, pan, kind) {
    if (kind === 'shotgun') {
      this.gritSweep(at, 0.19, 0.33, pan, 'lowpass', 3200, 330, 0.7);
      this.sweep(at, 0.14, 0.24, pan, 'triangle', 124, 40);
      this.gritSweep(at + 0.053, 0.075, 0.13, pan, 'bandpass', 2400, 785, 2.8);
    } else if (kind === 'plasma') {
      this.sweep(at, 0.24, 0.14, pan, 'sawtooth', 520, 77);
      this.sweep(at + 0.012, 0.22, 0.12, pan, 'sine', 1420, 170, 0.014);
      this.gritSweep(at, 0.15, 0.1, pan, 'bandpass', 710, 1890, 3.2, 0.011);
    } else {
      this.gritSweep(at, 0.09, 0.2, pan, 'bandpass', 4100, 510, 1.3);
      this.sweep(at, 0.115, 0.16, pan, 'triangle', 235, 54);
      this.sweep(at + 0.023, 0.044, 0.055, pan, 'square', 1600, 1180);
    }
  }

  signal(at, notes, spacing, type = 'triangle') {
    notes.forEach((frequency, index) => {
      const start = at + spacing * index;
      this.sweep(start, 0.23, 0.1, 0, type, frequency, frequency * 0.994, 0.023);
      this.sweep(start, 0.12, 0.04, 0, 'sine', frequency * 2.01, frequency * 1.99, 0.012);
    });
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    const { type } = event;
    const interval = { fire: 0.046, enemyFire: 0.12, support: 0.09, hit: 0.063, blast: 0.095, pickup: 0.1 }[type];
    if (interval && now - (this.last.get(type) ?? -Infinity) < interval) return;
    if (interval) this.last.set(type, now);
    const at = now + 0.008;
    const pan = Math.max(-0.72, Math.min(0.72, (event.x || 0) / 9.6));

    switch (type) {
      case 'fire':
        this.weapon(at, pan, event.weapon);
        break;
      case 'enemyFire':
      case 'support':
        this.sweep(at, 0.17, type === 'support' ? 0.055 : 0.12, pan, 'triangle', 820, 114, 0.009);
        break;
      case 'hit':
        this.gritSweep(at, 0.047, 0.095, pan, 'highpass', 3100, 1030, 0.8);
        if (event.shielded) this.sweep(at, 0.095, 0.08, pan, 'sine', 1020, 690, 0.005);
        break;
      case 'kill':
      case 'blast':
        if (type === 'kill' || event.radius >= 1.6) {
          this.gritSweep(at, event.boss ? 0.31 : 0.16, event.boss ? 0.36 : 0.145, pan, 'lowpass', 1710, 185, 1.1);
          this.sweep(at, event.boss ? 0.32 : 0.16, 0.12, pan, 'sine', event.boss ? 89 : 128, 36);
        }
        break;
      case 'dash':
        this.gritSweep(at, 0.22, 0.19, pan, 'bandpass', 310, 2050, 3.1, 0.04);
        this.sweep(at, 0.18, 0.1, pan, 'triangle', 112, 440, 0.026);
        break;
      case 'damage':
        this.sweep(at, 0.24, 0.19, 0, 'sawtooth', event.absorbed ? 380 : 93, event.absorbed ? 178 : 43, 0.012);
        this.gritSweep(at, 0.16, 0.15, pan, 'lowpass', 2600, 290, 1.8);
        break;
      case 'pickup':
        this.signal(at, event.kind === 'xp' ? [880, 1318.51] : [523.25, 783.99, 1174.66], 0.049, 'sine');
        break;
      case 'wave':
        this.signal(at, [130.81, 155.56, 233.08], 0.105);
        break;
      case 'clear':
        this.signal(at, [261.63, 329.63, 392, 523.25], 0.096);
        break;
      case 'defeat':
        this.signal(at, [207.65, 155.56, 103.83], 0.15);
        break;
      case 'menu':
        this.sweep(at, 0.084, 0.11, 0, 'triangle', 540, 385);
        break;
    }
  }
}
