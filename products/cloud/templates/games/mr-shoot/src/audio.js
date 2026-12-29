export class RelayAudio {
  constructor() {
    this.context = null;
    this.muted = false;
  }

  unlock() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context || this.muted) return;
    try {
      if (!this.context) {
        this.context = new Context();
        this.master = this.context.createGain();
        this.master.gain.value = 0.29;
        this.master.connect(this.context.destination);
        const frames = Math.round(this.context.sampleRate * 0.11);
        this.grit = this.context.createBuffer(1, frames, this.context.sampleRate);
        const samples = this.grit.getChannelData(0);
        for (let i = 0; i < frames; i++) samples[i] = 2 * Math.random() - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // The game stays playable when the browser or host blocks audio.
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (!this.context) return;
    this.master.gain.setTargetAtTime(muted ? 0 : 0.29, this.context.currentTime, 0.025);
  }

  strike(time, start, end, duration, amplitude, type) {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(start, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + duration * 0.76);
    envelope.gain.setValueAtTime(0.001, time);
    envelope.gain.exponentialRampToValueAtTime(amplitude, time + 0.006);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    oscillator.connect(envelope).connect(this.master);
    oscillator.start(time);
    oscillator.stop(time + duration + 0.015);
  }

  click(time, frequency, duration, amplitude) {
    const source = this.context.createBufferSource();
    source.buffer = this.grit;
    const filter = this.context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 0.8;
    const envelope = this.context.createGain();
    envelope.gain.setValueAtTime(amplitude, time);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + duration);
    source.connect(filter).connect(envelope).connect(this.master);
    source.start(time, 0, duration);
  }

  play({ kind, banks = 0, combo = 1 }) {
    if (this.muted || this.context?.state !== 'running') return;
    const t = this.context.currentTime;
    if (kind === 'launch') {
      this.click(t, 2350, 0.045, 0.46);
      this.strike(t, 235, 54, 0.135, 0.48, 'triangle');
      this.strike(t + 0.013, 740, 310, 0.068, 0.15, 'sine');
    } else if (kind === 'bounce') {
      const pitch = 510 * 1.19 ** (banks - 1);
      this.click(t, 3900, 0.026, 0.19);
      this.strike(t, pitch, pitch * 0.98, 0.16, 0.19, 'sine');
      this.strike(t, pitch * 2.78, pitch * 2.5, 0.07, 0.11, 'triangle');
    } else if (kind === 'blocked') {
      this.click(t, 1100, 0.065, 0.32);
      this.strike(t, 192, 138, 0.12, 0.15, 'triangle');
    } else if (kind === 'hit') {
      const pitch = 392 * 1.23 ** Math.min(4, combo - 1);
      this.click(t, 1600 + 400 * banks, 0.068, 0.35);
      this.strike(t, pitch, pitch * 0.99, 0.245, 0.3, 'triangle');
      this.strike(t + 0.052, pitch * 1.498, pitch * 1.485, 0.19, 0.15, 'sine');
    } else if (kind === 'win' || kind === 'loss') {
      const notes = kind === 'win' ? [392, 523.25, 659.25, 783.99] : [220, 155.56, 110];
      notes.forEach((pitch, i) => this.strike(t + i * 0.105, pitch, pitch * 0.99, 0.34, 0.23, 'triangle'));
    }
  }
}
