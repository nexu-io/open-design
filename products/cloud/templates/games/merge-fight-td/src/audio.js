export class SiegeAudio {
  constructor() {
    this.muted = false;
    this.last = new Map();
  }

  unlock() {
    if (this.muted) return;
    const AudioEngine = window.AudioContext || window.webkitAudioContext;
    if (!AudioEngine) return;
    try {
      if (!this.ctx) {
        this.ctx = new AudioEngine();
        this.bus = this.ctx.createGain();
        this.bus.gain.value = .43;
        const limiter = this.ctx.createDynamicsCompressor();
        this.bus.connect(limiter).connect(this.ctx.destination);
        this.grit = this.ctx.createBuffer(1, this.ctx.sampleRate / 3, this.ctx.sampleRate);
        const samples = this.grit.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      // Audio remains optional on devices without an available output.
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.bus) this.bus.gain.setTargetAtTime(muted ? 0 : .43, this.ctx.currentTime, .016);
    if (!muted) this.unlock();
  }

  tone(start, end, duration, volume, shape = 'sine', offset = 0) {
    const t = this.ctx.currentTime + offset;
    const source = this.ctx.createOscillator();
    const envelope = this.ctx.createGain();
    source.type = shape;
    source.frequency.setValueAtTime(start, t);
    source.frequency.exponentialRampToValueAtTime(end, t + duration);
    envelope.gain.setValueAtTime(.001, t);
    envelope.gain.exponentialRampToValueAtTime(volume, t + .009);
    envelope.gain.exponentialRampToValueAtTime(.001, t + duration);
    source.connect(envelope).connect(this.bus);
    source.start(t);
    source.stop(t + duration);
  }

  noise(frequency, end, duration, volume) {
    const t = this.ctx.currentTime;
    const source = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const envelope = this.ctx.createGain();
    source.buffer = this.grit;
    filter.type = 'bandpass';
    filter.Q.value = 1.8;
    filter.frequency.setValueAtTime(frequency, t);
    filter.frequency.exponentialRampToValueAtTime(end, t + duration);
    envelope.gain.setValueAtTime(volume, t);
    envelope.gain.exponentialRampToValueAtTime(.001, t + duration);
    source.connect(filter).connect(envelope).connect(this.bus);
    source.start(t);
    source.stop(t + duration);
  }

  play(kind, event = {}) {
    if (this.muted || this.ctx?.state !== 'running') return;
    const now = this.ctx.currentTime;
    const throat = kind === 'shot' ? event.type : kind;
    const throttle = kind === 'shot' ? .075 : kind === 'kill' ? .1 : 0;
    if (now - (this.last.get(throat) ?? -1) < throttle) return;
    this.last.set(throat, now);
    if (kind === 'shot') {
      if (event.type === 'bolt') {
        this.noise(3300, 600, .055, .055);
        this.tone(260, 107, .082, .085, 'triangle');
      } else if (event.type === 'frost') {
        this.tone(1340, 720, .12, .035);
        this.tone(1910, 1510, .09, .026, 'sine', .025);
      } else {
        this.tone(115, 42, .20, .23);
        this.noise(880, 140, .17, .12);
      }
    } else if (kind === 'merge') {
      const root = 196 * 2 ** ((event.rank - 2) / 5);
      [1, 1.50, 2, 2.52].forEach((ratio, i) => this.tone(root * ratio, root * ratio * .96, .34, .16, 'triangle', .051 * i));
      this.noise(2600, 450, .13, .1);
    } else if (kind === 'recruit' || kind === 'kill') {
      this.tone(kind === 'kill' ? 820 : 315, kind === 'kill' ? 565 : 163, .09, .09, 'triangle');
      if (event.boss) this.noise(520, 88, .29, .24);
    } else if (kind === 'pulse' || kind === 'breach') {
      this.noise(kind === 'pulse' ? 2400 : 750, 105, .30, .22);
      this.tone(kind === 'pulse' ? 340 : 104, 34, .36, .30);
    } else if (kind === 'wave' || kind === 'boss' || kind === 'gameover') {
      const pitch = kind === 'wave' ? 146 : 86;
      this.tone(pitch, pitch * .65, .53, .13, 'sawtooth');
      this.tone(pitch * .5, pitch * .40, .54, .25, 'sine', .035);
    } else if (kind === 'victory' || kind === 'clear') {
      [196, 247, 294, 392].forEach((hz, i) => this.tone(hz, hz * .99, .4, .14, 'triangle', .09 * i));
    }
  }
}
