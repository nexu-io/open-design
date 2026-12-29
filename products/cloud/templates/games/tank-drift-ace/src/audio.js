// Filtered pressure waves and short pitched transients give each weapon its own report.
export class BattleAudio {
  constructor(muted) {
    this.muted = muted;
  }

  unlock() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (this.muted || !Context) return;
    if (!this.context) {
      this.context = new Context();
      this.master = this.context.createDynamicsCompressor();
      this.master.threshold.value = -20;
      this.master.connect(this.context.destination);
      this.grit = this.context.createBuffer(1, this.context.sampleRate, this.context.sampleRate);
      const samples = this.grit.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  tone(time, shape, high, low, length, volume) {
    const audio = this.context;
    const source = audio.createOscillator();
    const gain = audio.createGain();
    source.type = shape;
    source.frequency.setValueAtTime(high, time);
    source.frequency.exponentialRampToValueAtTime(low, time + length);
    gain.gain.setValueAtTime(.001, time);
    gain.gain.linearRampToValueAtTime(volume, time + .007);
    gain.gain.exponentialRampToValueAtTime(.001, time + length);
    source.connect(gain).connect(this.master);
    source.start(time);
    source.stop(time + length);
  }

  noise(time, kind, start, end, length, volume) {
    const audio = this.context;
    const source = audio.createBufferSource();
    const filter = audio.createBiquadFilter();
    const gain = audio.createGain();
    source.buffer = this.grit;
    filter.type = kind;
    filter.Q.value = kind === 'bandpass' ? 1.6 : .65;
    filter.frequency.setValueAtTime(start, time);
    filter.frequency.exponentialRampToValueAtTime(end, time + length);
    gain.gain.setValueAtTime(volume, time);
    gain.gain.exponentialRampToValueAtTime(.001, time + length);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(time, Math.random() * .4, length);
  }

  play(type, twin = false) {
    if (this.muted || this.context?.state !== 'running') return;
    const t = this.context.currentTime;
    switch (type) {
      case 'cannon':
        this.tone(t, 'triangle', 141, 48, .13, .24);
        this.noise(t, 'bandpass', 2200, 370, .11, .24);
        if (twin) this.noise(t + .034, 'bandpass', 1700, 210, .12, .18);
        break;
      case 'enemyShot':
        this.tone(t, 'triangle', 214, 72, .085, .12);
        this.noise(t, 'lowpass', 900, 310, .10, .16);
        break;
      case 'warning':
        this.tone(t, 'sine', 1030, 690, .14, .095);
        this.tone(t + .17, 'triangle', 780, 1080, .19, .07);
        break;
      case 'blast':
      case 'destroy':
      case 'loss':
        this.tone(t, 'sine', 102, 29, .42, .29);
        this.noise(t, 'lowpass', 2100, 95, .42, .49);
        this.noise(t + .06, 'bandpass', 1060, 340, .32, .20);
        break;
      case 'chip':
      case 'debris':
        this.noise(t, 'bandpass', 2200, 1000, type === 'debris' ? .16 : .05, .13);
        break;
      case 'hurt':
        this.tone(t, 'sawtooth', 168, 47, .17, .13);
        this.noise(t, 'bandpass', 846, 322, .19, .16);
        break;
      case 'wave':
      case 'upgrade':
      case 'win': {
        const notes = type === 'win' ? [261.63, 329.63, 392, 523.25] : [349.23, 466.16, 587.33];
        notes.forEach((hz, i) => this.tone(t + i * .105, 'triangle', hz, hz * .99, .25, .12));
        break;
      }
    }
  }
}
