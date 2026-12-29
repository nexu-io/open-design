const HUE_NOTES = [523.25, 659.25, 783.99, 987.77];

export class PrismAudio {
  constructor() {
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled || !window.AudioContext) return;
    try {
      if (!this.ctx) {
        this.ctx = new AudioContext();
        this.output = this.ctx.createGain();
        this.output.gain.value = .34;
        this.output.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      this.ctx = null;
    }
  }

  tone(time, from, to, length, gain, type = 'sine') {
    const voice = this.ctx.createOscillator();
    const envelope = this.ctx.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(from, time);
    voice.frequency.exponentialRampToValueAtTime(to, time + length);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(gain, time + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, time + length);
    voice.connect(envelope).connect(this.output);
    voice.start(time);
    voice.stop(time + length + .02);
  }

  crack(time) {
    const length = .27;
    const buffer = this.ctx.createBuffer(1, this.ctx.sampleRate * length, this.ctx.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i += 1) {
      samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 3;
    }
    const source = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2600, time);
    filter.frequency.exponentialRampToValueAtTime(310, time + length);
    source.buffer = buffer;
    source.connect(filter).connect(this.output);
    source.start(time);
  }

  play(type, color = 0, combo = 1) {
    if (!this.enabled || this.ctx?.state !== 'running') return;
    const now = this.ctx.currentTime;
    const note = HUE_NOTES[color];
    const bell = (delay, pitch, gain = .15) => {
      this.tone(now + delay, pitch, pitch * .998, .29, gain);
      this.tone(now + delay, pitch * 2.71, pitch * 2.68, .11, gain * .34);
    };
    switch (type) {
      case 'hop':
        this.tone(now, note * .37, note * 1.06, .13, .16, 'triangle');
        this.tone(now, note * .75, note * 1.53, .07, .035);
        break;
      case 'star':
        bell(0, note * (1 + Math.min(4, combo - 1) / 8));
        bell(.055, note * 1.5, .09);
        break;
      case 'switch':
        bell(.075, note, .12);
        bell(.13, note * 2, .08);
        break;
      case 'clear':
        this.tone(now, note * .5, note * .75, .19, .075, 'triangle');
        break;
      case 'land':
        this.tone(now, 123, 69, .10, .08, 'triangle');
        break;
      case 'shatter':
        this.crack(now);
        this.tone(now, note, 96, .32, .19, 'triangle');
        this.tone(now + .026, 236, 49, .34, .15);
        break;
      case 'win':
        [1, 1.25, 1.5, 2].forEach((ratio, i) => bell(i * .075, note * ratio));
        break;
      case 'start':
        [1, 1.5].forEach((ratio, i) => bell(i * .055, note * ratio, .10));
        break;
    }
  }
}
