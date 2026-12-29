// Filtered paper noise, glass chimes and descending page turns.
export class InkAudio {
  unlock() {
    if (!this.context) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      try {
        this.context = new Context();
      } catch {
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  tone(freq, time, length, volume, bend = 1) {
    const ctx = this.context;
    const sine = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const partial = ctx.createGain();
    const envelope = ctx.createGain();
    sine.frequency.setValueAtTime(freq, time);
    sine.frequency.exponentialRampToValueAtTime(freq * bend, time + length);
    overtone.frequency.value = freq * 2.74;
    partial.gain.setValueAtTime(.17, time);
    partial.gain.exponentialRampToValueAtTime(.001, time + length * .64);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, time + length);
    sine.connect(envelope);
    overtone.connect(partial).connect(envelope);
    envelope.connect(ctx.destination);
    for (const voice of [sine, overtone]) {
      voice.start(time);
      voice.stop(time + length);
    }
  }

  paper(time, length, volume) {
    const ctx = this.context;
    const sample = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
    const data = sample.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * i / data.length) ** 2;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = sample;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2050, time);
    filter.frequency.exponentialRampToValueAtTime(620, time + length);
    filter.Q.value = .8;
    gain.gain.value = volume;
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start(time);
  }

  play(kind, combo = 0) {
    if (this.context?.state !== 'running') return;
    const time = this.context.currentTime;
    switch (kind) {
      case 'save': {
        const note = 523.25 * 2 ** (Math.min(combo, 5) / 12);
        this.paper(time, .12, .08);
        this.tone(note, time, .23, .085);
        this.tone(note * 1.5, time + .047, .31, .073);
        break;
      }
      case 'win':
        [587.33, 739.99, 880, 1174.66].forEach((note, i) => this.tone(note, time + .13 + i * .073, .45, .056));
        break;
      case 'start':
        this.tone(392, time, .17, .055, 1.06);
        this.tone(587.33, time + .055, .29, .056);
        break;
      case 'skip':
      case 'clear':
        this.paper(time, kind === 'clear' ? .19 : .13, .12);
        break;
      case 'empty':
      case 'loss':
        this.tone(285, time, .16, .045, .78);
        break;
    }
  }
}
