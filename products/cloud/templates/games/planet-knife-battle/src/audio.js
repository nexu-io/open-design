export class DaggerAudio {
  enabled = true;

  unlock() {
    if (!this.enabled || !window.AudioContext) return;
    if (!this.context) {
      const ctx = this.context = new AudioContext();
      this.output = ctx.createGain();
      this.output.gain.value = .62;
      this.output.connect(ctx.destination);
      this.grit = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const samples = this.grit.getChannelData(0);
      for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  tone(time, start, end, duration, volume, type = 'sine') {
    const ctx = this.context;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(start, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .008);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(time);
    oscillator.stop(time + duration);
  }

  scrape(time, start, end, duration, volume, q) {
    const ctx = this.context;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    source.buffer = this.grit;
    filter.type = 'bandpass';
    filter.Q.value = q;
    filter.frequency.setValueAtTime(start, time);
    filter.frequency.exponentialRampToValueAtTime(end, time + duration);
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    source.connect(filter).connect(envelope).connect(this.output);
    source.start(time, Math.random() * .5);
    source.stop(time + duration);
  }

  play({ type, combo = 1 }) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const time = this.context.currentTime + .008;
    if (type === 'throw') {
      this.scrape(time, 420, 2900, .17, .49, 1.3);
      this.tone(time, 390, 710, .10, .08, 'triangle');
    } else if (type === 'hit' || type === 'break') {
      const pitch = 540 * 2 ** (Math.min(combo - 1, 7) / 12);
      this.scrape(time, 1300, 280, .12, .46, .85);
      this.tone(time, 106, 49, .21, .32, 'triangle');
      this.tone(time, pitch, pitch * .94, .24, .17);
      this.tone(time, pitch * 2.61, pitch * 2.46, .15, .075);
      if (type === 'break') {
        this.scrape(time + .01, 3000, 170, .46, .55, .65);
        [392, 523.25, 659.25, 783.99].forEach((note, i) => {
          const onset = time + .13 + i * .09;
          this.tone(onset, note, note, .48, .12);
          this.tone(onset, note * 2.56, note * 2.51, .25, .045);
        });
      }
    } else if (type === 'clash') {
      this.scrape(time, 4700, 480, .32, .66, 2.4);
      this.tone(time, 1270, 730, .28, .16, 'triangle');
      this.tone(time, 2191, 1790, .19, .09);
      this.tone(time, 125, 48, .38, .21, 'triangle');
    } else if (type === 'start') {
      this.tone(time, 135, 220, .20, .12, 'triangle');
      this.tone(time + .055, 440, 660, .24, .095);
    }
  }
}
