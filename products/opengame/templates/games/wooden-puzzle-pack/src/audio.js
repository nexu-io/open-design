export class WorkshopAudio {
  muted = false;

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      this.context = new Audio();
      this.output = this.context.createGain();
      this.output.gain.value = 0.62;
      this.output.connect(this.context.destination);
      this.shavings = this.context.createBuffer(1, Math.round(this.context.sampleRate * 0.09), this.context.sampleRate);
      const samples = this.shavings.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * Math.exp(-i / samples.length * 4);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.setTargetAtTime(muted ? 0 : 0.62, this.context.currentTime, 0.02);
  }

  partial(frequency, time, volume, decay, type = 'sine', end = frequency) {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + decay);
    envelope.gain.setValueAtTime(0.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + 0.004);
    envelope.gain.exponentialRampToValueAtTime(0.0001, time + decay);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(time);
    oscillator.stop(time + decay + 0.02);
  }

  play(cue, combo = 1) {
    if (this.muted || this.context?.state !== 'running') return;
    const t = this.context.currentTime;
    if (cue === 'win') {
      [392, 494, 587, 784].forEach((note, i) => {
        this.partial(note, t + i * 0.072, 0.10, 0.39, 'triangle');
        this.partial(note * 2.76, t + i * 0.072, 0.025, 0.19);
      });
      return;
    }
    if (cue === 'slide') {
      const noise = this.context.createBufferSource();
      const filter = this.context.createBiquadFilter();
      const gain = this.context.createGain();
      noise.buffer = this.shavings;
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1050, t);
      filter.frequency.exponentialRampToValueAtTime(350, t + 0.08);
      gain.gain.value = 0.19;
      noise.connect(filter).connect(gain).connect(this.output);
      noise.start(t);
      this.partial(164, t + 0.038, 0.13, 0.085, 'triangle', 105);
    } else if (cue === 'logic') {
      const note = 330 * 2 ** (Math.min(combo, 5) / 12);
      this.partial(note, t, 0.11, 0.23);
      this.partial(note * 2.76, t, 0.05, 0.15);
    } else {
      const note = cue === 'miss' ? 128 : cue === 'pickup' ? 215 : 273 + Math.min(combo, 6) * 17;
      this.partial(note, t, 0.15, 0.09, 'triangle', note * 0.7);
      this.partial(note * 2.43, t, 0.07, 0.045, 'sine', note * 1.75);
    }
  }
}
