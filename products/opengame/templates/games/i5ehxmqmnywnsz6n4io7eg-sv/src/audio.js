export class MineAudio {
  muted = false;
  context = null;

  unlock() {
    if (this.muted || !window.AudioContext) return;
    if (!this.context) {
      this.context = new AudioContext();
      this.bus = this.context.createGain();
      this.bus.gain.value = .55;
      this.bus.connect(this.context.destination);
      const length = Math.floor(this.context.sampleRate * .18);
      this.grit = this.context.createBuffer(1, length, this.context.sampleRate);
      const sample = this.grit.getChannelData(0);
      for (let i = 0; i < length; i += 1) sample[i] = (Math.random() * 2 - 1) * (1 - i / length);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.bus) this.bus.gain.setTargetAtTime(muted ? 0 : .55, this.context.currentTime, .015);
    if (!muted) this.unlock();
  }

  tone(time, frequency, end, duration, volume, wave = 'sine') {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .007);
    envelope.gain.exponentialRampToValueAtTime(.001, time + duration);
    oscillator.connect(envelope).connect(this.bus);
    oscillator.start(time);
    oscillator.stop(time + duration);
  }

  crumble(time, frequency, volume) {
    const noise = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    noise.buffer = this.grit;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, time);
    filter.frequency.exponentialRampToValueAtTime(frequency / 4, time + .14);
    filter.Q.value = .75;
    envelope.gain.value = volume;
    noise.connect(filter).connect(envelope).connect(this.bus);
    noise.start(time);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    if (event.type === 'hit') {
      const hard = event.kind === 'h' || event.kind === 'j' || event.kind === '#';
      this.crumble(now, hard ? 3200 : 630, event.broken ? .32 : .23);
      this.tone(now, hard ? 470 : 126, hard ? 195 : 49, .095, .18, hard ? 'triangle' : 'sine');
      if (event.gem) {
        const base = event.kind === 'j' ? 740 : 587;
        [1, 1.5, 2, 2.5].forEach((ratio, i) => {
          const frequency = base * ratio;
          this.tone(now + i * .038, frequency, frequency * .995, .23, .14 - i * .018);
        });
      }
    } else if (event.type === 'land') {
      this.crumble(now, 250, .21);
      this.tone(now, 83, 41, .13, .21);
    } else {
      const melody = {
        start: [147, 220, 294],
        victory: [392, 494, 587, 784],
        gameover: [262, 196, 131],
      }[event.type] ?? [];
      melody.forEach((frequency, index) => this.tone(now + index * .083, frequency, frequency * .95, .29, .2, 'triangle'));
    }
  }
}
