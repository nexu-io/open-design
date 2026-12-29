// The café's clues use bent glass pings, a brushed-paper shuffle, and a tiny game-show sting.
export class PuzzleAudio {
  constructor() {
    this.context = null;
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled) return;
    try {
      const AudioEngine = window.AudioContext || window.webkitAudioContext;
      if (!AudioEngine) return;
      this.context ??= new AudioEngine();
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  tone(at, hz, end, length, volume, shape = 'sine') {
    const ctx = this.context;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(hz, at);
    oscillator.frequency.exponentialRampToValueAtTime(end, at + length);
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    oscillator.connect(envelope).connect(ctx.destination);
    oscillator.start(at);
    oscillator.stop(at + length);
  }

  paper(at, duration) {
    const ctx = this.context;
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * duration), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2;
    }
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = buffer;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1300, at);
    filter.frequency.exponentialRampToValueAtTime(490, at + duration);
    gain.gain.value = .13;
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start(at);
  }

  play(event) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const now = this.context.currentTime + .004;
    switch (event.type) {
      case 'pick':
        this.paper(now, .13);
        this.tone(now + .025, 315, 440, .12, .025, 'triangle');
        break;
      case 'miss':
        this.paper(now, .18);
        this.tone(now, 172, 80, .19, .052, 'triangle');
        break;
      case 'hint':
        this.tone(now, 710, 990, .28, .04);
        this.tone(now + .10, 1280, 1360, .19, .028);
        break;
      case 'reveal': {
        const pitch = 495 * 1.117 ** Math.min(event.combo - 1, 5);
        this.tone(now, pitch * .72, pitch, .19, .075, 'triangle');
        this.tone(now + .045, pitch * 2.13, pitch * 2, .26, .049);
        this.paper(now + .03, .13);
        break;
      }
      case 'start':
        this.paper(now, .24);
        this.tone(now + .04, 300, 440, .22, .045, 'triangle');
        break;
      case 'win':
        [392, 494, 587, 784].forEach((hz, i) => {
          const at = now + .12 + i * .085;
          this.tone(at, hz, hz * .994, .28, .055, 'triangle');
          this.tone(at, hz * 2.01, hz * 2, .20, .023);
        });
        break;
      case 'loss':
        [370, 311, 196].forEach((hz, i) => this.tone(now + i * .12, hz, hz * .86, .33, .05, 'triangle'));
        break;
    }
  }
}
