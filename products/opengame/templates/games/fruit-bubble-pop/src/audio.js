import { sdkStorage } from './sdk.js';
const AUDIO_SETTING = 'fruit-bubble-pop.sound';

function storedMute() {
  try { return sdkStorage.getItem(AUDIO_SETTING) === 'off'; } catch { return false; }
}

export class OrchardAudio {
  constructor() {
    this.muted = storedMute();
    this.context = null;
  }

  unlock() {
    if (this.muted || !window.AudioContext) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        const limiter = this.context.createDynamicsCompressor();
        limiter.threshold.value = -16;
        limiter.ratio.value = 4;
        this.output = this.context.createGain();
        this.output.gain.value = .72;
        this.output.connect(limiter).connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  toggle() {
    this.muted = !this.muted;
    try { sdkStorage.setItem(AUDIO_SETTING, this.muted ? 'off' : 'on'); } catch { /* Storage is optional. */ }
    this.unlock();
    if (this.output) this.output.gain.setTargetAtTime(this.muted ? 0 : .72, this.context.currentTime, .012);
    if (!this.muted) this.play({ type: 'swap' });
  }

  voice(time, from, to, duration, volume, shape = 'sine') {
    const ctx = this.context;
    const carrier = ctx.createOscillator();
    const envelope = ctx.createGain();
    carrier.type = shape;
    carrier.frequency.setValueAtTime(from, time);
    carrier.frequency.exponentialRampToValueAtTime(to, time + duration);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .009);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    carrier.connect(envelope).connect(this.output);
    carrier.start(time);
    carrier.stop(time + duration + .015);
  }

  pop(time, pitch, volume) {
    // A fast falling membrane with a short, bright pressure snap.
    this.voice(time, pitch, pitch * .26, .115, volume);
    this.voice(time, pitch * 2.7, pitch * .65, .046, volume * .28, 'triangle');
  }

  play(event) {
    if (this.muted || !this.context || this.context.state === 'closed') return;
    const t = this.context.currentTime + .01;
    switch (event.type) {
      case 'start':
        this.voice(t, 392, 440, .12, .075, 'triangle');
        this.voice(t + .075, 523, 660, .19, .065);
        break;
      case 'shoot':
        this.voice(t, 255, 700, .105, .11, 'triangle');
        this.voice(t + .015, 155, 94, .08, .075);
        break;
      case 'bank':
        this.voice(t, 1020, 720, .11, .08, 'triangle');
        this.voice(t + .014, 1830, 1100, .075, .04);
        break;
      case 'stick':
        this.pop(t, 235, .13);
        break;
      case 'swap':
        this.voice(t, 440, 625, .07, .07);
        this.voice(t + .037, 620, 480, .095, .06, 'triangle');
        break;
      case 'clear': {
        const tones = [392, 494, 587, 698, 784, 988];
        const count = Math.min(event.popped.length, tones.length);
        for (let i = 0; i < count; i += 1) {
          this.pop(t + i * .037, tones[i] * (1 + Math.min(5, event.combo - 1) * .08), .14);
        }
        const drops = Math.min(5, event.dropped.length);
        for (let i = 0; i < drops; i += 1) {
          this.voice(t + .10 + i * .055, 680 - i * 83, 240 - i * 26, .14, .09, 'triangle');
        }
        break;
      }
      case 'pressure':
        this.voice(t, 150, 92, .29, .15, 'triangle');
        this.voice(t + .10, 130, 62, .36, .11);
        break;
      case 'victory':
        [523, 659, 784, 1047, 1319].forEach((hz, i) => {
          this.voice(t + .23 + i * .073, hz, hz * 1.005, .36, .075, i % 2 ? 'sine' : 'triangle');
        });
        break;
      case 'gameover':
        [392, 330, 262].forEach((hz, i) => {
          this.voice(t + i * .105, hz, hz * .93, .23, .065, 'triangle');
        });
        break;
    }
  }
}
