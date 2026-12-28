export class CardAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = .55;
        this.output.connect(this.context.destination);
        this.paper = this.context.createBuffer(1, Math.round(this.context.sampleRate * .1), this.context.sampleRate);
        const samples = this.paper.getChannelData(0);
        for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended' && !this.unlocking) {
        this.unlocking = this.context.resume().catch(() => {}).finally(() => { this.unlocking = null; });
      }
    } catch {
      // Audio can be unavailable in a restricted embed.
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.setTargetAtTime(muted ? 0 : .55, this.context.currentTime, .016);
  }

  tone(frequency, start, length, volume, type = 'sine') {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.value = frequency;
    envelope.gain.setValueAtTime(.0001, start);
    envelope.gain.exponentialRampToValueAtTime(volume, start + .007);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + length);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(start);
    oscillator.stop(start + length);
  }

  shuffle(start, frequency, volume) {
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    source.buffer = this.paper;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, start);
    filter.frequency.exponentialRampToValueAtTime(frequency * .48, start + .065);
    envelope.gain.setValueAtTime(volume, start);
    envelope.gain.exponentialRampToValueAtTime(.0001, start + .075);
    source.connect(filter).connect(envelope).connect(this.output);
    source.start(start);
  }

  play(kind, combo = 0, rank = 1) {
    if (this.unlocking && !this.muted) {
      this.unlocking.then(() => {
        if (this.context.state === 'running') this.play(kind, combo, rank);
      });
      return;
    }
    if (this.muted || this.context?.state !== 'running') return;
    const time = this.context.currentTime + .006;
    switch (kind) {
      case 'deal':
        this.shuffle(time, 1950, .14);
        this.shuffle(time + .068, 1260, .17);
        this.tone(209, time + .085, .12, .11, 'triangle');
        break;
      case 'place':
        this.shuffle(time, 1330, .13);
        this.tone(125 + rank * 8, time + .017, .115, .11, 'triangle');
        for (let step = 0; step < Math.min(combo, 6); step += 1) {
          const note = 311 * 2 ** ([0, 4, 7, 12, 16, 19][step] / 12);
          this.tone(note, time + .035 + step * .072, .35, .12);
          this.tone(note * 2.01, time + .035 + step * .072, .14, .028);
        }
        break;
      case 'win':
        [392, 494, 587, 784].forEach((note, i) => this.tone(note, time + i * .095, .48, .12, 'triangle'));
        break;
      case 'loss':
        this.shuffle(time, 610, .13);
        this.tone(233, time + .04, .23, .095, 'triangle');
        this.tone(175, time + .13, .36, .083);
        break;
      case 'invalid':
        this.tone(132, time, .11, .09, 'triangle');
        break;
    }
  }
}
