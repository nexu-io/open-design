const NOTES = [440, 493.88, 523.25, 587.33, 659.25, 698.46, 783.99, 880, 987.77];

export class TileAudio {
  constructor(muted) {
    this.muted = muted;
    this.context = null;
  }

  wake() {
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (this.muted || !Audio) return;
    if (!this.context) {
      this.context = new Audio();
      this.bus = this.context.createGain();
      this.bus.gain.value = 0.55;
      const limiter = this.context.createDynamicsCompressor();
      this.bus.connect(limiter).connect(this.context.destination);
      this.grit = this.context.createBuffer(1, Math.ceil(this.context.sampleRate * 0.045),
        this.context.sampleRate);
      const samples = this.grit.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  mute(value) {
    this.muted = value;
    if (this.context) this.bus.gain.setTargetAtTime(value ? 0 : 0.55, this.context.currentTime, 0.015);
    if (!value) this.wake();
  }

  tone(at, hz, duration, strength, type = 'sine', decay = 1) {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(hz, at);
    oscillator.frequency.exponentialRampToValueAtTime(hz * decay, at + duration);
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.exponentialRampToValueAtTime(strength, at + 0.006);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + duration);
    oscillator.connect(envelope).connect(this.bus);
    oscillator.start(at);
    oscillator.stop(at + duration + 0.01);
  }

  ceramic(at, cutoff, strength) {
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const volume = this.context.createGain();
    source.buffer = this.grit;
    filter.type = 'bandpass';
    filter.frequency.value = cutoff;
    filter.Q.value = 1.6;
    volume.gain.setValueAtTime(strength, at);
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.041);
    source.connect(filter).connect(volume).connect(this.bus);
    source.start(at);
  }

  play(type, kind = 0, streak = 1) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime + 0.01;
    const root = NOTES[kind];
    if (type === 'pick') {
      this.ceramic(now, root * 4.6, 0.17);
      this.tone(now, root * 0.78, 0.095, 0.16, 'triangle', 1.28);
      this.tone(now + 0.13, root * 0.52, 0.085, 0.13, 'sine', 0.78);
    } else if (type === 'blocked') {
      this.ceramic(now, 620, 0.26);
      this.tone(now, 155, 0.095, 0.18, 'triangle', 0.55);
    } else if (type === 'match') {
      const base = Math.min(880, root * (1 + Math.min(5, streak - 1) * 0.075));
      [1, 1.25, 1.5, 2].forEach((ratio, index) => {
        const at = now + 0.2 + index * 0.043;
        this.tone(at, base * ratio, 0.32, 0.19, 'sine');
        this.tone(at, base * ratio * 2.76, 0.10, 0.035, 'sine', 0.97);
      });
    } else if (type === 'victory' || type === 'start') {
      const won = type === 'victory';
      const notes = won ? [392, 493.88, 587.33, 783.99, 987.77] : [392, 587.33, 783.99];
      notes.forEach((hz, index) => {
        this.tone(now + (won ? 0.53 : 0) + index * 0.077, hz, 0.34, 0.15, 'triangle');
      });
    } else if (type === 'gameover') {
      [293.66, 220, 146.83].forEach((hz, index) => {
        this.tone(now + 0.15 + index * 0.095, hz, 0.29, 0.19, 'triangle', 0.86);
      });
    }
  }
}
