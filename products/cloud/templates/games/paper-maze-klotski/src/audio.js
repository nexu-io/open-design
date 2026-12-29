const SCALE = [261.63, 293.66, 329.63, 392, 440, 523.25, 587.33];

export class PaperAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try {
        this.context = new Audio();
        const length = Math.ceil(this.context.sampleRate * .11);
        this.paper = this.context.createBuffer(1, length, this.context.sampleRate);
        const samples = this.paper.getChannelData(0);
        let fiber = 0;
        for (let i = 0; i < length; i++) {
          fiber = fiber * .56 + (Math.random() * 2 - 1) * .44;
          samples[i] = fiber * (1 - i / length) ** 1.6;
        }
      } catch {
        this.context = null;
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  string(frequency, time, volume, duration) {
    const ctx = this.context;
    for (const [ratio, weight] of [[1, 1], [2.01, .21], [3.99, .09]]) {
      const voice = ctx.createOscillator();
      const envelope = ctx.createGain();
      voice.frequency.value = frequency * ratio;
      envelope.gain.setValueAtTime(.0001, time);
      envelope.gain.exponentialRampToValueAtTime(volume * weight, time + .009);
      envelope.gain.exponentialRampToValueAtTime(.0001, time + duration / Math.sqrt(ratio));
      voice.connect(envelope).connect(ctx.destination);
      voice.start(time);
      voice.stop(time + duration + .02);
    }
  }

  brush(time, tone, volume) {
    const ctx = this.context;
    const sheet = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    sheet.buffer = this.paper;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(tone, time);
    filter.frequency.exponentialRampToValueAtTime(tone * .45, time + .09);
    filter.Q.value = .8;
    envelope.gain.value = volume;
    sheet.connect(filter).connect(envelope).connect(ctx.destination);
    sheet.start(time);
  }

  play(cue, chain = 1, hero = false) {
    if (this.muted || !this.context || this.context.state === 'closed') return;
    const now = this.context.currentTime + .012;
    if (cue === 'slide') {
      this.brush(now, hero ? 1340 : 2160, .065);
      this.string(SCALE[Math.min(chain - 1 + (hero ? 2 : 0), SCALE.length - 1)], now + .033, .055, .25);
    } else if (cue === 'blocked' || cue === 'undo') {
      this.brush(now, cue === 'blocked' ? 520 : 1680, .058);
      this.string(cue === 'blocked' ? 112 : 220, now, .04, .12);
    } else {
      const notes = cue === 'win' ? [0, 2, 3, 5, 6] : [0, 3, 5];
      notes.forEach((note, i) => this.string(SCALE[note], now + i * .095, .07, .55));
      this.brush(now, 2450, .045);
    }
  }
}
