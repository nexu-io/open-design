const CHIME = [523.25, 659.25, 783.99, 880, 1046.5, 1318.51, 1567.98];

export class MeadowAudio {
  constructor() {
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = .56;
        this.output.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Sound is optional in embedded previews.
    }
  }

  tone(at, from, to, duration, volume, shape = 'sine') {
    const ctx = this.context;
    const voice = ctx.createOscillator();
    const envelope = ctx.createGain();
    voice.type = shape;
    voice.frequency.setValueAtTime(from, at);
    voice.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .009);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    voice.connect(envelope).connect(this.output);
    voice.onended = () => { voice.disconnect(); envelope.disconnect(); };
    voice.start(at);
    voice.stop(at + duration + .015);
  }

  play(event) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    const bell = (at, pitch, strength = .12) => {
      this.tone(at, pitch, pitch, .24, strength);
      this.tone(at, pitch * 2.76, pitch * 2.71, .09, strength * .21);
    };
    switch (event.type) {
      case 'start':
        [0, 2, 4].forEach((note, i) => bell(now + i * .063, CHIME[note], .085));
        break;
      case 'invalid':
        this.tone(now, 165, 105, .13, .09, 'triangle');
        break;
      case 'match': {
        const base = Math.min(event.combo - 1, 3);
        this.tone(now, 490 + base * 60, 170, .09, .12, 'triangle');
        [0, 1, 2].forEach((note, i) => bell(now + i * .041, CHIME[base + note]));
        if (event.cells.some(cell => cell.upgrade) || event.blasts.length) {
          for (let i = 0; i < CHIME.length; i++) bell(now + .08 + .036 * i, CHIME[i], .085);
          if (event.blasts.length) this.tone(now, 115, 48, .21, .16, 'triangle');
        }
        break;
      }
      case 'shuffle':
        [3, 1, 3].forEach((note, i) => bell(now + .08 * i, CHIME[note], .06));
        break;
      case 'win':
        [0, 1, 2, 4, 6].forEach((note, i) => bell(now + .081 * i, CHIME[note]));
        break;
      case 'loss':
        [2, 1, 0].forEach((note, i) => bell(now + .14 * i, CHIME[note] / 2, .085));
        break;
    }
  }
}
